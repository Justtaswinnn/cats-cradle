import { StringSimulation, YARN_THEMES } from "./physics.js";
import {
  buildPatternTopology,
  FINGERTIP_INDICES,
  HAND_CONNECTIONS,
} from "./patterns.js";
import { CradleCallClient } from "./rtc.js";

const VISION_CDN =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
const WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// DOM elements
const video = document.getElementById("webcam");
const remoteVideo = document.getElementById("remote-video");
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");

const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const handsLabelEl = document.getElementById("hands-label");
const handsCountEl = document.getElementById("hands-count");
const introOverlay = document.getElementById("intro-overlay");
const introBadge = document.getElementById("intro-badge");
const introTitle = document.getElementById("intro-title");
const introDesc = document.getElementById("intro-desc");
const toastEl = document.getElementById("toast");

const btnCamera = document.getElementById("btn-camera");
const btnCameraLabel = document.getElementById("btn-camera-label");
const btnDemo = document.getElementById("btn-demo");
const btnCall = document.getElementById("btn-call");
const btnCallLabel = document.getElementById("btn-call-label");
const btnStudio = document.getElementById("btn-studio");
const btnMirror = document.getElementById("btn-mirror");
const btnStartHero = document.getElementById("btn-start-hero");
const btnDemoHero = document.getElementById("btn-demo-hero");
const btnCallHero = document.getElementById("btn-call-hero");

const callBar = document.getElementById("call-bar");
const callRoomCode = document.getElementById("call-room-code");
const btnCopyLink = document.getElementById("btn-copy-link");
const btnMute = document.getElementById("btn-mute");
const btnSwapSource = document.getElementById("btn-swap-source");
const btnEndCall = document.getElementById("btn-end-call");

// Offscreen canvas for generating a real MediaStream when using Virtual Cam in a call
const virtualCamCanvas = document.createElement("canvas");
virtualCamCanvas.width = 640;
virtualCamCanvas.height = 480;
const virtualCamCtx = virtualCamCanvas.getContext("2d");

// URL invite check
const urlParams = new URLSearchParams(window.location.search);
const invitedRoomId = urlParams.get("room")?.trim() || null;

// Application state
const state = {
  source: "idle", // "idle" | "camera" | "demo"
  inCall: false,
  roomId: null,
  peerConnected: false,
  muted: false,
  pattern: "classic",
  theme: "iridescent",
  studioMode: false,
  mirrored: true,
  handLandmarker: null,
  isModelLoading: false,
  localStream: null,
  virtualStream: null,
  remoteStream: null,
  lastVideoTime: -1,
  localNormalizedHands: [],
  remoteNormalizedHands: [],
  smoothedLocalScreen: [],
  smoothedRemoteScreen: [],
  lastFrameTs: performance.now(),
};

// Interactive virtual hand offsets (normalized [0..1] per hand)
const virtualState = {
  hands: [
    { nx: 0.30, ny: 0.52, spread: 1.0 },
    { nx: 0.70, ny: 0.52, spread: 1.0 },
  ],
  activePointers: new Map(), // pointerId -> handIdx (supports multi-touch!)
  hasDragged: false,
};

const sim = new StringSimulation();

const callClient = new CradleCallClient({
  onRemoteStream: (stream) => {
    state.remoteStream = stream;
    remoteVideo.srcObject = stream;
    remoteVideo.play().catch(() => {});
  },
  onRemoteHands: (hands) => {
    state.remoteNormalizedHands = hands;
  },
  onControlMessage: (msg) => {
    if (msg.type === "sync") {
      if (msg.pattern && msg.pattern !== state.pattern) {
        applyPatternUI(msg.pattern, false);
      }
      if (msg.theme && msg.theme !== state.theme) {
        applyThemeUI(msg.theme, false);
      }
    }
  },
  onStatusChange: (status, detail) => {
    if (status === "connected" || status === "channel-open") {
      state.peerConnected = true;
      setStatus(detail || "Peer connected — weave together!", "live");
      callClient.sendControl({
        type: "sync",
        pattern: state.pattern,
        theme: state.theme,
      });
    } else if (status === "waiting") {
      state.peerConnected = false;
      setStatus(detail || "Waiting for friend to join...", "loading");
    } else if (status === "peer-left") {
      state.peerConnected = false;
      state.remoteStream = null;
      remoteVideo.srcObject = null;
      state.remoteNormalizedHands = [];
      state.smoothedRemoteScreen = [];
      setStatus(detail || "Friend left the call", "loading");
      showToast("Your friend left the call.");
    } else if (status === "room-full") {
      showToast("This room already has 2 people in it.");
      leaveCall();
    } else if (status === "closed") {
      if (state.inCall) {
        setStatus(detail || "Disconnected from signaling server", "idle");
      }
    } else if (detail) {
      setStatus(detail, "loading");
    }
  },
});

// ---------- UI Helpers ----------

function setStatus(label, dotState = "idle") {
  statusText.textContent = label;
  statusDot.classList.remove("live", "loading");
  if (dotState === "live" || dotState === "loading") {
    statusDot.classList.add(dotState);
  }
}

let toastTimer = null;
function showToast(msg, durationMs = 4200) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, durationMs);
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();

function applyPatternUI(patternKey, broadcast = true) {
  state.pattern = patternKey;
  document.querySelectorAll("#pattern-pills .pill").forEach((el) => {
    el.classList.toggle("active", el.dataset.pattern === patternKey);
  });
  sim.clear();
  if (broadcast && state.inCall) {
    callClient.sendControl({ type: "sync", pattern: state.pattern, theme: state.theme });
  }
}

function applyThemeUI(themeKey, broadcast = true) {
  state.theme = themeKey;
  document.querySelectorAll("#theme-pills .swatch").forEach((el) => {
    el.classList.toggle("active", el.dataset.theme === themeKey);
  });
  if (broadcast && state.inCall) {
    callClient.sendControl({ type: "sync", pattern: state.pattern, theme: state.theme });
  }
}

function updateSourceUI() {
  const isCam = state.source === "camera";
  const isDemo = state.source === "demo";

  btnCamera.classList.toggle("active-stop", isCam);
  btnCameraLabel.textContent = isCam ? "Stop Camera" : "Turn On Camera";
  btnDemo.classList.toggle("active", isDemo);
  canvas.classList.toggle("interactive-drag", isDemo);

  btnSwapSource.textContent = isCam ? "Use Virtual Cam" : "Use Real Cam";
  introOverlay.classList.toggle("hidden", state.source !== "idle" || state.inCall);
}

// Configure landing card if user opened an invite link (?room=xxxx)
if (invitedRoomId) {
  introBadge.textContent = `Video Call Invite • Room ${invitedRoomId}`;
  introTitle.textContent = "Join Cat's Cradle Video Call";
  introDesc.textContent =
    "Choose your camera to weave strings live with your friend, or use Virtual Hands if this PC has no webcam.";
  btnStartHero.textContent = "Join with Camera";
  btnDemoHero.textContent = "Join with Virtual Hands (No Cam)";
  btnCallHero.style.display = "none";
}

// ---------- MediaPipe HandLandmarker ----------

async function ensureHandLandmarker() {
  if (state.handLandmarker) return state.handLandmarker;
  if (state.isModelLoading) return null;

  state.isModelLoading = true;
  setStatus("Loading hand tracking model...", "loading");

  try {
    const vision = await import(VISION_CDN);
    const { FilesetResolver, HandLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks(WASM_ROOT);

    state.handLandmarker = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: HAND_MODEL_URL,
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    return state.handLandmarker;
  } catch (err) {
    console.warn("GPU delegate failed, retrying with CPU:", err);
    try {
      const vision = await import(VISION_CDN);
      const { FilesetResolver, HandLandmarker } = vision;
      const fileset = await FilesetResolver.forVisionTasks(WASM_ROOT);
      state.handLandmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      return state.handLandmarker;
    } catch (cpuErr) {
      console.error("Failed to load HandLandmarker:", cpuErr);
      showToast("Could not load hand tracking model. Check internet connection.");
      return null;
    }
  } finally {
    state.isModelLoading = false;
  }
}

// ---------- Camera & Virtual Source Management ----------

async function enableCameraSource({ withAudio = false } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Camera API unavailable. Open via http://localhost or HTTPS.");
    return null;
  }

  setStatus("Requesting camera access...", "loading");
  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: withAudio,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: withAudio,
      });
    }

    stopLocalStreamOnly();
    state.localStream = stream;
    video.srcObject = stream;
    await video.play();

    const landmarker = await ensureHandLandmarker();
    if (!landmarker) {
      stopLocalStreamOnly();
      return null;
    }

    state.source = "camera";
    state.localNormalizedHands = [];
    state.smoothedLocalScreen = [];
    sim.clear();
    updateSourceUI();
    if (!state.inCall) {
      setStatus("Camera live — hold both hands in view", "live");
    }
    return stream;
  } catch (err) {
    console.error("Camera error:", err);
    showToast("No camera detected or permission denied — switching to Virtual Hands works great!");
    return null;
  }
}

function enableVirtualSource() {
  stopLocalStreamOnly();
  state.source = "demo";
  state.localNormalizedHands = [];
  state.smoothedLocalScreen = [];
  virtualState.hasDragged = false;
  virtualState.activePointers.clear();
  virtualState.hands[0] = { nx: 0.30, ny: 0.52, spread: 1.0 };
  virtualState.hands[1] = { nx: 0.70, ny: 0.52, spread: 1.0 };

  if (!state.virtualStream) {
    state.virtualStream = virtualCamCanvas.captureStream(30);
  }
  sim.clear();
  updateSourceUI();
  if (!state.inCall) {
    setStatus("Virtual Hands — drag hands & scroll to spread fingers", "live");
  }
  return state.virtualStream;
}

function stopLocalStreamOnly() {
  if (state.localStream) {
    state.localStream.getTracks().forEach((t) => t.stop());
    state.localStream = null;
  }
  video.srcObject = null;
  state.lastVideoTime = -1;
}

function stopSource() {
  stopLocalStreamOnly();
  state.source = "idle";
  state.localNormalizedHands = [];
  state.smoothedLocalScreen = [];
  sim.clear();
  updateSourceUI();
  if (!state.inCall) {
    handsCountEl.textContent = "0 / 2";
    setStatus("Ready — turn on camera or start a video call", "idle");
  }
}

// ---------- Video Call Lifecycle ----------

function generateRoomCode() {
  return Math.random().toString(36).slice(2, 8);
}

function getInviteUrl(roomId) {
  const u = new URL(window.location.href);
  u.searchParams.set("room", roomId);
  return u.toString();
}

async function copyInviteLink(roomId) {
  const url = getInviteUrl(roomId);
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Invite link copied! Open it in another tab or send to a friend.`);
  } catch {
    showToast(`Share this link: ${url}`, 6000);
  }
}

async function startOrJoinCall(roomId, preferVirtual = false) {
  let stream = null;
  if (preferVirtual) {
    stream = enableVirtualSource();
  } else if (state.source === "camera" && state.localStream) {
    stream = state.localStream;
  } else {
    stream = await enableCameraSource({ withAudio: true });
    if (!stream) {
      stream = enableVirtualSource();
    }
  }

  try {
    state.inCall = true;
    state.roomId = roomId;
    state.muted = false;
    btnMute.textContent = "Mic On";
    btnCall.classList.add("active");
    btnCallLabel.textContent = "In Call";
    callRoomCode.textContent = roomId;
    callBar.classList.remove("hidden");
    handsLabelEl.textContent = "Call Hands";
    updateSourceUI();

    const newUrl = getInviteUrl(roomId);
    window.history.replaceState({}, "", newUrl);

    await callClient.joinRoom(roomId, stream);
  } catch (err) {
    console.error("Failed to join call:", err);
    showToast(err.message || "Could not start video call.");
    leaveCall();
  }
}

function leaveCall() {
  callClient.disconnect();
  state.inCall = false;
  state.peerConnected = false;
  state.roomId = null;
  state.remoteStream = null;
  remoteVideo.srcObject = null;
  state.remoteNormalizedHands = [];
  state.smoothedRemoteScreen = [];

  btnCall.classList.remove("active");
  btnCallLabel.textContent = "Video Call";
  callBar.classList.add("hidden");
  handsLabelEl.textContent = "Hands";
  sim.clear();

  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("room");
  window.history.replaceState({}, "", cleanUrl.toString());

  updateSourceUI();
  setStatus(
    state.source === "idle" ? "Ready — turn on camera or start a video call" : "Returned to solo studio",
    state.source === "idle" ? "idle" : "live"
  );
}

// ---------- Event Listeners ----------

btnCamera.addEventListener("click", async () => {
  if (state.source === "camera") {
    if (state.inCall) {
      const vStream = enableVirtualSource();
      await callClient.replaceVideoTrack(vStream.getVideoTracks()[0]);
    } else {
      stopSource();
    }
  } else {
    const camStream = await enableCameraSource({ withAudio: state.inCall });
    if (camStream && state.inCall) {
      await callClient.replaceVideoTrack(camStream.getVideoTracks()[0]);
    }
  }
});

btnStartHero.addEventListener("click", async () => {
  if (invitedRoomId) {
    await startOrJoinCall(invitedRoomId, false);
  } else {
    await enableCameraSource({ withAudio: false });
  }
});

btnDemo.addEventListener("click", async () => {
  if (state.source === "demo") {
    if (!state.inCall) stopSource();
  } else {
    const vStream = enableVirtualSource();
    if (state.inCall) {
      await callClient.replaceVideoTrack(vStream.getVideoTracks()[0]);
    }
  }
});

btnDemoHero.addEventListener("click", async () => {
  if (invitedRoomId) {
    await startOrJoinCall(invitedRoomId, true);
  } else {
    enableVirtualSource();
  }
});

btnCall.addEventListener("click", async () => {
  if (state.inCall) {
    leaveCall();
  } else {
    const code = invitedRoomId || generateRoomCode();
    await startOrJoinCall(code, state.source === "demo");
    await copyInviteLink(code);
  }
});

btnCallHero.addEventListener("click", async () => {
  const code = generateRoomCode();
  await startOrJoinCall(code, false);
  await copyInviteLink(code);
});

btnCopyLink.addEventListener("click", () => {
  if (state.roomId) copyInviteLink(state.roomId);
});

btnEndCall.addEventListener("click", leaveCall);

btnMute.addEventListener("click", () => {
  if (!state.localStream) {
    showToast("No microphone active in Virtual Hands mode.");
    return;
  }
  state.muted = !state.muted;
  state.localStream.getAudioTracks().forEach((t) => {
    t.enabled = !state.muted;
  });
  btnMute.textContent = state.muted ? "Mic Muted" : "Mic On";
});

btnSwapSource.addEventListener("click", async () => {
  if (!state.inCall) return;
  if (state.source === "camera") {
    const vStream = enableVirtualSource();
    await callClient.replaceVideoTrack(vStream.getVideoTracks()[0]);
  } else {
    const camStream = await enableCameraSource({ withAudio: true });
    if (camStream) {
      await callClient.replaceVideoTrack(camStream.getVideoTracks()[0]);
    }
  }
});

btnStudio.addEventListener("click", () => {
  state.studioMode = !state.studioMode;
  btnStudio.classList.toggle("active", state.studioMode);
  btnStudio.textContent = state.studioMode ? "🌌" : "🌙";
});

btnMirror.addEventListener("click", () => {
  state.mirrored = !state.mirrored;
  btnMirror.classList.toggle("active", state.mirrored);
  state.smoothedLocalScreen = [];
});

document.getElementById("pattern-pills").addEventListener("click", (e) => {
  const pill = e.target.closest(".pill");
  if (!pill) return;
  applyPatternUI(pill.dataset.pattern, true);
});

document.getElementById("theme-pills").addEventListener("click", (e) => {
  const swatch = e.target.closest(".swatch");
  if (!swatch) return;
  applyThemeUI(swatch.dataset.theme, true);
});

// ---------- Interactive Drag & Multi-Touch for Virtual Hands ----------

function getCallRegions(cw, ch) {
  if (!state.inCall) {
    return {
      isPortrait: false,
      local: { x: 0, y: 0, w: cw, h: ch },
      remote: null,
    };
  }
  if (cw < ch) {
    // Portrait phone: top/bottom split
    return {
      isPortrait: true,
      local: { x: 0, y: 0, w: cw, h: ch * 0.5 },
      remote: { x: 0, y: ch * 0.5, w: cw, h: ch * 0.5 },
    };
  }
  // Desktop / landscape: left/right split
  return {
    isPortrait: false,
    local: { x: 0, y: 0, w: cw * 0.5, h: ch },
    remote: { x: cw * 0.5, y: 0, w: cw * 0.5, h: ch },
  };
}

canvas.addEventListener("pointerdown", (e) => {
  if (state.source !== "demo") return;
  const region = getCallRegions(window.innerWidth, window.innerHeight).local;
  const px = e.clientX;
  const py = e.clientY;
  if (px < region.x || px > region.x + region.w || py < region.y || py > region.y + region.h) {
    return;
  }

  const count = state.inCall ? 1 : 2;
  const usedIndices = new Set(virtualState.activePointers.values());
  let bestIdx = -1;
  let bestDist = e.pointerType === "touch" ? 170 : 140;

  for (let i = 0; i < count; i++) {
    if (usedIndices.has(i)) continue;
    const hx = region.x + virtualState.hands[i].nx * region.w;
    const hy = region.y + virtualState.hands[i].ny * region.h;
    const d = Math.hypot(px - hx, py - hy);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }

  if (bestIdx !== -1) {
    virtualState.activePointers.set(e.pointerId, bestIdx);
    virtualState.hasDragged = true;
    canvas.classList.add("dragging");
    canvas.setPointerCapture(e.pointerId);
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (state.source !== "demo") return;
  const handIdx = virtualState.activePointers.get(e.pointerId);
  if (handIdx === undefined) return;
  const region = getCallRegions(window.innerWidth, window.innerHeight).local;
  const h = virtualState.hands[handIdx];
  h.nx = Math.max(0.12, Math.min(0.88, (e.clientX - region.x) / region.w));
  h.ny = Math.max(0.14, Math.min(0.86, (e.clientY - region.y) / region.h));
});

const endDrag = (e) => {
  virtualState.activePointers.delete(e.pointerId);
  if (virtualState.activePointers.size === 0) {
    canvas.classList.remove("dragging");
  }
};
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

canvas.addEventListener(
  "wheel",
  (e) => {
    if (state.source !== "demo") return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.06 : -0.06;
    for (const h of virtualState.hands) {
      h.spread = Math.max(0.65, Math.min(1.4, h.spread + delta));
    }
  },
  { passive: false }
);

// ---------- Coordinate Mapping & Smoothing ----------

function getCoverRect(vw, vh, rx, ry, rw, rh) {
  if (!vw || !vh) return { drawW: rw, drawH: rh, offsetX: rx, offsetY: ry };
  const videoRatio = vw / vh;
  const regionRatio = rw / rh;

  let drawW, drawH, offsetX, offsetY;
  if (regionRatio > videoRatio) {
    drawW = rw;
    drawH = rw / videoRatio;
    offsetX = rx;
    offsetY = ry + (rh - drawH) * 0.5;
  } else {
    drawH = rh;
    drawW = rh * videoRatio;
    offsetX = rx + (rw - drawW) * 0.5;
    offsetY = ry;
  }
  return { drawW, drawH, offsetX, offsetY };
}

function projectNormalizedHands(normHands, rect, mirrored) {
  return normHands.map((hand) =>
    hand.map((lm) => {
      const nx = mirrored ? 1 - lm.x : lm.x;
      return {
        x: rect.offsetX + nx * rect.drawW,
        y: rect.offsetY + lm.y * rect.drawH,
      };
    })
  );
}

function smoothHandList(prevList, nextList, alpha = 0.45) {
  if (nextList.length === 0) return [];
  const ordered = [...nextList].sort((a, b) => a[9].x - b[9].x);
  if (prevList.length !== ordered.length) {
    return ordered.map((hand) => hand.map((p) => ({ x: p.x, y: p.y })));
  }
  for (let h = 0; h < ordered.length; h++) {
    const prev = prevList[h];
    const next = ordered[h];
    for (let i = 0; i < next.length; i++) {
      prev[i].x += (next[i].x - prev[i].x) * alpha;
      prev[i].y += (next[i].y - prev[i].y) * alpha;
    }
  }
  return prevList;
}

// ---------- Virtual Hand Landmark Generator (Normalized 0..1) ----------

function generateVirtualNormalizedHands(t, count = 2, regionW = 1280, regionH = 720) {
  // Keep hand proportions consistent regardless of portrait vs landscape aspect ratio
  const minDim = Math.max(240, Math.min(regionW, regionH));
  const scaleX = minDim / Math.max(1, regionW);
  const scaleY = minDim / Math.max(1, regionH);

  const makeNormHand = (cx, cy, side, tilt, spread) => {
    const raw = [
      [0, 0.19],
      [side * -0.06, 0.13], [side * -0.115, 0.06], [side * -0.155, 0.006], [side * -0.18, -0.055],
      [side * -0.05, 0.02], [side * -0.06, -0.08], [side * -0.064, -0.155], [side * -0.07, -0.22],
      [0, 0.008], [0, -0.10], [0, -0.18], [0, -0.25],
      [side * 0.05, 0.02], [side * 0.058, -0.08], [side * 0.062, -0.15], [side * 0.066, -0.215],
      [side * 0.095, 0.048], [side * 0.112, -0.032], [side * 0.125, -0.095], [side * 0.135, -0.15],
    ];
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);

    return raw.map(([rx, ry]) => {
      const sx = rx * spread;
      const sy = ry * spread;
      const rotX = sx * cos - sy * sin;
      const rotY = sx * sin + sy * cos;
      return {
        x: cx + rotX * scaleX,
        y: cy + rotY * scaleY,
      };
    });
  };

  if (count === 1) {
    const h0 = virtualState.hands[0];
    const swayX = virtualState.hasDragged ? 0 : Math.sin(t * 1.1) * 0.04;
    const swayY = virtualState.hasDragged ? 0 : Math.cos(t * 1.5) * 0.035;
    const cx = (virtualState.hasDragged ? h0.nx : 0.5) + swayX;
    const cy = (virtualState.hasDragged ? h0.ny : 0.52) + swayY;
    return [makeNormHand(cx, cy, -1, Math.sin(t * 1.2) * 0.12, h0.spread * 1.15)];
  }

  const hL = virtualState.hands[0];
  const hR = virtualState.hands[1];
  const sway = virtualState.hasDragged ? 0 : Math.sin(t * 1.15) * 0.04;
  const bobL = virtualState.hasDragged ? 0 : Math.sin(t * 1.6) * 0.03;
  const bobR = virtualState.hasDragged ? 0 : Math.sin(t * 1.6 + 0.8) * 0.03;

  return [
    makeNormHand(hL.nx - sway, hL.ny + bobL, -1, Math.sin(t * 1.1) * 0.13, hL.spread),
    makeNormHand(hR.nx + sway, hR.ny + bobR, 1, -Math.sin(t * 1.1 + 0.4) * 0.13, hR.spread),
  ];
}

function renderVirtualCamFrame(normHands, timeSec) {
  const w = virtualCamCanvas.width;
  const h = virtualCamCanvas.height;
  const grad = virtualCamCtx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, w * 0.7);
  grad.addColorStop(0, "#1a2448");
  grad.addColorStop(1, "#090d1c");
  virtualCamCtx.fillStyle = grad;
  virtualCamCtx.fillRect(0, 0, w, h);

  const screenHands = normHands.map((hand) =>
    hand.map((p) => ({ x: p.x * w, y: p.y * h }))
  );
  drawHandsOverlay(virtualCamCtx, screenHands, state.theme, timeSec);

  virtualCamCtx.fillStyle = "rgba(255,255,255,0.55)";
  virtualCamCtx.font = '600 14px "IBM Plex Sans", system-ui, sans-serif';
  virtualCamCtx.fillText("Virtual Hands Cam", 18, 30);
}

// ---------- Hand Skeleton & Finger Anchor Rendering ----------

function drawHandsOverlay(targetCtx, hands, themeKey, timeSec) {
  const theme = YARN_THEMES[themeKey] || YARN_THEMES.iridescent;

  targetCtx.save();
  for (const lm of hands) {
    targetCtx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      targetCtx.moveTo(lm[a].x, lm[a].y);
      targetCtx.lineTo(lm[b].x, lm[b].y);
    }
    targetCtx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    targetCtx.lineWidth = 1.6;
    targetCtx.stroke();

    for (let i = 0; i < lm.length; i++) {
      if (FINGERTIP_INDICES.includes(i)) continue;
      targetCtx.beginPath();
      targetCtx.arc(lm[i].x, lm[i].y, 2.3, 0, Math.PI * 2);
      targetCtx.fillStyle = "rgba(255, 255, 255, 0.42)";
      targetCtx.fill();
    }

    FINGERTIP_INDICES.forEach((tipIdx, i) => {
      const p = lm[tipIdx];
      const color = theme.palette[i % theme.palette.length];
      const radius = 8 + Math.sin(timeSec * 3.5 + i) * 1.2;

      targetCtx.beginPath();
      targetCtx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      targetCtx.strokeStyle = color;
      targetCtx.lineWidth = 2.2;
      targetCtx.shadowColor = color;
      targetCtx.shadowBlur = 10;
      targetCtx.stroke();

      targetCtx.beginPath();
      targetCtx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      targetCtx.fillStyle = "#ffffff";
      targetCtx.shadowBlur = 0;
      targetCtx.fill();
    });
  }
  targetCtx.restore();
}

function drawVideoRegion(vidEl, rx, ry, rw, rh, mirrored) {
  const rect = getCoverRect(vidEl.videoWidth, vidEl.videoHeight, rx, ry, rw, rh);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rx, ry, rw, rh);
  ctx.clip();

  if (mirrored) {
    ctx.translate(rx + rw + rx, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(vidEl, rect.offsetX, rect.offsetY, rect.drawW, rect.drawH);
  ctx.restore();
  return rect;
}

function drawCallLabels(cw, ch, isPortrait) {
  ctx.save();
  // Subtle split divider
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.setLineDash([6, 8]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (isPortrait) {
    ctx.moveTo(0, ch * 0.5);
    ctx.lineTo(cw, ch * 0.5);
  } else {
    ctx.moveTo(cw * 0.5, 0);
    ctx.lineTo(cw * 0.5, ch);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = '600 12px "IBM Plex Sans", system-ui, sans-serif';
  ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
  const friendLabel = state.peerConnected ? "FRIEND (Live)" : "WAITING FOR FRIEND...";

  if (isPortrait) {
    ctx.fillText("YOU", 16, ch * 0.5 - 12);
    ctx.fillText(friendLabel, 16, ch * 0.5 + 22);
  } else {
    ctx.fillText("YOU (Drag virtual hand or show webcam)", 24, ch - 94);
    const tw = ctx.measureText(friendLabel).width;
    ctx.fillText(friendLabel, cw - tw - 24, ch - 94);
  }
  ctx.restore();
}

// ---------- Main Animation Loop ----------

function renderLoop(now) {
  const dtMs = Math.min(48, Math.max(8, now - state.lastFrameTs));
  state.lastFrameTs = now;
  const dtScale = dtMs / 16.667;
  const timeSec = now * 0.001;

  const cw = window.innerWidth;
  const ch = window.innerHeight;

  // Dark studio backdrop
  ctx.clearRect(0, 0, cw, ch);
  const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.45, 20, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.75);
  grad.addColorStop(0, "#141c38");
  grad.addColorStop(1, "#060811");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cw, ch);

  const regions = getCallRegions(cw, ch);
  const localRegion = regions.local;

  // 1) Update local normalized hands from camera or virtual hands
  let localRect = { drawW: localRegion.w, drawH: localRegion.h, offsetX: localRegion.x, offsetY: localRegion.y };
  let localMirrored = false;

  if (state.source === "camera" && video.readyState >= 2) {
    localMirrored = state.mirrored;
    if (!state.studioMode) {
      localRect = drawVideoRegion(
        video,
        localRegion.x,
        localRegion.y,
        localRegion.w,
        localRegion.h,
        localMirrored
      );
      ctx.fillStyle = "rgba(6, 9, 20, 0.25)";
      ctx.fillRect(localRegion.x, localRegion.y, localRegion.w, localRegion.h);
    } else {
      localRect = getCoverRect(
        video.videoWidth,
        video.videoHeight,
        localRegion.x,
        localRegion.y,
        localRegion.w,
        localRegion.h
      );
    }

    if (state.handLandmarker && video.currentTime !== state.lastVideoTime) {
      state.lastVideoTime = video.currentTime;
      const results = state.handLandmarker.detectForVideo(video, now);
      const rawHands = results?.landmarks || [];
      // Store already-mirrored normalized coords if mirrored so remote view matches
      state.localNormalizedHands = rawHands.map((hand) =>
        hand.map((lm) => ({ x: localMirrored ? 1 - lm.x : lm.x, y: lm.y }))
      );
    }
  } else if (state.source === "demo") {
    const virtualCount = state.inCall ? 1 : 2;
    const normHands = generateVirtualNormalizedHands(
      timeSec,
      virtualCount,
      localRegion.w,
      localRegion.h
    );
    state.localNormalizedHands = normHands;
    if (state.inCall) {
      renderVirtualCamFrame(normHands, timeSec);
    }
  }

  // Send local hands to remote peer if in a call
  if (state.inCall && state.peerConnected) {
    callClient.sendHands(state.localNormalizedHands);
  }

  // Project local hands to screen (mirroring already applied to localNormalizedHands)
  const localScreen = projectNormalizedHands(state.localNormalizedHands, localRect, false);
  state.smoothedLocalScreen = smoothHandList(state.smoothedLocalScreen, localScreen);

  // 2) Draw remote peer video & project remote hands in Video Call mode
  if (state.inCall && regions.remote) {
    const remoteRegion = regions.remote;
    let remoteRect = {
      drawW: remoteRegion.w,
      drawH: remoteRegion.h,
      offsetX: remoteRegion.x,
      offsetY: remoteRegion.y,
    };

    if (!state.studioMode && state.remoteStream && remoteVideo.readyState >= 2) {
      remoteRect = drawVideoRegion(
        remoteVideo,
        remoteRegion.x,
        remoteRegion.y,
        remoteRegion.w,
        remoteRegion.h,
        false
      );
      ctx.fillStyle = "rgba(6, 9, 20, 0.25)";
      ctx.fillRect(remoteRegion.x, remoteRegion.y, remoteRegion.w, remoteRegion.h);
    } else if (state.remoteStream && remoteVideo.readyState >= 2) {
      remoteRect = getCoverRect(
        remoteVideo.videoWidth,
        remoteVideo.videoHeight,
        remoteRegion.x,
        remoteRegion.y,
        remoteRegion.w,
        remoteRegion.h
      );
    }

    const remoteScreen = projectNormalizedHands(state.remoteNormalizedHands, remoteRect, false);
    state.smoothedRemoteScreen = smoothHandList(state.smoothedRemoteScreen, remoteScreen);

    drawCallLabels(cw, ch, regions.isPortrait);
  }

  // 3) Choose hands to weave together:
  // In a call with both peers showing hands -> weave across Local primary hand + Remote primary hand!
  // Otherwise fallback to local hands (solo or waiting for friend).
  let handsToRender = [];
  let handsToWeave = [];

  if (state.inCall) {
    handsToRender = [...state.smoothedLocalScreen, ...state.smoothedRemoteScreen];
    if (state.smoothedLocalScreen.length > 0 && state.smoothedRemoteScreen.length > 0) {
      handsToWeave = [state.smoothedLocalScreen[0], state.smoothedRemoteScreen[0]];
    } else {
      handsToWeave = handsToRender.slice(0, 2);
    }
    const totalCount =
      (state.smoothedLocalScreen.length > 0 ? 1 : 0) +
      (state.smoothedRemoteScreen.length > 0 ? 1 : 0);
    handsCountEl.textContent = `${totalCount} / 2`;
  } else {
    handsToRender = state.smoothedLocalScreen;
    handsToWeave = state.smoothedLocalScreen;
    handsCountEl.textContent = `${state.smoothedLocalScreen.length} / 2`;

    if (state.source === "camera") {
      if (state.smoothedLocalScreen.length === 2) {
        setStatus("Both hands locked — weave & stretch!", "live");
      } else if (state.smoothedLocalScreen.length === 1) {
        setStatus("1 hand detected — show your second hand", "loading");
      } else {
        setStatus("Camera live — hold both hands in view", "live");
      }
    }
  }

  if (handsToWeave.length > 0) {
    const topology = buildPatternTopology(state.pattern, handsToWeave);
    sim.step(topology, dtScale);
    drawHandsOverlay(ctx, handsToRender, state.theme, timeSec);
    sim.render(ctx, state.theme, timeSec);
  } else if (state.source !== "idle" || state.inCall) {
    sim.clear();
  }

  requestAnimationFrame(renderLoop);
}

requestAnimationFrame(renderLoop);
