import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import { createFlight } from '../game/draw/flight.js';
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
  SIDE_COLORS_LIGHT,
  SIDE_NAMES,
  SIDE_SHAPES,
  PLANET_DRAW_SCALE,
  NEUTRAL,
  BACKGROUND,
  BADGE_FILL,
  SHIP_PLATE_FILL,
  OUTLINE,
  SOURCE_HIGHLIGHT,
  TARGET_HIGHLIGHT,
  FONT_BADGE,
  FONT_BADGE_SMALL,
} from '../game/theme.js';

const PHONE_CSS_WIDTH = 568;
const PHONE_LABEL_SCALE = VIEW_WIDTH / PHONE_CSS_WIDTH;
const PHONE_CSS_SCALE = PHONE_CSS_WIDTH / VIEW_WIDTH;
const FINGER_RADIUS_CSS = 24;

const DEFAULT_SCENE_FINGERPRINTS = [
  {
    name: 'opening',
    ticks: 0,
    hash: '9428c314548d2ba3e997e071ebcc8a62e41e1624b1e5f7bee5fc4b9bb1e100c6',
  },
  {
    name: 'battle',
    ticks: 4627,
    hash: 'b420d4f43cc7443b6ac89cafc918001fc77f237d5efed9b7ad6f71a48c11a0eb',
  },
  {
    name: 'capture',
    ticks: 4542,
    hash: '38b757d83671493789a2b0cdaf91898e599dfce42634e7244eead054d5e9109e',
  },
];
const DEFAULT_MOUSE_DRAG_FINGERPRINT =
  '5bf29ac2ed912372b9105077f49f1371d4455b7eaba3b78a41c2ccabaed1eb4b';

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

function callFingerprint(ctx) {
  return createHash('sha256').update(ctx.calls.join('\n')).digest('hex');
}

function replayScene(ticks) {
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < ticks; i += 1) step(state, autoOrders(state));
  return state;
}

function makeOrbitCaseState() {
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < 3600; i += 1) step(state, []);
  step(state, [{ from: 0, to: 5 }]);
  while (state.tick < 3924) step(state, []);
  return state;
}

function makeDragFeedbackState() {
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
  return state;
}

function drawFontSizes(ctx) {
  const sizes = [];
  for (let i = 0; i < ctx.calls.length; i += 1) {
    const call = ctx.calls[i];
    if (!call.startsWith('set font(')) continue;
    if (!ctx.calls[i + 1] || !ctx.calls[i + 1].startsWith('set textAlign(')) {
      continue;
    }
    const match = /(\d+(?:\.\d+)?)px/.exec(call);
    if (match) sizes.push(Number(match[1]));
  }
  return sizes;
}

function boardScale(state) {
  return worldToCanvas(state, 1, 0).x - worldToCanvas(state, 0, 0).x;
}

function hitRadiusAlongRay(state, planet, options) {
  const center = worldToCanvas(state, planet.x, planet.y);
  let low = 0;
  let high = 200;
  for (let i = 0; i < 48; i += 1) {
    const mid = (low + high) / 2;
    const hit = planetAt(state, center.x + mid, center.y, options);
    if (hit === planet.id) low = mid;
    else high = mid;
  }
  return low;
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
  const state = makeDragFeedbackState();

  const before = JSON.stringify(state);
  const first = new FakeContext2D();
  draw(first, state, { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 });
  assert.equal(JSON.stringify(state), before, 'drawing must not mutate the state');

  const second = new FakeContext2D();
  draw(second, state, { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 });
  assert.deepEqual(second.calls, first.calls, 'the same state draws the same calls');
  assert.ok(first.calls.some((call) => call.startsWith('fillText(')));
});

test('default scenes and mouse drag emit exactly the round-1 drawing calls', () => {
  for (const scene of DEFAULT_SCENE_FINGERPRINTS) {
    const state = replayScene(scene.ticks);
    const plain = new FakeContext2D();
    draw(plain, state);
    assert.equal(
      callFingerprint(plain),
      scene.hash,
      `${scene.name} (seed 1, tick ${scene.ticks}) default drawing calls changed`,
    );

    const explicit = new FakeContext2D();
    draw(explicit, state, {
      sources: [],
      pointer: null,
      target: null,
      touch: false,
      labelScale: 1,
    });
    assert.deepEqual(
      explicit.calls,
      plain.calls,
      `${scene.name}: an explicit default view must match the default draw`,
    );
  }

  const dragState = makeDragFeedbackState();
  const dragView = { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 };
  const mouse = new FakeContext2D();
  draw(mouse, dragState, dragView);
  assert.equal(
    callFingerprint(mouse),
    DEFAULT_MOUSE_DRAG_FINGERPRINT,
    'mouse drag feedback drawing calls changed',
  );

  const explicitMouse = new FakeContext2D();
  draw(explicitMouse, dragState, { ...dragView, touch: false, labelScale: 1 });
  assert.deepEqual(
    explicitMouse.calls,
    mouse.calls,
    'touch:false and labelScale:1 must draw exactly like a mouse drag',
  );
});

test('touch hit targets are thumb-sized, non-overlapping and leave mouse hits unchanged', () => {
  const state = createMatch({ seed: 1 });
  const scale = boardScale(state);
  const targets = state.planets.map((planet) => {
    const center = worldToCanvas(state, planet.x, planet.y);
    const bodyRadius = planet.radius * scale;
    const mouseRadius = hitRadiusAlongRay(state, planet, {});
    const touchRadius = hitRadiusAlongRay(state, planet, { touch: true });
    const explicitFalse = hitRadiusAlongRay(state, planet, { touch: false });

    assert.ok(
      Math.abs(mouseRadius - Math.max(52, bodyRadius + 40)) < 0.02,
      `planet ${planet.id}: the mouse hit radius must stay exactly as before`,
    );
    assert.ok(
      Math.abs(explicitFalse - mouseRadius) < 0.02,
      `planet ${planet.id}: touch:false must use the mouse hit radius`,
    );
    assert.ok(
      touchRadius >= 64 - 0.02,
      `planet ${planet.id}: touch hit radius ${touchRadius.toFixed(2)} is below 64 logical px`,
    );
    assert.ok(
      touchRadius >= bodyRadius + 52 - 0.02,
      `planet ${planet.id}: touch hit radius does not pad 52 logical px around the planet`,
    );
    assert.ok(touchRadius > mouseRadius, `planet ${planet.id}: touch must be easier to hit`);
    assert.ok(
      touchRadius * PHONE_CSS_SCALE >= 24,
      `planet ${planet.id}: touch radius is ${(touchRadius * PHONE_CSS_SCALE).toFixed(1)} CSS px, need 24`,
    );

    const probe = (mouseRadius + touchRadius) / 2;
    assert.equal(
      planetAt(state, center.x + probe, center.y),
      null,
      `planet ${planet.id}: the touch-only ring is outside the mouse target`,
    );
    assert.equal(
      planetAt(state, center.x + probe, center.y, { touch: true }),
      planet.id,
      `planet ${planet.id}: the touch-only ring is inside the touch target`,
    );

    return { id: planet.id, center, touchRadius };
  });

  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const distance = Math.hypot(
        targets[i].center.x - targets[j].center.x,
        targets[i].center.y - targets[j].center.y,
      );
      assert.ok(
        distance >= targets[i].touchRadius + targets[j].touchRadius - 0.02,
        `touch hit circles for planets ${targets[i].id} and ${targets[j].id} overlap at seed 1 start`,
      );
    }
  }
});

test('labelScale keeps planet and fleet counts readable and scales their pills', () => {
  assert.match(FONT_BADGE, / 13px /);
  assert.match(FONT_BADGE_SMALL, / 11px /);

  const state = makeDragFeedbackState();
  const desktopCtx = new FakeContext2D();
  draw(desktopCtx, state);
  const desktopSizes = drawFontSizes(desktopCtx);
  assert.ok(desktopSizes.includes(13), 'planet count text is 13 logical px at labelScale 1');
  assert.ok(desktopSizes.includes(11), 'fleet badge text is 11 logical px at labelScale 1');

  const phoneCtx = new FakeContext2D();
  draw(phoneCtx, state, { labelScale: PHONE_LABEL_SCALE });
  const cssSizes = drawFontSizes(phoneCtx).map((size) => size * PHONE_CSS_SCALE);
  assert.ok(
    cssSizes.some((size) => Math.abs(size - 13) < 0.01),
    `planet count text is ${cssSizes.map((s) => s.toFixed(2)).join(', ')} CSS px, want 13`,
  );
  assert.ok(
    cssSizes.some((size) => Math.abs(size - 11) < 0.01),
    `fleet badge text is ${cssSizes.map((s) => s.toFixed(2)).join(', ')} CSS px, want 11`,
  );

  const collectPills = (view) => {
    const ctx = new GeometryContext2D();
    draw(ctx, state, view);
    return ctx.shapes.filter(
      (shape) => shape.kind === 'fill' && shape.style === BADGE_FILL,
    );
  };
  const base = collectPills({});
  assert.ok(base.length >= 10, 'planet pills and the fleet badge are drawn');
  for (const scale of [1, 2, 2.5]) {
    const scaled = collectPills({ labelScale: scale });
    assert.equal(scaled.length, base.length);
    for (let i = 0; i < base.length; i += 1) {
      const widthRatio =
        (scaled[i].maxX - scaled[i].minX) / (base[i].maxX - base[i].minX);
      const heightRatio =
        (scaled[i].maxY - scaled[i].minY) / (base[i].maxY - base[i].minY);
      assert.ok(
        Math.abs(widthRatio - scale) < 1e-6,
        `label ${i} width ratio ${widthRatio} does not match labelScale ${scale}`,
      );
      assert.ok(
        Math.abs(heightRatio - scale) < 1e-6,
        `label ${i} height ratio ${heightRatio} does not match labelScale ${scale}`,
      );
    }
  }

  const defaultCalls = new FakeContext2D();
  draw(defaultCalls, state);
  for (const bad of [undefined, null, 0, -3, 0.25, NaN, 'wide']) {
    const ctx = new FakeContext2D();
    draw(ctx, state, { labelScale: bad });
    assert.deepEqual(
      ctx.calls,
      defaultCalls.calls,
      `labelScale ${String(bad)} must fall back to 1`,
    );
  }

  const capped = new FakeContext2D();
  draw(capped, state, { labelScale: 2.5 });
  for (const huge of [3, 10, 1000]) {
    const ctx = new FakeContext2D();
    draw(ctx, state, { labelScale: huge });
    assert.deepEqual(
      ctx.calls,
      capped.calls,
      `labelScale ${huge} must clamp to 2.5`,
    );
  }
});

test('touch drag rings and lines are larger than mouse ones and clear a finger', () => {
  const state = makeDragFeedbackState();
  const dragView = { sources: [0, 1], pointer: { x: 640, y: 360 }, target: 4 };
  const mouseCtx = new GeometryContext2D();
  draw(mouseCtx, state, dragView);
  const touchView = { ...dragView, touch: true, labelScale: PHONE_LABEL_SCALE };
  const touchCtx = new GeometryContext2D();
  const before = JSON.stringify(state);
  draw(touchCtx, state, touchView);
  assert.equal(JSON.stringify(state), before, 'touch drawing must not mutate the state');

  const touchAgain = new GeometryContext2D();
  draw(touchAgain, state, touchView);
  assert.deepEqual(
    touchAgain.calls,
    touchCtx.calls,
    'the same touch state and view draw the same calls',
  );
  assert.notDeepEqual(
    touchCtx.calls,
    mouseCtx.calls,
    'touch drag feedback must differ from mouse drag feedback',
  );

  const scale = boardScale(state);
  const targetPlanet = state.planets[4];
  const targetCenter = worldToCanvas(state, targetPlanet.x, targetPlanet.y);
  const targetRadius = targetPlanet.radius * scale;

  const targetRings = (ctx) =>
    ctx.shapes.filter(
      (shape) => shape.kind === 'stroke' && shape.style === TARGET_HIGHLIGHT,
    );
  const mouseTarget = targetRings(mouseCtx);
  const touchTarget = targetRings(touchCtx);
  assert.equal(mouseTarget.length, 2, 'the mouse target has two rings');
  assert.equal(touchTarget.length, 2, 'the touch target has a double ring');

  const ringExtent = (shape, center) =>
    Math.max(
      shape.maxX - center.x,
      center.x - shape.minX,
      shape.maxY - center.y,
      center.y - shape.minY,
    );
  const mouseOuter = Math.max(
    ...mouseTarget.map((shape) => ringExtent(shape, targetCenter)),
  );
  const touchOuter = Math.max(
    ...touchTarget.map((shape) => ringExtent(shape, targetCenter)),
  );
  assert.ok(touchOuter > mouseOuter, 'the touch target ring is larger than the mouse ring');
  assert.ok(
    touchOuter >= targetRadius + 18 + 20 * PHONE_LABEL_SCALE - 0.02,
    `touch target outer radius ${touchOuter.toFixed(1)} is below radius + 18 + 20*labelScale`,
  );
  assert.ok(
    touchOuter * PHONE_CSS_SCALE >= FINGER_RADIUS_CSS,
    `touch target radius ${(touchOuter * PHONE_CSS_SCALE).toFixed(1)} CSS px does not clear a finger`,
  );
  assert.ok(
    Math.max(...touchTarget.map((shape) => shape.lineWidth)) >
      Math.max(...mouseTarget.map((shape) => shape.lineWidth)),
    'the touch target ring is thicker than the mouse ring',
  );

  for (const sourceId of dragView.sources) {
    const planet = state.planets[sourceId];
    const center = worldToCanvas(state, planet.x, planet.y);
    const sourceRings = (ctx) =>
      ctx.shapes.filter(
        (shape) =>
          shape.kind === 'stroke' &&
          shape.style === SOURCE_HIGHLIGHT &&
          Math.hypot(shape.cx - center.x, shape.cy - center.y) < 1,
      );
    const mouseRings = sourceRings(mouseCtx);
    const touchRings = sourceRings(touchCtx);
    assert.ok(mouseRings.length >= 1, `source ${sourceId} draws a mouse ring`);
    assert.ok(touchRings.length >= 1, `source ${sourceId} draws a touch ring`);
    const mouseRadius = (mouseRings[0].maxX - mouseRings[0].minX) / 2;
    const touchRadius = (touchRings[0].maxX - touchRings[0].minX) / 2;
    assert.ok(
      touchRadius > mouseRadius,
      `source ${sourceId}: touch ring ${touchRadius.toFixed(1)} is not larger than mouse ring ${mouseRadius.toFixed(1)}`,
    );
    assert.ok(
      touchRadius > planet.radius * scale + 10.4,
      `source ${sourceId}: touch ring must beat the old radius+10.4 ring`,
    );
    assert.ok(
      touchRings[0].lineWidth > mouseRings[0].lineWidth,
      `source ${sourceId}: touch ring is not thicker than the mouse ring`,
    );
    assert.ok(
      touchRadius * PHONE_CSS_SCALE >= FINGER_RADIUS_CSS,
      `source ${sourceId}: touch ring ${(touchRadius * PHONE_CSS_SCALE).toFixed(1)} CSS px does not clear a finger`,
    );
  }

  const widestStroke = (ctx, style) =>
    Math.max(
      0,
      ...ctx.shapes
        .filter((shape) => shape.kind === 'stroke' && shape.style === style)
        .map((shape) => shape.lineWidth),
    );
  assert.ok(
    widestStroke(touchCtx, SIDE_COLORS[0]) > widestStroke(mouseCtx, SIDE_COLORS[0]),
    'the touch drag halo line is thicker than the mouse line',
  );
  assert.ok(
    widestStroke(touchCtx, OUTLINE) > widestStroke(mouseCtx, OUTLINE),
    'the touch drag dark outline is thicker than the mouse line',
  );
  assert.ok(
    widestStroke(touchCtx, SOURCE_HIGHLIGHT) > 3,
    'the touch drag has a bright core line',
  );
  assert.ok(
    widestStroke(mouseCtx, SIDE_COLORS_LIGHT[0]) >= 3,
    'the mouse drag core line is still drawn',
  );

  const arrowheadSize = (ctx) => {
    const fills = ctx.shapes.filter((shape) => {
      if (shape.kind !== 'fill' || shape.style !== SIDE_COLORS_LIGHT[0]) return false;
      const distance = Math.hypot(shape.cx - targetCenter.x, shape.cy - targetCenter.y);
      return distance > targetRadius + 5 && distance < targetRadius + 200;
    });
    return Math.max(
      0,
      ...fills.map((shape) =>
        Math.hypot(shape.maxX - shape.minX, shape.maxY - shape.minY),
      ),
    );
  };
  assert.ok(
    arrowheadSize(touchCtx) > arrowheadSize(mouseCtx),
    'the touch arrowhead is larger than the mouse arrowhead',
  );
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

test('count labels stay collision-free at desktop and phone labelScale', () => {
  const requiredTicks = [150, 1994, 2376];
  const required = new Set(requiredTicks);
  const reachedBySeed = new Map();
  const scales = [1, PHONE_LABEL_SCALE];

  for (const seed of [1, 2, 3]) {
    const state = createMatch({ seed });
    const reached = new Set();

    for (let i = 0; i < 6000 && !winner(state); i += 1) {
      step(state, autoOrders(state));
      const tick = state.tick;
      if (tick % 50 === 0 || required.has(tick) || winner(state)) {
        for (const labelScale of scales) {
          const ctx = new GeometryContext2D();
          draw(ctx, state, { labelScale });
          assertCountLabelsClear(
            ctx,
            `seed ${seed}, tick ${tick}, labelScale ${labelScale.toFixed(3)}`,
          );
        }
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

  const orbitState = makeOrbitCaseState();
  for (const labelScale of scales) {
    const orbitCtx = new GeometryContext2D();
    draw(orbitCtx, orbitState, { labelScale });
    assertCountLabelsClear(
      orbitCtx,
      `the 32-ship orbit case, labelScale ${labelScale.toFixed(3)}`,
    );
  }

  for (const scene of DEFAULT_SCENE_FINGERPRINTS) {
    const state = replayScene(scene.ticks);
    for (const labelScale of scales) {
      const ctx = new GeometryContext2D();
      draw(ctx, state, { labelScale });
      assertCountLabelsClear(
        ctx,
        `${scene.name} (seed 1, tick ${scene.ticks}), labelScale ${labelScale.toFixed(3)}`,
      );
    }
  }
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

function replaySceneWithFlight(ticks) {
  const state = createMatch({ seed: 1 });
  const flight = createFlight(state);
  for (let i = 0; i < ticks; i += 1) {
    if (!winner(state)) step(state, autoOrders(state));
    flight.step(state);
  }
  return { state, flight };
}

test('drawing bodies uses larger worlds, round-1 hulls, and clear labels', () => {
  const { state, flight } = replaySceneWithFlight(4270);
  const view = {
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
    visualTick: flight.tick,
  };
  const beforeState = JSON.stringify(state);
  const beforeFlight = JSON.stringify({
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
  });

  const drawn = new GeometryContext2D();
  draw(drawn, state, view);
  assert.equal(JSON.stringify(state), beforeState, 'body drawing must not mutate the rules');
  assert.equal(
    JSON.stringify({
      bodies: flight.bodies,
      shots: flight.shots,
      events: flight.events,
    }),
    beforeFlight,
    'body drawing must not mutate the flight layer',
  );

  const again = new GeometryContext2D();
  draw(again, state, view);
  assert.deepEqual(again.calls, drawn.calls, 'the same bodies draw the same calls');

  const plain = new GeometryContext2D();
  draw(plain, state);
  const planet = state.planets[0];
  const center = worldToCanvas(state, planet.x, planet.y);
  const planetFillWidth = (ctx) => {
    const shape = ctx.shapes.find(
      (candidate) =>
        candidate.kind === 'fill' &&
        candidate.style === SIDE_COLORS[0] &&
        Math.hypot(candidate.cx - center.x, candidate.cy - center.y) < 3 &&
        candidate.maxX - candidate.minX > 20,
    );
    return shape ? shape.maxX - shape.minX : 0;
  };
  const plainWidth = planetFillWidth(plain);
  const bodiesWidth = planetFillWidth(drawn);
  assert.ok(plainWidth > 0 && bodiesWidth > 0, 'planet bodies must be filled');
  assert.ok(
    Math.abs(bodiesWidth / plainWidth - PLANET_DRAW_SCALE) < 0.03,
    `bodies path drew planet width ratio ${(bodiesWidth / plainWidth).toFixed(3)}, want ${PLANET_DRAW_SCALE}`,
  );

  const plates = drawn.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === SHIP_PLATE_FILL,
  );
  assert.ok(plates.length > 10, 'bodies path should draw ship plates');
  const plateWidths = plates
    .map((shape) => shape.maxX - shape.minX)
    .filter((width) => width > 8);
  const largestPlate = Math.max(...plateWidths);
  assert.ok(
    largestPlate >= 11 && largestPlate <= 20,
    `largest body plate was ${largestPlate.toFixed(1)} px; ships should read at 12-20 px`,
  );

  const labels = drawn.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === BADGE_FILL,
  );
  assert.ok(
    labels.length >= state.planets.length,
    'every planet count and in-flight fleet count should be drawn',
  );
  for (let i = 0; i < labels.length; i += 1) {
    assert.ok(
      labels[i].minX >= 0 &&
        labels[i].minY >= 0 &&
        labels[i].maxX <= VIEW_WIDTH &&
        labels[i].maxY <= VIEW_HEIGHT,
      `body count label ${i} leaves the canvas: ${describeShape(labels[i])}`,
    );
    for (let j = i + 1; j < labels.length; j += 1) {
      assert.ok(
        !shapesOverlap(labels[i], labels[j]),
        `body count labels overlap: ${describeShape(labels[i])} and ${describeShape(labels[j])}`,
      );
    }
  }

  const noBodiesWithShot = new FakeContext2D();
  const noBodies = new FakeContext2D();
  const ghostShot = {
    shooter: 9999,
    target: 9998,
    x1: 100,
    y1: 100,
    x2: 200,
    y2: 200,
    tick: 0,
  };
  draw(noBodies, state, { bodies: [], shots: [], events: [], visualTick: 1 });
  draw(noBodiesWithShot, state, {
    bodies: [],
    shots: [ghostShot],
    events: [],
    visualTick: 1,
  });
  assert.deepEqual(
    noBodiesWithShot.calls,
    noBodies.calls,
    'a shot with no shooter and target bodies must draw nothing',
  );
});

test('look maps a logical region onto the full canvas and invalid looks fall back', () => {
  const { state, flight } = replaySceneWithFlight(4270);
  const view = {
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
    visualTick: flight.tick,
  };
  const plain = new FakeContext2D();
  draw(plain, state, view);

  const zoom = new FakeContext2D();
  draw(zoom, state, { ...view, look: { x: 480, y: 90, width: 320 } });
  assert.deepEqual(
    zoom.calls.slice(0, 3),
    ['save()', 'scale(4,4)', 'translate(-480,-90)'],
    'look must scale and translate the logical picture region',
  );
  assert.equal(zoom.calls[zoom.calls.length - 1], 'restore()');
  assert.notDeepEqual(zoom.calls, plain.calls);

  for (const bad of [null, {}, { x: 0, y: 0, width: 0 }, { x: 'wide', y: 0, width: 320 }]) {
    const ctx = new FakeContext2D();
    draw(ctx, state, { ...view, look: bad });
    assert.deepEqual(
      ctx.calls,
      plain.calls,
      `invalid look ${JSON.stringify(bad)} must fall back to the whole picture`,
    );
  }
});

test('capture and death effects age by flight visual ticks after the win', () => {
  const { state, flight } = replaySceneWithFlight(5890);
  assert.ok(winner(state), 'seed 1 should be won at tick 5890');
  const visualTickAtWin = flight.tick;
  for (let i = 0; i < 120; i += 1) flight.step(state);
  const capture = flight.events.find(
    (event) => event.type === 'capture' && event.tick === visualTickAtWin,
  );
  assert.ok(capture, 'the winning capture event must be recorded with the visual tick');

  const view = {
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
    visualTick: flight.tick,
  };
  const withEffects = new GeometryContext2D();
  draw(withEffects, state, view);
  const withoutEffects = new GeometryContext2D();
  draw(withoutEffects, state, { ...view, events: [] });
  const captureColor = SIDE_COLORS[capture.newOwner];
  const countStrokes = (ctx) =>
    ctx.shapes.filter(
      (shape) => shape.kind === 'stroke' && shape.style === captureColor,
    ).length;
  assert.ok(
    countStrokes(withEffects) > countStrokes(withoutEffects),
    'the winning capture ring must be drawn while its effect is live',
  );

  for (let i = 0; i < 100; i += 1) flight.step(state);
  const later = new GeometryContext2D();
  draw(later, state, {
    ...view,
    events: flight.events,
    visualTick: flight.tick,
  });
  assert.equal(
    countStrokes(later),
    countStrokes(withoutEffects),
    'the capture ring must stop drawing once its visual age passes the effect duration',
  );
});

test('reduced motion skips the simple-look flash rings', () => {
  const { state, flight } = replaySceneWithFlight(5890);
  for (let i = 0; i < 120; i += 1) flight.step(state);
  const view = {
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
    visualTick: flight.tick,
  };
  const reduced = new FakeContext2D();
  draw(reduced, state, { ...view, reducedMotion: true });
  const withoutEffects = new FakeContext2D();
  draw(withoutEffects, state, {
    ...view,
    events: [],
    reducedMotion: true,
  });
  assert.deepEqual(
    reduced.calls,
    withoutEffects.calls,
    'reduced motion should not draw the expanding flash rings',
  );

  const normal = new FakeContext2D();
  draw(normal, state, { ...view, reducedMotion: false });
  assert.notDeepEqual(
    normal.calls,
    withoutEffects.calls,
    'normal motion still shows the live capture and death effects',
  );
});
