/**
 * Cat's Cradle string topology builders.
 *
 * Expects up to two normalized hands sorted left-to-right in screen space:
 *   hands[0] -> "L" (left side of screen)
 *   hands[1] -> "R" (right side of screen)
 *
 * Each hand is an array of 21 screen-space points { x, y }.
 */

export const FINGERTIP_INDICES = [4, 8, 12, 16, 20];

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

/**
 * Builds anchor positions, junction initializers, and strand definitions
 * for the selected Cat's Cradle pattern.
 *
 * @param {string} patternKey
 * @param {Array<Array<{x:number, y:number}>>} hands - Screen-space hand landmarks
 * @returns {{ anchors: Record<string,{x:number,y:number}>, junctionDefs: Array, strands: Array }}
 */
export function buildPatternTopology(patternKey, hands) {
  const anchors = {};
  const junctionDefs = [];
  const strands = [];

  if (!hands || hands.length === 0) {
    return { anchors, junctionDefs, strands };
  }

  // Sort hands left-to-right by wrist/middle-MCP X so topology never flips awkwardly
  const sorted = [...hands].sort((a, b) => a[9].x - b[9].x);

  const registerHand = (prefix, lm) => {
    for (let i = 0; i < lm.length; i++) {
      anchors[`${prefix}_${i}`] = { x: lm[i].x, y: lm[i].y };
    }
  };

  if (sorted.length === 1) {
    // Graceful single-hand cat's cradle loop while waiting for second hand
    const h = sorted[0];
    registerHand("S", h);
    const midX = (h[4].x + h[20].x) * 0.5;
    const midY = (h[4].y + h[20].y) * 0.5;
    junctionDefs.push({ id: "J_solo", initX: midX, initY: midY });

    const tips = [4, 8, 12, 16, 20];
    tips.forEach((tip, idx) => {
      strands.push({
        id: `solo_j_${tip}`,
        a: `S_${tip}`,
        b: "J_solo",
        slack: 1.08,
        minRest: 30,
        colorIdx: idx,
        thickness: 2.5,
      });
    });
    for (let i = 0; i < tips.length - 1; i++) {
      strands.push({
        id: `solo_arc_${tips[i]}_${tips[i + 1]}`,
        a: `S_${tips[i]}`,
        b: `S_${tips[i + 1]}`,
        slack: 1.12,
        minRest: 25,
        colorIdx: i + 1,
        thickness: 2.2,
      });
    }
    return { anchors, junctionDefs, strands };
  }

  // Two hands detected: full Cat's Cradle topology
  const L = sorted[0];
  const R = sorted[1];
  registerHand("L", L);
  registerHand("R", R);

  const mid = (p1, p2, fx = 0.5, fy = 0.5) => ({
    x: p1.x + (p2.x - p1.x) * fx,
    y: p1.y + (p2.y - p1.y) * fy,
  });

  const centerX = (L[9].x + R[9].x) * 0.5;
  const centerY = (L[9].y + R[9].y) * 0.5;

  switch (patternKey) {
    case "jacobs": {
      // Jacob's Ladder: woven multi-diamond lattice across all 5 fingers
      const topC = mid(L[4], R[4]);
      const midC = { x: centerX, y: centerY };
      const botC = mid(L[20], R[20]);
      const leftC = { x: (L[8].x + centerX) * 0.5, y: centerY };
      const rightC = { x: (R[8].x + centerX) * 0.5, y: centerY };

      junctionDefs.push(
        { id: "J_top", initX: topC.x, initY: topC.y },
        { id: "J_mid", initX: midC.x, initY: midC.y },
        { id: "J_bot", initX: botC.x, initY: botC.y },
        { id: "J_left", initX: leftC.x, initY: leftC.y },
        { id: "J_right", initX: rightC.x, initY: rightC.y }
      );

      // Outer rails
      strands.push(
        { id: "jl_rail_top", a: "L_4", b: "R_4", slack: 1.02, colorIdx: 0, thickness: 3.1 },
        { id: "jl_rail_bot", a: "L_20", b: "R_20", slack: 1.03, colorIdx: 1, thickness: 3.1 },
        // Finger-base loops on each hand
        { id: "jl_wrap_L", a: "L_4", b: "L_20", slack: 1.05, colorIdx: 2, thickness: 2.4 },
        { id: "jl_wrap_R", a: "R_4", b: "R_20", slack: 1.05, colorIdx: 2, thickness: 2.4 },
        // Direct rungs
        { id: "jl_idx", a: "L_8", b: "R_8", slack: 1.04, colorIdx: 3, thickness: 2.6 },
        { id: "jl_ring", a: "L_16", b: "R_16", slack: 1.04, colorIdx: 4, thickness: 2.6 },
        // Woven diamond lattice
        { id: "jl_L4_jt", a: "L_4", b: "J_top", slack: 1.02, colorIdx: 1, thickness: 2.5 },
        { id: "jl_R4_jt", a: "R_4", b: "J_top", slack: 1.02, colorIdx: 1, thickness: 2.5 },
        { id: "jl_L8_jl", a: "L_8", b: "J_left", slack: 1.02, colorIdx: 2, thickness: 2.6 },
        { id: "jl_L12_jl", a: "L_12", b: "J_left", slack: 1.02, colorIdx: 2, thickness: 2.6 },
        { id: "jl_R8_jr", a: "R_8", b: "J_right", slack: 1.02, colorIdx: 2, thickness: 2.6 },
        { id: "jl_R12_jr", a: "R_12", b: "J_right", slack: 1.02, colorIdx: 2, thickness: 2.6 },
        { id: "jl_L16_jb", a: "L_16", b: "J_bot", slack: 1.03, colorIdx: 3, thickness: 2.5 },
        { id: "jl_R16_jb", a: "R_16", b: "J_bot", slack: 1.03, colorIdx: 3, thickness: 2.5 },
        // Inner diamond connections
        { id: "jl_jt_jm", a: "J_top", b: "J_mid", slack: 1.01, colorIdx: 0, thickness: 2.4 },
        { id: "jl_jm_jb", a: "J_mid", b: "J_bot", slack: 1.01, colorIdx: 0, thickness: 2.4 },
        { id: "jl_jl_jm", a: "J_left", b: "J_mid", slack: 1.01, colorIdx: 4, thickness: 2.6 },
        { id: "jl_jr_jm", a: "J_right", b: "J_mid", slack: 1.01, colorIdx: 4, thickness: 2.6 },
        { id: "jl_jl_jt", a: "J_left", b: "J_top", slack: 1.02, colorIdx: 3, thickness: 2.2 },
        { id: "jl_jr_jt", a: "J_right", b: "J_top", slack: 1.02, colorIdx: 3, thickness: 2.2 },
        { id: "jl_jl_jb", a: "J_left", b: "J_bot", slack: 1.02, colorIdx: 1, thickness: 2.2 },
        { id: "jl_jr_jb", a: "J_right", b: "J_bot", slack: 1.02, colorIdx: 1, thickness: 2.2 }
      );
      break;
    }

    case "cup": {
      // Cup & Saucer: broad upper rim + suspended central bowl + base saucer
      const cupL = { x: centerX - (R[9].x - L[9].x) * 0.16, y: centerY + 12 };
      const cupR = { x: centerX + (R[9].x - L[9].x) * 0.16, y: centerY + 12 };
      const saucer = { x: centerX, y: (L[20].y + R[20].y) * 0.5 };

      junctionDefs.push(
        { id: "J_cupL", initX: cupL.x, initY: cupL.y },
        { id: "J_cupR", initX: cupR.x, initY: cupR.y },
        { id: "J_saucer", initX: saucer.x, initY: saucer.y }
      );

      strands.push(
        // Rim
        { id: "cup_rim_top", a: "L_4", b: "R_4", slack: 1.01, colorIdx: 0, thickness: 3.2 },
        { id: "cup_rim_idx", a: "L_8", b: "R_8", slack: 1.03, colorIdx: 1, thickness: 2.8 },
        // Bowl sides
        { id: "cup_L4_cl", a: "L_4", b: "J_cupL", slack: 1.04, colorIdx: 2, thickness: 2.7 },
        { id: "cup_L8_cl", a: "L_8", b: "J_cupL", slack: 1.03, colorIdx: 2, thickness: 2.7 },
        { id: "cup_R4_cr", a: "R_4", b: "J_cupR", slack: 1.04, colorIdx: 2, thickness: 2.7 },
        { id: "cup_R8_cr", a: "R_8", b: "J_cupR", slack: 1.03, colorIdx: 2, thickness: 2.7 },
        { id: "cup_base_bridge", a: "J_cupL", b: "J_cupR", slack: 1.05, colorIdx: 3, thickness: 3.0 },
        // Middle/Ring supports
        { id: "cup_L12_cl", a: "L_12", b: "J_cupL", slack: 1.05, colorIdx: 4, thickness: 2.3 },
        { id: "cup_R12_cr", a: "R_12", b: "J_cupR", slack: 1.05, colorIdx: 4, thickness: 2.3 },
        // Saucer
        { id: "cup_L20_s", a: "L_20", b: "J_saucer", slack: 1.04, colorIdx: 0, thickness: 2.9 },
        { id: "cup_R20_s", a: "R_20", b: "J_saucer", slack: 1.04, colorIdx: 0, thickness: 2.9 },
        { id: "cup_cl_s", a: "J_cupL", b: "J_saucer", slack: 1.06, colorIdx: 1, thickness: 2.4 },
        { id: "cup_cr_s", a: "J_cupR", b: "J_saucer", slack: 1.06, colorIdx: 1, thickness: 2.4 },
        { id: "cup_saucer_full", a: "L_20", b: "R_20", slack: 1.1, colorIdx: 3, thickness: 2.5 }
      );
      break;
    }

    case "star": {
      // Witch's Star: central ring of 4 coupled junctions radiating to all 10 fingertips
      const span = Math.max(60, Math.abs(R[9].x - L[9].x) * 0.16);
      junctionDefs.push(
        { id: "J_n", initX: centerX, initY: centerY - span },
        { id: "J_s", initX: centerX, initY: centerY + span },
        { id: "J_w", initX: centerX - span, initY: centerY },
        { id: "J_e", initX: centerX + span, initY: centerY }
      );

      strands.push(
        // Central star diamond
        { id: "st_nw", a: "J_n", b: "J_w", slack: 1.01, colorIdx: 0, thickness: 2.8 },
        { id: "st_ne", a: "J_n", b: "J_e", slack: 1.01, colorIdx: 1, thickness: 2.8 },
        { id: "st_sw", a: "J_s", b: "J_w", slack: 1.01, colorIdx: 2, thickness: 2.8 },
        { id: "st_se", a: "J_s", b: "J_e", slack: 1.01, colorIdx: 3, thickness: 2.8 },
        { id: "st_ns", a: "J_n", b: "J_s", slack: 1.02, colorIdx: 4, thickness: 2.2 },
        { id: "st_we", a: "J_w", b: "J_e", slack: 1.02, colorIdx: 4, thickness: 2.2 },
        // Rays from left hand
        { id: "st_L4_n", a: "L_4", b: "J_n", slack: 1.03, colorIdx: 0, thickness: 2.6 },
        { id: "st_L8_e", a: "L_8", b: "J_e", slack: 1.04, colorIdx: 1, thickness: 2.5 },
        { id: "st_L12_w", a: "L_12", b: "J_w", slack: 1.03, colorIdx: 2, thickness: 2.6 },
        { id: "st_L16_s", a: "L_16", b: "J_s", slack: 1.04, colorIdx: 3, thickness: 2.5 },
        { id: "st_L20_s", a: "L_20", b: "J_s", slack: 1.04, colorIdx: 4, thickness: 2.6 },
        // Rays from right hand
        { id: "st_R4_n", a: "R_4", b: "J_n", slack: 1.03, colorIdx: 0, thickness: 2.6 },
        { id: "st_R8_w", a: "R_8", b: "J_w", slack: 1.04, colorIdx: 1, thickness: 2.5 },
        { id: "st_R12_e", a: "R_12", b: "J_e", slack: 1.03, colorIdx: 2, thickness: 2.6 },
        { id: "st_R16_s", a: "R_16", b: "J_s", slack: 1.04, colorIdx: 3, thickness: 2.5 },
        { id: "st_R20_s", a: "R_20", b: "J_s", slack: 1.04, colorIdx: 4, thickness: 2.6 },
        // Perimeter frame
        { id: "st_top", a: "L_4", b: "R_4", slack: 1.05, colorIdx: 1, thickness: 2.2 },
        { id: "st_bot", a: "L_20", b: "R_20", slack: 1.05, colorIdx: 3, thickness: 2.2 }
      );
      break;
    }

    case "web": {
      // Full Finger Web: connects all matching fingers + adjacent cross-bridges
      const tips = [4, 8, 12, 16, 20];
      tips.forEach((tip, idx) => {
        strands.push({
          id: `web_direct_${tip}`,
          a: `L_${tip}`,
          b: `R_${tip}`,
          slack: 1.05,
          colorIdx: idx,
          thickness: 2.9,
        });
      });

      for (let i = 0; i < tips.length - 1; i++) {
        const t1 = tips[i];
        const t2 = tips[i + 1];
        strands.push(
          {
            id: `web_x1_${t1}_${t2}`,
            a: `L_${t1}`,
            b: `R_${t2}`,
            slack: 1.07,
            colorIdx: i + 1,
            thickness: 2.0,
          },
          {
            id: `web_x2_${t2}_${t1}`,
            a: `L_${t2}`,
            b: `R_${t1}`,
            slack: 1.07,
            colorIdx: i + 2,
            thickness: 2.0,
          },
          {
            id: `web_L_loop_${t1}_${t2}`,
            a: `L_${t1}`,
            b: `L_${t2}`,
            slack: 1.08,
            colorIdx: i,
            thickness: 2.1,
          },
          {
            id: `web_R_loop_${t1}_${t2}`,
            a: `R_${t1}`,
            b: `R_${t2}`,
            slack: 1.08,
            colorIdx: i,
            thickness: 2.1,
          }
        );
      }
      break;
    }

    case "classic":
    default: {
      // Classic Cradle (Opening A):
      // Thumbs & pinkies form the outer frame while index & middle fingers
      // weave a central suspended X-diamond.
      const jCenter = { x: centerX, y: centerY };
      const jLeft = { x: (L[12].x + centerX) * 0.5, y: (L[12].y + centerY) * 0.5 };
      const jRight = { x: (R[12].x + centerX) * 0.5, y: (R[12].y + centerY) * 0.5 };

      junctionDefs.push(
        { id: "J_center", initX: jCenter.x, initY: jCenter.y },
        { id: "J_left", initX: jLeft.x, initY: jLeft.y },
        { id: "J_right", initX: jRight.x, initY: jRight.y }
      );

      strands.push(
        // Outer top and bottom strings across hands
        { id: "cc_top", a: "L_4", b: "R_4", slack: 1.03, colorIdx: 0, thickness: 3.1 },
        { id: "cc_bottom", a: "L_20", b: "R_20", slack: 1.05, colorIdx: 1, thickness: 3.1 },

        // Palm/thumb-to-pinky wrap loops on each hand
        { id: "cc_wrap_L", a: "L_4", b: "L_20", slack: 1.06, colorIdx: 2, thickness: 2.5 },
        { id: "cc_wrap_R", a: "R_4", b: "R_20", slack: 1.06, colorIdx: 2, thickness: 2.5 },

        // Classic diagonal pick-ups from thumbs/pinkies to index & middle
        { id: "cc_L4_jl", a: "L_4", b: "J_left", slack: 1.03, colorIdx: 3, thickness: 2.6 },
        { id: "cc_L20_jl", a: "L_20", b: "J_left", slack: 1.03, colorIdx: 3, thickness: 2.6 },
        { id: "cc_L8_jl", a: "L_8", b: "J_left", slack: 1.02, colorIdx: 4, thickness: 2.7 },
        { id: "cc_L12_jl", a: "L_12", b: "J_left", slack: 1.02, colorIdx: 4, thickness: 2.7 },

        { id: "cc_R4_jr", a: "R_4", b: "J_right", slack: 1.03, colorIdx: 3, thickness: 2.6 },
        { id: "cc_R20_jr", a: "R_20", b: "J_right", slack: 1.03, colorIdx: 3, thickness: 2.6 },
        { id: "cc_R8_jr", a: "R_8", b: "J_right", slack: 1.02, colorIdx: 4, thickness: 2.7 },
        { id: "cc_R12_jr", a: "R_12", b: "J_right", slack: 1.02, colorIdx: 4, thickness: 2.7 },

        // Central woven X crossing
        { id: "cc_jl_jc", a: "J_left", b: "J_center", slack: 1.02, colorIdx: 0, thickness: 2.8 },
        { id: "cc_jr_jc", a: "J_right", b: "J_center", slack: 1.02, colorIdx: 0, thickness: 2.8 },
        { id: "cc_L8_R12_x", a: "L_8", b: "J_center", slack: 1.03, colorIdx: 1, thickness: 2.4 },
        { id: "cc_R8_L12_x", a: "R_8", b: "J_center", slack: 1.03, colorIdx: 1, thickness: 2.4 },
        { id: "cc_L16_jc", a: "L_16", b: "J_center", slack: 1.06, colorIdx: 2, thickness: 2.3 },
        { id: "cc_R16_jc", a: "R_16", b: "J_center", slack: 1.06, colorIdx: 2, thickness: 2.3 },

        // Direct index & middle crossbars
        { id: "cc_idx_bar", a: "L_8", b: "R_8", slack: 1.04, colorIdx: 4, thickness: 2.4 },
        { id: "cc_ring_bar", a: "L_16", b: "R_16", slack: 1.06, colorIdx: 2, thickness: 2.2 }
      );
      break;
    }
  }

  return { anchors, junctionDefs, strands };
}
