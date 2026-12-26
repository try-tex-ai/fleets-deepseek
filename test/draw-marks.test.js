import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createMatch,
  step,
  winner,
  raiseShield,
  SHIELD_TICKS,
  SHIELD_RECHARGE_TICKS,
  SHIELD_MAX_CHARGES,
  SHIELD_START_CHARGES,
  TICK_RATE,
} from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import { createFlight } from '../game/draw/flight.js';
import {
  GLYPHS,
  glyphWidth,
  vectorText,
  planetVisuals,
  hudLayout,
  layoutMarks,
  sendCountFor,
  dragPlan,
  createMarks,
} from '../game/draw/marks.js';
import {
  SIDE_NAMES,
  SIDE_COLORS,
  SIDE_SHAPES,
  PLANET_DRAW_SCALE,
  SOURCE_HIGHLIGHT,
  TARGET_HIGHLIGHT,
  BADGE_FILL,
  OUTLINE,
} from '../game/theme.js';
import {
  VIEW_WIDTH,
  VIEW_HEIGHT,
  worldToCanvas,
  canvasToWorld,
} from '../game/render.js';

const SCENES = new Map(
  JSON.parse(readFileSync(new URL('../scenes.json', import.meta.url), 'utf8')).map(
    (scene) => [scene.name, scene],
  ),
);

const STATES = new Map();
const PHONE_CSS_WIDTH = 568;
const PHONE_SCALE = VIEW_WIDTH / PHONE_CSS_WIDTH;
const PHONE_RENDER_SCALE = 1.4;

function sceneState(name) {
  if (STATES.has(name)) return STATES.get(name);
  const scene = SCENES.get(name);
  assert.ok(scene, `missing scene ${name}`);
  const state = createMatch({ seed: scene.seed });
  for (let i = 0; i < scene.ticks; i += 1) {
    step(state, autoOrders(state));
  }
  STATES.set(name, state);
  return state;
}

function rectsOverlap(a, b, gap = 0) {
  return (
    a.minX - gap < b.maxX &&
    a.maxX + gap > b.minX &&
    a.minY - gap < b.maxY &&
    a.maxY + gap > b.minY
  );
}

function circleHitsRect(circle, rect) {
  const nx = Math.max(rect.minX, Math.min(circle.x, rect.maxX));
  const ny = Math.max(rect.minY, Math.min(circle.y, rect.maxY));
  return Math.hypot(nx - circle.x, ny - circle.y) < circle.r;
}

function fakeContext() {
  const calls = [];
  const ctx = {
    calls,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    _dash: [],
  };
  Object.defineProperty(ctx, 'font', {
    get() {
      return '';
    },
    set() {
      throw new Error('marks must not ask for a font');
    },
  });
  ctx.setTransform = (...args) => calls.push({ name: 'setTransform', args });
  ctx.clearRect = (...args) => calls.push({ name: 'clearRect', args });
  ctx.save = () => calls.push({ name: 'save' });
  ctx.restore = () => calls.push({ name: 'restore' });
  ctx.translate = (...args) => calls.push({ name: 'translate', args });
  ctx.scale = (...args) => calls.push({ name: 'scale', args });
  ctx.beginPath = () => calls.push({ name: 'beginPath' });
  ctx.closePath = () => calls.push({ name: 'closePath' });
  ctx.moveTo = (...args) => calls.push({ name: 'moveTo', args });
  ctx.lineTo = (...args) => calls.push({ name: 'lineTo', args });
  ctx.quadraticCurveTo = (...args) => calls.push({ name: 'quadraticCurveTo', args });
  ctx.arc = (...args) => calls.push({ name: 'arc', args });
  ctx.rect = (...args) => calls.push({ name: 'rect', args });
  ctx.clip = () => calls.push({ name: 'clip' });
  ctx.fill = () =>
    calls.push({
      name: 'fill',
      fillStyle: typeof ctx.fillStyle === 'string' ? ctx.fillStyle : 'gradient',
      globalAlpha: ctx.globalAlpha,
    });
  ctx.stroke = () =>
    calls.push({
      name: 'stroke',
      strokeStyle: ctx.strokeStyle,
      lineWidth: ctx.lineWidth,
      globalAlpha: ctx.globalAlpha,
    });
  ctx.fillRect = (...args) =>
    calls.push({
      name: 'fillRect',
      args,
      fillStyle: typeof ctx.fillStyle === 'string' ? ctx.fillStyle : 'gradient',
    });
  ctx.setLineDash = (...args) => {
    ctx._dash = args[0] || [];
    calls.push({ name: 'setLineDash', args });
  };
  ctx.createLinearGradient = (...args) => {
    calls.push({ name: 'createLinearGradient', args });
    return { addColorStop() {} };
  };
  ctx.fillText = () => {
    throw new Error('marks must use stroke glyphs, not fillText');
  };
  ctx.strokeText = () => {
    throw new Error('marks must use stroke glyphs, not strokeText');
  };
  return ctx;
}

function fakeCanvas(width = 844, height = 390) {
  const ctx = fakeContext();
  return { width, height, getContext: () => ctx, ctx };
}

function trackingContext() {
  const calls = [];
  let points = [];
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  let globalAlpha = 1;
  const push = (x, y) => {
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) points.push({ x: nx, y: ny });
  };
  const bounds = () => {
    if (points.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
    return { minX, minY, maxX, maxY };
  };
  const ctx = {
    calls,
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value) {
      fillStyle = value;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(value) {
      strokeStyle = value;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value) {
      lineWidth = value;
    },
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(value) {
      globalAlpha = value;
    },
    lineCap: 'butt',
    lineJoin: 'miter',
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {
      points = [];
    },
    closePath() {},
    moveTo(x, y) {
      push(x, y);
    },
    lineTo(x, y) {
      push(x, y);
    },
    quadraticCurveTo(cx, cy, x, y) {
      push(cx, cy);
      push(x, y);
    },
    arc(x, y, r) {
      push(x - r, y - r);
      push(x + r, y + r);
    },
    rect(x, y, w, h) {
      push(x, y);
      push(x + w, y + h);
    },
    clip() {},
    fill() {
      calls.push({
        name: 'fill',
        fillStyle: typeof fillStyle === 'string' ? fillStyle : 'gradient',
        globalAlpha,
        bounds: bounds(),
      });
    },
    stroke() {
      calls.push({
        name: 'stroke',
        strokeStyle,
        lineWidth,
        globalAlpha,
        bounds: bounds(),
      });
    },
    fillRect() {},
    setLineDash() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillText() {
      throw new Error('marks must use stroke glyphs, not fillText');
    },
    strokeText() {
      throw new Error('marks must use stroke glyphs, not strokeText');
    },
  };
  return ctx;
}

function silentContext() {
  const noop = () => {};
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    setTransform: noop,
    clearRect: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    setLineDash: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
  };
}

function silentCanvas(width = 844, height = 390) {
  const ctx = silentContext();
  return { width, height, getContext: () => ctx, ctx };
}

function syntheticState() {
  return {
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 10, defense: 52, maxDefense: 52, buildProgress: 0.3 },
      { id: 1, x: 895, y: 160, radius: 20, owner: 1, ships: 9, defense: 40, maxDefense: 40, buildProgress: 0.1 },
      { id: 2, x: 265, y: 300, radius: 16, owner: null, ships: 0, defense: 32, maxDefense: 32, buildProgress: 0 },
      { id: 3, x: 500, y: 300, radius: 30, owner: null, ships: 0, defense: 60, maxDefense: 60, buildProgress: 0 },
      { id: 4, x: 735, y: 300, radius: 16, owner: 1, ships: 12, defense: 32, maxDefense: 32, buildProgress: 0.5 },
      { id: 5, x: 860, y: 440, radius: 26, owner: 0, ships: 300, defense: 52, maxDefense: 52, buildProgress: 0.9 },
      { id: 6, x: 500, y: 480, radius: 22, owner: 1, ships: 1234, defense: 44, maxDefense: 44, buildProgress: 0.2 },
    ],
    fleets: [
      // Hostile at planet 0 (landed 5) and hostile in flight to planet 0 (7).
      { id: 100, owner: 1, count: 5, planet: 0, target: null, x: 140, y: 160, angle: 0 },
      { id: 101, owner: 1, count: 7, planet: null, target: 0, x: 360, y: 230, angle: 2.6 },
      // Friendly in flight to its own planet 1.
      { id: 102, owner: 1, count: 9, planet: null, target: 1, x: 760, y: 180, angle: -0.25 },
      // Attack on a neutral planet.
      { id: 103, owner: 0, count: 4, planet: null, target: 2, x: 300, y: 330, angle: 0.5 },
      // Another large fleet in flight.
      { id: 104, owner: 0, count: 250, planet: null, target: 4, x: 640, y: 320, angle: 0.2 },
      // Orbiting fleets are not flying badges.
      { id: 105, owner: 0, count: 10, planet: 0, target: null, x: 140, y: 160, angle: 0 },
    ],
  };
}

test('the stroke alphabet covers every word the marks draw', () => {
  const words = [
    'YOU',
    'RIVAL',
    'PLANETS',
    'SHIPS',
    'LEAD',
    'LEADS',
    'EVEN',
    'SHIELD',
    '13S',
    '0 1 2 3 4 5 6 7 8 9 ·',
  ];
  for (const word of words) {
    for (const ch of word) {
      assert.ok(GLYPHS[ch], `missing glyph for ${JSON.stringify(ch)} in ${word}`);
    }
    assert.ok(glyphWidth(word, 20) > 0);
    const ctx = fakeContext();
    const width = vectorText(ctx, word, 10, 20, 20, {
      color: SIDE_COLORS[0],
      outline: 2,
      under: 1,
      underColor: SIDE_COLORS[0],
    });
    assert.ok(Number.isFinite(width) && width > 0);
    assert.ok(ctx.calls.filter((call) => call.name === 'stroke').length > 0);
  }
  assert.equal(glyphWidth('', 20), 0);
});

test('the score strip names You and Rival, totals both sides, and shows who leads', () => {
  const state = sceneState('battle');
  const owned = [0, 0];
  for (const planet of state.planets) {
    if (planet.owner === 0 || planet.owner === 1) owned[planet.owner] += 1;
  }
  const ships = [0, 0];
  for (const fleet of state.fleets) {
    if (fleet.count > 0 && (fleet.owner === 0 || fleet.owner === 1)) {
      ships[fleet.owner] += fleet.count;
    }
  }

  for (const scale of [1, 1.5, 2, 2.5]) {
    const hud = hudLayout(state, scale);
    assert.equal(hud.leftName, SIDE_NAMES[0].toUpperCase());
    assert.equal(hud.rightName, SIDE_NAMES[1].toUpperCase());
    assert.equal(hud.leftName, 'YOU');
    assert.equal(hud.rightName, 'RIVAL');
    assert.ok(!/BLUE|RED/.test(`${hud.leftName} ${hud.rightName}`));
    assert.ok(hud.leftCount.includes(`${owned[0]} PLANETS`));
    assert.ok(hud.leftCount.includes(`${ships[0]} SHIPS`));
    assert.ok(hud.rightCount.includes(`${owned[1]} PLANETS`));
    assert.ok(hud.rightCount.includes(`${ships[1]} SHIPS`));
    assert.equal(hud.leader, 0);
    assert.equal(hud.leadText, 'YOU LEAD');
    assert.ok(hud.iconSize > 0);
    assert.ok(hud.barW > 0);
    assert.ok(hud.height > 0 && hud.height <= 140 * scale);
    for (const rect of hud.rects) {
      assert.ok(rect.minX >= 0 && rect.maxX <= VIEW_WIDTH);
      assert.ok(rect.minY >= 0 && rect.maxY <= VIEW_HEIGHT);
    }
    assert.ok(!rectsOverlap(hud.rects[0], hud.rects[2]));
    assert.ok(!rectsOverlap(hud.rects[1], hud.rects[2]));
    assert.ok(!rectsOverlap(hud.rects[0], hud.rects[1]));
  }

  const tie = {
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 100, y: 100, radius: 20, owner: 0, ships: 0 },
      { id: 1, x: 900, y: 100, radius: 20, owner: 1, ships: 0 },
    ],
    fleets: [
      { owner: 0, count: 6, planet: 0, target: null },
      { owner: 1, count: 6, planet: 1, target: null },
    ],
  };
  const hud = hudLayout(tie, 1);
  assert.equal(hud.leader, null);
  assert.equal(hud.leadText, 'EVEN');

  const rivalAhead = {
    board: { width: 1000, height: 600 },
    planets: [{ id: 0, x: 100, y: 100, radius: 20, owner: 1, ships: 0 }],
    fleets: [{ owner: 1, count: 5, planet: 0, target: null }],
  };
  const rivalHud = hudLayout(rivalAhead, 1);
  assert.equal(rivalHud.leader, 1);
  assert.equal(rivalHud.leadText, 'RIVAL LEADS');
});

test('planetVisuals reports ownership and draw footprint', () => {
  const state = sceneState('battle');
  const visuals = planetVisuals(state);
  assert.equal(visuals.list.length, state.planets.length);
  for (const planet of state.planets) {
    const info = visuals.byId.get(planet.id);
    assert.ok(info);
    const center = worldToCanvas(state, planet.x, planet.y);
    assert.ok(Math.abs(info.center.x - center.x) < 1e-9);
    assert.ok(Math.abs(info.center.y - center.y) < 1e-9);
    assert.ok(
      Math.abs(info.radius - planet.radius * visuals.scale * PLANET_DRAW_SCALE) < 1e-9,
    );
    assert.ok(info.extent >= info.radius);
    assert.ok(info.clearRadius >= info.radius + 20);
    assert.equal(info.owner, planet.owner === 0 || planet.owner === 1 ? planet.owner : null);
  }
});

test('layoutMarks keeps every planet and attack badge on canvas, apart from each other, the HUD and other worlds', () => {
  const states = [
    sceneState('opening'),
    sceneState('battle'),
    sceneState('capture'),
    sceneState('crowd'),
    syntheticState(),
  ];
  for (const scale of [1, 1.5, PHONE_SCALE, 2, 2.5]) {
    for (const state of states) {
      const layout = layoutMarks({ state, labelScale: scale });
      const placements = layout.placements;
      assert.ok(Array.isArray(layout.fleetPlacements));
      assert.ok(placements.length >= state.planets.length);
      assert.equal(layout.planetsById.size, state.planets.length);
      for (const placement of placements) {
        assert.notEqual(
          placement.target,
          'fleet',
          'flying fleet numbers are pass-through and stay out of the static placement pass',
        );
      }
      const hud = hudLayout(state, scale);

      for (let i = 0; i < placements.length; i += 1) {
        const a = placements[i];
        assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
        assert.equal(typeof a.displaced, 'boolean');
        assert.ok(a.rect.minX >= 0 && a.rect.minY >= 0);
        assert.ok(a.rect.maxX <= VIEW_WIDTH && a.rect.maxY <= VIEW_HEIGHT);
        assert.ok(a.width > 0 && a.height > 0);
        for (const rect of hud.rects) {
          assert.ok(
            !rectsOverlap(a.rect, rect),
            `${a.target} ${a.planetId ?? a.fleetId} overlaps the HUD at scale ${scale}`,
          );
        }
        for (const info of layout.viewPlanets.list) {
          const radius = info.radius;
          const world = {
            minX: info.center.x - radius,
            minY: info.center.y - radius,
            maxX: info.center.x + radius,
            maxY: info.center.y + radius,
          };
          assert.ok(
            !rectsOverlap(a.rect, world),
            `${a.target} ${a.planetId ?? a.fleetId} sits on world ${info.id} at scale ${scale}`,
          );
          if (scale <= 2 && a.ownPlanetId !== info.id) {
            assert.ok(
              !circleHitsRect(
                { x: info.center.x, y: info.center.y, r: info.orbitClear },
                a.rect,
              ),
              `${a.target} ${a.planetId ?? a.fleetId} overlaps planet ${info.id}'s ships at scale ${scale}`,
            );
          }
        }
        assert.ok(
          !circleHitsRect(
            { x: a.anchor.x, y: a.anchor.y, r: a.clearRadius },
            a.rect,
          ),
          'a badge clears its own world or fleet',
        );
        for (let j = i + 1; j < placements.length; j += 1) {
          assert.ok(
            !rectsOverlap(a.rect, placements[j].rect),
            `${a.target} ${a.planetId ?? a.fleetId} overlaps ${placements[j].target} ${placements[j].planetId ?? placements[j].fleetId} at scale ${scale}`,
          );
        }
      }

      for (const planet of state.planets) {
        const badge = layout.planetsById.get(planet.id);
        assert.ok(badge, `planet ${planet.id} has a count badge`);
        assert.equal(badge.target, 'planet');
        assert.equal(badge.owner, planet.owner === 0 || planet.owner === 1 ? planet.owner : null);
        if (badge.owner === null) {
          assert.equal(badge.shape, 'dashed');
          assert.equal(badge.kind, 'planet');
        } else {
          assert.equal(badge.shape, SIDE_SHAPES[badge.owner]);
          assert.equal(badge.accent, SIDE_COLORS[badge.owner]);
        }
        if (scale === 1) assert.ok(badge.height >= 26, 'badge is at least 26px tall');
        if (scale >= PHONE_SCALE - 0.01) {
          assert.ok(
            badge.height * (PHONE_CSS_WIDTH / VIEW_WIDTH) >= 26,
            'badge stays at least 26 CSS pixels tall on a 568px phone',
          );
        }
        assert.ok(badge.height >= 26 * Math.min(scale, 2) - 1e-9);
      }
    }
  }
});

test('layoutMarks is deterministic and clamps the label scale', () => {
  const state = sceneState('crowd');
  const first = layoutMarks({ state, labelScale: 1.5 });
  const second = layoutMarks({ state, labelScale: 1.5 });
  assert.deepEqual(
    second.placements.map((p) => [p.target, p.planetId, p.fleetId, p.x, p.y, p.text]),
    first.placements.map((p) => [p.target, p.planetId, p.fleetId, p.x, p.y, p.text]),
  );
  assert.deepEqual(
    [...second.fleetsById].map(([id, badge]) => [id, badge.x, badge.y, badge.text]),
    [...first.fleetsById].map(([id, badge]) => [id, badge.x, badge.y, badge.text]),
  );
  assert.equal(layoutMarks({ state, labelScale: 0.2 }).scale, 1);
  assert.equal(layoutMarks({ state, labelScale: 9 }).scale, 2.5);
  const atCap = layoutMarks({ state, labelScale: 2.5 });
  const atTwo = layoutMarks({ state, labelScale: 2 });
  assert.ok(atCap.placements[0].height > atTwo.placements[0].height);
  const atPhone = layoutMarks({ state, labelScale: PHONE_SCALE });
  for (const item of atPhone.placements) {
    assert.ok(item.height * (PHONE_CSS_WIDTH / VIEW_WIDTH) >= 26);
  }
  for (const item of atCap.placements) {
    assert.ok(item.height * (PHONE_CSS_WIDTH / VIEW_WIDTH) >= 26);
  }
});

test('sendCountFor matches half of each orbiting fleet', () => {
  const state = sceneState('opening');
  const expected = state.fleets
    .filter((fleet) => fleet.planet === 0 && fleet.owner === 0 && fleet.count > 0)
    .reduce((sum, fleet) => sum + Math.max(1, Math.floor(fleet.count * 0.5)), 0);
  assert.ok(expected > 0);
  assert.equal(sendCountFor(state, 0), expected);
  assert.equal(sendCountFor(state, 3), 0, 'neutral worlds send nothing');
});

test('touch drag is a bold outlined white-gold beam with big arrows, start nodes and a target reticle', () => {
  const state = sceneState('battle');
  const view = {
    sources: [0, 2],
    pointer: { x: 900, y: 360 },
    target: 6,
  };
  const touch = dragPlan({ state, view, touch: true, labelScale: 1.4 });
  const mouse = dragPlan({ state, view, touch: false, labelScale: 1 });
  assert.ok(touch && mouse);
  assert.equal(touch.lines.length, 2);

  const tm = touch.metrics;
  assert.ok(tm.lineHalo > tm.lineGlow && tm.lineGlow > tm.lineOutline, 'soft halo surrounds the outline');
  assert.ok(tm.lineOutline > tm.lineCore && tm.lineCore > tm.lineSpark, 'thick dark outline around a white-gold core');
  assert.ok(tm.lineOutline >= 15, `touch outline is thick (${tm.lineOutline})`);
  assert.ok(tm.lineCore >= 8, `touch core is bright and thick (${tm.lineCore})`);
  assert.ok(tm.arrowSize >= 35, `touch arrowhead is large (${tm.arrowSize})`);
  assert.ok(tm.lineOutline > mouse.metrics.lineOutline, 'touch beam is thicker than mouse');
  assert.ok(tm.lineCore > mouse.metrics.lineCore, 'touch core is thicker than mouse');
  assert.ok(tm.arrowSize > mouse.metrics.arrowSize, 'touch arrow is larger than mouse');
  assert.ok(tm.sourceRingPad > mouse.metrics.sourceRingPad);
  assert.ok(tm.targetOuterPad > mouse.metrics.targetOuterPad);
  assert.ok(mouse.metrics.lineOutline > 6.5, 'mouse outline beats the old 6.5 px outline');
  assert.ok(mouse.metrics.lineCore > 3, 'mouse core beats the old 3 px core');
  assert.ok(mouse.metrics.arrowSize > 11, 'mouse arrow beats the old 11 px arrow');

  const ring = touch.targetRing;
  assert.ok(ring, 'target reticle exists');
  assert.ok(ring.outerRadius > ring.radius + 30, 'outer reticle ring sits well outside the world');
  assert.ok(ring.innerRadius > ring.radius + 20, 'inner reticle ring sits outside the world');
  assert.ok(ring.innerRadius < ring.outerRadius);
  assert.equal(ring.ticks.length, 4, 'four crosshair ticks');
  assert.equal(ring.pips.length, 4, 'four diagonal pips');
  for (const tick of ring.ticks) {
    const r0 = Math.hypot(tick.x0, tick.y0);
    const r1 = Math.hypot(tick.x1, tick.y1);
    assert.ok(r0 > ring.outerRadius, 'crosshair tick starts outside the ring');
    assert.ok(r1 > r0 + 10, 'crosshair tick reaches outward');
  }
  for (const pip of ring.pips) {
    assert.ok(Math.hypot(pip.x, pip.y) > ring.outerRadius, 'diagonal pip sits outside the ring');
  }
  for (const source of touch.sources) {
    assert.ok(source.ringRadius > source.radius + 24, `source ${source.id} has a clear selection ring`);
  }
  for (const line of touch.lines) {
    const endDistance = Math.hypot(line.tip.x - line.end.x, line.tip.y - line.end.y);
    assert.ok(
      Math.abs(endDistance - (ring.outerRadius + tm.targetGap)) < 1e-6,
      'arrow tip stops beyond the target ring',
    );
    assert.ok(endDistance > ring.outerRadius + 10);
    assert.equal(line.arrow.length, 4);
    assert.ok(Math.abs(line.arrow[0].x - line.tip.x) < 1e-6);
    assert.ok(Math.abs(line.arrow[0].y - line.tip.y) < 1e-6);
    const tipDistance = Math.hypot(
      line.arrow[0].x - line.end.x,
      line.arrow[0].y - line.end.y,
    );
    const notchDistance = Math.hypot(
      line.arrow[2].x - line.end.x,
      line.arrow[2].y - line.end.y,
    );
    assert.ok(notchDistance > tipDistance, 'notched arrowhead points at the target');
    const xs = line.arrow.map((point) => point.x);
    const ys = line.arrow.map((point) => point.y);
    const span = Math.max(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
    assert.ok(span >= line.arrowSize * 1.2, `arrowhead is broad (${span.toFixed(1)})`);
    assert.ok(line.midArrow, 'long beam keeps a mid-line direction arrow');
    const midTip = Math.hypot(
      line.midArrow[0].x - line.end.x,
      line.midArrow[0].y - line.end.y,
    );
    const midBack = Math.hypot(
      line.midArrow[2].x - line.end.x,
      line.midArrow[2].y - line.end.y,
    );
    assert.ok(midBack > midTip, 'mid-line arrow also points at the target');
    assert.ok(line.startDot.core >= 7, 'start node is clearly visible');
    assert.ok(line.startDot.glow > line.startDot.core * 2, 'start node glows');
    const source = touch.sources.find((entry) => entry.id === line.sourceId);
    const startDistance = Math.hypot(
      line.start.x - source.center.x,
      line.start.y - source.center.y,
    );
    assert.ok(
      Math.abs(startDistance - (source.ringRadius + tm.startGap)) < 1e-6,
      'beam begins just beyond the source ring',
    );
    assert.ok(startDistance > source.ringRadius + 10);
  }
});

test('multi-source drag marks every sender, keeps every send count and converges on one clear target', () => {
  const state = sceneState('battle');
  const view = {
    sources: [0, 2, 5],
    pointer: { x: 900, y: 360 },
    target: 6,
  };
  const plan = dragPlan({ state, view, touch: true, labelScale: 1.4 });
  assert.ok(plan);
  assert.deepEqual(plan.sourceIds, [0, 2, 5]);
  assert.equal(plan.sources.length, 3);
  assert.equal(plan.lines.length, 3);
  assert.equal(plan.sendLabels.length, 3);
  assert.ok(plan.targetRing);

  const directions = new Set();
  for (const sourceId of [0, 2, 5]) {
    const source = plan.sources.find((entry) => entry.id === sourceId);
    const line = plan.lines.find((entry) => entry.sourceId === sourceId);
    const label = plan.sendLabels.find((entry) => entry.sourceId === sourceId);
    assert.ok(source && line && label, `source ${sourceId} has a ring, beam and count`);
    assert.ok(source.ringRadius > source.radius + 24);
    assert.equal(line.sendCount, sendCountFor(state, sourceId));
    assert.ok(line.sendCount >= 1);
    assert.equal(line.text, String(line.sendCount));
    assert.equal(label.text, line.text);
    assert.equal(label.kind, 'send');
    assert.ok(Math.abs(line.end.x - plan.targetRing.x) < 1e-6);
    assert.ok(Math.abs(line.end.y - plan.targetRing.y) < 1e-6);
    const dx = plan.targetRing.x - source.center.x;
    const dy = plan.targetRing.y - source.center.y;
    const distance = Math.hypot(dx, dy);
    assert.ok(Math.abs(line.ux - dx / distance) < 1e-9);
    assert.ok(Math.abs(line.uy - dy / distance) < 1e-9);
    assert.ok(line.arrow, 'each source beam has its own arrowhead');
    const preferredDistance = Math.hypot(
      label.preferred.x - plan.targetRing.x,
      label.preferred.y - plan.targetRing.y,
    );
    assert.ok(
      preferredDistance > plan.targetRing.outerRadius + 20,
      'send count prefers a spot clear of the target world',
    );
    directions.add(`${line.ux.toFixed(3)},${line.uy.toFixed(3)}`);
  }
  assert.equal(directions.size, 3, 'each converging source line has its own approach');
  const tipDistances = plan.lines.map((line) =>
    Math.hypot(line.tip.x - plan.targetRing.x, line.tip.y - plan.targetRing.y),
  );
  for (const distance of tipDistances) {
    assert.ok(Math.abs(distance - tipDistances[0]) < 1e-6, 'all arrowheads dock outside the same ring');
  }

  const ctx = trackingContext();
  const canvas = { width: 844, height: 390, getContext: () => ctx };
  const marks = createMarks(canvas);
  marks.draw({
    state,
    flight: null,
    view: { ...view, labelScale: 1.4, touch: true, dragging: true },
    camera: { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
    tick: state.tick,
    reducedMotion: false,
  });
  const sendFills = ctx.calls.filter(
    (call) => call.name === 'fill' && call.fillStyle === 'rgba(3, 7, 16, 0.96)',
  );
  assert.equal(sendFills.length, 3, 'one send badge per source');
  for (const fill of sendFills) {
    assert.ok(fill.bounds, 'send badge has a readable box');
    assert.ok(fill.bounds.minX >= 0 && fill.bounds.minY >= 0);
    assert.ok(fill.bounds.maxX <= VIEW_WIDTH && fill.bounds.maxY <= VIEW_HEIGHT);
    assert.equal(
      circleHitsRect(
        { x: plan.targetRing.x, y: plan.targetRing.y, r: plan.targetRing.outerRadius },
        fill.bounds,
      ),
      false,
      'send badge does not cover the target world or reticle',
    );
  }
  for (let i = 0; i < sendFills.length; i += 1) {
    for (let j = i + 1; j < sendFills.length; j += 1) {
      assert.equal(
        rectsOverlap(sendFills[i].bounds, sendFills[j].bounds),
        false,
        'send badges do not cover each other',
      );
    }
  }
});

test('the drag, its reticle, beams and send badges draw after every other mark', () => {
  const state = sceneState('battle');
  const canvas = fakeCanvas(844, 390);
  const marks = createMarks(canvas);
  marks.draw({
    state,
    flight: null,
    view: {
      labelScale: 1.4,
      touch: true,
      dragging: true,
      sources: [0, 2, 5],
      pointer: { x: 900, y: 360 },
      target: 6,
    },
    camera: { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
    tick: state.tick,
    reducedMotion: false,
  });
  const calls = canvas.ctx.calls;
  const lastHud = calls.map((call) => call.name).lastIndexOf('fillRect');
  const badgeFills = calls
    .map((call, index) => ({ call, index }))
    .filter(({ call }) => call.name === 'fill' && call.fillStyle === BADGE_FILL);
  const lastBadge = badgeFills.length ? badgeFills[badgeFills.length - 1].index : -1;
  assert.ok(lastHud >= 0);
  assert.ok(lastBadge > lastHud, 'flying fleet badges sit over the HUD');

  const afterBadges = calls
    .map((call, index) => ({ call, index }))
    .filter(({ index }) => index > lastBadge && index > lastHud);
  assert.ok(
    afterBadges.some(
      ({ call }) =>
        call.name === 'stroke' &&
        call.strokeStyle === TARGET_HIGHLIGHT &&
        call.lineWidth >= 8.5,
    ),
    'bold white-gold beam core draws over all other marks',
  );
  assert.ok(
    afterBadges.some(
      ({ call }) =>
        call.name === 'stroke' && call.strokeStyle === OUTLINE && call.lineWidth >= 14,
    ),
    'thick dark drag outline draws over all other marks',
  );
  assert.ok(
    afterBadges.some(({ call }) => call.name === 'fill' && call.fillStyle === TARGET_HIGHLIGHT),
    'arrowheads draw over all other marks',
  );
  const sendFills = calls
    .map((call, index) => ({ call, index }))
    .filter(
      ({ call }) => call.name === 'fill' && call.fillStyle === 'rgba(3, 7, 16, 0.96)',
    );
  assert.equal(sendFills.length, 3);
  const lastTargetStroke = calls
    .map((call, index) => ({ call, index }))
    .filter(({ call }) => call.name === 'stroke' && call.strokeStyle === TARGET_HIGHLIGHT)
    .pop().index;
  assert.ok(sendFills[0].index > lastTargetStroke, 'send badges draw over the target reticle');
  assert.ok(sendFills[0].index > lastHud && sendFills[0].index > lastBadge);
  assert.ok(
    calls
      .slice(sendFills[0].index + 1)
      .every((call) => call.fillStyle !== BADGE_FILL && call.fillStyle !== TARGET_HIGHLIGHT),
    'no planet, fleet, beam or reticle fill draws after the send badges',
  );
});

test('attacks include landed and inbound hostile fleets, and flying fleets read distinctly', () => {
  const state = syntheticState();
  const layout = layoutMarks({ state, labelScale: 1.5 });

  const attack0 = layout.attacksByKey.get('0:1');
  assert.ok(attack0, 'planet 0 is attacked by side 1');
  assert.equal(attack0.text, '12');
  assert.equal(attack0.owner, 1);
  assert.equal(attack0.shape, SIDE_SHAPES[1]);
  assert.equal(attack0.kind, 'attack');
  assert.equal(attack0.inbound, 7);
  assert.equal(attack0.landed, 5);
  assert.equal(attack0.chevrons, 2);
  assert.ok(attack0.pip > 0);
  assert.ok(Math.abs(attack0.pointerTarget.x - layout.viewPlanets.byId.get(0).center.x) < 1e-9);

  const attack2 = layout.attacksByKey.get('2:0');
  assert.ok(attack2, 'neutral planet 2 is attacked by side 0');
  assert.equal(attack2.text, '4');
  assert.equal(attack2.owner, 0);
  assert.equal(attack2.inbound, 4);
  assert.equal(attack2.landed, 0);

  const fleet101 = layout.fleetsById.get(101);
  assert.ok(fleet101, 'hostile fleet has a badge');
  assert.equal(fleet101.text, '7');
  assert.equal(fleet101.owner, 1);
  assert.equal(fleet101.hostile, true);
  assert.equal(fleet101.kind, 'hostile-fleet');
  assert.equal(fleet101.chevrons, 2);
  assert.ok(fleet101.pip > 0);
  const anchor = worldToCanvas(state, 360, 230);
  assert.ok(Math.abs(fleet101.anchor.x - anchor.x) < 1e-6);

  const fleet102 = layout.fleetsById.get(102);
  assert.ok(fleet102, 'friendly fleet has a badge');
  assert.equal(fleet102.text, '9');
  assert.equal(fleet102.owner, 1);
  assert.equal(fleet102.hostile, false);
  assert.equal(fleet102.kind, 'fleet');
  assert.equal(fleet102.chevrons, 1);
  assert.equal(fleet102.pip, 0);

  assert.equal(layout.fleetsById.has(105), false, 'orbiting fleets are part of their planet');
  assert.equal(layout.fleetsById.has(104), true);
  assert.equal(layout.fleetsById.get(104).text, '250');

  // Battle scene: planet 6 has an arrived hostile fleet and an inbound one.
  const battle = sceneState('battle');
  const battleLayout = layoutMarks({ state: battle, labelScale: 1 });
  let hostiles = 0;
  for (const fleet of battle.fleets) {
    if (!fleet || fleet.count <= 0 || fleet.owner === 1) continue;
    if (fleet.planet === 6 || (fleet.planet === null && fleet.target === 6)) {
      hostiles += fleet.count;
    }
  }
  assert.ok(hostiles > 0);
  const attack6 = battleLayout.attacksByKey.get('6:0');
  assert.ok(attack6, 'planet 6 is marked under attack');
  assert.equal(attack6.text, String(hostiles));
  assert.equal(attack6.landed > 0, true);
  assert.ok(battleLayout.fleetsById.size > 0);

  // Both sides can be attacking the same neutral world at once.
  const contested = {
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 500, y: 300, radius: 24, owner: null, ships: 0, defense: 40, maxDefense: 40 },
    ],
    fleets: [
      { id: 1, owner: 0, count: 5, planet: null, target: 0, x: 400, y: 260, angle: 0.5 },
      { id: 2, owner: 1, count: 6, planet: null, target: 0, x: 600, y: 340, angle: -2.6 },
    ],
  };
  const contestedLayout = layoutMarks({ state: contested, labelScale: 1.5 });
  const side0 = contestedLayout.attacksByKey.get('0:0');
  const side1 = contestedLayout.attacksByKey.get('0:1');
  assert.ok(side0 && side1, 'both attackers get a badge');
  assert.equal(side0.text, '5');
  assert.equal(side1.text, '6');
  assert.ok(!rectsOverlap(side0.rect, side1.rect));
});

test('a fleet badge follows the rules fleet, not the drifting body cluster', () => {
  const state = syntheticState();
  const flight = {
    bodies: [
      { fleetId: 104, planet: null, target: 4, state: 'fly', weight: 1, x: 620, y: 320 },
      { fleetId: 104, planet: null, target: 4, state: 'fly', weight: 1, x: 660, y: 330 },
      { fleetId: 104, planet: null, target: 4, state: 'wreck', weight: 1, x: 100, y: 100 },
    ],
  };
  const layout = layoutMarks({ state, flight, labelScale: 1 });
  const badge = layout.fleetsById.get(104);
  const expected = worldToCanvas(state, 640, 320);
  assert.ok(Math.abs(badge.anchor.x - expected.x) < 1e-6);
  assert.ok(Math.abs(badge.anchor.y - expected.y) < 1e-6);

  const empty = layoutMarks({ state, flight: { bodies: [] }, labelScale: 1 });
  const emptyBadge = empty.fleetsById.get(104);
  assert.ok(Math.abs(emptyBadge.anchor.x - expected.x) < 1e-6);
  assert.ok(Math.abs(emptyBadge.anchor.y - expected.y) < 1e-6);
});

test('a flying fleet passes straight over a planet badge without moving it', () => {
  const base = {
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 500, y: 300, radius: 24, owner: 0, ships: 13, defense: 40, maxDefense: 40 },
    ],
    fleets: [],
  };
  const baseline = layoutMarks({ state: base, labelScale: 1 });
  const planetBadge = baseline.planetsById.get(0);
  assert.ok(planetBadge, 'the planet keeps a count badge');

  // Probe the fixed offset once, then slide a friendly fleet so its badge
  // centre passes straight through the planet badge's centre.
  const probe = {
    ...base,
    fleets: [
      { id: 1, owner: 0, count: 12, planet: null, target: 0, x: 200, y: 300, angle: 0 },
    ],
  };
  const probeLayout = layoutMarks({ state: probe, labelScale: 1 });
  const probeBadge = probeLayout.fleetsById.get(1);
  assert.ok(probeBadge, 'the flying fleet has a number');
  const offsetX = probeBadge.x - probeBadge.anchor.x;
  const offsetY = probeBadge.y - probeBadge.anchor.y;

  let crossed = false;
  for (const dx of [-48, -32, -16, 0, 16, 32, 48]) {
    const point = canvasToWorld(
      base,
      planetBadge.x - offsetX + dx,
      planetBadge.y - offsetY,
    );
    const state = {
      ...base,
      fleets: [
        {
          id: 1,
          owner: 0,
          count: 12,
          planet: null,
          target: 0,
          x: point.x,
          y: point.y,
          angle: 0,
        },
      ],
    };
    const layout = layoutMarks({ state, labelScale: 1 });
    const stillPlanet = layout.planetsById.get(0);
    assert.equal(stillPlanet.x, planetBadge.x, 'a passing fleet never moves a planet count');
    assert.equal(stillPlanet.y, planetBadge.y, 'a passing fleet never moves a planet count');
    assert.deepEqual(
      stillPlanet.rect,
      planetBadge.rect,
      'a passing fleet never changes the planet badge rect',
    );
    assert.equal(layout.attacksByKey.size, 0, 'a friendly fleet adds no attack badge');
    const flying = layout.fleetsById.get(1);
    assert.ok(flying, 'the flying fleet keeps its number');
    assert.ok(Math.abs(flying.x - (flying.anchor.x + offsetX)) < 1e-6);
    assert.ok(Math.abs(flying.y - (flying.anchor.y + offsetY)) < 1e-6);
    if (dx === 0) {
      assert.ok(
        rectsOverlap(flying.rect, stillPlanet.rect),
        'the flying number passes straight over the planet number',
      );
      crossed = true;
    }
  }
  assert.ok(crossed, 'the fleet crossed the planet badge');
});

test('close-up cameras keep only marks anchored inside the view', () => {
  const state = sceneState('capture');
  const camera = { x: 800, y: 300, width: 320, height: 180 };
  const view = layoutMarks({
    state,
    labelScale: 1,
    hideHud: true,
    camera,
  });
  const full = layoutMarks({ state, labelScale: 1 });
  assert.ok(view.placements.length > 0);
  for (const placement of view.placements) {
    assert.ok(placement.anchor.x >= camera.x && placement.anchor.x <= camera.x + camera.width);
    assert.ok(placement.anchor.y >= camera.y && placement.anchor.y <= camera.y + camera.height);
    assert.ok(placement.rect.minX >= camera.x && placement.rect.minY >= camera.y);
    assert.ok(
      placement.rect.maxX <= camera.x + camera.width &&
        placement.rect.maxY <= camera.y + camera.height,
    );
  }
  for (let i = 0; i < view.placements.length; i += 1) {
    for (let j = i + 1; j < view.placements.length; j += 1) {
      assert.ok(!rectsOverlap(view.placements[i].rect, view.placements[j].rect));
    }
  }
  const planet6 = view.planetsById.get(6);
  assert.ok(planet6, 'planet 6 is inside the close-up');
  assert.equal(planet6.height, full.planetsById.get(6).height);
  assert.equal(view.planetsById.get(0), undefined, 'off-camera worlds do not spill badges in');
});

test('createMarks draws HUD then the drag last, at every scale and with reduced motion', () => {
  const state = sceneState('battle');
  const canvas = fakeCanvas(844, 390);
  const marks = createMarks(canvas);
  assert.equal(typeof marks.draw, 'function');
  assert.equal(typeof marks.layout, 'function');

  const view = {
    labelScale: 1.5,
    touch: true,
    dragging: true,
    sources: [0, 2],
    pointer: { x: 560, y: 360 },
    target: 6,
  };
  const frame = {
    state,
    flight: null,
    view,
    camera: { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
    tick: 100,
    reducedMotion: false,
  };
  marks.draw(frame);
  const calls = canvas.ctx.calls;
  assert.equal(calls[0].name, 'setTransform');
  assert.equal(calls[1].name, 'clearRect');
  const lastFillRect = calls.map((call) => call.name).lastIndexOf('fillRect');
  const targetStrokes = calls
    .map((call, index) => ({ call, index }))
    .filter(({ call }) => call.name === 'stroke' && call.strokeStyle === TARGET_HIGHLIGHT);
  assert.ok(targetStrokes.length > 0, 'the drag target is drawn');
  assert.ok(
    targetStrokes[targetStrokes.length - 1].index > lastFillRect,
    'the drag is drawn after the HUD',
  );
  const fleetFill = calls.findIndex(
    (call, index) =>
      index > lastFillRect && call.name === 'fill' && call.fillStyle === BADGE_FILL,
  );
  assert.ok(fleetFill > lastFillRect, 'flying fleet numbers are drawn over the HUD');
  assert.ok(
    fleetFill < targetStrokes[0].index,
    'flying fleet numbers are drawn under the drag',
  );
  const sourceStrokes = calls
    .map((call, index) => ({ call, index }))
    .filter(({ call }) => call.name === 'stroke' && call.strokeStyle === SOURCE_HIGHLIGHT);
  assert.ok(sourceStrokes.length > 0);
  assert.ok(
    sourceStrokes[sourceStrokes.length - 1].index > targetStrokes[targetStrokes.length - 1].index,
    'launch count badges are drawn over the drag target ring',
  );

  // Without a drag, no target ring exists.
  canvas.ctx.calls.length = 0;
  marks.draw({
    ...frame,
    view: { labelScale: 1, touch: false, sources: [], pointer: null, target: null },
  });
  assert.equal(
    canvas.ctx.calls.some(
      (call) => call.name === 'stroke' && call.strokeStyle === TARGET_HIGHLIGHT,
    ),
    false,
  );

  // Reduced motion freezes the threat ring: same frame, different ticks, same calls.
  for (const labelScale of [1, 1.5, 2.5]) {
    const a = fakeCanvas();
    const b = fakeCanvas();
    const ma = createMarks(a);
    const mb = createMarks(b);
    const base = {
      state,
      flight: null,
      view: { labelScale, reducedMotion: true },
      camera: { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
      reducedMotion: true,
    };
    ma.draw({ ...base, tick: 100 });
    mb.draw({ ...base, tick: 140 });
    assert.ok(a.ctx.calls.length > 0);
    assert.deepEqual(b.ctx.calls, a.ctx.calls);
  }

  // With motion allowed, the attacked world's ring pulses with the tick.
  const p1 = fakeCanvas();
  const p2 = fakeCanvas();
  const m1 = createMarks(p1);
  const m2 = createMarks(p2);
  m1.draw({ ...frame, view: { labelScale: 1.5 }, tick: 100, reducedMotion: false });
  m2.draw({ ...frame, view: { labelScale: 1.5 }, tick: 140, reducedMotion: false });
  assert.ok(p1.ctx.calls.length > 0);
  assert.notDeepEqual(p2.ctx.calls, p1.ctx.calls);
});

test('createMarks handles a close-up camera, hidden HUD and scale cap without errors', () => {
  const state = sceneState('crowd');
  const canvas = fakeCanvas(512, 288);
  const marks = createMarks(canvas);
  const layout = marks.draw({
    state,
    flight: null,
    view: { labelScale: 2.5, look: { x: 560, y: 220, width: 420 } },
    camera: {
      x: 560,
      y: 220,
      width: 420,
      height: (420 * VIEW_HEIGHT) / VIEW_WIDTH,
      zoomed: true,
      look: true,
    },
    tick: 3960,
    reducedMotion: true,
  });
  assert.ok(Math.abs(layout.scale - 1.4) < 1e-9, 'drawn labels are capped at the 1.4 phone scale');
  const calls = canvas.ctx.calls;
  assert.equal(calls[0].name, 'setTransform');
  assert.equal(calls[1].name, 'clearRect');
  assert.equal(calls.some((call) => call.name === 'fillRect'), false, 'HUD is hidden in look mode');
  assert.ok(calls.some((call) => call.name === 'stroke'));
  assert.ok(calls.some((call) => call.name === 'fill'));
});

function assertBadgesClear(layout, state, labelScale, { hud = true } = {}) {
  const placements = layout.placements;
  const hudRects = hud ? hudLayout(state, labelScale).rects : [];
  for (const placement of placements) {
    assert.notEqual(
      placement.target,
      'fleet',
      'flying fleet numbers are pass-through and never enter the static placement pass',
    );
  }
  for (let i = 0; i < placements.length; i += 1) {
    const rect = placements[i].rect;
    assert.ok(rect.minX >= 0 && rect.minY >= 0, 'badge stays on canvas');
    assert.ok(rect.maxX <= VIEW_WIDTH && rect.maxY <= VIEW_HEIGHT, 'badge stays on canvas');
    for (let j = i + 1; j < placements.length; j += 1) {
      assert.ok(!rectsOverlap(rect, placements[j].rect), 'badges do not overlap');
    }
    for (const hudRect of hudRects) {
      assert.ok(!rectsOverlap(rect, hudRect), 'badges stay clear of the HUD');
    }
  }
}

function checkFleetBadgeTick({ state, layout, previous, expectedAnchor }) {
  assert.ok(Array.isArray(layout.fleetPlacements), 'fleet badges are exposed as pass-through placements');
  assert.equal(layout.fleetPlacements.length, layout.fleetsById.size);
  const seen = new Set();
  for (const [id, badge] of layout.fleetsById) {
    const fleet = state.fleets.find((item) => item.id === id);
    assert.ok(fleet, `fleet ${id} exists`);
    assert.equal(badge.fleetId, id, 'badge stays attached to its own fleet id');
    assert.equal(fleet.planet, null, 'fleet badge belongs to a flying fleet');
    assert.notEqual(fleet.target, null, 'fleet badge belongs to a flying fleet');
    assert.equal(
      badge.text,
      String(Math.max(0, Math.round(fleet.count))),
      'badge shows its own fleet count',
    );
    const anchor = expectedAnchor(fleet);
    assert.ok(
      Math.hypot(badge.anchor.x - anchor.x, badge.anchor.y - anchor.y) < 1e-4,
      `fleet ${id} badge is anchored to its rules fleet`,
    );
    const offsetX = badge.x - badge.anchor.x;
    const offsetY = badge.y - badge.anchor.y;
    assert.ok(
      Math.hypot(offsetX, offsetY) > 1,
      `fleet ${id} badge keeps a real offset from its fleet`,
    );
    assert.ok(
      Math.abs((badge.rect.minX + badge.rect.maxX) / 2 - badge.x) < 1e-6 &&
        Math.abs((badge.rect.minY + badge.rect.maxY) / 2 - badge.y) < 1e-6,
      `fleet ${id} badge centre is the centre of its rect`,
    );
    assert.equal(
      badge.displaced,
      false,
      `fleet ${id} badge never uses a displacement connector`,
    );
    const prior = previous.get(id);
    if (prior) {
      assert.ok(
        Math.abs(offsetX - prior.offsetX) < 1e-6 &&
          Math.abs(offsetY - prior.offsetY) < 1e-6,
        `fleet ${id} badge offset changed from (${prior.offsetX.toFixed(3)}, ${prior.offsetY.toFixed(3)}) to (${offsetX.toFixed(3)}, ${offsetY.toFixed(3)})`,
      );
      const badgeMoveX = badge.x - prior.x;
      const badgeMoveY = badge.y - prior.y;
      const anchorMoveX = badge.anchor.x - prior.anchorX;
      const anchorMoveY = badge.anchor.y - prior.anchorY;
      assert.ok(
        Math.abs(badgeMoveX - anchorMoveX) < 1e-4 &&
          Math.abs(badgeMoveY - anchorMoveY) < 1e-4,
        `fleet ${id} badge moved (${badgeMoveX.toFixed(3)}, ${badgeMoveY.toFixed(3)}) while its fleet moved (${anchorMoveX.toFixed(3)}, ${anchorMoveY.toFixed(3)})`,
      );
    }
    previous.set(id, {
      x: badge.x,
      y: badge.y,
      anchorX: badge.anchor.x,
      anchorY: badge.anchor.y,
      offsetX,
      offsetY,
    });
    seen.add(id);
  }
  for (const id of [...previous.keys()]) {
    if (seen.has(id)) continue;
    const fleet = state.fleets.find((item) => item.id === id);
    const stillFlying =
      fleet &&
      fleet.planet === null &&
      fleet.target !== null &&
      fleet.target !== undefined &&
      fleet.count > 0;
    if (!stillFlying) previous.delete(id);
  }
}

test('flying fleet numbers keep one fixed offset through a whole match', () => {
  const state = createMatch({ seed: 1 });
  const flight = createFlight(state);
  const runs = [1, PHONE_RENDER_SCALE].map((labelScale) => ({
    labelScale,
    memory: new Map(),
    previous: new Map(),
    lastTick: 0,
  }));
  for (let tick = 1; tick <= 6000; tick += 1) {
    step(state, autoOrders(state));
    flight.step(state);
    for (const run of runs) {
      const layout = layoutMarks({
        state,
        flight,
        labelScale: run.labelScale,
        memory: run.memory,
        dt: 1,
        tick: state.tick,
      });
      assertBadgesClear(layout, state, run.labelScale);
      checkFleetBadgeTick({
        state,
        layout,
        previous: run.previous,
        expectedAnchor: (fleet) => worldToCanvas(state, fleet.x, fleet.y),
      });
      run.lastTick = tick;
    }
    if (winner(state)) break;
  }
  for (const run of runs) {
    assert.ok(run.lastTick > 5000, 'played a full seed-1 match');
  }
});

test('flying fleet numbers keep one fixed offset in launch, arrival, battle, crowd and close-fight', () => {
  for (const name of ['launch', 'arrival', 'battle', 'crowd', 'close-fight']) {
    const scene = SCENES.get(name);
    assert.ok(scene, `scene ${name} exists`);
    const state = createMatch({ seed: scene.seed });
    const flight = createFlight(state);
    for (let tick = 0; tick < scene.ticks; tick += 1) {
      step(state, autoOrders(state));
      flight.step(state);
    }
    const look =
      name === 'close-fight' ? { x: 890, y: 430, width: 320 } : null;
    const camera = look
      ? {
          x: look.x,
          y: look.y,
          width: look.width,
          height: (look.width * VIEW_HEIGHT) / VIEW_WIDTH,
          zoomed: true,
          look: true,
        }
      : { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };
    const zoomX = VIEW_WIDTH / camera.width;
    const zoomY = VIEW_HEIGHT / camera.height;
    const expectedAnchor = (fleet) => {
      const point = worldToCanvas(state, fleet.x, fleet.y);
      return {
        x: (point.x - camera.x) * zoomX,
        y: (point.y - camera.y) * zoomY,
      };
    };
    const runs = [1, PHONE_RENDER_SCALE].map((labelScale) => {
      const phone = labelScale > 1;
      const marks = createMarks(silentCanvas(phone ? 568 : 1280, phone ? 320 : 720));
      const view = {
        labelScale,
        touch: false,
        dragging: false,
        sources: [],
        pointer: null,
        target: null,
        ...(look ? { look } : {}),
      };
      return { labelScale, marks, view, previous: new Map() };
    });
    const ticks = name === 'launch' ? 90 : 60;
    for (let i = 0; i < ticks; i += 1) {
      step(state, autoOrders(state));
      flight.step(state);
      for (const run of runs) {
        const layout = run.marks.draw({
          state,
          flight,
          view: run.view,
          camera,
          tick: state.tick,
          reducedMotion: false,
        });
        assert.ok(layout && Array.isArray(layout.placements));
        assertBadgesClear(layout, state, run.labelScale, { hud: !look });
        checkFleetBadgeTick({
          state,
          layout,
          previous: run.previous,
          expectedAnchor,
        });
      }
    }
  }
});

test('phone drawing caps labels at 1.4 and keeps planet counts smaller than their worlds', () => {
  const state = sceneState('battle');
  const marks = createMarks(silentCanvas(410, 231));
  const layout = marks.draw({
    state,
    flight: null,
    view: { labelScale: 2.5, touch: false },
    camera: { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
    tick: state.tick,
    reducedMotion: false,
  });
  assert.ok(Math.abs(layout.scale - 1.4) < 1e-9, 'drawn scale is capped at 1.4');
  for (const [id, badge] of layout.planetsById) {
    const planet = layout.planets.byId.get(id);
    const diameter = planet.radius * 2;
    assert.ok(
      badge.height <= diameter * 0.7,
      `planet ${id} count badge (${badge.height.toFixed(1)}) is clearly shorter than its world (${diameter.toFixed(1)})`,
    );
    assert.ok(
      badge.width <= diameter,
      `planet ${id} count badge (${badge.width.toFixed(1)}) is narrower than its world (${diameter.toFixed(1)})`,
    );
  }
});

test('friendly and hostile fleet tags of equal count have the same width', () => {
  const state = {
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 300, y: 300, radius: 24, owner: 0, ships: 10, defense: 40, maxDefense: 40 },
      { id: 1, x: 800, y: 300, radius: 24, owner: 1, ships: 10, defense: 40, maxDefense: 40 },
    ],
    fleets: [
      { id: 1, owner: 1, count: 9, planet: null, target: 1, x: 700, y: 300, angle: 0 },
      { id: 2, owner: 1, count: 9, planet: null, target: 0, x: 500, y: 420, angle: 2.8 },
    ],
  };
  const layout = layoutMarks({ state, labelScale: 1.4 });
  const friendly = layout.fleetsById.get(1);
  const hostile = layout.fleetsById.get(2);
  assert.equal(friendly.kind, 'fleet');
  assert.equal(hostile.kind, 'hostile-fleet');
  assert.equal(friendly.width, hostile.width);
  assert.equal(friendly.height, hostile.height);
});

const SHIELD_RIM = '#6fdcff';
const SHIELD_CORE = '#e6faff';
const SHIELD_GLOW = '#2b9fe0';
const SHIELD_REFUSE = '#ff7a5c';
const SHIELD_REFUSE_LIGHT = '#ffd6ad';
const SHIELD_BANK_FILL = 'rgba(3, 8, 16, 0.86)';
const SHIELD_CLOCK_FILL = 'rgba(4, 18, 30, 0.95)';
const FULL_CAMERA = { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };

function shieldSceneState(ticks = 2490) {
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < ticks; i += 1) {
    step(state, autoOrders(state));
    if (state.tick === 2370) raiseShield(state, 2);
  }
  return state;
}

function drawMarksWith(
  ctx,
  state,
  view = {},
  tick = state.tick,
  reducedMotion = false,
  camera = FULL_CAMERA,
) {
  const canvas = ctx
    ? { width: 844, height: 390, getContext: () => ctx }
    : fakeCanvas(844, 390);
  const context = ctx || canvas.ctx;
  const marks = createMarks(canvas);
  const layout = marks.draw({
    state,
    flight: null,
    view: { labelScale: 1, ...view },
    camera,
    tick,
    reducedMotion,
  });
  return { calls: context.calls, layout, ctx: context };
}

function strokeAfterArc(calls, index) {
  for (let i = index + 1; i < calls.length; i += 1) {
    if (calls[i].name === 'stroke') return calls[i];
    if (calls[i].name === 'arc' || calls[i].name === 'beginPath') return null;
  }
  return null;
}

function pathStrokes(calls) {
  const strokes = [];
  let segments = [];
  let from = null;
  for (const call of calls) {
    if (call.name === 'beginPath') {
      segments = [];
      from = null;
    } else if (call.name === 'moveTo') {
      from = { x: call.args[0], y: call.args[1] };
    } else if (call.name === 'lineTo') {
      const to = { x: call.args[0], y: call.args[1] };
      if (from) segments.push({ from, to });
      from = to;
    } else if (call.name === 'stroke') {
      strokes.push({
        strokeStyle: call.strokeStyle,
        lineWidth: call.lineWidth,
        segments,
      });
      segments = [];
      from = null;
    }
  }
  return strokes;
}

function shieldRadiusForTest(state, planetId, labelScale = 1) {
  const info = planetVisuals(state).byId.get(planetId);
  const ringScale = Math.min(1.65, Math.max(1, Math.sqrt(labelScale)));
  return { info, ringScale, radius: info.extent + 5 * ringScale };
}

function arcsAt(calls, cx, cy, radius) {
  return calls
    .map((call, index) => ({ call, index }))
    .filter(
      ({ call }) =>
        call.name === 'arc' &&
        Math.abs(call.args[0] - cx) < 0.6 &&
        Math.abs(call.args[1] - cy) < 0.6 &&
        Math.abs(call.args[2] - radius) < 0.8,
    );
}

function pointToRectGap(px, py, rect) {
  const nx = Math.max(rect.minX, Math.min(px, rect.maxX));
  const ny = Math.max(rect.minY, Math.min(py, rect.maxY));
  return Math.hypot(px - nx, py - ny);
}

function wrappedAngle(a) {
  let value = a % (Math.PI * 2);
  if (value > Math.PI) value -= Math.PI * 2;
  if (value <= -Math.PI) value += Math.PI * 2;
  return value;
}

function whiteSparkBearing(calls, cx, cy, radius) {
  for (const { call, index } of arcsAt(calls, cx, cy, radius)) {
    const stroke = strokeAfterArc(calls, index);
    if (!stroke || stroke.strokeStyle !== '#ffffff') continue;
    if (call.args[4] - call.args[3] < Math.PI) {
      return (call.args[3] + call.args[4]) / 2;
    }
  }
  return null;
}

test('a raised shield draws a layered bubble, a seconds readout and a shrinking duration arc', () => {
  const state = shieldSceneState(2490);
  const planet = state.planets.find((candidate) => candidate.id === 2);
  assert.ok(planet.shieldTicks > 0, 'the shield scene raises a shield on planet 2');
  assert.equal(planet.shieldTicks, 780);

  const layout = layoutMarks({ state, labelScale: 1.4 });
  const badge = layout.shieldsById.get(2);
  assert.ok(badge, 'the raised shield owns a time readout badge');
  assert.equal(badge.kind, 'shield');
  assert.equal(badge.text, '13S');
  assert.equal(badge.text, `${Math.ceil(planet.shieldTicks / TICK_RATE)}S`);
  assert.ok(
    !rectsOverlap(badge.rect, layout.planetsById.get(2).rect),
    'the time readout clears the planet count',
  );
  assert.ok(
    !rectsOverlap(badge.rect, layout.attacksByKey.get('2:1').rect),
    'the time readout clears the attack badge',
  );

  for (const [ticks, expected] of [
    [SHIELD_TICKS, '15S'],
    [121, '3S'],
    [60, '1S'],
    [1, '1S'],
  ]) {
    const copy = structuredClone(state);
    copy.planets[2].shieldTicks = ticks;
    const readout = layoutMarks({ state: copy, labelScale: 1 }).shieldsById.get(2);
    assert.equal(readout.text, expected, `shieldTicks ${ticks} reads ${expected}`);
  }

  const { info, radius } = shieldRadiusForTest(state, 2, 1.4);
  for (const [ticks, ratio] of [
    [SHIELD_TICKS, 1],
    [SHIELD_TICKS / 2, 0.5],
    [90, 0.1],
  ]) {
    const copy = structuredClone(state);
    copy.planets[2].shieldTicks = ticks;
    const { calls } = drawMarksWith(null, copy, { labelScale: 1.4 }, 2490);
    const atRing = arcsAt(calls, info.center.x, info.center.y, radius);
    assert.ok(atRing.length >= 4, 'the bubble is layered');
    const boundary = -Math.PI / 2;
    const duration = atRing.filter(
      ({ call }) =>
        Math.abs(call.args[3] - boundary) < 1e-6 &&
        Math.abs(call.args[4] - call.args[3] - Math.PI * 2 * ratio) < 1e-4,
    );
    assert.ok(
      duration.length > 0,
      `the duration arc spans ${ticks}/${SHIELD_TICKS} turns`,
    );
    const styles = new Set();
    for (const { index } of atRing) {
      const stroke = strokeAfterArc(calls, index);
      if (stroke) styles.add(stroke.strokeStyle);
    }
    assert.ok(
      styles.has(SHIELD_RIM) && styles.has(SHIELD_CORE) && styles.has(SHIELD_GLOW),
      'the raised shield uses the cool layered shield palette',
    );
  }

  const first = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  const second = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  assert.deepEqual(second.calls, first.calls, 'the shield draws deterministically');
  const shorter = structuredClone(state);
  shorter.planets[2].shieldTicks = 300;
  const shortDraw = drawMarksWith(null, shorter, { labelScale: 1.4 }, 2490);
  assert.notDeepEqual(shortDraw.calls, first.calls, 'a shorter shield draws a different arc');
});

test('the shield time badge and bank never collide with planet/attack badges or the HUD', () => {
  const state = shieldSceneState(2490);
  for (const scale of [1, 1.4]) {
    const layout = layoutMarks({ state, labelScale: scale });
    const hud = hudLayout(state, scale);
    assert.ok(hud.shieldBank, 'hudLayout owns the shield bank');
    assert.ok(hud.rects.includes(hud.shieldBank.rect), 'the bank reserves its own HUD rect');
    for (const rect of hud.rects) {
      assert.ok(
        rect.minX >= 0 &&
          rect.minY >= 0 &&
          rect.maxX <= VIEW_WIDTH &&
          rect.maxY <= VIEW_HEIGHT,
        'every HUD rect stays on canvas',
      );
    }
    for (let i = 0; i < hud.rects.length; i += 1) {
      for (let j = i + 1; j < hud.rects.length; j += 1) {
        assert.equal(
          rectsOverlap(hud.rects[i], hud.rects[j]),
          false,
          `HUD sections stay apart at scale ${scale}`,
        );
      }
    }
    const planetBadge = layout.planetsById.get(2);
    const attackBadge = layout.attacksByKey.get('2:1');
    const shieldBadge = layout.shieldsById.get(2);
    assert.ok(planetBadge && attackBadge && shieldBadge);
    for (const badge of [planetBadge, attackBadge, shieldBadge]) {
      assert.ok(
        badge.rect.minX >= 0 &&
          badge.rect.minY >= 0 &&
          badge.rect.maxX <= VIEW_WIDTH &&
          badge.rect.maxY <= VIEW_HEIGHT,
        `${badge.target} badge stays on canvas at scale ${scale}`,
      );
      for (const hudRect of hud.rects) {
        assert.equal(
          rectsOverlap(badge.rect, hudRect),
          false,
          `${badge.target} badge clears the HUD at scale ${scale}`,
        );
      }
      for (const other of layout.placements) {
        if (other === badge) continue;
        assert.equal(
          rectsOverlap(badge.rect, other.rect),
          false,
          `${badge.target} clears ${other.target} at scale ${scale}`,
        );
      }
    }
    const { info } = shieldRadiusForTest(state, 2, scale);
    assert.ok(
      Math.hypot(shieldBadge.anchor.x - info.center.x, shieldBadge.anchor.y - info.center.y) <
        1e-6,
      'the time badge stays anchored to its shield planet',
    );
  }

  // The bubble sits under the badges, so a count or attack pill is never hidden.
  const { info, radius } = shieldRadiusForTest(state, 2, 1.4);
  const { calls } = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  const lastShieldArc = arcsAt(calls, info.center.x, info.center.y, radius)
    .map(({ index }) => index)
    .pop();
  const firstBadgeFill = calls.findIndex(
    (call) => call.name === 'fill' && call.fillStyle === BADGE_FILL,
  );
  assert.ok(lastShieldArc >= 0 && firstBadgeFill > lastShieldArc, 'badges draw over the bubble');

  const crowded = structuredClone(state);
  crowded.shieldBank[0] = { charges: 0, rechargeTicks: 3500 };
  for (const planet of crowded.planets) {
    if (planet.owner === 0) planet.shieldTicks = SHIELD_TICKS;
  }
  for (const scale of [1, 1.4, 2.5]) {
    const hud = hudLayout(crowded, scale);
    for (const rect of hud.rects) {
      assert.ok(
        rect.minX >= 0 &&
          rect.minY >= 0 &&
          rect.maxX <= VIEW_WIDTH &&
          rect.maxY <= VIEW_HEIGHT,
      );
    }
    for (let i = 0; i < hud.rects.length; i += 1) {
      for (let j = i + 1; j < hud.rects.length; j += 1) {
        assert.equal(rectsOverlap(hud.rects[i], hud.rects[j]), false);
      }
    }
    const layout = layoutMarks({ state: crowded, labelScale: scale });
    for (const badge of layout.placements) {
      for (const hudRect of hud.rects) {
        assert.equal(
          rectsOverlap(badge.rect, hudRect),
          false,
          `${badge.target} clears the HUD at max scale ${scale}`,
        );
      }
    }
  }
});

test('the hold ring follows progress, thickens for touch, and refuses without charge', () => {
  const state = createMatch({ seed: 1 });
  const planet = state.planets.find((candidate) => candidate.id === 2);
  assert.equal(planet.owner, 0);
  const { info, radius } = shieldRadiusForTest(state, 2, 1);
  const cx = info.center.x;
  const cy = info.center.y;
  const boundary = -Math.PI / 2;

  for (const progress of [0.25, 0.75]) {
    const expectedEnd = boundary + Math.PI * 2 * progress;
    const { calls } = drawMarksWith(
      null,
      state,
      { labelScale: 1, hold: { planetId: 2, progress, canRaise: true } },
      0,
    );
    const matched = [];
    for (const { call, index } of arcsAt(calls, cx, cy, radius)) {
      if (
        Math.abs(call.args[3] - boundary) < 1e-6 &&
        Math.abs(call.args[4] - expectedEnd) < 1e-4
      ) {
        matched.push(strokeAfterArc(calls, index));
      }
    }
    assert.ok(
      matched.some((stroke) => stroke && stroke.strokeStyle === SHIELD_CORE),
      `progress ${progress} draws a bright core arc`,
    );
    assert.ok(
      matched.some((stroke) => stroke && stroke.strokeStyle === SHIELD_GLOW),
      `progress ${progress} draws a glow arc`,
    );
  }

  const coreWidth = (calls) => {
    let width = 0;
    for (const { call, index } of arcsAt(calls, cx, cy, radius)) {
      if (Math.abs(call.args[3] - boundary) > 1e-6) continue;
      const stroke = strokeAfterArc(calls, index);
      if (stroke && stroke.strokeStyle === SHIELD_CORE) {
        width = Math.max(width, stroke.lineWidth);
      }
    }
    return width;
  };
  const mouse = drawMarksWith(
    null,
    state,
    { labelScale: 1, touch: false, hold: { planetId: 2, progress: 0.5, canRaise: true } },
    0,
  );
  const touch = drawMarksWith(
    null,
    state,
    { labelScale: 1, touch: true, hold: { planetId: 2, progress: 0.5, canRaise: true } },
    0,
  );
  assert.ok(coreWidth(mouse.calls) > 0);
  assert.ok(
    coreWidth(touch.calls) > coreWidth(mouse.calls) * 1.25,
    'a touch hold ring is thicker than a mouse one',
  );

  const refused = drawMarksWith(
    null,
    state,
    { labelScale: 1, hold: { planetId: 2, progress: 1, canRaise: false } },
    0,
  );
  const refusedStrokes = arcsAt(refused.calls, cx, cy, radius).map(({ index }) =>
    strokeAfterArc(refused.calls, index),
  );
  assert.ok(
    refusedStrokes.some((stroke) => stroke && stroke.strokeStyle === SHIELD_REFUSE),
    'refusal uses the warm refusal ring',
  );
  assert.ok(
    refusedStrokes.every((stroke) => !stroke || stroke.strokeStyle !== SHIELD_CORE),
    'a refused hold never uses the success colour',
  );
  assert.ok(
    refusedStrokes.filter((stroke) => stroke && stroke.strokeStyle === SHIELD_REFUSE)
      .length >= 8,
    'the refusal ring is broken into segments',
  );
  const cross = pathStrokes(refused.calls).filter(
    (stroke) => stroke.strokeStyle === SHIELD_REFUSE_LIGHT && stroke.segments.length >= 2,
  );
  assert.ok(cross.length > 0, 'a clear cross marks a full refused hold');
  const arms = cross[0].segments;
  assert.ok(
    arms.some(
      (arm) =>
        Math.abs(arm.to.x - arm.from.x - (arm.to.y - arm.from.y)) < 1e-6,
    ),
    'one arm runs diagonally',
  );
  assert.ok(
    arms.some(
      (arm) =>
        Math.abs(arm.to.x - arm.from.x + (arm.to.y - arm.from.y)) < 1e-6,
    ),
    'the other arm crosses it',
  );
  const midY = (arms[0].from.y + arms[0].to.y) / 2;
  assert.ok(Math.abs(midY - (cy - radius)) < 4, 'the refusal cross sits on the ring');

  const idle = drawMarksWith(null, state, { labelScale: 1 }, 0);
  assert.equal(
    arcsAt(idle.calls, cx, cy, radius).some(({ call }) => {
      const span = call.args[4] - call.args[3];
      return Math.abs(call.args[3] - boundary) < 1e-6 && span > 0.01 && span < Math.PI * 2 - 1e-6;
    }),
    false,
    'no progress arc draws when nothing is held',
  );
});

test('the shield bank shows charges, spent slots and the next recharge filling', () => {
  const start = createMatch({ seed: 1 });
  assert.equal(SHIELD_START_CHARGES, 2);
  assert.equal(SHIELD_MAX_CHARGES, 3);
  const startHud = hudLayout(start, 1);
  assert.equal(startHud.shieldBank.charges, 2);
  assert.equal(startHud.shieldBank.max, 3);
  assert.deepEqual(
    startHud.shieldBank.slots.map((slot) => slot.filled),
    [true, true, false],
  );
  assert.equal(startHud.shieldBank.slots[2].filling, true);
  assert.equal(startHud.shieldBank.slots[2].fill, 0);
  assert.equal(startHud.shieldBank.recharge, 0);

  const mid = createMatch({ seed: 1 });
  raiseShield(mid, 0);
  for (let i = 0; i < SHIELD_RECHARGE_TICKS / 2; i += 1) step(mid, []);
  const midHud = hudLayout(mid, 1);
  assert.equal(midHud.shieldBank.charges, 1);
  assert.deepEqual(
    midHud.shieldBank.slots.map((slot) => slot.filled),
    [true, false, false],
  );
  assert.equal(midHud.shieldBank.slots[1].filling, true);
  const expectedFill = mid.shieldBank[0].rechargeTicks / SHIELD_RECHARGE_TICKS;
  assert.ok(expectedFill > 0.45 && expectedFill < 0.55);
  assert.ok(Math.abs(midHud.shieldBank.slots[1].fill - expectedFill) < 1e-9);

  const inBank = (bank, bounds) =>
    bounds &&
    bounds.minX >= bank.rect.minX - 2 &&
    bounds.maxX <= bank.rect.maxX + 2 &&
    bounds.minY >= bank.rect.minY - 2 &&
    bounds.maxY <= bank.rect.maxY + 2;

  const midCtx = trackingContext();
  const midDraw = drawMarksWith(midCtx, mid, { labelScale: 1 }, mid.tick);
  const midBank = midHud.shieldBank;
  const midCores = midDraw.calls.filter(
    (call) =>
      call.name === 'fill' &&
      call.fillStyle === SHIELD_CORE &&
      inBank(midBank, call.bounds),
  );
  assert.equal(midCores.length, 1, 'one bright core per available charge');
  const midPartials = midDraw.calls.filter(
    (call) =>
      call.name === 'fill' &&
      call.fillStyle === SHIELD_RIM &&
      inBank(midBank, call.bounds) &&
      call.bounds.maxY > call.bounds.minY + 1 &&
      call.bounds.maxY - call.bounds.minY < midBank.slots[1].r * 1.25,
  );
  assert.equal(midPartials.length, 1, 'the next charge fills from the bottom');
  const slot = midBank.slots[1];
  const partial = midPartials[0].bounds;
  assert.ok(
    Math.abs((partial.maxY - partial.minY) - slot.r * 1.24 * expectedFill) < 0.6,
    'the partial fill height matches rechargeTicks',
  );

  const full = createMatch({ seed: 1 });
  full.planets[0].shieldTicks = 300;
  full.shieldBank[0] = { charges: SHIELD_MAX_CHARGES, rechargeTicks: 0 };
  const fullHud = hudLayout(full, 1);
  assert.equal(fullHud.shieldBank.charges, 3);
  assert.equal(fullHud.shieldBank.recharge, 0);
  assert.ok(fullHud.shieldBank.slots.every((entry) => entry.filled && entry.fill === 0));
  const fullCtx = trackingContext();
  const fullDraw = drawMarksWith(fullCtx, full, { labelScale: 1 }, 0);
  const fullBank = fullHud.shieldBank;
  const fullCores = fullDraw.calls.filter(
    (call) =>
      call.name === 'fill' &&
      call.fillStyle === SHIELD_CORE &&
      inBank(fullBank, call.bounds),
  );
  assert.equal(fullCores.length, 3, 'three full charges draw three cores');
  const fullPartials = fullDraw.calls.filter(
    (call) =>
      call.name === 'fill' &&
      call.fillStyle === SHIELD_RIM &&
      inBank(fullBank, call.bounds) &&
      call.bounds.maxY > call.bounds.minY + 1,
  );
  assert.equal(fullPartials.length, 0, 'no recharge fill shows at three charges');

  const lookState = shieldSceneState(2490);
  const lookDraw = drawMarksWith(
    null,
    lookState,
    { labelScale: 1.4, look: { x: 250, y: 200, width: 400 } },
    2490,
  );
  assert.equal(
    lookDraw.calls.some(
      (call) => call.name === 'fill' && call.fillStyle === SHIELD_BANK_FILL,
    ),
    false,
    'the shield bank hides with the HUD in a close-up look',
  );
  assert.ok(
    lookDraw.calls.some(
      (call) =>
        call.name === 'stroke' &&
        (call.strokeStyle === SHIELD_RIM || call.strokeStyle === SHIELD_CORE),
    ),
    'the raised shield still draws in a close-up look',
  );
});

test('shieldHit paces one crisp impact per beat and stays still under reduced motion', () => {
  const state = shieldSceneState(2490);
  assert.ok(
    state.events.some((event) => event.type === 'shieldHit' && event.planet === 2),
    'the shield scene is under fire at its open',
  );
  const { info, radius } = shieldRadiusForTest(state, 2, 1.4);
  const ripples = (calls) =>
    calls
      .map((call, index) => ({ call, index }))
      .filter(
        ({ call }) =>
          call.name === 'arc' &&
          Math.abs(call.args[0] - info.center.x) < 0.6 &&
          Math.abs(call.args[1] - info.center.y) < 0.6 &&
          call.args[2] > radius + 0.8,
      );

  const open = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  assert.equal(ripples(open.calls).length, 1, 'one rippling impact ring, not a stack');
  const moved = drawMarksWith(null, state, { labelScale: 1.4 }, 2494);
  assert.notDeepEqual(moved.calls, open.calls, 'the impact advances with the tick');

  const busy = structuredClone(state);
  busy.events = [];
  for (let tick = 2370; tick <= 2490; tick += 1) {
    busy.events.push({ type: 'shieldHit', planet: 2, owner: 0, tick });
  }
  const busyDraw = drawMarksWith(null, busy, { labelScale: 1.4 }, 2490);
  assert.equal(
    ripples(busyDraw.calls).length,
    1,
    '120 shieldHit events still make one paced ripple, never 60 stacked rings',
  );

  const calmA = drawMarksWith(null, state, { labelScale: 1.4 }, 2490, true);
  const calmB = drawMarksWith(null, state, { labelScale: 1.4 }, 2510, true);
  assert.deepEqual(calmB.calls, calmA.calls, 'reduced motion keeps the hit reaction still');
  assert.equal(
    ripples(calmA.calls).length,
    0,
    'reduced motion drops the expanding impact ring',
  );
  const calmFlare = arcsAt(calmA.calls, info.center.x, info.center.y, radius).filter(
    ({ call, index }) => {
      const stroke = strokeAfterArc(calmA.calls, index);
      return (
        stroke &&
        stroke.strokeStyle === SHIELD_CORE &&
        Math.abs(call.args[4] - call.args[3] - 0.84) < 1e-3
      );
    },
  );
  assert.ok(calmFlare.length >= 1, 'reduced motion keeps one fixed, calm impact flare');
  for (const { index } of calmFlare) {
    assert.ok(
      strokeAfterArc(calmA.calls, index).globalAlpha <= 0.9,
      'the reduced-motion flare stays calm',
    );
  }

  const quiet = structuredClone(state);
  quiet.events = quiet.events.filter((event) => event.type !== 'shieldHit');
  const hitCalm = drawMarksWith(null, state, { labelScale: 1.4 }, 2490, true);
  const noHitCalm = drawMarksWith(null, quiet, { labelScale: 1.4 }, 2490, true);
  assert.notDeepEqual(
    noHitCalm.calls,
    hitCalm.calls,
    'a still glint still acknowledges hits under reduced motion',
  );

  const a = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  const b = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  assert.deepEqual(b.calls, a.calls, 'the shielded draw is deterministic');
});

test('a shield hit throbs the whole bubble, strengthens the halo, and sparks clear of every badge', () => {
  const state = shieldSceneState(2490);
  const layout = layoutMarks({ state, labelScale: 1.4 });
  const { info, radius, ringScale } = shieldRadiusForTest(state, 2, 1.4);
  const quiet = structuredClone(state);
  quiet.events = quiet.events.filter((event) => event.type !== 'shieldHit');

  const hitDraw = drawMarksWith(null, state, { labelScale: 1.4 }, 2490);
  const quietDraw = drawMarksWith(null, quiet, { labelScale: 1.4 }, 2490);
  const ringStroke = (draw, style) => {
    for (const { index } of arcsAt(
      draw.calls,
      info.center.x,
      info.center.y,
      radius,
    )) {
      const stroke = strokeAfterArc(draw.calls, index);
      if (stroke && stroke.strokeStyle === style) return stroke;
    }
    return null;
  };
  const hitHalo = ringStroke(hitDraw, SHIELD_GLOW);
  const quietHalo = ringStroke(quietDraw, SHIELD_GLOW);
  assert.ok(hitHalo && quietHalo, 'the bubble draws its halo with and without a hit');
  assert.ok(
    hitHalo.lineWidth > quietHalo.lineWidth * 1.5,
    'a hit swells the halo around the whole bubble',
  );
  assert.ok(
    hitHalo.globalAlpha > quietHalo.globalAlpha + 0.25,
    'a hit brightens the halo around the whole bubble',
  );

  const innerRadius = radius - 4.4 * ringScale;
  const innerFlash = (draw) =>
    arcsAt(draw.calls, info.center.x, info.center.y, innerRadius).filter(
      ({ call, index }) => {
        const stroke = strokeAfterArc(draw.calls, index);
        return (
          stroke &&
          stroke.strokeStyle === SHIELD_CORE &&
          Math.abs(call.args[3]) < 1e-6 &&
          Math.abs(call.args[4] - Math.PI * 2) < 1e-4 &&
          stroke.globalAlpha > 0.5
        );
      },
    );
  assert.ok(
    innerFlash(hitDraw).length >= 1,
    'a hit flashes the inner pressure shell all the way round',
  );
  assert.equal(
    innerFlash(quietDraw).length,
    0,
    'no whole-bubble flash draws without a hit',
  );
  assert.equal(
    whiteSparkBearing(quietDraw.calls, info.center.x, info.center.y, radius),
    null,
    'no spark draws without a hit',
  );

  const blockers = layout.placements.filter((placement) => placement.rect);
  for (let tick = 2490; tick <= 2499; tick += 1) {
    const live = structuredClone(state);
    live.tick = tick;
    live.events = live.events.filter(
      (event) => event.type !== 'shieldHit' || event.tick <= tick,
    );
    live.events.push({ type: 'shieldHit', planet: 2, owner: 0, tick });
    const draw = drawMarksWith(null, live, { labelScale: 1.4 }, tick);
    const bearing = whiteSparkBearing(
      draw.calls,
      info.center.x,
      info.center.y,
      radius,
    );
    assert.ok(Number.isFinite(bearing), `tick ${tick} draws a white impact spark`);
    const sx = info.center.x + Math.cos(bearing) * radius;
    const sy = info.center.y + Math.sin(bearing) * radius;
    for (const placement of blockers) {
      assert.ok(
        pointToRectGap(sx, sy, placement.rect) > 6,
        `tick ${tick} spark clears ${placement.target} badge`,
      );
    }
  }

  const hitCalm = drawMarksWith(null, state, { labelScale: 1.4 }, 2490, true);
  const quietCalm = drawMarksWith(null, quiet, { labelScale: 1.4 }, 2490, true);
  const calmHalo = ringStroke(hitCalm, SHIELD_GLOW);
  const quietCalmHalo = ringStroke(quietCalm, SHIELD_GLOW);
  assert.ok(
    calmHalo.lineWidth > quietCalmHalo.lineWidth &&
      calmHalo.globalAlpha > quietCalmHalo.globalAlpha + 0.1,
    'reduced motion keeps a steady, stronger halo without flicker',
  );
  assert.equal(
    arcsAt(hitCalm.calls, info.center.x, info.center.y, radius).filter(
      ({ call }) => call.args[2] > radius + 0.8,
    ).length,
    0,
    'reduced motion drops the shock ripple',
  );
  const calmFlare = arcsAt(
    hitCalm.calls,
    info.center.x,
    info.center.y,
    radius,
  ).filter(({ call, index }) => {
    const stroke = strokeAfterArc(hitCalm.calls, index);
    return (
      stroke &&
      stroke.strokeStyle === SHIELD_CORE &&
      Math.abs(call.args[4] - call.args[3] - 0.84) < 1e-3
    );
  });
  assert.ok(calmFlare.length >= 1, 'reduced motion keeps one steady flare');
  for (const { index } of calmFlare) {
    const stroke = strokeAfterArc(hitCalm.calls, index);
    assert.ok(
      stroke.globalAlpha >= 0.55 && stroke.globalAlpha <= 0.9,
      'the steady reduced-motion flare is brighter than a glint and still calm',
    );
  }
});

test('the shield clock is a ring-attached timer and contested worlds keep it clear of count and attack badges', () => {
  const state = shieldSceneState(2490);
  state.planets[2].ships = 10;
  state.fleets.push({
    id: 901,
    owner: 1,
    kind: 'basic',
    count: 24,
    planet: null,
    target: 2,
    x: 320,
    y: 300,
    angle: 0,
  });
  const unshielded = structuredClone(state);
  unshielded.planets[2].shieldTicks = 0;

  for (const scale of [1, 1.4]) {
    const layout = layoutMarks({ state, labelScale: scale });
    const bare = layoutMarks({ state: unshielded, labelScale: scale });
    const planet2 = layout.viewPlanets.byId.get(2);
    const planetBadge = layout.planetsById.get(2);
    const attackBadge = layout.attacksByKey.get('2:1');
    const clock = layout.shieldsById.get(2);
    assert.ok(planetBadge && attackBadge && clock);
    assert.equal(clock.target, 'shield');
    assert.equal(clock.kind, 'shield');
    assert.equal(clock.attached, true);
    assert.equal(clock.clock, true);
    assert.equal(clock.shape, undefined, 'the timer has no owner-shape marker');

    const bubble = shieldRadiusForTest(state, 2, scale).radius;
    assert.ok(Math.abs(clock.bubbleRadius - bubble) < 1e-6);
    assert.ok(
      Math.abs(
        Math.hypot(
          clock.rimPoint.x - planet2.center.x,
          clock.rimPoint.y - planet2.center.y,
        ) - bubble,
      ) < 1e-6,
      'the clock anchors on the bubble rim',
    );
    const clockDistance = Math.hypot(
      clock.x - planet2.center.x,
      clock.y - planet2.center.y,
    );
    assert.ok(
      clockDistance > bubble &&
        clockDistance < bubble + clock.halfDiagonal + 12 * scale,
      'the clock capsule sits just outside the bubble it belongs to',
    );
    assert.ok(
      clock.rect.minX >= 0 &&
        clock.rect.minY >= 0 &&
        clock.rect.maxX <= VIEW_WIDTH &&
        clock.rect.maxY <= VIEW_HEIGHT,
    );

    assert.ok(
      pointToRectGap(
        planet2.center.x,
        planet2.center.y,
        attackBadge.rect,
      ) >
        bubble + 2 * scale,
      'the attack badge clears the bubble instead of crowding its rim',
    );
    const attackAngle = Math.atan2(
      attackBadge.y - planet2.center.y,
      attackBadge.x - planet2.center.x,
    );
    assert.ok(
      Math.abs(wrappedAngle(clock.anchorAngle - attackAngle)) > Math.PI / 3,
      'the attack badge and shield clock occupy separate arcs of the rim',
    );

    for (const placement of layout.placements) {
      assert.ok(
        !rectsOverlap(placement.rect, clock.rect) ||
          placement === clock,
        `the shield clock clears ${placement.target} badge`,
      );
    }
    for (let i = 0; i < layout.placements.length; i += 1) {
      for (let j = i + 1; j < layout.placements.length; j += 1) {
        assert.equal(
          rectsOverlap(layout.placements[i].rect, layout.placements[j].rect),
          false,
          `placements stay apart at scale ${scale}`,
        );
      }
    }
    const hud = hudLayout(state, scale);
    for (const badge of [planetBadge, attackBadge, clock]) {
      for (const rect of hud.rects) {
        assert.equal(
          rectsOverlap(badge.rect, rect),
          false,
          `${badge.target} clears the HUD at scale ${scale}`,
        );
      }
    }

    for (const planet of state.planets) {
      const shown = layout.planetsById.get(planet.id);
      const bareBadge = bare.planetsById.get(planet.id);
      assert.ok(shown && bareBadge);
      assert.equal(shown.x, bareBadge.x, 'raising a shield never moves a planet count');
      assert.equal(shown.y, bareBadge.y, 'raising a shield never moves a planet count');
      assert.equal(shown.width, bareBadge.width, 'planet count width is unchanged');
      assert.equal(shown.height, bareBadge.height, 'planet count size is unchanged');
    }

    assert.ok(layout.fleetPlacements.length > 0, 'flying fleets are in play');
    for (const fleetBadge of layout.fleetPlacements) {
      assert.ok(
        Math.abs(fleetBadge.x - fleetBadge.anchor.x) < 1e-9 &&
          Math.abs(fleetBadge.y - (fleetBadge.anchor.y - 26 * scale)) < 1e-9,
        'flying fleet numbers keep their fixed offset while a shield is up',
      );
    }

    const tracked = trackingContext();
    const drawn = drawMarksWith(tracked, state, { labelScale: scale }, 2490);
    const drawnClock = drawn.layout.shieldsById.get(2);
    const fillsInClock = (style) =>
      tracked.calls.filter(
        (call) =>
          call.name === 'fill' &&
          call.fillStyle === style &&
          call.bounds &&
          rectsOverlap(call.bounds, drawnClock.rect),
      );
    assert.equal(
      fillsInClock(SHIELD_CLOCK_FILL).length,
      1,
      'the clock draws its own cool shield capsule',
    );
    assert.equal(
      fillsInClock(BADGE_FILL).length,
      0,
      'the clock is not another fleet-style count pill',
    );

    const { calls } = drawMarksWith(null, state, { labelScale: scale }, 2490);
    const iconX =
      drawnClock.x - drawnClock.width / 2 + drawnClock.paddingX + drawnClock.iconRadius;
    const iconStyles = calls
      .map((call, index) => ({ call, index }))
      .filter(
        ({ call }) =>
          call.name === 'arc' &&
          Math.abs(call.args[0] - iconX) < 0.6 &&
          Math.abs(call.args[1] - drawnClock.y) < 0.6 &&
          Math.abs(call.args[2] - drawnClock.iconRadius) < 0.6,
      )
      .map(({ index }) => strokeAfterArc(calls, index))
      .filter(Boolean)
      .map((stroke) => stroke.strokeStyle);
    assert.ok(
      iconStyles.includes(SHIELD_RIM) && iconStyles.includes(SHIELD_CORE),
      'the clock face shows remaining time beside the seconds readout',
    );
    const stem = pathStrokes(calls).some(
      (stroke) =>
        stroke.strokeStyle === SHIELD_RIM &&
        stroke.segments.some(
          (segment) =>
            Math.min(
              Math.hypot(
                segment.from.x - drawnClock.rimPoint.x,
                segment.from.y - drawnClock.rimPoint.y,
              ),
              Math.hypot(
                segment.to.x - drawnClock.rimPoint.x,
                segment.to.y - drawnClock.rimPoint.y,
              ),
            ) < 2 * scale,
        ),
    );
    assert.ok(stem, 'a stem joins the clock capsule to the bubble rim');
  }
});

test('unshielded matches draw no shield clock or shieldHit reaction', () => {
  const base = sceneState('battle');
  const layout = layoutMarks({ state: base, labelScale: 1.4 });
  assert.equal(layout.shieldsById.size, 0);
  assert.equal(
    layout.placements.some((placement) => placement.kind === 'shield'),
    false,
  );
  const stray = structuredClone(base);
  stray.events = (stray.events || []).concat([
    { type: 'shieldHit', planet: 0, owner: 1, tick: stray.tick },
  ]);
  const plain = drawMarksWith(null, base, { labelScale: 1.4 }, base.tick);
  const withStrayHit = drawMarksWith(null, stray, { labelScale: 1.4 }, stray.tick);
  assert.deepEqual(
    withStrayHit.calls,
    plain.calls,
    'shieldHit events draw nothing when no shield is raised',
  );
  assert.equal(
    plain.calls.some(
      (call) => call.name === 'fill' && call.fillStyle === SHIELD_CLOCK_FILL,
    ),
    false,
  );
});

test('a close-up camera picks the hit spark bearing in the same space as the badges', () => {
  const camera = { x: 80, y: 190, width: 600, height: 337.5, zoomed: true };
  const zoomX = VIEW_WIDTH / camera.width;
  const zoomY = VIEW_HEIGHT / camera.height;
  const state = shieldSceneState(2490);

  for (const tick of [2490, 2496, 2502, 2550]) {
    const live = structuredClone(state);
    live.tick = tick;
    live.events = live.events.filter(
      (event) => event.type !== 'shieldHit' || event.tick <= tick,
    );
    live.events.push({ type: 'shieldHit', planet: 2, owner: 0, tick });
    const draw = drawMarksWith(
      null,
      live,
      { labelScale: 1.4 },
      tick,
      false,
      camera,
    );
    assert.ok(draw.layout.placements.length > 0);
    const sparkStrokes = pathStrokes(draw.calls).filter(
      (stroke) => stroke.strokeStyle === '#ffffff' && stroke.segments.length >= 2,
    );
    assert.ok(sparkStrokes.length >= 1, `tick ${tick} draws the spark cross`);
    for (const stroke of sparkStrokes) {
      for (const segment of stroke.segments) {
        const points = [
          segment.from,
          segment.to,
          {
            x: (segment.from.x + segment.to.x) / 2,
            y: (segment.from.y + segment.to.y) / 2,
          },
        ];
        for (const point of points) {
          const sx = (point.x - camera.x) * zoomX;
          const sy = (point.y - camera.y) * zoomY;
          for (const placement of draw.layout.placements) {
            assert.ok(
              pointToRectGap(sx, sy, placement.rect) > 0,
              `tick ${tick} spark arm clears ${placement.target} badge in close-up`,
            );
          }
        }
      }
    }
  }
});
