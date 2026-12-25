import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import {
  VIEW_WIDTH,
  VIEW_HEIGHT,
  worldToCanvas,
  canvasToWorld,
  planetAt,
  draw,
} from '../game/render.js';
import {
  SIDE_COLORS,
  SIDE_NAMES,
  SIDE_SHAPES,
  NEUTRAL,
  BACKGROUND,
  BADGE_FILL,
  SHIP_PLATE_FILL,
} from '../game/theme.js';

class FakeContext2D {
  constructor() {
    this.calls = [];
    this._fillStyle = '';
    this._strokeStyle = '';
    this._globalAlpha = 1;
    this._lineWidth = 1;
    this._lineCap = 'butt';
    this._lineJoin = 'miter';
    this._font = '';
    this._textAlign = 'start';
    this._textBaseline = 'alphabetic';
    this._lineDash = [];
  }

  _record(name, args) {
    this.calls.push(
      `${name}(${args
        .map((value) => (typeof value === 'number' ? Number(value.toFixed(6)) : String(value)))
        .join(',')})`,
    );
  }

  set fillStyle(value) {
    this._fillStyle = value;
    this._record('set fillStyle', [typeof value === 'string' ? value : '[gradient]']);
  }
  get fillStyle() { return this._fillStyle; }

  set strokeStyle(value) {
    this._strokeStyle = value;
    this._record('set strokeStyle', [typeof value === 'string' ? value : '[gradient]']);
  }
  get strokeStyle() { return this._strokeStyle; }

  set globalAlpha(value) {
    this._globalAlpha = value;
    this._record('set globalAlpha', [value]);
  }
  get globalAlpha() { return this._globalAlpha; }

  set lineWidth(value) {
    this._lineWidth = value;
    this._record('set lineWidth', [value]);
  }
  get lineWidth() { return this._lineWidth; }

  set lineCap(value) {
    this._lineCap = value;
    this._record('set lineCap', [value]);
  }
  get lineCap() { return this._lineCap; }

  set lineJoin(value) {
    this._lineJoin = value;
    this._record('set lineJoin', [value]);
  }
  get lineJoin() { return this._lineJoin; }

  set font(value) {
    this._font = value;
    this._record('set font', [value]);
  }
  get font() { return this._font; }

  set textAlign(value) {
    this._textAlign = value;
    this._record('set textAlign', [value]);
  }
  get textAlign() { return this._textAlign; }

  set textBaseline(value) {
    this._textBaseline = value;
    this._record('set textBaseline', [value]);
  }
  get textBaseline() { return this._textBaseline; }

  save() { this._record('save', []); }
  restore() { this._record('restore', []); }
  translate(x, y) { this._record('translate', [x, y]); }
  rotate(angle) { this._record('rotate', [angle]); }
  scale(x, y) { this._record('scale', [x, y]); }
  beginPath() { this._record('beginPath', []); }
  closePath() { this._record('closePath', []); }
  moveTo(x, y) { this._record('moveTo', [x, y]); }
  lineTo(x, y) { this._record('lineTo', [x, y]); }
  quadraticCurveTo(cx, cy, x, y) { this._record('quadraticCurveTo', [cx, cy, x, y]); }
  arc(x, y, radius, startAngle, endAngle) {
    this._record('arc', [x, y, radius, startAngle, endAngle]);
  }
  clip() { this._record('clip', []); }
  fill() { this._record('fill', []); }
  stroke() { this._record('stroke', []); }
  fillRect(x, y, width, height) { this._record('fillRect', [x, y, width, height]); }
  fillText(text, x, y) { this._record('fillText', [text, x, y]); }
  setLineDash(segments) {
    this._lineDash = Array.from(segments);
    this._record('setLineDash', [segments.join(' ')]);
  }
  measureText(text) {
    this._record('measureText', [text]);
    return { width: String(text).length * 7 };
  }
  createRadialGradient(x0, y0, r0, x1, y1, r1) {
    this._record('createRadialGradient', [x0, y0, r0, x1, y1, r1]);
    return {
      addColorStop(offset, color) {
        this.stops = this.stops || [];
        this.stops.push([offset, color]);
      },
    };
  }
}

class GeometryContext2D extends FakeContext2D {
  constructor() {
    super();
    this.matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    this.matrixStack = [];
    this.path = [];
    this.shapes = [];
  }

  save() {
    super.save();
    this.matrixStack.push({
      matrix: { ...this.matrix },
      fillStyle: this._fillStyle,
      strokeStyle: this._strokeStyle,
      lineWidth: this._lineWidth,
    });
  }

  restore() {
    super.restore();
    const saved = this.matrixStack.pop();
    if (!saved) return;
    this.matrix = saved.matrix;
    this._fillStyle = saved.fillStyle;
    this._strokeStyle = saved.strokeStyle;
    this._lineWidth = saved.lineWidth;
  }

  translate(x, y) {
    super.translate(x, y);
    const m = this.matrix;
    m.e += m.a * x + m.c * y;
    m.f += m.b * x + m.d * y;
  }

  scale(x, y) {
    super.scale(x, y);
    const m = this.matrix;
    m.a *= x;
    m.b *= x;
    m.c *= y;
    m.d *= y;
  }

  rotate(angle) {
    super.rotate(angle);
    const m = this.matrix;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const { a, b, c, d } = m;
    m.a = a * cos + c * sin;
    m.b = b * cos + d * sin;
    m.c = -a * sin + c * cos;
    m.d = -b * sin + d * cos;
  }

  _point(x, y) {
    const m = this.matrix;
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  }

  _currentPath() {
    return this.path[this.path.length - 1];
  }

  beginPath() {
    super.beginPath();
    this.path = [];
  }

  moveTo(x, y) {
    super.moveTo(x, y);
    this.path.push({ points: [this._point(x, y)], closed: false });
  }

  lineTo(x, y) {
    super.lineTo(x, y);
    let subpath = this._currentPath();
    if (!subpath) {
      subpath = { points: [], closed: false };
      this.path.push(subpath);
    }
    subpath.points.push(this._point(x, y));
  }

  quadraticCurveTo(cx, cy, x, y) {
    super.quadraticCurveTo(cx, cy, x, y);
    const subpath = this._currentPath();
    if (!subpath) return;
    const p0 = subpath.points[subpath.points.length - 1];
    const p1 = this._point(cx, cy);
    const p2 = this._point(x, y);
    for (let i = 1; i <= 6; i += 1) {
      const t = i / 6;
      const u = 1 - t;
      subpath.points.push([
        u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
        u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
      ]);
    }
  }

  arc(x, y, radius, startAngle, endAngle) {
    super.arc(x, y, radius, startAngle, endAngle);
    let delta = endAngle - startAngle;
    if (delta >= Math.PI * 2 - 1e-6) delta = Math.PI * 2;
    const segments = Math.max(12, Math.ceil(Math.abs(delta) / (Math.PI / 24)));
    const points = [];
    for (let i = 0; i <= segments; i += 1) {
      const angle = startAngle + delta * (i / segments);
      points.push(
        this._point(
          x + Math.cos(angle) * radius,
          y + Math.sin(angle) * radius,
        ),
      );
    }
    this.path.push({ points, closed: Math.abs(delta) >= Math.PI * 2 - 1e-6 });
  }

  closePath() {
    super.closePath();
    const subpath = this._currentPath();
    if (subpath) subpath.closed = true;
  }

  _recordShape(kind, style, lineWidth) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const subpath of this.path) {
      for (const [x, y] of subpath.points) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (!Number.isFinite(minX)) return;
    this.shapes.push({
      kind,
      style,
      lineWidth,
      minX,
      minY,
      maxX,
      maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
    });
  }

  fill() {
    super.fill();
    this._recordShape('fill', this._fillStyle, 0);
  }

  stroke() {
    super.stroke();
    this._recordShape('stroke', this._strokeStyle, this._lineWidth);
  }
}

function shapesOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function describeShape(shape) {
  return `x ${shape.minX.toFixed(1)}-${shape.maxX.toFixed(1)}, y ${shape.minY.toFixed(1)}-${shape.maxY.toFixed(1)}`;
}

function assertCountLabelsClear(ctx, where) {
  const labels = ctx.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === BADGE_FILL,
  );
  const plates = ctx.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === SHIP_PLATE_FILL,
  );

  assert.ok(labels.length > 0, `${where}: expected count labels to be drawn`);

  for (let i = 0; i < labels.length; i += 1) {
    for (let j = i + 1; j < labels.length; j += 1) {
      if (shapesOverlap(labels[i], labels[j])) {
        assert.fail(
          `${where}: count labels overlap: ${describeShape(labels[i])} and ${describeShape(labels[j])}`,
        );
      }
    }
  }

  for (const label of labels) {
    for (const plate of plates) {
      if (shapesOverlap(label, plate)) {
        assert.fail(
          `${where}: count label overlaps a ship plate: ${describeShape(label)} and ${describeShape(plate)}`,
        );
      }
    }
    assert.ok(
      label.minX >= 0 &&
        label.minY >= 0 &&
        label.maxX <= VIEW_WIDTH &&
        label.maxY <= VIEW_HEIGHT,
      `${where}: count label leaves the canvas: ${describeShape(label)}`,
    );
  }
}

test('theme names both sides and separates ownership by colour and shape', () => {
  assert.deepEqual(SIDE_NAMES, ['You', 'Rival']);
  assert.equal(SIDE_SHAPES.length, 2);
  assert.notEqual(SIDE_SHAPES[0], SIDE_SHAPES[1]);
  assert.notEqual(SIDE_COLORS[0], SIDE_COLORS[1]);
  assert.notEqual(SIDE_COLORS[0], NEUTRAL);
  assert.notEqual(SIDE_COLORS[1], NEUTRAL);
  assert.match(BACKGROUND, /^#[0-9a-f]{6}$/i);
});

test('world and canvas coordinates round-trip through a uniform centred fit', () => {
  const state = createMatch({ seed: 1 });
  assert.equal(VIEW_WIDTH, 1280);
  assert.equal(VIEW_HEIGHT, 720);

  const topLeft = worldToCanvas(state, 0, 0);
  const bottomRight = worldToCanvas(state, state.board.width, state.board.height);
  assert.ok(topLeft.x >= 0 && topLeft.y >= 0);
  assert.ok(bottomRight.x <= VIEW_WIDTH && bottomRight.y <= VIEW_HEIGHT);
  assert.ok(
    Math.abs(
      (bottomRight.x - topLeft.x) / state.board.width -
        (bottomRight.y - topLeft.y) / state.board.height,
    ) < 1e-9,
    'one uniform scale is used on both axes',
  );
  assert.ok(
    Math.abs((topLeft.x + bottomRight.x) / 2 - VIEW_WIDTH / 2) < 1e-9,
    'the board is centred horizontally',
  );
  assert.ok(
    Math.abs((topLeft.y + bottomRight.y) / 2 - VIEW_HEIGHT / 2) < 1e-9,
    'the board is centred vertically',
  );

  for (const [x, y] of [[0, 0], [140, 160], [500, 300], [1000, 600]]) {
    const canvas = worldToCanvas(state, x, y);
    const world = canvasToWorld(state, canvas.x, canvas.y);
    assert.ok(Math.abs(world.x - x) < 1e-9);
    assert.ok(Math.abs(world.y - y) < 1e-9);
  }
});

test('planetAt finds each planet at its position and misses empty space', () => {
  const state = createMatch({ seed: 1 });
  for (const planet of state.planets) {
    const point = worldToCanvas(state, planet.x, planet.y);
    assert.equal(planetAt(state, point.x, point.y), planet.id);
  }

  const first = state.planets[0];
  const firstPoint = worldToCanvas(state, first.x, first.y);
  assert.equal(
    planetAt(state, firstPoint.x + first.radius + 15, firstPoint.y),
    first.id,
    'hit radius is padded beyond the visible body',
  );
  assert.equal(planetAt(state, 0, 0), null);
});

test('draw is deterministic, does not mutate state, and supports drag feedback', () => {
  const state = createMatch({ seed: 77 });
  state.tick = 40;
  state.planets[4].owner = 0;
  state.planets[4].defense = state.planets[4].maxDefense * 0.7;
  state.events = [
    { type: 'launch', planet: 0, owner: 0, count: 6, kind: 'basic', tick: 33 },
    { type: 'death', x: 500, y: 300, owner: 1, count: 4, tick: 30 },
    { type: 'capture', planet: 4, previousOwner: null, newOwner: 0, tick: 20 },
  ];
  state.fleets.push({
    id: state.nextFleetId++,
    owner: 1,
    kind: 'basic',
    count: 18,
    x: 700,
    y: 330,
    planet: null,
    target: 4,
    angle: 2.6,
    pendingDamage: 0,
  });

  const before = JSON.stringify(state);
  const first = new FakeContext2D();
  draw(first, state, { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 });
  assert.equal(JSON.stringify(state), before, 'drawing must not mutate the state');

  const second = new FakeContext2D();
  draw(second, state, { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 });
  assert.deepEqual(second.calls, first.calls, 'the same state draws the same calls');
  assert.ok(first.calls.some((call) => call.startsWith('fillText(')));
});

test('large orbiting and in-flight fleets cap glyphs but badge the real count', () => {
  const orbitState = createMatch({ seed: 3 });
  for (const planet of orbitState.planets) planet.owner = null;
  orbitState.fleets = [];
  orbitState.planets[0].owner = 0;
  orbitState.planets[0].ships = 200;
  orbitState.fleets.push({
    id: 1,
    owner: 0,
    kind: 'basic',
    count: 200,
    x: 140,
    y: 160,
    planet: 0,
    target: null,
    angle: 0,
    pendingDamage: 0,
  });
  const orbitCtx = new FakeContext2D();
  draw(orbitCtx, orbitState);
  const orbitGlyphs = orbitCtx.calls.filter((call) => call.startsWith('scale(')).length;
  assert.ok(orbitGlyphs > 0 && orbitGlyphs <= 24, 'orbit glyphs stay capped at 24');
  assert.ok(orbitCtx.calls.some((call) => call.startsWith('fillText(200,')));

  const flightState = createMatch({ seed: 3 });
  for (const planet of flightState.planets) planet.owner = null;
  flightState.fleets = [{
    id: 1,
    owner: 1,
    kind: 'basic',
    count: 200,
    x: 500,
    y: 300,
    planet: null,
    target: 4,
    angle: 0.5,
    pendingDamage: 0,
  }];
  const flightCtx = new FakeContext2D();
  draw(flightCtx, flightState);
  const flightGlyphs = flightCtx.calls.filter((call) => call.startsWith('scale(')).length;
  assert.ok(flightGlyphs > 0 && flightGlyphs <= 8, 'flight glyphs stay capped at 8');
  assert.ok(flightCtx.calls.some((call) => call.startsWith('fillText(200,')));
});

test('a capped attacker badge stays clear of every outer orbital glyph', () => {
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < 3600; i += 1) step(state, []);
  step(state, [{ from: 0, to: 5 }]);
  while (state.tick < 3924) step(state, []);

  const attacker = state.fleets.find(
    (fleet) => fleet.planet === 5 && fleet.owner === 0,
  );
  assert.ok(attacker, 'the legal scripted state has an attacker at planet 5');
  assert.equal(attacker.count, 32);

  const ctx = new GeometryContext2D();
  draw(ctx, state);

  const planet = state.planets[5];
  const center = worldToCanvas(state, planet.x, planet.y);
  const near = (shape, limit) =>
    Math.hypot(shape.cx - center.x, shape.cy - center.y) <= limit;

  const plates = ctx.shapes.filter(
    (shape) =>
      shape.kind === 'fill' &&
      shape.style === SHIP_PLATE_FILL &&
      near(shape, 90),
  );
  const badges = ctx.shapes.filter(
    (shape) =>
      shape.kind === 'fill' &&
      shape.style === BADGE_FILL &&
      near(shape, 140),
  );

  assert.ok(plates.length >= 2, 'the orbit lane draws ship glyph plates');
  assert.ok(badges.length >= 2, 'the planet count and attacker badge are drawn');

  const overlaps = (a, b) =>
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY;
  for (const badge of badges) {
    for (const plate of plates) {
      assert.ok(
        !overlaps(badge, plate),
        `badge (${badge.cx.toFixed(1)}, ${badge.cy.toFixed(1)}) overlaps an orbital glyph`,
      );
    }
  }
});

test('count labels stay collision-free during rival-vs-rival matches', () => {
  const requiredTicks = [150, 1994, 2376];
  const required = new Set(requiredTicks);
  const reachedBySeed = new Map();

  for (const seed of [1, 2, 3]) {
    const state = createMatch({ seed });
    const reached = new Set();

    for (let i = 0; i < 6000 && !winner(state); i += 1) {
      step(state, autoOrders(state));
      const tick = state.tick;
      if (tick % 50 === 0 || required.has(tick) || winner(state)) {
        const ctx = new GeometryContext2D();
        draw(ctx, state);
        assertCountLabelsClear(ctx, `seed ${seed}, tick ${tick}`);
        reached.add(tick);
      }
    }

    reachedBySeed.set(seed, reached);
  }

  for (const tick of requiredTicks) {
    assert.ok(
      reachedBySeed.get(1).has(tick),
      `seed 1 reaches reported collision tick ${tick}`,
    );
  }

  const orbitState = createMatch({ seed: 1 });
  for (let i = 0; i < 3600; i += 1) step(orbitState, []);
  step(orbitState, [{ from: 0, to: 5 }]);
  while (orbitState.tick < 3924) step(orbitState, []);
  const orbitCtx = new GeometryContext2D();
  draw(orbitCtx, orbitState);
  assertCountLabelsClear(orbitCtx, 'the 32-ship orbit case');
});

test('renderer and theme use no wall clock, unseeded randomness or browser globals', () => {
  const banned = [
    'Math.random',
    'Date',
    'performance',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'requestAnimationFrame',
    'document',
    'window',
    'getContext',
    'globalThis',
  ];
  for (const file of ['../game/render.js', '../game/theme.js']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const token of banned) {
      assert.ok(!source.includes(token), `${file} must not use ${token}`);
    }
  }
});
