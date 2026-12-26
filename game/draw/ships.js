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
  SUN_DIR,
} from '../theme.js';

const TAU = Math.PI * 2;
const MAX_PLANETS = 12;
const MAX_HULLS = 400;
const MAX_FX = 9000;
const FLOATS_PER_FX = 13;
const FLOATS_PER_HULL_VERT = 9;
const FLOATS_PER_HULL_INSTANCE = 8;
const SHOT_TICKS = 12;
const SHOT_TRAVEL_TICKS = 5;
const DEATH_TICKS = 56;
const FX_KINDS = 5;
const SUN_X = SUN_DIR[0].toFixed(2);
const SUN_Y = SUN_DIR[1].toFixed(2);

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
  vec2 L = normalize(vec2(${SUN_X}, ${SUN_Y}));
  float ndl = dot(normalize(vNormal), L);
  float light = 0.80 + 0.30 * clamp(ndl, -0.40, 1.0);
  c *= light;
  c += c * 0.20 * pow(clamp(ndl, 0.0, 1.0), 2.0);

  if (vMat > 1.5) {
    // Engine throats: hotter and whiter as the ship speeds up.
    float e = clamp(vEngine, 0.0, 1.0);
    float flicker = 0.94 + 0.10 * sin(uTick * 0.71 + vPhase * 2.13);
    float glow = mix(0.62, 2.35, e);
    c = (c * glow + mix(vec3(0.02, 0.03, 0.04), vec3(0.28, 0.30, 0.32), e) * e) * flicker;
  } else if (vMat > 0.5) {
    // Canopy glass and lit accent strips catch the upper-left sun.
    c *= 1.10 + 0.07 * sin(uTick * 0.23 + vPhase);
    c += vec3(0.11, 0.14, 0.16) * smoothstep(0.2, 0.85, -vLocal.x - vLocal.y);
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
    // Oriented streak. p2 > 0 tapers the tail (wakes); 0 keeps a bolt width.
    float x = clamp(vP.x * 0.5 + 0.5, 0.0, 1.0);
    float taper = mix(1.0, mix(0.20, 1.0, pow(x, 0.6)), clamp(p2, 0.0, 1.0));
    float across = abs(vP.y) / max(taper, 0.02);
    float body = pow(max(0.0, 1.0 - across), 2.7) * 0.62;
    float core = exp(-across * across * 9.0) * 0.72;
    float head = mix(1.0, x, clamp(p1, 0.0, 1.0));
    float edge = 1.0 - smoothstep(0.84, 1.0, abs(vP.x));
    amount = (body + core) * head * edge;
  } else if (kind < 2.5) {
    float r = length(vP);
    float w = max(0.02, p1);
    float shell = 1.0 - smoothstep(0.0, w, abs(r - 0.79));
    shell += exp(-abs(r - 0.79) * 13.0 / max(w, 0.08)) * 0.26;
    amount = shell * (1.0 - smoothstep(0.91, 1.0, r));
  } else if (kind < 3.5) {
    float x = clamp(vP.x * 0.5 + 0.5, 0.0, 1.0);
    float width = mix(0.14, 1.0, pow(x, 0.7));
    float across = abs(vP.y) / width;
    float body = exp(-across * across * 3.2);
    float fade = smoothstep(0.0, 0.16, x) * (1.0 - smoothstep(0.78, 1.0, x));
    float hot = exp(-across * across * 18.0) * smoothstep(0.70, 0.94, x) * 0.9;
    amount = (body * 0.76 + hot) * fade * mix(1.0, p2, x);
  } else {
    // Tumbling hull shard: a tapered plate with a sun-lit facet.
    float along = clamp(vP.x * 0.5 + 0.5, 0.0, 1.0);
    float taper = mix(0.42, 1.0, along);
    float across = abs(vP.y) / max(taper, 0.2);
    float mask = (1.0 - smoothstep(0.86, 1.0, across)) *
                 (1.0 - smoothstep(0.82, 1.0, abs(vP.x)));
    float facet = 0.48 + 0.52 * smoothstep(-0.7, 0.7, -vP.x * 0.55 - vP.y * 0.83);
    amount = mask * facet;
  }

  amount = clamp(amount, 0.0, 2.2);
  outColor = vec4(vColor.rgb * amount * vColor.a, amount * vColor.a);
}`;

const SWATCH = {
  blue: {
    outline: '#01050c',
    dark: '#143650',
    hull: '#3e83b4',
    mid: '#73bbdf',
    light: '#d0f0fc',
    white: '#f6feff',
    accent: '#62e2ff',
    glass: '#cdf8ff',
    engine: '#96f0ff',
    hot: '#ffffff',
    shade: '#225471',
  },
  red: {
    outline: '#070402',
    dark: '#4b3008',
    hull: '#b97c1d',
    mid: '#e4a938',
    light: '#ffe9b3',
    white: '#fff8e3',
    accent: '#ffc247',
    glass: '#ffe9b3',
    engine: '#ffc24d',
    hot: '#fff6d8',
    shade: '#7d5211',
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

  // Single slim fuselage with swept wings and a needle nose.
  const blade = [[3.0, 1.90], [-0.9, 5.85], [-5.7, 5.85], [-4.4, 4.25], [-8.1, 4.55], [-5.2, 2.05]];
  both(blade, 'hull', { outline: 1.075, shade: 0.98 });
  const spur = [[-5.7, 2.30], [-11.5, 4.85], [-10.3, 2.55], [-7.0, 1.45]];
  both(spur, 'dark', { outline: 1.06, shade: 0.96 });

  const spine = [[11.9, 0], [8.3, 1.35], [3.4, 2.25], [-3.7, 2.55], [-8.5, 2.05],
                 [-11.4, 1.15], [-11.4, -1.15], [-8.5, -2.05], [-3.7, -2.55],
                 [3.4, -2.25], [8.3, -1.35]];
  add(spine, 'hull', { outline: 1.055, shade: 1.0 });

  // Swept wing: pale leading edge, ion strip, lit panel and shaded root.
  both([[2.55, 2.05], [-0.82, 5.50], [-1.75, 5.50], [-0.58, 3.25], [2.15, 1.95]],
       'light', { shade: 1.12, normal: [-0.65, -0.75] });
  both([[-0.05, 5.55], [-5.45, 5.55], [-4.6, 4.82], [-0.22, 4.82]],
       'accent', { shade: 1.0, material: 1, normal: [-0.1, -1] });
  both([[-2.4, 4.75], [-7.1, 4.5], [-6.35, 3.5], [-3.85, 3.7]],
       'mid', { shade: 1.06, normal: [0.1, -0.8] });
  both([[-3.8, 3.2], [-6.6, 2.55], [-8.0, 4.0], [-7.2, 4.4]],
       'shade', { shade: 0.92, normal: [0.45, 0.7] });
  both([[-6.45, 3.65], [-7.95, 4.55], [-7.4, 3.2], [-6.25, 2.45]],
       'mid', { shade: 1.0, normal: [0.4, -0.7] });

  // Twin tail spurs with lit tips.
  both([[-8.2, 2.62], [-11.3, 4.62], [-10.5, 3.4], [-8.8, 2.55]],
       'mid', { shade: 1.08, normal: [-0.3, -0.9] });
  both([[-6.2, 2.1], [-9.9, 2.4], [-8.1, 1.6], [-6.2, 1.4]],
       'dark', { shade: 0.95 });

  // Lit upper spine plate and shaded lower channel.
  add([[11.35, 0], [7.9, 1.02], [3.25, 1.65], [-3.75, 1.85], [-8.45, 1.42], [-10.95, 0.78],
       [-10.95, 0.08], [-8.3, 0.55], [-3.65, 0.82], [3.05, 0.7], [7.4, 0.42]],
      'mid', { shade: 1.12, normal: [-0.5, -0.86] });
  add([[11.35, 0], [7.82, -0.5], [3.22, -0.95], [-3.75, -1.22], [-8.45, -1.07], [-10.95, -0.52],
       [-10.95, -0.92], [-8.45, -1.55], [-3.68, -1.8], [3.05, -1.58], [7.4, -0.7]],
      'shade', { shade: 0.84, normal: [0.45, 0.89] });
  add([[11.3, 0], [8.75, 0.62], [8.15, 0.13], [8.85, -0.22]],
      'light', { shade: 1.12, normal: [-0.8, -0.5] });

  // Canopy: dark frame, luminous glass and a white glint.
  add([[8.15, 0], [7.05, 1.0], [4.05, 1.18], [2.45, 0], [4.05, -1.18], [7.05, -1.0]],
      'dark', { shade: 1.0, outline: 1.09 });
  add([[7.5, 0], [6.65, 0.72], [4.32, 0.85], [3.18, 0], [4.32, -0.85], [6.65, -0.72]],
      'glass', { shade: 1.0, material: 1 });
  add([[6.48, -0.36], [5.58, -0.60], [5.46, 0.02], [6.22, 0.22]],
      'hot', { shade: 1.0, material: 1 });

  both([[2.0, 1.72], [-4.95, 1.9], [-5.1, 1.48], [1.94, 1.3]],
       'dark', { shade: 0.96 });
  both([[-0.55, 1.76], [-3.6, 1.86], [-3.88, 1.62], [-0.62, 1.5]],
       'accent', { shade: 1.0, material: 1 });
  both([[-6.9, 1.42], [-9.75, 1.0], [-9.8, 0.64], [-6.94, 1.08]],
       'mid', { shade: 0.94 });

  // Outboard engine pods: dark clamps with hot cyan throats.
  both([[-8.2, 1.35], [-11.5, 2.4], [-11.7, 1.3], [-8.6, 0.92]],
       'hull', { shade: 0.98, outline: 1.07 });
  both([[-9.0, 1.5], [-11.4, 2.2], [-11.5, 1.55], [-9.2, 1.2]],
       'engine', { shade: 1.0, material: 2 });
  both([[-11.55, 1.44], [-12.5, 2.0], [-12.5, 1.68], [-11.55, 1.26]],
       'hot', { shade: 1.0, material: 2 });

  add([[-9.2, 0.68], [-11.8, 0.5], [-11.8, -0.5], [-9.2, -0.68]],
      'dark', { shade: 0.92, outline: 1.06 });
  add([[-10.1, 0.44], [-11.85, 0.3], [-11.85, -0.3], [-10.1, -0.44]],
      'engine', { shade: 1.0, material: 2 });

  add([[1.00, 0.04], [-0.55, 0.52], [-2.40, 0.50], [-0.92, 0.02], [-2.40, -0.46], [-0.55, -0.48]],
      'white', { shade: 1.0, material: 0 });
  return normalizeMesh(out, 24.0, 13.0, [[-11.6, 1.55], [-11.6, -1.55]]);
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

  // Each of the two hulls is a full fuselage with nose, canopy, plating and
  // its own engine. The centreline gap stays open from bow to stern.
  const body = [[11.9, 3.45], [10.35, 5.25], [7.1, 5.9], [2.5, 5.55], [-4.2, 6.0],
                [-8.65, 5.45], [-10.95, 4.4], [-11.45, 2.4], [-9.55, 1.95],
                [-4.0, 2.0], [2.2, 1.95], [6.6, 1.85], [9.9, 2.4]];
  both(body, 'hull', { outline: 1.06, shade: 1.0 });

  // Dark channel along the gap edge.
  both([[9.35, 2.3], [6.5, 2.1], [2.2, 2.22], [-4.0, 2.28], [-9.45, 2.22],
        [-9.35, 2.72], [-4.0, 2.82], [2.2, 2.72], [6.45, 2.6], [9.15, 2.82]],
       'dark', { shade: 0.88 });
  // Lit outer leading edge.
  both([[10.65, 4.55], [9.5, 5.1], [6.85, 5.62], [4.9, 5.5], [7.0, 5.05], [9.3, 4.2]],
       'light', { shade: 1.12, normal: [-0.75, -0.65] });
  // Main lit dorsal plate.
  both([[8.6, 2.95], [6.4, 4.5], [2.4, 4.85], [-3.2, 4.95], [-8.0, 4.58],
        [-10.15, 3.75], [-8.5, 3.1], [-3.1, 3.42], [1.9, 3.3], [5.9, 3.12]],
       'mid', { shade: 1.08, normal: [-0.55, -0.83] });
  // Shaded aft flank.
  both([[-8.95, 5.25], [-10.75, 4.35], [-11.25, 2.55], [-9.55, 2.1],
        [-9.2, 3.95], [-8.2, 4.8]],
       'shade', { shade: 0.88, normal: [0.45, 0.89] });
  // Nose cap and its bright bevel.
  both([[11.75, 3.45], [10.35, 4.85], [9.15, 4.65], [9.3, 2.95], [10.6, 2.85]],
       'mid', { shade: 1.06, normal: [-0.65, -0.75] });
  both([[11.55, 3.6], [10.55, 4.35], [9.9, 4.25], [10.85, 3.55]],
       'light', { shade: 1.12, normal: [-0.7, -0.7] });
  // Ion strip along the hull.
  both([[2.2, 4.38], [-3.7, 4.45], [-3.9, 4.08], [2.0, 4.02]],
       'accent', { shade: 1.0, material: 1, normal: [-0.1, -1] });
  // Panel seams.
  both([[-0.35, 5.35], [-0.62, 2.6], [-0.22, 2.6], [0.05, 5.35]],
       'dark', { shade: 0.92 });
  both([[-5.3, 5.6], [-5.55, 2.55], [-5.15, 2.55], [-4.9, 5.6]],
       'dark', { shade: 0.92 });
  // Canopy: dark frame, glass and a white glint on each hull.
  both([[8.35, 3.25], [7.95, 4.5], [5.9, 4.72], [4.55, 3.8], [4.95, 3.15], [7.05, 3.0]],
       'dark', { shade: 1.0, outline: 1.08 });
  both([[7.92, 3.52], [7.55, 4.28], [6.02, 4.42], [5.05, 3.76], [5.35, 3.38], [6.95, 3.26]],
       'glass', { shade: 1.0, material: 1 });
  both([[7.15, 3.78], [6.85, 4.1], [6.05, 4.17], [6.35, 3.88]],
       'hot', { shade: 1.0, material: 1 });
  // Outrigger fin at the rear outer edge.
  both([[-6.3, 5.62], [-9.55, 6.15], [-8.75, 5.2], [-6.85, 5.32]],
       'dark', { shade: 0.96, outline: 1.06 });
  both([[-7.2, 5.62], [-9.35, 6.02], [-8.8, 5.45], [-7.4, 5.45]],
       'mid', { shade: 1.06, normal: [-0.3, -0.9] });
  // Engine housing, throat and hot exit.
  both([[-8.55, 2.45], [-11.45, 2.6], [-11.65, 4.35], [-10.05, 4.95], [-8.95, 4.2]],
       'dark', { shade: 1.0, outline: 1.06 });
  both([[-9.75, 2.9], [-11.35, 3.0], [-11.45, 4.05], [-10.3, 4.55], [-9.55, 4.0]],
       'engine', { shade: 1.0, material: 2 });
  both([[-11.35, 3.15], [-12.15, 3.45], [-12.15, 3.75], [-11.35, 3.9]],
       'hot', { shade: 1.0, material: 2 });
  // Small utility vents break up the flank.
  both([[-3.4, 3.7], [-4.2, 3.65], [-4.28, 3.1], [-3.48, 3.15]],
       'light', { shade: 1.05 });
  both([[-4.65, 3.65], [-5.45, 3.6], [-5.53, 3.05], [-4.73, 3.1]],
       'light', { shade: 1.05 });

  return normalizeMesh(out, 24.0, 13.0, [[-11.7, 3.5], [-11.7, -3.5]]);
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
    if (!group || group.count >= MAX_HULLS) continue;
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
    gl.bufferData(gl.ARRAY_BUFFER, MAX_HULLS * FLOATS_PER_HULL_INSTANCE * 4, gl.DYNAMIC_DRAW);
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
    const ownerById = new Map();
    for (const body of bodies) {
      if (body) ownerById.set(body.id, body.owner);
    }
    const time = tick / 60;
    const still = frame.reducedMotion === true;
    const flashScale = still ? 0.5 : 1;

    // Engine wakes: soft tapers no longer than about three ships.
    for (const body of bodies) {
      if (!body || body.state === 'wreck' || !(body.weight > 0)) continue;
      const center = toCanvas(body.x, body.y);
      const scale = Number.isFinite(body.scale) ? clamp(body.scale, 0.2, 1.4) : 1;
      const engine = Number.isFinite(body.engine) ? clamp(body.engine, 0, 1) : 0.35;
      const power = clamp((engine - 0.25) / 0.75, 0, 1);
      const cs = Math.cos(body.heading);
      const sn = Math.sin(body.heading);
      const group = body.owner === 0 ? hulls.blue : hulls.red;
      const engines = group.engines;
      const occ = occluderFor(body, planets.index);
      const col = ownerAccent(body.owner);
      const light = ownerAccentLight(body.owner);
      const flicker = still
        ? 0.94
        : 0.88 + 0.12 * Math.sin(time * 6.4 + body.id * 2.11 + (body.bank || 0) * 3);
      for (let e = 0; e < engines.length; e += 1) {
        const [ex, ey] = engines[e];
        const nx = center.x + ex * cs - ey * sn;
        const ny = center.y + ex * sn + ey * cs;
        const trailLen = Math.min(62, (12 + 50 * power) * scale);
        const width = (1.9 + 1.5 * power) * scale;
        const alpha = (0.14 + 0.34 * power) * scale * flicker;
        const back = trailLen * 0.5;
        const wakeCol = mixRgb(col, light, 0.3);
        writeFx(
          fxBack,
          nx - cs * back,
          ny - sn * back,
          back,
          width * 1.7,
          body.heading,
          1,
          col,
          alpha * 0.55,
          0.90,
          1,
          occ,
        );
        writeFx(
          fxBack,
          nx - cs * back,
          ny - sn * back,
          back,
          width,
          body.heading,
          1,
          wakeCol,
          alpha,
          0.95,
          1,
          occ,
        );
        const bloom = (2.6 + 2.2 * power) * scale;
        writeFx(fxBack, nx, ny, bloom, bloom, 0, 0, light,
          (0.22 + 0.36 * power) * scale * flicker, 0.35, 0, occ);
        const ember = (3.4 - 1.0 * power) * scale;
        writeFx(fxBack, nx - cs * trailLen * 0.72, ny - sn * trailLen * 0.72,
          ember, ember, 0, 0, col, 0.10 * power * scale, 0.6, 0, occ);
      }
    }

    // Shots: a thin bright bolt from shooter to target, with a muzzle glint
    // and a small flash where it lands. The shot's stored endpoints are used
    // even if either body dies while the bolt is still in flight.
    for (const shot of shots) {
      if (!shot) continue;
      const age = tick - shot.tick;
      if (!Number.isFinite(age) || age < 0 || age > SHOT_TICKS) continue;
      const origin = toCanvas(shot.x1, shot.y1);
      const hit = toCanvas(shot.x2, shot.y2);
      const dx = hit.x - origin.x;
      const dy = hit.y - origin.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const ang = Math.atan2(dy, dx);
      const owner = ownerById.has(shot.shooter) ? ownerById.get(shot.shooter) : null;
      const col = ownerAccent(owner);
      const light = ownerAccentLight(owner);
      const f = clamp((age + 1) / (SHOT_TRAVEL_TICKS + 1), 0, 1);
      const hx = origin.x + dx * f;
      const hy = origin.y + dy * f;
      const backLen = Math.min(len * 0.8, 10 + 20 * f);
      const fade = age <= SHOT_TRAVEL_TICKS
        ? 1
        : Math.max(0, 1 - (age - SHOT_TRAVEL_TICKS) / (SHOT_TICKS - SHOT_TRAVEL_TICKS));
      writeFx(fxFront, hx - Math.cos(ang) * backLen * 0.5, hy - Math.sin(ang) * backLen * 0.5,
        backLen * 0.5, 3.4, ang, 1, col, 0.68 * fade, 0.92, 0);
      writeFx(fxFront, hx - Math.cos(ang) * backLen * 0.5, hy - Math.sin(ang) * backLen * 0.5,
        backLen * 0.5, 1.35, ang, 1, [1.0, 0.97, 0.88], 0.98 * fade, 0.96, 0);
      writeFx(fxFront, hx, hy, 3.0, 3.0, 0, 0, [1.0, 0.95, 0.82], 0.85 * fade * (still ? 0.6 : 1), 0.25, 0);
      if (!still && age <= 2) {
        const mf = 1 - age / 3;
        const ms = 3.2 + 2.0 * (1 - age / 3);
        writeFx(fxFront, origin.x, origin.y, ms, ms, 0, 0, col, 0.55 * mf, 0.5, 0);
      }
      if (age >= SHOT_TRAVEL_TICKS) {
        const impact = clamp(
          (age - SHOT_TRAVEL_TICKS) / (SHOT_TICKS - SHOT_TRAVEL_TICKS),
          0,
          1,
        );
        const ia = (1 - impact) * (1 - impact);
        if (!still) {
          writeFx(fxFront, hit.x, hit.y, 3.4 + 6.8 * impact, 3.4 + 6.8 * impact, 0, 0,
            [1.0, 0.86, 0.62], 0.90 * ia, 0.3, 0);
          writeFx(fxFront, hit.x, hit.y, 5.2 + 6.2 * impact, 1.25, ang, 1,
            [1.0, 0.95, 0.82], 0.70 * ia, 0.5, 0);
          writeFx(fxFront, hit.x, hit.y, 4.6 + 5.6 * impact, 1.15, ang + Math.PI / 2, 1,
            [1.0, 0.95, 0.82], 0.55 * ia, 0.5, 0);
        }
        const ringSize = (4.5 + 8.0 * impact) / 0.79;
        writeFx(fxFront, hit.x, hit.y, ringSize, ringSize, 0, 2, col, 0.30 * ia, 0.12, 0);
      }
    }

    // Ship deaths, under a second: a white-hot point, a side-colour burst, a
    // shock ring, fast sparks and a wisp of smoke. Side colours carry the
    // fireball so a dozen together build up without washing the sky white.
    for (const event of events) {
      if (!event || event.type !== 'death') continue;
      const age = tick - event.tick;
      if (!Number.isFinite(age) || age < 0 || age > DEATH_TICKS) continue;
      const seed = Number.isFinite(Number(event.seed))
        ? Number(event.seed)
        : Number(event.bodyId) || 1;
      const center = toCanvas(event.x, event.y);
      const big = 0.82 + 0.36 * hash(seed, 3);
      const fSlow = Math.min(1, age / 46);
      const fade = Math.max(0, 1 - age / DEATH_TICKS);
      const col = ownerAccent(event.owner);
      const light = ownerAccentLight(event.owner);
      const spin = hash(seed, 5) * TAU;

      if (!still && age < 8) {
        const f = age / 8;
        const size = (3.2 + 9.5 * Math.pow(f, 0.6)) * big;
        writeFx(fxFront, center.x, center.y, size, size, 0, 0,
          [1.0, 0.94, 0.80], 0.95 * Math.pow(1 - f, 2.1), 0.22, 0);
      }
      if (!still && age < 16) {
        const f = age / 16;
        const size = (5 + 17 * Math.pow(f, 0.55)) * big;
        const cc = mixRgb([1.0, 0.88, 0.62], col, 0.5 + 0.4 * f);
        writeFx(fxFront, center.x, center.y, size, size, 0, 0,
          cc, 0.58 * Math.pow(1 - f, 1.5), 0.46, 0);
      }
      for (let k = 0; k < 3; k += 1) {
        const delay = hash(seed, 23 + k) * 4;
        if (age < delay) continue;
        const local = Math.min(1, (age - delay) / (DEATH_TICKS - delay));
        const a = spin + k * 2.0944 + (hash(seed, 11 + k) - 0.5) * 0.9;
        const drift = (2.0 + 6.5 * hash(seed, 17 + k)) * fSlow * big;
        const size = (8.5 + 12.5 * Math.sqrt(local)) * big * (1 - 0.18 * k);
        const cc =
          k === 0
            ? mixRgb(light, col, 0.55)
            : k === 1
              ? col
              : mixRgb(col, [1.0, 0.42, 0.14], 0.5);
        writeFx(fxFront, center.x + Math.cos(a) * drift, center.y + Math.sin(a) * drift,
          size, size, 0, 0, cc,
          (0.42 - 0.07 * k) * Math.pow(1 - local, 1.35) * (k === 0 ? flashScale : 1),
          0.48, 0);
      }
      const ringR = (4.5 + 30 * Math.sqrt(fSlow) * big) / 0.79;
      writeFx(fxFront, center.x, center.y, ringR, ringR, 0, 2,
        !still && age < 8 ? [1.0, 0.86, 0.62] : light, 0.38 * fade, 0.050, 0);
      const sparks = 8 + Math.floor(hash(seed, 31) * 5);
      for (let k = 0; k < sparks; k += 1) {
        const a = hash(seed, 40 + k * 3) * TAU;
        const speed = (46 + hash(seed, 70 + k * 3) * 74) * big;
        const travel = speed * Math.min(0.78, age / 60) * (1 - 0.25 * fSlow);
        const cx = center.x + Math.cos(a) * travel;
        const cy = center.y + Math.sin(a) * travel;
        const len = (4 + 8 * (1 - fSlow)) * big;
        writeFx(fxFront, cx - Math.cos(a) * len, cy - Math.sin(a) * len,
          len, 2.4, a, 3,
          k % 4 === 0 ? [1.0, 0.90, 0.66] : (k % 2 === 0 ? light : col),
          0.62 * Math.max(0, 1 - age / 38) * (k % 4 === 0 ? flashScale : 1),
          0.6, 0.4);
      }
      const smokeDir = hash(seed, 91) * TAU;
      for (let k = 0; k < 2; k += 1) {
        if (age < 8 + k * 4) continue;
        const a = smokeDir + k * 1.7;
        const rr = (3 + age * 0.28) * (0.6 + hash(seed, 95 + k) * 0.7);
        const size = (10 + fSlow * 17) * big;
        writeFx(fxFront, center.x + Math.cos(a) * rr, center.y + Math.sin(a) * rr,
          size, size, 0, 0, [0.30, 0.34, 0.48], 0.13 * fade, 0.86, 0);
      }
    }

    // Wrecks: a few tumbling hull plates cooling from white through orange to
    // red, with a wisp of smoke. The count and drift come from the body.
    for (const body of bodies) {
      if (!body || body.state !== 'wreck') continue;
      const life = Math.max(1, Number(body.wreckLife) || 1);
      const progress = clamp((Number(body.wreckAge) || 0) / life, 0, 1);
      const fade = Math.pow(1 - progress, 1.3);
      if (fade <= 0.02) continue;
      const center = toCanvas(body.x, body.y);
      const col = ownerAccent(body.owner);
      const light = ownerAccentLight(body.owner);
      const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : body.id * 131;
      const spin = Number(body.wreckSpin) || 0;
      const scale = clamp(Number(body.scale) || 1, 0.5, 1.2);
      const pieces = 3 + Math.floor(hash(seed, 3) * 3);
      for (let k = 0; k < pieces; k += 1) {
        const a0 = hash(seed, 11 + k * 7) * TAU;
        const dist = (2.0 + (4.5 + hash(seed, 13 + k * 7) * 5.0) * Math.sqrt(progress)) * scale;
        const cx = center.x + Math.cos(a0) * dist;
        const cy = center.y + Math.sin(a0) * dist;
        const ang = a0 + spin * (0.45 + progress * 1.1) * (0.7 + hash(seed, 15 + k * 7) * 0.6);
        const len = (2.6 + hash(seed, 17 + k * 7) * 2.4) * (1 - 0.3 * progress) * scale;
        const wid = len * (0.45 + hash(seed, 19 + k * 7) * 0.35);
        const cc =
          progress < 0.3
            ? mixRgb([1.0, 0.96, 0.86], light, progress / 0.3)
            : progress < 0.7
              ? mixRgb(light, col, (progress - 0.3) / 0.4)
              : mixRgb(col, [0.72, 0.13, 0.06], (progress - 0.7) / 0.3);
        writeFx(fxFront, cx, cy, len, wid, ang, 4, cc,
          fade * (0.9 - 0.1 * k), 0.5, 0, 0);
      }
      const smokeSize = (6 + progress * 13) * scale;
      writeFx(fxFront, center.x, center.y, smokeSize, smokeSize, 0, 0,
        [0.30, 0.34, 0.48], 0.12 * fade, 0.86, 0);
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
      for (let kind = 0; kind < FX_KINDS; kind += 1) {
        writeFx(fxBack, -10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
      }
      for (let kind = 0; kind < FX_KINDS; kind += 1) {
        writeFx(fxFront, -10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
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
