/**
 * Ships, wakes, shots, deaths and wrecks, drawn in WebGL2.
 *
 * Owns two instanced hull meshes (side 0: one slim blue hull with swept
 * wings; side 1: two amber hulls side by side with a gap) and two instanced
 * additive light layers (behind the hulls and in front of them). It is given
 * only a live WebGL2 context:
 *
 *   const ships = createShips(gl);
 *   ships.draw(frame);   // wakes, hulls and forward light, once per frame
 *
 * frame = {
 *   state, flight, view, camera, tick, reducedMotion, warm,
 *   width, height,              // backing pixels of the battle canvas
 * }
 *
 * Every living flight body is one hull instance (weighted bodies stay one
 * hull; the counts live in marks.js). A body orbiting behind its world
 * (body.z < 0) carries an occluder index so hull and trail fragments inside
 * that world's disc are discarded. Hull group counts are reset at the top of
 * fillHullInstances on every single frame.
 */

import {
  VIEW_WIDTH,
  VIEW_HEIGHT,
  worldToCanvas,
} from '../render.js';
import {
  PLANET_DRAW_SCALE,
  SIDE_RGB,
  SIDE_RGB_LIGHT,
  NEUTRAL_RGB,
} from '../theme.js';

const TAU = Math.PI * 2;
const MAX_PLANETS = 12;
const MAX_FX = 9000;
const FLOATS_PER_FX = 13;
const FLOATS_PER_HULL_VERT = 9;
const FLOATS_PER_HULL_INSTANCE = 8;
const SHOT_TICKS = 12;

const HULL_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec3 aColor;
layout(location = 2) in vec2 aNormal;
layout(location = 3) in vec2 aShadeMat;
layout(location = 4) in vec2 iPos;
layout(location = 5) in vec2 iCS;
layout(location = 6) in vec4 iMode; // occluder+1, phase, scale, engine

uniform vec4 uCam;
uniform float uTick;
out vec3 vColor;
out vec2 vNormal;
out float vMat;
out float vPhase;
out vec2 vLocal;
out vec2 vWorld;
out float vOcc;
out float vEngine;

void main() {
  float sc = max(iMode.z, 0.01);
  float c = iCS.x;
  float s = iCS.y;
  vec2 rel = vec2(aPos.x * c - aPos.y * s, aPos.x * s + aPos.y * c) * sc;
  vec2 world = iPos + rel;
  vec2 uv = (world - uCam.xy) / uCam.zw;
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  vColor = aColor;
  vNormal = vec2(aNormal.x * c - aNormal.y * s, aNormal.x * s + aNormal.y * c);
  vMat = aShadeMat.y;
  vPhase = iMode.y;
  vLocal = aPos;
  vWorld = world;
  vOcc = iMode.x;
  vEngine = iMode.w;
  if (vMat < 0.5) vColor *= aShadeMat.x;
}`;

const HULL_FS = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vNormal;
in float vMat;
in float vPhase;
in vec2 vLocal;
in vec2 vWorld;
in float vOcc;
in float vEngine;
out vec4 outColor;

uniform float uTick;
uniform int uPlanetCount;
uniform vec4 uPlanets[12];

void main() {
  if (vOcc > 0.5) {
    int idx = int(vOcc - 0.5);
    if (idx >= 0 && idx < 12 && idx < uPlanetCount) {
      vec4 pl = uPlanets[idx];
      if (length(vWorld - pl.xy) < pl.z * 0.985) discard;
    }
  }

  vec3 c = vColor;
  vec2 L = normalize(vec2(-0.58, -0.64));
  float light = 0.64 + 0.36 * clamp(dot(normalize(vNormal), L), -0.25, 1.0);
  c *= light;

  if (vMat > 1.5) {
    // Engine throats: hotter and whiter as the ship speeds up.
    float e = clamp(vEngine, 0.0, 1.0);
    float flicker = 0.93 + 0.11 * sin(uTick * 0.71 + vPhase * 2.13);
    c = mix(c * 0.55, c * 2.2 + vec3(0.16, 0.20, 0.24) * e, 0.25 + 0.75 * e) * flicker;
  } else if (vMat > 0.5) {
    // Canopy glass and lit accent strips catch the upper-left sun.
    c *= 1.08 + 0.09 * sin(uTick * 0.23 + vPhase);
    c += vec3(0.10, 0.13, 0.15) * smoothstep(0.2, 0.85, -vLocal.x - vLocal.y);
  }
  outColor = vec4(c, 1.0);
}`;

const FX_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCenter;
layout(location = 1) in vec4 aShape;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec3 aParam;

uniform vec4 uCam;
out vec2 vP;
out vec4 vColor;
out vec3 vInfo;
out vec2 vWorld;
out float vOcc;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0,
                     (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  float c = cos(aShape.z);
  float s = sin(aShape.z);
  vec2 local = corner * aShape.xy;
  local = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = aCenter + local;
  vec2 uv = (world - uCam.xy) / uCam.zw;
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  vP = corner;
  vColor = aColor;
  vInfo = vec3(aShape.w, aParam.x, aParam.y);
  vWorld = world;
  vOcc = aParam.z;
}`;

const FX_FS = `#version 300 es
precision highp float;
in vec2 vP;
in vec4 vColor;
in vec3 vInfo;
in vec2 vWorld;
in float vOcc;
out vec4 outColor;

uniform int uPlanetCount;
uniform vec4 uPlanets[12];

void main() {
  if (vOcc > 0.5) {
    int idx = int(vOcc - 0.5);
    if (idx >= 0 && idx < 12 && idx < uPlanetCount) {
      vec4 pl = uPlanets[idx];
      if (length(vWorld - pl.xy) < pl.z * 0.985) discard;
    }
  }

  float kind = vInfo.x;
  float p1 = vInfo.y;
  float p2 = vInfo.z;
  float amount = 0.0;

  if (kind < 0.5) {
    float r2 = dot(vP, vP);
    float body = exp(-r2 * 4.6) * (1.0 - smoothstep(0.72, 1.0, r2));
    float core = exp(-r2 * 24.0) * 0.55;
    float rim = p1 > 0.5
      ? smoothstep(0.45, 0.78, sqrt(r2)) * (1.0 - smoothstep(0.82, 1.0, sqrt(r2))) * 0.34
      : 0.0;
    amount = body * (1.0 - 0.38 * p1) + core + rim;
  } else if (kind < 1.5) {
    float across = abs(vP.y);
    float body = pow(max(0.0, 1.0 - across), 2.7) * 0.62;
    float core = exp(-across * across * 9.0) * 0.72;
    float head = mix(1.0, clamp(vP.x * 0.5 + 0.5, 0.0, 1.0), clamp(p1, 0.0, 1.0));
    float edge = 1.0 - smoothstep(0.84, 1.0, abs(vP.x));
    amount = (body + core) * head * edge;
  } else if (kind < 2.5) {
    float r = length(vP);
    float w = max(0.02, p1);
    float shell = 1.0 - smoothstep(0.0, w, abs(r - 0.79));
    shell += exp(-abs(r - 0.79) * 13.0 / max(w, 0.08)) * 0.26;
    amount = shell * (1.0 - smoothstep(0.91, 1.0, r));
  } else {
    float x = clamp(vP.x * 0.5 + 0.5, 0.0, 1.0);
    float width = mix(0.14, 1.0, pow(x, 0.7));
    float across = abs(vP.y) / width;
    float body = exp(-across * across * 3.2);
    float fade = smoothstep(0.0, 0.16, x) * (1.0 - smoothstep(0.78, 1.0, x));
    float hot = exp(-across * across * 18.0) * smoothstep(0.70, 0.94, x) * 0.9;
    amount = (body * 0.76 + hot) * fade * mix(1.0, p2, x);
  }

  amount = clamp(amount, 0.0, 2.2);
  outColor = vec4(vColor.rgb * amount * vColor.a, amount * vColor.a);
}`;

const SWATCH = {
  blue: {
    outline: '#02050b',
    dark: '#102238',
    hull: '#315f84',
    mid: '#5790b8',
    light: '#a9d5e9',
    white: '#ecfbff',
    accent: '#51dcff',
    glass: '#c7f7ff',
    engine: '#9af0ff',
    hot: '#f2ffff',
    shade: '#1b3a57',
  },
  red: {
    outline: '#080502',
    dark: '#3a2608',
    hull: '#9a6714',
    mid: '#c98b1f',
    light: '#f7d488',
    white: '#fff4d6',
    accent: '#ffb52e',
    glass: '#ffe2a0',
    engine: '#ffc24d',
    hot: '#fff2c8',
    shade: '#5a3c12',
  },
};

const ACCENT = {
  0: SIDE_RGB[0],
  1: SIDE_RGB[1],
  neutral: NEUTRAL_RGB,
};
const ACCENT_LIGHT = {
  0: SIDE_RGB_LIGHT[0],
  1: SIDE_RGB_LIGHT[1],
  neutral: [0.78, 0.83, 0.9],
};

function rgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mirrorY(points) {
  return points.map(([x, y]) => [x, -y]);
}

function centroid(points) {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
  }
  return [x / points.length, y / points.length];
}

function expand(points, factor) {
  const [cx, cy] = centroid(points);
  return points.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

function addTriangles(out, points, color, normal, shade, material) {
  const [cx, cy] = centroid(points);
  for (let i = 1; i < points.length - 1; i += 1) {
    for (const p of [points[0], points[i], points[i + 1]]) {
      const nx = normal
        ? normal[0]
        : (p[0] - cx) / Math.max(1, Math.hypot(p[0] - cx, p[1] - cy));
      const ny = normal
        ? normal[1]
        : (p[1] - cy) / Math.max(1, Math.hypot(p[0] - cx, p[1] - cy));
      out.push(p[0], p[1], color[0], color[1], color[2], nx, ny, shade, material);
    }
  }
}

function pushPoly(out, points, color, opts = {}) {
  const { shade = 1, material = 0, normal = null, outline = 0 } = opts;
  if (outline > 0) {
    const base = rgb(SWATCH[opts.side ?? 'blue'].outline);
    addTriangles(out, expand(points, outline), base, [0, 0], shade, material);
  }
  addTriangles(out, points, color, normal, shade, material);
}

function buildBlueMesh() {
  const s = SWATCH.blue;
  const out = [];
  const c = (key) => rgb(s[key]);
  const add = (pts, key, opts = {}) => pushPoly(out, pts, c(key), { side: 'blue', ...opts });
  const both = (pts, key, opts = {}) => {
    add(pts, key, opts);
    add(mirrorY(pts), key, {
      ...opts,
      normal: opts.normal ? [opts.normal[0], -opts.normal[1]] : null,
    });
  };

  const blade = [[2.8, 1.95], [-1.15, 5.70], [-5.92, 5.70], [-4.62, 4.28], [-8.05, 4.45], [-5.28, 2.08]];
  both(blade, 'hull', { outline: 1.075, shade: 0.98 });
  const spur = [[-5.9, 2.10], [-11.35, 4.56], [-10.02, 2.20], [-7.15, 1.42]];
  both(spur, 'dark', { outline: 1.06, shade: 0.96 });

  const spine = [[11.42, 0], [7.92, 1.42], [3.35, 2.34], [-3.6, 2.66], [-8.35, 2.14],
                 [-11.30, 1.24], [-11.30, -1.24], [-8.35, -2.14], [-3.6, -2.66],
                 [3.35, -2.34], [7.92, -1.42]];
  add(spine, 'hull', { outline: 1.055, shade: 1.0 });

  both([[2.38, 2.10], [-1.06, 5.37], [-1.96, 5.37], [-0.80, 3.22], [2.02, 1.98]],
       'light', { shade: 1.10, normal: [-0.65, -0.75] });
  both([[-0.15, 5.46], [-5.55, 5.46], [-4.76, 4.76], [-0.32, 4.76]],
       'accent', { shade: 1.0, material: 1, normal: [-0.1, -1] });
  both([[-2.56, 4.62], [-7.28, 4.42], [-6.46, 3.43], [-3.93, 3.63]],
       'mid', { shade: 1.04, normal: [0.1, -0.8] });
  both([[-3.92, 3.12], [-6.65, 2.46], [-8.10, 3.94], [-7.32, 4.34]],
       'shade', { shade: 0.92, normal: [0.45, 0.7] });
  both([[-6.54, 3.58], [-8.07, 4.48], [-7.52, 3.14], [-6.34, 2.39]],
       'mid', { shade: 0.98, normal: [0.4, -0.7] });

  both([[-7.28, 2.28], [-11.05, 4.29], [-10.25, 2.90], [-8.61, 2.10]],
       'mid', { shade: 1.06, normal: [-0.3, -0.9] });
  both([[-6.38, 2.06], [-9.86, 2.32], [-8.08, 1.55], [-6.38, 1.38]],
       'dark', { shade: 0.95 });

  add([[10.95, 0], [7.62, 1.08], [3.18, 1.72], [-3.7, 1.92], [-8.35, 1.48], [-10.75, 0.82],
       [-10.75, 0.05], [-8.2, 0.55], [-3.6, 0.85], [3.0, 0.72], [7.2, 0.44]],
      'mid', { shade: 1.10, normal: [-0.5, -0.86] });
  add([[10.95, 0], [7.55, -0.52], [3.15, -0.98], [-3.7, -1.25], [-8.35, -1.10], [-10.75, -0.55],
       [-10.75, -0.95], [-8.35, -1.6], [-3.6, -1.86], [3.0, -1.64], [7.25, -0.72]],
      'shade', { shade: 0.84, normal: [0.45, 0.89] });
  add([[10.88, 0], [8.45, 0.66], [7.88, 0.14], [8.55, -0.22]],
      'light', { shade: 1.12, normal: [-0.8, -0.5] });

  add([[7.85, 0], [6.82, 0.92], [4.02, 1.10], [2.54, 0], [4.02, -1.10], [6.82, -0.92]],
      'dark', { shade: 1.0, outline: 1.08 });
  add([[7.22, 0], [6.46, 0.66], [4.22, 0.79], [3.16, 0], [4.22, -0.79], [6.46, -0.66]],
      'glass', { shade: 1.0, material: 1 });
  add([[6.25, -0.34], [5.42, -0.56], [5.30, 0.02], [6.02, 0.20]],
      'hot', { shade: 1.0, material: 1 });

  both([[2.0, 1.76], [-4.9, 1.96], [-5.05, 1.52], [1.94, 1.32]],
       'dark', { shade: 0.96 });
  both([[-0.55, 1.82], [-3.55, 1.92], [-3.82, 1.66], [-0.62, 1.55]],
       'accent', { shade: 1.0, material: 1 });
  both([[-6.8, 1.46], [-9.68, 1.04], [-9.72, 0.68], [-6.84, 1.12]],
       'mid', { shade: 0.94 });

  both([[-8.25, 1.42], [-11.34, 2.46], [-11.52, 1.34], [-8.66, 0.96]],
       'hull', { shade: 0.98, outline: 1.07 });
  both([[-9.05, 1.54], [-11.24, 2.24], [-11.34, 1.58], [-9.22, 1.24]],
       'engine', { shade: 1.0, material: 2 });
  both([[-11.44, 1.48], [-12.38, 2.05], [-12.38, 1.72], [-11.44, 1.30]],
       'hot', { shade: 1.0, material: 2 });

  add([[-9.25, 0.70], [-11.72, 0.52], [-11.72, -0.52], [-9.25, -0.70]],
      'dark', { shade: 0.92, outline: 1.06 });
  add([[-10.15, 0.46], [-11.78, 0.31], [-11.78, -0.31], [-10.15, -0.46]],
      'engine', { shade: 1.0, material: 2 });

  add([[1.00, 0.04], [-0.55, 0.52], [-2.40, 0.50], [-0.92, 0.02], [-2.40, -0.46], [-0.55, -0.48]],
      'white', { shade: 1.0, material: 0 });
  return normalizeMesh(out, 24.0, 13.0, [[-11.0, 1.55], [-11.0, -1.55]]);
}

// Side 1 is two amber hulls side by side with a clear gap between them.
function buildRedMesh() {
  const s = SWATCH.red;
  const out = [];
  const c = (key) => rgb(s[key]);
  const add = (pts, key, opts = {}) => pushPoly(out, pts, c(key), { side: 'red', ...opts });
  const both = (pts, key, opts = {}) => {
    add(pts, key, opts);
    add(mirrorY(pts), key, {
      ...opts,
      normal: opts.normal ? [opts.normal[0], -opts.normal[1]] : null,
    });
  };

  const body = [[11.6, 2.2], [10.5, 4.5], [7.2, 5.9], [2.4, 5.55], [-3.4, 6.0],
                [-8.4, 5.4], [-11.4, 3.85], [-11.4, 2.15], [-7.8, 1.68],
                [-2.6, 1.9], [2.6, 1.72], [7.4, 1.6]];
  both(body, 'hull', { outline: 1.055, shade: 1.0 });

  both([[-7.6, 4.4], [-10.8, 5.85], [-10.0, 4.35], [-8.2, 3.8]],
       'dark', { outline: 1.06, shade: 0.96 });
  both([[5.0, 1.62], [-7.8, 1.72], [-7.8, 2.36], [1.8, 2.28], [5.4, 1.98]],
       'dark', { shade: 0.90 });

  both([[6.4, 2.75], [2.0, 4.85], [-3.2, 5.20], [-8.0, 4.70], [-10.4, 3.55],
        [-10.4, 2.65], [-7.4, 3.00], [-2.8, 3.05], [2.2, 2.55], [6.2, 2.20]],
       'mid', { shade: 1.06, normal: [-0.55, -0.83] });
  both([[11.2, 2.8], [10.3, 4.35], [7.4, 5.6], [7.2, 5.15], [9.7, 4.15], [10.6, 2.75]],
       'light', { shade: 1.10, normal: [-0.75, -0.65] });
  both([[-3.2, 6.0], [-8.4, 5.4], [-11.4, 3.85], [-11.4, 3.1], [-8.0, 4.7], [-3.2, 5.20]],
       'shade', { shade: 0.86, normal: [0.45, 0.89] });

  both([[0.8, 4.9], [-4.0, 5.55], [-8.2, 5.05], [-8.0, 4.62], [-3.8, 4.98], [0.6, 4.42]],
       'mid', { shade: 1.02, normal: [-0.2, -0.98] });
  both([[-0.9, 5.12], [-4.2, 5.58], [-7.7, 5.16], [-7.72, 4.95], [-4.2, 5.35], [-0.95, 4.9]],
       'accent', { shade: 1.0, material: 1, normal: [-0.1, -1] });

  both([[6.9, 2.62], [6.2, 3.85], [3.8, 4.2], [2.3, 3.85], [3.2, 2.88]],
       'dark', { shade: 1.0, outline: 1.07 });
  both([[6.3, 2.98], [5.8, 3.68], [3.9, 3.94], [2.95, 3.72], [3.65, 3.18]],
       'glass', { shade: 1.0, material: 1 });
  both([[5.6, 3.38], [5.1, 3.62], [4.4, 3.70], [4.85, 3.42]],
       'hot', { shade: 1.0, material: 1 });

  both([[-8.2, 2.9], [-11.5, 4.0], [-11.5, 2.55], [-8.6, 2.25]],
       'dark', { shade: 0.95, outline: 1.06 });
  both([[-9.1, 3.12], [-11.3, 3.75], [-11.3, 3.0], [-9.2, 2.72]],
       'engine', { shade: 1.0, material: 2 });
  both([[-11.35, 3.32], [-12.15, 3.72], [-12.15, 3.4], [-11.35, 3.05]],
       'hot', { shade: 1.0, material: 2 });
  both([[-7.9, 4.6], [-10.7, 5.7], [-10.15, 4.62], [-8.5, 4.1]],
       'accent', { shade: 1.0, material: 1 });

  both([[4.2, 2.85], [-3.8, 3.25], [-4.0, 2.95], [4.05, 2.55]],
       'dark', { shade: 0.94 });
  both([[2.6, 3.55], [1.5, 4.05], [0.2, 4.0], [1.4, 3.55], [0.2, 3.1], [1.5, 3.05]],
       'white', { shade: 1.0 });
  both([[-4.6, 3.5], [-5.35, 3.46], [-5.42, 2.85], [-4.7, 2.88]],
       'light', { shade: 1.05 });
  both([[-5.7, 3.45], [-6.45, 3.41], [-6.52, 2.8], [-5.8, 2.83]],
       'light', { shade: 1.05 });

  return normalizeMesh(out, 24.0, 13.0, [[-10.6, 3.2], [-10.6, -3.2]]);
}

function meshBounds(mesh) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < mesh.length; i += FLOATS_PER_HULL_VERT) {
    minX = Math.min(minX, mesh[i]);
    maxX = Math.max(maxX, mesh[i]);
    minY = Math.min(minY, mesh[i + 1]);
    maxY = Math.max(maxY, mesh[i + 1]);
  }
  return { length: maxX - minX, width: maxY - minY, minX, maxX, minY, maxY };
}

// Scale uniformly so the longest hull dimension is 24 logical pixels and the
// width never exceeds 13. Engine points are transformed with the mesh.
function normalizeMesh(out, length, maxWidth, enginePoints = []) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < out.length; i += 9) {
    minX = Math.min(minX, out[i]);
    maxX = Math.max(maxX, out[i]);
    minY = Math.min(minY, out[i + 1]);
    maxY = Math.max(maxY, out[i + 1]);
  }
  const sx = length / (maxX - minX);
  const sy = maxWidth / (maxY - minY);
  const k = Math.min(sx, sy);
  const mx = (minX + maxX) / 2;
  const my = (minY + maxY) / 2;
  for (let i = 0; i < out.length; i += 9) {
    out[i] = (out[i] - mx) * k;
    out[i + 1] = (out[i + 1] - my) * k;
  }
  const mesh = new Float32Array(out);
  const engines = enginePoints.map(([x, y]) => [(x - mx) * k, (y - my) * k]);
  return { mesh, engines, bounds: meshBounds(mesh), scale: k };
}

export function buildHullMeshes() {
  return {
    blue: buildBlueMesh(),
    red: buildRedMesh(),
  };
}

function compile(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`ships shader compile failed: ${log}`);
  }
  return sh;
}

function program(gl, vs, fs) {
  const prog = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, vs);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(prog, vertex);
  gl.attachShader(prog, fragment);
  gl.linkProgram(prog);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`ships shader link failed: ${log}`);
  }
  return prog;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function hash(seed, i) {
  let x = ((seed >>> 0) * 374761393 + Math.imul(i + 1, 668265263) + 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function boardScale(state) {
  const board = state && state.board ? state.board : null;
  const width =
    board && Number.isFinite(board.width) && board.width > 0 ? board.width : 1000;
  const height =
    board && Number.isFinite(board.height) && board.height > 0 ? board.height : 600;
  return Math.min((VIEW_WIDTH - 56) / width, (VIEW_HEIGHT - 56) / height);
}

export function isOrbitingBody(body) {
  if (!body) return false;
  const visual = body.state === 'fighting' ? body.baseState : body.state;
  return (
    body.orbitPlanet !== null &&
    body.orbitPlanet !== undefined &&
    (visual === 'orbit' ||
      visual === 'build' ||
      visual === 'arriving' ||
      (visual === 'leaving' && body.delay > 0))
  );
}

// 0 means no occluder; planetIndex + 1 hides fragments inside that world.
export function occluderFor(body, planetIndex) {
  if (!isOrbitingBody(body) || !(body.z < 0)) return 0;
  if (!planetIndex || !planetIndex.has(body.orbitPlanet)) return 0;
  return planetIndex.get(body.orbitPlanet) + 1;
}

function ownerAccent(owner) {
  return ACCENT[owner] ?? ACCENT.neutral;
}

function ownerAccentLight(owner) {
  return ACCENT_LIGHT[owner] ?? ACCENT_LIGHT.neutral;
}

function planetSnapshot(state) {
  const scale = boardScale(state);
  const list = [];
  const index = new Map();
  const uniforms = new Float32Array(MAX_PLANETS * 4);
  for (let i = 0; i < state.planets.length && i < MAX_PLANETS; i += 1) {
    const planet = state.planets[i];
    const center = worldToCanvas(state, planet.x, planet.y);
    const radius = planet.radius * scale * PLANET_DRAW_SCALE;
    list.push({
      id: planet.id,
      index: i,
      center,
      radius,
      owner: planet.owner,
    });
    index.set(planet.id, i);
    uniforms[i * 4] = center.x;
    uniforms[i * 4 + 1] = center.y;
    uniforms[i * 4 + 2] = radius;
    uniforms[i * 4 + 3] = planet.owner === 0 ? 1 : planet.owner === 1 ? 2 : 0;
  }
  return { list, index, uniforms, count: Math.min(MAX_PLANETS, state.planets.length), scale };
}

export function fillHullInstances(hulls, bodies, planets) {
  hulls.blue.count = 0;
  hulls.red.count = 0;
  if (!Array.isArray(bodies)) return { blue: 0, red: 0 };
  const living = bodies
    .filter((body) => body && body.state !== 'wreck' && body.weight > 0)
    .slice()
    .sort((a, b) => {
      const za = isOrbitingBody(a) ? a.z : 0;
      const zb = isOrbitingBody(b) ? b.z : 0;
      return za - zb || a.id - b.id;
    });
  for (const body of living) {
    const group = body.owner === 0 ? hulls.blue : body.owner === 1 ? hulls.red : null;
    if (!group || group.count >= MAX_FX) continue;
    const center = body.canvasCenter || { x: 0, y: 0 };
    const o = group.count * FLOATS_PER_HULL_INSTANCE;
    const d = group.data;
    d[o] = center.x;
    d[o + 1] = center.y;
    d[o + 2] = Math.cos(body.heading);
    d[o + 3] = Math.sin(body.heading);
    d[o + 4] = occluderFor(body, planets.index);
    d[o + 5] = body.id * 0.713;
    d[o + 6] = Number.isFinite(body.scale) ? clamp(body.scale, 0.15, 1.5) : 1;
    d[o + 7] = Number.isFinite(body.engine) ? clamp(body.engine, 0, 1) : 0.35;
    group.count += 1;
  }
  return { blue: hulls.blue.count, red: hulls.red.count };
}

export function createShips(gl) {
  const hullProgram = program(gl, HULL_VS, HULL_FS);
  const fxProgram = program(gl, FX_VS, FX_FS);
  const hullU = {
    cam: gl.getUniformLocation(hullProgram, 'uCam'),
    tick: gl.getUniformLocation(hullProgram, 'uTick'),
    planets: gl.getUniformLocation(hullProgram, 'uPlanets[0]'),
    count: gl.getUniformLocation(hullProgram, 'uPlanetCount'),
  };
  const fxU = {
    cam: gl.getUniformLocation(fxProgram, 'uCam'),
    planets: gl.getUniformLocation(fxProgram, 'uPlanets[0]'),
    count: gl.getUniformLocation(fxProgram, 'uPlanetCount'),
  };

  const meshes = buildHullMeshes();

  function makeHull(built) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, built.mesh, gl.STATIC_DRAW);
    const stride = FLOATS_PER_HULL_VERT * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 28);

    gl.bindBuffer(gl.ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_FX * FLOATS_PER_HULL_INSTANCE * 4, gl.DYNAMIC_DRAW);
    const istride = FLOATS_PER_HULL_INSTANCE * 4;
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, istride, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, istride, 8);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, istride, 16);
    gl.vertexAttribDivisor(6, 1);
    gl.bindVertexArray(null);
    return {
      vao,
      vbo,
      ibo,
      vertices: built.mesh.length / FLOATS_PER_HULL_VERT,
      engines: built.engines,
      bounds: built.bounds,
      data: new Float32Array(MAX_FX * FLOATS_PER_HULL_INSTANCE),
      count: 0,
    };
  }

  const hulls = { blue: makeHull(meshes.blue), red: makeHull(meshes.red) };

  function fxBuffer() {
    const data = new Float32Array(MAX_FX * FLOATS_PER_FX);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    return { data, buf, count: 0 };
  }

  const fxBack = fxBuffer();
  const fxFront = fxBuffer();

  function writeFx(target, x, y, hw, hh, angle, kind, col, alpha, p1 = 0, p2 = 0, occ = 0) {
    if (target.count >= MAX_FX) return;
    const o = target.count * FLOATS_PER_FX;
    const d = target.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = hw;
    d[o + 3] = hh;
    d[o + 4] = angle;
    d[o + 5] = kind;
    d[o + 6] = col[0];
    d[o + 7] = col[1];
    d[o + 8] = col[2];
    d[o + 9] = alpha;
    d[o + 10] = p1;
    d[o + 11] = p2;
    d[o + 12] = occ;
    target.count += 1;
  }

  function uploadFx(target) {
    if (!target.count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, target.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, target.data, 0, target.count * FLOATS_PER_FX);
  }

  function bindFx(target) {
    gl.bindBuffer(gl.ARRAY_BUFFER, target.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 52, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 52, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 52, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 52, 40);
    for (const i of [0, 1, 2, 3]) gl.vertexAttribDivisor(i, 1);
  }

  function drawFx(target, camera) {
    if (!target.count) return;
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(fxProgram);
    gl.uniform4f(fxU.cam, camera.x, camera.y, camera.width, camera.height);
    bindFx(target);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, target.count);
    for (const i of [0, 1, 2, 3]) gl.vertexAttribDivisor(i, 0);
    gl.disable(gl.BLEND);
  }

  function buildFx(frame, planets) {
    fxBack.count = 0;
    fxFront.count = 0;
    const { state, flight, tick } = frame;
    const bodies = flight && Array.isArray(flight.bodies) ? flight.bodies : [];
    const shots = flight && Array.isArray(flight.shots) ? flight.shots : [];
    const events = flight && Array.isArray(flight.events) ? flight.events : [];
    const toCanvas = (x, y) => worldToCanvas(state, x, y);
    const livingById = new Map();
    for (const body of bodies) {
      if (body && body.state !== 'wreck' && body.weight > 0) livingById.set(body.id, body);
    }
    const time = tick / 60;

    // Engine wakes: soft tapers no longer than about three ships.
    for (const body of bodies) {
      if (!body || body.state === 'wreck' || !(body.weight > 0)) continue;
      const center = toCanvas(body.x, body.y);
      const scale = Number.isFinite(body.scale) ? clamp(body.scale, 0.2, 1.4) : 1;
      const engine = Number.isFinite(body.engine) ? clamp(body.engine, 0, 1) : 0.35;
      const cs = Math.cos(body.heading);
      const sn = Math.sin(body.heading);
      const group = body.owner === 0 ? hulls.blue : hulls.red;
      const engines = group.engines;
      const occ = occluderFor(body, planets.index);
      const col = ownerAccent(body.owner);
      const flicker = 0.86 + 0.14 * Math.sin(time * 5.2 + body.id * 2.11);
      for (const [ex, ey] of engines) {
        const nx = center.x + ex * cs - ey * sn;
        const ny = center.y + ex * sn + ey * cs;
        const trailLen = Math.min(64, (7 + 46 * engine) * scale);
        const width = (2.3 + 1.1 * engine) * scale;
        const alpha = (0.16 + 0.26 * engine) * scale * flicker;
        const back = trailLen * 0.5;
        writeFx(
          fxBack,
          nx - cs * back,
          ny - sn * back,
          back,
          width,
          body.heading,
          1,
          col,
          alpha,
          0.97,
          0,
          occ,
        );
        writeFx(
          fxBack,
          nx,
          ny,
          (3.2 + 1.4 * engine) * scale,
          (3.2 + 1.4 * engine) * scale,
          0,
          0,
          col,
          (0.22 + 0.22 * engine) * scale * flicker,
          0.35,
          0,
          occ,
        );
        for (let k = 0; k < 2; k += 1) {
          const along = trailLen * (0.38 + 0.32 * k);
          const size = (3.6 - k * 1.3) * scale * (0.7 + 0.5 * engine);
          writeFx(
            fxBack,
            nx - cs * along,
            ny - sn * along,
            size,
            size,
            0,
            0,
            col,
            (0.11 - k * 0.05) * engine * scale,
            0.6,
            0,
            occ,
          );
        }
      }
    }

    // Shots: a moving thin bright bolt and a small impact flash.
    for (const shot of shots) {
      if (!shot) continue;
      const age = tick - shot.tick;
      if (!Number.isFinite(age) || age < 0 || age > SHOT_TICKS) continue;
      const shooter = livingById.get(shot.shooter);
      const target = livingById.get(shot.target);
      if (!shooter || !target) continue;
      const origin = toCanvas(shot.x1, shot.y1);
      const hit = toCanvas(shot.x2, shot.y2);
      const dx = hit.x - origin.x;
      const dy = hit.y - origin.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const ang = Math.atan2(dy, dx);
      const col = ownerAccent(shooter.owner);
      const light = ownerAccentLight(shooter.owner);
      const f = clamp((age + 1) / 8, 0, 1);
      const hx = origin.x + dx * f;
      const hy = origin.y + dy * f;
      const backLen = Math.min(len * 0.8, 9 + 19 * f);
      const fade = Math.max(0, 1 - age / SHOT_TICKS);
      writeFx(
        fxFront,
        hx - Math.cos(ang) * backLen * 0.5,
        hy - Math.sin(ang) * backLen * 0.5,
        backLen * 0.5,
        2.4,
        ang,
        1,
        col,
        0.52 * fade,
        0.9,
        0,
      );
      writeFx(
        fxFront,
        hx - Math.cos(ang) * backLen * 0.42,
        hy - Math.sin(ang) * backLen * 0.42,
        backLen * 0.42,
        1.05,
        ang,
        1,
        light,
        0.92 * fade,
        0.94,
        0,
      );
      writeFx(fxFront, hx, hy, 3.1, 3.1, 0, 0, light, 0.72 * fade, 0.3, 0);
      if (age >= 5) {
        const impact = clamp((age - 5) / (SHOT_TICKS - 5), 0, 1);
        const ia = (1 - impact) * (1 - impact);
        const flashSize = 4 + 7 * impact;
        writeFx(fxFront, hit.x, hit.y, flashSize, flashSize, 0, 0, [1.0, 0.9, 0.68],
          0.74 * ia, 0.3, 0);
        const ringSize = (5 + 8 * impact) / 0.79;
        writeFx(fxFront, hit.x, hit.y, ringSize, ringSize, 0, 2, col, 0.26 * ia, 0.09, 0);
      }
    }

    // Ship deaths: white-hot point, side-colour fireball, shock ring, sparks
    // and smoke. The event's seed makes every one a little different.
    for (const event of events) {
      if (!event || event.type !== 'death') continue;
      const age = tick - event.tick;
      if (!Number.isFinite(age) || age < 0 || age > 86) continue;
      const seed = Number.isFinite(Number(event.seed))
        ? Number(event.seed)
        : Number(event.bodyId) || 1;
      const center = toCanvas(event.x, event.y);
      const big = 0.78 + 0.42 * hash(seed, 3);
      const fSlow = Math.min(1, age / 78);
      const fade = Math.max(0, 1 - age / 84);
      const col = ownerAccent(event.owner);
      const light = ownerAccentLight(event.owner);

      if (age < 14) {
        const f = age / 14;
        const size = (6 + 20 * Math.pow(f, 0.55)) * big;
        writeFx(fxFront, center.x, center.y, size, size, 0, 0,
          [1.0, 0.90, 0.70], 0.86 * Math.pow(1 - f, 1.4), 0.24, 0);
      }
      for (let k = 0; k < 3; k += 1) {
        const a = hash(seed, k * 7 + 11) * TAU;
        const drift = (2 + 7 * hash(seed, k * 7 + 14)) * fSlow * big;
        const size = (10 + 17 * Math.sqrt(fSlow)) * big * (1 - 0.22 * k);
        const cc =
          k === 0
            ? mixRgb(light, col, 0.45)
            : k === 1
              ? col
              : mixRgb(col, [1.0, 0.45, 0.16], 0.45);
        writeFx(
          fxFront,
          center.x + Math.cos(a) * drift,
          center.y + Math.sin(a) * drift,
          size,
          size,
          0,
          0,
          cc,
          (0.44 - 0.08 * k) * Math.max(0, 1 - age / 62),
          0.48,
          0,
        );
      }
      const ringR = (8 + 46 * Math.sqrt(fSlow) * big) / 0.79;
      writeFx(fxFront, center.x, center.y, ringR, ringR, 0, 2,
        age < 22 ? [1.0, 0.82, 0.52] : col, 0.52 * fade, 0.050, 0);
      for (let k = 0; k < 10; k += 1) {
        const a = hash(seed, 40 + k * 3) * TAU + (age / 60) * (k - 4) * 0.12;
        const speed = (48 + hash(seed, 70 + k * 3) * 78) * big;
        const travel = speed * Math.min(0.9, age / 60) * (1 - 0.18 * fSlow);
        const cx = center.x + Math.cos(a) * travel;
        const cy = center.y + Math.sin(a) * travel;
        const len = (5 + 11 * (1 - fSlow)) * big;
        writeFx(
          fxFront,
          cx - Math.cos(a) * len,
          cy - Math.sin(a) * len,
          len,
          2.9,
          a,
          3,
          k % 3 === 0 ? [1.0, 0.90, 0.66] : col,
          0.70 * Math.max(0, 1 - age / 56),
          0.6,
          0.4,
        );
      }
      if (age > 6) {
        for (let k = 0; k < 3; k += 1) {
          const a = hash(seed, 110 + k * 5) * TAU;
          const rr = (4 + age * 0.38) * (0.4 + hash(seed, 120 + k) * 0.65);
          const size = (11 + fSlow * 16) * big;
          writeFx(
            fxFront,
            center.x + Math.cos(a) * rr,
            center.y + Math.sin(a) * rr,
            size,
            size,
            0,
            0,
            [0.26, 0.30, 0.43],
            0.10 * Math.max(0, 1 - age / 84),
            0.84,
            0,
          );
        }
      }
    }

    // Wrecks: hull pieces tumbling and cooling white -> red, plus smoke.
    for (const body of bodies) {
      if (!body || body.state !== 'wreck') continue;
      const life = Math.max(1, Number(body.wreckLife) || 1);
      const progress = clamp((Number(body.wreckAge) || 0) / life, 0, 1);
      const fade = Math.pow(1 - progress, 1.6);
      if (fade <= 0.02) continue;
      const center = toCanvas(body.x, body.y);
      const col = ownerAccent(body.owner);
      const light = ownerAccentLight(body.owner);
      const spin = (Number(body.wreckSpin) || 0) * 0.6;
      const scale = clamp(Number(body.scale) || 1, 0.5, 1.2);
      for (let k = 0; k < 4; k += 1) {
        const a = k * (TAU / 4) + body.id * 0.61 + (body.wreckAge || 0) * spin * 0.35;
        const dist = (3.2 + progress * 7.5) * scale;
        const cx = center.x + Math.cos(a) * dist;
        const cy = center.y + Math.sin(a) * dist;
        const ang = a + spin;
        const len = (4.6 + 2.8 * (1 - progress)) * scale;
        const cc =
          progress < 0.35
            ? mixRgb(light, [1.0, 0.94, 0.80], 0.5)
            : progress < 0.7
              ? mixRgb([1.0, 0.72, 0.36], col, (progress - 0.35) / 0.35)
              : mixRgb(col, [0.55, 0.08, 0.04], (progress - 0.7) / 0.3);
        writeFx(
          fxFront,
          cx - Math.cos(ang) * len * 0.5,
          cy - Math.sin(ang) * len * 0.5,
          len * 0.5,
          1.9 * scale,
          ang,
          3,
          cc,
          fade * (0.85 - 0.12 * k),
          0.55,
          0.35,
        );
      }
      const smokeSize = (7 + progress * 13) * scale;
      writeFx(fxFront, center.x, center.y, smokeSize, smokeSize, 0, 0,
        [0.24, 0.28, 0.40], 0.10 * fade, 0.86, 0);
    }

    // A small flare where a new ship rises, and a soft ring when a fleet leaves.
    for (const event of events) {
      if (!event) continue;
      const age = tick - event.tick;
      if (!Number.isFinite(age) || age < 0) continue;
      const col = ownerAccent(event.owner);
      if (event.type === 'build' && age <= 28) {
        const f = age / 28;
        const c = toCanvas(event.x, event.y);
        const size = 3 + 8 * f;
        writeFx(fxFront, c.x, c.y, size, size, 0, 0, col, 0.34 * (1 - f), 0.35, 0);
      } else if (event.type === 'launch' && age <= 34) {
        const planet = planets.list.find((p) => p.id === event.planet);
        if (!planet) continue;
        const f = age / 34;
        const rr = (planet.radius + 7 + 22 * Math.sqrt(f)) / 0.79;
        writeFx(fxFront, planet.center.x, planet.center.y, rr, rr, 0, 2,
          col, 0.28 * (1 - f), 0.055, 0);
      }
    }

    if (frame.warm) {
      if (fxBack.count === 0) {
        for (let kind = 0; kind < 4; kind += 1) {
          writeFx(fxBack, -10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
        }
      }
      if (fxFront.count === 0) {
        for (let kind = 0; kind < 4; kind += 1) {
          writeFx(fxFront, -10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
        }
      }
    }
  }

  function uploadHulls(frame, planets) {
    const bodies = frame.flight && Array.isArray(frame.flight.bodies) ? frame.flight.bodies : [];
    const shifted = bodies.map((body) => {
      if (!body || !frame.state) return body;
      return { ...body, canvasCenter: worldToCanvas(frame.state, body.x, body.y) };
    });
    fillHullInstances(hulls, shifted, planets);
    if (frame.warm) {
      for (const side of ['blue', 'red']) {
        const group = hulls[side];
        if (group.count === 0) {
          const o = group.count * FLOATS_PER_HULL_INSTANCE;
          const d = group.data;
          d[o] = -10000;
          d[o + 1] = -10000;
          d[o + 2] = 1;
          d[o + 3] = 0;
          d[o + 4] = 0;
          d[o + 5] = 0;
          d[o + 6] = 1;
          d[o + 7] = 0.5;
          group.count += 1;
        }
      }
    }
    for (const side of ['blue', 'red']) {
      const group = hulls[side];
      if (group.count) {
        gl.bindBuffer(gl.ARRAY_BUFFER, group.ibo);
        gl.bufferSubData(
          gl.ARRAY_BUFFER,
          0,
          group.data,
          0,
          group.count * FLOATS_PER_HULL_INSTANCE,
        );
      }
    }
  }

  function drawHulls(frame, planets, camera) {
    gl.disable(gl.BLEND);
    gl.useProgram(hullProgram);
    gl.uniform4f(hullU.cam, camera.x, camera.y, camera.width, camera.height);
    gl.uniform1f(hullU.tick, frame.tick);
    gl.uniform1i(hullU.count, planets.count);
    gl.uniform4fv(hullU.planets, planets.uniforms);
    for (const side of ['blue', 'red']) {
      const group = hulls[side];
      if (!group.count) continue;
      gl.bindVertexArray(group.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, group.ibo);
      gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 32, 0);
      gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 32, 8);
      gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, 16);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, group.vertices, group.count);
    }
    gl.bindVertexArray(null);
  }

  function draw(frame) {
    if (!frame || !frame.state || !frame.width || !frame.height) return;
    const planets = planetSnapshot(frame.state);
    buildFx(frame, planets);
    uploadFx(fxBack);
    uploadFx(fxFront);
    uploadHulls(frame, planets);

    gl.viewport(0, 0, frame.width, frame.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(fxProgram);
    gl.uniform1i(fxU.count, planets.count);
    gl.uniform4fv(fxU.planets, planets.uniforms);
    drawFx(fxBack, frame.camera);

    drawHulls(frame, planets, frame.camera);

    gl.useProgram(fxProgram);
    gl.uniform1i(fxU.count, planets.count);
    gl.uniform4fv(fxU.planets, planets.uniforms);
    drawFx(fxFront, frame.camera);
  }

  return { draw, hulls, fxBack, fxFront };
}
