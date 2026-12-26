import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import { createFlight } from '../game/draw/flight.js';
import {
  createLook,
  isWebGL2Context,
  battleResolutionFor,
  marksResolutionFor,
  initialTierIndex,
  createFrameBudget,
  RESOLUTION_TIERS,
} from '../game/draw/index.js';
import { createCamera, isLastPlanetCapture } from '../game/draw/worlds.js';
import {
  buildHullMeshes,
  fillHullInstances,
  occluderFor,
} from '../game/draw/ships.js';
import {
  layoutMarks,
  hudLayout,
  sendCountFor,
  glyphWidth,
} from '../game/draw/marks.js';
import { createPage } from '../game/page.js';
import { VIEW_WIDTH, VIEW_HEIGHT } from '../game/render.js';

const PHONE_CSS_WIDTH = 568;
const PHONE_SCALE = VIEW_WIDTH / PHONE_CSS_WIDTH;

function replay(seed, ticks) {
  const state = createMatch({ seed });
  const flight = createFlight(state);
  for (let i = 0; i < ticks; i += 1) {
    step(state, autoOrders(state));
    flight.step(state);
  }
  return { state, flight };
}

function viewFor({ labelScale = 1, reducedMotion = false, look = undefined } = {}) {
  const view = { sources: [], pointer: null, target: null, touch: false, labelScale, reducedMotion };
  if (look) view.look = look;
  return view;
}

class FakeGL2 {
  constructor({ failSourceFragment = null } = {}) {
    this.VERSION = 1;
    this.VERTEX_SHADER = 2;
    this.FRAGMENT_SHADER = 3;
    this.COMPILE_STATUS = 4;
    this.LINK_STATUS = 5;
    this.ARRAY_BUFFER = 6;
    this.STATIC_DRAW = 7;
    this.DYNAMIC_DRAW = 8;
    this.FLOAT = 9;
    this.TRIANGLES = 10;
    this.TRIANGLE_STRIP = 11;
    this.ONE = 12;
    this.FUNC_ADD = 13;
    this.BLEND = 14;
    this.DEPTH_TEST = 15;
    this.CULL_FACE = 16;
    this.COLOR_BUFFER_BIT = 17;
    this.failSourceFragment = failSourceFragment;
    this.lost = false;
    this.drawArraysCalls = 0;
    this.drawInstancedCalls = 0;
    this.instancedCounts = [];
    this.programs = 0;
    this.uploadedSizes = [];
  }

  getParameter(p) {
    return p === this.VERSION ? 'WebGL 2.0 (fake)' : null;
  }
  isContextLost() {
    return this.lost;
  }
  createShader(type) {
    return { type, source: '', failed: false };
  }
  shaderSource(shader, source) {
    shader.source = source;
  }
  compileShader(shader) {
    if (this.failSourceFragment && shader.source.includes(this.failSourceFragment)) {
      shader.failed = true;
    }
  }
  getShaderParameter(shader, p) {
    return p === this.COMPILE_STATUS ? !shader.failed : true;
  }
  getShaderInfoLog() {
    return 'fake compile error';
  }
  deleteShader() {}
  createProgram() {
    this.programs += 1;
    return { shaders: [] };
  }
  attachShader(prog, shader) {
    prog.shaders.push(shader);
  }
  linkProgram() {}
  getProgramParameter() {
    return true;
  }
  getProgramInfoLog() {
    return '';
  }
  deleteProgram() {}
  useProgram() {}
  getUniformLocation(prog, name) {
    return { name };
  }
  uniform1f() {}
  uniform1i() {}
  uniform2f() {}
  uniform3f() {}
  uniform4f() {}
  uniform4fv() {}
  createBuffer() {
    return {};
  }
  bindBuffer() {}
  bufferData() {}
  bufferSubData(target, offset, data, srcOffset, length) {
    this.uploadedSizes.push(length);
  }
  createVertexArray() {
    return {};
  }
  bindVertexArray() {}
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  vertexAttribDivisor() {}
  drawArrays() {
    this.drawArraysCalls += 1;
  }
  drawArraysInstanced(mode, first, count, instances) {
    this.drawInstancedCalls += 1;
    this.instancedCounts.push(instances);
  }
  viewport() {}
  disable() {}
  enable() {}
  blendFunc() {}
  blendEquation() {}
  clearColor() {}
  clear() {}
  finish() {}
}

class Fake2DContext {
  constructor({ throwOnSetTransform = false } = {}) {
    this.calls = [];
    this.throwOnSetTransform = throwOnSetTransform;
  }
  save() {}
  restore() {}
  setTransform() {
    if (this.throwOnSetTransform) throw new Error('marks context broken');
  }
  clearRect() {
    this.calls.push('clearRect');
  }
  scale() {}
  translate() {}
  rotate() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  arc() {}
  clip() {}
  fill() {}
  stroke() {}
  fillRect() {
    this.calls.push('fillRect');
  }
  fillText() {
    this.calls.push('fillText');
  }
  setLineDash() {}
  measureText(text) {
    return { width: String(text).length * 7 };
  }
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
}

class FakeCanvas {
  constructor({ width = VIEW_WIDTH, height = VIEW_HEIGHT, gl = null, ctx2d = null } = {}) {
    this.width = width;
    this.height = height;
    this.style = {};
    this.attributes = {};
    this.listeners = new Map();
    this.rect = { left: 0, top: 0, width, height };
    this.gl = gl;
    this.ctx2d = ctx2d || new Fake2DContext();
    this.contextKinds = [];
    this.captured = [];
    this.released = [];
    this.classList = { add() {}, remove() {}, contains() { return false; } };
  }
  getContext(kind) {
    this.contextKinds.push(kind);
    if (kind === 'webgl2' && this.gl) return this.gl;
    return this.ctx2d;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(type, list.filter((entry) => entry !== handler));
  }
  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) handler(event);
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  setPointerCapture(id) {
    this.captured.push(id);
  }
  releasePointerCapture(id) {
    this.released.push(id);
  }
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.textContent = '';
    this.style = { setProperty() {} };
    this.classList = { add() {}, remove() {}, contains() { return false; } };
    this.listeners = new Map();
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  setAttribute() {}
  focus() {}
}

class FakeDocument {
  constructor(elements, { allowCreateElement = false } = {}) {
    this.elements = elements;
    this.allowCreateElement = allowCreateElement;
    this.documentElement = { style: { setProperty() {} } };
    this.listeners = new Map();
    this.hidden = false;
    this.visibilityState = 'visible';
  }
  getElementById(id) {
    return this.elements[id] || null;
  }
  querySelectorAll() {
    return [];
  }
  createElement() {
    if (!this.allowCreateElement) throw new Error('no createElement in this fake DOM');
    return new FakeCanvas();
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
}

class FakeWindow {
  constructor(search = '', { dpr = 1 } = {}) {
    this.location = { search };
    this.devicePixelRatio = dpr;
    this.listeners = new Map();
    this.nextFrameId = 1;
    this.performance = { now: () => 0 };
    this.matchMedia = (query) => ({
      matches: /prefers-reduced-motion/.test(query) ? false : false,
    });
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  requestAnimationFrame() {
    const id = this.nextFrameId;
    this.nextFrameId += 1;
    return id;
  }
  cancelAnimationFrame() {}
}

function makeLookHarness({ gl = new FakeGL2(), params = '', marksCtx = null } = {}) {
  const gameCanvas = new FakeCanvas();
  const battleCanvas = new FakeCanvas({ gl });
  const marksCanvas = new FakeCanvas({ ctx2d: marksCtx || new Fake2DContext() });
  const document = new FakeDocument({ game: gameCanvas, battle: battleCanvas, marks: marksCanvas });
  const window = new FakeWindow();
  const changes = [];
  const look = createLook({
    document,
    window,
    gameCanvas,
    battleCanvas,
    marksCanvas,
    params: new URLSearchParams(params),
    stepMode: true,
    onFallbackChange: (mode, reason) => changes.push({ mode, reason }),
  });
  return { look, gl, gameCanvas, battleCanvas, marksCanvas, document, window, changes };
}

test('WebGL2 detection rejects a 2D-like or WebGL1 context', () => {
  assert.equal(isWebGL2Context(null), false);
  assert.equal(isWebGL2Context(new Fake2DContext()), false);
  const gl = new FakeGL2();
  assert.equal(isWebGL2Context(gl), true);
  gl.getParameter = () => 'WebGL 1.0';
  assert.equal(isWebGL2Context(gl), false);
});

test('battle and marks resolutions follow the tiers, screen dots and ?dots=full', () => {
  assert.deepEqual(
    battleResolutionFor({ cssWidth: 1280, cssHeight: 720, dpr: 1 }),
    { width: 1280, height: 720 },
  );
  assert.deepEqual(
    battleResolutionFor({ cssWidth: 693, cssHeight: 390, dpr: 3 }),
    { width: 1600, height: 900 },
  );
  assert.deepEqual(
    battleResolutionFor({ cssWidth: 568, cssHeight: 320, dpr: 1 }),
    { width: 960, height: 540 },
  );
  assert.deepEqual(
    battleResolutionFor({ cssWidth: 693, cssHeight: 390, dpr: 3, dotsFull: true }),
    { width: 2079, height: 1170 },
  );
  assert.deepEqual(
    marksResolutionFor({ cssWidth: 693, cssHeight: 390, dpr: 3 }),
    { width: 2079, height: 1170 },
  );
  assert.equal(initialTierIndex(2079, 1), 0);
  assert.equal(initialTierIndex(1280, 1), 1);
  assert.equal(initialTierIndex(693, 1), 2);
  assert.equal(battleResolutionFor({ cssWidth: 1280, cssHeight: 720, tierIndex: 2 }).width, 960);
});

test('adaptive resolution drops 1600 -> 1280 -> 960 in live play, never in step mode or dots=full', () => {
  const live = createFrameBudget({ initialTier: 0, stepMode: false, dotsFull: false });
  let now = 0;
  for (let i = 0; i < 30; i += 1) {
    now += 50;
    live.observe(now);
  }
  assert.equal(live.tier, 1, 'late frames drop one tier');
  for (let i = 0; i < 30; i += 1) {
    now += 50;
    live.observe(now);
  }
  assert.equal(live.tier, 2, 'late frames drop to the lowest tier');
  for (let i = 0; i < 60; i += 1) {
    now += 50;
    live.observe(now);
  }
  assert.equal(live.tier, RESOLUTION_TIERS.length - 1, 'never drops below 960x540');

  const stepped = createFrameBudget({ initialTier: 0, stepMode: true });
  for (let i = 0; i < 100; i += 1) stepped.observe(i * 80);
  assert.equal(stepped.tier, 0, 'step mode never lowers resolution');

  const full = createFrameBudget({ initialTier: 0, stepMode: false, dotsFull: true });
  for (let i = 0; i < 100; i += 1) full.observe(i * 80);
  assert.equal(full.tier, 0, '?dots=full never lowers resolution');
});

test('createLook falls back cleanly with no canvas, a 2D context or ?look=simple', () => {
  const noCanvasDoc = new FakeDocument({});
  const noCanvas = createLook({
    document: noCanvasDoc,
    window: new FakeWindow(),
    gameCanvas: new FakeCanvas(),
    params: new URLSearchParams(''),
  });
  assert.equal(noCanvas.available, false);
  assert.equal(noCanvas.mode, 'simple');
  assert.equal(noCanvas.fallbackReason, 'no-canvas');
  assert.equal(noCanvas.draw({}), false);

  const twoD = makeLookHarness({ gl: null, params: '' });
  assert.equal(twoD.battleCanvas.getContext('webgl2'), twoD.battleCanvas.ctx2d);
  // The harness passes `gl: null`, so getContext returns the 2D context.
  assert.equal(twoD.look.available, false);
  assert.equal(twoD.look.fallbackReason, 'no-webgl2');

  const forced = makeLookHarness({ params: 'look=simple' });
  assert.equal(forced.look.available, false);
  assert.equal(forced.look.fallbackReason, 'look=simple');
  assert.equal(forced.battleCanvas.contextKinds.length, 0, 'no WebGL context is created for ?look=simple');
});

test('createLook warms every program before ready, draws, and survives context loss', () => {
  const h = makeLookHarness();
  const { state } = replay(1, 0);
  const flight = createFlight(state);
  const view = viewFor();
  assert.equal(h.look.mode, 'webgl');
  assert.equal(h.look.available, true);
  assert.ok(h.look.resolution.width <= 1600 && h.look.resolution.height <= 900);

  h.look.warm({ state, flight, view });
  assert.ok(h.gl.drawArraysCalls >= 1, 'sky pass drew');
  assert.ok(h.gl.drawInstancedCalls >= 4, 'both hull groups and both fx layers drew in warm');
  assert.ok(h.gl.instancedCounts.some((n) => n >= 1));
  assert.ok(h.gl.uploadedSizes.length > 0);

  const before = h.gl.drawInstancedCalls;
  assert.equal(h.look.draw({ state, flight, view }), true);
  assert.ok(h.gl.drawInstancedCalls > before);

  let prevented = false;
  h.battleCanvas.dispatch('webglcontextlost', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(h.look.available, false);
  assert.equal(h.look.mode, 'simple');
  assert.equal(h.changes.at(-1).reason, 'context-lost');

  h.gl.lost = false;
  h.battleCanvas.dispatch('webglcontextrestored');
  assert.equal(h.look.available, true);
  assert.equal(h.look.mode, 'webgl');
  assert.equal(h.look.draw({ state, flight, view }), true);
  assert.equal(h.changes.at(-1).mode, 'webgl');
});

test('a broken module does not blank the screen', () => {
  const gl = new FakeGL2({ failSourceFragment: 'vEngine' });
  const h = makeLookHarness({ gl });
  const { state } = replay(1, 0);
  const flight = createFlight(state);
  assert.equal(h.look.mode, 'webgl');
  assert.equal(h.look.shipRenderer, null, 'hull shader failure disables only ships');
  assert.ok(h.look.worldRenderer, 'worlds stay alive');
  assert.equal(h.look.draw({ state, flight, view: viewFor() }), true);
  assert.ok(h.gl.drawArraysCalls >= 1);

  const brokenMarks = makeLookHarness({
    marksCtx: new Fake2DContext({ throwOnSetTransform: true }),
  });
  assert.equal(brokenMarks.look.draw({ state, flight, view: viewFor() }), true);
  assert.equal(brokenMarks.look.markRenderer, null, 'marks errors disable only marks');
  assert.ok(brokenMarks.gl.drawInstancedCalls + brokenMarks.gl.drawArraysCalls > 0);
});

test('camera handles intro, look, touch, reduced motion and the last-planet lean-in', () => {
  const { state } = replay(1, 0);
  const flight = { tick: 0, events: [] };
  const camera = createCamera();
  const intro = camera.update({
    state,
    flight,
    view: viewFor(),
    tick: 0,
    reducedMotion: false,
  });
  assert.ok(intro.width < VIEW_WIDTH && intro.width > VIEW_WIDTH * 0.9, 'intro starts slightly close');
  assert.equal(intro.look, false);
  const later = camera.update({
    state,
    flight,
    view: viewFor(),
    tick: 300,
    reducedMotion: false,
  });
  assert.deepEqual(
    { x: later.x, y: later.y, width: later.width, height: later.height },
    { x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT },
  );

  const looked = camera.update({
    state,
    flight,
    view: viewFor({ look: { x: 480, y: 90, width: 320 } }),
    tick: 300,
    reducedMotion: false,
  });
  assert.deepEqual(
    { x: looked.x, y: looked.y, width: looked.width, height: looked.height, look: looked.look },
    { x: 480, y: 90, width: 320, height: 180, look: true },
  );

  const fresh = createCamera();
  const touched = fresh.update({
    state,
    flight,
    view: { ...viewFor(), touch: true },
    tick: 0,
    reducedMotion: false,
  });
  assert.equal(touched.width, VIEW_WIDTH, 'a touch ends the intro camera move at once');

  const calm = createCamera();
  const reduced = calm.update({
    state,
    flight,
    view: viewFor({ reducedMotion: true }),
    tick: 0,
    reducedMotion: true,
  });
  assert.equal(reduced.width, VIEW_WIDTH, 'reduced motion has no zoom');

  const won = createMatch({ seed: 1 });
  for (const planet of won.planets) planet.owner = 0;
  won.fleets = [];
  const capture = { type: 'capture', planet: 8, previousOwner: 1, newOwner: 0, tick: 100 };
  won.events = [capture];
  assert.equal(winner(won).side, 0);
  assert.equal(isLastPlanetCapture(won, capture), true);
  const endFlight = { tick: 220, events: [capture] };
  const endCam = createCamera();
  const leaned = endCam.update({
    state: won,
    flight: endFlight,
    view: viewFor(),
    tick: 220,
    reducedMotion: false,
  });
  assert.ok(leaned.width < VIEW_WIDTH, 'the end leans in toward the last planet');
  assert.ok(leaned.x >= 0 && leaned.y >= 0);
  assert.ok(leaned.x + leaned.width <= VIEW_WIDTH + 1e-6);
  assert.ok(leaned.y + leaned.height <= VIEW_HEIGHT + 1e-6);

  const calmEnd = createCamera().update({
    state: won,
    flight: endFlight,
    view: viewFor({ reducedMotion: true }),
    tick: 220,
    reducedMotion: true,
  });
  assert.equal(calmEnd.width, VIEW_WIDTH, 'reduced motion removes the end zoom');
});

test('hull meshes are 20-26 long, at most 13 wide, and side 1 has a gap', () => {
  const { blue, red } = buildHullMeshes();
  for (const [name, built] of [['side 0', blue], ['side 1', red]]) {
    assert.ok(built.bounds.length >= 20 && built.bounds.length <= 26, `${name} length`);
    assert.ok(built.bounds.width <= 13, `${name} width`);
    assert.ok(built.engines.length === 2, `${name} has two engines`);
    assert.equal(built.mesh.length % 9, 0);
  }
  let redMid = 0;
  let redTop = 0;
  let redBottom = 0;
  for (let i = 0; i < red.mesh.length; i += 9) {
    const y = red.mesh[i + 1];
    if (Math.abs(y) < 1.2) redMid += 1;
    if (y > 1.2) redTop += 1;
    if (y < -1.2) redBottom += 1;
  }
  assert.equal(redMid, 0, 'side 1 must keep an open gap down the middle');
  assert.ok(redTop > 0 && redBottom > 0, 'side 1 has two hulls side by side');
  let blueCentre = 0;
  for (let i = 0; i < blue.mesh.length; i += 9) {
    if (Math.abs(blue.mesh[i + 1]) < 0.5) blueCentre += 1;
  }
  assert.ok(blueCentre > 0, 'side 0 is one slim hull');
});

test('hull group counts reset every frame and orbiting-behind bodies carry an occluder', () => {
  const source = readFileSync(new URL('../game/draw/ships.js', import.meta.url), 'utf8');
  const fnStart = source.indexOf('export function fillHullInstances');
  assert.ok(fnStart >= 0);
  const fnHead = source.slice(fnStart, fnStart + 260);
  assert.ok(
    fnHead.includes('hulls.blue.count = 0;') && fnHead.includes('hulls.red.count = 0;'),
    'fillHullInstances must reset both hull group counts at the top of every frame',
  );

  const makeHulls = () => ({
    blue: { count: 0, data: new Float32Array(8 * 8) },
    red: { count: 0, data: new Float32Array(8 * 8) },
  });
  const planets = { index: new Map([[5, 0]]) };
  const bodies = [
    {
      id: 1,
      owner: 0,
      weight: 5,
      state: 'orbit',
      orbitPlanet: 5,
      z: -0.4,
      x: 10,
      y: 20,
      heading: 0.3,
      scale: 1,
      engine: 0.5,
      canvasCenter: { x: 100, y: 120 },
    },
    {
      id: 2,
      owner: 1,
      weight: 1,
      state: 'cruise',
      orbitPlanet: null,
      z: 0,
      x: 50,
      y: 60,
      heading: 1,
      scale: 1,
      engine: 0.9,
      canvasCenter: { x: 200, y: 220 },
    },
    {
      id: 3,
      owner: 0,
      weight: 0,
      state: 'wreck',
      orbitPlanet: 5,
      z: -0.8,
      canvasCenter: { x: 1, y: 1 },
    },
  ];
  const hulls = makeHulls();
  const first = fillHullInstances(hulls, bodies, planets);
  assert.deepEqual(first, { blue: 1, red: 1 }, 'weighted bodies stay one hull; wrecks are skipped');
  const second = fillHullInstances(hulls, bodies, planets);
  assert.deepEqual(second, { blue: 1, red: 1 }, 'a second frame must not accumulate old ships');
  assert.equal(hulls.blue.data[4], 1, 'behind-planet body is occluded by its world');
  assert.equal(hulls.red.data[4], 0, 'a flying body is not occluded');

  assert.equal(
    occluderFor({ state: 'orbit', orbitPlanet: 5, z: -0.2 }, planets.index),
    1,
  );
  assert.equal(
    occluderFor({ state: 'orbit', orbitPlanet: 5, z: 0.2 }, planets.index),
    0,
  );
  assert.equal(
    occluderFor({ state: 'cruise', orbitPlanet: 5, z: -0.2 }, planets.index),
    0,
  );
});

function rectsOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function assertLayoutClear(layout, labelScale, { hideHud = false } = {}) {
  const rects = layout.placements.map((item) => item.rect);
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    assert.ok(rect.minX >= 0 && rect.minY >= 0, `badge ${i} stays on canvas`);
    assert.ok(rect.maxX <= VIEW_WIDTH && rect.maxY <= VIEW_HEIGHT, `badge ${i} stays on canvas`);
    for (let j = i + 1; j < rects.length; j += 1) {
      assert.equal(
        rectsOverlap(rect, rects[j]),
        false,
        `badges ${i} and ${j} must not overlap at scale ${labelScale}`,
      );
    }
    for (const info of layout.planets.list) {
      const world = {
        minX: info.center.x - info.radius,
        maxX: info.center.x + info.radius,
        minY: info.center.y - info.radius,
        maxY: info.center.y + info.radius,
      };
      assert.equal(
        rectsOverlap(rect, world),
        false,
        'a count badge must not sit on a world',
      );
    }
  }
  for (const item of layout.placements) {
    const needed = item.paddingX * 2 + item.markerRadius * 2 + item.markerGap + item.textWidth;
    assert.ok(item.width + 1e-6 >= needed, 'badge is wide enough for its marker and number');
    const cssHeight = item.height * (PHONE_CSS_WIDTH / VIEW_WIDTH);
    if (labelScale === 1) {
      assert.ok(item.height >= 26, 'count badge is at least 26 logical pixels tall');
    }
    if (labelScale >= PHONE_SCALE - 0.01) {
      assert.ok(cssHeight >= 26, 'count badge stays at least 26 CSS pixels on a phone');
    }
  }
  void hideHud;
}

test('marks layouts never overlap at desktop, phone and max label scale', () => {
  const scenes = [
    { ...replay(1, 0), name: 'opening' },
    { ...replay(1, 4627), name: 'battle' },
    { ...replay(1, 3570), name: 'close-fight' },
    { ...replay(1, 3960), name: 'crowd' },
  ];
  for (const { state, flight } of scenes) {
    for (const labelScale of [1, PHONE_SCALE, 2.5]) {
      const layout = layoutMarks({ state, flight, view: viewFor({ labelScale }), labelScale });
      assertLayoutClear(layout, labelScale);
      const hud = hudLayout(state, labelScale);
      for (let i = 0; i < hud.rects.length; i += 1) {
        const rect = hud.rects[i];
        assert.ok(rect.minX >= 0 && rect.maxX <= VIEW_WIDTH && rect.minY >= 0 && rect.maxY <= VIEW_HEIGHT);
        for (let j = i + 1; j < hud.rects.length; j += 1) {
          assert.equal(rectsOverlap(rect, hud.rects[j]), false, 'score strip sections do not overlap');
        }
      }
      assert.ok(hud.leadText.length > 0);
      for (const item of layout.placements) {
        for (const rect of hud.rects) {
          assert.equal(
            rectsOverlap(item.rect, rect),
            false,
            'badges must avoid the score strip',
          );
        }
      }
    }
  }
});

test('explicit close-ups keep only marks anchored inside the view', () => {
  const { state, flight } = replay(1, 3570);
  const cam = { x: 890, y: 430, width: 320, height: 180, zoomed: true, look: true };
  const layout = layoutMarks({
    state,
    flight,
    view: viewFor({ look: { x: 890, y: 430, width: 320 } }),
    labelScale: 1,
    hideHud: true,
    camera: cam,
  });
  assert.ok(layout.placements.length > 0, 'visible planets keep their badges');
  for (const item of layout.placements) {
    assert.ok(item.anchor.x >= cam.x && item.anchor.x <= cam.x + cam.width);
    assert.ok(item.anchor.y >= cam.y && item.anchor.y <= cam.y + cam.height);
    assert.ok(item.rect.minX >= cam.x && item.rect.minY >= cam.y, 'close-up badge stays inside view');
    assert.ok(
      item.rect.maxX <= cam.x + cam.width && item.rect.maxY <= cam.y + cam.height,
      'close-up badge stays inside view',
    );
  }
  for (let i = 0; i < layout.placements.length; i += 1) {
    for (let j = i + 1; j < layout.placements.length; j += 1) {
      assert.equal(
        rectsOverlap(layout.placements[i].rect, layout.placements[j].rect),
        false,
        'close-up badges do not overlap',
      );
    }
  }
  assert.ok(layout.planetsById.has(8), 'the focused world keeps its count badge');
});

test('drag send counts match the rules and glyph widths are deterministic', () => {
  const { state } = replay(1, 0);
  const expected = state.fleets
    .filter((fleet) => fleet.planet === 0 && fleet.owner === 0 && fleet.count > 0)
    .reduce((sum, fleet) => sum + Math.max(1, Math.floor(fleet.count * 0.5)), 0);
  assert.ok(expected > 0);
  assert.equal(sendCountFor(state, 0), expected);
  assert.equal(sendCountFor(state, 3), 0, 'neutral worlds send nothing');
  assert.ok(glyphWidth('12', 18) > glyphWidth('1', 18));
  assert.ok(glyphWidth('YOU', 16) > 0);
});

function makePageHarness(search, { gl = new FakeGL2() } = {}) {
  const game = new FakeCanvas();
  const battle = new FakeCanvas({ gl });
  const marks = new FakeCanvas();
  const elements = {
    game,
    battle,
    marks,
    'start-overlay': new FakeElement('start-overlay'),
    'end-overlay': new FakeElement('end-overlay'),
    'end-title': new FakeElement('end-title'),
    'end-reason': new FakeElement('end-reason'),
    play: new FakeElement('play'),
    'play-again': new FakeElement('play-again'),
  };
  const document = new FakeDocument(elements);
  const window = new FakeWindow(search);
  const page = createPage({ document, window });
  return { page, window, document, game, battle, marks };
}

test('page draws WebGL and leaves #game untouched; ?look=simple draws the simple look', () => {
  const webgl = makePageHarness('?scene=opening&seed=1&step=1');
  assert.equal(webgl.window.fleets.ready, true);
  assert.ok(webgl.battle.contextKinds.includes('webgl2'));
  assert.equal(webgl.game.ctx2d.calls.filter((name) => name === 'fillRect').length, 0);
  assert.ok(webgl.game.ctx2d.calls.includes('clearRect') || webgl.game.ctx2d.calls.length === 0);
  assert.deepEqual(webgl.window.fleets.look(480, 90, 320), { x: 480, y: 90, width: 320 });
  assert.equal(webgl.page.view.bodies.length > 0, true);
  assert.equal(webgl.window.fleets.advance(2), 2);
  assert.deepEqual(webgl.page.view.look, { x: 480, y: 90, width: 320 });
  webgl.window.fleets.look(0, 0, 0);
  webgl.window.fleets.advance(0);
  assert.equal(webgl.page.view.look, undefined);

  const simple = makePageHarness('?scene=opening&seed=1&step=1&look=simple');
  assert.equal(simple.battle.contextKinds.includes('webgl2'), false);
  assert.ok(simple.game.ctx2d.calls.includes('fillRect'), 'simple look draws on #game');
  assert.deepEqual(simple.window.fleets.look(480, 90, 320), { x: 480, y: 90, width: 320 });

  const noWebgl = makePageHarness('?scene=opening&seed=1&step=1', { gl: null });
  assert.ok(noWebgl.game.ctx2d.calls.includes('fillRect'), 'missing WebGL falls back to simple look');
  assert.equal(noWebgl.window.fleets.ready, true);
});
