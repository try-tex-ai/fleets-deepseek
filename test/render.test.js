import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  createMatch,
  step,
  winner,
  raiseShield,
  SHIELD_TICKS,
  SHIELD_RECHARGE_TICKS,
  SHIELD_MAX_CHARGES,
} from '../game/rules/world.js';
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

function pointToShapeGap(px, py, shape) {
  const nx = Math.max(shape.minX, Math.min(px, shape.maxX));
  const ny = Math.max(shape.minY, Math.min(py, shape.maxY));
  return Math.hypot(px - nx, py - ny);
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

const SHIELD_RIM = '#63ccff';
const SHIELD_CORE = '#e6faff';
const SHIELD_GLOW = '#2b9fe0';
const SHIELD_REFUSE = '#ff7a5c';
const SHIELD_REFUSE_LIGHT = '#ffd6ad';
const SHIELD_CLOCK_FILL = 'rgba(4, 18, 30, 0.95)';

function shieldScene(ticks = 2490) {
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < ticks; i += 1) {
    step(state, autoOrders(state));
    if (state.tick === 2370) raiseShield(state, 2);
  }
  return state;
}

function fallbackShieldGeometry(state, planetId, labelScale = 1) {
  const scale = boardScale(state);
  const planet = state.planets.find((candidate) => candidate.id === planetId);
  const radius = planet.radius * scale;
  const ringScale = Math.min(1.65, Math.max(1, Math.sqrt(labelScale)));
  return {
    planet,
    center: worldToCanvas(state, planet.x, planet.y),
    ringScale,
    radius: radius + 50 * ringScale,
  };
}

function strokeRecords(calls) {
  const out = [];
  let strokeStyle = '';
  let lineWidth = 1;
  let globalAlpha = 1;
  let lastArc = null;
  let lastMove = null;
  let segments = [];
  for (const call of calls) {
    if (call.startsWith('set strokeStyle(')) {
      strokeStyle = call.slice(call.indexOf('(') + 1, -1);
    } else if (call.startsWith('set lineWidth(')) {
      lineWidth = Number(call.slice(call.indexOf('(') + 1, -1));
    } else if (call.startsWith('set globalAlpha(')) {
      globalAlpha = Number(call.slice(call.indexOf('(') + 1, -1));
    } else if (call.startsWith('arc(')) {
      const [x, y, r, start, end] = call
        .slice(call.indexOf('(') + 1, -1)
        .split(',')
        .map(Number);
      lastArc = { kind: 'arc', x, y, r, start, end };
    } else if (call.startsWith('moveTo(')) {
      const [x, y] = call
        .slice(call.indexOf('(') + 1, -1)
        .split(',')
        .map(Number);
      lastMove = { x, y };
    } else if (call.startsWith('lineTo(')) {
      const [x, y] = call
        .slice(call.indexOf('(') + 1, -1)
        .split(',')
        .map(Number);
      if (lastMove) {
        segments.push({ kind: 'segment', from: lastMove, to: { x, y } });
        lastMove = { x, y };
      }
    } else if (call === 'beginPath()') {
      lastArc = null;
      lastMove = null;
      segments = [];
    } else if (call === 'stroke()') {
      if (lastArc) out.push({ ...lastArc, strokeStyle, lineWidth, globalAlpha });
      for (const segment of segments) {
        out.push({ ...segment, strokeStyle, lineWidth, globalAlpha });
      }
      lastArc = null;
      segments = [];
    }
  }
  return out;
}

test('simple fallback draws a raised shield, its seconds readout and paced hit reaction', () => {
  const state = shieldScene(2490);
  const shield = fallbackShieldGeometry(state, 2, 1);
  const ctx = new FakeContext2D();
  draw(ctx, state, { labelScale: 1 });
  const strokes = strokeRecords(ctx.calls);
  const atRing = strokes.filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shield.center.x) < 0.01 &&
      Math.abs(stroke.y - shield.center.y) < 0.01 &&
      Math.abs(stroke.r - shield.radius) < 0.01,
  );
  assert.ok(atRing.length >= 4, 'the raised shield is a layered bubble');
  const ratio = state.planets[2].shieldTicks / SHIELD_TICKS;
  assert.ok(ratio > 0.8 && ratio < 0.9, 'the scene opens with most of the shield left');
  assert.ok(
    atRing.some(
      (stroke) =>
        Math.abs(stroke.start + Math.PI / 2) < 1e-5 &&
        Math.abs(stroke.end - stroke.start - Math.PI * 2 * ratio) < 1e-3 &&
        stroke.strokeStyle === SHIELD_CORE,
    ),
    'the duration arc matches shieldTicks',
  );
  assert.ok(
    atRing.some((stroke) => stroke.strokeStyle === SHIELD_RIM),
    'the bubble rim is drawn in the cool shield colour',
  );
  assert.ok(
    ctx.calls.some((call) => call.startsWith('fillText(13s,')),
    'the seconds left are written by the planet',
  );

  const shorter = structuredClone(state);
  shorter.planets[2].shieldTicks = 300;
  const shortCtx = new FakeContext2D();
  draw(shortCtx, shorter, { labelScale: 1 });
  assert.ok(shortCtx.calls.some((call) => call.startsWith('fillText(5s,')));
  const shortArc = strokeRecords(shortCtx.calls).filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shield.center.x) < 0.01 &&
      Math.abs(stroke.y - shield.center.y) < 0.01 &&
      Math.abs(stroke.r - shield.radius) < 0.01 &&
      Math.abs(stroke.start + Math.PI / 2) < 1e-5 &&
      Math.abs(stroke.end - stroke.start - Math.PI * 2 * (300 / SHIELD_TICKS)) < 1e-3,
  );
  assert.ok(shortArc.length > 0, 'a shorter shield leaves a shorter duration arc');

  const busy = structuredClone(state);
  busy.events = [];
  for (let tick = 2370; tick <= 2490; tick += 1) {
    busy.events.push({ type: 'shieldHit', planet: 2, owner: 0, tick });
  }
  const busyCtx = new FakeContext2D();
  draw(busyCtx, busy, { labelScale: 1 });
  const ripples = strokeRecords(busyCtx.calls).filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shield.center.x) < 0.01 &&
      Math.abs(stroke.y - shield.center.y) < 0.01 &&
      stroke.r > shield.radius + 0.01,
  );
  assert.ok(ripples.length >= 1 && ripples.length <= 1, 'one paced impact ripple, never a stack');

  const again = new FakeContext2D();
  draw(again, state, { labelScale: 1 });
  assert.deepEqual(again.calls, ctx.calls, 'the simple shield draw is deterministic');

  const quietState = structuredClone(state);
  quietState.events = quietState.events.filter(
    (event) => event.type !== 'shieldHit',
  );
  const quietCtx = new FakeContext2D();
  draw(quietCtx, quietState, { labelScale: 1 });
  const quietStrokes = strokeRecords(quietCtx.calls);
  const ringStrokes = (records, style) =>
    records.filter(
      (stroke) =>
        stroke.kind === 'arc' &&
        Math.abs(stroke.x - shield.center.x) < 0.01 &&
        Math.abs(stroke.y - shield.center.y) < 0.01 &&
        Math.abs(stroke.r - shield.radius) < 0.01 &&
        stroke.strokeStyle === style,
    );
  const hitHalo = ringStrokes(strokes, SHIELD_GLOW)[0];
  const quietHalo = ringStrokes(quietStrokes, SHIELD_GLOW)[0];
  assert.ok(hitHalo && quietHalo);
  assert.ok(
    hitHalo.lineWidth > quietHalo.lineWidth * 1.5,
    'the simple shield halo swells on a hit',
  );
  assert.ok(
    hitHalo.globalAlpha > quietHalo.globalAlpha + 0.25,
    'the simple shield halo brightens on a hit',
  );
  const innerRadius = shield.radius - 4.4 * shield.ringScale;
  const innerFlash = (records) =>
    records.filter(
      (stroke) =>
        stroke.kind === 'arc' &&
        Math.abs(stroke.x - shield.center.x) < 0.01 &&
        Math.abs(stroke.y - shield.center.y) < 0.01 &&
        Math.abs(stroke.r - innerRadius) < 0.01 &&
        stroke.strokeStyle === SHIELD_CORE &&
        Math.abs(stroke.start) < 1e-6 &&
        Math.abs(stroke.end - Math.PI * 2) < 1e-4 &&
        stroke.globalAlpha > 0.5,
    );
  assert.ok(
    innerFlash(strokes).length >= 1,
    'a hit flashes the whole inner shell of the simple bubble',
  );
  assert.equal(
    innerFlash(quietStrokes).length,
    0,
    'no whole-bubble flash draws without a hit',
  );

  const sparkArc = strokes.find(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shield.center.x) < 0.01 &&
      Math.abs(stroke.y - shield.center.y) < 0.01 &&
      Math.abs(stroke.r - shield.radius) < 0.01 &&
      stroke.strokeStyle === '#ffffff' &&
      stroke.end - stroke.start < Math.PI,
  );
  assert.ok(sparkArc, 'the simple shield draws a bright impact arc');

  const pillCtx = new GeometryContext2D();
  draw(pillCtx, state, { labelScale: 1.4 });
  const pills = pillCtx.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === BADGE_FILL,
  );
  assert.ok(
    pills.length >= state.planets.length,
    'planet counts draw as fleet-style pills',
  );
  const clocks = pillCtx.shapes.filter(
    (shape) => shape.kind === 'fill' && shape.style === SHIELD_CLOCK_FILL,
  );
  assert.equal(clocks.length, 1, 'the shield timer draws its own clock capsule');
  const clockShape = clocks[0];
  assert.equal(
    pills.some((pill) => shapesOverlap(pill, clockShape)),
    false,
    'no planet count pill overlaps the shield clock capsule',
  );
  const bankShape = pillCtx.shapes.find(
    (shape) => shape.kind === 'fill' && shape.style === 'rgba(3, 8, 16, 0.86)',
  );
  assert.ok(bankShape, 'the fallback shield bank draws its backdrop');
  for (const pill of [...pills, clockShape]) {
    assert.equal(
      shapesOverlap(pill, bankShape),
      false,
      'count pills and the clock capsule stay clear of the shield bank',
    );
  }
  const shieldAtPhone = fallbackShieldGeometry(state, 2, 1.4);
  const clockDistance = Math.hypot(
    clockShape.cx - shieldAtPhone.center.x,
    clockShape.cy - shieldAtPhone.center.y,
  );
  const clockAngle = Math.atan2(
    clockShape.cy - shieldAtPhone.center.y,
    clockShape.cx - shieldAtPhone.center.x,
  );
  assert.ok(
    clockDistance > shieldAtPhone.radius &&
      clockDistance < shieldAtPhone.radius + 60 * 1.4 &&
      Math.abs(clockAngle - Math.PI / 4) < 0.15,
    'the shield clock stays attached to the bubble at its own lower-right anchor',
  );
  const clockCtx = new FakeContext2D();
  draw(clockCtx, state, { labelScale: 1.4 });
  const clockStrokes = strokeRecords(clockCtx.calls);
  const phoneSparkArc = clockStrokes.find(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shieldAtPhone.center.x) < 0.01 &&
      Math.abs(stroke.y - shieldAtPhone.center.y) < 0.01 &&
      Math.abs(stroke.r - shieldAtPhone.radius) < 0.01 &&
      stroke.strokeStyle === '#ffffff' &&
      stroke.end - stroke.start < Math.PI,
  );
  assert.ok(phoneSparkArc, 'the phone shield draws a bright impact arc');
  const phoneSparkBearing = (phoneSparkArc.start + phoneSparkArc.end) / 2;
  const phoneSparkX =
    shieldAtPhone.center.x + Math.cos(phoneSparkBearing) * shieldAtPhone.radius;
  const phoneSparkY =
    shieldAtPhone.center.y + Math.sin(phoneSparkBearing) * shieldAtPhone.radius;
  for (const shape of [...pills, ...clocks]) {
    assert.ok(
      pointToShapeGap(phoneSparkX, phoneSparkY, shape) > 6,
      'the simple impact spark clears every count pill and the shield clock',
    );
  }

  const iconRadius = 5.6 * 1.4;
  const iconX = clockShape.minX + 6 * 1.4 + iconRadius;
  const iconStyles = clockStrokes
    .filter(
      (stroke) =>
        stroke.kind === 'arc' &&
        Math.abs(stroke.x - iconX) < 0.01 &&
        Math.abs(stroke.y - clockShape.cy) < 0.01 &&
        Math.abs(stroke.r - iconRadius) < 0.01,
    )
    .map((stroke) => stroke.strokeStyle);
  assert.ok(
    iconStyles.includes(SHIELD_RIM) && iconStyles.includes(SHIELD_CORE),
    'the fallback shield timer carries a clock face',
  );
  const phoneBubble = shieldAtPhone.center.x +
    Math.cos(Math.PI / 4) * shieldAtPhone.radius;
  const phoneBubbleY =
    shieldAtPhone.center.y + Math.sin(Math.PI / 4) * shieldAtPhone.radius;
  assert.ok(
    clockStrokes.some(
      (stroke) =>
        stroke.kind === 'segment' &&
        stroke.strokeStyle === SHIELD_RIM &&
        Math.min(
          Math.hypot(stroke.from.x - phoneBubble, stroke.from.y - phoneBubbleY),
          Math.hypot(stroke.to.x - phoneBubble, stroke.to.y - phoneBubbleY),
        ) < 0.5,
    ),
    'a stem joins the fallback clock capsule to the bubble rim',
  );

  const calmA = new FakeContext2D();
  const calmB = new FakeContext2D();
  const calmQuiet = new FakeContext2D();
  draw(calmA, state, { labelScale: 1, reducedMotion: true });
  draw(calmB, state, { labelScale: 1, reducedMotion: true, visualTick: 2510 });
  draw(calmQuiet, quietState, { labelScale: 1, reducedMotion: true });
  assert.deepEqual(calmB.calls, calmA.calls, 'reduced motion keeps the hit calm and still');
  assert.notDeepEqual(
    calmA.calls,
    calmQuiet.calls,
    'reduced motion still shows a steady hit acknowledgement',
  );
  const calmStrokes = strokeRecords(calmA.calls);
  const calmHalo = ringStrokes(calmStrokes, SHIELD_GLOW)[0];
  const quietCalmHalo = ringStrokes(
    strokeRecords(calmQuiet.calls),
    SHIELD_GLOW,
  )[0];
  assert.ok(calmHalo && quietCalmHalo);
  assert.ok(
    calmHalo.lineWidth > quietCalmHalo.lineWidth &&
      calmHalo.globalAlpha > quietCalmHalo.globalAlpha + 0.1,
    'reduced motion keeps a steadier halo without pulsing',
  );
  const calmFlare = calmStrokes.filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - shield.center.x) < 0.01 &&
      Math.abs(stroke.y - shield.center.y) < 0.01 &&
      Math.abs(stroke.r - shield.radius) < 0.01 &&
      stroke.strokeStyle === SHIELD_CORE &&
      Math.abs(stroke.end - stroke.start - 0.84) < 1e-3,
  );
  assert.ok(calmFlare.length >= 1, 'reduced motion keeps one steady flare');
  for (const flare of calmFlare) {
    assert.ok(
      flare.globalAlpha >= 0.55 && flare.globalAlpha <= 0.9,
      'the reduced-motion flare is strong but calm',
    );
  }
  assert.equal(
    calmStrokes.filter(
      (stroke) =>
        stroke.kind === 'arc' &&
        Math.abs(stroke.x - shield.center.x) < 0.01 &&
        Math.abs(stroke.y - shield.center.y) < 0.01 &&
        stroke.r > shield.radius + 0.01,
    ).length,
    0,
    'reduced motion drops the expanding impact ring',
  );
});

test('simple fallback draws the hold arc, thickens for touch, and refuses a full hold', () => {
  const state = createMatch({ seed: 1 });
  const shield = fallbackShieldGeometry(state, 2, 1);
  const { center, radius } = shield;
  const boundary = -Math.PI / 2;

  const mouse = new FakeContext2D();
  draw(mouse, state, {
    labelScale: 1,
    hold: { planetId: 2, progress: 0.5, canRaise: true },
  });
  const mouseStrokes = strokeRecords(mouse.calls);
  const progress = mouseStrokes.filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - center.x) < 0.01 &&
      Math.abs(stroke.y - center.y) < 0.01 &&
      Math.abs(stroke.r - radius) < 0.01 &&
      Math.abs(stroke.start - boundary) < 1e-5 &&
      Math.abs(stroke.end - (boundary + Math.PI)) < 1e-3,
  );
  assert.ok(
    progress.some((stroke) => stroke.strokeStyle === SHIELD_CORE),
    'the hold arc follows progress in the success colour',
  );
  const coreWidth = Math.max(
    ...progress
      .filter((stroke) => stroke.strokeStyle === SHIELD_CORE)
      .map((stroke) => stroke.lineWidth),
  );
  assert.ok(coreWidth > 0);

  const touch = new FakeContext2D();
  draw(touch, state, {
    labelScale: 1,
    touch: true,
    hold: { planetId: 2, progress: 0.5, canRaise: true },
  });
  const touchWidth = Math.max(
    ...strokeRecords(touch.calls)
      .filter(
        (stroke) =>
          stroke.kind === 'arc' &&
          Math.abs(stroke.x - center.x) < 0.01 &&
          Math.abs(stroke.y - center.y) < 0.01 &&
          Math.abs(stroke.r - radius) < 0.01 &&
          Math.abs(stroke.start - boundary) < 1e-5 &&
          Math.abs(stroke.end - (boundary + Math.PI)) < 1e-3 &&
          stroke.strokeStyle === SHIELD_CORE,
      )
      .map((stroke) => stroke.lineWidth),
  );
  assert.ok(touchWidth > coreWidth * 1.25, 'the touch hold ring is thicker');

  const refused = new FakeContext2D();
  draw(refused, state, {
    labelScale: 1,
    hold: { planetId: 2, progress: 1, canRaise: false },
  });
  const refusedStrokes = strokeRecords(refused.calls);
  const ringRefusals = refusedStrokes.filter(
    (stroke) =>
      stroke.kind === 'arc' &&
      Math.abs(stroke.x - center.x) < 0.01 &&
      Math.abs(stroke.y - center.y) < 0.01 &&
      Math.abs(stroke.r - radius) < 0.01,
  );
  assert.ok(
    ringRefusals.some((stroke) => stroke.strokeStyle === SHIELD_REFUSE),
    'refusal draws a warm broken ring',
  );
  assert.ok(
    ringRefusals.every((stroke) => stroke.strokeStyle !== SHIELD_CORE),
    'a refused hold never uses the success colour',
  );
  assert.ok(
    ringRefusals.filter((stroke) => stroke.strokeStyle === SHIELD_REFUSE).length >= 8,
    'the refusal ring is broken into segments',
  );
  const arms = refusedStrokes.filter(
    (stroke) =>
      stroke.kind === 'segment' && stroke.strokeStyle === SHIELD_REFUSE_LIGHT,
  );
  assert.ok(
    arms.some(
      (arm) =>
        Math.abs(arm.to.x - arm.from.x - (arm.to.y - arm.from.y)) < 1e-4,
    ),
    'a refused full hold draws one diagonal arm of a cross',
  );
  assert.ok(
    arms.some(
      (arm) =>
        Math.abs(arm.to.x - arm.from.x + (arm.to.y - arm.from.y)) < 1e-4,
    ),
    'a refused full hold draws the crossing arm',
  );
  const crossArm = arms.find(
    (arm) => Math.abs(arm.to.x - arm.from.x - (arm.to.y - arm.from.y)) < 1e-4,
  );
  assert.ok(
    Math.abs((crossArm.from.y + crossArm.to.y) / 2 - (center.y - radius)) < 4,
    'the refusal cross sits on the top of the ring',
  );
});

test('simple fallback shield bank shows charges and recharge and hides in a look', () => {
  const state = shieldScene(2490);
  const ctx = new FakeContext2D();
  draw(ctx, state, { labelScale: 1 });
  assert.ok(
    ctx.calls.some((call) => call.startsWith('fillText(SHIELD,')),
    'the bank names itself',
  );
  const geo = new GeometryContext2D();
  draw(geo, state, { labelScale: 1 });
  const bankArea = (shape) => shape.maxX < 220 && shape.maxY < 120;
  const bankCores = geo.shapes.filter(
    (shape) =>
      shape.kind === 'fill' && shape.style === SHIELD_CORE && bankArea(shape),
  );
  assert.equal(bankCores.length, state.shieldBank[0].charges, 'one bright pip per charge');
  const partials = geo.shapes.filter(
    (shape) =>
      shape.kind === 'fill' && shape.style === SHIELD_RIM && bankArea(shape),
  );
  assert.equal(partials.length, 1, 'the next charge shows one partial fill');
  const expected =
    state.shieldBank[0].rechargeTicks / SHIELD_RECHARGE_TICKS;
  const pipR = 7.2;
  const fillHeight = partials[0].maxY - partials[0].minY;
  assert.ok(
    Math.abs(fillHeight - pipR * 1.24 * expected) < 0.8,
    'the partial pip fill follows rechargeTicks',
  );

  const full = structuredClone(state);
  full.shieldBank[0] = { charges: SHIELD_MAX_CHARGES, rechargeTicks: 0 };
  const fullGeo = new GeometryContext2D();
  draw(fullGeo, full, { labelScale: 1 });
  const fullCores = fullGeo.shapes.filter(
    (shape) =>
      shape.kind === 'fill' && shape.style === SHIELD_CORE && bankArea(shape),
  );
  assert.equal(fullCores.length, SHIELD_MAX_CHARGES, 'three charges show three full pips');
  const fullPartials = fullGeo.shapes.filter(
    (shape) =>
      shape.kind === 'fill' &&
      shape.style === SHIELD_RIM &&
      bankArea(shape) &&
      shape.maxY > shape.minY + 1,
  );
  assert.equal(fullPartials.length, 0, 'no recharge fill shows at three charges');

  const look = new FakeContext2D();
  draw(look, state, { labelScale: 1, look: { x: 250, y: 200, width: 400 } });
  assert.equal(
    look.calls.some((call) => call.startsWith('fillText(SHIELD,')),
    false,
    'the shield bank hides in a close-up look',
  );
  const shield = fallbackShieldGeometry(state, 2, 1);
  assert.ok(
    strokeRecords(look.calls).some(
      (stroke) =>
        stroke.kind === 'arc' &&
        Math.abs(stroke.x - shield.center.x) < 0.01 &&
        Math.abs(stroke.y - shield.center.y) < 0.01 &&
        Math.abs(stroke.r - shield.radius) < 0.01 &&
        stroke.strokeStyle === SHIELD_CORE,
    ),
    'the raised shield still draws in the look',
  );
});

test('idle or absent shield fields leave every simple-look drawing call unchanged', () => {
  const base = createMatch({ seed: 1 });
  const stripped = structuredClone(base);
  delete stripped.shieldBank;
  for (const planet of stripped.planets) delete planet.shieldTicks;
  for (const view of [
    {},
    { labelScale: 1.4 },
    { labelScale: 1.4, touch: true },
    { labelScale: 1, hold: null },
  ]) {
    const withFields = new FakeContext2D();
    const withoutFields = new FakeContext2D();
    draw(withFields, base, view);
    draw(withoutFields, stripped, view);
    assert.deepEqual(
      withoutFields.calls,
      withFields.calls,
      `idle shield fields must not add drawing calls (${JSON.stringify(view)})`,
    );
  }

  const { state, flight } = replaySceneWithFlight(4270);
  const strippedBody = structuredClone(state);
  delete strippedBody.shieldBank;
  for (const planet of strippedBody.planets) delete planet.shieldTicks;
  const bodyView = {
    bodies: flight.bodies,
    shots: flight.shots,
    events: flight.events,
    visualTick: flight.tick,
    labelScale: 1.4,
  };
  const withBody = new FakeContext2D();
  const withoutBody = new FakeContext2D();
  draw(withBody, state, bodyView);
  draw(withoutBody, strippedBody, bodyView);
  assert.deepEqual(
    withoutBody.calls,
    withBody.calls,
    'body drawing is unchanged while no shield is up or held',
  );
});
