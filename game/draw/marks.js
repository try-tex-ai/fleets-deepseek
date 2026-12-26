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
 * Everything is drawn in the same 1280x720 logical space as render.js and the
 * WebGL look, then transformed by the camera so a close-up stays sharp. Badge
 * placement is pure and deterministic (layoutMarks): planet badges sit at a
 * world's edge, every badge avoids every other badge, the HUD and the worlds,
 * and the phone's labelScale keeps numbers at a readable size. The drag is
 * drawn after everything else, so it always wins.
 */

import { ORBIT_RINGS, ringRadius } from './flight.js';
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
  NEUTRAL_DARK,
  TEXT,
  TEXT_MUTED,
  OUTLINE,
  BADGE_FILL,
  BADGE_STROKE,
  DEFENSE_TRACK,
  SOURCE_HIGHLIGHT,
  TARGET_HIGHLIGHT,
  POINTER_LINE,
} from '../theme.js';

const TAU = Math.PI * 2;
const LABEL_SCALE_MIN = 1;
const LABEL_SCALE_MAX = 2.5;
const LABEL_EDGE_MARGIN = 4;
const LABEL_GAP = 2;
const LABEL_DIRECTIONS = 16;
const LABEL_RINGS = 6;
const LABEL_RINGS_LARGE = 12;
const LABEL_FIRST_RING_STEP = 12;
const LABEL_RING_STEP = 14;
const LABEL_RING_GROWTH = 6;
const LABEL_DIRECTION_OFFSETS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];

const PLANET_BADGE = { height: 28, size: 18, paddingX: 8, gap: 0.12 };
const ATTACK_BADGE = { height: 27, size: 17, paddingX: 8, gap: 0.12 };
const FLEET_BADGE = { height: 27, size: 16.5, paddingX: 7, gap: 0.12 };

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

function sanitizeLabelScale(value) {
  const scale = Number(value);
  if (!Number.isFinite(scale)) return 1;
  return clamp(scale, LABEL_SCALE_MIN, LABEL_SCALE_MAX);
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

function ownerDark(owner) {
  return owner === 0 || owner === 1 ? SIDE_COLORS_DARK[owner] : NEUTRAL_DARK;
}

function ownerShape(owner) {
  return owner === 0 || owner === 1 ? SIDE_SHAPES[owner] : 'dashed';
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

function rectOverlapArea(a, b) {
  const width = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  if (width <= 0) return 0;
  const height = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return height > 0 ? width * height : 0;
}

function canvasRectFits(rect, bounds) {
  return (
    rect.minX >= bounds.minX + LABEL_EDGE_MARGIN &&
    rect.minY >= bounds.minY + LABEL_EDGE_MARGIN &&
    rect.maxX <= bounds.maxX - LABEL_EDGE_MARGIN &&
    rect.maxY <= bounds.maxY - LABEL_EDGE_MARGIN
  );
}

function outsideCanvasArea(rect, bounds) {
  const insideWidth = Math.max(
    0,
    Math.min(rect.maxX, bounds.maxX) - Math.max(rect.minX, bounds.minX),
  );
  const insideHeight = Math.max(
    0,
    Math.min(rect.maxY, bounds.maxY) - Math.max(rect.minY, bounds.minY),
  );
  const area = (rect.maxX - rect.minX) * (rect.maxY - rect.minY);
  return area - insideWidth * insideHeight;
}

function badgeMetrics(text, spec, labelScale) {
  const size = spec.size * labelScale;
  const height = spec.height * labelScale;
  const paddingX = spec.paddingX * labelScale;
  const markerRadius = size * 0.34;
  const markerGap = size * 0.24;
  const textWidth = glyphWidth(text, size, spec.gap);
  const width = Math.max(
    height,
    paddingX * 2 + markerRadius * 2 + markerGap + textWidth,
  );
  const halfDiagonal = Math.hypot(width / 2, height / 2);
  return {
    size,
    height,
    paddingX,
    width,
    markerRadius,
    markerGap,
    textWidth,
    halfDiagonal,
  };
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
    if (!fleet || !(fleet.count > 0) || fleet.planet === null) continue;
    if (fleet.owner !== 0 && fleet.owner !== 1) continue;
    const planet = state.planets.find((p) => p.id === fleet.planet);
    if (!planet || planet.owner === fleet.owner) continue;
    const list = map.get(planet.id);
    if (!list) continue;
    let group = list.find((entry) => entry.owner === fleet.owner);
    if (!group) {
      group = { owner: fleet.owner, count: 0 };
      list.push(group);
    }
    group.count += fleet.count;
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
  const ls = sanitizeLabelScale(labelScale);
  const margin = 16 * ls;
  const top = 10 * ls;
  const nameBase = 17;
  const countBase = 14;
  const iconR = 6.5;
  const gap = 7;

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

  let nameSize = nameBase * ls;
  let countSize = countBase * ls;
  let iconSize = iconR * ls;
  let gapSize = gap * ls;

  const measureSide = (name, count) => {
    const nameW = glyphWidth(name, nameSize, 0.14);
    const countW = glyphWidth(count, countSize, 0.11);
    return {
      nameW,
      countW,
      total: iconSize * 2 + gapSize + nameW + gapSize + countW,
    };
  };

  const barMax = 190 * ls;
  const sideGap = 10 * ls;
  let side = measureSide(leftName, leftCount);
  let right = measureSide(rightName, rightCount);
  let available = VIEW_WIDTH - margin * 2 - sideGap * 2;
  let totalNeeded = side.total + right.total + barMax;
  if (totalNeeded > available) {
    const fit = Math.max(0.5, (available - 90 * ls) / Math.max(1, side.total + right.total));
    nameSize *= fit;
    countSize *= fit;
    iconSize *= fit;
    gapSize *= fit;
    side = measureSide(leftName, leftCount);
    right = measureSide(rightName, rightCount);
    available = VIEW_WIDTH - margin * 2 - sideGap * 2;
  }
  const barW = Math.max(60 * ls, Math.min(barMax, available - side.total - right.total - 8 * ls));
  const rowH = Math.max(nameSize, countSize, iconSize * 2);
  const barH = 6 * ls;
  const leadSize = 12 * ls;
  const barY = top;
  const leadY = barY + barH + 5 * ls;
  const height = Math.max(top + rowH + 6 * ls, leadY + leadSize + 6 * ls);
  const centerX = VIEW_WIDTH / 2;
  const barX = centerX - barW / 2;
  const leftIconX = margin + iconSize;
  const leftNameX = margin + iconSize * 2 + gapSize;
  const leftCountX = leftNameX + side.nameW + gapSize;
  const rightIconX = VIEW_WIDTH - margin - iconSize;
  const rightNameX = VIEW_WIDTH - margin - iconSize * 2 - gapSize;
  const rightCountX = rightNameX - right.nameW - gapSize;
  const nameTop = top + (rowH - nameSize) / 2;
  const countTop = top + (rowH - countSize) / 2;

  const leftPower = planets[0] * 4 + ships[0];
  const rightPower = planets[1] * 4 + ships[1];
  const leadText = leftPower > rightPower ? `${leftName} LEAD` : rightPower > leftPower ? `${rightName} LEADS` : 'EVEN';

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
    leftPower,
    rightPower,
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
    rects: [
      { minX: 0, minY: 0, maxX: leftCountX + side.countW + 8, maxY: height },
      { minX: rightCountX - 8, minY: 0, maxX: VIEW_WIDTH, maxY: height },
      { minX: barX - 8, minY: 0, maxX: barX + barW + 8, maxY: height },
    ],
  };
}

function labelCandidatePositions(label, labelScale) {
  const halfDiagonal = Math.hypot(label.width / 2, label.height / 2);
  const nextClear = label.clearRadius + halfDiagonal + 6;
  const ringDistances = [label.baseDistance];
  let distance = Math.max(label.baseDistance + LABEL_FIRST_RING_STEP, nextClear);
  const ringCount = labelScale > 1 ? LABEL_RINGS_LARGE : LABEL_RINGS;
  for (let ring = 1; ring < ringCount; ring += 1) {
    ringDistances.push(distance);
    distance += LABEL_RING_STEP + ring * LABEL_RING_GROWTH;
  }
  const angleStep = TAU / LABEL_DIRECTIONS;
  const positions = [];
  for (let ring = 0; ring < ringDistances.length; ring += 1) {
    const ringDistance = ringDistances[ring];
    for (const offset of LABEL_DIRECTION_OFFSETS) {
      if (ring === 0 && offset === 0) {
        positions.push({ x: label.preferred.x, y: label.preferred.y });
        continue;
      }
      const angle = label.baseAngle + offset * angleStep;
      positions.push({
        x: label.anchor.x + Math.cos(angle) * ringDistance,
        y: label.anchor.y + Math.sin(angle) * ringDistance,
      });
    }
  }
  return positions;
}

function labelFallbackScore(rect, obstacles, bounds) {
  let score = canvasRectFits(rect, bounds)
    ? 0
    : 1e9 + outsideCanvasArea(rect, bounds) * 1e6;
  for (const obstacle of obstacles) score += rectOverlapArea(rect, obstacle);
  return score;
}

function placeLabels(labels, obstacles, bounds) {
  const placements = [];
  for (const label of labels) {
    const candidates = labelCandidatePositions(label, label.labelScale);
    let chosen = candidates[0];
    let bestScore = Infinity;
    let found = false;
    for (const candidate of candidates) {
      const rect = rectFromCenter(candidate.x, candidate.y, label.width, label.height);
      let fits = canvasRectFits(rect, bounds);
      if (fits) {
        for (const obstacle of obstacles) {
          if (rectsOverlap(rect, obstacle, LABEL_GAP)) {
            fits = false;
            break;
          }
        }
      }
      if (fits) {
        chosen = candidate;
        found = true;
        break;
      }
      const score = labelFallbackScore(rect, obstacles, bounds);
      if (score < bestScore) {
        bestScore = score;
        chosen = candidate;
      }
    }
    const halfWidth = label.width / 2;
    const halfHeight = label.height / 2;
    const minX = bounds.minX + LABEL_EDGE_MARGIN + halfWidth;
    const maxX = bounds.maxX - LABEL_EDGE_MARGIN - halfWidth;
    const minY = bounds.minY + LABEL_EDGE_MARGIN + halfHeight;
    const maxY = bounds.maxY - LABEL_EDGE_MARGIN - halfHeight;
    const x = maxX >= minX ? clamp(chosen.x, minX, maxX) : (bounds.minX + bounds.maxX) / 2;
    const y = maxY >= minY ? clamp(chosen.y, minY, maxY) : (bounds.minY + bounds.maxY) / 2;
    const placed = { ...label, x, y, rect: rectFromCenter(x, y, label.width, label.height) };
    obstacles.push(placed.rect);
    placements.push(placed);
    void found;
  }
  return placements;
}

export function layoutMarks({
  state,
  flight = null,
  view = {},
  labelScale = null,
  hideHud = false,
  camera = null,
} = {}) {
  const safeView = view || {};
  const scale = sanitizeLabelScale(
    labelScale === null || labelScale === undefined ? safeView.labelScale : labelScale,
  );
  const planets = planetVisuals(state);
  const attackers = attackersByPlanet(state);
  const clusters = fleetClusters(flight, state);
  const obstacles = [];
  const labels = [];
  const lookBounds =
    hideHud && camera
      ? {
          minX: camera.x,
          minY: camera.y,
          maxX: camera.x + camera.width,
          maxY: camera.y + camera.height,
        }
      : { minX: 0, minY: 0, maxX: VIEW_WIDTH, maxY: VIEW_HEIGHT };

  if (!hideHud) {
    const hud = hudLayout(state, scale);
    for (const rect of hud.rects) {
      obstacles.push({
        minX: rect.minX - 4,
        minY: rect.minY - 4,
        maxX: rect.maxX + 4,
        maxY: rect.maxY + 4,
      });
    }
  }

  for (const info of planets.list) {
    const half = info.radius + 6;
    obstacles.push(
      rectFromCenter(info.center.x, info.center.y, half * 2, half * 2),
    );
  }
  for (const cluster of clusters.values()) {
    const half = cluster.radius + 8;
    obstacles.push(
      rectFromCenter(cluster.x, cluster.y, half * 2, half * 2),
    );
  }

  // Planet own counts first, then attacker counts, then flying fleets.
  for (const info of planets.list) {
    const planet = info.planet;
    const text = countText(planet.ships);
    const metrics = badgeMetrics(text, PLANET_BADGE, scale);
    const baseAngle = Math.PI / 2;
    const baseDistance = info.radius + 12 + metrics.halfDiagonal;
    labels.push({
      target: 'planet',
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
      clearRadius: info.radius + 8,
    });
  }

  for (const info of planets.list) {
    const list = attackers.get(info.id) || [];
    for (const group of list) {
      const text = countText(group.count);
      const metrics = badgeMetrics(text, ATTACK_BADGE, scale);
      const baseAngle = -Math.PI / 2;
      const baseDistance = info.radius + 12 + metrics.halfDiagonal;
      labels.push({
        target: 'attack',
        planetId: info.id,
        owner: group.owner,
        shape: ownerShape(group.owner),
        accent: ownerColor(group.owner),
        text,
        attacking: true,
        ...metrics,
        labelScale: scale,
        anchor: info.center,
        preferred: {
          x: info.center.x + Math.cos(baseAngle) * baseDistance,
          y: info.center.y + Math.sin(baseAngle) * baseDistance,
        },
        baseAngle,
        baseDistance,
        clearRadius: info.radius + 8,
      });
    }
  }

  for (const fleet of state.fleets || []) {
    if (
      !fleet ||
      !(fleet.count > 0) ||
      fleet.planet !== null ||
      fleet.target === null
    ) {
      continue;
    }
    const cluster = clusters.get(fleet.id);
    const anchor = cluster
      ? { x: cluster.x, y: cluster.y }
      : worldToCanvas(state, fleet.x, fleet.y);
    const clusterRadius = cluster ? cluster.radius : 0;
    const text = countText(fleet.count);
    const metrics = badgeMetrics(text, FLEET_BADGE, scale);
    const baseAngle = (Number.isFinite(fleet.angle) ? fleet.angle : 0) + Math.PI;
    const baseDistance = clusterRadius + 16 + metrics.halfDiagonal;
    labels.push({
      target: 'fleet',
      fleetId: fleet.id,
      owner: fleet.owner,
      shape: ownerShape(fleet.owner),
      accent: ownerColor(fleet.owner),
      text,
      ...metrics,
      labelScale: scale,
      anchor,
      preferred: {
        x: anchor.x + Math.cos(baseAngle) * baseDistance,
        y: anchor.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      clearRadius: clusterRadius + 8,
    });
  }

  labels.sort((a, b) => {
    const order = { planet: 0, attack: 1, fleet: 2 };
    if (order[a.target] !== order[b.target]) return order[a.target] - order[b.target];
    if (a.target === 'planet' || a.target === 'attack') {
      return a.planetId - b.planetId || (a.owner ?? -1) - (b.owner ?? -1);
    }
    return a.fleetId - b.fleetId;
  });

  const inBounds = (anchor) =>
    anchor.x >= lookBounds.minX &&
    anchor.x <= lookBounds.maxX &&
    anchor.y >= lookBounds.minY &&
    anchor.y <= lookBounds.maxY;
  const readable = hideHud && camera ? labels.filter((label) => inBounds(label.anchor)) : labels;
  const placed = placeLabels(readable, obstacles, lookBounds);
  const visible =
    hideHud && camera
      ? placed.filter(
          (item) =>
            item.anchor.x >= lookBounds.minX &&
            item.anchor.x <= lookBounds.maxX &&
            item.anchor.y >= lookBounds.minY &&
            item.anchor.y <= lookBounds.maxY,
        )
      : placed;
  const planetsOut = new Map();
  const attacksOut = new Map();
  const fleetsOut = new Map();
  for (const item of visible) {
    if (item.target === 'planet') planetsOut.set(item.planetId, item);
    else if (item.target === 'attack') {
      attacksOut.set(`${item.planetId}:${item.owner}`, item);
    } else fleetsOut.set(item.fleetId, item);
  }
  return {
    scale,
    planets,
    attackers,
    clusters,
    placements: visible,
    planetsById: planetsOut,
    attacksByKey: attacksOut,
    fleetsById: fleetsOut,
  };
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

function traceShapeAt(ctx, shape, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  traceOwnerShape(ctx, shape, radius);
  ctx.restore();
}

function drawShapeMarker(ctx, owner, x, y, radius) {
  const shape = ownerShape(owner);
  const color = ownerColor(owner);
  ctx.save();
  ctx.translate(x, y);
  traceOwnerShape(ctx, shape, radius);
  if (shape === 'dashed') {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.2, radius * 0.42);
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([radius * 0.8, radius * 0.65]);
    }
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  } else {
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(0.9, radius * 0.18);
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
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.7 * ringScale;
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([7 * ringScale, 5 * ringScale]);
    }
    traceOwnerShape(ctx, 'circle', radius + 4.2);
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  } else if (shape === 'hexagon') {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 4.8 * ringScale;
    traceOwnerShape(ctx, 'hexagon', radius + 4.2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.0 * ringScale;
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.9 * ringScale;
    traceOwnerShape(ctx, 'hexagon', radius + 4.2);
    ctx.stroke();
  } else {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 4.8 * ringScale;
    traceOwnerShape(ctx, 'circle', radius + 4.2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.0 * ringScale;
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.9 * ringScale;
    traceOwnerShape(ctx, 'circle', radius + 1.8);
    ctx.stroke();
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

    drawOwnerRing(ctx, owner, x, y, radius, ringScale);

    // Defense ring and build progress, as round 1.
    const maxDefense = Number(planet.maxDefense);
    const defense = Number(planet.defense);
    const ratio =
      maxDefense > 0 && Number.isFinite(defense)
        ? clamp(defense / maxDefense, 0, 1)
        : 0;
    const defRadius = radius + 9.6;
    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    ctx.strokeStyle = DEFENSE_TRACK;
    ctx.lineWidth = 2.6 * ringScale;
    ctx.beginPath();
    ctx.arc(0, 0, defRadius, 0, TAU);
    ctx.stroke();
    if (ratio > 0) {
      const start = -Math.PI / 2;
      const end = start + TAU * ratio;
      ctx.beginPath();
      ctx.arc(0, 0, defRadius, start, end);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.20;
      ctx.lineWidth = 4.6 * ringScale;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.6 * ringScale;
      ctx.stroke();
    }
    if (owner !== null && Number.isFinite(Number(planet.buildProgress))) {
      const progress = clamp(Number(planet.buildProgress), 0, 0.999);
      if (progress > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, radius + 1.7, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
        ctx.strokeStyle = ownerLight(owner);
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 1.6 * ringScale;
        ctx.stroke();
      }
    }
    ctx.restore();

    // Being attacked: a broken outer ring in the attacker's colour.
    const attackers = layout.attackers.get(planet.id) || [];
    if (attackers.length > 0) {
      const attackerColor = ownerColor(attackers[0].owner);
      const pulse = reducedMotion ? 0.55 : 0.42 + 0.24 * (0.5 + 0.5 * Math.sin(tick * 0.22));
      const attackRadius = radius + 15.5;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = attackerColor;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 2.0 * ringScale;
      ctx.lineCap = 'round';
      for (let i = 0; i < 6; i += 1) {
        const a0 = (i / 6) * TAU + 0.18;
        const a1 = a0 + (TAU / 6) * 0.62;
        ctx.beginPath();
        ctx.arc(0, 0, attackRadius, a0, a1);
        ctx.stroke();
      }
      ctx.restore();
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

function drawBadge(ctx, badge) {
  const { x, y, width, height, size, paddingX, markerRadius, markerGap } = badge;
  const accent = badge.accent || BADGE_STROKE;
  ctx.save();
  roundRect(ctx, x - width / 2, y - height / 2, width, height, height / 2);
  ctx.fillStyle = BADGE_FILL;
  ctx.fill();
  if (badge.attacking) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = Math.max(1.1, size * 0.065);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const markerX = x - width / 2 + paddingX + markerRadius;
  drawShapeMarker(ctx, badge.owner ?? null, markerX, y, markerRadius);

  const textX = markerX + markerRadius + markerGap;
  vectorText(ctx, badge.text, textX, y - size / 2, size, {
    color: badge.attacking ? ownerLight(badge.owner) : TEXT,
    align: 'left',
    weight: 0.18,
    gap: 0.12,
    outline: Math.max(2.2, size * 0.16),
    under: Math.max(0.6, size * 0.04),
    underColor: accent,
  });
  ctx.restore();
}

function drawHud(ctx, state, layout) {
  const hud = hudLayout(state, layout.scale);

  if (typeof ctx.createLinearGradient === 'function') {
    const top = ctx.createLinearGradient(0, 0, 0, hud.height * 1.55);
    top.addColorStop(0, 'rgba(3,6,15,0.74)');
    top.addColorStop(0.68, 'rgba(3,6,15,0.28)');
    top.addColorStop(1, 'rgba(3,6,15,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, VIEW_WIDTH, hud.height * 1.55);
  }

  const rowMid = hud.top + hud.rowH / 2;
  drawShapeMarker(ctx, 0, hud.leftIconX, rowMid, hud.iconSize);
  drawShapeMarker(ctx, 1, hud.rightIconX, rowMid, hud.iconSize);

  vectorText(ctx, hud.leftName, hud.leftNameX, hud.nameTop, hud.nameSize, {
    color: SIDE_COLORS[0],
    weight: 0.19,
    gap: 0.14,
    outline: Math.max(2.0, hud.nameSize * 0.15),
    under: Math.max(0.8, hud.nameSize * 0.045),
    underColor: SIDE_COLORS[0],
  });
  vectorText(ctx, hud.leftCount, hud.leftCountX, hud.countTop, hud.countSize, {
    color: TEXT,
    weight: 0.17,
    gap: 0.11,
    outline: Math.max(1.7, hud.countSize * 0.14),
  });
  vectorText(ctx, hud.rightName, hud.rightNameX, hud.nameTop, hud.nameSize, {
    color: SIDE_COLORS[1],
    align: 'right',
    weight: 0.19,
    gap: 0.14,
    outline: Math.max(2.0, hud.nameSize * 0.15),
    under: Math.max(0.8, hud.nameSize * 0.045),
    underColor: SIDE_COLORS[1],
  });
  vectorText(ctx, hud.rightCount, hud.rightCountX, hud.countTop, hud.countSize, {
    color: TEXT,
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
  roundRect(ctx, bx - 2, by - 2, bw + 4, bh + 4, bh);
  ctx.fillStyle = 'rgba(2,5,12,0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(203,213,225,0.34)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const total = Math.max(1, hud.leftPower + hud.rightPower);
  const split = clamp(hud.leftPower / total, 0, 1);
  ctx.save();
  roundRect(ctx, bx, by, bw, bh, bh / 2);
  ctx.clip();
  ctx.fillStyle = SIDE_COLORS[0];
  ctx.fillRect(bx, by, bw * split, bh);
  ctx.fillStyle = SIDE_COLORS[1];
  ctx.fillRect(bx + bw * split, by, bw * (1 - split), bh);
  ctx.restore();
  const cutX = bx + bw * split;
  ctx.fillStyle = '#fff7e8';
  ctx.beginPath();
  ctx.moveTo(cutX, by - 4);
  ctx.lineTo(cutX + 4, by + bh / 2);
  ctx.lineTo(cutX, by + bh + 4);
  ctx.lineTo(cutX - 4, by + bh / 2);
  ctx.closePath();
  ctx.fill();
  vectorText(ctx, hud.leadText, VIEW_WIDTH / 2, hud.leadY, hud.leadSize, {
    color:
      hud.leftPower > hud.rightPower
        ? SIDE_COLORS_LIGHT[0]
        : hud.rightPower > hud.leftPower
          ? SIDE_COLORS_LIGHT[1]
          : TEXT_MUTED,
    align: 'center',
    weight: 0.18,
    gap: 0.12,
    outline: Math.max(1.4, hud.leadSize * 0.12),
  });
  ctx.restore();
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

function drawDrag(ctx, state, layout, view, touch, labelScale, reducedMotion) {
  if (!Array.isArray(view.sources) || view.sources.length === 0 || !view.pointer) return;
  const pointerX = Number(view.pointer.x);
  const pointerY = Number(view.pointer.y);
  if (!Number.isFinite(pointerX) || !Number.isFinite(pointerY)) return;

  const sourceIds = [];
  for (const id of view.sources) {
    if (!sourceIds.includes(id)) sourceIds.push(id);
  }
  const targetInfo =
    view.target !== null &&
    view.target !== undefined &&
    !sourceIds.includes(view.target)
      ? layout.planets.byId.get(view.target)
      : null;
  const sendBadges = [];

  // Lines first.
  for (const sourceId of sourceIds) {
    const source = layout.planets.byId.get(sourceId);
    if (!source) continue;
    if (targetInfo && targetInfo.id === source.id) continue;
    const endX = targetInfo ? targetInfo.center.x : pointerX;
    const endY = targetInfo ? targetInfo.center.y : pointerY;
    const dx = endX - source.center.x;
    const dy = endY - source.center.y;
    const distance = Math.hypot(dx, dy);
    const endPad = targetInfo
      ? touch
        ? Math.max(targetInfo.radius + 26 + 20 * labelScale, targetInfo.extent + 20)
        : Math.max(targetInfo.radius + 17, targetInfo.extent + 10)
      : 0;
    const startPad = touch
      ? Math.max(source.radius + 24, source.extent + 20)
      : Math.max(source.radius + 15, source.extent + 8);
    const sendCount = sendCountFor(state, source.id);
    const metrics = badgeMetrics(countText(sendCount), FLEET_BADGE, labelScale);

    if (distance <= startPad + endPad + 4) {
      sendBadges.push({
        x: source.center.x,
        y: source.center.y - source.radius - 14 * labelScale - metrics.height / 2,
        text: countText(sendCount),
        owner: source.owner ?? 0,
        shape: ownerShape(source.owner),
        accent: ownerColor(source.owner),
        ...metrics,
      });
      continue;
    }

    const ux = dx / distance;
    const uy = dy / distance;
    const startX = source.center.x + ux * startPad;
    const startY = source.center.y + uy * startPad;
    const tipX = endX - ux * endPad;
    const tipY = endY - uy * endPad;
    const color = ownerColor(source.owner);
    const light = ownerLight(source.owner);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(tipX, tipY);
    if (touch) {
      const haloWidth = 12 + 2 * labelScale;
      const outlineWidth = 8 + 2 * labelScale;
      const coreWidth = 4 + 1.2 * labelScale;
      const arrowSize = 14 + 3 * labelScale;
      const arrowOutline = 2.5 + 0.8 * labelScale;
      const startDot = 5.5 + 1.5 * labelScale;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = outlineWidth;
      ctx.stroke();
      ctx.strokeStyle = SOURCE_HIGHLIGHT;
      ctx.lineWidth = coreWidth;
      ctx.stroke();
      const baseX = tipX - ux * arrowSize;
      const baseY = tipY - uy * arrowSize;
      const perpX = -uy;
      const perpY = ux;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX + perpX * arrowSize * 0.62, baseY + perpY * arrowSize * 0.62);
      ctx.lineTo(baseX - perpX * arrowSize * 0.62, baseY - perpY * arrowSize * 0.62);
      ctx.closePath();
      ctx.fillStyle = light;
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = arrowOutline;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(startX, startY, startDot, 0, TAU);
      ctx.fillStyle = SOURCE_HIGHLIGHT;
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = arrowOutline;
      ctx.stroke();
    } else {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.24;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 6.5;
      ctx.stroke();
      ctx.strokeStyle = light;
      ctx.lineWidth = 3;
      ctx.stroke();
      const arrowSize = 11;
      const baseX = tipX - ux * arrowSize;
      const baseY = tipY - uy * arrowSize;
      const perpX = -uy;
      const perpY = ux;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX + perpX * arrowSize * 0.62, baseY + perpY * arrowSize * 0.62);
      ctx.lineTo(baseX - perpX * arrowSize * 0.62, baseY - perpY * arrowSize * 0.62);
      ctx.closePath();
      ctx.fillStyle = light;
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(startX, startY, 4.2, 0, TAU);
      ctx.fillStyle = light;
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();

    const midX = startX + (tipX - startX) * 0.56;
    const midY = startY + (tipY - startY) * 0.56;
    sendBadges.push({
      x: midX,
      y: midY,
      text: countText(sendCount),
      owner: source.owner ?? 0,
      shape: ownerShape(source.owner),
      accent: ownerColor(source.owner),
      ...metrics,
    });
  }

  // Source rings.
  for (const sourceId of sourceIds) {
    const source = layout.planets.byId.get(sourceId);
    if (!source) continue;
    const owner = source.owner;
    ctx.save();
    ctx.translate(source.center.x, source.center.y);
    ctx.lineCap = 'round';
    if (touch) {
      const ringRadius = source.radius + 16 + 12 * labelScale;
      const haloWidth = 10 + 4 * labelScale;
      const ringWidth = 4 + 1.5 * labelScale;
      const dotRadius = 4 + 1.5 * labelScale;
      const dotOutline = 2 + 0.6 * labelScale;
      ctx.beginPath();
      ctx.arc(0, 0, ringRadius, 0, TAU);
      ctx.strokeStyle = ownerLight(owner);
      ctx.globalAlpha = 0.36;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = ringWidth + 4;
      ctx.stroke();
      ctx.strokeStyle = SOURCE_HIGHLIGHT;
      ctx.lineWidth = ringWidth;
      ctx.stroke();
      for (let i = 0; i < 4; i += 1) {
        const angle = -Math.PI / 2 + i * (TAU / 4);
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius, dotRadius, 0, TAU);
        ctx.fillStyle = SOURCE_HIGHLIGHT;
        ctx.fill();
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = dotOutline;
        ctx.stroke();
      }
    } else {
      const ringRadius = source.radius + 10.4;
      ctx.beginPath();
      ctx.arc(0, 0, ringRadius, 0, TAU);
      ctx.strokeStyle = ownerLight(owner);
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = SOURCE_HIGHLIGHT;
      ctx.lineWidth = 2.8;
      ctx.stroke();
      ctx.fillStyle = SOURCE_HIGHLIGHT;
      for (let i = 0; i < 4; i += 1) {
        const angle = -Math.PI / 2 + i * (TAU / 4);
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius, 2.5, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Target ring.
  if (targetInfo) {
    ctx.save();
    ctx.translate(targetInfo.center.x, targetInfo.center.y);
    ctx.lineCap = 'round';
    if (touch) {
      const outerRadius = targetInfo.radius + 18 + 20 * labelScale;
      const innerRadius = targetInfo.radius + 12 + 14 * labelScale;
      const outerWidth = 4 + 1.5 * labelScale;
      const innerWidth = 3 + 1.2 * labelScale;
      ctx.strokeStyle = OUTLINE;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, 0, TAU);
      ctx.lineWidth = outerWidth + 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, innerRadius, 0, TAU);
      ctx.lineWidth = innerWidth + 4;
      ctx.stroke();
      ctx.strokeStyle = TARGET_HIGHLIGHT;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, 0, TAU);
      ctx.lineWidth = outerWidth;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, innerRadius, 0, TAU);
      ctx.lineWidth = innerWidth;
      ctx.stroke();
    } else {
      ctx.strokeStyle = TARGET_HIGHLIGHT;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, targetInfo.radius + 13.2, 0, TAU);
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(0, 0, targetInfo.radius + 10.1, 0, TAU);
      ctx.globalAlpha = 0.82;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  // How many ships will go, one badge per source line, on top of the line.
  for (const badge of sendBadges) drawBadge(ctx, badge);
  void reducedMotion;
}

export function createMarks(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('marks needs a canvas');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('marks could not get a 2D context');

  function draw(frame) {
    if (!frame || !frame.state || !canvas.width || !canvas.height) return;
    const { state, flight, camera } = frame;
    const safeView = frame.view || {};
    const labelScale = sanitizeLabelScale(safeView.labelScale);
    const touch = safeView.touch === true;
    const cam = camera || { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };
    const hideHud = Boolean(safeView.look) || cam.look === true;
    const layout = layoutMarks({
      state,
      flight,
      view: safeView,
      labelScale,
      hideHud,
      camera: cam,
    });
    const W = canvas.width;
    const H = canvas.height;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(W / VIEW_WIDTH, 0, 0, H / VIEW_HEIGHT, 0, 0);

    ctx.save();
    ctx.scale(VIEW_WIDTH / cam.width, VIEW_HEIGHT / cam.height);
    ctx.translate(-cam.x, -cam.y);
    drawPlanetMarks(ctx, state, layout, frame.tick, frame.reducedMotion === true);
    for (const badge of layout.placements) drawBadge(ctx, badge);
    ctx.restore();

    if (!hideHud) drawHud(ctx, state, layout);

    // The drag wins over everything.
    ctx.save();
    ctx.scale(VIEW_WIDTH / cam.width, VIEW_HEIGHT / cam.height);
    ctx.translate(-cam.x, -cam.y);
    drawDrag(
      ctx,
      state,
      layout,
      safeView,
      touch,
      labelScale,
      frame.reducedMotion === true,
    );
    ctx.restore();
  }

  return { draw, layout: layoutMarks, ctx, canvas };
}
