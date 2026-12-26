/**
 * The Fleets look: WebGL2 renderer setup, resolution, warm-up and fallback.
 *
 * What each part is given, and when it draws
 * ------------------------------------------
 * index.js creates the battle canvas (WebGL2) and the marks canvas (2D) after
 * #game, chooses their backing sizes, compiles every program, and calls the
 * four modules in a fixed order for each frame. Each module owns its own
 * shaders, buffers and drawing code, so one can change without touching
 * another:
 *
 *   worlds.js  createWorlds(gl) -> { draw(frame), drawEffects(frame) }
 *              Given the live WebGL2 context only. `draw` paints the sky and
 *              all planets in one full-screen pass (first in the frame).
 *              `drawEffects` paints a falling planet's eclipse, shock wave,
 *              spokes and embers with one additive instanced pass (last in
 *              the frame, over ships). Also owns createCamera() and the
 *              start intro, end/last-planet lean-in and look rectangle.
 *
 *   ships.js   createShips(gl) -> { draw(frame) }
 *              Given the live WebGL2 context only. Paints engine wakes, both
 *              instanced hull groups, then shots, ship deaths, wrecks and
 *              build/launch light. Called once, between worlds.draw and
 *              worlds.drawEffects.
 *
 *   marks.js   createMarks(canvas) -> { draw(frame) }
 *              Given its own 2D canvas (sized to screen dots, drawn in
 *              1280x720 logical space). Paints owner rings, defense arcs,
 *              count badges, flying-fleet badges, the score and the drag.
 *              Called after all WebGL passes; the drag draws last.
 *
 * frame = {
 *   state, flight, view, camera, tick, reducedMotion, warm, width, height,
 * }
 *
 * A mistake in one module never blanks the screen: each module is set up and
 * drawn in its own try/catch. When WebGL2 is missing, `?look=simple` is set,
 * both WebGL modules fail, or the context is lost, `available` turns false and
 * page.js draws the simple look (render.js + flight) on #game. When the
 * context comes back the WebGL modules are rebuilt and warmed again.
 *
 * Resolution: the battle backing is at most 1600x900. `?dots=full` uses the
 * screen's own dots. Otherwise the largest 16:9 tier that fits the screen is
 * used, and in live play (never step mode) late frames drop 1600x900 ->
 * 1280x720 -> 960x540. Marks always use screen dots (device pixel ratio).
 */

import {
  VIEW_WIDTH,
  VIEW_HEIGHT,
} from '../render.js';
import { createWorlds, createCamera, sanitizeLook } from './worlds.js';
import { createShips } from './ships.js';
import { createMarks } from './marks.js';

export const RESOLUTION_TIERS = [
  { width: 1600, height: 900 },
  { width: 1280, height: 720 },
  { width: 960, height: 540 },
];
export const MAX_DRAW_CALLS = 40;
export const MAX_DEVICE_PIXEL_RATIO = 4;
export const SLOW_FRAME_MS = 33.4;
export const SLOW_FRAMES_TO_DROP = 24;

const REQUIRED_GL2 = [
  'createShader',
  'shaderSource',
  'compileShader',
  'getShaderParameter',
  'getShaderInfoLog',
  'createProgram',
  'attachShader',
  'linkProgram',
  'getProgramParameter',
  'getProgramInfoLog',
  'useProgram',
  'getUniformLocation',
  'uniform1f',
  'uniform1i',
  'uniform2f',
  'uniform3f',
  'uniform4f',
  'uniform4fv',
  'createBuffer',
  'bindBuffer',
  'bufferData',
  'bufferSubData',
  'createVertexArray',
  'bindVertexArray',
  'enableVertexAttribArray',
  'vertexAttribPointer',
  'vertexAttribDivisor',
  'drawArrays',
  'drawArraysInstanced',
  'viewport',
  'disable',
  'enable',
  'blendFunc',
  'blendEquation',
  'getParameter',
];

export function isWebGL2Context(gl) {
  if (!gl || (typeof gl !== 'object' && typeof gl !== 'function')) return false;
  if (
    typeof WebGL2RenderingContext !== 'undefined' &&
    !(gl instanceof WebGL2RenderingContext)
  ) {
    return false;
  }
  for (const name of REQUIRED_GL2) {
    if (typeof gl[name] !== 'function') return false;
  }
  try {
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) return false;
    const version = gl.getParameter(gl.VERSION);
    if (typeof version === 'string' && !/WebGL 2\.0/i.test(version)) return false;
  } catch {
    return false;
  }
  return true;
}

export function safeDevicePixelRatio(value) {
  const ratio = Number(value);
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(MAX_DEVICE_PIXEL_RATIO, Math.max(0.5, ratio));
}

export function initialTierIndex(cssWidth, dpr = 1) {
  const dotsW = Math.max(1, Number(cssWidth) || 1) * safeDevicePixelRatio(dpr);
  for (let i = 0; i < RESOLUTION_TIERS.length; i += 1) {
    if (dotsW >= RESOLUTION_TIERS[i].width) return i;
  }
  return RESOLUTION_TIERS.length - 1;
}

export function battleResolutionFor({
  cssWidth,
  cssHeight,
  dpr = 1,
  dotsFull = false,
  tierIndex = null,
}) {
  const width = Math.max(1, Number(cssWidth) || 1);
  const height = Math.max(1, Number(cssHeight) || 1);
  const ratio = safeDevicePixelRatio(dpr);
  if (dotsFull) {
    return {
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio)),
    };
  }
  const index =
    Number.isInteger(tierIndex) && tierIndex >= 0 && tierIndex < RESOLUTION_TIERS.length
      ? tierIndex
      : initialTierIndex(width, ratio);
  const tier = RESOLUTION_TIERS[index];
  return { width: tier.width, height: tier.height };
}

export function marksResolutionFor({ cssWidth, cssHeight, dpr = 1 }) {
  const width = Math.max(1, Number(cssWidth) || 1);
  const height = Math.max(1, Number(cssHeight) || 1);
  const ratio = safeDevicePixelRatio(dpr);
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

// Tracks the 1600x900 -> 1280x720 -> 960x540 drop in live play. Step mode and
// ?dots=full never adapt.
export function createFrameBudget({
  initialTier = 0,
  stepMode = false,
  dotsFull = false,
  slowFrameMs = SLOW_FRAME_MS,
  slowFramesToDrop = SLOW_FRAMES_TO_DROP,
} = {}) {
  return {
    tier: Math.max(0, Math.min(RESOLUTION_TIERS.length - 1, initialTier | 0)),
    slowFrames: 0,
    lastTime: null,
    observe(nowMs) {
      if (stepMode || dotsFull) return { changed: false, tier: this.tier };
      const now = Number(nowMs);
      if (!Number.isFinite(now)) return { changed: false, tier: this.tier };
      if (this.lastTime === null) {
        this.lastTime = now;
        return { changed: false, tier: this.tier };
      }
      const dt = now - this.lastTime;
      this.lastTime = now;
      if (!(dt > 0) || dt > 400) return { changed: false, tier: this.tier };
      if (dt > slowFrameMs) this.slowFrames += 1;
      else this.slowFrames = Math.max(0, this.slowFrames - 2);
      if (
        this.slowFrames >= slowFramesToDrop &&
        this.tier < RESOLUTION_TIERS.length - 1
      ) {
        this.tier += 1;
        this.slowFrames = 0;
        return { changed: true, tier: this.tier };
      }
      return { changed: false, tier: this.tier };
    },
  };
}

function readParam(params, name) {
  if (!params) return null;
  if (typeof params.get === 'function') return params.get(name);
  return params[name] ?? null;
}

function readRect(canvas, fallback) {
  if (canvas && typeof canvas.getBoundingClientRect === 'function') {
    try {
      const rect = canvas.getBoundingClientRect();
      if (rect && Number.isFinite(rect.width) && Number.isFinite(rect.height)) {
        return { width: rect.width, height: rect.height };
      }
    } catch {
      // Fall through to the fallback size.
    }
  }
  return fallback;
}

function findCanvas(document, id, fallback) {
  if (!document) return null;
  let canvas = null;
  if (typeof document.getElementById === 'function') {
    canvas = document.getElementById(id);
  }
  if (canvas) return canvas;
  if (typeof document.createElement !== 'function') return null;
  try {
    canvas = document.createElement('canvas');
    canvas.id = id;
    if (typeof canvas.setAttribute === 'function') {
      canvas.setAttribute('aria-hidden', 'true');
    }
    const host = fallback && (fallback.parentNode || fallback.parentElement);
    if (host && typeof host.appendChild === 'function') {
      host.appendChild(canvas);
      return canvas;
    }
  } catch {
    return null;
  }
  return null;
}

function nowMs(window) {
  try {
    if (window && window.performance && typeof window.performance.now === 'function') {
      return window.performance.now();
    }
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
  } catch {
    // Fall through to Date.now.
  }
  return Date.now();
}

function warnOnce(label, error) {
  if (warnOnce.seen[label]) return;
  warnOnce.seen[label] = true;
  try {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`Fleets look: ${label} disabled:`, error);
    }
  } catch {
    // A missing console must not break the screen.
  }
}
warnOnce.seen = Object.create(null);

export function createLook({
  document,
  window,
  gameCanvas,
  battleCanvas = null,
  marksCanvas = null,
  params = null,
  stepMode = false,
  forceSimple = false,
  onFallbackChange = null,
} = {}) {
  const forceSimpleByQuery = readParam(params, 'look') === 'simple';
  const dotsFull = readParam(params, 'dots') === 'full';
  let mode = 'simple';
  let fallbackReason = forceSimple || forceSimpleByQuery ? 'look=simple' : null;
  let worlds = null;
  let ships = null;
  let marks = null;
  let gl = null;
  let lost = false;
  let warmed = false;
  let lookRect = null;
  let lastResolution = { width: VIEW_WIDTH, height: VIEW_HEIGHT };
  let lastMarksResolution = { width: VIEW_WIDTH, height: VIEW_HEIGHT };
  let tierIndex = null;
  let budget = null;
  let onContextLost = null;
  let onContextRestored = null;
  const camera = createCamera();

  const fallbackSize = {
    width: gameCanvas && Number.isFinite(gameCanvas.width) ? gameCanvas.width : VIEW_WIDTH,
    height: gameCanvas && Number.isFinite(gameCanvas.height) ? gameCanvas.height : VIEW_HEIGHT,
  };

  function setCanvasVisible(visible) {
    for (const canvas of [battleCanvas, marksCanvas]) {
      if (canvas && canvas.style) {
        canvas.style.display = visible ? '' : 'none';
      }
    }
  }

  function emitFallbackChange() {
    if (typeof onFallbackChange === 'function') {
      try {
        onFallbackChange(mode, fallbackReason);
      } catch {
        // The page redraw must never break the look.
      }
    }
  }

  function fail(reason) {
    mode = 'simple';
    fallbackReason = reason;
    setCanvasVisible(false);
    emitFallbackChange();
  }

  function resize() {
    const rect = readRect(battleCanvas || gameCanvas, {
      width: fallbackSize.width,
      height: fallbackSize.height,
    });
    const cssWidth = rect.width > 0 ? rect.width : VIEW_WIDTH;
    const cssHeight = rect.height > 0 ? rect.height : VIEW_HEIGHT;
    const dpr = safeDevicePixelRatio(window ? window.devicePixelRatio : 1);
    if (tierIndex === null) {
      tierIndex = initialTierIndex(cssWidth, dpr);
      budget = createFrameBudget({ initialTier: tierIndex, stepMode, dotsFull });
    }
    const battle = battleResolutionFor({
      cssWidth,
      cssHeight,
      dpr,
      dotsFull,
      tierIndex,
    });
    const marksRes = marksResolutionFor({ cssWidth, cssHeight, dpr });
    if (battleCanvas) {
      if (battleCanvas.width !== battle.width) battleCanvas.width = battle.width;
      if (battleCanvas.height !== battle.height) battleCanvas.height = battle.height;
    }
    if (marksCanvas) {
      if (marksCanvas.width !== marksRes.width) marksCanvas.width = marksRes.width;
      if (marksCanvas.height !== marksRes.height) marksCanvas.height = marksRes.height;
    }
    lastResolution = battle;
    lastMarksResolution = marksRes;
    return { battle, marks: marksRes };
  }

  const api = {
    get mode() {
      return mode;
    },
    get fallbackReason() {
      return fallbackReason;
    },
    get available() {
      return mode === 'webgl' && !lost && (worlds !== null || ships !== null);
    },
    get resolution() {
      return { ...lastResolution };
    },
    get marksResolution() {
      return { ...lastMarksResolution };
    },
    get dotsFull() {
      return dotsFull;
    },
    get worldRenderer() {
      return worlds;
    },
    get shipRenderer() {
      return ships;
    },
    get markRenderer() {
      return marks;
    },
    resize,
    look(x, y, width) {
      lookRect = sanitizeLook({ x, y, width });
      return lookRect ? { ...lookRect } : null;
    },
    reset() {
      camera.reset();
    },
    warm(input) {
      return runDraw(input, true);
    },
    draw(input) {
      return runDraw(input, false);
    },
    destroy() {
      if (battleCanvas && typeof battleCanvas.removeEventListener === 'function') {
        if (onContextLost) battleCanvas.removeEventListener('webglcontextlost', onContextLost);
        if (onContextRestored) {
          battleCanvas.removeEventListener('webglcontextrestored', onContextRestored);
        }
      }
    },
  };

  if (forceSimple || forceSimpleByQuery) {
    setCanvasVisible(false);
    return api;
  }

  const resolvedBattle = battleCanvas || findCanvas(document, 'battle', gameCanvas);
  const resolvedMarks = marksCanvas || findCanvas(document, 'marks', gameCanvas);
  if (!resolvedBattle) {
    fallbackReason = 'no-canvas';
    setCanvasVisible(false);
    return api;
  }
  battleCanvas = resolvedBattle;
  marksCanvas = resolvedMarks;

  try {
    gl = battleCanvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch (error) {
    gl = null;
    warnOnce('webgl2-context', error);
  }
  if (!isWebGL2Context(gl)) {
    fallbackReason = 'no-webgl2';
    setCanvasVisible(false);
    return api;
  }

  if (marksCanvas) {
    try {
      marks = createMarks(marksCanvas);
    } catch (error) {
      marks = null;
      warnOnce('marks', error);
    }
  }

  function buildWebGLModules() {
    let builtWorlds = null;
    let builtShips = null;
    try {
      builtWorlds = createWorlds(gl);
    } catch (error) {
      builtWorlds = null;
      warnOnce('worlds', error);
    }
    try {
      builtShips = createShips(gl);
    } catch (error) {
      builtShips = null;
      warnOnce('ships', error);
    }
    return { worlds: builtWorlds, ships: builtShips };
  }

  const built = buildWebGLModules();
  worlds = built.worlds;
  ships = built.ships;
  if (!worlds && !ships) {
    fallbackReason = 'webgl-failed';
    setCanvasVisible(false);
    return api;
  }
  mode = 'webgl';
  fallbackReason = null;
  warmed = false;
  setCanvasVisible(true);
  resize();

  onContextLost = function handleContextLost(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    lost = true;
    warmed = false;
    fail('context-lost');
  };

  onContextRestored = function handleContextRestored() {
    lost = false;
    const rebuilt = buildWebGLModules();
    worlds = rebuilt.worlds;
    ships = rebuilt.ships;
    if (!worlds && !ships) {
      fail('context-restore-failed');
      return;
    }
    mode = 'webgl';
    fallbackReason = null;
    warmed = false;
    tierIndex = null;
    budget = null;
    setCanvasVisible(true);
    emitFallbackChange();
  };

  if (battleCanvas && typeof battleCanvas.addEventListener === 'function') {
    battleCanvas.addEventListener('webglcontextlost', onContextLost);
    battleCanvas.addEventListener('webglcontextrestored', onContextRestored);
  }

  function buildFrame(input, warm) {
    const safe = input || {};
    const state = safe.state || null;
    const flight = safe.flight || null;
    const view = safe.view || {};
    const tick =
      flight && Number.isFinite(Number(flight.tick))
        ? Number(flight.tick)
        : state && Number.isFinite(Number(state.tick))
          ? Number(state.tick)
          : 0;
    const reducedMotion = view.reducedMotion === true;
    const touching = safe.touching === true;
    const cameraView = lookRect
      ? { ...view, look: lookRect }
      : { ...view };
    if (touching) {
      cameraView.touch = true;
      cameraView.dragging = true;
    }
    const cameraRect = camera.update({ state, flight, view: cameraView, tick, reducedMotion });
    return {
      state,
      flight,
      view,
      camera: cameraRect,
      tick,
      reducedMotion,
      warm,
      width: battleCanvas.width,
      height: battleCanvas.height,
    };
  }

  function markBroken(which, error) {
    warnOnce(which, error);
    if (which === 'worlds') {
      worlds = null;
    } else if (which === 'ships') {
      ships = null;
    } else if (which === 'marks') {
      marks = null;
    }
    if (!worlds && !ships) {
      fail('draw-failed');
    }
  }

  function clearFallback(result) {
    if (!gl) return;
    try {
      gl.clearColor(0.02, 0.035, 0.08, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } catch {
      void result;
    }
  }

  function drawMarksSafe(frame) {
    if (!marks) return;
    try {
      marks.draw(frame);
    } catch (error) {
      markBroken('marks', error);
    }
  }

  function runDraw(input, warm) {
    if (mode !== 'webgl' || lost) return false;
    resize();
    if (!warm && budget) {
      const step = budget.observe(nowMs(window));
      if (step.changed) {
        tierIndex = step.tier;
        resize();
      }
    }
    if (!warm && !warmed) {
      runDraw(input, true);
    }
    const frame = buildFrame(input, warm);
    if (!frame.state) return false;
    // Reduced motion is enforced here as well as inside the look modules, so
    // a later replacement module cannot bring flashes back: capture events
    // are hidden from worlds and transient effect events from ships, and the
    // additive world pass is skipped. Normal play is unchanged.
    const calm = frame.reducedMotion && !frame.warm;
    let worldFrame = frame;
    let shipsFrame = frame;
    if (calm) {
      const state = frame.state;
      const flight = frame.flight;
      const quietState =
        state && Array.isArray(state.events)
          ? {
              ...state,
              events: state.events.filter((event) => !event || event.type !== 'capture'),
            }
          : state;
      const quietFlight =
        flight && Array.isArray(flight.events)
          ? {
              ...flight,
              events: flight.events.filter(
                (event) =>
                  !event ||
                  (event.type !== 'capture' &&
                    event.type !== 'death' &&
                    event.type !== 'build' &&
                    event.type !== 'launch'),
              ),
            }
          : flight;
      worldFrame = { ...frame, state: quietState, flight: quietFlight };
      shipsFrame = { ...frame, flight: quietFlight };
    }
    if (!worlds) {
      clearFallback(frame);
    }
    if (worlds) {
      try {
        worlds.draw(worldFrame);
      } catch (error) {
        markBroken('worlds', error);
      }
    }
    if (ships) {
      try {
        ships.draw(shipsFrame);
      } catch (error) {
        markBroken('ships', error);
      }
    }
    if (worlds && !calm) {
      try {
        worlds.drawEffects(worldFrame);
      } catch (error) {
        markBroken('worlds', error);
      }
    }
    drawMarksSafe(frame);
    if (warm) {
      warmed = true;
      try {
        if (gl && typeof gl.finish === 'function') gl.finish();
      } catch {
        // finish() is only a hint before the first tap.
      }
    }
    return api.available;
  }

  return api;
}
