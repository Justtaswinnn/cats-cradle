/**
 * Verlet physics engine and luminous yarn renderer for Cat's Cradle strings.
 *
 * Supports:
 *  - Pinned finger anchor points updated each frame from hand landmarks
 *  - Shared woven junction nodes so crossing strands pull on each other naturally
 *  - Multi-segment Verlet ropes with gravity sag (slack) and tension tightening
 *  - Smooth Catmull-Rom curve drawing with yarn glow, tension response, and themes
 */

export const YARN_THEMES = {
  iridescent: {
    name: "Iridescent Prism",
    palette: ["#ff6ec7", "#a78bfa", "#38bdf8", "#34d399", "#fbbf24"],
    glowAlpha: 0.55,
    coreColor: "#ffffff",
  },
  crimson: {
    name: "Classic Crimson",
    palette: ["#ff4d6d", "#ff758f", "#ffbe0b", "#fb5607"],
    glowAlpha: 0.5,
    coreColor: "#fff1f2",
  },
  neon: {
    name: "Cyber Neon",
    palette: ["#00f5d4", "#00bbf9", "#f72585", "#b5179e"],
    glowAlpha: 0.65,
    coreColor: "#e0fbfc",
  },
  gold: {
    name: "Moonlight Gold",
    palette: ["#fde68a", "#fbbf24", "#f59e0b", "#fef3c7"],
    glowAlpha: 0.5,
    coreColor: "#fffbeb",
  },
};

const SUBDIVISIONS = 10;
const CONSTRAINT_ITERS = 7;
const DAMPING = 0.9;
const GRAVITY = 0.38;

export class StringSimulation {
  constructor() {
    /** @type {Map<string, { nodes: Array<{x:number,y:number,ox:number,oy:number}>, restRatio: number, colorIdx: number, thickness: number, tension: number }>} */
    this.strands = new Map();
    /** @type {Map<string, { x:number, y:number, ox:number, oy:number }>} */
    this.junctions = new Map();
  }

  clear() {
    this.strands.clear();
    this.junctions.clear();
  }

  /**
   * Advances simulation one frame for the current pattern topology.
   *
   * @param {Object} topology - Output from pattern builder
   * @param {Array<{id:string, a:string, b:string, slack?:number, colorIdx?:number, thickness?:number}>} topology.strands
   * @param {Record<string, {x:number, y:number}>} topology.anchors - Pinned landmark coordinates
   * @param {Array<{id:string, initX:number, initY:number}>} topology.junctionDefs - Shared woven crossings
   * @param {number} dtScale - Normalized frame delta (~1 at 60fps)
   */
  step(topology, dtScale = 1) {
    const { anchors, strands, junctionDefs = [] } = topology;

    // Prune stale junctions and initialize new ones
    const activeJunctionIds = new Set(junctionDefs.map((j) => j.id));
    for (const key of this.junctions.keys()) {
      if (!activeJunctionIds.has(key)) {
        this.junctions.delete(key);
      }
    }

    for (const def of junctionDefs) {
      if (!this.junctions.has(def.id)) {
        this.junctions.set(def.id, {
          x: def.initX,
          y: def.initY,
          ox: def.initX,
          oy: def.initY,
        });
      }
    }

    // Prune stale strands
    const activeStrandIds = new Set(strands.map((s) => s.id));
    for (const key of this.strands.keys()) {
      if (!activeStrandIds.has(key)) {
        this.strands.delete(key);
      }
    }

    // Resolve endpoint position helper (either pinned anchor or dynamic junction)
    const getEndpoint = (ref) => {
      if (anchors[ref]) return { pos: anchors[ref], pinned: true };
      if (this.junctions.has(ref)) return { pos: this.junctions.get(ref), pinned: false };
      return null;
    };

    // Integrate free junctions with mild damping + gravity
    for (const j of this.junctions.values()) {
      const vx = (j.x - j.ox) * 0.85;
      const vy = (j.y - j.oy) * 0.85;
      j.ox = j.x;
      j.oy = j.y;
      j.x += vx;
      j.y += vy + GRAVITY * 0.15 * dtScale;
    }

    // Prepare / integrate each strand's internal Verlet nodes
    const activePairs = [];

    for (const spec of strands) {
      const endA = getEndpoint(spec.a);
      const endB = getEndpoint(spec.b);
      if (!endA || !endB) continue;

      let strand = this.strands.get(spec.id);
      if (!strand) {
        const nodes = [];
        for (let i = 0; i <= SUBDIVISIONS; i++) {
          const t = i / SUBDIVISIONS;
          const x = endA.pos.x + (endB.pos.x - endA.pos.x) * t;
          const y = endA.pos.y + (endB.pos.y - endA.pos.y) * t;
          nodes.push({ x, y, ox: x, oy: y });
        }
        strand = {
          nodes,
          slack: spec.slack ?? 1.06,
          colorIdx: spec.colorIdx ?? 0,
          thickness: spec.thickness ?? 2.8,
          tension: 0,
        };
        this.strands.set(spec.id, strand);
      }

      strand.slack = spec.slack ?? 1.06;
      strand.colorIdx = spec.colorIdx ?? 0;
      strand.thickness = spec.thickness ?? 2.8;

      const nodes = strand.nodes;
      // Verlet integration on interior nodes
      for (let i = 1; i < nodes.length - 1; i++) {
        const n = nodes[i];
        const vx = (n.x - n.ox) * DAMPING;
        const vy = (n.y - n.oy) * DAMPING;
        n.ox = n.x;
        n.oy = n.y;
        n.x += vx;
        n.y += vy + GRAVITY * dtScale;
      }

      activePairs.push({ strand, spec, endA, endB });
    }

    // Solve distance constraints across strands + junctions
    for (let iter = 0; iter < CONSTRAINT_ITERS; iter++) {
      for (const { strand, spec, endA, endB } of activePairs) {
        const nodes = strand.nodes;
        const dxSpan = endB.pos.x - endA.pos.x;
        const dySpan = endB.pos.y - endA.pos.y;
        const directDist = Math.hypot(dxSpan, dySpan);

        // Rest length adapts smoothly: has baseline slack when hands are close,
        // and tightens taut as hands pull apart.
        const minRest = Math.max(24, spec.minRest ?? 55);
        const totalRest = Math.max(minRest, directDist * strand.slack);
        const segLen = totalRest / SUBDIVISIONS;

        // Pin or couple endpoints
        if (endA.pinned) {
          nodes[0].x = endA.pos.x;
          nodes[0].y = endA.pos.y;
        } else {
          const j = endA.pos;
          const mx = (nodes[0].x + j.x) * 0.5;
          const my = (nodes[0].y + j.y) * 0.5;
          nodes[0].x = mx;
          nodes[0].y = my;
          j.x = mx;
          j.y = my;
        }

        const last = nodes.length - 1;
        if (endB.pinned) {
          nodes[last].x = endB.pos.x;
          nodes[last].y = endB.pos.y;
        } else {
          const j = endB.pos;
          const mx = (nodes[last].x + j.x) * 0.5;
          const my = (nodes[last].y + j.y) * 0.5;
          nodes[last].x = mx;
          nodes[last].y = my;
          j.x = mx;
          j.y = my;
        }

        // Distance constraints along chain
        for (let i = 0; i < nodes.length - 1; i++) {
          const p1 = nodes[i];
          const p2 = nodes[i + 1];
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const dist = Math.hypot(dx, dy) || 0.0001;
          const diff = (dist - segLen) / dist;

          const p1Pinned = i === 0 && endA.pinned;
          const p2Pinned = i + 1 === last && endB.pinned;

          if (p1Pinned && p2Pinned) continue;
          if (p1Pinned) {
            p2.x -= dx * diff;
            p2.y -= dy * diff;
          } else if (p2Pinned) {
            p1.x += dx * diff;
            p1.y += dy * diff;
          } else {
            p1.x += dx * diff * 0.5;
            p1.y += dy * diff * 0.5;
            p2.x -= dx * diff * 0.5;
            p2.y -= dy * diff * 0.5;
          }
        }
      }
    }

    // Compute tension metric (0 = slack, 1 = very taut)
    for (const { strand, endA, endB } of activePairs) {
      const directDist = Math.hypot(endB.pos.x - endA.pos.x, endB.pos.y - endA.pos.y);
      let pathLen = 0;
      for (let i = 0; i < strand.nodes.length - 1; i++) {
        const p1 = strand.nodes[i];
        const p2 = strand.nodes[i + 1];
        pathLen += Math.hypot(p2.x - p1.x, p2.y - p1.y);
      }
      const straightness = pathLen > 1 ? Math.min(1, directDist / pathLen) : 1;
      // Map straightness 0.85..1.0 to tension 0..1, boosted by stretch span
      const rawTension = Math.max(0, Math.min(1, (straightness - 0.84) / 0.15));
      strand.tension = strand.tension * 0.75 + rawTension * 0.25;
    }
  }

  /**
   * Renders all simulated strings and woven junctions onto the 2D canvas.
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {string} themeKey
   * @param {number} timeSec
   */
  render(ctx, themeKey, timeSec) {
    const theme = YARN_THEMES[themeKey] || YARN_THEMES.iridescent;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Draw outer luminous glow pass
    for (const strand of this.strands.values()) {
      const color = theme.palette[strand.colorIdx % theme.palette.length];
      const glowBoost = 1 + strand.tension * 0.65;

      ctx.beginPath();
      traceSmoothCurve(ctx, strand.nodes);
      ctx.strokeStyle = color;
      ctx.globalAlpha = theme.glowAlpha * (0.55 + strand.tension * 0.4);
      ctx.shadowColor = color;
      ctx.shadowBlur = 14 * glowBoost;
      ctx.lineWidth = strand.thickness * 2.2;
      ctx.stroke();
    }

    // Draw crisp yarn body + bright inner core highlight
    ctx.shadowBlur = 0;
    for (const strand of this.strands.values()) {
      const color = theme.palette[strand.colorIdx % theme.palette.length];

      ctx.beginPath();
      traceSmoothCurve(ctx, strand.nodes);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.94;
      ctx.lineWidth = strand.thickness * (0.95 + strand.tension * 0.2);
      ctx.stroke();

      // Thin silky core highlight
      ctx.beginPath();
      traceSmoothCurve(ctx, strand.nodes);
      ctx.strokeStyle = theme.coreColor;
      ctx.globalAlpha = 0.35 + strand.tension * 0.35;
      ctx.lineWidth = Math.max(0.8, strand.thickness * 0.34);
      ctx.stroke();
    }

    // Draw subtle woven knots at dynamic junctions
    for (const j of this.junctions.values()) {
      const pulse = 3.2 + Math.sin(timeSec * 4) * 0.5;
      ctx.beginPath();
      ctx.arc(j.x, j.y, pulse, 0, Math.PI * 2);
      ctx.fillStyle = theme.coreColor;
      ctx.globalAlpha = 0.85;
      ctx.shadowColor = theme.palette[0];
      ctx.shadowBlur = 10;
      ctx.fill();
    }

    ctx.restore();
  }
}

/**
 * Traces a smooth quadratic midpoint spline through Verlet rope nodes.
 */
function traceSmoothCurve(ctx, nodes) {
  if (nodes.length < 2) return;
  ctx.moveTo(nodes[0].x, nodes[0].y);
  if (nodes.length === 2) {
    ctx.lineTo(nodes[1].x, nodes[1].y);
    return;
  }
  for (let i = 1; i < nodes.length - 1; i++) {
    const midX = (nodes[i].x + nodes[i + 1].x) * 0.5;
    const midY = (nodes[i].y + nodes[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(nodes[i].x, nodes[i].y, midX, midY);
  }
  const last = nodes[nodes.length - 1];
  ctx.lineTo(last.x, last.y);
}
