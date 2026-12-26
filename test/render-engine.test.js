import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch, step } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import { createFlight } from '../game/draw/flight.js';
import { createLook, MAX_DRAW_CALLS } from '../game/draw/index.js';
import { createPage } from '../game/page.js';
import { VIEW_WIDTH, VIEW_HEIGHT } from '../game/render.js';

class FakeGL2 {
  constructor({ failAll = false } = {}) {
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
    this.failAll = failAll;
    this.lost = false;
    this.drawCalls = 0;
    this.uniforms = [];
  }
  getParameter(p) {
    return p === this.VERSION ? 'WebGL 2.0 (fake)' : null;
  }
  isContextLost() {
    return this.lost;
  }
  createShader(type) {
    return { type, failed: this.failAll };
  }
  shaderSource() {}
  compileShader() {}
  getShaderParameter(shader, p) {
    return p === this.COMPILE_STATUS ? !shader.failed : true;
  }
  getShaderInfoLog() {
    return 'fake shader failure';
  }
  deleteShader() {}
  createProgram() {
    return {};
  }
  attachShader() {}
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
  uniform1f(loc, value) {
    if (loc && loc.name === 'uFlash') this.uniforms.push([loc.name, value]);
  }
  uniform1i() {}
  uniform2f() {}
  uniform3f() {}
  uniform4f(loc, a, b, c, d) {
    if (loc && loc.name === 'uCam') this.uniforms.push([loc.name, a, b, c, d]);
  }
  uniform4fv() {}
  createBuffer() {
    return {};
  }
  bindBuffer() {}
  bufferData() {}
  bufferSubData() {}
  createVertexArray() {
    return {};
  }
  bindVertexArray() {}
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  vertexAttribDivisor() {}
  drawArrays() {
    this.drawCalls += 1;
  }
  drawArraysInstanced() {
    this.drawCalls += 1;
  }
  viewport() {}
  disable() {}
  enable() {}
  blendFunc() {}
  blendEquation() {}
  clearColor() {}
  clear() {}
  finish() {}
  lastCameraWidth() {
    const cams = this.uniforms.filter((entry) => entry[0] === 'uCam');
    return cams.length ? cams[cams.length - 1][3] : null;
  }
}

class Fake2D {
  constructor() {
    this.calls = [];
  }
  save() {}
  restore() {}
  setTransform() {}
  clearRect() {}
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
  constructor({ width = VIEW_WIDTH, height = VIEW_HEIGHT, gl = null, rect = null } = {}) {
    this.width = width;
    this.height = height;
    this.style = {};
    this.rect = rect || { left: 0, top: 0, width, height };
    this.gl = gl;
    this.ctx2d = new Fake2D();
    this.listeners = new Map();
    this.classList = { add() {}, remove() {}, contains() { return false; } };
  }
  getContext(kind) {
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
  removeEventListener() {}
  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) handler(event);
  }
  setAttribute() {}
  setPointerCapture() {}
  releasePointerCapture() {}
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
  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) handler(event);
  }
  setAttribute() {}
  focus() {}
}

class FakeDocument {
  constructor(elements) {
    this.elements = elements;
    this.documentElement = { style: { setProperty() {} } };
    this.hidden = false;
    this.visibilityState = 'visible';
    this.listeners = new Map();
  }
  getElementById(id) {
    return this.elements[id] || null;
  }
  querySelectorAll() {
    return [];
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
}

class FakeWindow {
  constructor(search = '') {
    this.location = { search };
    this.devicePixelRatio = 1;
    this.listeners = new Map();
    this.nextFrameId = 1;
    this.clock = 0;
    this.performance = { now: () => this.clock };
    this.matchMedia = () => ({ matches: false });
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) handler(event);
  }
  requestAnimationFrame() {
    const id = this.nextFrameId;
    this.nextFrameId += 1;
    return id;
  }
  cancelAnimationFrame() {}
}

function lookHarness({ params = '', dpr = 1, stepMode = true, rect = null, gl = new FakeGL2() } = {}) {
  const game = new FakeCanvas();
  const battle = new FakeCanvas({ gl, rect });
  const marks = new FakeCanvas({ rect });
  const document = new FakeDocument({ game, battle, marks });
  const window = new FakeWindow();
  window.devicePixelRatio = dpr;
  const look = createLook({
    document,
    window,
    gameCanvas: game,
    battleCanvas: battle,
    marksCanvas: marks,
    params: new URLSearchParams(params),
    stepMode,
  });
  return { look, gl, game, battle, marks, window };
}

function pageHarness(search = '') {
  const gl = new FakeGL2();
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
  return { page, gl, game, battle, marks, elements, document, window };
}

function sampleState() {
  const state = createMatch({ seed: 1 });
  const flight = createFlight(state);
  for (let i = 0; i < 60; i += 1) {
    step(state, autoOrders(state));
    flight.step(state);
  }
  return { state, flight };
}

test('adaptive resolution is wired to live draws and stays fixed in step mode', () => {
  const live = lookHarness({ stepMode: false });
  const { state, flight } = sampleState();
  const view = { labelScale: 1, reducedMotion: false };
  assert.equal(live.look.draw({ state, flight, view }), true);
  assert.equal(live.look.resolution.width, 1280);
  for (let i = 0; i < 40; i += 1) {
    live.window.clock += 50;
    live.look.draw({ state, flight, view });
  }
  assert.equal(live.look.resolution.width, 960, 'late live frames drop one tier');
  assert.equal(live.battle.width, 960);

  const stepped = lookHarness({ stepMode: true });
  stepped.look.draw({ state, flight, view });
  for (let i = 0; i < 60; i += 1) {
    stepped.window.clock += 80;
    stepped.look.draw({ state, flight, view });
  }
  assert.equal(stepped.look.resolution.width, 1280, 'step mode never changes resolution');
});

test('?dots=full wires full screen dots into the battle and marks backing', () => {
  const rect = { left: 0, top: 0, width: 693, height: 390 };
  const h = lookHarness({ params: 'dots=full', dpr: 3, rect });
  const { state, flight } = sampleState();
  h.look.draw({ state, flight, view: { labelScale: 1 } });
  assert.equal(h.battle.width, 2079);
  assert.equal(h.battle.height, 1170);
  assert.equal(h.marks.width, 2079);
  assert.equal(h.marks.height, 1170);
  assert.equal(h.look.dotsFull, true);
});

test('a press cancels the intro camera through the page and index', () => {
  const h = pageHarness('');
  assert.equal(h.elements['start-overlay'].hidden, false);
  assert.ok(h.gl.drawCalls >= 5, 'the start screen was warmed before it could be tapped');
  assert.ok(h.gl.drawCalls <= MAX_DRAW_CALLS);
  const introWidth = h.gl.lastCameraWidth();
  assert.ok(introWidth < VIEW_WIDTH, 'the match starts with a gentle intro zoom');

  h.elements.play.dispatch('click');
  h.page.view.labelScale = 1;
  // Dispatch a touch on empty space: no drag starts, but the camera must stop.
  h.game.dispatch('pointerdown', {
    pointerId: 9,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    clientX: 4,
    clientY: 4,
    preventDefault() {},
  });
  assert.equal(h.page.dragging, false);
  assert.equal(h.gl.lastCameraWidth(), VIEW_WIDTH, 'a touch ends the intro move at once');
});

test('reduced motion removes additive flashes at the index boundary', () => {
  const h = lookHarness();
  const { state, flight } = sampleState();
  const capture = {
    type: 'capture',
    planet: 5,
    previousOwner: null,
    newOwner: 0,
    tick: flight.tick,
  };
  const death = {
    type: 'death',
    x: state.planets[0].x,
    y: state.planets[0].y,
    owner: 0,
    seed: 7,
    tick: flight.tick,
  };
  state.events = [capture];
  flight.events = [capture, death];
  h.look.warm({ state, flight, view: { labelScale: 1, reducedMotion: false } });
  h.gl.drawCalls = 0;
  h.look.draw({ state, flight, view: { labelScale: 1, reducedMotion: false } });
  const normalCalls = h.gl.drawCalls;
  h.gl.drawCalls = 0;
  h.look.draw({ state, flight, view: { labelScale: 1, reducedMotion: true } });
  const calmCalls = h.gl.drawCalls;
  assert.ok(normalCalls > 0);
  assert.ok(calmCalls < normalCalls, 'reduced motion skips the world fall pass and ship flashes');
  assert.ok(calmCalls <= MAX_DRAW_CALLS);
});

test('when every WebGL module fails, createLook falls back to simple without throwing', () => {
  const gl = new FakeGL2({ failAll: true });
  const h = lookHarness({ gl });
  assert.equal(h.look.mode, 'simple');
  assert.equal(h.look.available, false);
  assert.equal(h.look.fallbackReason, 'webgl-failed');
  assert.equal(h.look.draw({ state: createMatch({ seed: 1 }) }), false);
});

test('draw calls stay under the 40-call budget for a live match', () => {
  const h = lookHarness({ stepMode: false });
  const { state, flight } = sampleState();
  const view = { labelScale: 1, reducedMotion: false };
  h.look.warm({ state, flight, view });
  assert.ok(h.gl.drawCalls > 0 && h.gl.drawCalls <= MAX_DRAW_CALLS);
  h.gl.drawCalls = 0;
  h.look.draw({ state, flight, view });
  assert.ok(h.gl.drawCalls > 0, 'the frame drew');
  assert.ok(h.gl.drawCalls <= MAX_DRAW_CALLS, `saw ${h.gl.drawCalls} draw calls`);
});
