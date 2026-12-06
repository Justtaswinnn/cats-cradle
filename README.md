# Cat's Cradle — Interactive Hand String & Video Call Studio

Real-time webcam hand tracking and Verlet physics string simulation that weaves glowing Cat's Cradle strings between your fingers — solo or across a two-person WebRTC video call.

## Features

- **Real-time Hand Tracking:** MediaPipe `HandLandmarker` (`numHands: 2`) maps fingertips and wraps glowing strings around your fingers.
- **Verlet String Physics:** Multi-segment ropes sag naturally with slack and tighten/glow as you pull your hands apart, with shared woven crossing junctions.
- **5 Cat's Cradle Patterns:** Classic Cradle, Jacob's Ladder, Cup & Saucer, Witch's Star, and Full Finger Web.
- **Mobile & Desktop Ready:** Responsive safe-area HUD, scrollable pattern bar, portrait top/bottom video call split, and multi-touch draggable virtual hands.
- **No-Camera Testing:** Interactive Virtual Hands (drag with mouse or touch, scroll wheel to spread fingers) + synthetic `captureStream()` video feed for 2-tab call testing.
- **Two-Person Video Calls:** Peer-to-peer WebRTC video/audio + DataChannel hand landmark & pattern sync via a zero-dependency Node.js WebSocket signaling server (`server.js`).

## Run Locally (Full Camera + Video Call)

Requires **Node.js 20+** (no `npm install` needed):

```bash
node server.js
```

Open `http://127.0.0.1:5173`.

## Hosting on GitHub Pages

1. **Solo Mode (Webcam + Virtual Hands):** Works directly on GitHub Pages over HTTPS with zero backend.
2. **2-Person Video Calls on GitHub Pages:** GitHub Pages only serves static files, so deploy `server.js` to any Node host (e.g. Render, Railway, or Fly.io) and pass its WebSocket URL in the query string:

   ```text
   https://<your-username>.github.io/<repo>/?signal=wss://your-signaling-host/ws
   ```
