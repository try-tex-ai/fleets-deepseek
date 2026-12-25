/**
 * Canvas 2D renderer for Fleets.
 *
 * This module is pure drawing code: importing it has no browser side effects,
 * and every drawing call uses only the `ctx` passed to `draw`. The same state
 * always produces the same picture.
 *
 * Exports
 * -------
 * - VIEW_WIDTH = 1280, VIEW_HEIGHT = 720
 * - worldToCanvas(state, x, y) -> { x, y } in logical canvas pixels. The
 *   state.board rectangle is scaled uniformly, centred, and inset by a small
 *   margin.
 * - canvasToWorld(state, canvasX, canvasY) -> { x, y } in world units.
 * - planetAt(state, canvasX, canvasY) -> planet id, or null. Hit radii are
 *   generously padded around each planet so it is easy to grab with a mouse.
 * - draw(ctx, state, view = {}) -> draws the complete board in one frame.
 *
 * `view` shape
 * ------------
 * {
 *   sources: number[],                         // planet ids selected to send
 *   pointer: { x, y } | null,                  // logical canvas pixels
 *   target: number | null                       // planet id under the pointer
 * }
 *
 * All ships are drawn by calling the registered ship kind's
 * `draw(ctx, fleet, shipView)` generically. The renderer supplies the scale
 * and rotation, and passes:
 *   shipView = {
 *     color, light, outline, shape, shapeMarker, radius, tick, scale
 *   }
 * where `shape` and `shapeMarker` are the owner's theme shape (`circle` for
 * side 0, `hexagon` for side 1). A small dark plate in that same shape sits
 * behind each ship glyph so ownership is readable without relying on colour.
 */

import { getShipKind } from './ships/index.js';
import {
  BACKGROUND,
  BACKGROUND_GLOW,
  STAR_COLORS,
  SIDE_COLORS,
  SIDE_COLORS_LIGHT,
  SIDE_COLORS_DARK,
  SIDE_SHAPES,
  NEUTRAL,
  NEUTRAL_DARK,
  TEXT,
  OUTLINE,
  BADGE_FILL,
  SHIP_PLATE_FILL,
  BADGE_STROKE,
  DEFENSE_TRACK,
  SOURCE_HIGHLIGHT,
  TARGET_HIGHLIGHT,
  POINTER_LINE,
  FONT_BADGE,
  FONT_BADGE_SMALL,
} from './theme.js';

export const VIEW_WIDTH = 1280;
export const VIEW_HEIGHT = 720;

const TAU = Math.PI * 2;
const MARGIN = 28;
const PLANET_HIT_MIN = 52;
const PLANET_HIT_PAD = 40;
const ORBIT_GLYPH_CAP = 24;
const FLIGHT_GLYPH_CAP = 8;
const ORBIT_BASE_GAP = 19;
const CAPTURE_TICKS = 45;
const DEATH_TICKS = 36;
const LAUNCH_TICKS = 20;

function boardTransform(state) {
  const rawBoard = state && state.board ? state.board : null;
  const width =
    rawBoard && Number.isFinite(rawBoard.width) && rawBoard.width > 0
      ? rawBoard.width
      : 1000;
  const height =
    rawBoard && Number.isFinite(rawBoard.height) && rawBoard.height > 0
      ? rawBoard.height
      : 600;
  const scale = Math.min(
    (VIEW_WIDTH - MARGIN * 2) / width,
    (VIEW_HEIGHT - MARGIN * 2) / height,
  );
  return {
    width,
    height,
    scale,
    offsetX: (VIEW_WIDTH - width * scale) / 2,
    offsetY: (VIEW_HEIGHT - height * scale) / 2,
  };
}

export function worldToCanvas(state, x, y) {
  const transform = boardTransform(state);
  return {
    x: transform.offsetX + x * transform.scale,
    y: transform.offsetY + y * transform.scale,
  };
}

export function canvasToWorld(state, canvasX, canvasY) {
  const transform = boardTransform(state);
  return {
    x: (canvasX - transform.offsetX) / transform.scale,
    y: (canvasY - transform.offsetY) / transform.scale,
  };
}

export function planetAt(state, canvasX, canvasY) {
  if (!state || !Array.isArray(state.planets)) return null;
  const transform = boardTransform(state);
  let found = null;
  let bestDistance = Infinity;

  for (const planet of state.planets) {
    const x = transform.offsetX + planet.x * transform.scale;
    const y = transform.offsetY + planet.y * transform.scale;
    const hitRadius = Math.max(
      PLANET_HIT_MIN,
      planet.radius * transform.scale + PLANET_HIT_PAD,
    );
    const dx = canvasX - x;
    const dy = canvasY - y;
    const distance = dx * dx + dy * dy;
    if (distance <= hitRadius * hitRadius && distance < bestDistance) {
      found = planet.id;
      bestDistance = distance;
    }
  }

  return found;
}

export function draw(ctx, state, view = {}) {
  if (!ctx || !state || !Array.isArray(state.planets)) return;
  const safeView = view && typeof view === 'object' ? view : {};
  const transform = boardTransform(state);

  const planetsById = new Map();
  const fleetsByPlanet = new Map();
  for (const planet of state.planets) {
    planetsById.set(planet.id, planet);
    fleetsByPlanet.set(planet.id, []);
  }
  for (const fleet of state.fleets || []) {
    if (!fleet || !(fleet.count > 0) || fleet.planet === null) continue;
    const list = fleetsByPlanet.get(fleet.planet);
    if (list) list.push(fleet);
  }

  const orbitLayout = new Map();
  for (const planet of state.planets) {
    const radius = planet.radius * transform.scale;
    orbitLayout.set(
      planet.id,
      prepareOrbitLanes(planet, fleetsByPlanet.get(planet.id) || [], radius, transform.scale),
    );
  }

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  drawBackground(ctx, state);

  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;
    drawOrbitTracks(ctx, center.x, center.y, orbitLayout.get(planet.id));
    drawPlanetBody(ctx, planet, center.x, center.y, radius);
  }

  drawPlanetFeedback(ctx, state, planetsById, transform);
  drawOrbitFleets(ctx, state, planetsById, orbitLayout, transform);
  drawFlightFleets(ctx, state, transform);
  drawDeathFeedback(ctx, state, transform);

  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;
    const layout = orbitLayout.get(planet.id);
    const labelOffset = layout && layout.extent > 0 ? layout.extent + 14 : radius + 25;
    const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
    drawPill(ctx, countText(planet.ships), center.x, center.y + labelOffset, {
      font: FONT_BADGE,
      height: 20,
      paddingX: 8,
      accent: owner === null ? NEUTRAL : SIDE_COLORS[owner],
    });
  }

  drawDragLines(ctx, state, safeView, planetsById, orbitLayout, transform);
  drawSelectionHighlights(ctx, state, safeView, planetsById, transform);

  ctx.restore();
}

function hashUnit(seed, index, salt) {
  let value =
    (seed >>> 0) ^
    Math.imul((index + 1) | 0, 0x85ebca6b) ^
    Math.imul((salt + 1) | 0, 0xc2b2ae35);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 4294967296;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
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
  return owner === 0 || owner === 1 ? SIDE_COLORS_LIGHT[owner] : NEUTRAL;
}

function ownerDark(owner) {
  return owner === 0 || owner === 1 ? SIDE_COLORS_DARK[owner] : NEUTRAL_DARK;
}

function traceOwnerShape(ctx, shape, radius) {
  ctx.beginPath();
  if (shape === 'hexagon') {
    for (let i = 0; i < 6; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 3;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  } else {
    ctx.arc(0, 0, radius, 0, TAU);
  }
}

function traceRoundedRect(ctx, x, y, width, height, radius) {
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

function drawPill(ctx, text, x, y, options = {}) {
  const font = options.font || FONT_BADGE;
  const height = options.height || 20;
  const paddingX = options.paddingX || 8;
  const accent = options.accent || BADGE_STROKE;
  const width = options.width || pillWidthFor(ctx, text, font, height, paddingX);

  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  traceRoundedRect(ctx, x - width / 2, y - height / 2, width, height, height / 2);
  ctx.fillStyle = BADGE_FILL;
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = 0.62;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = options.textColor || TEXT;
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function pillWidthFor(ctx, text, font, height, paddingX) {
  ctx.save();
  ctx.font = font;
  const textWidth = ctx.measureText ? ctx.measureText(text).width : text.length * 7;
  ctx.restore();
  return Math.max(height + 6, textWidth + paddingX * 2);
}

function canvasPillFits(x, y, width, height) {
  return (
    x - width / 2 >= 4 &&
    x + width / 2 <= VIEW_WIDTH - 4 &&
    y - height / 2 >= 4 &&
    y + height / 2 <= VIEW_HEIGHT - 4
  );
}

function positionBadgeClear(center, clearRadius, width, height, preferredAngles) {
  const distance = clearRadius + Math.hypot(width / 2, height / 2) + 6;
  for (const angle of preferredAngles) {
    const x = center.x + Math.cos(angle) * distance;
    const y = center.y + Math.sin(angle) * distance;
    if (canvasPillFits(x, y, width, height)) return { x, y };
  }

  const fallback = preferredAngles[0] || 0;
  return {
    x: clamp(
      center.x + Math.cos(fallback) * distance,
      width / 2 + 4,
      VIEW_WIDTH - width / 2 - 4,
    ),
    y: clamp(
      center.y + Math.sin(fallback) * distance,
      height / 2 + 4,
      VIEW_HEIGHT - height / 2 - 4,
    ),
  };
}

function badgeAnglesAround(preferred) {
  const offsets = [
    0,
    Math.PI / 2,
    -Math.PI / 2,
    Math.PI,
    Math.PI / 4,
    -Math.PI / 4,
    (3 * Math.PI) / 4,
    (-3 * Math.PI) / 4,
    Math.PI / 8,
    -Math.PI / 8,
    (3 * Math.PI) / 8,
    (-3 * Math.PI) / 8,
  ];
  return offsets.map((offset) => preferred + offset);
}

function drawBackground(ctx, state) {
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  if (typeof ctx.createRadialGradient === 'function') {
    const glow = ctx.createRadialGradient(
      VIEW_WIDTH / 2,
      VIEW_HEIGHT * 0.46,
      30,
      VIEW_WIDTH / 2,
      VIEW_HEIGHT / 2,
      VIEW_HEIGHT * 0.92,
    );
    glow.addColorStop(0, BACKGROUND_GLOW);
    glow.addColorStop(0.58, 'rgba(13, 24, 48, 0.46)');
    glow.addColorStop(1, 'rgba(5, 9, 20, 0)');
    ctx.save();
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    ctx.restore();
  }

  const seed = state.seed >>> 0;
  const starCount = 170;
  for (let i = 0; i < starCount; i += 1) {
    const x = 8 + hashUnit(seed, i, 11) * (VIEW_WIDTH - 16);
    const y = 8 + hashUnit(seed, i, 29) * (VIEW_HEIGHT - 16);
    const brightness = hashUnit(seed, i, 47);
    const sizeRoll = hashUnit(seed, i, 67);
    const radius = 0.45 + sizeRoll * sizeRoll * 1.6;
    const color = STAR_COLORS[i % STAR_COLORS.length];

    ctx.save();
    ctx.globalAlpha = 0.22 + brightness * 0.62;
    ctx.fillStyle = color;
    if (radius > 1.55) {
      const glint = radius * 2.4;
      ctx.fillRect(x - glint, y - 0.45, glint * 2, 0.9);
      ctx.fillRect(x - 0.45, y - glint, 0.9, glint * 2);
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function drawOrbitTracks(ctx, x, y, layout) {
  if (!layout || layout.lanes.length === 0) return;
  for (const lane of layout.lanes) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, lane.radius, 0, TAU);
    ctx.strokeStyle = ownerColor(lane.owner);
    ctx.globalAlpha = 0.15;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

function prepareOrbitLanes(planet, fleets, planetRadius, scale) {
  if (fleets.length === 0) return { lanes: [], extent: 0 };
  const sorted = fleets
    .filter((fleet) => fleet && (fleet.owner === 0 || fleet.owner === 1))
    .filter((fleet) => fleet.count > 0)
    .slice()
    .sort((a, b) => a.id - b.id);

  const laneGroups = [];
  if (planet.owner === 0 || planet.owner === 1) {
    const defenders = sorted.filter((fleet) => fleet.owner === planet.owner);
    const attackers = sorted.filter((fleet) => fleet.owner !== planet.owner);
    if (defenders.length > 0) laneGroups.push({ owner: planet.owner, fleets: defenders });
    if (attackers.length > 0) laneGroups.push({ owner: attackers[0].owner, fleets: attackers });
  } else {
    for (const owner of [0, 1]) {
      const group = sorted.filter((fleet) => fleet.owner === owner);
      if (group.length > 0) laneGroups.push({ owner, fleets: group });
    }
  }

  const lanes = [];
  let cursor = planetRadius + ORBIT_BASE_GAP;
  for (const group of laneGroups) {
    const allocations = allocateOrbitGlyphs(group.fleets, ORBIT_GLYPH_CAP);
    const totalGlyphs = allocations.reduce((sum, value) => sum + value, 0);
    const maxPlateRadius = Math.max(
      ...group.fleets.map((fleet) => {
        const kind = getShipKind(fleet.kind);
        return Math.max(4.4, kind.stats.radius * scale * 1.28);
      }),
    );
    const radius = cursor + (totalGlyphs > 12 ? 3 : 0);
    const plateOuter = maxPlateRadius * (group.owner === 1 ? 1.1 : 1);
    lanes.push({
      owner: group.owner,
      fleets: group.fleets,
      allocations,
      totalGlyphs,
      radius,
      plateRadius: maxPlateRadius,
      plateOuter,
    });
    cursor = radius + maxPlateRadius * 2 + 4.5;
  }

  let extent = 0;
  for (const lane of lanes) {
    extent = Math.max(extent, lane.radius + lane.plateOuter + 1.5);
  }
  return { lanes, extent };
}

function allocateOrbitGlyphs(fleets, cap) {
  const counts = fleets.map((fleet) => Math.max(1, Math.floor(fleet.count)));
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= cap) return counts;

  const allocations = counts.map((count) => {
    const share = Math.floor((cap * count) / total);
    return Math.min(count, Math.max(1, share));
  });
  let assigned = allocations.reduce((sum, value) => sum + value, 0);

  let guard = 0;
  while (assigned < cap && guard < 128) {
    let best = -1;
    let bestDeficit = -Infinity;
    for (let i = 0; i < fleets.length; i += 1) {
      if (allocations[i] >= counts[i]) continue;
      const target = (cap * counts[i]) / total;
      const deficit = target - allocations[i];
      if (deficit > bestDeficit) {
        bestDeficit = deficit;
        best = i;
      }
    }
    if (best < 0) break;
    allocations[best] += 1;
    assigned += 1;
    guard += 1;
  }

  guard = 0;
  while (assigned > cap && guard < 128) {
    let best = -1;
    for (let i = 0; i < fleets.length; i += 1) {
      if (allocations[i] <= 1) continue;
      if (best < 0 || allocations[i] > allocations[best]) best = i;
    }
    if (best < 0) break;
    allocations[best] -= 1;
    assigned -= 1;
    guard += 1;
  }

  return allocations;
}

function drawPlanetBody(ctx, planet, x, y, radius) {
  const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  const dark = ownerDark(owner);
  const shape = owner === null ? 'circle' : SIDE_SHAPES[owner];

  ctx.save();
  if (owner !== null) {
    ctx.save();
    ctx.translate(x, y);
    traceOwnerShape(ctx, shape, radius + 3.5);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  if (owner === null) {
    traceOwnerShape(ctx, 'circle', radius);
    ctx.fillStyle = 'rgba(13, 20, 36, 0.64)';
    ctx.fill();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = NEUTRAL;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.62, 0, TAU);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = NEUTRAL;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (owner === 0) {
    traceOwnerShape(ctx, 'circle', radius);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.save();
    traceOwnerShape(ctx, 'circle', radius);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(-radius * 0.34, -radius * 0.34, radius * 0.84, 0, TAU);
    ctx.fillStyle = light;
    ctx.globalAlpha = 0.25;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(radius * 0.42, radius * 0.42, radius * 0.9, 0, TAU);
    ctx.fillStyle = dark;
    ctx.globalAlpha = 0.4;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.73, 0, TAU);
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.globalAlpha = 1;

    traceOwnerShape(ctx, 'circle', radius);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.28, 0, TAU);
    ctx.fillStyle = OUTLINE;
    ctx.globalAlpha = 0.84;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = light;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.1, 0, TAU);
    ctx.fillStyle = light;
    ctx.fill();
  } else {
    traceOwnerShape(ctx, 'hexagon', radius);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.save();
    traceOwnerShape(ctx, 'hexagon', radius);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(-radius, -radius * 0.15);
    ctx.lineTo(-radius * 0.15, -radius * 0.95);
    ctx.lineTo(radius * 0.15, -radius * 0.15);
    ctx.closePath();
    ctx.fillStyle = light;
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(radius, radius * 0.15);
    ctx.lineTo(radius * 0.15, radius * 0.95);
    ctx.lineTo(-radius * 0.15, radius * 0.15);
    ctx.closePath();
    ctx.fillStyle = dark;
    ctx.globalAlpha = 0.38;
    ctx.fill();
    ctx.restore();

    traceOwnerShape(ctx, 'hexagon', radius * 0.68);
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.globalAlpha = 1;

    traceOwnerShape(ctx, 'hexagon', radius);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    traceOwnerShape(ctx, 'hexagon', radius * 0.29);
    ctx.fillStyle = OUTLINE;
    ctx.globalAlpha = 0.86;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = light;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    traceOwnerShape(ctx, 'hexagon', radius * 0.11);
    ctx.fillStyle = light;
    ctx.fill();
  }
  ctx.restore();

  drawPlanetDefense(ctx, planet, x, y, radius);
  ctx.restore();
}

function drawPlanetDefense(ctx, planet, x, y, radius) {
  const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
  const color = ownerColor(owner);
  const maxDefense = Number(planet.maxDefense);
  const defense = Number(planet.defense);
  const ratio =
    maxDefense > 0 && Number.isFinite(defense) ? clamp(defense / maxDefense, 0, 1) : 0;

  ctx.save();
  const ringRadius = radius + 5.7;
  ctx.beginPath();
  ctx.arc(x, y, ringRadius, 0, TAU);
  ctx.strokeStyle = DEFENSE_TRACK;
  ctx.lineWidth = 3.2;
  ctx.stroke();

  if (ratio > 0) {
    const start = -Math.PI / 2;
    const end = start + TAU * ratio;
    ctx.beginPath();
    ctx.arc(x, y, ringRadius, start, end);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 6.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  if (owner !== null && Number.isFinite(Number(planet.buildProgress))) {
    const progress = clamp(Number(planet.buildProgress), 0, 0.999);
    if (progress > 0) {
      ctx.beginPath();
      ctx.arc(x, y, radius + 2.5, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
      ctx.strokeStyle = SIDE_COLORS_LIGHT[owner];
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPlanetFeedback(ctx, state, planetsById, transform) {
  const events = Array.isArray(state.events) ? state.events : [];
  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue;
    if (event.type !== 'launch' && event.type !== 'capture') continue;
    const age = state.tick - event.tick;
    if (age < 0) continue;

    const planet = planetsById.get(event.planet);
    if (!planet) continue;
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;

    if (event.type === 'launch' && age <= LAUNCH_TICKS) {
      drawLaunchPulse(ctx, center.x, center.y, radius, age / LAUNCH_TICKS, event.owner);
    } else if (event.type === 'capture' && age <= CAPTURE_TICKS) {
      drawCaptureWave(
        ctx,
        center.x,
        center.y,
        radius,
        age / CAPTURE_TICKS,
        event.newOwner,
      );
    }
  }
}

function drawLaunchPulse(ctx, x, y, radius, progress, owner) {
  const color = ownerColor(owner);
  const alpha = Math.max(0, 1 - progress);
  const radiusOuter = radius + 9 + progress * 20;
  const radiusInner = radius + 7 + progress * 10;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radiusOuter, 0, TAU);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.9;
  ctx.lineWidth = 1.5 + alpha * 2.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radiusInner, 0, TAU);
  ctx.strokeStyle = ownerLight(owner);
  ctx.globalAlpha = alpha * 0.65;
  ctx.lineWidth = 1.1 + alpha;
  ctx.stroke();
  ctx.restore();
}

function drawCaptureWave(ctx, x, y, radius, progress, newOwner) {
  const color = ownerColor(newOwner);
  const light = ownerLight(newOwner);
  const eased = 1 - Math.pow(1 - progress, 3);
  const alpha = Math.max(0, 1 - progress);
  const waveRadius = radius + 8 + eased * 48;
  const innerRadius = radius + 4 + eased * 26;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, waveRadius, 0, TAU);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.28;
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, waveRadius - 3, 0, TAU);
  ctx.strokeStyle = light;
  ctx.globalAlpha = alpha * 0.9;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, innerRadius, 0, TAU);
  ctx.strokeStyle = light;
  ctx.globalAlpha = alpha * 0.55;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const shape = newOwner === 0 || newOwner === 1 ? SIDE_SHAPES[newOwner] : 'circle';
  ctx.translate(x, y);
  traceOwnerShape(ctx, shape, radius);
  ctx.fillStyle = light;
  ctx.globalAlpha = alpha * alpha * 0.42;
  ctx.fill();
  ctx.restore();
}

function drawOrbitFleets(ctx, state, planetsById, orbitLayout, transform) {
  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const layout = orbitLayout.get(planet.id);
    if (!layout) continue;

    const badgeFont = FONT_BADGE_SMALL;
    const badgeHeight = 17;
    const badgePaddingX = 6;
    const orbitBadgeAngles = [
      -Math.PI / 4,
      (-3 * Math.PI) / 4,
      -Math.PI / 2,
      -Math.PI / 8,
      (-7 * Math.PI) / 8,
      (-3 * Math.PI) / 8,
      (-5 * Math.PI) / 8,
      Math.PI,
      0,
      Math.PI / 8,
      (7 * Math.PI) / 8,
      Math.PI / 2,
    ];
    let badgeSlot = 0;
    for (let laneIndex = 0; laneIndex < layout.lanes.length; laneIndex += 1) {
      const lane = layout.lanes[laneIndex];
      const startAngle = -Math.PI / 2 + planet.id * 0.73 + laneIndex * 0.47;
      let slot = 0;

      for (let fleetIndex = 0; fleetIndex < lane.fleets.length; fleetIndex += 1) {
        const fleet = lane.fleets[fleetIndex];
        const glyphs = lane.allocations[fleetIndex];
        const kind = getShipKind(fleet.kind);

        for (let glyph = 0; glyph < glyphs; glyph += 1) {
          const angle = startAngle + (slot / lane.totalGlyphs) * TAU;
          const x = center.x + Math.cos(angle) * lane.radius;
          const y = center.y + Math.sin(angle) * lane.radius;
          drawShipGlyph(
            ctx,
            fleet,
            kind,
            state,
            x,
            y,
            angle + Math.PI / 2,
            transform.scale,
          );
          slot += 1;
        }

        if (fleet.count > glyphs && fleet.owner !== planet.owner) {
          const label = countText(fleet.count);
          const badgeWidth = pillWidthFor(
            ctx,
            label,
            badgeFont,
            badgeHeight,
            badgePaddingX,
          );
          const clearRadius = Math.max(
            layout.extent,
            lane.radius + lane.plateOuter,
          );
          const angles = [];
          for (let i = 0; i < orbitBadgeAngles.length; i += 1) {
            angles.push(orbitBadgeAngles[(badgeSlot + i) % orbitBadgeAngles.length]);
          }
          const startAngle = orbitBadgeAngles[badgeSlot % orbitBadgeAngles.length];
          for (let i = 1; i < 16; i += 1) {
            angles.push(startAngle + (i * TAU) / 16);
          }
          const badge = positionBadgeClear(
            center,
            clearRadius,
            badgeWidth,
            badgeHeight,
            angles,
          );
          drawPill(ctx, label, badge.x, badge.y, {
            font: badgeFont,
            height: badgeHeight,
            paddingX: badgePaddingX,
            width: badgeWidth,
            accent: ownerColor(fleet.owner),
          });
          badgeSlot += 1;
        }
      }
    }
  }
}

function drawFlightFleets(ctx, state, transform) {
  const fleets = Array.isArray(state.fleets) ? state.fleets : [];
  for (const fleet of fleets) {
    if (!fleet || !(fleet.count > 0) || fleet.planet !== null || fleet.target === null) {
      continue;
    }
    const kind = getShipKind(fleet.kind);
    const center = worldToCanvas(state, fleet.x, fleet.y);
    const glyphs = Math.min(Math.max(1, Math.floor(fleet.count)), FLIGHT_GLYPH_CAP);
    const spacing = Math.max(9.4, kind.stats.radius * transform.scale * 2.75);
    const cols = glyphs === 1 ? 1 : 2;
    const rows = Math.ceil(glyphs / cols);
    const halfLength = ((rows - 1) * spacing) / 2;
    const heading = Number.isFinite(fleet.angle) ? fleet.angle : 0;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);

    for (let i = 0; i < glyphs; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const localX = halfLength - row * spacing;
      const localY = (col - (cols - 1) / 2) * spacing;
      const x = center.x + localX * cos - localY * sin;
      const y = center.y + localX * sin + localY * cos;
      drawShipGlyph(ctx, fleet, kind, state, x, y, heading, transform.scale);
    }

    const badgeFont = FONT_BADGE_SMALL;
    const badgeHeight = 17;
    const badgePaddingX = 6;
    const label = countText(fleet.count);
    const badgeWidth = pillWidthFor(ctx, label, badgeFont, badgeHeight, badgePaddingX);
    const shipRadius =
      kind.stats && Number.isFinite(kind.stats.radius) ? kind.stats.radius : 3;
    const plateRadius = Math.max(4.4, shipRadius * transform.scale * 1.28);
    const plateOuter = plateRadius * (fleet.owner === 1 ? 1.1 : 1);
    const glyphSpread = Math.hypot(halfLength, ((cols - 1) / 2) * spacing);
    const badge = positionBadgeClear(
      center,
      glyphSpread + plateOuter,
      badgeWidth,
      badgeHeight,
      badgeAnglesAround(heading + Math.PI),
    );
    drawPill(ctx, label, badge.x, badge.y, {
      font: badgeFont,
      height: badgeHeight,
      paddingX: badgePaddingX,
      width: badgeWidth,
      accent: ownerColor(fleet.owner),
    });
  }
}

function drawShipGlyph(ctx, fleet, kind, state, x, y, rotation, scale) {
  const owner = fleet.owner === 0 || fleet.owner === 1 ? fleet.owner : null;
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  const shape = owner === null ? 'circle' : SIDE_SHAPES[owner];
  const shipRadius =
    kind.stats && Number.isFinite(kind.stats.radius) ? kind.stats.radius : 3;
  const plateRadius = Math.max(4.4, shipRadius * scale * 1.28);
  const plateShapeRadius = shape === 'hexagon' ? plateRadius * 1.1 : plateRadius;

  ctx.save();
  ctx.translate(x, y);
  traceOwnerShape(ctx, shape, plateShapeRadius);
  ctx.fillStyle = SHIP_PLATE_FILL;
  ctx.fill();
  ctx.globalAlpha = 0.86;
  ctx.strokeStyle = light;
  ctx.lineWidth = 1.15;
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.rotate(rotation);
  ctx.scale(scale, scale);
  const shipView = {
    color,
    light,
    outline: OUTLINE,
    shape,
    shapeMarker: shape,
    radius: shipRadius,
    tick: state.tick,
    scale,
  };
  kind.draw(ctx, fleet, shipView);
  ctx.restore();
}

function drawDeathFeedback(ctx, state, transform) {
  const events = Array.isArray(state.events) ? state.events : [];
  for (const event of events) {
    if (!event || event.type !== 'death') continue;
    const age = state.tick - event.tick;
    if (age < 0 || age > DEATH_TICKS) continue;

    const progress = age / DEATH_TICKS;
    const fade = (1 - progress) * (1 - progress);
    const center = worldToCanvas(state, event.x, event.y);
    const color = ownerColor(event.owner);
    const light = ownerLight(event.owner);
    const sparkCount = clamp(Math.max(1, Math.floor(Number(event.count) || 1)), 1, 8);

    ctx.save();
    ctx.beginPath();
    ctx.arc(center.x, center.y, 3 + progress * 11, 0, TAU);
    ctx.fillStyle = color;
    ctx.globalAlpha = fade * 0.14;
    ctx.fill();

    for (let i = 0; i < sparkCount; i += 1) {
      const angle = hashUnit(state.seed, event.tick + i * 97, event.owner + 211) * TAU;
      const distance = 4 + progress * (14 + hashUnit(state.seed, event.tick, i + 307) * 18);
      const px = center.x + Math.cos(angle) * distance;
      const py = center.y + Math.sin(angle) * distance + progress * progress * 4;
      const nearDistance = distance * 0.52;
      const nearX = center.x + Math.cos(angle) * nearDistance;
      const nearY = center.y + Math.sin(angle) * nearDistance + progress * progress * 2;

      ctx.beginPath();
      ctx.moveTo(nearX, nearY);
      ctx.lineTo(px, py);
      ctx.strokeStyle = i % 2 === 0 ? light : color;
      ctx.globalAlpha = fade;
      ctx.lineWidth = Math.max(1, (1 - progress) * 2.4);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(center.x, center.y, Math.max(0.8, 2.8 * (1 - progress)), 0, TAU);
    ctx.fillStyle = light;
    ctx.globalAlpha = fade;
    ctx.fill();
    ctx.restore();
  }
}

function drawDragLines(ctx, state, view, planetsById, orbitLayout, transform) {
  if (!Array.isArray(view.sources) || !view.pointer) return;
  const pointerX = Number(view.pointer.x);
  const pointerY = Number(view.pointer.y);
  if (!Number.isFinite(pointerX) || !Number.isFinite(pointerY)) return;

  const targetPlanet =
    view.target !== null && view.target !== undefined ? planetsById.get(view.target) : null;

  for (const sourceId of view.sources) {
    const source = planetsById.get(sourceId);
    if (!source) continue;
    if (targetPlanet && targetPlanet.id === source.id) continue;

    const sourceCenter = worldToCanvas(state, source.x, source.y);
    const sourceRadius = source.radius * transform.scale;
    let endX = pointerX;
    let endY = pointerY;
    let endPad = 0;

    if (targetPlanet) {
      const targetCenter = worldToCanvas(state, targetPlanet.x, targetPlanet.y);
      endX = targetCenter.x;
      endY = targetCenter.y;
      const targetLayout = orbitLayout.get(targetPlanet.id);
      endPad = Math.max(
        targetPlanet.radius * transform.scale + 17,
        targetLayout ? targetLayout.extent + 10 : 0,
      );
    }

    const dx = endX - sourceCenter.x;
    const dy = endY - sourceCenter.y;
    const distance = Math.hypot(dx, dy);
    const sourceLayout = orbitLayout.get(source.id);
    const startPad = Math.max(
      sourceRadius + 15,
      sourceLayout ? sourceLayout.extent + 8 : 0,
    );
    if (distance <= startPad + endPad + 4) continue;

    const ux = dx / distance;
    const uy = dy / distance;
    const startX = sourceCenter.x + ux * startPad;
    const startY = sourceCenter.y + uy * startPad;
    const tipX = endX - ux * endPad;
    const tipY = endY - uy * endPad;
    const light = ownerLight(source.owner);
    const color = ownerColor(source.owner);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(tipX, tipY);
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
    ctx.restore();
  }
}

function drawSelectionHighlights(ctx, state, view, planetsById, transform) {
  const sourceIds = new Set(Array.isArray(view.sources) ? view.sources : []);
  const targetPlanet =
    view.target !== null &&
    view.target !== undefined &&
    !sourceIds.has(view.target)
      ? planetsById.get(view.target)
      : null;

  if (targetPlanet) {
    const center = worldToCanvas(state, targetPlanet.x, targetPlanet.y);
    const radius = targetPlanet.radius * transform.scale;
    ctx.save();
    ctx.strokeStyle = TARGET_HIGHLIGHT;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius + 13.2, 0, TAU);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius + 10.1, 0, TAU);
    ctx.globalAlpha = 0.82;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  }

  for (const planetId of sourceIds) {
    const planet = planetsById.get(planetId);
    if (!planet) continue;
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;
    const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
    const ringRadius = radius + 10.4;

    ctx.save();
    ctx.beginPath();
    ctx.arc(center.x, center.y, ringRadius, 0, TAU);
    ctx.strokeStyle = ownerLight(owner);
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = SOURCE_HIGHLIGHT;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    for (let i = 0; i < 4; i += 1) {
      const angle = -Math.PI / 2 + i * (TAU / 4);
      const x = center.x + Math.cos(angle) * ringRadius;
      const y = center.y + Math.sin(angle) * ringRadius;
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, TAU);
      ctx.fillStyle = SOURCE_HIGHLIGHT;
      ctx.fill();
    }
    ctx.restore();
  }
}
