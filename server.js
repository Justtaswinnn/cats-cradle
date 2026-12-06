/**
 * Zero-dependency HTTP + WebSocket signaling server for Cat's Cradle Video Calls.
 * Run with: node server.js (defaults to http://127.0.0.1:5173 or process.env.PORT)
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

// Room registry: roomId -> Set<Client>
const rooms = new Map();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = path.join(__dirname, safePath);

  if (!fullPath.startsWith(__dirname)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return;
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain" });
      res.end(err.code === "ENOENT" ? "Not found" : "Server error");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
});

// ---------- Minimal RFC 6455 WebSocket Server ----------

function encodeWsFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

function sendJson(client, obj) {
  if (!client || client.closed || client.socket.destroyed) return;
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  client.socket.write(encodeWsFrame(0x1, buf));
}

function broadcastToOthers(room, sender, obj) {
  for (const peer of room) {
    if (peer !== sender) {
      sendJson(peer, obj);
    }
  }
}

function leaveRoom(client) {
  const { roomId } = client;
  if (!roomId) return;
  const room = rooms.get(roomId);
  if (!room) return;
  room.delete(client);
  client.roomId = null;
  if (room.size === 0) {
    rooms.delete(roomId);
  } else {
    broadcastToOthers(room, client, { type: "peer-left" });
  }
}

function handleMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    return;
  }

  if (msg.type === "join" && typeof msg.roomId === "string") {
    const cleanRoom = msg.roomId.trim().slice(0, 48);
    if (!cleanRoom) return;

    leaveRoom(client);

    let room = rooms.get(cleanRoom);
    if (!room) {
      room = new Set();
      rooms.set(cleanRoom, room);
    }

    if (room.size >= 2) {
      sendJson(client, { type: "room-full", roomId: cleanRoom });
      return;
    }

    room.add(client);
    client.roomId = cleanRoom;
    const isInitiator = room.size === 2;

    sendJson(client, {
      type: "joined",
      roomId: cleanRoom,
      peerCount: room.size,
      isInitiator,
    });

    if (room.size === 2) {
      broadcastToOthers(room, client, {
        type: "peer-joined",
        roomId: cleanRoom,
      });
    }
    return;
  }

  if (msg.type === "leave") {
    leaveRoom(client);
    return;
  }

  // Forward WebRTC signaling messages (offer, answer, ice)
  if (
    client.roomId &&
    (msg.type === "offer" || msg.type === "answer" || msg.type === "ice")
  ) {
    const room = rooms.get(client.roomId);
    if (room) {
      broadcastToOthers(room, client, msg);
    }
  }
}

server.on("upgrade", (req, socket) => {
  const urlPath = (req.url || "").split("?")[0];
  if (urlPath !== "/ws" || req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n")
  );

  const client = {
    id: crypto.randomUUID(),
    socket,
    roomId: null,
    closed: false,
    buffer: Buffer.alloc(0),
    fragmentChunks: [],
  };

  socket.on("data", (chunk) => {
    client.buffer = Buffer.concat([client.buffer, chunk]);

    while (client.buffer.length >= 2) {
      const b0 = client.buffer[0];
      const b1 = client.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (client.buffer.length < 4) return;
        payloadLen = client.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (client.buffer.length < 10) return;
        const bigLen = client.buffer.readBigUInt64BE(2);
        if (bigLen > 1024n * 1024n) {
          socket.destroy();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskBytes = masked ? 4 : 0;
      if (client.buffer.length < offset + maskBytes + payloadLen) return;

      const maskKey = masked ? client.buffer.subarray(offset, offset + 4) : null;
      const dataStart = offset + maskBytes;
      const payload = Buffer.from(client.buffer.subarray(dataStart, dataStart + payloadLen));
      client.buffer = client.buffer.subarray(dataStart + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i % 4];
        }
      }

      if (opcode === 0x8) {
        // Close
        client.closed = true;
        leaveRoom(client);
        socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
        return;
      }

      if (opcode === 0x9) {
        // Ping -> Pong
        socket.write(encodeWsFrame(0xA, payload));
        continue;
      }

      if (opcode === 0xA) continue; // Pong

      if (opcode === 0x1 || opcode === 0x0) {
        client.fragmentChunks.push(payload);
        if (fin) {
          const fullMsg = Buffer.concat(client.fragmentChunks).toString("utf8");
          client.fragmentChunks = [];
          handleMessage(client, fullMsg);
        }
      }
    }
  });

  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    leaveRoom(client);
  };

  socket.on("close", cleanup);
  socket.on("error", cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(`Cat's Cradle server listening at http://${HOST}:${PORT}`);
});
