import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch, step, winner } from '../game/rules/world.js';
import {
  createWorlds,
  createCamera,
  sanitizeLook,
  drawnPlanetRadius,
  isLastPlanetCapture,
  fallDurationTicks,
} from '../game/draw/worlds.js';

function makeGl() {
  const uniforms = new Map();
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    TRIANGLES: 5,
    TRIANGLE_STRIP: 6,
    ARRAY_BUFFER: 7,
    DYNAMIC_DRAW: 8,
    FLOAT: 9,
    ONE: 10,
    FUNC_ADD: 11,
    BLEND: 12,
    DEPTH_TEST: 13,
    CULL_FACE: 14,
    draws: 0,
    instanced: 0,
    instances: [],
    uniforms,
    createShader() {
      return {};
    },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() {
      return true;
    },
    getShaderInfoLog() {
      return '';
    },
    deleteShader() {},
    createProgram() {
      return {};
    },
    attachShader() {},
    linkProgram() {},
    getProgramParameter() {
      return true;
    },
    getProgramInfoLog() {
      return '';
    },
    deleteProgram() {},
    getUniformLocation(program, name) {
      return { name };
    },
    uniform1f(loc, value) {
      uniforms.set(loc.name, value);
    },
    uniform1i(loc, value) {
      uniforms.set(loc.name, value);
    },
    uniform2f(loc, a, b) {
      uniforms.set(loc.name, [a, b]);
    },
    uniform3f(loc, a, b, c) {
      uniforms.set(loc.name, [a, b, c]);
    },
    uniform4f(loc, a, b, c, d) {
      uniforms.set(loc.name, [a, b, c, d]);
    },
    uniform4fv(loc, data) {
      uniforms.set(loc.name, Array.from(data));
    },
    createVertexArray() {
      return {};
    },
    bindVertexArray() {},
    createBuffer() {
      return {};
    },
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    viewport() {},
    disable() {},
    enable() {},
    blendEquation() {},
    blendFunc() {},
    useProgram() {},
    drawArrays() {
      gl.draws += 1;
    },
    drawArraysInstanced(mode, first, count, instanceCount) {
      gl.draws += 1;
      gl.instanced += 1;
      gl.instances.push(instanceCount);
    },
  };
  return gl;
}

function flatState(overrides = {}) {
  return {
    tick: 0,
    seed: 1,
    board: { width: 1000, height: 600 },
    planets: [
      { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 12, defense: 52, maxDefense: 52 },
      { id: 1, x: 500, y: 300, radius: 30, owner: null, ships: 0, defense: 60, maxDefense: 60 },
      { id: 2, x: 735, y: 300, radius: 16, owner: 1, ships: 8, defense: 32, maxDefense: 32 },
    ],
    fleets: [],
    events: [],
    ...overrides,
  };
}

function fullCamera() {
  return { x: 0, y: 0, width: 1280, height: 720, zoomed: false, look: false };
}

function frame(state, overrides = {}) {
  return {
    state,
    flight: { tick: state.tick, events: [] },
    view: {},
    camera: fullCamera(),
    tick: state.tick,
    reducedMotion: false,
    warm: false,
    width: 960,
    height: 540,
    ...overrides,
  };
}

test('sanitizeLook accepts only a finite positive width rectangle', () => {
  assert.deepEqual(sanitizeLook({ x: 10, y: 20, width: 320 }), { x: 10, y: 20, width: 320 });
  assert.equal(sanitizeLook(null), null);
  assert.equal(sanitizeLook({ x: 0, y: 0, width: 0 }), null);
  assert.equal(sanitizeLook({ x: 'a', y: 0, width: 100 }), null);
  assert.equal(sanitizeLook({ x: 0, y: Infinity, width: 100 }), null);
});

test('drawnPlanetRadius scales with the board and stays on the rules size', () => {
  const state = flatState();
  const small = drawnPlanetRadius(state, state.planets[2]);
  const big = drawnPlanetRadius(state, state.planets[1]);
  assert.ok(small > state.planets[2].radius * 1.5);
  assert.ok(big > small);
  // 60 to 110 wide on the 1280x720 picture.
  for (const planet of state.planets) {
    const diameter = drawnPlanetRadius(state, planet) * 2;
    assert.ok(diameter >= 60 && diameter <= 114, `planet ${planet.id} is ${diameter} wide`);
  }
});

test('fall duration is about three seconds, longer for the last planet', () => {
  assert.equal(fallDurationTicks(false), 190);
  assert.equal(fallDurationTicks(true), 240);
  assert.ok(fallDurationTicks(false) / 60 >= 2.5 && fallDurationTicks(false) / 60 <= 3.5);
});

test('isLastPlanetCapture only fires when the previous owner has nothing left', () => {
  const last = flatState({
    planets: [
      { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 3, defense: 52, maxDefense: 52 },
      { id: 1, x: 500, y: 300, radius: 30, owner: 0, ships: 3, defense: 60, maxDefense: 60 },
    ],
  });
  assert.equal(winner(last).side, 0);
  assert.equal(
    isLastPlanetCapture(last, { tick: 10, planet: 1, previousOwner: 1, newOwner: 0 }),
    true,
  );
  assert.equal(
    isLastPlanetCapture(last, { tick: 10, planet: 1, previousOwner: null, newOwner: 0 }),
    false,
  );
  const ongoing = flatState();
  assert.equal(
    isLastPlanetCapture(ongoing, { tick: 10, planet: 1, previousOwner: 1, newOwner: 0 }),
    false,
  );
});

test('camera starts with a short intro and settles to the whole map', () => {
  const cam = createCamera();
  const state = flatState();
  const at0 = cam.update({ state, flight: null, view: {}, tick: 0, reducedMotion: false });
  assert.ok(at0.width < 1280);
  assert.equal(at0.zoomed, true);
  const again = createCamera().update({ state, flight: null, view: {}, tick: 0, reducedMotion: false });
  assert.deepEqual(again, at0);
  const done = cam.update({ state, flight: null, view: {}, tick: 150, reducedMotion: false });
  assert.deepEqual(done, fullCamera());
});

test('a touch or reduced motion stops the camera at once', () => {
  const state = flatState();
  const touched = createCamera().update({
    state,
    flight: null,
    view: { touch: true },
    tick: 10,
    reducedMotion: false,
  });
  assert.deepEqual(touched, fullCamera());
  const still = createCamera().update({
    state,
    flight: null,
    view: {},
    tick: 10,
    reducedMotion: true,
  });
  assert.deepEqual(still, fullCamera());
});

test('an explicit look fills the canvas with that part of the map', () => {
  const cam = createCamera();
  const rect = cam.update({
    state: flatState(),
    flight: null,
    view: { look: { x: 800, y: 390, width: 480 } },
    tick: 40,
    reducedMotion: false,
  });
  assert.deepEqual(rect, {
    x: 800,
    y: 390,
    width: 480,
    height: 270,
    zoomed: true,
    look: true,
  });
});

test('the last planet falls with a lean-in, once, and reduced motion has none', () => {
  const state = flatState({
    tick: 500,
    planets: [
      { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 4, defense: 52, maxDefense: 52 },
      { id: 1, x: 500, y: 300, radius: 30, owner: 0, ships: 4, defense: 60, maxDefense: 60 },
    ],
    events: [],
  });
  const flight = { tick: 500, events: [{ type: 'capture', planet: 1, previousOwner: 1, newOwner: 0, tick: 420 }] };
  const cam = createCamera();
  const mid = cam.update({ state, flight, view: {}, tick: 495, reducedMotion: false });
  assert.ok(mid.zoomed);
  assert.ok(mid.width < 1280);
  const later = cam.update({ state, flight, view: {}, tick: 570, reducedMotion: false });
  assert.ok(later.width < mid.width, 'camera keeps leaning in');
  const settled = createCamera().update({
    state,
    flight,
    view: {},
    tick: 420 + 240,
    reducedMotion: false,
  });
  assert.ok(Math.abs(settled.width - 1280 / 1.72) < 1e-6);

  const calm = createCamera().update({ state, flight, view: {}, tick: 495, reducedMotion: true });
  assert.deepEqual(calm, fullCamera());
  const touch = createCamera().update({
    state,
    flight,
    view: { dragging: true },
    tick: 495,
    reducedMotion: false,
  });
  assert.deepEqual(touch, fullCamera());
});

test('a falling planet shakes the camera briefly, deterministically', () => {
  const state = flatState({
    tick: 300,
    events: [{ type: 'capture', planet: 1, previousOwner: 0, newOwner: 1, tick: 240 }],
  });
  const flight = { tick: 300, events: state.events };
  const at = 240 + Math.round(190 * 0.36);
  const a = createCamera().update({ state, flight, view: {}, tick: at, reducedMotion: false });
  const b = createCamera().update({ state, flight, view: {}, tick: at, reducedMotion: false });
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a.x) > 0.01 || Math.abs(a.y) > 0.01);
  assert.equal(a.width, 1280);

  const calm = createCamera().update({ state, flight, view: {}, tick: at, reducedMotion: true });
  assert.deepEqual(calm, fullCamera());
  const touch = createCamera().update({
    state,
    flight,
    view: { touch: true },
    tick: at,
    reducedMotion: false,
  });
  assert.deepEqual(touch, fullCamera());
  const after = createCamera().update({
    state,
    flight,
    view: {},
    tick: 240 + 190,
    reducedMotion: false,
  });
  assert.deepEqual(after, fullCamera());
});

test('worlds use two draw calls at most and warm both programs first', () => {
  const gl = makeGl();
  const worlds = createWorlds(gl);
  const state = flatState();
  worlds.draw(frame(state));
  assert.equal(gl.draws, 2, 'sky pass plus instanced worlds');
  assert.equal(gl.instanced, 1);
  assert.equal(gl.instances[0], 3, 'one instance per world');
  worlds.drawEffects(frame(state));
  assert.equal(gl.draws, 2, 'no fall means no additive pass');

  const warmGl = makeGl();
  const warmWorlds = createWorlds(warmGl);
  warmWorlds.draw(frame(state, { warm: true }));
  warmWorlds.drawEffects(frame(state, { warm: true }));
  assert.equal(warmGl.draws, 3);
  assert.equal(warmGl.instanced, 2);
  assert.equal(warmGl.instances[0], 3);
  assert.ok(warmGl.instances[1] >= 4);
});

test('a planet fall uses the additive pass and stays inside the draw budget', () => {
  const gl = makeGl();
  const worlds = createWorlds(gl);
  const state = flatState({ tick: 300 });
  const flight = {
    tick: 300,
    events: [{ type: 'capture', planet: 1, previousOwner: 0, newOwner: 1, tick: 210 }],
  };
  const stateBefore = JSON.stringify(state);
  worlds.draw(frame(state, { flight }));
  worlds.drawEffects(frame(state, { flight }));
  assert.equal(gl.draws, 3);
  assert.equal(gl.instanced, 2);
  assert.equal(gl.instances[0], 3);
  assert.ok(gl.instances[1] > 0 && gl.instances[1] <= 1200);
  const fall = gl.uniforms.get('uFall[0]');
  assert.ok(fall[4] > 0 && fall[4] < 1, 'the falling world advances through its fall');
  assert.equal(JSON.stringify(state), stateBefore, 'worlds never writes to the match');
});

test('attack flare and scorch state come from defense and hostile fleets', () => {
  const state = flatState({
    planets: [
      { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 0, defense: 26, maxDefense: 52 },
      { id: 1, x: 500, y: 300, radius: 30, owner: null, ships: 0, defense: 60, maxDefense: 60 },
      { id: 2, x: 735, y: 300, radius: 16, owner: 1, ships: 8, defense: 32, maxDefense: 32 },
    ],
    fleets: [
      { id: 1, owner: 1, kind: 0, count: 6, x: 140, y: 160, planet: 0, target: null, angle: 0 },
      { id: 2, owner: 0, kind: 0, count: 4, x: 500, y: 300, planet: 1, target: null, angle: 0 },
      { id: 3, owner: 0, kind: 0, count: 5, x: 735, y: 300, planet: 2, target: null, angle: 0 },
    ],
  });
  const gl = makeGl();
  const worlds = createWorlds(gl);
  worlds.draw(frame(state));
  const fall = gl.uniforms.get('uFall[0]');
  const meta = gl.uniforms.get('uMeta[0]');
  assert.ok(fall[3] > 0, 'owned world with a hostile fleet is under attack');
  assert.ok(fall[7] > 0, 'neutral world with attackers is under attack');
  assert.ok(fall[11] > 0, 'attacked world under a hostile fleet');
  assert.ok(meta[2] < 1, 'damaged world carries scorch strength');
  assert.equal(meta[6], 1, 'undamaged neutral world has full strength');
});

test('reduced motion asks the sky for calm and suppresses the capture wash', () => {
  const gl = makeGl();
  const worlds = createWorlds(gl);
  const state = flatState({ tick: 300 });
  const flight = {
    tick: 300,
    events: [{ type: 'capture', planet: 1, previousOwner: 0, newOwner: 1, tick: 295 }],
  };
  worlds.draw(frame(state, { flight, reducedMotion: true }));
  assert.equal(gl.uniforms.get('uCalm'), 1);
  assert.equal(gl.uniforms.get('uFlash'), 0);
  const before = gl.draws;
  worlds.drawEffects(frame(state, { flight, reducedMotion: true }));
  assert.equal(gl.draws, before, 'reduced motion has no additive shock light');
  worlds.draw(frame(state, { flight, reducedMotion: false }));
  assert.equal(gl.uniforms.get('uCalm'), 0);
  assert.ok(gl.uniforms.get('uFlash') > 0);
});

test('worlds render a real match and a driven flight without errors', () => {
  const gl = makeGl();
  const worlds = createWorlds(gl);
  const state = createMatch({ seed: 1 });
  for (let i = 0; i < 60; i += 1) step(state, []);
  const flight = { tick: state.tick, events: state.events };
  worlds.draw(frame(state, { flight }));
  worlds.drawEffects(frame(state, { flight }));
  assert.ok(gl.draws >= 1 && gl.draws <= 2);
});
