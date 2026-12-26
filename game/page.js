import {
  canRaiseShield,
  createMatch,
  raiseShield,
  step,
  winner,
  TICK_RATE,
  DT,
} from './rules/world.js';
import { chooseOrders, autoOrders } from './rules/rival.js';
import { draw, planetAt, VIEW_WIDTH, VIEW_HEIGHT } from './render.js';
import { createFlight } from './draw/flight.js';
import { createLook } from './draw/index.js';
import {
  advanceHold,
  applyHit,
  beginHold,
  canStartPointer,
  clearHold,
  consumeGesture,
  createGesture,
  holdMovedBeyondSlop,
  resetGesture,
  sampleSegment,
  startGesture,
  takeOrders,
} from './gesture.js';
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
const MAX_LABEL_SCALE = 1.4;
const END_HOLD_TICKS = 4 * TICK_RATE;
export const SCENE_SHIELDS = {
  shield: { planet: 6, raiseAtTick: 4390 },
};
const PREVENTED_GESTURES = [
  'touchmove',
  'contextmenu',
  'gesturestart',
  'gesturechange',
  'gestureend',
  'selectstart',
  'dblclick',
];

function readSeed(raw) {
  if (raw === null || raw.trim() === '') return 1;
  const value = Number(raw);
  return Number.isInteger(value) ? value : 1;
}

export function createPage({ document, window }) {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const battleCanvas =
    typeof document.getElementById === 'function' ? document.getElementById('battle') : null;
  const marksCanvas =
    typeof document.getElementById === 'function' ? document.getElementById('marks') : null;
  const startOverlay = document.getElementById('start-overlay');
  const endOverlay = document.getElementById('end-overlay');
  const endTitle = document.getElementById('end-title');
  const endReason = document.getElementById('end-reason');
  const playButton = document.getElementById('play');
  const playAgainButton = document.getElementById('play-again');

  const params = new URLSearchParams(window.location.search);
  const hasScene = params.has('scene');
  const sceneName = hasScene ? params.get('scene') : null;
  const stepMode = params.get('step') === '1';
  const sceneMode = hasScene || stepMode;
  const sceneShield = sceneMode && sceneName ? SCENE_SHIELDS[sceneName] || null : null;
  let sceneShieldRaised = false;

  const initialSeed = readSeed(params.get('seed'));
  let nextNormalSeed = (initialSeed + 1) >>> 0;
  let state = null;
  let flight = null;
  let playerOrders = [];
  let loopMode = null;
  let frameHandle = null;
  let lastFrameTime = null;
  let accumulator = 0;
  let look = null;
  let endingResult = null;
  let endingRemaining = 0;
  let simpleCanvasCleared = false;
  let fingerDown = false;
  const view = createGesture();
  view.labelScale = 1;
  let lookRenderer = null;
  try {
    lookRenderer = createLook({
      document,
      window,
      gameCanvas: canvas,
      battleCanvas,
      marksCanvas,
      params,
      stepMode,
      forceSimple: params.get('look') === 'simple',
      onFallbackChange: () => {
        simpleCanvasCleared = false;
        if (state) drawNow();
      },
    });
  } catch {
    lookRenderer = null;
  }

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

  function labelScaleForCanvas() {
    if (typeof canvas.getBoundingClientRect !== 'function') return 1;
    const rect = canvas.getBoundingClientRect();
    const width = rect && Number.isFinite(rect.width) ? rect.width : 0;
    if (width <= 0) return 1;
    return Math.min(MAX_LABEL_SCALE, Math.max(1, VIEW_WIDTH / width));
  }

  function prefersReducedMotion() {
    if (typeof window.matchMedia !== 'function') return false;
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
    } catch {
      return false;
    }
  }

  function drawNow() {
    view.labelScale = labelScaleForCanvas();
    view.reducedMotion = prefersReducedMotion();
    if (!state) return;
    if (flight) {
      view.bodies = flight.bodies;
      view.shots = flight.shots;
      view.events = flight.events;
      view.visualTick = flight.tick;
    } else {
      delete view.bodies;
      delete view.shots;
      delete view.events;
      delete view.visualTick;
    }
    if (look) view.look = look;
    else delete view.look;
    if (lookRenderer && lookRenderer.available) {
      const drew = lookRenderer.draw({ state, flight, view, stepMode, touching: fingerDown });
      if (drew) {
        if (!simpleCanvasCleared) {
          if (typeof ctx.clearRect === 'function') {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
          }
          simpleCanvasCleared = true;
        }
        return;
      }
    }
    simpleCanvasCleared = false;
    draw(ctx, state, view);
  }

  function resetView() {
    const pointerId = view.pointerId;
    fingerDown = false;
    resetGesture(view);
    canvas.classList.remove('is-dragging');
    if (pointerId !== null && typeof canvas.releasePointerCapture === 'function') {
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        // The pointer may already be released or never captured.
      }
    }
  }

  function clearConsumedPointer() {
    if (view.consumedPointerId === null) return false;
    const pointerId = view.consumedPointerId;
    view.consumedPointerId = null;
    view.touch = false;
    view.pointerType = null;
    if (typeof canvas.releasePointerCapture === 'function') {
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        // The pointer may already be released or never captured.
      }
    }
    return true;
  }

  function consumeCurrentGesture() {
    consumeGesture(view);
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
    if (flight) flight.step(state);
    if (!winner(state)) advanceHeldShield();
  }

  function advanceHeldShield() {
    if (!view.hold) return;
    const planetId = view.hold.planetId;
    const canRaise = canRaiseShield(state, planetId);
    if (advanceHold(view, canRaise) === 'raise') {
      raiseShield(state, planetId);
      consumeCurrentGesture();
    }
  }

  function applySceneShield() {
    if (!sceneShield || sceneShieldRaised || !state) return;
    if (state.tick < sceneShield.raiseAtTick) return;
    sceneShieldRaised = true;
    if (state.tick !== sceneShield.raiseAtTick) return;
    const planet = planetForId(sceneShield.planet);
    if (planet && planet.owner === 0 && canRaiseShield(state, planet.id)) {
      raiseShield(state, planet.id);
    }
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
        const result = winner(state);
        if (result) {
          const captured = (state.events || []).some(
            (event) => event.type === 'capture' && event.tick === state.tick,
          );
          if (captured) {
            resetView();
            endingResult = result;
            endingRemaining = END_HOLD_TICKS;
            loopMode = 'ending';
            break;
          }
          finishMatch(result);
          return;
        }
      } else if (loopMode === 'ending') {
        if (flight) flight.step(state);
        endingRemaining -= 1;
        if (endingRemaining <= 0) {
          finishEnding();
          return;
        }
      } else {
        step(state, autoOrders(state));
        applySceneShield();
        if (flight) flight.step(state);
        if (window.fleets) window.fleets.tick = state.tick;
      }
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
    endingResult = null;
    endingRemaining = 0;
    resetView();
    drawNow();
    showEnd(result);
  }

  function finishEnding() {
    if (!endingResult) {
      stopClock();
      return;
    }
    finishMatch(endingResult);
  }

  function startNormalMatch() {
    if (startOverlay.hidden && endOverlay.hidden) return;
    stopClock();
    const seed = nextNormalSeed;
    nextNormalSeed = (nextNormalSeed + 1) >>> 0;
    state = createMatch({ seed });
    flight = createFlight(state);
    playerOrders = [];
    look = null;
    if (lookRenderer) lookRenderer.look(null, null, null);
    if (lookRenderer && typeof lookRenderer.reset === 'function') lookRenderer.reset();
    endingResult = null;
    endingRemaining = 0;
    resetView();
    drawNow();
    startOverlay.hidden = true;
    endOverlay.hidden = true;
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

  function isOwned(hit) {
    const planet = planetForId(hit);
    return Boolean(planet && planet.owner === 0);
  }

  function hitAt(x, y, touch) {
    return planetAt(state, x, y, { touch });
  }

  function trackPoint(point, touch) {
    let hit = null;
    if (touch) {
      for (const sample of sampleSegment(view.pointer, point)) {
        hit = hitAt(sample.x, sample.y, true);
        applyHit(view, hit, isOwned(hit));
      }
    } else {
      hit = hitAt(point.x, point.y, false);
      applyHit(view, hit, isOwned(hit));
    }
    view.pointer = point;
    view.target = hit;
    return hit;
  }

  function queueOrders(target, sources) {
    if (!planetForId(target)) return;
    for (const sourceId of sources) {
      if (sourceId === target) continue;
      const source = planetForId(sourceId);
      if (!source || source.owner !== 0) continue;
      playerOrders.push({ from: sourceId, to: target });
    }
  }

  function cancelDrag() {
    if (!view.dragging) return;
    resetView();
    drawNow();
  }

  function onPointerDown(event) {
    if (loopMode === 'ending') {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      finishEnding();
      return;
    }
    if (loopMode !== 'player') return;
    if (!fingerDown) {
      fingerDown = true;
      drawNow();
    }
    if (view.consumedPointerId !== null) return;
    if (view.dragging) {
      if (event.pointerId !== view.pointerId) {
        cancelDrag();
      }
      return;
    }
    if (!canStartPointer(event)) return;
    const point = eventPoint(event);
    if (!point) return;
    const pointerType = event.pointerType === 'touch' ? 'touch' : 'mouse';
    const hit = hitAt(point.x, point.y, pointerType === 'touch');
    if (!isOwned(hit)) return;

    event.preventDefault();
    startGesture(view, { pointerId: event.pointerId, pointerType, hit, point });
    beginHold(view, hit, point, canRaiseShield(state, hit));
    canvas.classList.add('is-dragging');
    if (typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic events and older engines may not have a capturable pointer.
      }
    }
    drawNow();
  }

  function onEndingTap(event) {
    if (loopMode !== 'ending') return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    finishEnding();
  }

  function onPointerMove(event) {
    if (!view.dragging || loopMode !== 'player') return;
    if (event.pointerId !== view.pointerId) return;
    const point = eventPoint(event);
    if (!point) return;
    if (view.hold) {
      if (!holdMovedBeyondSlop(view, point)) {
        view.hold.canRaise = canRaiseShield(state, view.hold.planetId);
        return;
      }
      clearHold(view);
    }
    trackPoint(point, view.touch);
    drawNow();
  }

  function onPointerUp(event) {
    if (view.consumedPointerId !== null && event.pointerId === view.consumedPointerId) {
      clearConsumedPointer();
      drawNow();
      return;
    }
    if (!view.dragging || loopMode !== 'player') return;
    if (event.pointerId !== view.pointerId) return;
    const point = eventPoint(event);
    if (view.hold) {
      if (!point || !holdMovedBeyondSlop(view, point)) {
        resetView();
        drawNow();
        return;
      }
      clearHold(view);
    }
    if (point) {
      trackPoint(point, view.touch);
    } else {
      applyHit(view, null, false);
      view.target = null;
    }
    const orders = takeOrders(view);
    resetView();
    if (orders.target !== null) {
      queueOrders(orders.target, orders.sources);
    }
    drawNow();
  }

  function onPointerCancel(event) {
    if (view.dragging && event.pointerId === view.pointerId) {
      cancelDrag();
      return;
    }
    if (view.consumedPointerId !== null && event.pointerId === view.consumedPointerId) {
      clearConsumedPointer();
      drawNow();
    }
  }

  function onLostPointerCapture(event) {
    if (!view.dragging || event.pointerId !== view.pointerId) return;
    cancelDrag();
  }

  function onWindowBlur() {
    fingerDown = false;
    if (view.dragging) {
      cancelDrag();
      return;
    }
    if (clearConsumedPointer()) drawNow();
  }

  function onVisibilityChange() {
    if (document.hidden || document.visibilityState === 'hidden') {
      fingerDown = false;
    }
    if (document.hidden || document.visibilityState === 'hidden') {
      if (view.dragging) {
        cancelDrag();
      } else if (clearConsumedPointer()) {
        drawNow();
      }
    }
  }

  function preventDuringMatch(event) {
    if (loopMode !== 'player') return;
    event.preventDefault();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerdown', onEndingTap);
  window.addEventListener('pointerdown', (event) => {
    if (loopMode !== 'player') return;
    if (!fingerDown) {
      fingerDown = true;
      drawNow();
    }
    void event;
  });
  window.addEventListener('pointerup', () => {
    fingerDown = false;
  });
  window.addEventListener('pointercancel', () => {
    fingerDown = false;
  });
  window.addEventListener('resize', () => {
    if (state) drawNow();
  });
  canvas.addEventListener('lostpointercapture', onLostPointerCapture);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('lostpointercapture', onLostPointerCapture);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  for (const type of PREVENTED_GESTURES) {
    window.addEventListener(type, preventDuringMatch, { passive: false });
  }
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
    flight = createFlight(state);
    applySceneShield();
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
          if (!winner(state)) {
            step(state, autoOrders(state));
            applySceneShield();
          }
          if (flight) flight.step(state);
        }
        drawNow();
        fleets.tick = state.tick;
        fleets.visualTick = flight ? flight.tick : state.tick;
        return state.tick;
      },
      look(x, y, width) {
        const nx = Number(x);
        const ny = Number(y);
        const nw = Number(width);
        look =
          Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nw) && nw > 0
            ? { x: nx, y: ny, width: nw }
            : null;
        if (lookRenderer && typeof lookRenderer.look === 'function') {
          if (look) lookRenderer.look(look.x, look.y, look.width);
          else lookRenderer.look(null, null, null);
        }
        return look;
      },
    };
    window.fleets = fleets;

    if (hasScene && !stepMode) startClock('demo');
  } else {
    state = createMatch({ seed: initialSeed });
    flight = createFlight(state);
    resetView();
    drawNow();
    startOverlay.hidden = false;
    endOverlay.hidden = true;
  }

  return {
    get state() {
      return state;
    },
    get tick() {
      return state ? state.tick : 0;
    },
    get view() {
      return view;
    },
    get loopMode() {
      return loopMode;
    },
    get dragging() {
      return view.dragging;
    },
    get flight() {
      return flight;
    },
  };
}
