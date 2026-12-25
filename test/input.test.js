import test from 'node:test';
import assert from 'node:assert/strict';

import { createPage } from '../game/page.js';
import { worldToCanvas, VIEW_WIDTH, VIEW_HEIGHT } from '../game/render.js';

class FakeStyle {
  constructor() {
    this.properties = {};
  }

  setProperty(name, value) {
    this.properties[name] = value;
  }
}

class FakeClassList {
  constructor() {
    this.names = new Set();
  }

  add(name) {
    this.names.add(name);
  }

  remove(name) {
    this.names.delete(name);
  }

  contains(name) {
    return this.names.has(name);
  }
}

class FakeElement {
  constructor(id = '') {
    this.id = id;
    this.hidden = false;
    this.textContent = '';
    this.style = new FakeStyle();
    this.classList = new FakeClassList();
    this.attributes = {};
    this.listeners = new Map();
    this.focused = false;
  }

  addEventListener(type, handler, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ handler, options });
  }

  dispatch(type, event) {
    for (const { handler } of this.listeners.get(type) || []) handler(event);
  }

  listenerOptions(type) {
    const entries = this.listeners.get(type) || [];
    return entries.length > 0 ? entries[entries.length - 1].options : undefined;
  }

  focus() {
    this.focused = true;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }
}

class FakeContext2D {
  constructor() {
    this.fillStyle = '';
    this.strokeStyle = '';
    this.globalAlpha = 1;
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.font = '';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
  }

  save() {}
  restore() {}
  translate() {}
  rotate() {}
  scale() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  arc() {}
  clip() {}
  fill() {}
  stroke() {}
  fillRect() {}
  fillText() {}
  setLineDash() {}

  measureText(text) {
    return { width: String(text).length * 7 };
  }

  createRadialGradient() {
    return { addColorStop() {} };
  }
}

class FakeCanvas extends FakeElement {
  constructor({ width, height }) {
    super('game');
    this.width = VIEW_WIDTH;
    this.height = VIEW_HEIGHT;
    this.rect = { left: 0, top: 0, width, height };
    this.context = new FakeContext2D();
    this.captured = [];
    this.released = [];
    this.captureThrows = false;
  }

  getContext() {
    return this.context;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  setPointerCapture(pointerId) {
    if (this.captureThrows) throw new Error('capture unavailable');
    this.captured.push(pointerId);
  }

  releasePointerCapture(pointerId) {
    this.released.push(pointerId);
  }
}

class FakeDocument {
  constructor(elements) {
    this.elements = elements;
    this.documentElement = { style: new FakeStyle() };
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

  addEventListener(type, handler, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ handler, options });
  }

  dispatch(type, event) {
    for (const { handler } of this.listeners.get(type) || []) handler(event);
  }
}

class FakeWindow {
  constructor(search) {
    this.location = { search };
    this.listeners = new Map();
    this.frames = new Map();
    this.nextFrameId = 1;
    this.fleets = undefined;
  }

  addEventListener(type, handler, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ handler, options });
  }

  listenerOptions(type) {
    const entries = this.listeners.get(type) || [];
    return entries.length > 0 ? entries[entries.length - 1].options : undefined;
  }

  dispatch(type, event) {
    for (const { handler } of this.listeners.get(type) || []) handler(event);
  }

  requestAnimationFrame(callback) {
    const id = this.nextFrameId;
    this.nextFrameId += 1;
    this.frames.set(id, callback);
    return id;
  }

  cancelAnimationFrame(id) {
    this.frames.delete(id);
  }

  runFrame(now) {
    const pending = [...this.frames.values()];
    this.frames.clear();
    for (const callback of pending) callback(now);
  }
}

function makeEvent(type, props = {}) {
  return {
    type,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...props,
  };
}

function createHarness({
  search = '',
  rectWidth = VIEW_WIDTH,
  rectHeight = VIEW_HEIGHT,
} = {}) {
  const elements = {
    game: new FakeCanvas({ width: rectWidth, height: rectHeight }),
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
  const canvas = elements.game;
  let frameTime = 1000;

  function send(target, type, props = {}) {
    const event = makeEvent(type, { target, ...props });
    target.dispatch(type, event);
    return event;
  }

  return {
    page,
    document,
    window,
    canvas,
    elements,
    click(buttonId) {
      return send(elements[buttonId], 'click');
    },
    send,
    pointer(target, type, ...parts) {
      return send(
        target,
        type,
        Object.assign(
          { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 },
          ...parts,
        ),
      );
    },
    point(planetId) {
      const planet = page.state.planets.find((candidate) => candidate.id === planetId);
      const logical = worldToCanvas(page.state, planet.x, planet.y);
      return {
        clientX: logical.x * (canvas.rect.width / VIEW_WIDTH),
        clientY: logical.y * (canvas.rect.height / VIEW_HEIGHT),
      };
    },
    canvasPoint(x, y) {
      return {
        clientX: x * (canvas.rect.width / VIEW_WIDTH),
        clientY: y * (canvas.rect.height / VIEW_HEIGHT),
      };
    },
    advanceTicks(count = 1) {
      for (let i = 0; i < count + 1; i += 1) {
        window.runFrame(frameTime);
        frameTime += 20;
      }
      return page.tick;
    },
  };
}

function touchDrag(h, fromId, toId, pointerId = 1) {
  h.pointer(h.canvas, 'pointerdown', { ...h.point(fromId), pointerId });
  h.pointer(h.window, 'pointermove', { ...h.point(toId), pointerId });
  h.pointer(h.window, 'pointerup', { ...h.point(toId), pointerId });
}

function playerLaunches(state) {
  return state.events
    .filter((event) => event.type === 'launch' && event.owner === 0)
    .map((event) => event.planet)
    .sort((a, b) => a - b);
}

function assertCleared(h, message) {
  assert.equal(h.page.dragging, false, `${message}: dragging must be false`);
  assert.equal(h.page.view.dragging, false, `${message}: view.dragging must be false`);
  assert.deepEqual(h.page.view.sources, [], `${message}: sources must be cleared`);
  assert.equal(h.page.view.pointer, null, `${message}: pointer must be cleared`);
  assert.equal(h.page.view.target, null, `${message}: target must be cleared`);
  assert.equal(h.page.view.touch, false, `${message}: touch must be cleared`);
  assert.equal(
    h.canvas.classList.contains('is-dragging'),
    false,
    `${message}: is-dragging class must be removed`,
  );
}

test('touch drag from an owned planet to another queues an order', () => {
  const h = createHarness();
  h.click('play');
  assert.equal(h.page.loopMode, 'player');

  h.pointer(h.canvas, 'pointerdown', h.point(0));
  assert.equal(h.page.dragging, true);
  assert.equal(h.page.view.touch, true);
  assert.deepEqual(h.page.view.sources, [0]);
  assert.equal(h.page.view.target, 0);
  assert.ok(h.canvas.classList.contains('is-dragging'));
  assert.deepEqual(h.canvas.captured, [1]);

  h.pointer(h.window, 'pointermove', h.point(4));
  h.pointer(h.window, 'pointerup', h.point(4));
  assertCleared(h, 'after touch release');
  assert.deepEqual(h.canvas.released, [1]);

  h.advanceTicks(1);
  assert.equal(h.page.tick, 1);
  assert.deepEqual(playerLaunches(h.page.state), [0]);
  const fleet = h.page.state.fleets.find(
    (candidate) => candidate.owner === 0 && candidate.target === 4,
  );
  assert.ok(fleet, 'planet 0 must launch ships toward planet 4');
  assert.equal(fleet.count, 6, 'half of planet 0 ships launch');
  assert.equal(
    h.page.state.planets.find((planet) => planet.id === 0).ships,
    6,
    'planet 0 keeps the other half',
  );
});

test('touch sweep across owned planets adds each as a source', () => {
  const h = createHarness();
  h.click('play');

  h.pointer(h.canvas, 'pointerdown', h.point(0));
  h.pointer(h.window, 'pointermove', h.point(2));
  h.pointer(h.window, 'pointermove', h.point(4));
  h.pointer(h.window, 'pointerup', h.point(4));
  h.advanceTicks(1);

  assert.deepEqual(playerLaunches(h.page.state), [0, 2]);
  const targets = h.page.state.fleets
    .filter((fleet) => fleet.owner === 0 && fleet.planet === null)
    .map((fleet) => fleet.target)
    .sort((a, b) => a - b);
  assert.deepEqual(targets, [4, 4]);
});

test('a fast touch move samples the whole segment for owned planets', () => {
  const h = createHarness();
  h.click('play');

  h.pointer(h.canvas, 'pointerdown', h.point(0));
  h.pointer(h.window, 'pointermove', h.point(3));
  h.pointer(h.window, 'pointerup', h.point(3));
  h.advanceTicks(1);

  assert.deepEqual(playerLaunches(h.page.state), [0, 2]);
  const targets = h.page.state.fleets
    .filter((fleet) => fleet.owner === 0 && fleet.planet === null)
    .map((fleet) => fleet.target);
  assert.deepEqual(targets, [3, 3]);
});

test('a second finger cancels a touch drag without sending orders', () => {
  const h = createHarness();
  h.click('play');

  h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerId: 1, isPrimary: true });
  h.pointer(h.window, 'pointermove', h.point(4), { pointerId: 1 });
  assert.equal(h.page.dragging, true);

  h.pointer(h.canvas, 'pointerdown', h.point(4), { pointerId: 2, isPrimary: false });
  assertCleared(h, 'second finger');
  h.pointer(h.window, 'pointerup', h.point(4), { pointerId: 2, isPrimary: false });
  h.pointer(h.window, 'pointerup', h.point(4), { pointerId: 1 });
  h.advanceTicks(1);
  assert.deepEqual(playerLaunches(h.page.state), []);

  touchDrag(h, 0, 4, 3);
  h.advanceTicks(1);
  assert.deepEqual(playerLaunches(h.page.state), [0]);
});

test('non-primary touch, pointercancel and lost capture cancel cleanly', () => {
  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerId: 5, isPrimary: false });
    assert.equal(h.page.dragging, false);
    assert.equal(h.canvas.classList.contains('is-dragging'), false);
  }

  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0));
    h.pointer(h.window, 'pointermove', h.point(4));
    h.pointer(h.window, 'pointercancel', h.point(4), { pointerId: 99 });
    assert.equal(h.page.dragging, true, 'a cancel for another pointer must not end the drag');
    h.pointer(h.window, 'pointercancel', h.point(4));
    assertCleared(h, 'pointercancel');
    h.pointer(h.window, 'pointerup', h.point(4));
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), []);
    touchDrag(h, 0, 4);
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), [0]);
  }

  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0));
    h.pointer(h.window, 'pointermove', h.point(4));
    h.send(h.canvas, 'lostpointercapture', { pointerId: 1, pointerType: 'touch' });
    assertCleared(h, 'lostpointercapture');
    h.pointer(h.window, 'pointerup', h.point(4));
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), []);
    touchDrag(h, 0, 4);
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), [0]);
  }
});

test('blur and visibilitychange cancel a drag and a fresh drag still works', () => {
  const interrupts = [
    [
      'blur',
      (h) => {
        h.send(h.window, 'blur');
      },
    ],
    [
      'visibilitychange',
      (h) => {
        h.document.hidden = true;
        h.document.visibilityState = 'hidden';
        h.send(h.document, 'visibilitychange');
      },
    ],
  ];

  for (const [name, interrupt] of interrupts) {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0));
    h.pointer(h.window, 'pointermove', h.point(4));
    interrupt(h);
    assertCleared(h, name);
    h.pointer(h.window, 'pointerup', h.point(4));
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), [], `${name} must send nothing`);

    h.document.hidden = false;
    h.document.visibilityState = 'visible';
    touchDrag(h, 0, 4);
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), [0], `${name} must not stick`);
  }
});

test('finishing a match while dragging clears the gesture and Play again works', () => {
  const h = createHarness();
  h.click('play');
  h.pointer(h.canvas, 'pointerdown', h.point(0));
  assert.equal(h.page.dragging, true);

  for (const planet of h.page.state.planets) {
    if (planet.owner === 1) planet.owner = null;
  }
  for (const fleet of h.page.state.fleets) {
    if (fleet.owner === 1) fleet.count = 0;
  }
  h.advanceTicks(1);

  assert.equal(h.page.loopMode, null);
  assert.equal(h.elements['end-overlay'].hidden, false);
  assert.equal(h.elements['end-title'].textContent, 'You won');
  assertCleared(h, 'match finished');

  const click = h.click('play-again');
  assert.equal(click.defaultPrevented, false);
  assert.equal(h.page.loopMode, 'player');
  assert.equal(h.page.tick, 0);
  assert.equal(h.elements['start-overlay'].hidden, true);
  assert.equal(h.elements['end-overlay'].hidden, true);
});

test('mouse drag and sweep behave as before', () => {
  const h = createHarness();
  h.click('play');

  h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'mouse' });
  assert.equal(h.page.dragging, true);
  assert.equal(h.page.view.touch, false);
  assert.deepEqual(h.page.view.sources, [0]);

  h.pointer(h.window, 'pointermove', h.point(2), { pointerType: 'mouse' });
  assert.deepEqual(h.page.view.sources, [0], 'mouse commits a source when leaving it');
  h.pointer(h.window, 'pointermove', h.point(4), { pointerType: 'mouse' });
  assert.deepEqual(h.page.view.sources, [0, 2]);
  assert.equal(h.page.view.target, 4);

  h.pointer(h.window, 'pointerup', h.point(4), { pointerType: 'mouse' });
  assertCleared(h, 'mouse release');
  h.advanceTicks(1);
  assert.deepEqual(playerLaunches(h.page.state), [0, 2]);
});

test('mouse ignores right button, rival and neutral planets, and empty release', () => {
  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'mouse', button: 2 });
    assert.equal(h.page.dragging, false);
    assert.equal(h.canvas.classList.contains('is-dragging'), false);
    h.pointer(h.window, 'pointermove', h.point(4), { pointerType: 'mouse', button: 2 });
    h.pointer(h.window, 'pointerup', h.point(4), { pointerType: 'mouse', button: 2 });
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), []);
  }

  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(6), { pointerType: 'mouse' });
    assert.equal(h.page.dragging, false, 'rival planet must not start a drag');
    h.pointer(h.canvas, 'pointerdown', h.point(4), { pointerType: 'mouse' });
    assert.equal(h.page.dragging, false, 'neutral planet must not start a drag');
    h.pointer(h.canvas, 'pointerdown', h.canvasPoint(600, 500), { pointerType: 'mouse' });
    assert.equal(h.page.dragging, false, 'empty space must not start a drag');
  }

  {
    const h = createHarness();
    h.click('play');
    h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'mouse' });
    h.pointer(h.window, 'pointermove', h.point(2), { pointerType: 'mouse' });
    h.pointer(h.window, 'pointerup', h.canvasPoint(300, 600), { pointerType: 'mouse' });
    assertCleared(h, 'empty release');
    h.advanceTicks(1);
    assert.deepEqual(playerLaunches(h.page.state), []);
  }
});

test('mouse blur cancels a drag', () => {
  const h = createHarness();
  h.click('play');
  h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'mouse' });
  h.pointer(h.window, 'pointermove', h.point(2), { pointerType: 'mouse' });
  h.send(h.window, 'blur');
  assertCleared(h, 'mouse blur');
  h.pointer(h.window, 'pointerup', h.point(4), { pointerType: 'mouse' });
  h.advanceTicks(1);
  assert.deepEqual(playerLaunches(h.page.state), []);
});

test('pointer capture failure does not break a drag', () => {
  const h = createHarness();
  h.canvas.captureThrows = true;
  h.click('play');
  touchDrag(h, 0, 4);
  h.advanceTicks(1);
  assert.deepEqual(playerLaunches(h.page.state), [0]);
});

test('view exposes touch and labelScale', () => {
  const h = createHarness();
  h.click('play');
  assert.equal(h.page.view.touch, false);
  assert.equal(h.page.view.labelScale, 1);

  h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'mouse' });
  assert.equal(h.page.view.touch, false);
  h.pointer(h.window, 'pointerup', h.point(0), { pointerType: 'mouse' });

  h.pointer(h.canvas, 'pointerdown', h.point(0), { pointerType: 'touch' });
  assert.equal(h.page.view.touch, true);
  h.pointer(h.window, 'pointercancel', h.point(0), { pointerType: 'touch' });
  assert.equal(h.page.view.touch, false);

  const narrow = createHarness({ rectWidth: 568, rectHeight: 320 });
  assert.ok(
    Math.abs(narrow.page.view.labelScale - VIEW_WIDTH / 568) < 1e-9,
    `expected about 2.25, saw ${narrow.page.view.labelScale}`,
  );
  assert.ok(Math.abs(narrow.page.view.labelScale - 2.25) < 0.01);

  const tiny = createHarness({ rectWidth: 300, rectHeight: 169 });
  assert.equal(tiny.page.view.labelScale, 2.5);

  const zero = createHarness({ rectWidth: 0, rectHeight: 720 });
  assert.equal(zero.page.view.labelScale, 1);
});

test('browser gestures are prevented only during a player match', () => {
  const h = createHarness();
  const prevented = [
    'touchmove',
    'contextmenu',
    'gesturestart',
    'gesturechange',
    'gestureend',
    'selectstart',
    'dblclick',
  ];

  for (const type of prevented) {
    const event = h.send(h.window, type);
    assert.equal(event.defaultPrevented, false, `${type} must not be prevented before Play`);
  }
  const click = h.click('play');
  assert.equal(click.defaultPrevented, false);
  assert.equal(h.page.loopMode, 'player');

  for (const type of prevented) {
    const options = h.window.listenerOptions(type);
    assert.equal(options.passive, false, `${type} listener must be non-passive`);
    const event = h.send(h.window, type);
    assert.equal(event.defaultPrevented, true, `${type} must be prevented during a match`);
  }
});

test('scene mode and window.fleets keep working', () => {
  const stepMode = createHarness({ search: '?scene=opening&seed=1&step=1' });
  assert.equal(stepMode.elements['start-overlay'].hidden, true);
  assert.equal(stepMode.elements['end-overlay'].hidden, true);
  assert.ok(stepMode.window.fleets);
  assert.equal(stepMode.window.fleets.ready, true);
  assert.equal(stepMode.window.fleets.tick, 0);
  assert.equal(stepMode.window.fleets.advance(3), 3);
  assert.equal(stepMode.page.tick, 3);
  assert.equal(stepMode.window.fleets.tick, 3);

  const demo = createHarness({ search: '?scene=opening&seed=1' });
  assert.equal(demo.page.loopMode, 'demo');
  demo.advanceTicks(1);
  assert.equal(demo.page.tick, 1);
  assert.equal(demo.window.fleets.tick, 1);
});

function forceCaptureWin(h) {
  const state = h.page.state;
  const target = state.planets.find((planet) => planet.id === 6);
  for (const planet of state.planets) {
    if (planet.owner === 1 && planet.id !== target.id) planet.owner = null;
  }
  for (const fleet of state.fleets) {
    if (fleet.owner === 1) fleet.count = 0;
  }
  target.owner = 1;
  target.ships = 0;
  target.defense = 0;
  state.fleets.push({
    id: state.nextFleetId++,
    owner: 0,
    kind: 'basic',
    count: 10,
    x: target.x,
    y: target.y + target.radius + 9,
    planet: target.id,
    target: null,
    angle: 0,
    pendingDamage: 0,
  });
}

test('a winning capture holds the end overlay while flight steps, then a tap ends it', () => {
  const h = createHarness();
  h.click('play');
  forceCaptureWin(h);
  h.advanceTicks(1);

  assert.equal(h.page.loopMode, 'ending');
  assert.equal(h.elements['end-overlay'].hidden, true);
  assert.equal(h.page.tick, 1);
  const visualAtWin = h.page.flight.tick;

  h.advanceTicks(5);
  assert.ok(h.page.flight.tick > visualAtWin, 'flight must keep stepping while the end is held');
  assert.equal(h.page.tick, 1, 'the rules stay stopped at the winning tick');
  assert.equal(h.elements['end-overlay'].hidden, true, 'the overlay waits for the falling planet');

  h.pointer(h.window, 'pointerdown', h.point(0), {
    pointerId: 7,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
  });
  assert.equal(h.page.loopMode, null);
  assert.equal(h.elements['end-overlay'].hidden, false);
  assert.equal(h.elements['end-title'].textContent, 'You won');
});

test('the capture-win end hold ends after about four seconds without a tap', () => {
  const h = createHarness();
  h.click('play');
  forceCaptureWin(h);
  h.advanceTicks(1);
  const visualAtWin = h.page.flight.tick;
  assert.equal(h.page.loopMode, 'ending');

  h.advanceTicks(250);
  assert.equal(h.page.loopMode, null);
  assert.ok(
    h.page.flight.tick >= visualAtWin + 240,
    `expected about 240 visual steps, saw ${h.page.flight.tick - visualAtWin}`,
  );
  assert.equal(h.elements['end-overlay'].hidden, false);
  assert.equal(h.elements['end-title'].textContent, 'You won');
});

test('scene look maps a region and advance is deterministic whether batched or single-stepped', () => {
  const batched = createHarness({ search: '?scene=battle&seed=1&step=1' });
  const single = createHarness({ search: '?scene=battle&seed=1&step=1' });
  assert.equal(typeof batched.window.fleets.look, 'function');
  assert.deepEqual(batched.window.fleets.look(480, 90, 320), {
    x: 480,
    y: 90,
    width: 320,
  });

  batched.window.fleets.advance(360);
  for (let i = 0; i < 360; i += 1) single.window.fleets.advance(1);

  assert.deepEqual(batched.page.view.look, { x: 480, y: 90, width: 320 });
  assert.equal(single.page.view.look, undefined);
  assert.equal(JSON.stringify(batched.page.flight.bodies), JSON.stringify(single.page.flight.bodies));
  assert.equal(JSON.stringify(batched.page.flight.shots), JSON.stringify(single.page.flight.shots));
  assert.equal(JSON.stringify(batched.page.flight.events), JSON.stringify(single.page.flight.events));
  assert.equal(batched.window.fleets.tick, 360);
  assert.equal(batched.window.fleets.visualTick, batched.page.flight.tick);

  assert.deepEqual(batched.window.fleets.look(0, 0, 0), null);
  batched.window.fleets.advance(0);
  assert.equal(batched.page.view.look, undefined);
});

test('window.fleets.advance keeps stepping flight after the match is won', () => {
  const h = createHarness({ search: '?scene=opening&seed=1&step=1' });
  for (const planet of h.page.state.planets) {
    if (planet.owner === 1) planet.owner = null;
  }
  for (const fleet of h.page.state.fleets) {
    if (fleet.owner === 1) fleet.count = 0;
  }
  const before = JSON.stringify(h.page.flight.bodies);
  const returned = h.window.fleets.advance(20);
  assert.equal(returned, 0, 'the rules stay stopped at the winning tick');
  assert.equal(h.window.fleets.tick, 0);
  assert.equal(h.page.flight.tick, 20, 'flight keeps its own visual steps');
  assert.notEqual(JSON.stringify(h.page.flight.bodies), before);
});
