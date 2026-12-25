#!/usr/bin/env node
// Eyes that see motion. Plays fixed scenes of the game in a headless browser
// and saves what a person would have watched:
//
//   node .github/eyes/see.mjs battle --out /tmp/look
//
//   battle-strip.jpg    12 moments, each with its time, on one sheet
//   battle-phone.jpg    3 of them at the size of a phone held sideways
//   battle/01.jpg ...   each moment at 1280x720
//   battle.mp4          with --clip: every frame, for people (needs ffmpeg)
//   report.json         how long frames took, and what they asked of the GPU
//
// They are JPEGs, a tenth of the size of PNGs, since an agent's model is sent
// every picture it opened again with each later step, and refuses them past
// about 10 MB together. --png makes them PNGs, for people.
//
//   node see.mjs [scene ...] [--from CHECKOUT] [--out FOLDER] [--page game/index.html]
//                [--at TICK] [--every TICKS] [--look X,Y,WIDTH]
//                [--clip] [--clip-size 1280x720] [--png] [--no-phone] [--no-times]
//                [--reduced] [--query NAME=VALUE]
//
// --at, --every and --look play the scene from another moment, faster or
// slower, or closer: --every 3 shows what one explosion does.
//
// Scenes are the ones in scenes.json with a "motion"; name one without and it
// gets the default. The page is opened at PAGE?scene=NAME&seed=N&step=1 and
// speaks window.fleets, as CHECKS.md says. Any page that does can be looked
// at, so a sketch in a folder of its own works like the game.
//
//   "motion": { "every": 15, "frames": 12, "look": [x, y, width] }
//     every    ticks between moments (60 is a second)
//     look     the part of the 1280x720 map to look at, for a close-up; left
//              out, the whole screen. A page with a camera has
//              window.fleets.look(x, y, width), which fills the canvas with
//              that part from the next draw on. One without is drawn larger,
//              and cut out.
//     sizes    true, with a look: NAME-phone.jpg then shows that part three
//              ways, side by side. Close; as a phone draws it, dot for dot,
//              where a phone's dots are three times finer than this sheet's;
//              and as small as it is in the hand.
//
// --reduced plays it for a person whose system asks for less motion, and
// --query look=simple adds that to the page's address.
//
// see.mjs --touch plays instead: at the size of a phone it taps Play, presses on
// a home planet, sweeps slowly across a second one to the middle of the map and
// lets go. Then it starts another drag, which the phone interrupts. It saves
// touch.jpg, with the finger marked.
//
// The browser is $CHROME, or google-chrome, or what get-browser.sh fetches.
// It draws with no graphics card, so its frame times are far slower than a
// phone's. Compare them with main's on the same machine, never with a budget.

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIDTH = 1280, HEIGHT = 720;
const PHONE = { width: 844, height: 390 }, PHONE_DOTS = 3;
const MAX_FRAMES = 18, MAX_TICKS = 100_000;
const READY_MS = Number(process.env.READY_MS || 15_000);
const SCENE_MS = Number(process.env.SCENE_MS || 180_000);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

function options(argv) {
  const o = { scenes: [], motion: {}, at: null, touch: false, query: '', reduced: false, from: '.', out: null, page: 'game/index.html', clip: false, png: false, clipSize: [WIDTH, HEIGHT], phone: true, times: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i] ?? fail(`${a} needs a value`);
    if (a === '--from') o.from = value();
    else if (a === '--out') o.out = value();
    else if (a === '--page') o.page = value();
    else if (a === '--at') o.at = Number(value());
    else if (a === '--every') o.motion.every = Number(value());
    else if (a === '--look') o.motion.look = value().split(',').map(Number);
    else if (a === '--query') o.query += `&${value()}`;
    else if (a === '--touch') o.touch = true;
    else if (a === '--reduced') o.reduced = true;
    else if (a === '--clip') o.clip = true;
    else if (a === '--png') o.png = true;
    else if (a === '--clip-size') {
      o.clipSize = value().split('x').map(Number);
      if (o.clipSize.length !== 2 || o.clipSize.some((n) => !(n >= 64 && n <= 3840 && n % 2 === 0))) fail('--clip-size is WIDTHxHEIGHT, both even');
    } else if (a === '--no-phone') o.phone = false;
    else if (a === '--no-times') o.times = false;
    else if (a.startsWith('--')) fail(`unknown option ${a}`);
    else o.scenes.push(a);
  }
  o.out ??= mkdtempSync(join(tmpdir(), 'look-'));
  return o;
}

function fail(why) {
  console.error(`see.mjs: ${why}`);
  process.exit(2);
}

// The scenes to play, with their motion filled in, or an error that says what
// is wrong with scenes.json.
export function chosen(listed, names, { at = null, motion = {} } = {}) {
  if (!Array.isArray(listed)) throw new Error('scenes.json must be a list');
  const all = names.length ? names.map((n) => listed.find((s) => s?.name === n) ?? n) : listed.filter((s) => s?.motion);
  return all.map((s) => {
    if (typeof s === 'string') throw new Error(`no scene '${s}' in scenes.json. It has: ${listed.map((l) => l?.name).join(', ')}`);
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(s.name ?? '')) throw new Error(`${JSON.stringify(s.name)} is not a scene's name`);
    s = { ...s, ticks: at ?? s.ticks, motion: { ...s.motion, ...motion } };
    const whole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (!Number.isSafeInteger(s.seed)) throw new Error(`${s.name} needs a whole number as its seed`);
    if (!whole(s.ticks, 0, MAX_TICKS)) throw new Error(`${s.name} needs ticks from 0 to ${MAX_TICKS}`);
    const { every = 15, frames = 12, look = [0, 0, WIDTH], sizes = false } = s.motion;
    if (!whole(every, 1, 600)) throw new Error(`${s.name}: motion.every is 1 to 600 ticks`);
    if (!whole(frames, 1, MAX_FRAMES)) throw new Error(`${s.name}: motion.frames is 1 to ${MAX_FRAMES}`);
    const [x, y, w] = look;
    if (look.length !== 3 || !look.every(Number.isFinite) || w < 80 || x < 0 || y < 0 || x + w > WIDTH || y + (w * HEIGHT) / WIDTH > HEIGHT + 0.01) {
      throw new Error(`${s.name}: motion.look is [x, y, width] inside the ${WIDTH}x${HEIGHT} map, at least 80 wide`);
    }
    if (sizes === true && w > 320) throw new Error(`${s.name}: motion.sizes needs a look at most 320 wide`);
    return { name: s.name, seed: s.seed, ticks: s.ticks, every, frames, look, sizes: sizes === true };
  });
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  if (spawnSync('google-chrome', ['--version'], { stdio: 'ignore' }).status === 0) return 'google-chrome';
  if (!existsSync('/tmp/fleets-browser/chrome')) console.error('Getting a browser, once for this sandbox...');
  return execFileSync('bash', [join(dirname(fileURLToPath(import.meta.url)), 'get-browser.sh')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

async function serve(from) {
  const root = realpathSync(from);
  const server = createServer((req, res) => {
    try {
      const path = realpathSync(resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!path.startsWith(root + sep)) throw new Error('outside');
      const body = readFileSync(path);
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

// Chrome, spoken to over a pipe, so nothing is installed. Not over its
// WebSocket: Node drops a message there that is over 4 MB, and one sheet of a
// rich scene is more than that.
async function browser({ reduced = false } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'eyes-'));
  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--hide-scrollbars', '--mute-audio',
    // Without these two a page gets no WebGL at all on a machine with no graphics card.
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ...(process.env.CHROME_FLAGS?.split(' ').filter(Boolean) ?? []),
    '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-dev-shm-usage',
    // An agent's sandbox, itself the wall, lets Chrome make none of its own.
    ...(process.env.EYES_NO_SANDBOX === '1' || !process.env.CI ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [, , , asks, answers] = chrome.stdio;
  let last = 0, said = '', gone = null;
  const waiting = new Map(), listeners = new Map();
  const ended = (why) => {
    gone ??= new Error(`the browser stopped (${why}): ${said.slice(-2000)}`);
    for (const { no } of waiting.values()) no(gone);
    waiting.clear();
  };
  chrome.on('error', (e) => ended(e.message));
  chrome.on('exit', (code, signal) => ended(code ?? signal));
  chrome.stderr.on('data', (d) => { said = (said + d).slice(-20_000); });
  asks.on('error', () => {});
  // Each message ends with a zero byte, and may come in many pieces.
  let pieces = [];
  answers.on('data', (d) => {
    for (let end; (end = d.indexOf(0)) !== -1; d = d.subarray(end + 1)) {
      const m = JSON.parse(Buffer.concat([...pieces, d.subarray(0, end)]).toString());
      pieces = [];
      if (!m.id) { listeners.get(m.sessionId)?.(m); continue; }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.no(new Error(m.error.message)); else w?.done(m.result);
    }
    if (d.length) pieces.push(d);
  });
  const send = (method, params = {}, sessionId) => new Promise((done, no) => {
    if (gone) return no(gone);
    waiting.set(++last, { done, no });
    asks.write(`${JSON.stringify({ id: last, method, params, sessionId })}\0`);
  });
  await within(30_000, 'the browser did not start', send('Browser.getVersion')).catch((e) => { chrome.kill('SIGKILL'); throw e; });

  // A page of its own, with nothing kept from another.
  async function page(url, { width, height, scale }, before) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (method, params) => send(method, params, sessionId);
    const errors = [];
    listeners.set(sessionId, (m) => {
      if (m.method !== 'Runtime.exceptionThrown') return;
      const d = m.params.exceptionDetails;
      errors.push(d.exception?.description ?? d.text);
    });
    await cmd('Runtime.enable');
    await cmd('Page.enable');
    await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    if (reduced) await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    if (before) await cmd('Page.addScriptToEvaluateOnNewDocument', { source: before });
    const run = async (expression) => {
      const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      if (errors.length) throw new Error(errors[0]);
      return r.result.value;
    };
    const touch = async (type, at) => {
      await cmd('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
      if (errors.length) throw new Error(errors[0]);
    };
    const shot = async (clip, as = { format: 'png', optimizeForSpeed: true }) => (await cmd('Page.captureScreenshot', { ...as, ...(clip && { clip: { ...clip, scale: 1 } }) })).data;
    const goto = (to) => cmd('Page.navigate', { url: to });
    const close = () => send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    if (url) {
      await cmd('Page.navigate', { url });
      const until = Date.now() + READY_MS;
      while (!(await run('location.href !== "about:blank" && document.readyState === "complete" && window.fleets?.ready === true'))) {
        if (Date.now() > until) throw new Error(`window.fleets.ready was not true after ${READY_MS / 1000} s`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await run('document.fonts.ready.then(() => true)');
    }
    return { run, shot, touch, goto, close };
  }
  async function close() {
    if (!gone) {
      const ended = new Promise((done) => chrome.once('exit', done));
      send('Browser.close').catch(() => {});
      const late = setTimeout(() => chrome.kill('SIGKILL'), 5000);
      await ended;
      clearTimeout(late);
    }
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  return { page, close };
}

// Runs in the page before the game: remembers its canvases and counts what
// it asks of WebGL, which is the same on every machine.
const COUNTERS = `(() => {
  const all = [], n = { draws: 0, vertices: 0, uploaded: 0 };
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const c = get.call(this, kind, ...rest);
    if (c && !all.includes(c)) all.push(c);
    return c;
  };
  const wrap = (o, name, count) => { const f = o?.[name]; if (f) o[name] = function (...a) { count(a); return f.apply(this, a); }; };
  for (const G of [self.WebGL2RenderingContext?.prototype, self.WebGLRenderingContext?.prototype]) {
    if (!G) continue;
    wrap(G, 'drawArrays', (a) => { n.draws++; n.vertices += a[2]; });
    wrap(G, 'drawElements', (a) => { n.draws++; n.vertices += a[1]; });
    wrap(G, 'drawArraysInstanced', (a) => { n.draws++; n.vertices += a[2] * a[3]; });
    wrap(G, 'drawElementsInstanced', (a) => { n.draws++; n.vertices += a[1] * a[4]; });
    for (const b of ['bufferData', 'bufferSubData']) wrap(G, b, (a) => { for (const x of a) if (x?.byteLength) { n.uploaded += x.byteLength; break; } });
  }
  self.__eyes = {
    n,
    kinds: () => [...new Set(all.filter((c) => c.canvas.isConnected).map((c) => c instanceof CanvasRenderingContext2D ? '2d' : 'webgl'))],
    // Waits until what was asked for is drawn.
    finish() {
      for (const c of all) {
        if (!c.canvas.isConnected) continue;
        if (c.getImageData) c.getImageData(0, 0, 1, 1); else c.readPixels(0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, new Uint8Array(4));
      }
    },
  };
})()`;

// Steps one tick at a time, as a game at 60 a second does, timing each frame.
const TIMES = (frames) => `(() => {
  const e = self.__eyes, script = [], drawn = [];
  self.fleets.advance(1); e.finish();
  const was = { ...e.n };
  for (let i = 0; i < ${frames}; i++) {
    const t0 = performance.now();
    self.fleets.advance(1);
    const t1 = performance.now();
    e.finish();
    script.push(t1 - t0); drawn.push(performance.now() - t0);
  }
  const at = (l, p) => +[...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))].toFixed(1);
  const per = (k) => Math.round((e.n[k] - was[k]) / ${frames});
  return { drawn_with: e.kinds(), frame_ms: at(drawn, 0.5), slow_frame_ms: at(drawn, 0.95), script_ms: at(script, 0.5),
    draw_calls: per('draws'), vertices: per('vertices'), uploaded_kb: Math.round(per('uploaded') / 1024) };
})()`;

// One sheet of pictures, made by the browser itself.
const SHEET = (cells, columns, width, height, png) => `(async () => {
  const cells = ${JSON.stringify(cells)}, cols = ${columns}, w = ${width}, h = ${height}, gap = 4;
  const c = document.createElement('canvas');
  c.width = cols * (w + gap) - gap; c.height = Math.ceil(cells.length / cols) * (h + gap) - gap;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await Promise.all(cells.map(async ({ png, label, finger, real }, i) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
    const x = (i % cols) * (w + gap), y = Math.floor(i / cols) * (h + gap);
    if (real) {
      // Not scaled: its own dots, in the middle.
      g.fillStyle = '#000'; g.fillRect(x, y, w, h);
      g.drawImage(image, x + Math.round((w - image.width) / 2), y + Math.round((h - image.height) / 2));
    } else g.drawImage(image, x, y, w, h);
    if (finger) { g.strokeStyle = '#f0f'; g.lineWidth = 3; g.beginPath(); g.arc(x + finger[0], y + finger[1], 16, 0, 7); g.stroke(); }
    g.font = '600 15px sans-serif';
    g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(x, y + h - 22, g.measureText(label).width + 12, 22);
    g.fillStyle = '#fff'; g.fillText(label, x + 6, y + h - 6);
  }));
  return c.toDataURL('${png ? 'image/png' : 'image/jpeg'}', 0.9).split(',')[1];
})()`;

// Opens a scene on the part of the map it looks at. Returns the page, and
// what to cut out of it for a picture `width` wide.
async function open(chrome, url, [x, y, w], width, before) {
  const whole = w === WIDTH;
  const page = await chrome.page(url, { width: WIDTH, height: HEIGHT, scale: width / WIDTH }, before);
  if (whole || await page.run(`typeof window.fleets.look === 'function' && (window.fleets.look(${x}, ${y}, ${w}), true)`)) {
    return { page, cut: { x: 0, y: 0, width: WIDTH, height: HEIGHT } };
  }
  // No camera of its own: draw everything as many times larger.
  await page.close();
  return { page: await chrome.page(url, { width: WIDTH, height: HEIGHT, scale: width / w }, before), cut: { x, y, width: w, height: (w * HEIGHT) / WIDTH } };
}

const seconds = (ticks) => `${(ticks / 60).toFixed(2)} s`;
const save = (path, data) => writeFileSync(path, Buffer.from(data, 'base64'));
const kind = (o) => (o.png ? 'png' : 'jpg');

async function see(chrome, origin, o, scene) {
  const { name, seed, ticks, every, frames, look, sizes } = scene;
  const url = `${origin}/${o.page}?scene=${name}&seed=${seed}&step=1${o.query}`;
  const jobs = [];

  // The strip, at full size.
  jobs.push((async () => {
    const { page, cut } = await open(chrome, url, look, WIDTH);
    try {
      mkdirSync(join(o.out, name), { recursive: true });
      const cells = [];
      for (let i = 0; i < frames; i++) {
        await page.run(`Promise.resolve(window.fleets.advance(${i ? every : ticks})).then(() => true)`);
        const png = await page.shot(cut);
        save(join(o.out, name, `${String(i + 1).padStart(2, '0')}.${kind(o)}`), o.png ? png : await page.shot(cut, { format: 'jpeg', quality: 90 }));
        cells.push({ png, label: `${i + 1}   ${seconds(ticks + i * every)}` });
      }
      const sheet = await chrome.page(null, { width: 64, height: 64, scale: 1 });
      try { save(join(o.out, `${name}-strip.${kind(o)}`), await sheet.run(SHEET(cells, 3, 512, 288, o.png))); } finally { await sheet.close(); }
    } finally { await page.close(); }
  })());

  // The same three moments, close and at a phone's size, for a scene of ships.
  if (o.phone && sizes) jobs.push((async () => {
    const at = [...new Set([0, Math.floor(frames / 2), frames - 1])].map((i) => ticks + i * every);
    const take = async (page, cut) => {
      const pngs = [];
      let now = 0;
      for (const t of at) {
        await page.run(`Promise.resolve(window.fleets.advance(${t - now})).then(() => true)`);
        now = t;
        pngs.push(await page.shot(cut));
      }
      await page.close();
      return pngs;
    };
    const phone = async (scale) => {
      const page = await chrome.page(url, { ...PHONE, scale });
      // Where the map is on the screen: its largest canvas.
      const [x, y, w, h] = (await page.run(`(() => { const r = [...document.querySelectorAll('canvas')].map((c) => c.getBoundingClientRect()).sort((a, b) => b.width - a.width)[0]; return r ? [r.x, r.y, r.width, r.height] : [0, 0, 0, 0]; })()`)).map(Number);
      if (!(w > 0) || x < -1 || y < -1 || x + w > PHONE.width + 1 || y + h > PHONE.height + 1) {
        throw new Error(`the canvas does not fit a phone's screen: it is ${Math.round(w)}x${Math.round(h)} at ${Math.round(x)},${Math.round(y)}, and the screen is ${PHONE.width}x${PHONE.height}. Size it with CSS to fit the window, as game/style.css does`);
      }
      const k = w / WIDTH;
      return take(page, { x: x + look[0] * k, y: y + look[1] * k, width: look[2] * k, height: (look[2] * k * HEIGHT) / WIDTH });
    };
    const near = async () => { const { page, cut } = await open(chrome, url, look, WIDTH); return take(page, cut); };
    const [close, dots, hand] = await Promise.all([near(), phone(PHONE_DOTS), phone(1)]);
    const cells = at.flatMap((t, i) => [
      { png: close[i], label: `${seconds(t)}   close` },
      { png: dots[i], label: 'on a phone, dot for dot', real: true },
      { png: hand[i], label: 'as small as in the hand', real: true },
    ]);
    const sheet = await chrome.page(null, { width: 64, height: 64, scale: 1 });
    try { save(join(o.out, `${name}-phone.${kind(o)}`), await sheet.run(SHEET(cells, 3, 640, 360, o.png))); } finally { await sheet.close(); }
  })());

  // Three moments as a phone shows them, the whole screen.
  else if (o.phone) jobs.push((async () => {
    const page = await chrome.page(url, { ...PHONE, scale: 1 });
    try {
      const cells = [];
      let now = 0;
      for (const i of new Set([0, Math.floor(frames / 2), frames - 1])) {
        const at = ticks + i * every;
        await page.run(`Promise.resolve(window.fleets.advance(${at - now})).then(() => true)`);
        now = at;
        cells.push({ png: await page.shot(), label: seconds(at) });
      }
      const sheet = await chrome.page(null, { width: 64, height: 64, scale: 1 });
      try { save(join(o.out, `${name}-phone.${kind(o)}`), await sheet.run(SHEET(cells, 1, PHONE.width, PHONE.height, o.png))); } finally { await sheet.close(); }
    } finally { await page.close(); }
  })());
  await settle(jobs);
}

// Alone, after the pictures, so nothing else takes its processor.
async function time(chrome, origin, o, scene) {
  const { name, seed, ticks, every, frames } = scene;
  const page = await chrome.page(`${origin}/${o.page}?scene=${name}&seed=${seed}&step=1${o.query}`, { width: WIDTH, height: HEIGHT, scale: 1 }, COUNTERS);
  try {
    // The middle of the strip, where there is most to draw.
    await page.run(`Promise.resolve(window.fleets.advance(${ticks + Math.floor(frames / 2) * every})).then(() => true)`);
    return await page.run(TIMES(12));
  } finally { await page.close(); }
}

// Every second tick is a frame of a clip at 30 a second.
async function clip(chrome, origin, o, scene) {
  const { name, seed, ticks, every, frames, look } = scene;
  const [cw, ch] = o.clipSize;
  const { page, cut } = await open(chrome, `${origin}/${o.page}?scene=${name}&seed=${seed}&step=1${o.query}`, look, cw);
  const to = join(o.out, `${name}.mp4`);
  const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '30', '-i', '-',
    '-vf', `scale=${cw}:${ch}`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', to], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => { ffmpeg.on('error', () => no(new Error('--clip needs ffmpeg'))); ffmpeg.on('exit', (c) => (c ? no(new Error(`ffmpeg: ${c}`)) : ok())); });
  done.catch(() => {});
  ffmpeg.stdin.on('error', () => {});
  try {
    const total = Math.ceil((every * frames) / 2);
    for (let i = 0; i < total; i++) {
      await page.run(`Promise.resolve(window.fleets.advance(${i ? 2 : ticks})).then(() => true)`);
      const png = await page.shot(cut);
      if (!ffmpeg.stdin.write(Buffer.from(png, 'base64'))) await Promise.race([new Promise((r) => ffmpeg.stdin.once('drain', r)), done]);
    }
    ffmpeg.stdin.end();
    await done;
  } finally { ffmpeg.stdin.destroy(); await page.close(); }
}

// A few seconds of real play by touch, in the game's own time. Its places are
// the map's: two of the player's planets, and the large one in the middle.
async function touch(chrome, origin, o) {
  const page = await chrome.page(null, { ...PHONE, scale: 1 });
  const cells = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const take = async (label, finger) => cells.push({ png: await page.shot(), label, finger });
  try {
    await page.goto(`${origin}/${o.page}?seed=1${o.query}`);
    // The game has loaded and drawn twice, however slow its first frame is.
    for (;;) {
      const drawn = await page.run(`location.href !== 'about:blank' && document.readyState === 'complete' && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`).catch(() => false);
      if (drawn) break;
      await wait(100);
    }
    await wait(1500);
    await take('the start');
    // Where the button and the map are on this screen.
    const [play, map] = await page.run(`(() => {
      const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
      const button = [...document.querySelectorAll('button')].find((b) => /^play$/i.test(b.textContent.trim()) && b.getClientRects().length);
      const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => box(b)[2] - box(a)[2])[0];
      return [button ? box(button) : null, canvas ? box(canvas) : null];
    })()`);
    if (!play || !map) throw new Error(play ? 'there is no canvas' : 'the start screen has no button that says Play');
    const tap = [play[0] + play[2] / 2, play[1] + play[3] / 2];
    const at = (x, y) => [map[0] + (x / WIDTH) * map[2], map[1] + (y / HEIGHT) * map[3]];
    const home = at(242, 205), second = at(380, 360), prize = at(640, 360);
    const between = (a, b, part) => a.map((n, i) => n + (b[i] - n) * part);
    await page.touch('touchStart', tap);
    await page.touch('touchEnd');
    await wait(1200);
    await take('tapped Play', tap);
    await page.touch('touchStart', home);
    await wait(300);
    await take('pressed on a planet', home);
    for (const [label, finger] of [
      ['dragging', between(home, second, 0.5)], ['across a second planet', second],
      ['on to the target', between(second, prize, 0.5)], ['over the target', prize],
    ]) {
      await page.touch('touchMove', finger);
      await wait(250);
      await take(label, finger);
    }
    await page.touch('touchEnd');
    for (const ms of [200, 1000, 2000]) { await wait(ms); await take('let go'); }
    await page.touch('touchStart', home);
    await page.touch('touchMove', between(home, prize, 0.5));
    await wait(250);
    await take('another drag', between(home, prize, 0.5));
    await page.touch('touchCancel');
    await wait(500);
    await take('interrupted: nothing is sent');
    const sheet = await chrome.page(null, { width: 64, height: 64, scale: 1 });
    try { save(join(o.out, `touch.${kind(o)}`), await sheet.run(SHEET(cells, 2, PHONE.width, PHONE.height, o.png))); } finally { await sheet.close(); }
  } finally { await page.close(); }
  console.log(`  ${resolve(o.out, `touch.${kind(o)}`)}`);
}

// The page is measured by code it could replace, so only numbers and the two
// known kinds of drawing are kept of what it says.
function plain(times) {
  if (!times) return undefined;
  const { drawn_with, ...numbers } = times;
  return {
    drawn_with: ['2d', 'webgl'].filter((k) => Array.isArray(drawn_with) && drawn_with.includes(k)),
    ...Object.fromEntries(['frame_ms', 'slow_frame_ms', 'script_ms', 'draw_calls', 'vertices', 'uploaded_kb'].map((k) => [k, Number(numbers[k])])),
  };
}

// Waits for all of them, then fails with the first failure.
async function settle(jobs) {
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') throw r.reason;
}

const within = (ms, what, promise) => {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(what)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

async function main() {
  const o = options(process.argv.slice(2));
  if (o.touch) {
    mkdirSync(o.out, { recursive: true });
    const site = await serve(o.from), chrome = await browser(o);
    try { await within(SCENE_MS, 'it took too long', touch(chrome, site.origin, o)); } finally { await chrome.close(); site.close(); }
    return;
  }
  let scenes;
  try {
    scenes = chosen(JSON.parse(readFileSync(join(o.from, 'scenes.json'), 'utf8')), o.scenes, o);
    if (!existsSync(join(o.from, o.page))) throw new Error(`there is no ${o.page} in ${resolve(o.from)}`);
  } catch (e) { fail(e.message); }
  if (!scenes.length) { console.log('No scene in scenes.json has a "motion".'); return; }

  const started = Date.now();
  mkdirSync(o.out, { recursive: true });
  const site = await serve(o.from);
  const chrome = await browser(o);
  const report = {};
  let failed = 0;
  const attempt = async (scene, work, ms = SCENE_MS) => {
    try { return await within(ms, 'it took too long', work()); } catch (e) {
      failed++;
      report[scene.name] = { ...report[scene.name], error: String(e.message).slice(0, 1500) };
      // One line, so a page's words cannot start a line of their own in GitHub's log.
      const why = JSON.stringify(report[scene.name].error);
      console.log(process.env.CI ? `::error title=Scene ${scene.name}::${why.replaceAll('%', '%25')}` : `${scene.name}: FAILED ${why}`);
    }
  };
  try {
    const queue = [...scenes];
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, Math.floor(cpus().length / 2))) }, async () => {
      for (let s; (s = queue.shift());) await attempt(s, () => see(chrome, site.origin, o, s));
    }));
    for (const s of scenes) {
      if (report[s.name]?.error) continue;
      if (o.times) report[s.name] = plain(await attempt(s, () => time(chrome, site.origin, o, s))) ?? report[s.name];
      // A clip is a picture for every 30th of a second, so it gets longer.
      const longer = Math.ceil((s.every * s.frames) / 2) * 1500 * Math.max(1, (o.clipSize[0] * o.clipSize[1]) / (WIDTH * HEIGHT));
      if (o.clip && !report[s.name]?.error) await attempt(s, () => clip(chrome, site.origin, o, s), SCENE_MS + longer);
    }
  } finally { await chrome.close(); site.close(); }
  writeFileSync(join(o.out, 'report.json'), JSON.stringify(report, null, 2) + '\n');

  for (const { name } of scenes) {
    const r = report[name];
    if (r?.error) continue;
    console.log(`\n${name}`);
    for (const sheet of ['strip', 'phone'].map((s) => `${name}-${s}.${kind(o)}`)) if (existsSync(join(o.out, sheet))) console.log(`  ${resolve(o.out, sheet)}`);
    console.log(`  ${resolve(o.out, name)}/01.${kind(o)} ...  one moment each, 1280x720`);
    if (o.clip) console.log(`  ${resolve(o.out, `${name}.mp4`)}`);
    if (r) console.log(`  ${r.drawn_with.join(' and ')}: a frame ${r.frame_ms} ms (slowest ${r.slow_frame_ms}), of which script ${r.script_ms}; ${r.draw_calls} draw calls, ${r.vertices} vertices, ${r.uploaded_kb} KB sent. No graphics card: compare, do not judge.`);
  }
  if (process.env.CI && o.times) {
    // As an annotation, which an agent can read where it cannot read logs.
    const said = scenes.filter(({ name }) => report[name]?.frame_ms).map(({ name }) => `${name} ${Number(report[name].frame_ms)} ms, ${Number(report[name].draw_calls)} draw calls`);
    console.log(`::notice title=Frame times of ${o.from === 'before' ? 'main' : 'this change'}, with no graphics card::${said.join('; ')}`);
  }
  console.log(`\nTook ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
