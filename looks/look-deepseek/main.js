import { step, TICK, WIDTH, HEIGHT } from '../../game/rules/index.js';
import { SCENES, startScene } from '../../game/scenes.js';
import { createRenderer } from './gl.js';
import { createOverlay } from './overlay.js';

const params = new URLSearchParams(location.search);
const sceneName = params.get('scene') ?? 'wide-battle';
const scene = SCENES[sceneName];
if (!scene) {
  throw new Error(`No scene '${sceneName}'. Scenes: ${Object.keys(SCENES).join(', ')}`);
}

const stepMode = params.get('step') === '1';
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const RECORDED = new Set(['wide-battle', 'planet-close', 'planet-taken', 'chain', 'last-planet', 'ships']);
const seed = Number.isSafeInteger(seedParam) ? seedParam : (RECORDED.has(sceneName) ? 16 : 1);

const TARGET_TICK = {
  opening: 0,
  battle: 590,
  capture: 667,
  shield: 400,
  start: 0,
  'wide-battle': 5640,
  'planet-close': 5200,
  'planet-taken': 7735,
  chain: 8990,
  'last-planet': 9250,
  ships: 8834,
  crowd: 150,
};

const EFFECT_LIFE = {
  shot: 22,
  died: 78,
  captured: 190,
  launch: 54,
  built: 26,
  shieldEnd: 30,
};

const canvas = document.getElementById('game');
const overlayCanvas = document.createElement('canvas');
overlayCanvas.id = 'overlay';
overlayCanvas.setAttribute('aria-hidden', 'true');
document.body.appendChild(overlayCanvas);

const renderer = createRenderer(canvas, { WIDTH, HEIGHT });
if (!renderer) throw new Error('This look needs WebGL2');
const overlay = createOverlay(overlayCanvas);

let state;
let effects = [];
let visualTick = 0;
let camera = { x: 0, y: 0, w: WIDTH, h: HEIGHT, zoomed: false };

function ingest(events) {
  for (const e of events) {
    if (e.type === 'shot') {
      effects.push({ type: 'shot', side: e.side, x: e.x, y: e.y, tx: e.tx, ty: e.ty, born: visualTick });
    } else if (e.type === 'died') {
      effects.push({ type: 'died', side: e.side, id: e.ship, x: e.x, y: e.y, born: visualTick });
    } else if (e.type === 'captured') {
      const p = state.planets[e.planet];
      effects.push({
        type: 'captured', side: e.to, x: p.x, y: p.y, radius: p.radius,
        seed: (p.id + 1) * 97 + (e.to === 'blue' ? 17 : 43), born: visualTick,
      });
    } else if (e.type === 'launch') {
      const a = state.planets[e.from], b = state.planets[e.to];
      effects.push({
        type: 'launch', side: e.side, x: a.x, y: a.y, tx: b.x, ty: b.y,
        radius: a.radius, born: visualTick,
      });
    } else if (e.type === 'built') {
      const p = state.planets[e.planet];
      const a = (e.ship * 2.399963) % (Math.PI * 2);
      effects.push({
        type: 'built', side: e.side, x: p.x + Math.cos(a) * (p.radius + 15),
        y: p.y + Math.sin(a) * (p.radius + 15), born: visualTick,
      });
    } else if (e.type === 'shieldEnd') {
      const p = state.planets[e.planet];
      effects.push({ type: 'shieldEnd', side: e.side, x: p.x, y: p.y, radius: p.radius, born: visualTick });
    }
  }
}

function pruneEffects() {
  if (!effects.length) return;
  effects = effects.filter((e) => visualTick - e.born <= (EFFECT_LIFE[e.type] ?? 0));
}

// One 1/60 s simulation step. visualTick keeps moving after the match is
// decided so that the last explosion can build and settle, as it does in
// the game; every visual parameter is derived from this tick, never a clock.
function stepOnce() {
  const events = step(state, scene.orders(state));
  visualTick++;
  ingest(events);
  pruneEffects();
}

function draw() {
  state.effects = effects;
  renderer.draw(state, visualTick, camera, effects);
  overlay.draw(state, visualTick, {
    x: camera.x, y: camera.y, w: camera.w, h: camera.h,
  }, camera.zoomed);
}

function resize() {
  renderer.resize();
  const w = canvas.width, h = canvas.height;
  if (overlayCanvas.width !== w || overlayCanvas.height !== h) {
    overlayCanvas.width = w;
    overlayCanvas.height = h;
  }
}

resize();

if (stepMode) {
  state = startScene(sceneName, seed);
  state.effects = effects;

  // Use every program once before anyone can see ready.
  renderer.warm(state);
  overlay.draw(state, visualTick, { x: 0, y: 0, w: WIDTH, h: HEIGHT }, false);
  glFinish();

  window.fleets = {
    ready: true,
    tick: state.tick,
    advance(n) {
      const count = Math.max(0, Math.floor(Number(n) || 0));
      for (let i = 0; i < count; i++) stepOnce();
      this.tick = state.tick;
      draw();
      return state.tick;
    },
    look(x, y, width) {
      x = Number(x); y = Number(y); width = Number(width);
      if (!(width > 0)) throw new Error(`look needs a width above 0, not ${width}`);
      camera = {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
        w: width,
        h: width * HEIGHT / WIDTH,
        zoomed: true,
      };
      draw();
    },
  };
} else {
  // Real-time playback starts two seconds before the scene's chosen moment
  // and loops through it. The loop is cut from simulation ticks, not time.
  const target = TARGET_TICK[sceneName] ?? 0;
  const startTick = Math.max(0, target - 120);
  const endTick = target + 180;

  state = startScene(sceneName, seed);
  state.effects = effects;
  for (let i = 0; i < startTick; i++) stepOnce();
  pruneEffects();

  const snapshot = JSON.stringify(state);
  const baseVisualTick = visualTick;

  renderer.warm(state);
  draw();
  glFinish();

  window.fleets = {
    ready: true,
    tick: state.tick,
    advance(n) {
      const count = Math.max(0, Math.floor(Number(n) || 0));
      for (let i = 0; i < count; i++) stepOnce();
      this.tick = state.tick;
      draw();
      return state.tick;
    },
    look(x, y, width) {
      x = Number(x); y = Number(y); width = Number(width);
      if (!(width > 0)) throw new Error(`look needs a width above 0, not ${width}`);
      camera = {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
        w: width,
        h: width * HEIGHT / WIDTH,
        zoomed: true,
      };
      draw();
    },
  };

  function resetLoop() {
    state = JSON.parse(snapshot);
    effects = [];
    visualTick = baseVisualTick;
    state.effects = effects;
  }

  window.addEventListener('resize', () => {
    resize();
    draw();
  });

  let last = null;
  let acc = 0;
  function frame(now) {
    if (last !== null) acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (acc >= TICK) {
      stepOnce();
      acc -= TICK;
      if (visualTick >= endTick) {
        resetLoop();
        acc = 0;
        break;
      }
    }
    draw();
    window.fleets.tick = state.tick;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function glFinish() {
  renderer.gl.finish();
}
