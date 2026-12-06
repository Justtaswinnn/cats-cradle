/**
 * WebRTC + WebSocket signaling client for two-person Cat's Cradle video calls.
 */

const ICE_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

export class CradleCallClient {
  /**
   * @param {Object} handlers
   * @param {(stream: MediaStream) => void} handlers.onRemoteStream
   * @param {(hands: Array) => void} handlers.onRemoteHands
   * @param {(msg: Object) => void} handlers.onControlMessage
   * @param {(state: string, detail?: string) => void} handlers.onStatusChange
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.ws = null;
    this.pc = null;
    this.landmarksChannel = null;
    this.controlChannel = null;
    this.localStream = null;
    this.roomId = null;
    this.isInitiator = false;
    this.pendingCandidates = [];
    this.lastSentHandsTs = 0;
  }

  get isConnected() {
    return this.pc?.connectionState === "connected" || this.landmarksChannel?.readyState === "open";
  }

  /**
   * Joins a room over WebSocket and attaches the local MediaStream.
   *
   * @param {string} roomId
   * @param {MediaStream} localStream
   */
  async joinRoom(roomId, localStream) {
    this.disconnect();
    this.roomId = roomId;
    this.localStream = localStream;

    const params = new URLSearchParams(location.search);
    const customSignal = params.get("signal") || window.CATS_CRADLE_SIGNAL_URL;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = customSignal || `${proto}//${location.host}/ws`;

    if (!customSignal && location.hostname.endsWith("github.io")) {
      throw new Error(
        "GitHub Pages serves static files only. For 2-person calls, deploy server.js and pass ?signal=wss://your-server/ws."
      );
    }

    this.handlers.onStatusChange("connecting", "Connecting to signaling server...");

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "join", roomId }));
        resolve();
      };

      ws.onerror = () => {
        reject(new Error("Could not connect to signaling server. Run `node server.js` or provide ?signal=wss://..."));
      };

      ws.onmessage = (ev) => this.#handleSignal(ev.data);

      ws.onclose = () => {
        if (this.roomId) {
          this.handlers.onStatusChange("closed", "Signaling connection closed");
        }
      };
    });
  }

  /**
   * Replaces the outgoing video track mid-call (e.g. switching Virtual Cam <-> Real Cam).
   *
   * @param {MediaStreamTrack | null} track
   */
  async replaceVideoTrack(track) {
    if (!this.pc || !track) return;
    const sender = this.pc.getSenders().find((s) => s.track?.kind === "video");
    if (sender) {
      await sender.replaceTrack(track);
    }
  }

  /**
   * Sends normalized local hand landmarks [0..1] over the low-latency DataChannel.
   *
   * @param {Array<Array<{x:number,y:number}>>} normalizedHands
   */
  sendHands(normalizedHands) {
    if (!this.landmarksChannel || this.landmarksChannel.readyState !== "open") return;
    const now = performance.now();
    if (now - this.lastSentHandsTs < 28) return; // ~35fps cap
    this.lastSentHandsTs = now;

    // Compact rounding to keep packet tiny
    const compact = normalizedHands.map((hand) =>
      hand.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000])
    );

    try {
      this.landmarksChannel.send(JSON.stringify({ t: "h", h: compact }));
    } catch {
      // Ignore transient buffer full
    }
  }

  /**
   * Sends reliable control state (pattern / yarn theme).
   *
   * @param {Object} msg
   */
  sendControl(msg) {
    if (!this.controlChannel || this.controlChannel.readyState !== "open") return;
    try {
      this.controlChannel.send(JSON.stringify(msg));
    } catch {
      // Ignore if channel closing
    }
  }

  disconnect() {
    this.roomId = null;
    this.pendingCandidates = [];

    if (this.landmarksChannel) {
      this.landmarksChannel.close();
      this.landmarksChannel = null;
    }
    if (this.controlChannel) {
      this.controlChannel.close();
      this.controlChannel = null;
    }
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: "leave" }));
      }
      this.ws.close();
      this.ws = null;
    }
  }

  // ---------- Internal Signaling & PeerConnection ----------

  #sendSignal(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  #createPeerConnection() {
    if (this.pc) {
      this.pc.close();
    }

    const pc = new RTCPeerConnection(ICE_CONFIG);
    this.pc = pc;
    this.pendingCandidates = [];

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.#sendSignal({ type: "ice", candidate: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      const [stream] = ev.streams;
      if (stream) {
        this.handlers.onRemoteStream(stream);
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "connected") {
        this.handlers.onStatusChange("connected", "Peer connected! Show hands to weave together");
      } else if (st === "disconnected" || st === "failed") {
        this.handlers.onStatusChange("waiting", "Peer disconnected — waiting for reconnect");
      }
    };

    pc.ondatachannel = (ev) => {
      this.#attachDataChannel(ev.channel);
    };

    return pc;
  }

  #attachDataChannel(ch) {
    if (ch.label === "landmarks") {
      this.landmarksChannel = ch;
      ch.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.t === "h" && Array.isArray(data.h)) {
            const unpacked = data.h.map((hand) =>
              hand.map(([x, y]) => ({ x, y }))
            );
            this.handlers.onRemoteHands(unpacked);
          }
        } catch {
          // Ignore malformed packet
        }
      };
    } else if (ch.label === "control") {
      this.controlChannel = ch;
      ch.onopen = () => {
        this.handlers.onStatusChange("channel-open", "DataChannel ready");
      };
      ch.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          this.handlers.onControlMessage(data);
        } catch {
          // Ignore malformed packet
        }
      };
    }
  }

  async #handleSignal(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === "room-full") {
      this.handlers.onStatusChange("room-full", "Room already has 2 people");
      this.disconnect();
      return;
    }

    if (msg.type === "joined") {
      this.isInitiator = Boolean(msg.isInitiator);
      this.#createPeerConnection();

      if (this.isInitiator) {
        // 2nd peer creates DataChannels & initiates Offer
        const lmCh = this.pc.createDataChannel("landmarks", {
          ordered: false,
          maxRetransmits: 0,
        });
        const ctrlCh = this.pc.createDataChannel("control", { ordered: true });
        this.#attachDataChannel(lmCh);
        this.#attachDataChannel(ctrlCh);

        this.handlers.onStatusChange("connecting", "Connecting to peer...");
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        this.#sendSignal({ type: "offer", sdp: this.pc.localDescription });
      } else {
        this.handlers.onStatusChange("waiting", "Waiting for friend to join via invite link...");
      }
      return;
    }

    if (msg.type === "peer-joined") {
      this.handlers.onStatusChange("connecting", "Friend joined! Establishing video call...");
      return;
    }

    if (msg.type === "peer-left") {
      this.handlers.onRemoteHands([]);
      this.handlers.onStatusChange("peer-left", "Friend left the call — waiting for rejoin");
      this.#createPeerConnection();
      return;
    }

    if (msg.type === "offer") {
      if (!this.pc) this.#createPeerConnection();
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await this.#flushPendingCandidates();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      this.#sendSignal({ type: "answer", sdp: this.pc.localDescription });
      return;
    }

    if (msg.type === "answer" && this.pc) {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await this.#flushPendingCandidates();
      return;
    }

    if (msg.type === "ice" && this.pc && msg.candidate) {
      const candidate = new RTCIceCandidate(msg.candidate);
      if (this.pc.remoteDescription) {
        await this.pc.addIceCandidate(candidate).catch(() => {});
      } else {
        this.pendingCandidates.push(candidate);
      }
    }
  }

  async #flushPendingCandidates() {
    while (this.pendingCandidates.length > 0) {
      const c = this.pendingCandidates.shift();
      await this.pc.addIceCandidate(c).catch(() => {});
    }
  }
}
