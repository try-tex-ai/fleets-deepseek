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
 * - planetAt(state, canvasX, canvasY, options = {}) -> planet id, or null.
 *   Hit radii are generously padded around each planet so it is easy to grab
 *   with a mouse. With `{ touch: true }` the hit circle is larger so a thumb
 *   can grab a planet without covering it.
 * - draw(ctx, state, view = {}) -> draws the complete board in one frame.
 *
 * `view` shape
 * ------------
 * {
 *   sources: number[],                         // planet ids selected to send
 *   pointer: { x, y } | null,                  // logical canvas pixels
 *   target: number | null,                      // planet id under the pointer
 *   touch: boolean,                            // true during a touch drag
 *   labelScale: number                         // 1 at 1280px wide, up to 2.5
 * }
 *
 * When `touch` is false or absent and `labelScale` is absent or 1, every
 * drawing call is the same as on a desktop mouse. `labelScale` multiplies
 * count-pill font size, height, horizontal padding and measured width so
 * numbers keep their CSS-pixel size on a smaller canvas; values outside
 * 1..2.5 are clamped. Touch drags add larger rings and a thicker, outlined
 * drag line so the gesture stays visible around a finger.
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
import { ORBIT_RINGS, ringRadius } from './draw/flight.js';
import {
  SHIELD_MAX_CHARGES,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  TICK_RATE,
} from './rules/world.js';
import {
  BACKGROUND,
  BACKGROUND_GLOW,
  STAR_COLORS,
  SIDE_COLORS,
  SIDE_COLORS_LIGHT,
  SIDE_COLORS_DARK,
  SIDE_SHAPES,
  PLANET_DRAW_SCALE,
  NEUTRAL,
  NEUTRAL_DARK,
  TEXT,
  TEXT_MUTED,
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
const PLANET_TOUCH_HIT_MIN = 64;
const PLANET_TOUCH_HIT_PAD = 52;
const ORBIT_GLYPH_CAP = 24;
const FLIGHT_GLYPH_CAP = 8;
const ORBIT_BASE_GAP = 19;
const PLANET_RING_PAD = 10;
const LABEL_EDGE_MARGIN = 4;
const LABEL_GAP = 2;
const LABEL_DIRECTIONS = 16;
const LABEL_RINGS = 6;
const LABEL_RINGS_LARGE = 12;
const LABEL_FIRST_RING_STEP = 12;
const LABEL_RING_STEP = 14;
const LABEL_RING_GROWTH = 6;
const LABEL_SCALE_MIN = 1;
const LABEL_SCALE_MAX = 2.5;
const LABEL_DIRECTION_OFFSETS = [
  0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8,
];
const ORBIT_BADGE_ANGLES = [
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
const CAPTURE_TICKS = 45;
const DEATH_TICKS = 36;
const LAUNCH_TICKS = 20;
const BODY_SHIP_SCALE = 1.45;
const FLIGHT_CAPTURE_TICKS = 180;
const FLIGHT_LAUNCH_TICKS = 30;
const FLIGHT_BUILD_TICKS = 28;
const FLIGHT_DEATH_TICKS = 48;
const FLIGHT_SHOT_TICKS = 12;
const SHIELD_CORE = '#e6faff';
const SHIELD_RIM = '#63ccff';
const SHIELD_GLOW = '#2b9fe0';
const SHIELD_REFUSE = '#ff7a5c';
const SHIELD_REFUSE_LIGHT = '#ffd6ad';
const SHIELD_CLOCK_FILL = 'rgba(4, 18, 30, 0.95)';
const SHIELD_HIT_PERIOD = 10;
const SHIELD_HIT_PHASE = 4;
const SHIELD_HUD_HEIGHT = 26;
const SHIELD_HUD_PIP = 7.2;
const SHIELD_HUD_GAP = 4.8;
const SHIELD_HUD_PADDING = 9;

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

export function planetAt(state, canvasX, canvasY, options = {}) {
  if (!state || !Array.isArray(state.planets)) return null;
  const touch = Boolean(options && options.touch === true);
  const transform = boardTransform(state);
  const hitMin = touch ? PLANET_TOUCH_HIT_MIN : PLANET_HIT_MIN;
  const hitPad = touch ? PLANET_TOUCH_HIT_PAD : PLANET_HIT_PAD;
  let found = null;
  let bestDistance = Infinity;

  for (const planet of state.planets) {
    const x = transform.offsetX + planet.x * transform.scale;
    const y = transform.offsetY + planet.y * transform.scale;
    const hitRadius = Math.max(
      hitMin,
      planet.radius * transform.scale + hitPad,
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
  const look = sanitizeLook(safeView.look);
  if (look) {
    const scale = VIEW_WIDTH / look.width;
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-look.x, -look.y);
  }
  try {
    drawBoard(ctx, state, safeView);
  } finally {
    if (look) ctx.restore();
  }
}

function sanitizeLook(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  const width = Number(value.width);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || width <= 0) {
    return null;
  }
  return { x, y, width };
}

function drawBoard(ctx, state, safeView) {
  const touch = safeView.touch === true;
  const labelScale = sanitizeLabelScale(safeView.labelScale);
  const transform = boardTransform(state);

  if (Array.isArray(safeView.bodies)) {
    drawBodies(ctx, state, safeView, touch, labelScale, transform);
    return;
  }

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

  const shieldUi = hasShieldUi(state, safeView);
  const hold = shieldUi ? readHold(safeView, state) : null;
  const hideBank = Boolean(sanitizeLook(safeView.look));
  const visualTick = Number.isFinite(Number(safeView.visualTick))
    ? Number(safeView.visualTick)
    : state.tick;
  const reducedMotion = safeView.reducedMotion === true;
  const shieldRings = [];
  const shieldBank = shieldUi && !hideBank
    ? shieldBankMetrics(ctx, state, labelScale)
    : null;
  const extraObstacles = [];
  if (shieldUi) {
    if (shieldBank) extraObstacles.push(shieldBank.rect);
    for (const planet of state.planets) {
      if (shieldTicksOf(planet) <= 0) continue;
      const center = worldToCanvas(state, planet.x, planet.y);
      const radius = planet.radius * transform.scale;
      const shieldRadius = shieldRadiusFor(
        planet,
        radius,
        transform.scale,
        labelScale,
      );
      const clock = shieldClockMetrics(ctx, planet, center, shieldRadius, labelScale);
      extraObstacles.push(clock.rect);
      shieldRings.push({ planet, center, radius: shieldRadius, clock });
    }
  }

  const labelLayout = placeCountLabels(
    ctx,
    state,
    transform,
    orbitLayout,
    labelScale,
    extraObstacles,
  );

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
  drawOrbitFleets(ctx, state, planetsById, orbitLayout, transform, labelLayout);
  drawFlightFleets(ctx, state, transform, labelLayout);
  drawDeathFeedback(ctx, state, transform);

  if (shieldUi) {
    const blockers = fallbackHitBlockers(labelLayout, shieldRings);
    const hitReach = shieldRingScaleFor(labelScale);
    for (const ring of shieldRings) {
      const hitBearing = fallbackHitBearing(
        blockers,
        ring.center.x,
        ring.center.y,
        ring.radius,
        ring.planet.id,
        visualTick,
        reducedMotion,
        hitReach,
      );
      drawFallbackRaisedShield(
        ctx,
        state,
        ring.planet,
        ring.center,
        ring.radius,
        labelScale,
        visualTick,
        reducedMotion,
        hitBearing,
      );
    }
    for (const ring of shieldRings) drawFallbackShieldTime(ctx, ring.clock);
    if (hold) {
      const planet = state.planets.find((candidate) => candidate.id === hold.planetId);
      if (planet) {
        const center = worldToCanvas(state, planet.x, planet.y);
        const radius = shieldRadiusFor(
          planet,
          planet.radius * transform.scale,
          transform.scale,
          labelScale,
        );
        drawFallbackShieldHold(
          ctx,
          center.x,
          center.y,
          radius,
          hold.progress,
          hold.canRaise,
          touch,
          shieldRingScaleFor(labelScale),
        );
      }
    }
  }

  for (const planet of state.planets) {
    const label = labelLayout.planets.get(planet.id);
    if (!label) continue;
    drawPill(ctx, label.text, label.x, label.y, {
      font: label.font,
      height: label.height,
      paddingX: label.paddingX,
      width: label.width,
      accent: label.accent,
    });
  }

  if (shieldBank) drawFallbackShieldBank(ctx, shieldBank);

  drawDragLines(
    ctx,
    state,
    safeView,
    planetsById,
    orbitLayout,
    transform,
    touch,
    labelScale,
  );
  drawSelectionHighlights(
    ctx,
    state,
    safeView,
    planetsById,
    transform,
    touch,
    labelScale,
  );

  ctx.restore();
}

function drawFallbackRaisedShield(
  ctx,
  state,
  planet,
  center,
  radius,
  labelScale,
  tick,
  reducedMotion,
  hitBearing,
) {
  const shieldTicks = shieldTicksOf(planet);
  if (!(shieldTicks > 0)) return;
  const ratio = clamp(shieldTicks / SHIELD_TICKS, 0, 1);
  const ringScale = shieldRingScaleFor(labelScale);
  const hit = shieldHitFor(state, planet.id, tick, reducedMotion);
  const displayTick = Number.isFinite(Number(tick)) ? Number(tick) : 0;
  const beat =
    ((displayTick + planet.id * 3 + SHIELD_HIT_PHASE) % SHIELD_HIT_PERIOD) /
    SHIELD_HIT_PERIOD;
  const pulse =
    hit.live && !reducedMotion ? hit.strength * (1 - beat) * (1 - beat) : 0;
  const steady = reducedMotion && hit.active ? 0.5 : 0;
  const bearing = Number.isFinite(hitBearing)
    ? hitBearing
    : -Math.PI / 2 + ((planet.id * 1.7) % TAU);
  const x = center.x;
  const y = center.y;
  const r = radius;
  const innerRadius = Math.max(1, r - 4.4 * ringScale);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.05 + 0.22 * pulse + 0.06 * steady;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = SHIELD_GLOW;
  ctx.globalAlpha = 0.22 + 0.55 * pulse + 0.26 * steady;
  ctx.lineWidth = (12 + 10 * pulse + 4 * steady) * ringScale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.28 + 0.42 * pulse;
  ctx.lineWidth = (6.2 + 3.2 * pulse) * ringScale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = OUTLINE;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 4.2 * ringScale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = 0.44 + 0.52 * pulse + 0.5 * steady;
  ctx.lineWidth = (1.5 + 1.1 * pulse) * ringScale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, innerRadius, 0, TAU);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 0.22 + 0.38 * pulse + 0.18 * steady;
  ctx.lineWidth = (1.05 + 0.85 * pulse) * ringScale;
  ctx.stroke();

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

  const sunBearing = -2.31;
  ctx.beginPath();
  ctx.arc(
    x,
    y,
    Math.max(1, r - 3.2 * ringScale),
    sunBearing - 0.42,
    sunBearing + 0.42,
  );
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 0.5 + 0.35 * pulse;
  ctx.lineWidth = 2.4 * ringScale;
  ctx.stroke();

  const start = -Math.PI / 2;
  const end = start + TAU * ratio;
  ctx.beginPath();
  ctx.arc(x, y, r, start, end);
  ctx.strokeStyle = SHIELD_GLOW;
  ctx.globalAlpha = 0.62 + 0.2 * pulse;
  ctx.lineWidth = 9.5 * ringScale;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r, start, end);
  ctx.strokeStyle = SHIELD_CORE;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3.3 * ringScale;
  ctx.stroke();
  const capX = x + Math.cos(end) * r;
  const capY = y + Math.sin(end) * r;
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
    const rippleR = r + (3 + beat * 15) * ringScale;
    ctx.beginPath();
    ctx.arc(x, y, rippleR, 0, TAU);
    ctx.strokeStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.9 * pulse;
    ctx.lineWidth = (4.4 - 1.8 * beat) * ringScale;
    ctx.stroke();
    const half = 0.38 + 0.26 * (1 - beat);
    ctx.beginPath();
    ctx.arc(x, y, r, bearing - half, bearing + half);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = 0.72 * pulse;
    ctx.lineWidth = (16 - 3 * beat) * ringScale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, bearing - half * 0.85, bearing + half * 0.85);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.98 * pulse;
    ctx.lineWidth = (7 - 2 * beat) * ringScale;
    ctx.stroke();
    const ix = x + Math.cos(bearing) * r;
    const iy = y + Math.sin(bearing) * r;
    const nx = -Math.sin(bearing);
    const ny = Math.cos(bearing);
    const ax = Math.cos(bearing);
    const ay = Math.sin(bearing);
    const reach = (8 + beat * 8) * ringScale;
    const spur = (8.5 - 3 * beat) * ringScale;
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
  } else if (steady > 0) {
    const ix = x + Math.cos(bearing) * r;
    const iy = y + Math.sin(bearing) * r;
    ctx.beginPath();
    ctx.arc(x, y, r, bearing - 0.42, bearing + 0.42);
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

function drawFallbackShieldHold(
  ctx,
  x,
  y,
  radius,
  progress,
  canRaise,
  touch,
  ringScale,
) {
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

function drawFallbackShieldPip(ctx, slot) {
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
    ctx.lineWidth = Math.max(1.4, r * 0.34);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.6, 0, TAU);
    ctx.fillStyle = SHIELD_CORE;
    ctx.globalAlpha = 0.96;
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.strokeStyle = SHIELD_RIM;
    ctx.globalAlpha = slot.fill > 0 ? 0.75 : 0.44;
    ctx.lineWidth = Math.max(1.3, r * 0.24);
    ctx.stroke();
    if (slot.fill > 0) {
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * slot.fill);
      ctx.strokeStyle = SHIELD_RIM;
      ctx.globalAlpha = 0.98;
      ctx.lineWidth = Math.max(1.8, r * 0.4);
      ctx.stroke();
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r * 0.62, 0, TAU);
      ctx.clip();
      const fillHeight = r * 1.24 * slot.fill;
      const top = y + r * 0.62 - fillHeight;
      ctx.beginPath();
      ctx.moveTo(x - r, top);
      ctx.lineTo(x + r, top);
      ctx.lineTo(x + r, y + r * 0.62);
      ctx.lineTo(x - r, y + r * 0.62);
      ctx.closePath();
      ctx.fillStyle = SHIELD_RIM;
      ctx.globalAlpha = 0.44;
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

function drawFallbackShieldBank(ctx, bank) {
  if (!bank) return;
  ctx.save();
  traceRoundedRect(ctx, bank.x, bank.y, bank.width, bank.height, bank.height / 2);
  ctx.fillStyle = 'rgba(3, 8, 16, 0.86)';
  ctx.fill();
  ctx.strokeStyle = SHIELD_RIM;
  ctx.globalAlpha = bank.charges > 0 ? 0.66 : 0.34;
  ctx.lineWidth = 1.2 * bank.labelScale;
  ctx.stroke();
  ctx.globalAlpha = 1;
  for (const slot of bank.slots) drawFallbackShieldPip(ctx, slot);
  ctx.font = bank.font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = bank.charges > 0 ? SHIELD_CORE : TEXT_MUTED;
  ctx.fillText(bank.label, bank.labelX, bank.labelY + 0.5);
  ctx.restore();
}

function drawFallbackShieldTime(ctx, clock) {
  const { x, y, width, height, font, paddingX, iconRadius, iconGap } = clock;
  const ls = clock.labelScale || 1;
  const halfW = width / 2;
  const halfH = height / 2;
  const anchor = clock.anchor || { x, y };
  const angle = Number.isFinite(clock.anchorAngle)
    ? clock.anchorAngle
    : Math.PI / 4;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const bubbleRadius = Number.isFinite(clock.bubbleRadius)
    ? clock.bubbleRadius
    : 0;
  const rimX = anchor.x + ux * bubbleRadius;
  const rimY = anchor.y + uy * bubbleRadius;
  const support = Math.abs(ux) * halfW + Math.abs(uy) * halfH;
  const edgeX = x - ux * support;
  const edgeY = y - uy * support;
  const ratio = clamp(Number(clock.ratio) || 0, 0, 1);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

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

  traceRoundedRect(ctx, x - halfW, y - halfH, width, height, halfH);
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

  const iconX = x - halfW + paddingX + iconRadius;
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

  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = SHIELD_CORE;
  ctx.fillText(clock.text, iconX + iconRadius + iconGap, y + 0.5);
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
  return owner === 0 || owner === 1 ? SIDE_COLORS_LIGHT[owner] : NEUTRAL;
}

function ownerDark(owner) {
  return owner === 0 || owner === 1 ? SIDE_COLORS_DARK[owner] : NEUTRAL_DARK;
}

function shieldTicksOf(planet) {
  const ticks = Number(planet && planet.shieldTicks);
  return Number.isFinite(ticks) && ticks > 0 ? ticks : 0;
}

function shieldSecondsOf(planet) {
  return Math.max(1, Math.ceil(shieldTicksOf(planet) / TICK_RATE));
}

function shieldRingScaleFor(labelScale) {
  return clamp(Math.sqrt(labelScale), 1, 1.65);
}

function shieldRadiusFor(planet, radius, transformScale, labelScale) {
  void planet;
  void transformScale;
  return radius + 50 * shieldRingScaleFor(labelScale);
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

function shieldHitFor(state, planetId, tick, reducedMotion) {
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

function hasShieldUi(state, view) {
  const planets = state && Array.isArray(state.planets) ? state.planets : [];
  if (planets.some((planet) => shieldTicksOf(planet) > 0)) return true;
  const hold = view && view.hold;
  if (!hold || typeof hold !== 'object') return false;
  return planets.some((planet) => planet && planet.id === hold.planetId);
}

function readHold(view, state) {
  const hold = view && view.hold;
  if (!hold || typeof hold !== 'object') return null;
  const planet =
    state && Array.isArray(state.planets)
      ? state.planets.find((candidate) => candidate && candidate.id === hold.planetId)
      : null;
  if (!planet) return null;
  return {
    planetId: planet.id,
    progress: clamp(Number(hold.progress) || 0, 0, 1),
    canRaise: hold.canRaise === true,
  };
}

function shieldBankMetrics(ctx, state, labelScale) {
  const raw =
    state && Array.isArray(state.shieldBank) ? state.shieldBank[0] : null;
  if (!raw || !Number.isFinite(Number(raw.charges))) return null;
  const charges = clamp(
    Math.floor(Number(raw.charges)),
    0,
    SHIELD_MAX_CHARGES,
  );
  const rawRecharge = Number(raw.rechargeTicks);
  const rechargeTicks = Number.isFinite(rawRecharge) ? Math.max(0, rawRecharge) : 0;
  const recharge =
    charges < SHIELD_MAX_CHARGES
      ? clamp(rechargeTicks / SHIELD_RECHARGE_TICKS, 0, 1)
      : 0;
  const pipRadius = SHIELD_HUD_PIP * labelScale;
  const gap = SHIELD_HUD_GAP * labelScale;
  const pad = SHIELD_HUD_PADDING * labelScale;
  const font = scaledFont(FONT_BADGE_SMALL, labelScale);
  const label = 'SHIELD';
  ctx.save();
  ctx.font = font;
  const labelW = ctx.measureText
    ? ctx.measureText(label).width
    : label.length * 7 * labelScale;
  ctx.restore();
  const slotsW =
    SHIELD_MAX_CHARGES * pipRadius * 2 + (SHIELD_MAX_CHARGES - 1) * gap;
  const width = pad * 2 + slotsW + gap + labelW;
  const height = SHIELD_HUD_HEIGHT * labelScale;
  const x = 14;
  const y = 14;
  const slotY = y + height / 2;
  const slots = [];
  for (let i = 0; i < SHIELD_MAX_CHARGES; i += 1) {
    const filling = i === charges && charges < SHIELD_MAX_CHARGES;
    slots.push({
      x: x + pad + pipRadius + i * (pipRadius * 2 + gap),
      y: slotY,
      r: pipRadius,
      filled: i < charges,
      filling,
      fill: filling ? recharge : 0,
    });
  }
  const metrics = {
    charges,
    max: SHIELD_MAX_CHARGES,
    rechargeTicks,
    recharge,
    slots,
    label,
    font,
    labelScale,
    labelSize: 12 * labelScale,
    labelX: x + pad + slotsW + gap,
    labelY: slotY,
    x,
    y,
    width,
    height,
    rect: {
      minX: x - 2,
      minY: y - 2,
      maxX: x + width + 2,
      maxY: y + height + 2,
    },
  };
  return metrics;
}

function shieldClockMetrics(ctx, planet, center, radius, labelScale) {
  const text = `${shieldSecondsOf(planet)}s`;
  const font = scaledFont(FONT_BADGE_SMALL, labelScale);
  const height = 21 * labelScale;
  const paddingX = 6 * labelScale;
  const iconRadius = 5.6 * labelScale;
  const iconGap = 4.6 * labelScale;
  ctx.save();
  ctx.font = font;
  const textWidth = ctx.measureText
    ? ctx.measureText(text).width
    : text.length * 7 * labelScale;
  ctx.restore();
  const width = paddingX * 2 + iconRadius * 2 + iconGap + textWidth;
  const angle = Math.PI / 4;
  const support =
    Math.abs(Math.cos(angle)) * (width / 2) +
    Math.abs(Math.sin(angle)) * (height / 2);
  const distance = radius + 4 * labelScale + support;
  const x = center.x + Math.cos(angle) * distance;
  const y = center.y + Math.sin(angle) * distance;
  return {
    text,
    font,
    height,
    paddingX,
    width,
    iconRadius,
    iconGap,
    textWidth,
    labelScale,
    ratio: clamp(shieldTicksOf(planet) / SHIELD_TICKS, 0, 1),
    x,
    y,
    anchor: center,
    bubbleRadius: radius,
    anchorAngle: angle,
    rect: rectFromCenter(x, y, width + 4, height + 4),
  };
}

function pointRectDistance(px, py, rect) {
  const nx = clamp(px, rect.minX, rect.maxX);
  const ny = clamp(py, rect.minY, rect.maxY);
  return Math.hypot(px - nx, py - ny);
}

function fallbackHitBlockers(labelLayout, shieldRings) {
  const blockers = [];
  if (labelLayout) {
    for (const map of [labelLayout.planets, labelLayout.fleets]) {
      if (!map) continue;
      for (const label of map.values()) {
        if (!label) continue;
        blockers.push(
          rectFromCenter(label.x, label.y, label.width, label.height),
        );
      }
    }
  }
  for (const ring of shieldRings || []) {
    if (ring && ring.clock && ring.clock.rect) blockers.push(ring.clock.rect);
  }
  return blockers;
}

function fallbackHitBearing(
  blockers,
  cx,
  cy,
  radius,
  planetId,
  tick,
  reducedMotion,
  ringScale = 1,
) {
  const displayTick = Number.isFinite(Number(tick)) ? Number(tick) : 0;
  const pulseIndex = Math.floor(
    (displayTick + planetId * 3 + SHIELD_HIT_PHASE) / SHIELD_HIT_PERIOD,
  );
  const baseBearing = reducedMotion
    ? -Math.PI / 2 + ((planetId * 1.7) % TAU)
    : -Math.PI / 2 + ((planetId * 1.7 + pulseIndex * 2.399) % TAU);
  const reach = 18 * ringScale;
  for (let i = 0; i < 16; i += 1) {
    const turn = i === 0 ? 0 : (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2);
    const angle = baseBearing + (turn * TAU) / 16;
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

function scaledFont(font, labelScale) {
  if (labelScale === 1) return font;
  return font.replace(/(\d+(?:\.\d+)?)px/, (match, size) => {
    const scaled = Number(size) * labelScale;
    return `${Number(scaled.toFixed(4))}px`;
  });
}

function countLabelMetrics(ctx, text, baseFont, baseHeight, basePaddingX, labelScale) {
  const baseWidth = pillWidthFor(ctx, text, baseFont, baseHeight, basePaddingX);
  if (labelScale === 1) {
    return {
      font: baseFont,
      height: baseHeight,
      paddingX: basePaddingX,
      width: baseWidth,
    };
  }
  return {
    font: scaledFont(baseFont, labelScale),
    height: baseHeight * labelScale,
    paddingX: basePaddingX * labelScale,
    width: baseWidth * labelScale,
  };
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

function canvasRectFits(rect) {
  return (
    rect.minX >= LABEL_EDGE_MARGIN &&
    rect.minY >= LABEL_EDGE_MARGIN &&
    rect.maxX <= VIEW_WIDTH - LABEL_EDGE_MARGIN &&
    rect.maxY <= VIEW_HEIGHT - LABEL_EDGE_MARGIN
  );
}

function outsideCanvasArea(rect) {
  const insideWidth =
    Math.max(0, Math.min(rect.maxX, VIEW_WIDTH) - Math.max(rect.minX, 0));
  const insideHeight =
    Math.max(0, Math.min(rect.maxY, VIEW_HEIGHT) - Math.max(rect.minY, 0));
  const area = (rect.maxX - rect.minX) * (rect.maxY - rect.minY);
  return area - insideWidth * insideHeight;
}

function shipPlateGeometry(fleet, kind, scale) {
  const owner = fleet.owner === 0 || fleet.owner === 1 ? fleet.owner : null;
  const shape = owner === null ? 'circle' : SIDE_SHAPES[owner];
  const shipRadius =
    kind.stats && Number.isFinite(kind.stats.radius) ? kind.stats.radius : 3;
  const plateRadius = Math.max(4.4, shipRadius * scale * 1.28);
  const shapeRadius = shape === 'hexagon' ? plateRadius * 1.1 : plateRadius;
  return { shape, shipRadius, shapeRadius };
}

function plateObstacle(fleet, kind, scale, x, y) {
  const { shape, shapeRadius } = shipPlateGeometry(fleet, kind, scale);
  const halfWidth =
    shape === 'hexagon' ? shapeRadius * Math.cos(Math.PI / 6) : shapeRadius;
  return rectFromCenter(x, y, halfWidth * 2, shapeRadius * 2);
}

function flightGlyphLayout(fleet, kind, center, scale) {
  const glyphs = Math.min(Math.max(1, Math.floor(fleet.count)), FLIGHT_GLYPH_CAP);
  const shipRadius =
    kind.stats && Number.isFinite(kind.stats.radius) ? kind.stats.radius : 3;
  const spacing = Math.max(9.4, shipRadius * scale * 2.75);
  const cols = glyphs === 1 ? 1 : 2;
  const rows = Math.ceil(glyphs / cols);
  const halfLength = ((rows - 1) * spacing) / 2;
  const heading = Number.isFinite(fleet.angle) ? fleet.angle : 0;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const positions = [];
  for (let i = 0; i < glyphs; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const localX = halfLength - row * spacing;
    const localY = (col - (cols - 1) / 2) * spacing;
    positions.push({
      x: center.x + localX * cos - localY * sin,
      y: center.y + localX * sin + localY * cos,
    });
  }
  return {
    heading,
    positions,
    plateOuter: shipPlateGeometry(fleet, kind, scale).shapeRadius,
    glyphSpread: Math.hypot(halfLength, ((cols - 1) / 2) * spacing),
  };
}

function orbitGlyphPosition(planetId, lane, laneIndex, slot, center) {
  const startAngle = -Math.PI / 2 + planetId * 0.73 + laneIndex * 0.47;
  const angle = startAngle + (slot / lane.totalGlyphs) * TAU;
  return {
    x: center.x + Math.cos(angle) * lane.radius,
    y: center.y + Math.sin(angle) * lane.radius,
    rotation: angle + Math.PI / 2,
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

function labelFallbackScore(rect, obstacles) {
  let score = canvasRectFits(rect) ? 0 : 1e9 + outsideCanvasArea(rect) * 1e6;
  for (const obstacle of obstacles) {
    score += rectOverlapArea(rect, obstacle);
  }
  return score;
}

function placeCountLabels(
  ctx,
  state,
  transform,
  orbitLayout,
  labelScale,
  extraObstacles = [],
) {
  const obstacles = [];
  const labels = [];
  for (const obstacle of extraObstacles) obstacles.push(obstacle);

  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const half = planet.radius * transform.scale + PLANET_RING_PAD;
    obstacles.push(rectFromCenter(center.x, center.y, half * 2, half * 2));
  }

  for (const planet of state.planets) {
    const layout = orbitLayout.get(planet.id);
    if (!layout) continue;
    const center = worldToCanvas(state, planet.x, planet.y);
    let badgeSlot = 0;

    for (let laneIndex = 0; laneIndex < layout.lanes.length; laneIndex += 1) {
      const lane = layout.lanes[laneIndex];
      let slot = 0;
      for (let fleetIndex = 0; fleetIndex < lane.fleets.length; fleetIndex += 1) {
        const fleet = lane.fleets[fleetIndex];
        const kind = getShipKind(fleet.kind);
        const glyphs = lane.allocations[fleetIndex];
        for (let glyph = 0; glyph < glyphs; glyph += 1) {
          const point = orbitGlyphPosition(planet.id, lane, laneIndex, slot, center);
          obstacles.push(plateObstacle(fleet, kind, transform.scale, point.x, point.y));
          slot += 1;
        }

        if (fleet.count > glyphs && fleet.owner !== planet.owner) {
          const text = countText(fleet.count);
          const metrics = countLabelMetrics(
            ctx,
            text,
            FONT_BADGE_SMALL,
            17,
            6,
            labelScale,
          );
          const clearRadius = Math.max(layout.extent, lane.radius + lane.plateOuter);
          const baseAngle = ORBIT_BADGE_ANGLES[badgeSlot % ORBIT_BADGE_ANGLES.length];
          const baseDistance =
            clearRadius + Math.hypot(metrics.width / 2, metrics.height / 2) + 6;
          labels.push({
            target: 'fleet',
            fleetId: fleet.id,
            sequence: labels.length,
            text,
            width: metrics.width,
            height: metrics.height,
            paddingX: metrics.paddingX,
            font: metrics.font,
            accent: ownerColor(fleet.owner),
            anchor: center,
            preferred: {
              x: center.x + Math.cos(baseAngle) * baseDistance,
              y: center.y + Math.sin(baseAngle) * baseDistance,
            },
            baseAngle,
            baseDistance,
            clearRadius,
          });
          badgeSlot += 1;
        }
      }
    }
  }

  for (const fleet of state.fleets || []) {
    if (!fleet || !(fleet.count > 0) || fleet.planet !== null || fleet.target === null) {
      continue;
    }
    const kind = getShipKind(fleet.kind);
    const center = worldToCanvas(state, fleet.x, fleet.y);
    const glyphLayout = flightGlyphLayout(fleet, kind, center, transform.scale);
    for (const point of glyphLayout.positions) {
      obstacles.push(plateObstacle(fleet, kind, transform.scale, point.x, point.y));
    }

    const text = countText(fleet.count);
    const metrics = countLabelMetrics(ctx, text, FONT_BADGE_SMALL, 17, 6, labelScale);
    const clearRadius = glyphLayout.glyphSpread + glyphLayout.plateOuter;
    const baseAngle = glyphLayout.heading + Math.PI;
    const baseDistance =
      clearRadius + Math.hypot(metrics.width / 2, metrics.height / 2) + 6;
    labels.push({
      target: 'fleet',
      fleetId: fleet.id,
      sequence: labels.length,
      text,
      width: metrics.width,
      height: metrics.height,
      paddingX: metrics.paddingX,
      font: metrics.font,
      accent: ownerColor(fleet.owner),
      anchor: center,
      preferred: {
        x: center.x + Math.cos(baseAngle) * baseDistance,
        y: center.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      clearRadius,
    });
  }

  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;
    const layout = orbitLayout.get(planet.id);
    const hasOrbit = layout && layout.extent > 0;
    const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
    const text = countText(planet.ships);
    const metrics = countLabelMetrics(ctx, text, FONT_BADGE, 20, 8, labelScale);
    const baseDistance = hasOrbit ? layout.extent + 14 : radius + 25;
    const baseAngle = Math.PI / 2;
    labels.push({
      target: 'planet',
      planetId: planet.id,
      sequence: labels.length,
      text,
      width: metrics.width,
      height: metrics.height,
      paddingX: metrics.paddingX,
      font: metrics.font,
      accent: owner === null ? NEUTRAL : SIDE_COLORS[owner],
      anchor: center,
      preferred: {
        x: center.x + Math.cos(baseAngle) * baseDistance,
        y: center.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      clearRadius: hasOrbit
        ? Math.max(layout.extent, radius + PLANET_RING_PAD)
        : radius + PLANET_RING_PAD,
    });
  }

  labels.sort((a, b) => {
    if (a.target !== b.target) return a.target === 'planet' ? -1 : 1;
    if (a.target === 'planet') return a.planetId - b.planetId;
    return a.fleetId - b.fleetId || a.sequence - b.sequence;
  });

  const placements = { planets: new Map(), fleets: new Map() };
  for (const label of labels) {
    const candidates = labelCandidatePositions(label, labelScale);
    let chosen = candidates[0];
    let bestScore = Infinity;
    for (const candidate of candidates) {
      const rect = rectFromCenter(candidate.x, candidate.y, label.width, label.height);
      let fits = canvasRectFits(rect);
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
        break;
      }
      const score = labelFallbackScore(rect, obstacles);
      if (score < bestScore) {
        bestScore = score;
        chosen = candidate;
      }
    }

    const halfWidth = label.width / 2;
    const halfHeight = label.height / 2;
    const minX = LABEL_EDGE_MARGIN + halfWidth;
    const maxX = VIEW_WIDTH - LABEL_EDGE_MARGIN - halfWidth;
    const minY = LABEL_EDGE_MARGIN + halfHeight;
    const maxY = VIEW_HEIGHT - LABEL_EDGE_MARGIN - halfHeight;
    const x = maxX >= minX ? clamp(chosen.x, minX, maxX) : VIEW_WIDTH / 2;
    const y = maxY >= minY ? clamp(chosen.y, minY, maxY) : VIEW_HEIGHT / 2;

    const placed = { ...label, x, y };
    obstacles.push(rectFromCenter(x, y, label.width, label.height));
    if (label.target === 'planet') placements.planets.set(label.planetId, placed);
    else placements.fleets.set(label.fleetId, placed);
  }

  return placements;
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

function drawOrbitFleets(ctx, state, planetsById, orbitLayout, transform, labelLayout) {
  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const layout = orbitLayout.get(planet.id);
    if (!layout) continue;

    for (let laneIndex = 0; laneIndex < layout.lanes.length; laneIndex += 1) {
      const lane = layout.lanes[laneIndex];
      let slot = 0;

      for (let fleetIndex = 0; fleetIndex < lane.fleets.length; fleetIndex += 1) {
        const fleet = lane.fleets[fleetIndex];
        const glyphs = lane.allocations[fleetIndex];
        const kind = getShipKind(fleet.kind);

        for (let glyph = 0; glyph < glyphs; glyph += 1) {
          const point = orbitGlyphPosition(planet.id, lane, laneIndex, slot, center);
          drawShipGlyph(
            ctx,
            fleet,
            kind,
            state,
            point.x,
            point.y,
            point.rotation,
            transform.scale,
          );
          slot += 1;
        }

        if (fleet.count > glyphs && fleet.owner !== planet.owner) {
          const badge = labelLayout.fleets.get(fleet.id);
          if (badge) {
            drawPill(ctx, badge.text, badge.x, badge.y, {
              font: badge.font,
              height: badge.height,
              paddingX: badge.paddingX,
              width: badge.width,
              accent: badge.accent,
            });
          }
        }
      }
    }
  }
}

function drawFlightFleets(ctx, state, transform, labelLayout) {
  const fleets = Array.isArray(state.fleets) ? state.fleets : [];
  for (const fleet of fleets) {
    if (!fleet || !(fleet.count > 0) || fleet.planet !== null || fleet.target === null) {
      continue;
    }
    const kind = getShipKind(fleet.kind);
    const center = worldToCanvas(state, fleet.x, fleet.y);
    const layout = flightGlyphLayout(fleet, kind, center, transform.scale);
    for (const point of layout.positions) {
      drawShipGlyph(
        ctx,
        fleet,
        kind,
        state,
        point.x,
        point.y,
        layout.heading,
        transform.scale,
      );
    }

    const badge = labelLayout.fleets.get(fleet.id);
    if (badge) {
      drawPill(ctx, badge.text, badge.x, badge.y, {
        font: badge.font,
        height: badge.height,
        paddingX: badge.paddingX,
        width: badge.width,
        accent: badge.accent,
      });
    }
  }
}

function drawShipGlyph(ctx, fleet, kind, state, x, y, rotation, scale) {
  const owner = fleet.owner === 0 || fleet.owner === 1 ? fleet.owner : null;
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  const { shape, shipRadius, shapeRadius } = shipPlateGeometry(fleet, kind, scale);

  ctx.save();
  ctx.translate(x, y);
  traceOwnerShape(ctx, shape, shapeRadius);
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

function drawDragLines(
  ctx,
  state,
  view,
  planetsById,
  orbitLayout,
  transform,
  touch,
  labelScale,
) {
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
      if (touch) {
        const outerRing = targetPlanet.radius * transform.scale + 18 + 20 * labelScale;
        endPad = Math.max(
          outerRing + 8,
          targetLayout ? targetLayout.extent + 20 : 0,
        );
      } else {
        endPad = Math.max(
          targetPlanet.radius * transform.scale + 17,
          targetLayout ? targetLayout.extent + 10 : 0,
        );
      }
    }

    const dx = endX - sourceCenter.x;
    const dy = endY - sourceCenter.y;
    const distance = Math.hypot(dx, dy);
    const sourceLayout = orbitLayout.get(source.id);
    const startPad = touch
      ? Math.max(sourceRadius + 24, sourceLayout ? sourceLayout.extent + 20 : 0)
      : Math.max(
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

    if (touch) {
      const haloWidth = 12 + 2 * labelScale;
      const outlineWidth = 8 + 2 * labelScale;
      const coreWidth = 4 + 1.2 * labelScale;
      const arrowSize = 14 + 3 * labelScale;
      const arrowOutline = 2.5 + 0.8 * labelScale;
      const startDot = 5.5 + 1.5 * labelScale;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(tipX, tipY);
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
      ctx.restore();
      continue;
    }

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

function drawSelectionHighlights(
  ctx,
  state,
  view,
  planetsById,
  transform,
  touch,
  labelScale,
) {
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
    if (touch) {
      const outerRadius = radius + 18 + 20 * labelScale;
      const innerRadius = radius + 12 + 14 * labelScale;
      const outerWidth = 4 + 1.5 * labelScale;
      const innerWidth = 3 + 1.2 * labelScale;

      ctx.strokeStyle = OUTLINE;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(center.x, center.y, outerRadius, 0, TAU);
      ctx.lineWidth = outerWidth + 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(center.x, center.y, innerRadius, 0, TAU);
      ctx.lineWidth = innerWidth + 4;
      ctx.stroke();

      ctx.strokeStyle = TARGET_HIGHLIGHT;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(center.x, center.y, outerRadius, 0, TAU);
      ctx.lineWidth = outerWidth;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(center.x, center.y, innerRadius, 0, TAU);
      ctx.lineWidth = innerWidth;
      ctx.stroke();
    } else {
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
    }
    ctx.restore();
  }

  for (const planetId of sourceIds) {
    const planet = planetsById.get(planetId);
    if (!planet) continue;
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * transform.scale;
    const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;

    if (touch) {
      const ringRadius = radius + 16 + 12 * labelScale;
      const haloWidth = 10 + 4 * labelScale;
      const ringWidth = 4 + 1.5 * labelScale;
      const dotRadius = 4 + 1.5 * labelScale;
      const dotOutline = 2 + 0.6 * labelScale;

      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, ringRadius, 0, TAU);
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
        const x = center.x + Math.cos(angle) * ringRadius;
        const y = center.y + Math.sin(angle) * ringRadius;
        ctx.beginPath();
        ctx.arc(x, y, dotRadius, 0, TAU);
        ctx.fillStyle = SOURCE_HIGHLIGHT;
        ctx.fill();
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = dotOutline;
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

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

function isOrbitingBody(body) {
  const state = body.state === 'fighting' ? body.baseState : body.state;
  return (
    body.orbitPlanet !== null &&
    (state === 'orbit' ||
      state === 'build' ||
      state === 'arriving' ||
      (state === 'leaving' && body.delay > 0))
  );
}

function drawBodies(ctx, state, view, touch, labelScale, transform) {
  const visualPlanets = new Map();
  const planetsInfo = new Map();
  const bodyOrbitLayout = new Map();
  for (const planet of state.planets) {
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * PLANET_DRAW_SCALE * transform.scale;
    let extent = radius;
    for (let i = 0; i < ORBIT_RINGS.length; i += 1) {
      extent = Math.max(extent, ringRadius(planet, i) * transform.scale + 6);
    }
    planetsInfo.set(planet.id, { planet, center, radius, extent });
    visualPlanets.set(planet.id, {
      ...planet,
      radius: planet.radius * PLANET_DRAW_SCALE,
    });
    bodyOrbitLayout.set(planet.id, { lanes: [], extent });
  }
  const visualTick = Number.isFinite(Number(view.visualTick))
    ? Number(view.visualTick)
    : state.tick;
  const living = [];
  const wrecks = [];
  const byId = new Map();
  const orbitPlanets = new Set();
  const fleetClusters = new Map();
  for (const body of view.bodies) {
    if (!body) continue;
    if (body.state === 'wreck') {
      wrecks.push(body);
      continue;
    }
    if (!(body.weight > 0)) continue;
    living.push(body);
    byId.set(body.id, body);
    if (isOrbitingBody(body) && planetsInfo.has(body.orbitPlanet)) {
      orbitPlanets.add(body.orbitPlanet);
    }
    if (body.planet === null && body.target !== null) {
      if (!fleetClusters.has(body.fleetId)) {
        fleetClusters.set(body.fleetId, { x: 0, y: 0, count: 0, bodies: [] });
      }
      const cluster = fleetClusters.get(body.fleetId);
      cluster.x += body.x;
      cluster.y += body.y;
      cluster.count += 1;
      cluster.bodies.push(body);
    }
  }
  for (const [fleetId, cluster] of Array.from(fleetClusters.entries())) {
    const cx = cluster.x / Math.max(1, cluster.count);
    const cy = cluster.y / Math.max(1, cluster.count);
    let radius = 0;
    for (const body of cluster.bodies) {
      radius = Math.max(radius, Math.hypot(body.x - cx, body.y - cy));
    }
    fleetClusters.set(fleetId, { x: cx, y: cy, radius, count: cluster.count });
  }

  const shieldUi = hasShieldUi(state, view);
  const hold = shieldUi ? readHold(view, state) : null;
  const hideBank = Boolean(sanitizeLook(view && view.look));
  const reducedMotion = view.reducedMotion === true;
  const shieldRings = [];
  const shieldBank = shieldUi && !hideBank
    ? shieldBankMetrics(ctx, state, labelScale)
    : null;
  const extraObstacles = [];
  if (shieldUi) {
    if (shieldBank) extraObstacles.push(shieldBank.rect);
    for (const planet of state.planets) {
      if (shieldTicksOf(planet) <= 0) continue;
      const info = planetsInfo.get(planet.id);
      const shieldRadius = info.extent + 5 * shieldRingScaleFor(labelScale);
      const clock = shieldClockMetrics(
        ctx,
        planet,
        info.center,
        shieldRadius,
        labelScale,
      );
      extraObstacles.push(clock.rect);
      shieldRings.push({ planet, center: info.center, radius: shieldRadius, clock });
    }
  }

  const labelLayout = placeBodyCountLabels(
    ctx,
    state,
    planetsInfo,
    fleetClusters,
    transform,
    labelScale,
    extraObstacles,
  );

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawBackground(ctx, state);

  const behind = living
    .filter(
      (body) =>
        isOrbitingBody(body) &&
        planetsInfo.has(body.orbitPlanet) &&
        body.z < 0,
    )
    .sort((a, b) => a.z - b.z || a.id - b.id);
  for (const body of behind) {
    drawBodyGlyph(ctx, body, state, transform, visualTick);
  }

  for (const planet of state.planets) {
    const info = planetsInfo.get(planet.id);
    if (orbitPlanets.has(planet.id)) {
      drawFlightOrbitTracks(ctx, planet, info);
    }
    drawPlanetBody(ctx, planet, info.center.x, info.center.y, info.radius);
    drawPlanetDefense(ctx, planet, info.center.x, info.center.y, info.radius);
  }

  for (const body of wrecks) {
    drawWreck(ctx, body, state, transform);
  }

  const front = living
    .filter(
      (body) =>
        !(
          isOrbitingBody(body) &&
          planetsInfo.has(body.orbitPlanet) &&
          body.z < 0
        ),
    )
    .sort((a, b) => {
      const za = isOrbitingBody(a) ? a.z : 0;
      const zb = isOrbitingBody(b) ? b.z : 0;
      return za - zb || a.id - b.id;
    });
  for (const body of front) {
    drawBodyGlyph(ctx, body, state, transform, visualTick);
  }

  if (view.reducedMotion !== true) {
    drawFlightEffects(ctx, state, view, planetsInfo, transform, visualTick);
  }
  drawFlightShots(ctx, state, view, byId, transform, visualTick);

  if (shieldUi) {
    const blockers = fallbackHitBlockers(labelLayout, shieldRings);
    const hitReach = shieldRingScaleFor(labelScale);
    for (const ring of shieldRings) {
      const hitBearing = fallbackHitBearing(
        blockers,
        ring.center.x,
        ring.center.y,
        ring.radius,
        ring.planet.id,
        visualTick,
        reducedMotion,
        hitReach,
      );
      drawFallbackRaisedShield(
        ctx,
        state,
        ring.planet,
        ring.center,
        ring.radius,
        labelScale,
        visualTick,
        reducedMotion,
        hitBearing,
      );
    }
    for (const ring of shieldRings) drawFallbackShieldTime(ctx, ring.clock);
    if (hold) {
      const info = planetsInfo.get(hold.planetId);
      if (info) {
        drawFallbackShieldHold(
          ctx,
          info.center.x,
          info.center.y,
          info.extent + 5 * shieldRingScaleFor(labelScale),
          hold.progress,
          hold.canRaise,
          touch,
          shieldRingScaleFor(labelScale),
        );
      }
    }
  }

  for (const planet of state.planets) {
    const label = labelLayout.planets.get(planet.id);
    if (!label) continue;
    drawPill(ctx, label.text, label.x, label.y, {
      font: label.font,
      height: label.height,
      paddingX: label.paddingX,
      width: label.width,
      accent: label.accent,
    });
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
    const label = labelLayout.fleets.get(fleet.id);
    if (!label) continue;
    drawPill(ctx, label.text, label.x, label.y, {
      font: label.font,
      height: label.height,
      paddingX: label.paddingX,
      width: label.width,
      accent: label.accent,
    });
  }

  if (shieldBank) drawFallbackShieldBank(ctx, shieldBank);

  drawDragLines(
    ctx,
    state,
    view,
    visualPlanets,
    bodyOrbitLayout,
    transform,
    touch,
    labelScale,
  );
  drawSelectionHighlights(
    ctx,
    state,
    view,
    visualPlanets,
    transform,
    touch,
    labelScale,
  );
  ctx.restore();
}

function drawFlightOrbitTracks(ctx, planet, info) {
  const color = ownerColor(planet.owner);
  const baseRadius = planet.radius * PLANET_DRAW_SCALE;
  const scale = baseRadius > 0 ? info.radius / baseRadius : 1;
  for (let i = 0; i < ORBIT_RINGS.length; i += 1) {
    const ring = ORBIT_RINGS[i];
    const canvasRadius = ringRadius(planet, i) * scale;
    ctx.save();
    ctx.translate(info.center.x, info.center.y);
    ctx.rotate(ring.tilt);
    ctx.scale(1, ring.squash);
    ctx.beginPath();
    ctx.arc(0, 0, canvasRadius, 0, TAU);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.15;
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.restore();
  }
}

function drawBodyGlyph(ctx, body, state, transform, visualTick) {
  const kind = getShipKind(body.kind);
  const owner = body.owner === 0 || body.owner === 1 ? body.owner : null;
  const color = ownerColor(owner);
  const light = ownerLight(owner);
  const shape = owner === null ? 'circle' : SIDE_SHAPES[owner];
  const shipRadius =
    kind.stats && Number.isFinite(kind.stats.radius) ? kind.stats.radius : 3;
  const bodyScale = Number.isFinite(body.scale) ? clamp(body.scale, 0.15, 1) : 1;
  const drawScale = transform.scale * BODY_SHIP_SCALE * bodyScale;
  const plateRadius =
    Math.max(4.4, shipRadius * transform.scale * BODY_SHIP_SCALE * 1.28) *
    bodyScale;
  const shapeRadius = shape === 'hexagon' ? plateRadius * 1.1 : plateRadius;
  const center = worldToCanvas(state, body.x, body.y);
  const shipRecord = {
    id: body.id,
    owner: body.owner,
    kind: body.kind,
    count: body.weight,
    x: body.x,
    y: body.y,
    planet: body.planet,
    target: body.target,
    angle: body.heading,
  };

  ctx.save();
  ctx.translate(center.x, center.y);
  traceOwnerShape(ctx, shape, shapeRadius);
  ctx.fillStyle = SHIP_PLATE_FILL;
  ctx.globalAlpha = clamp(0.3 + 0.7 * bodyScale, 0.3, 1);
  ctx.fill();
  ctx.globalAlpha = 0.86;
  ctx.strokeStyle = light;
  ctx.lineWidth = Math.max(0.9, 1.15 * bodyScale);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.rotate(Number.isFinite(body.heading) ? body.heading : 0);
  ctx.scale(drawScale, drawScale);
  if (Number.isFinite(body.engine) && body.engine > 0.45) {
    ctx.beginPath();
    ctx.arc(-shipRadius * 1.15, 0, shipRadius * 0.42, 0, TAU);
    ctx.fillStyle = light;
    ctx.globalAlpha = (body.engine - 0.45) * 1.3;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const shipView = {
    color,
    light,
    outline: OUTLINE,
    shape,
    shapeMarker: shape,
    radius: shipRadius,
    tick: visualTick,
    scale: drawScale,
  };
  kind.draw(ctx, shipRecord, shipView);
  ctx.restore();
}

function drawWreck(ctx, body, state, transform) {
  const life = Math.max(1, Number(body.wreckLife) || 1);
  const progress = clamp((Number(body.wreckAge) || 0) / life, 0, 1);
  const fade = (1 - progress) * (1 - progress);
  if (fade <= 0.01) return;
  const center = worldToCanvas(state, body.x, body.y);
  const color = ownerColor(body.owner);
  const light = ownerLight(body.owner);
  const size = BODY_SHIP_SCALE * transform.scale;

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate((Number.isFinite(body.heading) ? body.heading : 0) + progress * 1.6);

  ctx.beginPath();
  ctx.arc(0, 0, (4 + progress * 11) * size * 0.7, 0, TAU);
  ctx.fillStyle = color;
  ctx.globalAlpha = fade * 0.16;
  ctx.fill();

  for (let i = 0; i < 3; i += 1) {
    const angle = (i / 3) * TAU + (Number(body.wreckSpin) || 0) * 0.3;
    const near = (3 + progress * 4) * size;
    const far = near + (4 + progress * 7) * size;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * near, Math.sin(angle) * near);
    ctx.lineTo(Math.cos(angle) * far, Math.sin(angle) * far);
    ctx.strokeStyle = i === 0 ? light : color;
    ctx.globalAlpha = fade;
    ctx.lineWidth = Math.max(0.7, (1 - progress) * 2) * size * 0.6;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0.7, (2.8 - progress * 2.2) * size * 0.6), 0, TAU);
  ctx.fillStyle = light;
  ctx.globalAlpha = fade;
  ctx.fill();
  ctx.restore();
}

function drawFlightEffects(ctx, state, view, planetsInfo, transform, visualTick) {
  const events = Array.isArray(view.events) ? view.events : [];
  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue;
    const age = visualTick - event.tick;
    if (!Number.isFinite(age) || age < 0) continue;

    if (event.type === 'capture') {
      if (age > FLIGHT_CAPTURE_TICKS) continue;
      const info = planetsInfo.get(event.planet);
      if (!info) continue;
      const progress = age / FLIGHT_CAPTURE_TICKS;
      const eased = 1 - Math.pow(1 - progress, 3);
      const color = ownerColor(event.newOwner);
      const light = ownerLight(event.newOwner);
      const waveRadius = info.radius + 6 + eased * 44;
      ctx.save();
      ctx.beginPath();
      ctx.arc(info.center.x, info.center.y, info.radius * (0.55 + 0.45 * eased), 0, TAU);
      ctx.fillStyle = light;
      ctx.globalAlpha = (1 - progress) * 0.16;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(info.center.x, info.center.y, waveRadius, 0, TAU);
      ctx.strokeStyle = color;
      ctx.globalAlpha = (1 - progress) * 0.35;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.globalAlpha = 1 - progress;
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(info.center.x, info.center.y, waveRadius - 3, 0, TAU);
      ctx.strokeStyle = light;
      ctx.globalAlpha = (1 - progress) * 0.8;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (event.type === 'launch') {
      if (age > FLIGHT_LAUNCH_TICKS) continue;
      const info = planetsInfo.get(event.planet);
      if (!info) continue;
      const progress = age / FLIGHT_LAUNCH_TICKS;
      const alpha = Math.max(0, 1 - progress);
      const color = ownerColor(event.owner);
      const light = ownerLight(event.owner);
      const outer = info.radius + 7 + progress * 24;
      ctx.save();
      ctx.beginPath();
      ctx.arc(info.center.x, info.center.y, outer, 0, TAU);
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 1.4 + alpha * 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(info.center.x, info.center.y, outer - 4, 0, TAU);
      ctx.strokeStyle = light;
      ctx.globalAlpha = alpha * 0.55;
      ctx.lineWidth = 1 + alpha;
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (event.type === 'build') {
      if (age > FLIGHT_BUILD_TICKS) continue;
      const progress = age / FLIGHT_BUILD_TICKS;
      const center = worldToCanvas(state, event.x, event.y);
      const color = ownerColor(event.owner);
      const light = ownerLight(event.owner);
      const alpha = Math.max(0, 1 - progress);
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, 2 + progress * 10, 0, TAU);
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(center.x, center.y, Math.max(0.8, 2.4 * alpha), 0, TAU);
      ctx.fillStyle = light;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.restore();
      continue;
    }

    if (event.type === 'death') {
      if (age > FLIGHT_DEATH_TICKS) continue;
      const progress = age / FLIGHT_DEATH_TICKS;
      const fade = (1 - progress) * (1 - progress);
      const center = worldToCanvas(state, event.x, event.y);
      const color = ownerColor(event.owner);
      const light = ownerLight(event.owner);
      const seed = Number.isFinite(Number(event.seed))
        ? Number(event.seed)
        : Number(event.bodyId) || 1;
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, 3 + progress * 12, 0, TAU);
      ctx.fillStyle = color;
      ctx.globalAlpha = fade * 0.16;
      ctx.fill();
      for (let i = 0; i < 5; i += 1) {
        const angle = hashUnit(seed, i * 31, 71) * TAU;
        const near = (2 + progress * 4) * 1.2;
        const far = near + (5 + hashUnit(seed, i * 17, 89) * 9) * (0.5 + progress);
        ctx.beginPath();
        ctx.moveTo(center.x + Math.cos(angle) * near, center.y + Math.sin(angle) * near);
        ctx.lineTo(center.x + Math.cos(angle) * far, center.y + Math.sin(angle) * far);
        ctx.strokeStyle = i % 2 === 0 ? light : color;
        ctx.globalAlpha = fade;
        ctx.lineWidth = Math.max(0.8, (1 - progress) * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(center.x, center.y, Math.max(0.8, 3.2 * (1 - progress)), 0, TAU);
      ctx.fillStyle = light;
      ctx.globalAlpha = fade;
      ctx.fill();
      ctx.restore();
    }
  }
}

function drawFlightShots(ctx, state, view, byId, transform, visualTick) {
  const shots = Array.isArray(view.shots) ? view.shots : [];
  for (const shot of shots) {
    if (!shot) continue;
    const age = visualTick - shot.tick;
    if (!Number.isFinite(age) || age < 0 || age > FLIGHT_SHOT_TICKS) continue;
    const shooter = byId.get(shot.shooter);
    const target = byId.get(shot.target);
    if (!shooter || !target) continue;
    const alpha = Math.max(0, 1 - age / FLIGHT_SHOT_TICKS);
    const origin = worldToCanvas(state, shot.x1, shot.y1);
    const hit = worldToCanvas(state, shot.x2, shot.y2);
    const color = ownerColor(shooter.owner);
    const light = ownerLight(shooter.owner);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(hit.x, hit.y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha * 0.38;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.strokeStyle = OUTLINE;
    ctx.globalAlpha = alpha * 0.9;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(hit.x, hit.y, 1.1 + alpha * 1.3, 0, TAU);
    ctx.fillStyle = light;
    ctx.globalAlpha = alpha;
    ctx.fill();
    ctx.restore();
  }
}

function placeBodyCountLabels(
  ctx,
  state,
  planetsInfo,
  fleetClusters,
  transform,
  labelScale,
  extraObstacles = [],
) {
  const obstacles = [];
  const labels = [];
  for (const obstacle of extraObstacles) obstacles.push(obstacle);
  for (const planet of state.planets) {
    const info = planetsInfo.get(planet.id);
    const half = info.extent + 4;
    obstacles.push(
      rectFromCenter(info.center.x, info.center.y, half * 2, half * 2),
    );
  }
  for (const cluster of fleetClusters.values()) {
    const center = worldToCanvas(state, cluster.x, cluster.y);
    const half = cluster.radius * transform.scale + 10;
    obstacles.push(rectFromCenter(center.x, center.y, half * 2, half * 2));
  }

  for (const planet of state.planets) {
    const info = planetsInfo.get(planet.id);
    const text = countText(planet.ships);
    const metrics = countLabelMetrics(ctx, text, FONT_BADGE, 20, 8, labelScale);
    const halfDiagonal = Math.hypot(metrics.width / 2, metrics.height / 2);
    const baseAngle = Math.PI / 2;
    const baseDistance = info.extent + 14 + halfDiagonal;
    const owner = planet.owner === 0 || planet.owner === 1 ? planet.owner : null;
    labels.push({
      target: 'planet',
      planetId: planet.id,
      sequence: labels.length,
      text,
      width: metrics.width,
      height: metrics.height,
      paddingX: metrics.paddingX,
      font: metrics.font,
      accent: owner === null ? NEUTRAL : SIDE_COLORS[owner],
      anchor: info.center,
      preferred: {
        x: info.center.x + Math.cos(baseAngle) * baseDistance,
        y: info.center.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      clearRadius: info.extent,
    });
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
    const cluster = fleetClusters.get(fleet.id);
    const anchor = cluster
      ? worldToCanvas(state, cluster.x, cluster.y)
      : worldToCanvas(state, fleet.x, fleet.y);
    const clusterRadius = cluster ? cluster.radius * transform.scale : 0;
    const text = countText(fleet.count);
    const metrics = countLabelMetrics(
      ctx,
      text,
      FONT_BADGE_SMALL,
      17,
      6,
      labelScale,
    );
    const halfDiagonal = Math.hypot(metrics.width / 2, metrics.height / 2);
    const baseAngle = (Number.isFinite(fleet.angle) ? fleet.angle : 0) + Math.PI;
    const baseDistance = clusterRadius + 18 + halfDiagonal;
    labels.push({
      target: 'fleet',
      fleetId: fleet.id,
      sequence: labels.length,
      text,
      width: metrics.width,
      height: metrics.height,
      paddingX: metrics.paddingX,
      font: metrics.font,
      accent: ownerColor(fleet.owner),
      anchor,
      preferred: {
        x: anchor.x + Math.cos(baseAngle) * baseDistance,
        y: anchor.y + Math.sin(baseAngle) * baseDistance,
      },
      baseAngle,
      baseDistance,
      clearRadius: clusterRadius,
    });
  }

  labels.sort((a, b) => {
    if (a.target !== b.target) return a.target === 'planet' ? -1 : 1;
    if (a.target === 'planet') return a.planetId - b.planetId;
    return a.fleetId - b.fleetId || a.sequence - b.sequence;
  });

  const placements = { planets: new Map(), fleets: new Map() };
  for (const label of labels) {
    const candidates = labelCandidatePositions(label, labelScale);
    let chosen = candidates[0];
    let bestScore = Infinity;
    for (const candidate of candidates) {
      const rect = rectFromCenter(
        candidate.x,
        candidate.y,
        label.width,
        label.height,
      );
      let fits = canvasRectFits(rect);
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
        break;
      }
      const score = labelFallbackScore(rect, obstacles);
      if (score < bestScore) {
        bestScore = score;
        chosen = candidate;
      }
    }

    const halfWidth = label.width / 2;
    const halfHeight = label.height / 2;
    const minX = LABEL_EDGE_MARGIN + halfWidth;
    const maxX = VIEW_WIDTH - LABEL_EDGE_MARGIN - halfWidth;
    const minY = LABEL_EDGE_MARGIN + halfHeight;
    const maxY = VIEW_HEIGHT - LABEL_EDGE_MARGIN - halfHeight;
    const x = maxX >= minX ? clamp(chosen.x, minX, maxX) : VIEW_WIDTH / 2;
    const y = maxY >= minY ? clamp(chosen.y, minY, maxY) : VIEW_HEIGHT / 2;

    const placed = { ...label, x, y };
    obstacles.push(rectFromCenter(x, y, label.width, label.height));
    if (label.target === 'planet') placements.planets.set(label.planetId, placed);
    else placements.fleets.set(label.fleetId, placed);
  }
  return placements;
}
