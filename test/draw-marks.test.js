import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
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
