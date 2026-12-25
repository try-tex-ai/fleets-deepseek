import { createMatch, step, winner, TICK_RATE, DT } from './rules/world.js';
import { chooseOrders, autoOrders } from './rules/rival.js';
import { draw, planetAt, VIEW_WIDTH, VIEW_HEIGHT } from './render.js';
import {
  BACKGROUND,
  OUTLINE,
  SIDE_COLORS,
  SIDE_COLORS_DARK,
  SIDE_COLORS_LIGHT,
  SIDE_NAMES,
  SIDE_SHAPES,
  TEXT,
  TEXT_MUTED,
} from './theme.js';

const MAX_STEPS_PER_FRAME = 5;
const MAX_FRAME_SECONDS = MAX_STEPS_PER_FRAME / TICK_RATE;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const startOverlay = document.getElementById('start-overlay');
const endOverlay = document.getElementById('end-overlay');
const endTitle = document.getElementById('end-title');
const endReason = document.getElementById('end-reason');
const playButton = document.getElementById('play');
const playAgainButton = document.getElementById('play-again');

const params = new URLSearchParams(window.location.search);
const hasScene = params.has('scene');
const stepMode = params.get('step') === '1';
const sceneMode = hasScene || stepMode;

function readSeed(raw) {
  if (raw === null || raw.trim() === '') return 1;
  const value = Number(raw);
  return Number.isInteger(value) ? value : 1;
}

const initialSeed = readSeed(params.get('seed'));
let nextNormalSeed = (initialSeed + 1) >>> 0;
let state = null;
let playerOrders = [];
let loopMode = null;
let frameHandle = null;
let lastFrameTime = null;
let accumulator = 0;
let dragging = false;
let pendingSource = null;
const view = { sources: [], pointer: null, target: null };

document.documentElement.style.setProperty('--background', BACKGROUND);
document.documentElement.style.setProperty('--text', TEXT);
document.documentElement.style.setProperty('--muted', TEXT_MUTED);
document.documentElement.style.setProperty('--outline', OUTLINE);
document.documentElement.style.setProperty('--side-0', SIDE_COLORS[0]);
document.documentElement.style.setProperty('--side-0-light', SIDE_COLORS_LIGHT[0]);
document.documentElement.style.setProperty('--side-0-dark', SIDE_COLORS_DARK[0]);

for (let side = 0; side < 2; side += 1) {
  for (const swatch of document.querySelectorAll(`[data-side="${side}"]`)) {
    swatch.style.backgroundColor = SIDE_COLORS[side];
    swatch.classList.add(`shape-${SIDE_SHAPES[side]}`);
    swatch.setAttribute('aria-hidden', 'true');
  }
  for (const label of document.querySelectorAll(`[data-side-label="${side}"]`)) {
    label.textContent = SIDE_NAMES[side];
  }
}

function drawNow() {
  if (state) draw(ctx, state, view);
}

function resetView() {
  view.sources = [];
  view.pointer = null;
  view.target = null;
  pendingSource = null;
  dragging = false;
  canvas.classList.remove('is-dragging');
}

function stopClock() {
  loopMode = null;
  if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
  frameHandle = null;
  lastFrameTime = null;
  accumulator = 0;
}

function startClock(mode) {
  stopClock();
  loopMode = mode;
  frameHandle = window.requestAnimationFrame(clockFrame);
}

function runPlayerTick() {
  const pending = playerOrders;
  playerOrders = [];
  step(state, [...pending, ...chooseOrders(state, 1)]);
}

function clockFrame(now) {
  if (loopMode === null) return;
  if (lastFrameTime === null) lastFrameTime = now;
  const elapsed = Math.min(
    Math.max(0, (now - lastFrameTime) / 1000),
    MAX_FRAME_SECONDS,
  );
  lastFrameTime = now;
  accumulator += elapsed;

  let steps = 0;
  while (accumulator >= DT && steps < MAX_STEPS_PER_FRAME) {
    accumulator -= DT;
    steps += 1;
    if (loopMode === 'player') {
      runPlayerTick();
    } else {
      step(state, autoOrders(state));
      if (window.fleets) window.fleets.tick = state.tick;
    }
    if (winner(state)) break;
  }

  const result = winner(state);
  if (result) {
    if (loopMode === 'player') {
      finishMatch(result);
    } else {
      drawNow();
      stopClock();
    }
    return;
  }

  drawNow();
  frameHandle = window.requestAnimationFrame(clockFrame);
}

function describeResult(result) {
  const why = typeof result.why === 'string' ? result.why.trim() : '';
  if (result.side === 1 && /rival/i.test(why)) {
    return 'You have no planets or ships left.';
  }
  if (!why) {
    return result.side === 0
      ? 'The rival has no planets or ships left.'
      : 'You have no planets or ships left.';
  }
  const sentence = why.charAt(0).toUpperCase() + why.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function showEnd(result) {
  const won = result.side === 0;
  endTitle.textContent = won ? 'You won' : 'The rival won';
  endTitle.style.color = SIDE_COLORS_LIGHT[result.side];
  endReason.textContent = describeResult(result);
  endOverlay.hidden = false;
  playAgainButton.focus({ preventScroll: true });
}

function finishMatch(result) {
  stopClock();
  playerOrders = [];
  resetView();
  drawNow();
  showEnd(result);
}

function startNormalMatch() {
  if (startOverlay.hidden && endOverlay.hidden) return;
  stopClock();
  const seed = nextNormalSeed;
  nextNormalSeed = (nextNormalSeed + 1) >>> 0;
  state = createMatch({ seed });
  playerOrders = [];
  resetView();
  startOverlay.hidden = true;
  endOverlay.hidden = true;
  drawNow();
  startClock('player');
}

function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: (event.clientX - rect.left) * (VIEW_WIDTH / rect.width),
    y: (event.clientY - rect.top) * (VIEW_HEIGHT / rect.height),
  };
}

function planetForId(id) {
  if (!state || id === null || id === undefined) return null;
  return state.planets.find((planet) => planet.id === id) || null;
}

function commitPendingSource(hit) {
  if (pendingSource === null || pendingSource === hit) return;
  if (!view.sources.includes(pendingSource)) view.sources.push(pendingSource);
  pendingSource = null;
}

function queueOrders(target) {
  if (!planetForId(target)) return;
  for (const sourceId of view.sources) {
    if (sourceId === target) continue;
    const source = planetForId(sourceId);
    if (!source || source.owner !== 0) continue;
    playerOrders.push({ from: sourceId, to: target });
  }
}

function onMouseDown(event) {
  if (event.button !== 0 || loopMode !== 'player') return;
  const point = eventPoint(event);
  if (!point) return;
  const hit = planetAt(state, point.x, point.y);
  const planet = planetForId(hit);
  if (!planet || planet.owner !== 0) return;

  event.preventDefault();
  dragging = true;
  pendingSource = null;
  view.sources = [hit];
  view.pointer = point;
  view.target = hit;
  canvas.classList.add('is-dragging');
  drawNow();
}

function onMouseMove(event) {
  if (!dragging || loopMode !== 'player') return;
  const point = eventPoint(event);
  if (!point) return;
  const hit = planetAt(state, point.x, point.y);
  commitPendingSource(hit);

  if (hit !== null && !view.sources.includes(hit)) {
    const planet = planetForId(hit);
    if (planet && planet.owner === 0) pendingSource = hit;
  }

  view.pointer = point;
  view.target = hit;
  drawNow();
}

function onMouseUp(event) {
  if (!dragging || loopMode !== 'player') return;
  const point = eventPoint(event);
  const hit = point ? planetAt(state, point.x, point.y) : null;
  commitPendingSource(hit);

  if (hit !== null && !view.sources.includes(hit)) {
    queueOrders(hit);
  }

  resetView();
  drawNow();
}

function onWindowBlur() {
  if (!dragging) return;
  resetView();
  drawNow();
}

canvas.addEventListener('mousedown', onMouseDown);
window.addEventListener('mousemove', onMouseMove);
window.addEventListener('mouseup', onMouseUp);
window.addEventListener('blur', onWindowBlur);
playButton.addEventListener('click', startNormalMatch);
playAgainButton.addEventListener('click', startNormalMatch);

window.addEventListener('keydown', (event) => {
  if (sceneMode || event.repeat || startOverlay.hidden) return;
  if (event.key === 'Enter' || event.key === ' ' || event.code === 'Space') {
    event.preventDefault();
    startNormalMatch();
  }
});

if (sceneMode) {
  startOverlay.hidden = true;
  endOverlay.hidden = true;
  state = createMatch({ seed: initialSeed });
  resetView();
  drawNow();

  const fleets = {
    ready: true,
    tick: state.tick,
    advance(n) {
      stopClock();
      const count = Number.isFinite(Number(n))
        ? Math.max(0, Math.floor(Number(n)))
        : 0;
      for (let i = 0; i < count; i += 1) {
        step(state, autoOrders(state));
      }
      drawNow();
      fleets.tick = state.tick;
      return state.tick;
    },
  };
  window.fleets = fleets;

  if (hasScene && !stepMode) startClock('demo');
} else {
  startOverlay.hidden = false;
  endOverlay.hidden = true;
  state = createMatch({ seed: initialSeed });
  resetView();
  drawNow();
}
