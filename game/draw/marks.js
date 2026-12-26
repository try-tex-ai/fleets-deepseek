/**
 * Crisp 2D marks over the WebGL battle: owner rings, defense arcs, count
 * badges, flying-fleet badges, the score, and the drag.
 *
 * Given its own canvas (sized to screen dots by index.js) and nothing else:
 *
 *   const marks = createMarks(canvas);
 *   marks.draw(frame);
 *
 * frame = {
 *   state, flight, view, camera, tick, reducedMotion, width, height,
 * }
 *
 * The visual language is simple enough to read in a fight on a phone:
 *
 *   - a round pill at a world's rim is how many ships orbit there;
 *   - a pointed pennant with one chevron is a friendly fleet on its way;
 *   - a pointed pennant with two chevrons, a tinted body and an inward pip is
 *     a hostile fleet or a hostile force attacking a world;
 *   - a bright white-rimmed pill on the drag line is how many ships an order
 *     will launch.
 *
 * The drag is a luminous white-gold beam with a thick dark outline, a soft
 * halo, a glowing start node, a large notched arrowhead, and a mid-line
 * chevron so its direction survives a finger over the target. Source worlds
 * wear a bright owner-tinted ring with four pips and a send-count pill on
 * their own beam; the destination wears a bold double reticle with cardinal
 * crosshair ticks and diagonal pips. Every beam converges on that one target
 * ring, and the whole drag draws after everything else.
 *
 * Every badge carries its owner's shape and colour (circle for side 0,
 * hexagon for side 1, dashed grey for neutral), so ownership survives without
 * colour. Rings and arcs belong to the map and transform through the camera;
 * badges and the score keep a constant screen size anchored to the camera so
 * close-ups stay sharp, aligned and unclipped.
 *
 * Planet counts and attack badges are placed purely and deterministically
 * (layoutMarks): they avoid each other, the HUD, the worlds, other worlds'
 * orbits at normal phone scales, and the canvas edge, and they never move
 * aside for a flying fleet. The live picture caps labelScale at 1.4 (page.js
 * caps it too); the direct layoutMarks API still accepts up to 2.5 for
 * renderer tests, like render.js. A displaced count badge is tied back to its
 * world by a quiet owner-coloured thread.
 *
 * A flying fleet's number is different: it keeps one fixed offset from the
 * rules fleet's own position through the whole flight, easing none, dodging
 * nothing, and passes straight over worlds, planet badges, other fleet
 * numbers and the HUD. When the fleet lands, its flying number disappears and
 * the planet/attack badge takes over. The drag is drawn after everything
 * else, so it always wins.
 */

import { ORBIT_RINGS, ringRadius } from './flight.js';
import {
  SHIELD_MAX_CHARGES,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  TICK_RATE,
} from '../rules/world.js';
import {
  VIEW_WIDTH,
  VIEW_HEIGHT,
  worldToCanvas,
} from '../render.js';
import {
  SIDE_COLORS,
  SIDE_COLORS_LIGHT,
  SIDE_COLORS_DARK,
  SIDE_SHAPES,
  SIDE_NAMES,
  PLANET_DRAW_SCALE,
  NEUTRAL,
  TEXT,
  TEXT_MUTED,
  OUTLINE,
  BADGE_FILL,
  BADGE_STROKE,
  DEFENSE_TRACK,
  SOURCE_HIGHLIGHT,
  TARGET_HIGHLIGHT,
} from '../theme.js';

const TAU = Math.PI * 2;
const LABEL_SCALE_MIN = 1;
const LABEL_SCALE_MAX = 1.4;
const LAYOUT_SCALE_MAX = 2.5;
const LABEL_EDGE_MARGIN = 4;
const LABEL_GAP = 2;
const HOLD_GAP = 0.25;
const LABEL_DIRECTIONS = 24;
const LABEL_RINGS = 6;
const LABEL_RINGS_LARGE = 10;
const LABEL_RINGS_HUGE = 14;
const LABEL_FIRST_RING_STEP = 12;
const LABEL_RING_STEP = 14;
const LABEL_RING_GROWTH = 6;
const LABEL_DIRECTION_OFFSETS = [
  0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8, 9, -9, 10, -10,
  11, -11, 12,
];
const GRID_SEARCH_OFFSETS = (() => {
  const offsets = [];
  for (let dy = -32; dy <= 32; dy += 1) {
    for (let dx = -32; dx <= 32; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      offsets.push({ dx, dy, d: dx * dx + dy * dy });
    }
  }
  offsets.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
  return offsets;
})();
const LOCAL_GRID_OFFSETS = (() => {
  const offsets = [];
  for (let dy = -8; dy <= 8; dy += 1) {
    for (let dx = -8; dx <= 8; dx += 1) {
      offsets.push({ dx, dy, d: dx * dx + dy * dy });
    }
  }
  offsets.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
  return offsets;
})();

const PLANET_BADGE = { height: 26, size: 16, paddingX: 5, gap: 0.1 };
const ATTACK_BADGE = { height: 26, size: 15, paddingX: 4.5, gap: 0.1 };
const FLEET_BADGE = { height: 26, size: 15, paddingX: 4.5, gap: 0.1 };
const SEND_BADGE = { height: 28, size: 17, paddingX: 5.5, gap: 0.1 };
const SHIELD_CLOCK = {
  height: 22,
  size: 13.5,
  paddingX: 5.5,
  gap: 0.12,
  iconRadius: 5.6,
  iconGap: 4.6,
};
const SHIELD_HUD = {
  height: 26,
  pip: 7.2,
  gap: 4.8,
  labelSize: 12.5,
  labelGap: 6,
  paddingX: 8,
};
// The player's cool shield language: a cyan-white pressure bubble, distinct
// from the side-0 ownership ring, the defense arc and the attack ring.
const SHIELD_CORE = '#e6faff';
const SHIELD_RIM = '#6fdcff';
const SHIELD_GLOW = '#2b9fe0';
const SHIELD_REFUSE = '#ff7a5c';
const SHIELD_REFUSE_LIGHT = '#ffd6ad';
const SHIELD_CLOCK_FILL = 'rgba(4, 18, 30, 0.95)';
const SHIELD_HIT_PERIOD = 10;
const SHIELD_HIT_PHASE = 4;
const DRAG_GOLD = '#ffcc55';
// A flying fleet's badge centre sits this far above the rules fleet's own
// position, in logical pixels at labelScale 1. It is the same vector for the
// whole flight: no obstacle search, no side picking, no clamp, no easing.
const FLEET_BADGE_OFFSET = { x: 0, y: -26 };

const TAG_POINT = 0.3;
const MARKER_RADIUS = 0.27;
const MARKER_GAP = 0.16;
const THREAT_ICON_WIDTH = 0.44;
const THREAT_ICON_GAP = 0.14;
const POINTER_PIP_LENGTH = 4.5;
const PLANET_EDGE_CLEAR = 22;
const DEFENSE_RING_OFFSET = 10.2;
const THREAT_RING_OFFSET = 17.4;
export const EASE_PER_TICK = 6;
const RETURN_PER_TICK = 2.5;
const FLEET_CLEAR_RADIUS = 24;
const FLEET_SIDE_TILT = 0.55;
const FLEET_SIDE_MIN = 0.12;
const MEMORY_TTL_TICKS = 600;
const HUD_NAME_BASE = 18;
const HUD_COUNT_BASE = 14;
const HUD_ICON_RADIUS = 9;
const HUD_GAP = 7;
const HUD_LEAD_BASE = 13.5;
const WARN_COLOR = '#ffe5ae';

// A small geometric stroke alphabet, drawn by hand so numbers and words never
// depend on a font being installed. Coordinates run x 0..0.56, y 0..1.
export const GLYPHS = {
  '0': { w: 0.56, s: [[[0.16, 0], [0.40, 0], [0.56, 0.16], [0.56, 0.84], [0.40, 1], [0.16, 1], [0, 0.84], [0, 0.16], [0.16, 0]]] },
  '1': { w: 0.46, s: [[[0.04, 0.20], [0.27, 0], [0.27, 1]], [[0.04, 1], [0.44, 1]]] },
  '2': { w: 0.56, s: [[[0.02, 0.16], [0.17, 0], [0.40, 0], [0.56, 0.14], [0.56, 0.40], [0.42, 0.54], [0.13, 0.57], [0.02, 0.72], [0.02, 0.86], [0.17, 1], [0.40, 1], [0.56, 0.85]]] },
  '3': { w: 0.56, s: [[[0.03, 0.13], [0.17, 0], [0.40, 0], [0.56, 0.14], [0.56, 0.39], [0.42, 0.51], [0.20, 0.51]], [[0.42, 0.51], [0.56, 0.63], [0.56, 0.86], [0.41, 1], [0.17, 1], [0.03, 0.87]]] },
  '4': { w: 0.56, s: [[[0.44, 0], [0.02, 0.66], [0.56, 0.66]], [[0.44, 0], [0.44, 1]]] },
  '5': { w: 0.56, s: [[[0.54, 0], [0.07, 0], [0.07, 0.44], [0.39, 0.44], [0.56, 0.58], [0.56, 0.85], [0.41, 1], [0.17, 1], [0.03, 0.87]]] },
  '6': { w: 0.56, s: [[[0.52, 0.04], [0.40, 0], [0.17, 0], [0.03, 0.16], [0.03, 0.84], [0.17, 1], [0.41, 1], [0.56, 0.85], [0.56, 0.62], [0.42, 0.48], [0.06, 0.48]]] },
  '7': { w: 0.56, s: [[[0.02, 0], [0.56, 0], [0.24, 1]]] },
  '8': { w: 0.56, s: [[[0.16, 0], [0.40, 0], [0.54, 0.13], [0.54, 0.37], [0.41, 0.50], [0.15, 0.50], [0.02, 0.37], [0.02, 0.13], [0.16, 0]], [[0.15, 0.50], [0.41, 0.50], [0.56, 0.63], [0.56, 0.86], [0.42, 1], [0.14, 1], [0, 0.86], [0, 0.63], [0.15, 0.50]]] },
  '9': { w: 0.56, s: [[[0.04, 0.96], [0.16, 1], [0.39, 1], [0.54, 0.84], [0.54, 0.16], [0.40, 0], [0.16, 0], [0.02, 0.15], [0.02, 0.38], [0.16, 0.52], [0.51, 0.52]]] },
  A: { w: 0.56, s: [[[0, 1], [0, 0.26], [0.14, 0], [0.42, 0], [0.56, 0.26], [0.56, 1]], [[0.03, 0.59], [0.53, 0.59]]] },
  B: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.38, 0], [0.52, 0.13], [0.52, 0.36], [0.38, 0.48], [0, 0.48]], [[0.38, 0.48], [0.55, 0.61], [0.55, 0.86], [0.41, 1], [0, 1]]] },
  C: { w: 0.56, s: [[[0.56, 0.15], [0.41, 0], [0.16, 0], [0.02, 0.14], [0.02, 0.86], [0.16, 1], [0.41, 1], [0.56, 0.85]]] },
  D: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.33, 0], [0.56, 0.21], [0.56, 0.79], [0.33, 1], [0, 1]]] },
  E: { w: 0.56, s: [[[0.56, 0], [0, 0], [0, 1], [0.56, 1]], [[0, 0.50], [0.44, 0.50]]] },
  F: { w: 0.54, s: [[[0.54, 0], [0, 0], [0, 1]], [[0, 0.50], [0.42, 0.50]]] },
  G: { w: 0.56, s: [[[0.54, 0.14], [0.40, 0], [0.16, 0], [0.02, 0.15], [0.02, 0.85], [0.16, 1], [0.40, 1], [0.56, 0.86], [0.56, 0.52], [0.30, 0.52]]] },
  H: { w: 0.56, s: [[[0, 0], [0, 1]], [[0.56, 0], [0.56, 1]], [[0, 0.50], [0.56, 0.50]]] },
  I: { w: 0.48, s: [[[0.24, 0], [0.24, 1]], [[0.07, 0], [0.41, 0]], [[0.07, 1], [0.41, 1]]] },
  J: { w: 0.52, s: [[[0.06, 0], [0.46, 0]], [[0.32, 0], [0.32, 0.82], [0.20, 1], [0.08, 0.93], [0.02, 0.78]]] },
  K: { w: 0.56, s: [[[0, 0], [0, 1]], [[0.54, 0], [0, 0.52]], [[0.18, 0.40], [0.56, 1]]] },
  L: { w: 0.54, s: [[[0, 0], [0, 1], [0.54, 1]]] },
  M: { w: 0.60, s: [[[0, 1], [0, 0], [0.30, 0.56], [0.60, 0], [0.60, 1]]] },
  N: { w: 0.56, s: [[[0, 1], [0, 0], [0.56, 1], [0.56, 0]]] },
  O: { w: 0.56, s: [[[0.16, 0], [0.40, 0], [0.56, 0.16], [0.56, 0.84], [0.40, 1], [0.16, 1], [0, 0.84], [0, 0.16], [0.16, 0]]] },
  P: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.39, 0], [0.56, 0.15], [0.56, 0.43], [0.39, 0.57], [0, 0.57]]] },
  Q: { w: 0.58, s: [[[0.16, 0], [0.40, 0], [0.56, 0.16], [0.56, 0.78], [0.40, 0.94], [0.16, 0.94], [0, 0.78], [0, 0.16], [0.16, 0]], [[0.34, 0.68], [0.58, 1.02]]] },
  R: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.38, 0], [0.52, 0.13], [0.52, 0.38], [0.38, 0.50], [0, 0.50]], [[0.25, 0.50], [0.56, 1]]] },
  S: { w: 0.56, s: [[[0.54, 0.12], [0.40, 0], [0.16, 0], [0.02, 0.13], [0.02, 0.36], [0.16, 0.48], [0.39, 0.52], [0.56, 0.65], [0.56, 0.86], [0.41, 1], [0.16, 1], [0.02, 0.88]]] },
  T: { w: 0.56, s: [[[0, 0], [0.56, 0]], [[0.28, 0], [0.28, 1]]] },
  U: { w: 0.56, s: [[[0, 0], [0, 0.82], [0.15, 1], [0.41, 1], [0.56, 0.82], [0.56, 0]]] },
  V: { w: 0.56, s: [[[0, 0], [0.28, 1], [0.56, 0]]] },
  W: { w: 0.62, s: [[[0, 0], [0.16, 1], [0.31, 0.30], [0.46, 1], [0.62, 0]]] },
  X: { w: 0.56, s: [[[0, 0], [0.56, 1]], [[0.56, 0], [0, 1]]] },
  Y: { w: 0.56, s: [[[0, 0], [0.28, 0.50], [0.56, 0]], [[0.28, 0.50], [0.28, 1]]] },
  Z: { w: 0.56, s: [[[0, 0], [0.56, 0], [0, 1], [0.56, 1]]] },
  ' ': { w: 0.30, s: [] },
  '·': { w: 0.30, s: [[[0.13, 0.50], [0.17, 0.50]]] },
  '-': { w: 0.44, s: [[[0.06, 0.50], [0.38, 0.50]]] },
};

export function glyphWidth(text, size, gap = 0.14) {
  let width = 0;
  for (const ch of String(text)) {
    const glyph = GLYPHS[ch];
    width += (glyph ? glyph.w : 0.5) * size + gap * size;
  }
  return Math.max(0, width - gap * size);
}

export function vectorText(ctx, text, x, top, size, options = {}) {
  const {
    color = '#f7fbff',
    align = 'left',
    weight = 0.17,
    gap = 0.14,
    outline = 0,
    outlineColor = 'rgba(2,5,13,0.96)',
    under = 0,
    underColor = '#63ccff',
  } = options;
  const value = String(text);
  const width = glyphWidth(value, size, gap);
  const startX = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  const core = Math.max(1.25, size * weight);
  const strokes = (style, lineWidth) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let px = startX;
    for (const ch of value) {
      const glyph = GLYPHS[ch];
      if (glyph) {
        for (const line of glyph.s) {
          ctx.beginPath();
          for (let i = 0; i < line.length; i += 1) {
            const gx = px + line[i][0] * size;
            const gy = top + line[i][1] * size;
            if (i === 0) ctx.moveTo(gx, gy);
            else ctx.lineTo(gx, gy);
          }
          ctx.stroke();
        }
        px += (glyph.w + gap) * size;
      } else {
        px += (0.5 + gap) * size;
      }
    }
  };
  ctx.save();
  if (outline > 0) strokes(outlineColor, core + outline * 2);
  if (under > 0) strokes(underColor, core + under * 2);
  strokes(color, core);
  ctx.restore();
  return width;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function sanitizeLabelScale(value, max = LABEL_SCALE_MAX) {
  const scale = Number(value);
  if (!Number.isFinite(scale)) return 1;
  return clamp(scale, LABEL_SCALE_MIN, max);
}

function countText(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '0';
  return String(Math.round(number));
}

function ownerColor(owner) {
  return owner === 0 || owner === 1 ? SIDE_COLORS[owner] : NEUTRAL;
}

function ownerLight(owner) {
  return owner === 0 || owner === 1 ? SIDE_COLORS_LIGHT[owner] : TEXT_MUTED;
}

function ownerShape(owner) {
  return owner === 0 || owner === 1 ? SIDE_SHAPES[owner] : 'dashed';
}

function shieldTicksOf(planet) {
  const ticks = Number(planet && planet.shieldTicks);
  return Number.isFinite(ticks) && ticks > 0 ? ticks : 0;
}

function shieldRatioOf(planet) {
  return clamp(shieldTicksOf(planet) / SHIELD_TICKS, 0, 1);
}

function shieldSecondsOf(planet) {
  return Math.max(1, Math.ceil(shieldTicksOf(planet) / TICK_RATE));
}

function shieldRingScale(scale) {
  return clamp(Math.sqrt(scale), 1, 1.65);
}

function shieldRadiusFor(extent, ringScale, zoom = 1) {
  return extent + 5 * ringScale * zoom;
}

function lastShieldHitTick(state, planetId) {
  if (!state || !Array.isArray(state.events)) return null;
  let last = null;
  for (const event of state.events) {
    if (!event || event.type !== 'shieldHit' || event.planet !== planetId) continue;
    const eventTick = Number(event.tick);
    if (!Number.isFinite(eventTick)) continue;
    if (last === null || eventTick > last) last = eventTick;
  }
  return last;
}

function shieldHitState(state, planetId, tick, reducedMotion) {
  const hitTick = lastShieldHitTick(state, planetId);
  if (hitTick === null) return { active: false, strength: 0, live: false };
  const rulesTick = Number.isFinite(Number(state.tick)) ? Number(state.tick) : tick;
  const sinceRules = rulesTick - hitTick;
  const active = sinceRules >= 0 && sinceRules <= SHIELD_HIT_PERIOD;
  if (!active) return { active: false, strength: 0, live: false };
  if (reducedMotion) return { active: true, strength: 1, live: false };
  const sinceSeen = tick - hitTick;
  const live = sinceSeen >= 0 && sinceSeen <= SHIELD_HIT_PERIOD + 4;
  const strength = live
    ? 1 - clamp(Math.max(0, sinceSeen) / (SHIELD_HIT_PERIOD + 2), 0, 1)
    : 0;
  return { active: true, strength, live };
}

function pointRectDistance(px, py, rect) {
  const nx = clamp(px, rect.minX, rect.maxX);
  const ny = clamp(py, rect.minY, rect.maxY);
  return Math.hypot(px - nx, py - ny);
}

function clearShieldHitBearing(
  placements,
  cx,
  cy,
  radius,
  baseBearing,
  ringScale,
) {
  const reach = 18 * ringScale;
  const blockers = [];
  if (Array.isArray(placements)) {
    for (const placement of placements) {
      if (placement && placement.rect) blockers.push(placement.rect);
    }
  }
  const directions = 16;
  for (let i = 0; i < directions; i += 1) {
    const turn = i === 0 ? 0 : (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2);
    const angle = baseBearing + (turn * TAU) / directions;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    let clear = true;
    for (const rect of blockers) {
      if (pointRectDistance(px, py, rect) < reach) {
        clear = false;
        break;
      }
    }
    if (clear) return angle;
  }
  return baseBearing;
}

function boardScale(state) {
  const board = state && state.board ? state.board : null;
  const width =
    board && Number.isFinite(board.width) && board.width > 0 ? board.width : 1000;
  const height =
    board && Number.isFinite(board.height) && board.height > 0 ? board.height : 600;
  return Math.min((VIEW_WIDTH - 56) / width, (VIEW_HEIGHT - 56) / height);
}

function rectFromCenter(x, y, width, height) {
  return {
    minX: x - width / 2,
    minY: y - height / 2,
    maxX: x + width / 2,
    maxY: y + height / 2,
  };
}

function rectsOverlap(a, b, gap = 0) {
  return (
    a.minX - gap < b.maxX &&
    a.maxX + gap > b.minX &&
    a.minY - gap < b.maxY &&
    a.maxY + gap > b.minY
  );
}

function circleRectOverlap(circle, rect, gap = 0) {
  const nx = clamp(circle.x, rect.minX, rect.maxX);
  const ny = clamp(circle.y, rect.minY, rect.maxY);
  const dx = nx - circle.x;
  const dy = ny - circle.y;
  const radius = circle.r + gap;
  return dx * dx + dy * dy < radius * radius;
}

function circleIntersectsRect(circle, rect) {
  return circleRectOverlap(circle, rect, 0);
}

function rectFitsBounds(rect, bounds) {
  const eps = 1;
  return (
    rect.minX >= bounds.minX - eps &&
    rect.minY >= bounds.minY - eps &&
    rect.maxX <= bounds.maxX + eps &&
    rect.maxY <= bounds.maxY + eps
  );
}

function supportAtAngle(halfWidth, halfHeight, angle) {
  return (
    Math.abs(Math.cos(angle)) * halfWidth +
    Math.abs(Math.sin(angle)) * halfHeight
  );
}

function badgeMetrics(text, spec, labelScale, kind = 'planet') {
  const size = spec.size * labelScale;
  const height = spec.height * labelScale;
  const paddingX = spec.paddingX * labelScale;
  const markerRadius = size * MARKER_RADIUS;
  const markerGap = size * MARKER_GAP;
  const textWidth = glyphWidth(text, size, spec.gap);
  const pointed =
    kind === 'fleet' || kind === 'hostile-fleet' || kind === 'attack';
  const tagPoint = pointed ? height * TAG_POINT : 0;
  const chevrons =
    kind === 'attack' || kind === 'hostile-fleet'
      ? 2
      : kind === 'fleet'
        ? 1
        : 0;
  const threatIcon =
    chevrons > 0 ? size * THREAT_ICON_WIDTH : 0;
  const threatGap =
    chevrons > 0 ? size * THREAT_ICON_GAP : 0;
  const contentWidth =
    paddingX * 2 +
    markerRadius * 2 +
    markerGap +
    textWidth +
    threatGap +
    threatIcon;
  const width = Math.max(
    height,
    tagPoint * 2 + contentWidth,
  );
  const pip =
    kind === 'attack' || kind === 'hostile-fleet'
      ? POINTER_PIP_LENGTH * labelScale
      : 0;
  const halfDiagonal = Math.hypot(width / 2, height / 2) + pip * 0.5;
  return {
    size,
    height,
    paddingX,
    width,
    markerRadius,
    markerGap,
    textWidth,
    tagPoint,
    threatIcon,
    threatGap,
    chevrons,
    pip,
    halfDiagonal,
  };
}

function shieldClockMetrics(text, labelScale) {
  const size = SHIELD_CLOCK.size * labelScale;
  const height = SHIELD_CLOCK.height * labelScale;
  const paddingX = SHIELD_CLOCK.paddingX * labelScale;
  const iconRadius = SHIELD_CLOCK.iconRadius * labelScale;
  const iconGap = SHIELD_CLOCK.iconGap * labelScale;
  const textWidth = glyphWidth(text, size, SHIELD_CLOCK.gap);
  const width = paddingX * 2 + iconRadius * 2 + iconGap + textWidth;
  return {
    size,
    height,
    paddingX,
    width,
    iconRadius,
    iconGap,
    textWidth,
    markerRadius: 0,
    markerGap: 0,
    tagPoint: 0,
    threatIcon: 0,
    threatGap: 0,
    chevrons: 0,
    pip: 0,
    halfDiagonal: Math.hypot(width / 2, height / 2),
  };
}

function sanitizeCamera(camera) {
  if (!camera || typeof camera !== 'object') {
    return { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };
  }
  const x = Number(camera.x);
  const y = Number(camera.y);
  const width = Number(camera.width);
  const height = Number(camera.height);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };
  }
  return { x, y, width, height };
}

export function planetVisuals(state) {
  const scale = boardScale(state);
  const list = [];
  const byId = new Map();
  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * scale * PLANET_DRAW_SCALE;
    let extent = radius;
    for (let i = 0; i < ORBIT_RINGS.length; i += 1) {
      extent = Math.max(extent, ringRadius(planet, i) * scale + 6);
    }
    const info = {
      id: planet.id,
      planet,
      center,
      radius,
      extent,
      clearRadius: radius + PLANET_EDGE_CLEAR,
      owner: planet.owner === 0 || planet.owner === 1 ? planet.owner : null,
    };
    list.push(info);
    byId.set(planet.id, info);
  }
  return { list, byId, scale };
}

function attackersByPlanet(state) {
  const map = new Map();
  for (const planet of state.planets) map.set(planet.id, []);
  for (const fleet of state.fleets || []) {
    if (!fleet || !(fleet.count > 0)) continue;
    if (fleet.owner !== 0 && fleet.owner !== 1) continue;
    const atPlanet = fleet.planet !== null && fleet.planet !== undefined;
    const inFlight = fleet.planet === null && fleet.target !== null && fleet.target !== undefined;
    if (!atPlanet && !inFlight) continue;
    const planetId = atPlanet ? fleet.planet : fleet.target;
    const planet = state.planets.find((p) => p.id === planetId);
    if (!planet || planet.owner === fleet.owner) continue;
    const list = map.get(planet.id);
    if (!list) continue;
    let group = list.find((entry) => entry.owner === fleet.owner);
    if (!group) {
      group = { owner: fleet.owner, count: 0, inbound: 0, landed: 0 };
      list.push(group);
    }
    group.count += fleet.count;
    if (atPlanet) group.landed += fleet.count;
    else group.inbound += fleet.count;
  }
  return map;
}

function fleetClusters(flight, state) {
  const clusters = new Map();
  if (flight && Array.isArray(flight.bodies)) {
    for (const body of flight.bodies) {
      if (
        !body ||
        body.state === 'wreck' ||
        !(body.weight > 0) ||
        body.planet !== null ||
        body.target === null ||
        body.fleetId === null ||
        body.fleetId === undefined
      ) {
        continue;
      }
      const center = worldToCanvas(state, body.x, body.y);
      if (!clusters.has(body.fleetId)) {
        clusters.set(body.fleetId, { x: 0, y: 0, n: 0, points: [] });
      }
      const cluster = clusters.get(body.fleetId);
      cluster.x += center.x;
      cluster.y += center.y;
      cluster.n += 1;
      cluster.points.push(center);
    }
  }
  const result = new Map();
  for (const [fleetId, cluster] of clusters.entries()) {
    const x = cluster.x / Math.max(1, cluster.n);
    const y = cluster.y / Math.max(1, cluster.n);
    let radius = 0;
    for (const point of cluster.points) {
      radius = Math.max(radius, Math.hypot(point.x - x, point.y - y));
    }
    result.set(fleetId, { x, y, radius, count: cluster.n });
  }
  return result;
}

// The score strip layout in 1280x720 logical space. Kept pure so both the
// badge layout (which avoids it) and the draw pass agree on its rectangles.
export function hudLayout(state, labelScale) {
  const ls = sanitizeLabelScale(labelScale, LAYOUT_SCALE_MAX);
  const margin = 16 * ls;
  const top = 9 * ls;

  let planets = [0, 0];
  let ships = [0, 0];
  for (const planet of state.planets || []) {
    if (planet.owner === 0 || planet.owner === 1) planets[planet.owner] += 1;
  }
  for (const fleet of state.fleets || []) {
    if (!fleet || !(fleet.count > 0)) continue;
    if (fleet.owner === 0 || fleet.owner === 1) ships[fleet.owner] += fleet.count;
  }

  const leftName = SIDE_NAMES[0].toUpperCase();
  const rightName = SIDE_NAMES[1].toUpperCase();
  const leftCount = `${planets[0]} PLANETS · ${ships[0]} SHIPS`;
  const rightCount = `${ships[1]} SHIPS · ${planets[1]} PLANETS`;

  let nameSize = HUD_NAME_BASE * ls;
  let countSize = HUD_COUNT_BASE * ls;
  let iconSize = HUD_ICON_RADIUS * ls;
  let gapSize = HUD_GAP * ls;

  const measureSide = (name, count) => {
    const nameW = glyphWidth(name, nameSize, 0.14);
    const countW = glyphWidth(count, countSize, 0.11);
    return {
      nameW,
      countW,
      total: iconSize * 2 + gapSize + nameW + gapSize + countW,
    };
  };

  const barMax = 200 * ls;
  const sideGap = 12 * ls;
  const minBar = 90 * ls;
  let side = measureSide(leftName, leftCount);
  let right = measureSide(rightName, rightCount);
  const halfSpace = (VIEW_WIDTH - margin * 2) / 2 - sideGap;
  const maxSideForBar = Math.max(1, halfSpace - minBar / 2);
  const maxSide = Math.max(side.total, right.total);
  if (maxSide > maxSideForBar) {
    const fit = Math.max(0.5, maxSideForBar / maxSide);
    nameSize *= fit;
    countSize *= fit;
    iconSize *= fit;
    gapSize *= fit;
    side = measureSide(leftName, leftCount);
    right = measureSide(rightName, rightCount);
  }
  const centerX = VIEW_WIDTH / 2;
  const leftEnd = margin + side.total;
  const rightStart = VIEW_WIDTH - margin - right.total;
  const barRoom = Math.max(0, Math.min(centerX - leftEnd, rightStart - centerX) - sideGap);
  const barW = Math.max(60 * ls, Math.min(barMax, barRoom * 2));
  const rowH = Math.max(nameSize, countSize, iconSize * 2);
  const barH = 6 * ls;
  const barY = top + (rowH - barH) / 2;
  const leadSize = HUD_LEAD_BASE * ls;
  const leadY = barY + barH + 3 * ls;
  const height = Math.max(top + rowH + 5 * ls, leadY + leadSize + 5 * ls);
  const barX = centerX - barW / 2;
  const leftIconX = margin + iconSize;
  const leftNameX = margin + iconSize * 2 + gapSize;
  const leftCountX = leftNameX + side.nameW + gapSize;
  const rightIconX = VIEW_WIDTH - margin - iconSize;
  const rightNameX = VIEW_WIDTH - margin - iconSize * 2 - gapSize;
  const rightCountX = rightNameX - right.nameW - gapSize;
  const nameTop = top + (rowH - nameSize) / 2;
  const countTop = top + (rowH - countSize) / 2;
  const underlineY = top + rowH + 1.5 * ls;

  const leftPower = planets[0] * 4 + ships[0];
  const rightPower = planets[1] * 4 + ships[1];
  const leader = leftPower > rightPower ? 0 : rightPower > leftPower ? 1 : null;
  const leadText =
    leader === 0 ? `${leftName} LEAD` : leader === 1 ? `${rightName} LEADS` : 'EVEN';
  const leadW = glyphWidth(leadText, leadSize, 0.12);
  const centerHalf = Math.max(barW, leadW) / 2 + 8 * ls;

  let shieldBank = null;
  const rawBank =
    state && Array.isArray(state.shieldBank) ? state.shieldBank[0] : null;
  if (rawBank && Number.isFinite(Number(rawBank.charges))) {
    const charges = clamp(
      Math.floor(Number(rawBank.charges)),
      0,
      SHIELD_MAX_CHARGES,
    );
    const rawRecharge = Number(rawBank.rechargeTicks);
    const rechargeTicks = Number.isFinite(rawRecharge) ? Math.max(0, rawRecharge) : 0;
    const recharge =
      charges < SHIELD_MAX_CHARGES
        ? clamp(rechargeTicks / SHIELD_RECHARGE_TICKS, 0, 1)
        : 0;
    const pipRadius = SHIELD_HUD.pip * ls;
    const slotGap = SHIELD_HUD.gap * ls;
    const padX = SHIELD_HUD.paddingX * ls;
    const label = 'SHIELD';
    const labelSize = SHIELD_HUD.labelSize * ls;
    const labelW = glyphWidth(label, labelSize, 0.12);
    const labelGap = SHIELD_HUD.labelGap * ls;
    const slotsW =
      SHIELD_MAX_CHARGES * pipRadius * 2 +
      (SHIELD_MAX_CHARGES - 1) * slotGap;
    const width = padX * 2 + slotsW + labelGap + labelW;
    const bankHeight = SHIELD_HUD.height * ls;
    const x = margin;
    const y = height + 5 * ls;
    const slotY = y + bankHeight / 2;
    const slots = [];
    for (let i = 0; i < SHIELD_MAX_CHARGES; i += 1) {
      const filling = i === charges && charges < SHIELD_MAX_CHARGES;
      slots.push({
        x: x + padX + pipRadius + i * (pipRadius * 2 + slotGap),
        y: slotY,
        r: pipRadius,
        filled: i < charges,
        filling,
        fill: filling ? recharge : 0,
      });
    }
    shieldBank = {
      charges,
      max: SHIELD_MAX_CHARGES,
      rechargeTicks,
      recharge,
      slots,
      label,
      labelSize,
      labelX: x + padX + slotsW + labelGap,
      labelTop: slotY - labelSize / 2,
      x,
      y,
      width,
      height: bankHeight,
      rect: {
        minX: x - 2 * ls,
        minY: y - ls,
        maxX: x + width + 2 * ls,
        maxY: y + bankHeight + ls,
      },
    };
  }

  const rects = [
    { minX: 0, minY: 0, maxX: leftEnd + 4 * ls, maxY: height },
    { minX: rightStart - 4 * ls, minY: 0, maxX: VIEW_WIDTH, maxY: height },
    {
      minX: Math.max(0, centerX - centerHalf + 4 * ls),
      minY: 0,
      maxX: Math.min(VIEW_WIDTH, centerX + centerHalf - 4 * ls),
      maxY: height,
    },
  ];
  if (shieldBank) rects.push(shieldBank.rect);

  return {
    labelScale: ls,
    margin,
    top,
    height,
    iconSize,
    nameSize,
    countSize,
    gapSize,
    rowH,
    barX,
    barY,
    barW,
    barH,
    leadSize,
    leadY,
    leadText,
    leadW,
    leader,
    underlineY,
    leftPower,
    rightPower,
    leftEnd,
    rightStart,
    leftIconX,
    leftNameX,
    leftCountX,
    rightIconX,
    rightNameX,
    rightCountX,
    nameTop,
    countTop,
    leftName,
    rightName,
    leftCount,
    rightCount,
    side,
    right,
    shieldBank,
    rects,
  };
}

function* labelCandidatePositions(label, labelScale) {
  const stepScale = Math.max(1, labelScale);
  const halfWidth = label.width / 2;
  const halfHeight = label.height / 2;
  const baseClear =
    label.baseClear !== undefined
      ? label.baseClear
      : Math.max(
          0,
          label.baseDistance - supportAtAngle(halfWidth, halfHeight, label.baseAngle),
        );
  const ringDistances = [baseClear];
  let distance = Math.max(
    baseClear + LABEL_FIRST_RING_STEP * stepScale,
    (label.clearRadius || 0) + 6 * stepScale,
  );
  const ringCount =
    labelScale >= 2
      ? LABEL_RINGS_HUGE
      : labelScale > 1
        ? LABEL_RINGS_LARGE
        : LABEL_RINGS;
  for (let ring = 1; ring < ringCount; ring += 1) {
    ringDistances.push(distance);
    distance += (LABEL_RING_STEP + ring * LABEL_RING_GROWTH) * stepScale;
  }
  const angleStep = TAU / LABEL_DIRECTIONS;
  for (let ring = 0; ring < ringDistances.length; ring += 1) {
    const ringDistance = ringDistances[ring];
    for (const offset of LABEL_DIRECTION_OFFSETS) {
      if (ring === 0 && offset === 0) {
        yield { x: label.preferred.x, y: label.preferred.y };
        continue;
      }
      const angle = label.baseAngle + offset * angleStep;
      const support = supportAtAngle(halfWidth, halfHeight, angle);
      const radius = ringDistance + support;
      yield {
        x: label.anchor.x + Math.cos(angle) * radius,
        y: label.anchor.y + Math.sin(angle) * radius,
      };
    }
  }
}

function obstacleHitsRect(obstacle, rect, gap = 0) {
  if (obstacle.kind === 'circle') return circleRectOverlap(obstacle, rect, gap);
  return rectsOverlap(rect, obstacle, gap);
}

function obstacleIsOwn(label, obstacle) {
  if (!label) return false;
  if (
    obstacle.planetId !== undefined &&
    label.ownPlanetId !== undefined &&
    obstacle.planetId === label.ownPlanetId
  ) {
    return true;
  }
  if (
    obstacle.fleetId !== undefined &&
    label.ownFleetId !== undefined &&
    obstacle.fleetId === label.ownFleetId
  ) {
    return true;
  }
  return false;
}

function freeSpotFits(rect, obstacles, bounds, label = null, gapOverride = null) {
  if (!rectFitsBounds(rect, bounds)) return false;
  if (label && label.clearRadius > 0 && label.anchor) {
    if (
      circleRectOverlap(
        { x: label.anchor.x, y: label.anchor.y, r: label.clearRadius + 0.25 },
        rect,
        0,
      )
    ) {
      return false;
    }
  }
  const gap =
    gapOverride !== null && gapOverride !== undefined
      ? gapOverride
      : LABEL_GAP + 0.5 * (label && label.labelScale ? label.labelScale : 1);
  for (const obstacle of obstacles) {
    if (obstacleIsOwn(label, obstacle)) continue;
    if (obstacle.fleetAnchor && label && label.target !== 'fleet') continue;
    if (obstacleHitsRect(obstacle, rect, gap)) return false;
  }
  return true;
}

function badgeHoldGap(label) {
  return LABEL_GAP + 5 * (label && label.labelScale ? label.labelScale : 1);
}

function holdSpotFits(rect, obstacles, bounds, label) {
  if (!rectFitsBounds(rect, bounds)) return false;
  if (label && label.clearRadius > 0 && label.anchor) {
    if (
      circleRectOverlap(
        { x: label.anchor.x, y: label.anchor.y, r: label.clearRadius + 0.25 },
        rect,
        0,
      )
    ) {
      return false;
    }
  }
  const normalGap = LABEL_GAP + 0.5 * (label && label.labelScale ? label.labelScale : 1);
  const badgeGap = badgeHoldGap(label);
  for (const obstacle of obstacles) {
    if (obstacleIsOwn(label, obstacle)) continue;
    if (obstacle.fleetAnchor && label && label.target !== 'fleet') continue;
    if (obstacleHitsRect(obstacle, rect, obstacle.badge ? badgeGap : normalGap)) {
      return false;
    }
  }
  return true;
}

function findFreeGridSpot(label, obstacles, bounds) {
  const scale = label.labelScale || 1;
  const step = Math.max(10, 8 * scale);
  const halfW = label.width / 2;
  const halfH = label.height / 2;
  const anchorX = clamp(
    label.anchor.x,
    bounds.minX + halfW,
    Math.max(bounds.minX + halfW, bounds.maxX - halfW),
  );
  const anchorY = clamp(
    label.anchor.y,
    bounds.minY + halfH,
    Math.max(bounds.minY + halfH, bounds.maxY - halfH),
  );
  for (const offset of GRID_SEARCH_OFFSETS) {
    const x = anchorX + offset.dx * step;
    const y = anchorY + offset.dy * step;
    const rect = rectFromCenter(x, y, label.width, label.height);
    if (freeSpotFits(rect, obstacles, bounds, label)) return { x, y };
  }
  return null;
}

function finalizePlacement(label, x, y, obstacles, side = undefined) {
  const placed = {
    ...label,
    x,
    y,
    rect: rectFromCenter(x, y, label.width, label.height),
  };
  if (label.target === 'fleet' && side !== undefined) placed.side = side;
  const dxAnchor = x - label.anchor.x;
  const dyAnchor = y - label.anchor.y;
  const anchorDistance = Math.hypot(dxAnchor, dyAnchor);
  const nearestEdge =
    anchorDistance -
    supportAtAngle(
      label.width / 2,
      label.height / 2,
      Math.atan2(dyAnchor, dxAnchor),
    );
  placed.displaced =
    nearestEdge > (label.clearRadius || 0) + 8 * (label.labelScale || 1);
  obstacles.push({ kind: 'rect', ...placed.rect, badge: true });
  return placed;
}

function clampLabelPosition(label, x, y, bounds) {
  const halfWidth = label.width / 2;
  const halfHeight = label.height / 2;
  const minX = bounds.minX + halfWidth;
  const maxX = bounds.maxX - halfWidth;
  const minY = bounds.minY + halfHeight;
  const maxY = bounds.maxY - halfHeight;
  return {
    x: maxX >= minX ? clamp(x, minX, maxX) : (bounds.minX + bounds.maxX) / 2,
    y: maxY >= minY ? clamp(y, minY, maxY) : (bounds.minY + bounds.maxY) / 2,
  };
}

function placeLabels(labels, obstacles, bounds) {
  const placements = [];
  for (const label of labels) {
    let found = null;
    for (const candidate of labelCandidatePositions(label, label.labelScale)) {
      const rect = rectFromCenter(candidate.x, candidate.y, label.width, label.height);
      if (freeSpotFits(rect, obstacles, bounds, label)) {
        found = candidate;
        break;
      }
    }
    const chosen =
      found ||
      findFreeGridSpot(label, obstacles, bounds) || {
        x: label.preferred.x,
        y: label.preferred.y,
      };
    const position = clampLabelPosition(label, chosen.x, chosen.y, bounds);
    placements.push(finalizePlacement(label, position.x, position.y, obstacles));
  }
  return placements;
}

function labelKey(label) {
  if (label.target === 'planet') return `p:${label.planetId}`;
  if (label.target === 'attack') return `a:${label.planetId}:${label.owner}`;
  if (label.target === 'fleet') return `f:${label.fleetId}`;
  return `${label.target}:${label.planetId ?? label.fleetId ?? 0}`;
}

function sideComponent(label, ox, oy) {
  const heading = Number.isFinite(label.heading)
    ? label.heading
    : label.baseAngle - Math.PI;
  const fx = Number.isFinite(label.headingCos)
    ? label.headingCos
    : Math.cos(heading);
  const fy = Number.isFinite(label.headingSin)
    ? label.headingSin
    : Math.sin(heading);
  const len = Math.hypot(ox, oy);
  if (!(len > 1e-6)) return 0;
  return (fx * oy - fy * ox) / len;
}

function allowedBySide(label, ox, oy, side) {
  if (label.target !== 'fleet') return true;
  return sideComponent(label, ox, oy) * side >= FLEET_SIDE_MIN;
}

function labelWithSide(label, side) {
  if (label.target !== 'fleet' || !label.sideParams) return label;
  const params = label.sideParams[side > 0 ? 1 : -1];
  if (!params) return label;
  return {
    ...label,
    baseAngle: params.baseAngle,
    baseDistance: params.baseDistance,
    baseClear: params.baseClear,
    preferred: params.preferred,
  };
}

function* candidateOffsets(label, side) {
  const source = labelWithSide(label, side);
  for (const position of labelCandidatePositions(source, label.labelScale)) {
    const ox = position.x - label.anchor.x;
    const oy = position.y - label.anchor.y;
    if (!allowedBySide(label, ox, oy, side)) continue;
    yield { x: ox, y: oy };
  }
}

function limitOffsetStep(previous, target, maxStep) {
  const dx = target.x - previous.x;
  const dy = target.y - previous.y;
  const len = Math.hypot(dx, dy);
  if (!(len > maxStep) || len === 0) return { x: target.x, y: target.y };
  const scale = maxStep / len;
  return { x: previous.x + dx * scale, y: previous.y + dy * scale };
}

function wrapAngle(angle) {
  let value = angle % TAU;
  if (value > Math.PI) value -= TAU;
  if (value <= -Math.PI) value += TAU;
  return value;
}

function stepOffsetToward(previous, targetOffset, maxStep) {
  const r0 = Math.hypot(previous.x, previous.y);
  const r1 = Math.hypot(targetOffset.x, targetOffset.y);
  if (r0 < 1e-3) return limitOffsetStep(previous, targetOffset, maxStep);
  const a0 = Math.atan2(previous.y, previous.x);
  const a1 = Math.atan2(targetOffset.y, targetOffset.x);
  const da = wrapAngle(a1 - a0);
  const maxArc = maxStep / Math.max(r0, 1);
  const na = a0 + clamp(da, -maxArc, maxArc);
  let nr = r0;
  if (r1 > r0) {
    nr = r0 + clamp(r1 - r0, 0, maxStep);
  } else if (Math.abs(da) <= maxArc + 1e-6) {
    nr = r0 + clamp(r1 - r0, -maxStep, 0);
  }
  const next = { x: Math.cos(na) * nr, y: Math.sin(na) * nr };
  return limitOffsetStep(previous, next, maxStep);
}

function preferredOffsetFor(label, side) {
  if (label.target === 'fleet' && label.sideParams) {
    const params = label.sideParams[side > 0 ? 1 : -1];
    if (params) return { x: params.offsetX, y: params.offsetY };
  }
  return {
    x: label.preferred.x - label.anchor.x,
    y: label.preferred.y - label.anchor.y,
  };
}

function findFreeOffsetGrid(label, obstacles, bounds, prevOffset, side) {
  const scale = label.labelScale || 1;
  const step = Math.max(10, 8 * scale);
  const halfW = label.width / 2;
  const halfH = label.height / 2;
  const anchorX = clamp(
    label.anchor.x,
    bounds.minX + halfW,
    Math.max(bounds.minX + halfW, bounds.maxX - halfW),
  );
  const anchorY = clamp(
    label.anchor.y,
    bounds.minY + halfH,
    Math.max(bounds.minY + halfH, bounds.maxY - halfH),
  );
  const stepX = Math.round(prevOffset.x / step);
  const stepY = Math.round(prevOffset.y / step);
  for (const local of LOCAL_GRID_OFFSETS) {
    const x = anchorX + (stepX + local.dx) * step;
    const y = anchorY + (stepY + local.dy) * step;
    const ox = x - label.anchor.x;
    const oy = y - label.anchor.y;
    if (!allowedBySide(label, ox, oy, side)) continue;
    const rect = rectFromCenter(x, y, label.width, label.height);
    if (freeSpotFits(rect, obstacles, bounds, label)) return { x: ox, y: oy };
  }
  let best = null;
  let bestCost = Infinity;
  for (const grid of GRID_SEARCH_OFFSETS) {
    const x = anchorX + grid.dx * step;
    const y = anchorY + grid.dy * step;
    const ox = x - label.anchor.x;
    const oy = y - label.anchor.y;
    if (!allowedBySide(label, ox, oy, side)) continue;
    const rect = rectFromCenter(x, y, label.width, label.height);
    if (!freeSpotFits(rect, obstacles, bounds, label)) continue;
    const cost = Math.hypot(ox - prevOffset.x, oy - prevOffset.y);
    if (cost < bestCost) {
      bestCost = cost;
      best = { x: ox, y: oy };
      if (cost <= step * 0.75) break;
    }
  }
  return best;
}

function placeFreshOffset(label, obstacles, bounds, preferredSide) {
  const sides =
    label.target === 'fleet'
      ? [preferredSide, -preferredSide]
      : [1];
  for (const side of sides) {
    for (const offset of candidateOffsets(label, side)) {
      const rect = rectFromCenter(
        label.anchor.x + offset.x,
        label.anchor.y + offset.y,
        label.width,
        label.height,
      );
      if (freeSpotFits(rect, obstacles, bounds, label)) {
        return { x: offset.x, y: offset.y, side };
      }
    }
  }
  for (const side of sides) {
    const grid = findFreeOffsetGrid(label, obstacles, bounds, { x: 0, y: 0 }, side);
    if (grid) return { ...grid, side };
  }
  const offset = preferredOffsetFor(label, sides[0]);
  return { ...offset, side: sides[0] };
}

function freshFleetOffset(label, obstacles, bounds) {
  const preferredSide = label.sidePreference || 1;
  let best = null;
  for (const side of [preferredSide, -preferredSide]) {
    const preferred = preferredOffsetFor(label, side);
    for (const offset of candidateOffsets(label, side)) {
      const rect = rectFromCenter(
        label.anchor.x + offset.x,
        label.anchor.y + offset.y,
        label.width,
        label.height,
      );
      if (!freeSpotFits(rect, obstacles, bounds, label)) continue;
      const cost =
        Math.hypot(offset.x - preferred.x, offset.y - preferred.y) +
        0.15 * Math.hypot(offset.x, offset.y);
      if (!best || cost < best.cost - 1e-9) {
        best = { x: offset.x, y: offset.y, side, cost };
      }
    }
  }
  if (best) return best;
  for (const side of [preferredSide, -preferredSide]) {
    const grid = findFreeOffsetGrid(
      label,
      obstacles,
      bounds,
      preferredOffsetFor(label, side),
      side,
    );
    if (grid) return { ...grid, side };
  }
  const offset = preferredOffsetFor(label, preferredSide);
  return { ...offset, side: preferredSide };
}

function findTargetOffset(label, obstacles, bounds, prevOffset, prefOffset, side) {
  const badgeGap = badgeHoldGap(label);
  const step = Math.max(1, EASE_PER_TICK * label.labelScale);
  const findPass = (comfortableOnly) => {
    let best = null;
    let bestCost = Infinity;
    for (const offset of candidateOffsets(label, side)) {
      const rect = rectFromCenter(
        label.anchor.x + offset.x,
        label.anchor.y + offset.y,
        label.width,
        label.height,
      );
      if (!freeSpotFits(rect, obstacles, bounds, label)) continue;
      if (comfortableOnly) {
        let tight = false;
        for (const obstacle of obstacles) {
          if (!obstacle.badge || obstacleIsOwn(label, obstacle)) continue;
          if (obstacleHitsRect(obstacle, rect, badgeGap)) {
            tight = true;
            break;
          }
        }
        if (tight) continue;
      }
      const dPrev = Math.hypot(offset.x - prevOffset.x, offset.y - prevOffset.y);
      const dPref = Math.hypot(offset.x - prefOffset.x, offset.y - prefOffset.y);
      const cost = dPrev + dPref * 0.25;
      if (cost >= bestCost - 1e-9) continue;
      if (
        pathIsClear(
          label,
          obstacles,
          bounds,
          prevOffset,
          offset,
          step,
          HOLD_GAP,
          10,
        )
      ) {
        best = offset;
        bestCost = cost;
        if (cost < step) break;
      }
    }
    return best;
  };
  const comfortable = findPass(true);
  if (comfortable) return comfortable;
  const free = findPass(false);
  if (free) return free;
  const grid = findFreeOffsetGrid(label, obstacles, bounds, prevOffset, side);
  if (
    grid &&
    pathIsClear(label, obstacles, bounds, prevOffset, grid, step, HOLD_GAP, 10)
  ) {
    return grid;
  }
  return null;
}

function pathIsClear(label, obstacles, bounds, from, to, maxStep, gap, limit = 10) {
  let current = { x: from.x, y: from.y };
  for (let i = 0; i < limit; i += 1) {
    const distance = Math.hypot(to.x - current.x, to.y - current.y);
    if (distance < 0.75) return true;
    const next = stepOffsetToward(current, to, Math.max(1, maxStep));
    const rect = rectFromCenter(
      label.anchor.x + next.x,
      label.anchor.y + next.y,
      label.width,
      label.height,
    );
    if (!freeSpotFits(rect, obstacles, bounds, label, gap)) return false;
    current = next;
  }
  return true;
}

function findFreeStep(
  label,
  obstacles,
  bounds,
  prevOffset,
  target,
  maxStep,
  side,
  gap = null,
) {
  const direct = Math.atan2(target.y - prevOffset.y, target.x - prevOffset.x);
  let best = null;
  let bestCost = Infinity;
  for (const fraction of [1, 0.8, 0.6, 0.4, 0.2]) {
    const radius = maxStep * fraction;
    if (!(radius > 0.5)) continue;
    for (let i = 0; i < 24; i += 1) {
      let delta = 0;
      if (i > 0) {
        const step = Math.ceil(i / 2);
        delta = (i % 2 === 1 ? 1 : -1) * step * (TAU / 24);
      }
      const angle = direct + delta;
      const ox = prevOffset.x + Math.cos(angle) * radius;
      const oy = prevOffset.y + Math.sin(angle) * radius;
      if (!allowedBySide(label, ox, oy, side)) continue;
      const rect = rectFromCenter(
        label.anchor.x + ox,
        label.anchor.y + oy,
        label.width,
        label.height,
      );
      if (!freeSpotFits(rect, obstacles, bounds, label, gap)) continue;
      const cost = Math.hypot(ox - target.x, oy - target.y);
      if (cost < bestCost) {
        bestCost = cost;
        best = { x: ox, y: oy };
      }
    }
  }
  return best;
}

function placeLabelsWithMemory(labels, obstacles, bounds, memory, dt, tick) {
  const seq = (memory.__seq = (memory.__seq || 0) + 1) + 0;
  const previousSeq = seq - 1;
  for (const [key, entry] of memory) {
    if (
      entry &&
      Number.isFinite(entry.tick) &&
      Number.isFinite(tick) &&
      tick - entry.tick > MEMORY_TTL_TICKS
    ) {
      memory.delete(key);
    }
  }
  const placedObstacles = [];
  const reservedByKey = new Map();
  for (const label of labels) {
    const key = label.key || labelKey(label);
    label.key = key;
    const stored = memory.get(key);
    const previous =
      stored && stored.seq === previousSeq ? stored : null;
    if (!previous) continue;
    const rect = rectFromCenter(
      label.anchor.x + previous.offsetX,
      label.anchor.y + previous.offsetY,
      label.width,
      label.height,
    );
    const obstacle = { kind: 'rect', ...rect, reservedKey: key, badge: true };
    reservedByKey.set(key, obstacle);
  }

  const placements = [];
  for (const label of labels) {
    const key = label.key;
    const stored = memory.get(key);
    const previous =
      stored && stored.seq === previousSeq ? stored : null;
    reservedByKey.delete(key);
    const reservedList = Array.from(reservedByKey.values());
    const isFleet = label.target === 'fleet';
    const staticForLabel = isFleet
      ? obstacles.filter((obstacle) => !obstacle.orbit && !obstacle.fleetAnchor)
      : obstacles;
    const allObstacles = staticForLabel.concat(
      placedObstacles,
      reservedList,
    );
    const holdObstacles = staticForLabel.concat(placedObstacles);

    let side =
      previous && (previous.side === 1 || previous.side === -1)
        ? previous.side
        : label.sidePreference || 1;
    let prevOffset = previous
      ? { x: previous.offsetX, y: previous.offsetY }
      : null;
    if (
      prevOffset &&
      label.target === 'fleet' &&
      !allowedBySide(label, prevOffset.x, prevOffset.y, side)
    ) {
      const component = sideComponent(label, prevOffset.x, prevOffset.y);
      side = component >= 0 ? 1 : -1;
      if (!allowedBySide(label, prevOffset.x, prevOffset.y, side)) {
        prevOffset = null;
      }
    }

    const prefOffset = preferredOffsetFor(label, side);
    let chosen = null;

    if (prevOffset) {
      const previousRect = rectFromCenter(
        label.anchor.x + prevOffset.x,
        label.anchor.y + prevOffset.y,
        label.width,
        label.height,
      );
      if (holdSpotFits(previousRect, holdObstacles, bounds, label)) {
        chosen = prevOffset;
        if (dt > 0) {
          const preferredRect = rectFromCenter(
            label.anchor.x + prefOffset.x,
            label.anchor.y + prefOffset.y,
            label.width,
            label.height,
          );
          if (freeSpotFits(preferredRect, allObstacles, bounds, label)) {
            const back = stepOffsetToward(
              prevOffset,
              prefOffset,
              RETURN_PER_TICK * label.labelScale * dt,
            );
            if (
              Math.hypot(back.x - prevOffset.x, back.y - prevOffset.y) > 1e-6 &&
              allowedBySide(label, back.x, back.y, side)
            ) {
              const backRect = rectFromCenter(
                label.anchor.x + back.x,
                label.anchor.y + back.y,
                label.width,
                label.height,
              );
              if (freeSpotFits(backRect, allObstacles, bounds, label)) chosen = back;
            }
          }
        }
      } else {
        const ease = Math.max(1, dt) * EASE_PER_TICK * label.labelScale;
        const target = findTargetOffset(
          label,
          allObstacles,
          bounds,
          prevOffset,
          prefOffset,
          side,
        );
        let detour = null;
        if (target) {
          const stepped = stepOffsetToward(prevOffset, target, ease);
          const stepRect = rectFromCenter(
            label.anchor.x + stepped.x,
            label.anchor.y + stepped.y,
            label.width,
            label.height,
          );
          if (freeSpotFits(stepRect, allObstacles, bounds, label)) {
            detour = stepped;
          } else {
            detour = findFreeStep(
              label,
              allObstacles,
              bounds,
              prevOffset,
              target,
              ease,
              side,
            );
          }
        }
        if (!detour) {
          detour = findFreeStep(
            label,
            allObstacles,
            bounds,
            prevOffset,
            target || prefOffset,
            ease,
            side,
            HOLD_GAP,
          );
        }
        if (!detour) {
          detour = findFreeStep(
            label,
            allObstacles,
            bounds,
            prevOffset,
            target || prefOffset,
            ease,
            side,
            0,
          );
        }
        if (!detour) {
          const targetWithoutReserved = findTargetOffset(
            label,
            holdObstacles,
            bounds,
            prevOffset,
            prefOffset,
            side,
          );
          if (targetWithoutReserved) {
            const steppedWithoutReserved = stepOffsetToward(
              prevOffset,
              targetWithoutReserved,
              ease,
            );
            const rectWithoutReserved = rectFromCenter(
              label.anchor.x + steppedWithoutReserved.x,
              label.anchor.y + steppedWithoutReserved.y,
              label.width,
              label.height,
            );
            if (freeSpotFits(rectWithoutReserved, holdObstacles, bounds, label)) {
              detour = steppedWithoutReserved;
            } else {
              detour = findFreeStep(
                label,
                holdObstacles,
                bounds,
                prevOffset,
                targetWithoutReserved,
                ease,
                side,
                0,
              );
            }
          }
        }
        if (!detour) {
          detour = findFreeStep(
            label,
            holdObstacles,
            bounds,
            prevOffset,
            prefOffset,
            ease,
            side,
            0,
          );
        }
        if (detour) {
          chosen = detour;
        } else if (freeSpotFits(previousRect, holdObstacles, bounds, label, 0)) {
          chosen = prevOffset;
        } else {
          chosen = target ? stepOffsetToward(prevOffset, target, ease) : prevOffset;
        }
      }
    }

    if (!chosen) {
      if (label.target === 'fleet' && label.sideParams) {
        chosen = freshFleetOffset(label, allObstacles, bounds);
        if (chosen.side === 1 || chosen.side === -1) side = chosen.side;
      } else {
        chosen = placeFreshOffset(label, allObstacles, bounds, side);
      }
    }

    const position = clampLabelPosition(
      label,
      label.anchor.x + chosen.x,
      label.anchor.y + chosen.y,
      bounds,
    );
    const placed = finalizePlacement(
      label,
      position.x,
      position.y,
      placedObstacles,
      side,
    );
    memory.set(key, {
      offsetX: position.x - label.anchor.x,
      offsetY: position.y - label.anchor.y,
      side,
      tick: Number.isFinite(tick) ? tick : 0,
      seq,
    });
    placements.push(placed);
  }
  return placements;
}

function computeLayout({
  state,
  flight = null,
  view = {},
  labelScale = null,
  hideHud = false,
  camera = null,
  space = 'map',
  memory = null,
  dt = 0,
  tick = 0,
} = {}) {
  const safeView = view || {};
  const scaleMax = space === 'screen' ? LABEL_SCALE_MAX : LAYOUT_SCALE_MAX;
  const scale = sanitizeLabelScale(
    labelScale === null || labelScale === undefined ? safeView.labelScale : labelScale,
    scaleMax,
  );
  const cam = sanitizeCamera(camera);
  const zoomX = VIEW_WIDTH / cam.width;
  const zoomY = VIEW_HEIGHT / cam.height;
  const zoom = Math.min(zoomX, zoomY);
  const screenSpace = space === 'screen';
  const closeUp = !screenSpace && hideHud && Boolean(camera);
  const planets = planetVisuals(state);
  const attackers = attackersByPlanet(state);
  const clusters = fleetClusters(flight, state);
  const viewPlanets = { list: [], byId: new Map(), scale: planets.scale };
  for (const info of planets.list) {
    let center = info.center;
    let radius = info.radius;
    let extent = info.extent;
    let orbitClear = extent + 8;
    let clearRadius = Math.max(
      radius + PLANET_EDGE_CLEAR,
      radius + THREAT_RING_OFFSET + 4,
    );
    if (screenSpace) {
      center = {
        x: (info.center.x - cam.x) * zoomX,
        y: (info.center.y - cam.y) * zoomY,
      };
      radius = info.radius * zoom;
      extent = info.extent * zoom;
      orbitClear = extent + 8 * zoom;
      clearRadius = Math.max(
        radius + PLANET_EDGE_CLEAR,
        radius + THREAT_RING_OFFSET * zoom + 4,
      );
    }
    clearRadius = Math.max(clearRadius, radius * Math.SQRT2 + 2);
    const entry = {
      ...info,
      center,
      radius,
      extent,
      orbitClear,
      clearRadius,
      mapCenter: info.center,
      mapRadius: info.radius,
    };
    viewPlanets.list.push(entry);
    viewPlanets.byId.set(info.id, entry);
  }
  const obstacles = [];
  const labels = [];
  const bounds = closeUp
    ? {
        minX: cam.x + LABEL_EDGE_MARGIN,
        minY: cam.y + LABEL_EDGE_MARGIN,
        maxX: cam.x + cam.width - LABEL_EDGE_MARGIN,
        maxY: cam.y + cam.height - LABEL_EDGE_MARGIN,
      }
    : {
        minX: LABEL_EDGE_MARGIN,
        minY: LABEL_EDGE_MARGIN,
        maxX: VIEW_WIDTH - LABEL_EDGE_MARGIN,
        maxY: VIEW_HEIGHT - LABEL_EDGE_MARGIN,
      };
  const anchorAllowed = (point, pad) => {
    if (closeUp) {
      return (
        point.x >= cam.x &&
        point.x <= cam.x + cam.width &&
        point.y >= cam.y &&
        point.y <= cam.y + cam.height
      );
    }
    if (screenSpace) {
      return (
        point.x >= bounds.minX - pad &&
        point.x <= bounds.maxX + pad &&
        point.y >= bounds.minY - pad &&
        point.y <= bounds.maxY + pad
      );
    }
    return true;
  };

  if (!hideHud) {
    const hud = hudLayout(state, scale);
    obstacles.push({
      kind: 'rect',
      minX: screenSpace ? 0 : cam.x,
      minY: screenSpace ? 0 : cam.y,
      maxX: screenSpace ? VIEW_WIDTH : cam.x + cam.width,
      maxY: screenSpace
        ? hud.height
        : cam.y + (hud.height * cam.height) / VIEW_HEIGHT,
    });
    for (const rect of hud.rects) {
      let mapped = rect;
      if (!screenSpace) {
        mapped = {
          minX: cam.x + (rect.minX * cam.width) / VIEW_WIDTH,
          minY: cam.y + (rect.minY * cam.height) / VIEW_HEIGHT,
          maxX: cam.x + (rect.maxX * cam.width) / VIEW_WIDTH,
          maxY: cam.y + (rect.maxY * cam.height) / VIEW_HEIGHT,
        };
      }
      obstacles.push({ kind: 'rect', ...mapped });
    }
  }

  const relaxOrbits = scale > 2.01 || closeUp;
  for (const info of viewPlanets.list) {
    const worldRect = rectFromCenter(
      info.center.x,
      info.center.y,
      Math.max(1, info.radius * 2),
      Math.max(1, info.radius * 2),
    );
    obstacles.push({
      kind: 'rect',
      ...worldRect,
      planetId: info.id,
      world: true,
    });
    if (relaxOrbits) {
      const half = info.radius + 1;
      obstacles.push({
        kind: 'rect',
        ...rectFromCenter(info.center.x, info.center.y, half * 2, half * 2),
        planetId: info.id,
      });
    } else {
      const circle = {
        kind: 'circle',
        x: info.center.x,
        y: info.center.y,
        r: info.orbitClear,
        planetId: info.id,
        orbit: true,
      };
      if (circleIntersectsRect(circle, bounds)) obstacles.push(circle);
    }
  }
  // Planet own counts first, then attacker counts. Flying fleets are not
  // obstacles for these static badges and never enter the placement pass.
  for (const info of viewPlanets.list) {
    if (!anchorAllowed(info.center, 8 * scale)) continue;
    const planet = info.planet;
    const text = countText(planet.ships);
    const metrics = badgeMetrics(text, PLANET_BADGE, scale, 'planet');
    const baseAngle = Math.PI / 2;
    const support = supportAtAngle(metrics.width / 2, metrics.height / 2, baseAngle);
    const baseClear = info.clearRadius + 4 * scale;
    const baseDistance = baseClear + support;
    labels.push({
      target: 'planet',
      kind: 'planet',
      planetId: planet.id,
      owner: info.owner,
      shape: ownerShape(info.owner),
      accent: ownerColor(info.owner),
      text,
      ...metrics,
      labelScale: scale,
      anchor: info.center,
      preferred: {
        x: info.center.x + Math.cos(baseAngle) * baseDistance,
        y: info.center.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      baseClear,
      clearRadius: info.clearRadius,
      ownPlanetId: planet.id,
    });
  }

  const ringScale = shieldRingScale(scale);

  for (const info of viewPlanets.list) {
    if (!anchorAllowed(info.center, 8 * scale)) continue;
    const list = attackers.get(info.id) || [];
    for (const group of list) {
      const text = countText(group.count);
      const metrics = badgeMetrics(text, ATTACK_BADGE, scale, 'attack');
      const baseAngle = -Math.PI / 2;
      const support = supportAtAngle(metrics.width / 2, metrics.height / 2, baseAngle);
      const barrier =
        shieldTicksOf(info.planet) > 0
          ? Math.max(
              info.clearRadius,
              shieldRadiusFor(info.extent, ringScale, zoom),
            )
          : info.clearRadius;
      const baseClear = barrier + 4 * scale + metrics.pip;
      const baseDistance = baseClear + support;
      labels.push({
        target: 'attack',
        kind: 'attack',
        planetId: info.id,
        owner: group.owner,
        shape: ownerShape(group.owner),
        accent: ownerColor(group.owner),
        text,
        attacking: true,
        inbound: group.inbound,
        landed: group.landed,
        ...metrics,
        labelScale: scale,
        anchor: info.center,
        preferred: {
          x: info.center.x + Math.cos(baseAngle) * baseDistance,
          y: info.center.y + Math.sin(baseAngle) * baseDistance,
        },
        baseAngle,
        baseDistance,
        baseClear,
        clearRadius: info.clearRadius,
        pointerTarget: info.center,
        ownPlanetId: info.id,
      });
    }
  }

  // Raised shields wear a ring-attached seconds capsule on the bubble, placed
  // after count and attack badges so it never covers them. Attack badges
  // clear the bubble (above) and the capsule joins the rim at a free bearing,
  // so a contested world never piles both onto the same rim.
  for (const info of viewPlanets.list) {
    if (!anchorAllowed(info.center, 8 * scale)) continue;
    const planet = info.planet;
    const shieldTicks = shieldTicksOf(planet);
    if (!(shieldTicks > 0)) continue;
    const text = `${shieldSecondsOf(planet)}S`;
    const metrics = shieldClockMetrics(text, scale);
    const bubbleRadius = shieldRadiusFor(info.extent, ringScale, zoom);
    const baseAngle = Math.PI / 4;
    const support = supportAtAngle(metrics.width / 2, metrics.height / 2, baseAngle);
    const baseClear = bubbleRadius + 6 * scale;
    const baseDistance = baseClear + support;
    labels.push({
      target: 'shield',
      kind: 'shield',
      attached: true,
      clock: true,
      planetId: planet.id,
      owner: 0,
      accent: SHIELD_RIM,
      text,
      shieldTicks,
      ratio: shieldRatioOf(planet),
      bubbleRadius,
      ...metrics,
      labelScale: scale,
      anchor: info.center,
      preferred: {
        x: info.center.x + Math.cos(baseAngle) * baseDistance,
        y: info.center.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      baseClear,
      clearRadius: bubbleRadius,
      ownPlanetId: planet.id,
    });
  }

  const fleetLabels = [];
  for (const fleet of state.fleets || []) {
    if (
      !fleet ||
      !(fleet.count > 0) ||
      (fleet.planet !== null && fleet.planet !== undefined) ||
      fleet.target === null ||
      fleet.target === undefined
    ) {
      continue;
    }
    const mapAnchor = worldToCanvas(state, fleet.x, fleet.y);
    const anchor = screenSpace
      ? {
          x: (mapAnchor.x - cam.x) * zoomX,
          y: (mapAnchor.y - cam.y) * zoomY,
        }
      : mapAnchor;
    if (!anchorAllowed(anchor, 18 * scale)) continue;
    const text = countText(fleet.count);
    const targetPlanet = (state.planets || []).find((p) => p.id === fleet.target);
    const targetView = targetPlanet ? viewPlanets.byId.get(targetPlanet.id) : null;
    const hostile = targetPlanet
      ? targetPlanet.owner !== fleet.owner
      : true;
    const metrics = badgeMetrics(
      text,
      FLEET_BADGE,
      scale,
      hostile ? 'hostile-fleet' : 'fleet',
    );
    const heading = Number.isFinite(fleet.angle)
      ? Number(fleet.angle)
      : targetPlanet
        ? Math.atan2(targetPlanet.y - fleet.y, targetPlanet.x - fleet.x)
        : 0;
    fleetLabels.push({
      target: 'fleet',
      kind: hostile ? 'hostile-fleet' : 'fleet',
      fleetId: fleet.id,
      owner: fleet.owner,
      shape: ownerShape(fleet.owner),
      accent: ownerColor(fleet.owner),
      text,
      hostile,
      ...metrics,
      labelScale: scale,
      anchor,
      heading,
      preferred: {
        x: anchor.x + FLEET_BADGE_OFFSET.x * scale,
        y: anchor.y + FLEET_BADGE_OFFSET.y * scale,
      },
      pointerTarget: targetView ? targetView.center : null,
      ownFleetId: fleet.id,
    });
  }

  labels.sort((a, b) => {
    const order = { planet: 0, attack: 1, shield: 2 };
    if (order[a.target] !== order[b.target]) return order[a.target] - order[b.target];
    return a.planetId - b.planetId || (a.owner ?? -1) - (b.owner ?? -1);
  });

  const placed = memory
    ? placeLabelsWithMemory(labels, obstacles, bounds, memory, dt, tick)
    : placeLabels(labels, obstacles, bounds);
  const fleetOffset = {
    x: FLEET_BADGE_OFFSET.x * scale,
    y: FLEET_BADGE_OFFSET.y * scale,
  };
  fleetLabels.sort((a, b) => a.fleetId - b.fleetId);
  const fleetPlacements = fleetLabels.map((label) => {
    const x = label.anchor.x + fleetOffset.x;
    const y = label.anchor.y + fleetOffset.y;
    return {
      ...label,
      x,
      y,
      rect: rectFromCenter(x, y, label.width, label.height),
      displaced: false,
    };
  });
  const planetsOut = new Map();
  const attacksOut = new Map();
  const shieldsOut = new Map();
  const fleetsOut = new Map();
  for (const item of placed) {
    if (item.target === 'planet') planetsOut.set(item.planetId, item);
    else if (item.target === 'attack') {
      attacksOut.set(`${item.planetId}:${item.owner}`, item);
    } else if (item.target === 'shield') {
      const anchorAngle = Math.atan2(
        item.y - item.anchor.y,
        item.x - item.anchor.x,
      );
      item.anchorAngle = anchorAngle;
      item.rimPoint = {
        x: item.anchor.x + Math.cos(anchorAngle) * item.bubbleRadius,
        y: item.anchor.y + Math.sin(anchorAngle) * item.bubbleRadius,
      };
      shieldsOut.set(item.planetId, item);
    }
  }
  for (const item of fleetPlacements) {
    fleetsOut.set(item.fleetId, item);
  }
  return {
    scale,
    planets,
    viewPlanets,
    attackers,
    clusters,
    placements: placed,
    fleetPlacements,
    planetsById: planetsOut,
    attacksByKey: attacksOut,
    shieldsById: shieldsOut,
    fleetsById: fleetsOut,
  };
}

// Pure map-space layout. createMarks passes a persistent `memory` Map plus
// `dt` (ticks since the previous draw) and `tick` for the glide easing.
export function layoutMarks(args = {}) {
  return computeLayout({ ...(args || {}), space: 'map' });
}

function traceOwnerShape(ctx, shape, apothem) {
  ctx.beginPath();
  if (shape === 'hexagon') {
    const radius = apothem / Math.cos(Math.PI / 6);
    for (let i = 0; i < 6; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 3;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  } else {
    ctx.arc(0, 0, apothem, 0, TAU);
  }
}

function drawShapeMarker(ctx, owner, x, y, radius) {
  const shape = ownerShape(owner);
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  ctx.save();
  ctx.translate(x, y);
  if (shape === 'dashed') {
    traceOwnerShape(ctx, 'circle', radius);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.2, radius * 0.42);
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([radius * 0.8, radius * 0.65]);
    }
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  } else {
    traceOwnerShape(ctx, shape, radius * 0.92);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(1.5, radius * 0.34);
    ctx.stroke();
    traceOwnerShape(ctx, shape, radius * 0.84);
    ctx.fillStyle = color;
    ctx.fill();
    traceOwnerShape(ctx, shape, radius * 0.44);
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = Math.max(0.8, radius * 0.16);
    ctx.stroke();
  }
  ctx.restore();
}

function drawOwnerRing(ctx, owner, x, y, radius, ringScale) {
  const shape = ownerShape(owner);
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (shape === 'dashed') {
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 3.6 * ringScale;
    traceOwnerShape(ctx, 'circle', radius + 4.2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.82;
    ctx.lineWidth = 1.9 * ringScale;
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([7 * ringScale, 5 * ringScale]);
    }
    traceOwnerShape(ctx, 'circle', radius + 4.2);
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  } else {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 7 * ringScale;
    traceOwnerShape(ctx, shape, radius + 4.2);
    ctx.stroke();
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 4.6 * ringScale;
    traceOwnerShape(ctx, shape, radius + 4.2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.5 * ringScale;
    traceOwnerShape(ctx, shape, radius + 4.2);
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 1 * ringScale;
    traceOwnerShape(ctx, shape, radius + 2.6);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShieldPip(ctx, slot) {
  const { x, y, r } = slot;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = 'rgba(2, 6, 14, 0.94)';
  ctx.globalAlpha = 1;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = Math.max(2.2, r * 0.52);
  ctx.stroke();
  if (slot.filled) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = 0.98;
    ctx.lineWidth = Math.max(1.5, r * 0.34);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.6, 0, TAU);
    ctx.fillStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.96;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.88, 0, TAU);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = Math.max(0.9, r * 0.16);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = slot.fill > 0 ? 0.75 : 0.44;
    ctx.lineWidth = Math.max(1.4, r * 0.24);
    ctx.stroke();
    if (slot.fill > 0) {
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * slot.fill);
      ctx.strokeStyle = SHIELD_RIM;
      ctx.globalAlpha = 0.98;
      ctx.lineWidth = Math.max(2.0, r * 0.4);
      ctx.stroke();
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r * 0.62, 0, TAU);
      ctx.clip();
      ctx.beginPath();
      const fillHeight = r * 1.24 * slot.fill;
      ctx.rect(x - r, y + r * 0.62 - fillHeight, r * 2, fillHeight);
      ctx.fillStyle = SHIELD_RIM;
      ctx.globalAlpha = 0.44;
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

function drawShieldBank(ctx, hud) {
  const bank = hud.shieldBank;
  if (!bank) return;
  const ls = hud.labelScale;
  ctx.save();
  roundRect(ctx, bank.x, bank.y, bank.width, bank.height, bank.height / 2);
  ctx.fillStyle = 'rgba(3, 8, 16, 0.86)';
  ctx.fill();
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = bank.charges > 0 ? 0.66 : 0.34;
  ctx.lineWidth = 1.2 * ls;
  ctx.stroke();
  ctx.globalAlpha = 1;
  for (const slot of bank.slots) drawShieldPip(ctx, slot);
  vectorText(ctx, bank.label, bank.labelX, bank.labelTop, bank.labelSize, {
    color: bank.charges > 0 ? SHIELD_CORE : TEXT_MUTED,
    weight: 0.17,
    gap: 0.12,
    outline: Math.max(1.4, bank.labelSize * 0.13),
    under: Math.max(0.35, bank.labelSize * 0.025),
    underColor: SHIELD_RIM,
  });
  ctx.restore();
}

function drawRaisedShield(
  ctx,
  x,
  y,
  info,
  planet,
  ringScale,
  tick,
  reducedMotion,
  shieldTicks,
  hit,
  hitBearing,
) {
  const radius = shieldRadiusFor(info.extent, ringScale);
  const ratio = clamp(shieldTicks / SHIELD_TICKS, 0, 1);
  const displayTick = Number.isFinite(Number(tick)) ? Number(tick) : 0;
  const beat =
    ((displayTick + planet.id * 3 + SHIELD_HIT_PHASE) % SHIELD_HIT_PERIOD) /
    SHIELD_HIT_PERIOD;
  const pulse =
    hit.live && !reducedMotion ? hit.strength * (1 - beat) * (1 - beat) : 0;
  const steadyHit = reducedMotion && hit.active ? 0.5 : 0;
  const bearing = Number.isFinite(hitBearing)
    ? hitBearing
    : -Math.PI / 2 + ((planet.id * 1.7) % TAU);
  const innerRadius = Math.max(1, radius - 4.4 * ringScale);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // A faint pressure dome so the bubble reads as a surface, not a wire.
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.05 + 0.22 * pulse + 0.06 * steadyHit;
  ctx.fill();

  // Soft halo outside the rim, swelling with every paced hit.
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = SHIELD_GLOW;
  ctx.globalAlpha = 0.22 + 0.55 * pulse + 0.26 * steadyHit;
  ctx.lineWidth = (12 + 8 * pulse + 4 * steadyHit) * ringScale;
  ctx.stroke();

  // Wide translucent band, then a dark separator and the quiet rim.
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.28 + 0.42 * pulse;
  ctx.lineWidth = (6.2 + 3.2 * pulse) * ringScale;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 4.2 * ringScale;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.44 + 0.52 * pulse + 0.5 * steadyHit;
  ctx.lineWidth = (1.5 + 1.1 * pulse) * ringScale;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, innerRadius, 0, TAU);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 0.22 + 0.38 * pulse + 0.18 * steadyHit;
  ctx.lineWidth = (1.05 + 0.85 * pulse) * ringScale;
  ctx.stroke();

  // Whole-bubble throb: the inner pressure shell flashes all the way round,
  // so an absorbed hit is felt across the shield, not only at one rim point.
  if (pulse > 0.008) {
    ctx.beginPath();
    ctx.arc(x, y, innerRadius, 0, TAU);
    ctx.strokeStyle = SHIELD_GLOW;
    ctx.globalAlpha = 0.34 * pulse;
    ctx.lineWidth = (8 + 4 * pulse) * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, innerRadius, 0, TAU);
    ctx.strokeStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.78 * pulse;
    ctx.lineWidth = (2.2 + 1.2 * pulse) * ringScale;
    ctx.stroke();
  }

  // Sun-side specular arc, so the bubble sits under the map's one sun.
  const sunBearing = -2.31;
  ctx.beginPath();
  ctx.arc(
    x,
    y,
    Math.max(1, radius - 3.2 * ringScale),
    sunBearing - 0.42,
    sunBearing + 0.42,
  );
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 0.5 + 0.35 * pulse;
  ctx.lineWidth = 2.4 * ringScale;
  ctx.stroke();

  // Remaining duration: the bright part of the rim is exactly the time left.
  const start = -Math.PI / 2;
  const end = start + TAU * ratio;
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = SHIELD_GLOW;
  ctx.globalAlpha = 0.62 + 0.2 * pulse;
  ctx.lineWidth = 9.5 * ringScale;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3.3 * ringScale;
  ctx.stroke();
  const capX = x + Math.cos(end) * radius;
  const capY = y + Math.sin(end) * radius;
  ctx.beginPath();
  ctx.arc(capX, capY, 4.4 * ringScale, 0, TAU);
  ctx.fillStyle = OUTLINE;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(capX, capY, 2.8 * ringScale, 0, TAU);
  ctx.fillStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.fill();

  if (pulse > 0.008) {
    // One paced shock ripple, one bright impact arc and a crisp star spark
    // per beat. The spark sits at a bearing clear of every badge.
    const rippleRadius = radius + (3 + beat * 15) * ringScale;
    ctx.beginPath();
    ctx.arc(x, y, rippleRadius, 0, TAU);
    ctx.strokeStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.9 * pulse;
    ctx.lineWidth = (4.4 - 1.8 * beat) * ringScale;
    ctx.stroke();
    const half = 0.38 + 0.26 * (1 - beat);
    ctx.beginPath();
    ctx.arc(x, y, radius, bearing - half, bearing + half);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = 0.72 * pulse;
    ctx.lineWidth = (16 - 3 * beat) * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, radius, bearing - half * 0.85, bearing + half * 0.85);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.98 * pulse;
    ctx.lineWidth = (7 - 2 * beat) * ringScale;
    ctx.stroke();
    const ix = x + Math.cos(bearing) * radius;
    const iy = y + Math.sin(bearing) * radius;
    const nx = -Math.sin(bearing);
    const ny = Math.cos(bearing);
    const reach = (8 + beat * 8) * ringScale;
    const spur = (8.5 - 3 * beat) * ringScale;
    const ax = Math.cos(bearing);
    const ay = Math.sin(bearing);
    ctx.beginPath();
    ctx.moveTo(ix - ax * reach - nx * spur, iy - ay * reach - ny * spur);
    ctx.lineTo(ix + ax * reach + nx * spur, iy + ay * reach + ny * spur);
    ctx.moveTo(ix - ax * reach + nx * spur, iy - ay * reach + ny * spur);
    ctx.lineTo(ix + ax * reach - nx * spur, iy + ay * reach - ny * spur);
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = 0.9 * pulse;
    ctx.lineWidth = 5.4 * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ix - ax * reach - nx * spur, iy - ay * reach - ny * spur);
    ctx.lineTo(ix + ax * reach + nx * spur, iy + ay * reach + ny * spur);
    ctx.moveTo(ix - ax * reach + nx * spur, iy - ay * reach + ny * spur);
    ctx.lineTo(ix + ax * reach - nx * spur, iy + ay * reach - ny * spur);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.98 * pulse;
    ctx.lineWidth = 3 * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, iy, 5.2 * ringScale, 0, TAU);
    ctx.fillStyle = OUTLINE;
    ctx.globalAlpha = 0.9 * pulse;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix, iy, 3.7 * ringScale, 0, TAU);
    ctx.fillStyle = SHIELD_CORE;
    ctx.globalAlpha = Math.min(1, 0.6 + 0.4 * pulse);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix, iy, 2 * ringScale, 0, TAU);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 1;
    ctx.fill();
  } else if (steadyHit > 0) {
    // Reduced motion: one fixed, steady flare with no flicker or ripple.
    const ix = x + Math.cos(bearing) * radius;
    const iy = y + Math.sin(bearing) * radius;
    ctx.beginPath();
    ctx.arc(x, y, radius, bearing - 0.42, bearing + 0.42);
    ctx.strokeStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 4.8 * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, iy, 4.2 * ringScale, 0, TAU);
    ctx.fillStyle = OUTLINE;
    ctx.globalAlpha = 0.8;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix, iy, 2.6 * ringScale, 0, TAU);
    ctx.fillStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.85;
    ctx.fill();
  }
  ctx.restore();
}

function drawHoldRing(ctx, layout, view) {
  const hold = view && view.hold;
  if (!hold || typeof hold !== 'object') return;
  const info = layout.planets.byId.get(hold.planetId);
  if (!info) return;
  const progress = clamp(Number(hold.progress) || 0, 0, 1);
  const canRaise = hold.canRaise === true;
  const touch = view.touch === true;
  const ringScale = shieldRingScale(layout.scale);
  const radius = shieldRadiusFor(info.extent, ringScale);
  const x = info.center.x;
  const y = info.center.y;
  const thick = touch ? 1.55 : 1;
  const bright = canRaise ? SHIELD_CORE : SHIELD_REFUSE_LIGHT;
  const start = -Math.PI / 2;
  const end = start + TAU * progress;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.82;
  ctx.lineWidth = 7.2 * ringScale * thick;
  ctx.stroke();

  if (canRaise) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 3.4 * ringScale * thick;
    ctx.stroke();
    if (progress > 0.0005) {
      ctx.beginPath();
      ctx.arc(x, y, radius, start, end);
      ctx.strokeStyle = SHIELD_GLOW;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = 10 * ringScale * thick;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, radius, start, end);
      ctx.strokeStyle = SHIELD_CORE;
      ctx.globalAlpha = 0.98;
      ctx.lineWidth = 3.8 * ringScale * thick;
      ctx.stroke();
      const cx = x + Math.cos(end) * radius;
      const cy = y + Math.sin(end) * radius;
      ctx.beginPath();
      ctx.arc(cx, cy, 4.8 * ringScale * thick, 0, TAU);
      ctx.fillStyle = OUTLINE;
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, 2.7 * ringScale * thick, 0, TAU);
      ctx.fillStyle = SHIELD_CORE;
      ctx.globalAlpha = 1;
      ctx.fill();
    }
  } else {
    const segments = 10;
    const segAngle = TAU / segments;
    const spanEnd = start + TAU * progress;
    for (let i = 0; i < segments; i += 1) {
      const a0 = start + i * segAngle + 0.1;
      const a1 = a0 + segAngle * 0.62;
      ctx.beginPath();
      ctx.arc(x, y, radius, a0, a1);
      ctx.strokeStyle = SHIELD_REFUSE;
      ctx.globalAlpha = 0.46;
      ctx.lineWidth = 3.2 * ringScale * thick;
      ctx.stroke();
      if (progress > 0.0005) {
        const lit0 = Math.max(a0, start);
        const lit1 = Math.min(a1, spanEnd);
        if (lit1 > lit0 + 1e-4) {
          ctx.beginPath();
          ctx.arc(x, y, radius, lit0, lit1);
          ctx.strokeStyle = SHIELD_REFUSE;
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = 8.4 * ringScale * thick;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, radius, lit0, lit1);
          ctx.strokeStyle = bright;
          ctx.globalAlpha = 0.98;
          ctx.lineWidth = 3.2 * ringScale * thick;
          ctx.stroke();
        }
      }
    }
    if (progress >= 0.999) {
      const markX = x;
      const markY = y - radius;
      const size = 8.2 * ringScale * thick;
      ctx.beginPath();
      ctx.arc(markX, markY, size * 1.4, 0, TAU);
      ctx.fillStyle = 'rgba(12, 4, 4, 0.94)';
      ctx.globalAlpha = 1;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(markX - size, markY - size);
      ctx.lineTo(markX + size, markY + size);
      ctx.moveTo(markX + size, markY - size);
      ctx.lineTo(markX - size, markY + size);
      ctx.strokeStyle = OUTLINE;
      ctx.globalAlpha = 0.96;
      ctx.lineWidth = 4 * ringScale * thick;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(markX - size, markY - size);
      ctx.lineTo(markX + size, markY + size);
      ctx.moveTo(markX + size, markY - size);
      ctx.lineTo(markX - size, markY + size);
      ctx.strokeStyle = SHIELD_REFUSE_LIGHT;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.4 * ringScale * thick;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPlanetMarks(ctx, state, layout, tick, reducedMotion) {
  const ringScale = clamp(Math.sqrt(layout.scale), 1, 1.65);
  for (const info of layout.planets.list) {
    const planet = info.planet;
    const { x, y } = info.center;
    const radius = info.radius;
    const owner = info.owner;
    const color = ownerColor(owner);
    const light = ownerLight(owner);
    const attackers = layout.attackers.get(planet.id) || [];

    drawOwnerRing(ctx, owner, x, y, radius, ringScale);

    // Defense arc: a dark track with a bright arc, so a world losing its
    // defense is visible even over a busy orbit.
    const maxDefense = Number(planet.maxDefense);
    const defense = Number(planet.defense);
    const ratio =
      maxDefense > 0 && Number.isFinite(defense)
        ? clamp(defense / maxDefense, 0, 1)
        : 0;
    const defRadius = radius + DEFENSE_RING_OFFSET;
    const critical = ratio > 0 && ratio < 0.3;
    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(3, 7, 15, 0.62)';
    ctx.lineWidth = 4.8 * ringScale;
    ctx.beginPath();
    ctx.arc(0, 0, defRadius, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = DEFENSE_TRACK;
    ctx.lineWidth = 2.2 * ringScale;
    ctx.beginPath();
    ctx.arc(0, 0, defRadius, 0, TAU);
    ctx.stroke();
    if (ratio > 0) {
      const start = -Math.PI / 2;
      const end = start + TAU * ratio;
      const arcColor = critical ? WARN_COLOR : color;
      const arcAlpha = critical
        ? reducedMotion
          ? 0.96
          : 0.74 + 0.26 * (0.5 + 0.5 * Math.sin(tick * 0.22))
        : 0.96;
      ctx.beginPath();
      ctx.arc(0, 0, defRadius, start, end);
      ctx.strokeStyle = arcColor;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 7 * ringScale;
      ctx.stroke();
      ctx.globalAlpha = arcAlpha;
      ctx.lineWidth = 3 * ringScale;
      ctx.stroke();
      if (ratio < 0.999) {
        const capX = Math.cos(end) * defRadius;
        const capY = Math.sin(end) * defRadius;
        ctx.beginPath();
        ctx.arc(capX, capY, 2.2 * ringScale, 0, TAU);
        ctx.fillStyle = OUTLINE;
        ctx.globalAlpha = 0.9;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(capX, capY, 1.5 * ringScale, 0, TAU);
        ctx.fillStyle = arcColor;
        ctx.globalAlpha = 1;
        ctx.fill();
      }
    }
    if (owner !== null && Number.isFinite(Number(planet.buildProgress))) {
      const progress = clamp(Number(planet.buildProgress), 0, 0.999);
      if (progress > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, radius + 1.7, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
        ctx.strokeStyle = light;
        ctx.globalAlpha = 0.82;
        ctx.lineWidth = 1.7 * ringScale;
        ctx.stroke();
      }
    }
    ctx.restore();

    // Being attacked: segmented outer threat ring in the attacker's colour.
    if (attackers.length > 0) {
      const attackerColor =
        attackers.length > 1 ? TEXT : ownerColor(attackers[0].owner);
      const pulse = reducedMotion
        ? 0.84
        : 0.58 + 0.28 * (0.5 + 0.5 * Math.sin(tick * 0.22));
      const attackRadius = radius + THREAT_RING_OFFSET;
      const segments = 10;
      const segAngle = TAU / segments;
      ctx.save();
      ctx.translate(x, y);
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 3; pass += 1) {
        for (let i = 0; i < segments; i += 1) {
          const a0 = i * segAngle + 0.17;
          const a1 = a0 + segAngle * 0.62;
          ctx.beginPath();
          ctx.arc(0, 0, attackRadius, a0, a1);
          if (pass === 0) {
            ctx.strokeStyle = attackerColor;
            ctx.globalAlpha = 0.22;
            ctx.lineWidth = 8 * ringScale;
          } else if (pass === 1) {
            ctx.strokeStyle = OUTLINE;
            ctx.globalAlpha = 0.60;
            ctx.lineWidth = 5.6 * ringScale;
          } else {
            ctx.strokeStyle = attackerColor;
            ctx.globalAlpha = pulse;
            ctx.lineWidth = 3 * ringScale;
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = pulse;
      ctx.fillStyle = attackerColor;
      for (let i = 0; i < segments; i += 1) {
        const a = i * segAngle + 0.17 + segAngle * 0.31;
        const inner = attackRadius - 5 * ringScale;
        const outer = attackRadius + 0.6 * ringScale;
        const spread = 0.085;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a - spread) * outer, Math.sin(a - spread) * outer);
        ctx.lineTo(Math.cos(a + spread) * outer, Math.sin(a + spread) * outer);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    const shieldTicks = shieldTicksOf(planet);
    if (shieldTicks > 0) {
      const hit = shieldHitState(state, planet.id, tick, reducedMotion);
      let hitBearing = null;
      if (hit.active) {
        const displayTick = Number.isFinite(Number(tick)) ? Number(tick) : 0;
        const pulseIndex = Math.floor(
          (displayTick + planet.id * 3 + SHIELD_HIT_PHASE) / SHIELD_HIT_PERIOD,
        );
        const baseBearing = reducedMotion
          ? -Math.PI / 2 + ((planet.id * 1.7) % TAU)
          : -Math.PI / 2 + ((planet.id * 1.7 + pulseIndex * 2.399) % TAU);
        const viewInfo = layout.viewPlanets.byId.get(planet.id);
        const spaceCenter = viewInfo ? viewInfo.center : { x, y };
        const spaceZoom =
          viewInfo && info.extent > 1e-6
            ? viewInfo.extent / info.extent
            : 1;
        hitBearing = clearShieldHitBearing(
          layout.placements,
          spaceCenter.x,
          spaceCenter.y,
          shieldRadiusFor(info.extent, ringScale) * spaceZoom,
          baseBearing,
          ringScale * spaceZoom,
        );
      }
      drawRaisedShield(
        ctx,
        x,
        y,
        info,
        planet,
        ringScale,
        tick,
        reducedMotion,
        shieldTicks,
        hit,
        hitBearing,
      );
    }
  }
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawConnectors(ctx, placements) {
  for (const placement of placements) {
    if (!placement.displaced || placement.target !== 'planet') continue;
    const anchor = placement.anchor;
    if (!anchor) continue;
    const dx = placement.x - anchor.x;
    const dy = placement.y - anchor.y;
    const distance = Math.hypot(dx, dy);
    if (!(distance > 1)) continue;
    const ux = dx / distance;
    const uy = dy / distance;
    const edge = Math.min(
      Math.abs(ux) > 1e-5 ? placement.width / 2 / Math.abs(ux) : Infinity,
      Math.abs(uy) > 1e-5 ? placement.height / 2 / Math.abs(uy) : Infinity,
    );
    const start = (placement.clearRadius || 0) + 2;
    const end = distance - edge - 1;
    if (end - start < 4) continue;
    const ls = placement.labelScale || 1;
    const x0 = anchor.x + ux * start;
    const y0 = anchor.y + uy * start;
    const x1 = anchor.x + ux * end;
    const y1 = anchor.y + uy * end;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(2.4, 2.6 * ls);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = placement.accent || BADGE_STROKE;
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = Math.max(1.1, 1.3 * ls);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x0, y0, Math.max(1.4, 1.8 * ls), 0, TAU);
    ctx.fillStyle = placement.accent || BADGE_STROKE;
    ctx.fill();
    ctx.restore();
  }
}

function drawShieldClock(ctx, badge) {
  const { x, y, width, height, size, paddingX, iconRadius, iconGap } = badge;
  const ls = badge.labelScale || 1;
  const halfW = width / 2;
  const halfH = height / 2;
  const x0 = x - halfW;
  const y0 = y - halfH;
  const anchor = badge.anchor || { x, y };
  const dx = x - anchor.x;
  const dy = y - anchor.y;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-6 ? dx / len : 1;
  const uy = len > 1e-6 ? dy / len : 0;
  const bubbleRadius = Number.isFinite(badge.bubbleRadius)
    ? badge.bubbleRadius
    : Math.max(0, len - halfW);
  const rimX = anchor.x + ux * bubbleRadius;
  const rimY = anchor.y + uy * bubbleRadius;
  const support = supportAtAngle(halfW, halfH, Math.atan2(uy, ux));
  const edgeX = x - ux * support;
  const edgeY = y - uy * support;
  const ratio = clamp(Number(badge.ratio) || 0, 0, 1);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // A stem joins the capsule to the bubble rim, so the readout is part of
  // the shield and not a fleet-style count pill.
  ctx.beginPath();
  ctx.moveTo(rimX, rimY);
  ctx.lineTo(edgeX, edgeY);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 4.4 * ls;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(rimX, rimY);
  ctx.lineTo(edgeX, edgeY);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.94;
  ctx.lineWidth = 2 * ls;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(rimX, rimY, 4.2 * ls, 0, TAU);
  ctx.fillStyle = OUTLINE;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(rimX, rimY, 2.8 * ls, 0, TAU);
  ctx.fillStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.fill();

  roundRect(ctx, x0, y0, width, height, halfH);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.76;
  ctx.lineWidth = 3 * ls;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = SHIELD_CLOCK_FILL;
  ctx.fill();
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = Math.max(1.05, 1.25 * ls);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // A tiny clock face shows the same remaining time as the rim arc.
  const iconX = x0 + paddingX + iconRadius;
  const iconY = y;
  ctx.beginPath();
  ctx.arc(iconX, iconY, iconRadius, 0, TAU);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 1.5 * ls;
  ctx.stroke();
  const start = -Math.PI / 2;
  const end = start + TAU * ratio;
  ctx.beginPath();
  ctx.arc(iconX, iconY, iconRadius, start, end);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 2.1 * ls;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(iconX, iconY);
  ctx.lineTo(
    iconX + Math.cos(end) * iconRadius * 0.62,
    iconY + Math.sin(end) * iconRadius * 0.62,
  );
  ctx.moveTo(iconX - iconRadius * 0.4, iconY);
  ctx.lineTo(iconX + iconRadius * 0.4, iconY);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 0.86;
  ctx.lineWidth = 1.25 * ls;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(iconX, iconY, 1.6 * ls, 0, TAU);
  ctx.fillStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.fill();

  const textX = iconX + iconRadius + iconGap;
  vectorText(ctx, badge.text, textX, y - size / 2, size, {
    color: SHIELD_CORE,
    align: 'left',
    weight: 0.18,
    gap: 0.12,
    outline: Math.max(1.5, size * 0.11),
    under: Math.max(0.4, size * 0.03),
    underColor: SHIELD_RIM,
  });
  ctx.restore();
}

function drawBadge(ctx, badge) {
  if (badge.kind === 'shield') {
    drawShieldClock(ctx, badge);
    return;
  }
  const { x, y, width, height, size, paddingX, markerRadius, markerGap } = badge;
  const kind = badge.kind || 'planet';
  const ls = badge.labelScale || 1;
  const accent = badge.accent || BADGE_STROKE;
  const tagPoint = badge.tagPoint || 0;
  const owner = badge.owner ?? null;
  const pointed = tagPoint > 0;
  const attack = kind === 'attack';
  const hostileFleet = kind === 'hostile-fleet';
  const send = kind === 'send';
  const width50 = width / 2;
  const height50 = height / 2;
  const x0 = x - width50;
  const x1 = x + width50;
  const y0 = y - height50;
  const y1 = y + height50;

  ctx.save();

  if (badge.pointerTarget && (attack || hostileFleet)) {
    drawPointerPip(ctx, badge);
  }

  ctx.beginPath();
  if (pointed) {
    ctx.moveTo(x0 + tagPoint, y0);
    ctx.lineTo(x1 - tagPoint, y0);
    ctx.lineTo(x1, y);
    ctx.lineTo(x1 - tagPoint, y1);
    ctx.lineTo(x0 + tagPoint, y1);
    ctx.lineTo(x0, y);
    ctx.closePath();
  } else {
    roundRect(ctx, x0, y0, width, height, height50);
  }

  // A dark halo keeps every badge legible over fire, ships and bright worlds.
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.68;
  ctx.lineWidth = (send ? 4.4 : 3.2) * ls;
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = send
    ? 'rgba(3, 7, 16, 0.96)'
    : BADGE_FILL;
  ctx.fill();
  if (attack || hostileFleet) {
    ctx.save();
    ctx.globalAlpha = attack ? 0.22 : 0.15;
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
  }

  ctx.strokeStyle = send ? SOURCE_HIGHLIGHT : accent;
  ctx.globalAlpha = send ? 0.95 : attack ? 0.92 : 0.78;
  ctx.lineWidth = Math.max(1.0, (send ? 1.7 : 1.1) * ls);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const markerX = x0 + tagPoint + paddingX + markerRadius;
  drawShapeMarker(ctx, owner, markerX, y, markerRadius);

  const textX = markerX + markerRadius + markerGap;
  vectorText(ctx, badge.text, textX, y - size / 2, size, {
    color:
      attack
        ? ownerLight(badge.owner)
        : owner === null
          ? '#dbe4f0'
          : TEXT,
    align: 'left',
    weight: 0.18,
    gap: 0.12,
    outline: Math.max(1.6, size * 0.11),
    under: Math.max(0.45, size * 0.03),
    underColor: accent,
  });

  if (badge.threatIcon > 0) {
    const cx = textX + badge.textWidth + badge.threatGap + badge.threatIcon * 0.5;
    const cy = y;
    let ux = 0;
    let uy = 1;
    if (badge.pointerTarget) {
      const dx = badge.pointerTarget.x - x;
      const dy = badge.pointerTarget.y - y;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        ux = dx / len;
        uy = dy / len;
      }
    }
    drawThreatChevrons(
      ctx,
      cx,
      cy,
      ux,
      uy,
      badge.threatIcon,
      ownerLight(badge.owner),
      Math.max(1.2, size * 0.09),
      badge.chevrons || 2,
    );
  }
  ctx.restore();
}

function drawPointerPip(ctx, badge) {
  const dx = badge.pointerTarget.x - badge.x;
  const dy = badge.pointerTarget.y - badge.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 1)) return;
  const ux = dx / len;
  const uy = dy / len;
  const ls = badge.labelScale || 1;
  const halfW = badge.width / 2;
  const halfH = badge.height / 2;
  const edge = Math.min(
    Math.abs(ux) > 1e-5 ? halfW / Math.abs(ux) : Infinity,
    Math.abs(uy) > 1e-5 ? halfH / Math.abs(uy) : Infinity,
  );
  const pip = badge.pip || POINTER_PIP_LENGTH * ls;
  const base = Math.max(0, edge - 2 * ls);
  const tip = edge + pip;
  const halfSpread = 3.4 * ls;
  const px = -uy;
  const py = ux;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(badge.x + ux * tip, badge.y + uy * tip);
  ctx.lineTo(
    badge.x + ux * base + px * halfSpread,
    badge.y + uy * base + py * halfSpread,
  );
  ctx.lineTo(
    badge.x + ux * base - px * halfSpread,
    badge.y + uy * base - py * halfSpread,
  );
  ctx.closePath();
  ctx.fillStyle = badge.accent || BADGE_STROKE;
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = Math.max(1.0, 1.05 * ls);
  ctx.stroke();
  ctx.restore();
}

function drawThreatChevrons(
  ctx,
  cx,
  cy,
  ux,
  uy,
  iconWidth,
  color,
  lineWidth,
  chevrons = 2,
) {
  const px = -uy;
  const py = ux;
  const single = chevrons <= 1;
  const gap = single ? 0 : iconWidth * 0.30;
  const arm = iconWidth * (single ? 0.46 : 0.26);
  const reach = iconWidth * (single ? 0.26 : 0.18);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass += 1) {
    ctx.strokeStyle = pass === 0 ? OUTLINE : color;
    ctx.globalAlpha = pass === 0 ? 0.85 : 1;
    ctx.lineWidth = pass === 0 ? lineWidth + 2 : lineWidth;
    for (let i = 0; i < chevrons; i += 1) {
      const ox = cx + (i - (chevrons - 1) / 2) * gap;
      const oy = cy;
      const tipX = ox + ux * reach;
      const tipY = oy + uy * reach;
      const backX = ox - ux * reach;
      const backY = oy - uy * reach;
      ctx.beginPath();
      ctx.moveTo(backX + px * arm, backY + py * arm);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(backX - px * arm, backY - py * arm);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHud(ctx, state, layout) {
  const hud = hudLayout(state, layout.scale);
  const ls = hud.labelScale;

  if (typeof ctx.createLinearGradient === 'function') {
    const top = ctx.createLinearGradient(0, 0, 0, hud.height * 1.8);
    top.addColorStop(0, 'rgba(3,6,15,0.80)');
    top.addColorStop(0.62, 'rgba(3,6,15,0.30)');
    top.addColorStop(1, 'rgba(3,6,15,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, VIEW_WIDTH, hud.height * 1.8);
  }

  const rowMid = hud.top + hud.rowH / 2;
  drawShapeMarker(ctx, 0, hud.leftIconX, rowMid, hud.iconSize);
  drawShapeMarker(ctx, 1, hud.rightIconX, rowMid, hud.iconSize);

  // Thin owner rules frame the score strip like a compass bar.
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.2 * ls;
  ctx.strokeStyle = SIDE_COLORS[0];
  ctx.globalAlpha = hud.leader === 1 ? 0.38 : 0.72;
  ctx.beginPath();
  ctx.moveTo(hud.margin, hud.underlineY);
  ctx.lineTo(hud.leftEnd, hud.underlineY);
  ctx.stroke();
  ctx.strokeStyle = SIDE_COLORS[1];
  ctx.globalAlpha = hud.leader === 0 ? 0.38 : 0.72;
  ctx.beginPath();
  ctx.moveTo(hud.rightStart, hud.underlineY);
  ctx.lineTo(VIEW_WIDTH - hud.margin, hud.underlineY);
  ctx.stroke();
  ctx.restore();

  vectorText(ctx, hud.leftName, hud.leftNameX, hud.nameTop, hud.nameSize, {
    color: hud.leader === 0 ? SIDE_COLORS_LIGHT[0] : SIDE_COLORS[0],
    weight: 0.20,
    gap: 0.14,
    outline: Math.max(2.0, hud.nameSize * 0.15),
    under: Math.max(0.8, hud.nameSize * 0.045),
    underColor: SIDE_COLORS[0],
  });
  vectorText(ctx, hud.leftCount, hud.leftCountX, hud.countTop, hud.countSize, {
    color: hud.leader === 1 ? '#cbd5e1' : TEXT,
    weight: 0.17,
    gap: 0.11,
    outline: Math.max(1.7, hud.countSize * 0.14),
  });
  vectorText(ctx, hud.rightName, hud.rightNameX, hud.nameTop, hud.nameSize, {
    color: hud.leader === 1 ? SIDE_COLORS_LIGHT[1] : SIDE_COLORS[1],
    align: 'right',
    weight: 0.20,
    gap: 0.14,
    outline: Math.max(2.0, hud.nameSize * 0.15),
    under: Math.max(0.8, hud.nameSize * 0.045),
    underColor: SIDE_COLORS[1],
  });
  vectorText(ctx, hud.rightCount, hud.rightCountX, hud.countTop, hud.countSize, {
    color: hud.leader === 0 ? '#cbd5e1' : TEXT,
    align: 'right',
    weight: 0.17,
    gap: 0.11,
    outline: Math.max(1.7, hud.countSize * 0.14),
  });

  // Tug-of-war bar: who is ahead at a glance.
  const bx = hud.barX;
  const by = hud.barY;
  const bw = hud.barW;
  const bh = hud.barH;
  ctx.save();
  roundRect(ctx, bx - 2.5, by - 2.5, bw + 5, bh + 5, (bh + 5) / 2);
  ctx.fillStyle = 'rgba(2,5,12,0.90)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(203,213,225,0.42)';
  ctx.lineWidth = 1.3 * ls;
  ctx.stroke();
  const total = Math.max(1, hud.leftPower + hud.rightPower);
  const split = clamp(hud.leftPower / total, 0, 1);
  ctx.save();
  roundRect(ctx, bx, by, bw, bh, bh / 2);
  ctx.clip();
  const cut = bx + bw * split;
  if (split > 0) {
    if (typeof ctx.createLinearGradient === 'function') {
      const gb = ctx.createLinearGradient(bx, 0, Math.max(bx + 1, cut), 0);
      gb.addColorStop(0, SIDE_COLORS_DARK[0]);
      gb.addColorStop(0.55, SIDE_COLORS[0]);
      gb.addColorStop(1, SIDE_COLORS_LIGHT[0]);
      ctx.fillStyle = gb;
    } else {
      ctx.fillStyle = SIDE_COLORS[0];
    }
    ctx.fillRect(bx, by, bw * split, bh);
  }
  if (split < 1) {
    if (typeof ctx.createLinearGradient === 'function') {
      const gr = ctx.createLinearGradient(cut, 0, bx + bw, 0);
      gr.addColorStop(0, SIDE_COLORS_LIGHT[1]);
      gr.addColorStop(0.45, SIDE_COLORS[1]);
      gr.addColorStop(1, SIDE_COLORS_DARK[1]);
      ctx.fillStyle = gr;
    } else {
      ctx.fillStyle = SIDE_COLORS[1];
    }
    ctx.fillRect(cut, by, bw * (1 - split), bh);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.24)';
  ctx.fillRect(bx, by, bw, Math.max(1, bh * 0.28));
  ctx.restore();
  ctx.fillStyle = '#fff7e8';
  const markH = bh / 2 + 3.5 * ls;
  const markW = 4 * ls;
  ctx.beginPath();
  ctx.moveTo(cut, by + bh / 2 - markH);
  ctx.lineTo(cut + markW, by + bh / 2);
  ctx.lineTo(cut, by + bh / 2 + markH);
  ctx.lineTo(cut - markW, by + bh / 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.1 * ls;
  ctx.stroke();
  vectorText(ctx, hud.leadText, VIEW_WIDTH / 2, hud.leadY, hud.leadSize, {
    color:
      hud.leader === 0
        ? SIDE_COLORS_LIGHT[0]
        : hud.leader === 1
          ? SIDE_COLORS_LIGHT[1]
          : TEXT_MUTED,
    align: 'center',
    weight: 0.20,
    gap: 0.12,
    outline: Math.max(1.5, hud.leadSize * 0.13),
  });
  ctx.restore();
  drawShieldBank(ctx, hud);
}

export function sendCountFor(state, sourceId) {
  const planet = state.planets.find((p) => p.id === sourceId);
  if (!planet) return 0;
  let total = 0;
  let found = false;
  for (const fleet of state.fleets || []) {
    if (
      fleet &&
      fleet.planet === sourceId &&
      fleet.owner === planet.owner &&
      fleet.count > 0
    ) {
      found = true;
      total += Math.max(1, Math.floor(fleet.count * 0.5));
    }
  }
  if (!found && planet.ships > 0) {
    return Math.max(1, Math.floor(planet.ships * 0.5));
  }
  return total;
}

function dragMetrics(touch, labelScale) {
  const ls = labelScale;
  if (touch) {
    return {
      labelScale: ls,
      lineHalo: 28 + 8 * ls,
      lineGlow: 17 + 5 * ls,
      lineOutline: 10 + 4 * ls,
      lineCore: 5.5 + 2.5 * ls,
      lineSpark: 1.8 + 1.2 * ls,
      arrowSize: 30 + 7 * ls,
      arrowMin: 15 + 2 * ls,
      arrowHalf: 0.8,
      arrowOutline: 3.2 + 1.8 * ls,
      midArrowSize: 12 + 4 * ls,
      startGap: 10 + 6 * ls,
      startGlow: 15 + 5 * ls,
      startOutline: 6.5 + 2.2 * ls,
      startCore: 5 + 2 * ls,
      sourceRingPad: 16 + 9 * ls,
      sourceGlow: 14 + 4 * ls,
      sourceOutline: 8 + 3 * ls,
      sourceCore: 4.5 + 1.8 * ls,
      targetOuterPad: 18 + 17 * ls,
      targetInnerPad: 12 + 10 * ls,
      targetGap: 10 + 4 * ls,
      targetGlow: 18 + 6 * ls,
      targetOutline: 8 + 5 * ls,
      targetCore: 5 + 3 * ls,
      targetSpark: 1.5 + 1.2 * ls,
      targetInnerOutline: 5.2 + 2.9 * ls,
      targetInnerCore: 2.2 + 1.4 * ls,
      tickGap: 4 + 2 * ls,
      tickLength: 12 + 5 * ls,
      tickWidth: 3.8 + 1.8 * ls,
      pipRadius: 4.2 + 1.8 * ls,
      pipGap: 6 + 3 * ls,
      dash: [8 * ls, 6 * ls],
    };
  }
  return {
    labelScale: ls,
    lineHalo: 12,
    lineGlow: 8,
    lineOutline: 7.2,
    lineCore: 4.2,
    lineSpark: 1.6,
    arrowSize: 22,
    arrowMin: 12,
    arrowHalf: 0.8,
    arrowOutline: 3,
    midArrowSize: 12,
    startGap: 7.5,
    startGlow: 10,
    startOutline: 5.6,
    startCore: 4,
    sourceRingPad: 20,
    sourceGlow: 10,
    sourceOutline: 6.4,
    sourceCore: 3.6,
    targetOuterPad: 27,
    targetInnerPad: 17,
    targetGap: 6,
    targetGlow: 12,
    targetOutline: 7.4,
    targetCore: 4.4,
    targetSpark: 1.5,
    targetInnerOutline: 5.6,
    targetInnerCore: 2.6,
    tickGap: 3.5,
    tickLength: 11,
    tickWidth: 3.4,
    pipRadius: 3.4,
    pipGap: 4.5,
    dash: [7, 5],
  };
}

function screenPlanetsFor(state, camera) {
  const cam = sanitizeCamera(camera);
  const zoomX = VIEW_WIDTH / cam.width;
  const zoomY = VIEW_HEIGHT / cam.height;
  const zoom = Math.min(zoomX, zoomY);
  const planets = planetVisuals(state);
  const list = [];
  const byId = new Map();
  for (const info of planets.list) {
    const entry = {
      ...info,
      center: {
        x: (info.center.x - cam.x) * zoomX,
        y: (info.center.y - cam.y) * zoomY,
      },
      radius: info.radius * zoom,
    };
    list.push(entry);
    byId.set(entry.id, entry);
  }
  return { list, byId, scale: planets.scale };
}

function arrowPoints(tipX, tipY, ux, uy, size, halfFactor) {
  const backX = tipX - ux * size;
  const backY = tipY - uy * size;
  const notchX = tipX - ux * size * 0.56;
  const notchY = tipY - uy * size * 0.56;
  const halfW = size * halfFactor;
  const px = -uy;
  const py = ux;
  return [
    { x: tipX, y: tipY },
    { x: backX + px * halfW, y: backY + py * halfW },
    { x: notchX, y: notchY },
    { x: backX - px * halfW, y: backY - py * halfW },
  ];
}

function tracePolygon(ctx, points) {
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 1) {
    if (i === 0) ctx.moveTo(points[i].x, points[i].y);
    else ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
}

function sendFallbackLabel(base, source, metrics, labelScale) {
  const anchor = { x: source.center.x, y: source.center.y };
  const baseAngle = -Math.PI / 2;
  const clearRadius = source.clearRadius;
  const baseClear = clearRadius + 4 * labelScale;
  const baseDistance = baseClear + metrics.height / 2;
  return {
    ...base,
    anchor,
    baseAngle,
    baseDistance,
    baseClear,
    clearRadius,
    preferred: {
      x: anchor.x + Math.cos(baseAngle) * baseDistance,
      y: anchor.y + Math.sin(baseAngle) * baseDistance,
    },
  };
}

export function dragPlan({
  state,
  layout = null,
  view = {},
  touch = false,
  labelScale = 1,
  camera = null,
} = {}) {
  const safeView = view || {};
  if (
    !Array.isArray(safeView.sources) ||
    safeView.sources.length === 0 ||
    !safeView.pointer
  ) {
    return null;
  }
  const rawX = Number(safeView.pointer.x);
  const rawY = Number(safeView.pointer.y);
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return null;
  const ls = sanitizeLabelScale(labelScale);
  const isTouch = touch === true;
  const metrics = dragMetrics(isTouch, ls);
  const cam = sanitizeCamera(camera);
  const zoomX = VIEW_WIDTH / cam.width;
  const zoomY = VIEW_HEIGHT / cam.height;
  const pointer = {
    x: (rawX - cam.x) * zoomX,
    y: (rawY - cam.y) * zoomY,
  };
  const planets =
    layout && layout.viewPlanets && layout.viewPlanets.byId
      ? layout.viewPlanets
      : screenPlanetsFor(state, cam);
  const sourceIds = [];
  for (const id of safeView.sources) {
    if (!sourceIds.includes(id) && planets.byId.has(id)) sourceIds.push(id);
  }
  if (sourceIds.length === 0) return null;
  const targetId = safeView.target;
  const targetInfo =
    targetId !== null &&
    targetId !== undefined &&
    !sourceIds.includes(targetId)
      ? planets.byId.get(targetId) || null
      : null;
  const targetOuterRadius = targetInfo
    ? targetInfo.radius + metrics.targetOuterPad
    : 0;
  const targetInnerRadius = targetInfo
    ? targetInfo.radius + metrics.targetInnerPad
    : 0;
  const targetRing = targetInfo
    ? {
        id: targetInfo.id,
        x: targetInfo.center.x,
        y: targetInfo.center.y,
        center: targetInfo.center,
        radius: targetInfo.radius,
        outerRadius: targetOuterRadius,
        innerRadius: targetInnerRadius,
        tickInner: targetOuterRadius + metrics.tickGap,
        tickOuter: targetOuterRadius + metrics.tickGap + metrics.tickLength,
        ticks: [0, 1, 2, 3].map((i) => {
          const angle = i * (TAU / 4);
          return {
            angle,
            x0: Math.cos(angle) * (targetOuterRadius + metrics.tickGap),
            y0: Math.sin(angle) * (targetOuterRadius + metrics.tickGap),
            x1:
              Math.cos(angle) *
              (targetOuterRadius + metrics.tickGap + metrics.tickLength),
            y1:
              Math.sin(angle) *
              (targetOuterRadius + metrics.tickGap + metrics.tickLength),
          };
        }),
        pips: [1, 3, 5, 7].map((i) => {
          const angle = i * (TAU / 8);
          const radius = targetOuterRadius + metrics.pipGap;
          return { angle, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
        }),
      }
    : null;
  const sources = sourceIds.map((id) => {
    const source = planets.byId.get(id);
    return {
      id,
      source,
      owner: source.owner,
      color: ownerColor(source.owner),
      light: ownerLight(source.owner),
      shape: ownerShape(source.owner),
      center: source.center,
      radius: source.radius,
      ringRadius: source.radius + metrics.sourceRingPad,
    };
  });
  const lines = [];
  const sendLabels = [];
  for (const entry of sources) {
    const { source } = entry;
    if (targetInfo && targetInfo.id === source.id) continue;
    const endX = targetInfo ? targetInfo.center.x : pointer.x;
    const endY = targetInfo ? targetInfo.center.y : pointer.y;
    const dx = endX - source.center.x;
    const dy = endY - source.center.y;
    const distance = Math.hypot(dx, dy);
    const sendCount = sendCountFor(state, entry.id);
    const text = countText(sendCount);
    const sendMetrics = badgeMetrics(text, SEND_BADGE, ls, 'send');
    const baseLabel = {
      kind: 'send',
      sourceId: entry.id,
      owner: entry.owner ?? 0,
      shape: entry.shape,
      accent: entry.color,
      text,
      ...sendMetrics,
      labelScale: ls,
    };
    if (!(distance > 1)) {
      sendLabels.push(sendFallbackLabel(baseLabel, source, sendMetrics, ls));
      continue;
    }
    const ux = dx / distance;
    const uy = dy / distance;
    const startPad = entry.ringRadius + metrics.startGap;
    const endPad = targetRing
      ? targetRing.outerRadius + metrics.targetGap
      : 0;
    const lineLength = distance - startPad - endPad;
    if (lineLength <= 8) {
      sendLabels.push(sendFallbackLabel(baseLabel, source, sendMetrics, ls));
      continue;
    }
    const start = {
      x: source.center.x + ux * startPad,
      y: source.center.y + uy * startPad,
    };
    const tip = {
      x: endX - ux * endPad,
      y: endY - uy * endPad,
    };
    const arrowSize = clamp(
      lineLength * 0.4 + 2,
      metrics.arrowMin,
      metrics.arrowSize,
    );
    const arrow = arrowPoints(
      tip.x,
      tip.y,
      ux,
      uy,
      arrowSize,
      metrics.arrowHalf,
    );
    const midTipDist = Math.min(
      0.58 * lineLength,
      lineLength - arrowSize - 10,
    );
    const midSize = Math.min(
      metrics.midArrowSize,
      midTipDist - metrics.startOutline - 4,
    );
    const midArrow =
      midSize >= 8
        ? arrowPoints(
            start.x + ux * midTipDist,
            start.y + uy * midTipDist,
            ux,
            uy,
            midSize,
            metrics.arrowHalf,
          )
        : null;
    const midBadge = {
      x: start.x + (tip.x - start.x) * 0.42,
      y: start.y + (tip.y - start.y) * 0.42,
    };
    lines.push({
      sourceId: entry.id,
      owner: entry.owner,
      color: entry.color,
      light: entry.light,
      shape: entry.shape,
      source: entry.source,
      sourceRing: entry.ringRadius,
      start,
      tip,
      end: { x: endX, y: endY },
      ux,
      uy,
      distance,
      lineLength,
      arrowSize,
      arrow,
      midArrow,
      startDot: {
        x: start.x,
        y: start.y,
        glow: metrics.startGlow,
        outline: metrics.startOutline,
        core: metrics.startCore,
      },
      sendCount,
      text,
    });
    sendLabels.push({
      ...baseLabel,
      anchor: midBadge,
      baseAngle: uy >= 0 ? -Math.PI / 2 : Math.PI / 2,
      baseDistance: 0,
      baseClear: 0,
      clearRadius: 0,
      preferred: { ...midBadge },
    });
  }
  return {
    touch: isTouch,
    labelScale: ls,
    pointer,
    metrics,
    sourceIds,
    sources,
    targetInfo,
    targetRing,
    lines,
    sendLabels,
  };
}

function strokeDragLine(ctx, line, lineWidth, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(line.start.x, line.start.y);
  ctx.lineTo(line.tip.x, line.tip.y);
  ctx.stroke();
}

function drawDragArrowhead(ctx, points, size, ux, uy, color, metrics) {
  const tip = points[0];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  tracePolygon(ctx, points);
  ctx.globalAlpha = 0.28;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(metrics.lineGlow * 1.1, metrics.arrowOutline * 2.2);
  ctx.stroke();
  ctx.globalAlpha = 0.34;
  ctx.strokeStyle = DRAG_GOLD;
  ctx.lineWidth = Math.max(metrics.lineGlow * 0.8, metrics.arrowOutline * 1.6);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = TARGET_HIGHLIGHT;
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = metrics.arrowOutline;
  ctx.stroke();
  const inner = arrowPoints(tip.x, tip.y, ux, uy, size * 0.54, metrics.arrowHalf);
  tracePolygon(ctx, inner);
  ctx.fillStyle = SOURCE_HIGHLIGHT;
  ctx.fill();
  ctx.restore();
}

function drawStartNode(ctx, dot, color, metrics) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, dot.glow, 0, TAU);
  ctx.globalAlpha = 0.34;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, dot.glow * 0.68, 0, TAU);
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = DRAG_GOLD;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, dot.outline, 0, TAU);
  ctx.fillStyle = OUTLINE;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, dot.core + metrics.startCore * 0.28, 0, TAU);
  ctx.fillStyle = TARGET_HIGHLIGHT;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, dot.core, 0, TAU);
  ctx.fillStyle = SOURCE_HIGHLIGHT;
  ctx.fill();
  ctx.restore();
}

function drawTargetReticle(ctx, ring, metrics) {
  ctx.save();
  ctx.translate(ring.x, ring.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft luminous halo, then the dark-outlined gold-and-white outer ring.
  ctx.beginPath();
  ctx.arc(0, 0, ring.outerRadius, 0, TAU);
  ctx.strokeStyle = DRAG_GOLD;
  ctx.globalAlpha = 0.24;
  ctx.lineWidth = metrics.targetGlow;
  ctx.stroke();
  ctx.strokeStyle = TARGET_HIGHLIGHT;
  ctx.globalAlpha = 0.30;
  ctx.lineWidth = metrics.targetGlow * 0.62;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(0, 0, ring.outerRadius, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = metrics.targetOutline;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, ring.outerRadius, 0, TAU);
  ctx.strokeStyle = TARGET_HIGHLIGHT;
  ctx.lineWidth = metrics.targetCore;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, ring.outerRadius, 0, TAU);
  ctx.strokeStyle = SOURCE_HIGHLIGHT;
  ctx.lineWidth = metrics.targetSpark;
  ctx.stroke();

  // A dashed inner ring keeps the reticle from reading as a plain owner ring.
  if (typeof ctx.setLineDash === 'function') ctx.setLineDash(metrics.dash);
  ctx.beginPath();
  ctx.arc(0, 0, ring.innerRadius, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = metrics.targetInnerOutline;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, ring.innerRadius, 0, TAU);
  ctx.strokeStyle = TARGET_HIGHLIGHT;
  ctx.lineWidth = metrics.targetInnerCore;
  ctx.stroke();
  if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

  // Four long cardinal crosshair ticks outside the ring.
  for (const tick of ring.ticks) {
    ctx.beginPath();
    ctx.moveTo(tick.x0, tick.y0);
    ctx.lineTo(tick.x1, tick.y1);
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = metrics.tickWidth + 4.4 * metrics.labelScale;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = TARGET_HIGHLIGHT;
    ctx.lineWidth = metrics.tickWidth;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tick.x1, tick.y1, metrics.tickWidth * 0.42, 0, TAU);
    ctx.fillStyle = SOURCE_HIGHLIGHT;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2 * metrics.labelScale;
    ctx.stroke();
  }

  // Four bright diagonal pips finish the target crosshair.
  for (const pip of ring.pips) {
    ctx.beginPath();
    ctx.arc(pip.x, pip.y, metrics.pipRadius, 0, TAU);
    ctx.fillStyle = TARGET_HIGHLIGHT;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4 * metrics.labelScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pip.x, pip.y, metrics.pipRadius * 0.42, 0, TAU);
    ctx.fillStyle = SOURCE_HIGHLIGHT;
    ctx.fill();
  }
  ctx.restore();
}

function drawSourceRing(ctx, entry, metrics) {
  ctx.save();
  ctx.translate(entry.center.x, entry.center.y);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, entry.ringRadius, 0, TAU);
  ctx.strokeStyle = entry.light;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = metrics.sourceGlow;
  ctx.stroke();
  ctx.strokeStyle = DRAG_GOLD;
  ctx.globalAlpha = 0.26;
  ctx.lineWidth = metrics.sourceGlow * 0.58;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(0, 0, entry.ringRadius, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = metrics.sourceOutline;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, entry.ringRadius, 0, TAU);
  ctx.strokeStyle = SOURCE_HIGHLIGHT;
  ctx.lineWidth = metrics.sourceCore;
  ctx.stroke();
  for (let i = 0; i < 4; i += 1) {
    const angle = -Math.PI / 2 + i * (TAU / 4);
    const px = Math.cos(angle) * entry.ringRadius;
    const py = Math.sin(angle) * entry.ringRadius;
    ctx.beginPath();
    ctx.arc(px, py, metrics.pipRadius, 0, TAU);
    ctx.fillStyle = entry.light;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4 * metrics.labelScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, metrics.pipRadius * 0.42, 0, TAU);
    ctx.fillStyle = SOURCE_HIGHLIGHT;
    ctx.fill();
  }
  ctx.restore();
}

function drawSendLeader(ctx, badge, metrics) {
  if (!badge.anchor) return;
  const dx = badge.anchor.x - badge.x;
  const dy = badge.anchor.y - badge.y;
  const distance = Math.hypot(dx, dy);
  if (!(distance > 2)) return;
  const ux = dx / distance;
  const uy = dy / distance;
  const edge =
    Math.min(
      Math.abs(ux) > 1e-5 ? badge.width / 2 / Math.abs(ux) : Infinity,
      Math.abs(uy) > 1e-5 ? badge.height / 2 / Math.abs(uy) : Infinity,
    ) +
    3 * metrics.labelScale;
  if (distance <= edge + 2) return;
  const x0 = badge.x + ux * edge;
  const y0 = badge.y + uy * edge;
  const x1 = badge.anchor.x - ux * 4 * metrics.labelScale;
  const y1 = badge.anchor.y - uy * 4 * metrics.labelScale;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = Math.max(3.0, 3.6 * metrics.labelScale);
  ctx.stroke();
  ctx.strokeStyle = TARGET_HIGHLIGHT;
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = Math.max(1.4, 1.7 * metrics.labelScale);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(badge.anchor.x, badge.anchor.y, Math.max(2.2, 2.8 * metrics.labelScale), 0, TAU);
  ctx.fillStyle = SOURCE_HIGHLIGHT;
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = Math.max(1.2, 1.5 * metrics.labelScale);
  ctx.stroke();
  ctx.restore();
}

function drawDrag(ctx, state, layout, view, touch, labelScale, hideHud, camera) {
  const plan = dragPlan({
    state,
    layout,
    view,
    touch,
    labelScale,
    camera,
  });
  if (!plan) return;
  const m = plan.metrics;

  // Source rings go under their beams, so each line visibly leaves a marked
  // world and its start node.
  for (const entry of plan.sources) drawSourceRing(ctx, entry, m);

  // Every order beam in layers: all halos first, then all dark outlines and
  // white-gold cores, so converging beams stay distinct instead of smearing.
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const line of plan.lines) {
    strokeDragLine(ctx, line, m.lineHalo, line.color, 0.32);
    strokeDragLine(ctx, line, m.lineGlow, DRAG_GOLD, 0.36);
  }
  for (const line of plan.lines) {
    strokeDragLine(ctx, line, m.lineOutline, OUTLINE, 1);
    strokeDragLine(ctx, line, m.lineCore, TARGET_HIGHLIGHT, 1);
    strokeDragLine(ctx, line, m.lineSpark, SOURCE_HIGHLIGHT, 1);
  }
  for (const line of plan.lines) {
    if (line.midArrow) {
      drawDragArrowhead(
        ctx,
        line.midArrow,
        m.midArrowSize,
        line.ux,
        line.uy,
        line.color,
        m,
      );
    }
    drawDragArrowhead(
      ctx,
      line.arrow,
      line.arrowSize,
      line.ux,
      line.uy,
      line.color,
      m,
    );
    drawStartNode(ctx, line.startDot, line.color, m);
  }
  ctx.restore();

  // The destination reticle goes over ships and worlds, after the arrowheads.
  if (plan.targetRing) drawTargetReticle(ctx, plan.targetRing, m);

  // How many ships will go, one badge per source line, clear of worlds and
  // of the target reticle and readable over everything else.
  const forbidden = [];
  for (const placed of layout.placements) {
    forbidden.push({ kind: 'rect', ...placed.rect });
  }
  if (!hideHud) {
    const hud = hudLayout(state, plan.labelScale);
    for (const rect of hud.rects) {
      forbidden.push({
        kind: 'rect',
        minX: rect.minX,
        minY: rect.minY,
        maxX: rect.maxX,
        maxY: rect.maxY,
      });
    }
  }
  for (const planet of layout.viewPlanets.list) {
    forbidden.push({
      kind: 'circle',
      x: planet.center.x,
      y: planet.center.y,
      r: planet.radius + 8 * plan.labelScale,
    });
  }
  if (plan.targetRing) {
    forbidden.push({
      kind: 'circle',
      x: plan.targetRing.x,
      y: plan.targetRing.y,
      r: plan.targetRing.tickOuter + 6 * plan.labelScale,
    });
  }
  const bounds = {
    minX: LABEL_EDGE_MARGIN,
    minY: LABEL_EDGE_MARGIN,
    maxX: VIEW_WIDTH - LABEL_EDGE_MARGIN,
    maxY: VIEW_HEIGHT - LABEL_EDGE_MARGIN,
  };
  const placedSend = [];
  for (const label of plan.sendLabels) {
    const [placed] = placeLabels([label], forbidden, bounds);
    if (!placed) continue;
    placedSend.push(placed);
    forbidden.push({ kind: 'rect', ...placed.rect });
  }
  for (const badge of placedSend) drawSendLeader(ctx, badge, m);
  for (const badge of placedSend) drawBadge(ctx, badge);
}

export function createMarks(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('marks needs a canvas');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('marks could not get a 2D context');
  const memory = new Map();
  let lastTick = null;
  let lastLayout = null;

  function draw(frame) {
    if (!frame || !frame.state || !canvas.width || !canvas.height) return;
    const { state, flight, camera } = frame;
    const safeView = frame.view || {};
    const labelScale = sanitizeLabelScale(safeView.labelScale);
    const touch = safeView.touch === true;
    const cam = sanitizeCamera(camera);
    const hideHud =
      Boolean(safeView.look) || Boolean(camera && camera.look === true);
    const tick = Number.isFinite(Number(frame.tick)) ? Number(frame.tick) : 0;
    const delta = lastTick === null ? 1 : tick - lastTick;
    const dt = delta <= 0 ? 0 : Math.min(6, delta);
    lastTick = tick;
    const layout = computeLayout({
      state,
      flight,
      view: safeView,
      labelScale,
      hideHud,
      camera: cam,
      space: 'screen',
      memory,
      dt,
      tick,
    });
    lastLayout = layout;
    const W = canvas.width;
    const H = canvas.height;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(W / VIEW_WIDTH, 0, 0, H / VIEW_HEIGHT, 0, 0);

    // Rings and arcs belong to the map, so they transform through the camera.
    ctx.save();
    ctx.scale(VIEW_WIDTH / cam.width, VIEW_HEIGHT / cam.height);
    ctx.translate(-cam.x, -cam.y);
    drawPlanetMarks(ctx, state, layout, frame.tick, frame.reducedMotion === true);
    drawHoldRing(ctx, layout, safeView);
    ctx.restore();

    // Counts and scores keep their screen size, anchored through the camera.
    drawConnectors(ctx, layout.placements);
    for (const badge of layout.placements) drawBadge(ctx, badge);

    if (!hideHud) drawHud(ctx, state, layout);

    // Flying fleet numbers keep one fixed offset from their fleet and pass
    // straight over worlds, planet counts, other fleets and the HUD.
    for (const badge of layout.fleetPlacements || []) drawBadge(ctx, badge);

    // The drag wins over everything.
    drawDrag(
      ctx,
      state,
      layout,
      safeView,
      touch,
      labelScale,
      hideHud,
      cam,
    );
    return layout;
  }

  return {
    draw,
    layout: layoutMarks,
    ctx,
    canvas,
    memory,
    get lastLayout() {
      return lastLayout;
    },
  };
}
