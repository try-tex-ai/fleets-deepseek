// Custom WebGL2 renderer for the look. Everything is drawn from code:
// a procedural sky and planets in one full-screen pass, additive light
// effects in two instanced passes, and two instanced ship-hull meshes.

const BG_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform vec4 uCam;
uniform float uTick;
uniform float uFlash;
uniform vec3 uFlashCol;
uniform int uCount;
uniform vec4 uPlanets[12];
uniform vec4 uMeta[12];

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.56;
  mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    sum += amp * vnoise(p);
    p = turn * p * 2.03 + vec2(13.7, 7.3);
    amp *= 0.50;
  }
  return sum;
}

vec3 ownerColor(float code) {
  if (code < 0.5) return vec3(0.58, 0.64, 0.88);
  if (code < 1.5) return vec3(0.16, 0.67, 1.00);
  return vec3(1.00, 0.34, 0.14);
}

vec3 paletteA(float code, float id) {
  float k = fract(id * 0.371 + 0.13);
  if (code < 0.5) return mix(vec3(0.15, 0.15, 0.36), vec3(0.23, 0.18, 0.40), k);
  if (code < 1.5) return mix(vec3(0.035, 0.22, 0.40), vec3(0.035, 0.31, 0.36), k);
  return mix(vec3(0.39, 0.070, 0.055), vec3(0.43, 0.13, 0.045), k);
}

vec3 paletteB(float code, float id) {
  float k = fract(id * 0.613 + 0.41);
  if (code < 0.5) return mix(vec3(0.45, 0.40, 0.72), vec3(0.46, 0.55, 0.76), k);
  if (code < 1.5) return mix(vec3(0.15, 0.57, 0.78), vec3(0.18, 0.66, 0.64), k);
  return mix(vec3(0.82, 0.30, 0.15), vec3(0.91, 0.48, 0.18), k);
}

vec3 stars(vec2 p, float scale, float threshold, float radius, float t, vec2 cellOffset) {
  vec2 sp = p * scale;
  vec2 ci = floor(sp) + cellOffset;
  vec2 f = fract(sp) - 0.5;
  float h = hash21(ci + scale * 0.173);
  float h2 = hash21(ci * 1.31 + vec2(7.1, 2.3));
  vec2 off = (vec2(h, h2) - 0.5) * 0.58;
  float d = length(f - off);
  float r = radius * (0.65 + 0.75 * h2);
  float core = smoothstep(r, 0.0, d);
  float halo = exp(-d * d / max(r * r * 5.0, 0.00001)) * 0.22;
  float on = step(threshold, h);
  float tw = 0.76 + 0.24 * sin(t * (1.25 + h2 * 2.6) + h * 47.0);
  vec3 tint = mix(vec3(0.64, 0.78, 1.0), vec3(1.0, 0.83, 0.66), step(0.86, h2));
  return tint * (core + halo) * on * tw * (0.55 + 0.45 * h2);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = uTick / 60.0;

  // Deep ink-blue space, with broad cobalt, violet and teal veils.
  vec3 col = mix(vec3(0.0025, 0.005, 0.016), vec3(0.006, 0.012, 0.036),
                 smoothstep(-0.7, 0.7, uv.y * 0.7 + (1.0 - uv.x) * 0.3));
  vec2 drift = vec2(t * 0.004, -t * 0.003);
  float n1 = fbm(p * 1.55 + vec2(1.7, 3.2) + drift);
  float n2 = fbm(p * 2.65 + vec2(n1 * 1.5, -n1 * 0.8) + vec2(8.3, 1.1) - drift);
  float veil = smoothstep(0.34, 0.76, n1 * 0.62 + n2 * 0.52);
  float ridge = pow(max(0.0, 1.0 - abs(n2 * 2.0 - 1.0)), 2.2);
  col += vec3(0.034, 0.095, 0.255) * veil * 0.64;
  col += vec3(0.175, 0.038, 0.300) * ridge * veil * 0.32;
  col += vec3(0.008, 0.165, 0.255) * ridge * 0.12;

  // A dusty galactic seam running diagonally behind the map.
  float lane = exp(-pow((p.y * 1.25 - p.x * 0.36 + 0.08) * 3.5, 2.0));
  float dust = smoothstep(0.38, 0.78,
                          0.56 * vnoise(p * 6.2 + vec2(2.4, 8.1)) +
                          0.44 * vnoise(p * 13.0 + vec2(8.1, 1.7)));
  col += vec3(0.075, 0.115, 0.290) * lane * dust * 0.34;
  col += vec3(0.190, 0.060, 0.255) * lane * smoothstep(0.52, 0.83, n2) * 0.22;

  // A warm distant star just off the upper-left edge explains the light on
  // every world and gives the cool sky a complementary glow.
  vec2 sun = p - vec2(-0.84, -0.30);
  float sunD = length(sun * vec2(0.86, 1.0));
  col += vec3(1.00, 0.72, 0.42) * (exp(-sunD * 7.5) * 0.14 +
                                   exp(-sunD * 23.0) * 0.24 +
                                   exp(-sunD * 88.0) * 0.62);
  col += vec3(0.82, 0.60, 0.36) * exp(-abs(sun.y) * 72.0) *
         exp(-abs(sun.x) * 5.0) * 0.16;

  // A warm ember cloud on the rival's side balances the cool blue sky.
  float ember = pow(max(0.0, 1.0 - length(p - vec2(0.48, 0.17)) * 1.12), 3.0);
  col += vec3(0.24, 0.040, 0.016) * ember * 0.43;
  col += vec3(0.010, 0.022, 0.062) * exp(-dot(p, p) * 2.2);

  // A single vast, faint astrolabe arc gives the sky a drafted feel.
  float orbit = abs(length((p - vec2(0.0, 0.43)) * vec2(1.0, 1.52)) - 1.18);
  float arcFade = smoothstep(0.72, 0.98, uv.x) * (1.0 - smoothstep(0.32, 0.72, uv.y));
  col += vec3(0.07, 0.13, 0.27) * smoothstep(0.0035, 0.0, orbit) * arcFade * 0.36;

  // Three scales of stars, all from fixed hashes.
  col += stars(p, 66.0, 0.47, 0.027, t, vec2(2.0, 5.0)) * 0.86;
  col += stars(p, 31.0, 0.63, 0.032, t, vec2(13.0, 1.0)) * 0.98;
  col += stars(p, 13.0, 0.83, 0.034, t, vec2(1.0, 17.0)) * 1.34;

  float aa = 1.45 * uCam.z / max(1.0, uRes.x);
  vec2 world = uCam.xy + uv * uCam.zw;

  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    vec4 pl = uPlanets[i];
    vec4 me = uMeta[i];
    vec2 d = world - pl.xy;
    float dist = length(d);
    float R = pl.z;
    float strength = clamp(me.z, 0.0, 1.0);
    vec3 occ = ownerColor(pl.w);

    // Close atmosphere and a long, quiet halo.
    float outD = max(0.0, dist - R);
    float halo = exp(-outD / (R * 0.42)) * 0.36 + exp(-outD / (R * 1.35)) * 0.105;
    halo *= 0.72 + 0.28 * strength;
    col += occ * halo;

    // A shield reads as a luminous pressure ring just outside the orbit lane.
    if (me.w > 0.5) {
      float sc = abs(dist - (R + 23.0));
      col += ownerColor(me.w) * exp(-sc * sc / 55.0) * 0.16;
    }

    if (dist < R + 1.5 * aa) {
      float mask = smoothstep(R + aa, R - aa, dist);
      if (mask > 0.001) {
        vec2 q = d / R;
        float z = sqrt(max(0.0, 1.0 - dot(q, q)));
        vec3 n = vec3(q, z);
        vec3 L = normalize(vec3(-0.56, -0.62, 0.55));
        float ndl = max(dot(n, L), 0.0);
        float light = 0.12 + 0.88 * pow(smoothstep(-0.06, 1.0, ndl), 0.80);

        float id = me.x;
        float ang = id * 1.83 + 0.6;
        mat2 rot = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
        vec2 sq = rot * q;
        float f = fbm(sq * 3.0 + vec2(id * 3.7, id * 1.3));
        float g = fbm(sq * 5.3 - vec2(f * 1.1, -f * 0.9) + vec2(id, id * 0.41));
        float bands = sin((sq.y * 0.95 + sq.x * 0.22 + f * 0.72) * 8.5 + id * 2.1);
        float land = smoothstep(0.34, 0.62, f * 0.62 + g * 0.30 + bands * 0.10);
        vec3 surf = mix(paletteA(pl.w, id), paletteB(pl.w, id), land);
        surf *= 0.62 + 0.72 * g;

        float vein = pow(1.0 - abs(g * 2.0 - 1.0), 18.0);
        surf += mix(occ, vec3(1.0, 0.86, 0.62), 0.42) * vein * (0.20 + (1.0 - strength) * 0.36);
        float cloud = smoothstep(0.60, 0.82, g) * smoothstep(0.18, 0.65, f);
        surf = mix(surf, vec3(0.86, 0.93, 1.0), cloud * 0.22);

        vec3 body = surf * light;
        float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 38.0) * 0.72;
        body += vec3(0.90, 0.96, 1.0) * spec;
        float rim = pow(1.0 - z, 2.7);
        body += occ * rim * (0.20 + 0.62 * ndl);
        body += occ * rim * 0.065;
        body += vec3(0.025, 0.045, 0.10) * (1.0 - ndl) * 0.11;
        col = mix(col, body, mask);
      }
    }
  }

  // A captured world washes the whole sky with a brief warm pulse.
  col += uFlashCol * uFlash * (0.10 + 0.18 * exp(-dot(p, p) * 1.2));

  // Gentle vignette, and a breath of film grain so dark gradients stay alive.
  vec2 vc = uv - 0.5;
  col *= 1.0 - dot(vc, vc) * 0.42;
  col += (hash21(uv * uRes + floor(t * 8.0)) - 0.5) * 0.008;
  outColor = vec4(col, 1.0);
}`;

const FX_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCenter;
layout(location = 1) in vec4 aShape;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec2 aParam;

uniform vec4 uCam;
out vec2 vP;
out vec4 vColor;
out vec3 vInfo;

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
}`;

const FX_FS = `#version 300 es
precision highp float;
in vec2 vP;
in vec4 vColor;
in vec3 vInfo;
out vec4 outColor;

void main() {
  float kind = vInfo.x;
  float p1 = vInfo.y;
  float p2 = vInfo.z;
  float amount = 0.0;

  if (kind < 0.5) {
    // Soft round glow with a hot centre.
    float r2 = dot(vP, vP);
    float body = exp(-r2 * 4.6) * (1.0 - smoothstep(0.72, 1.0, r2));
    float core = exp(-r2 * 24.0) * 0.55;
    float rim = p1 > 0.5 ? smoothstep(0.45, 0.78, sqrt(r2)) * (1.0 - smoothstep(0.82, 1.0, sqrt(r2))) * 0.34 : 0.0;
    amount = body * (1.0 - 0.38 * p1) + core + rim;
  } else if (kind < 1.5) {
    // Oriented streak. p1=0 is uniform, p1=1 fades from head (+x) to tail.
    float across = abs(vP.y);
    float body = pow(max(0.0, 1.0 - across), 2.7) * 0.62;
    float core = exp(-across * across * 9.0) * 0.72;
    float head = mix(1.0, clamp(vP.x * 0.5 + 0.5, 0.0, 1.0), clamp(p1, 0.0, 1.0));
    float edge = smoothstep(1.0, 0.84, abs(vP.x));
    amount = (body + core) * head * edge;
  } else if (kind < 2.5) {
    // Shock ring; p1 is its normalized thickness.
    float r = length(vP);
    float w = max(0.02, p1);
    float shell = smoothstep(w, 0.0, abs(r - 0.79));
    shell += exp(-abs(r - 0.79) * 13.0 / max(w, 0.08)) * 0.26;
    amount = shell * smoothstep(1.0, 0.91, r);
  } else {
    // Tapered comet spark, brightest near its head at +x.
    float x = clamp(vP.x * 0.5 + 0.5, 0.0, 1.0);
    float width = mix(0.14, 1.0, pow(x, 0.7));
    float across = abs(vP.y) / width;
    float body = exp(-across * across * 3.2);
    float fade = smoothstep(0.0, 0.16, x) * smoothstep(1.0, 0.78, x);
    float hot = exp(-across * across * 18.0) * smoothstep(0.70, 0.94, x) * 0.9;
    amount = (body * 0.76 + hot) * fade * mix(1.0, p2, x);
  }

  amount = clamp(amount, 0.0, 2.2);
  outColor = vec4(vColor.rgb * amount * vColor.a, amount * vColor.a);
}`;

const HULL_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec3 aColor;
layout(location = 2) in vec2 aNormal;
layout(location = 3) in vec2 aShadeMat;
layout(location = 4) in vec2 iPos;
layout(location = 5) in vec2 iCS;
layout(location = 6) in vec2 iMode;

uniform vec4 uCam;
uniform float uTick;
out vec3 vColor;
out vec2 vNormal;
out float vMat;
out float vMode;
out float vPhase;
out vec2 vLocal;

void main() {
  float c = iCS.x;
  float s = iCS.y;
  vec2 rel = vec2(aPos.x * c - aPos.y * s, aPos.x * s + aPos.y * c);
  vec2 world = iPos + rel;
  vec2 uv = (world - uCam.xy) / uCam.zw;
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  vColor = aColor;
  vNormal = vec2(aNormal.x * c - aNormal.y * s, aNormal.x * s + aNormal.y * c);
  vMat = aShadeMat.y;
  vMode = iMode.x;
  vPhase = iMode.y;
  vLocal = aPos;
  if (vMat < 0.5) vColor *= aShadeMat.x;
}`;

const HULL_FS = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vNormal;
in float vMat;
in float vMode;
in float vPhase;
in vec2 vLocal;
out vec4 outColor;

uniform float uTick;

void main() {
  vec3 c = vColor;
  if (vMode > 0.5) {
    float g = dot(c, vec3(0.30, 0.59, 0.11));
    c = mix(c, vec3(g) * vec3(0.93, 0.99, 1.10) + 0.012, 0.92);
  }
  vec2 L = normalize(vec2(-0.58, -0.64));
  float light = 0.62 + 0.38 * clamp(dot(normalize(vNormal), L), -0.25, 1.0);
  c *= light;

  if (vMat > 1.5) {
    // Engine metal: hot, with a small tick-driven flicker.
    c *= 1.20 + 0.16 * sin(uTick * 0.71 + vPhase * 2.13);
    c += c * 0.18;
  } else if (vMat > 0.5) {
    // Canopy glass catches a fixed specular glint from the upper left.
    c *= 1.10 + 0.10 * sin(uTick * 0.23 + vPhase);
    c += vec3(0.10, 0.13, 0.15) * smoothstep(0.2, 0.85, -vLocal.x - vLocal.y);
  }
  outColor = vec4(c, 1.0);
}`;

const FLOATS_PER_FX = 12;
const FLOATS_PER_HULL_VERT = 9;
const FLOATS_PER_HULL_INSTANCE = 6;
const MAX_FX = 7000;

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
    outline: '#070306',
    dark: '#2c1c23',
    hull: '#7c3d32',
    mid: '#ad553e',
    light: '#f0b57d',
    white: '#fff0cd',
    accent: '#ff6b3f',
    glass: '#ffe0a3',
    engine: '#ffad55',
    hot: '#fff0c7',
    shade: '#482a2d',
  },
};

const ACCENT = {
  blue: [0.22, 0.77, 1.0],
  red: [1.0, 0.36, 0.14],
  neutral: [0.67, 0.74, 0.90],
};

function rgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mirrorY(points) {
  return points.map(([x, y]) => [x, -y]);
}

function centroid(points) {
  let x = 0, y = 0;
  for (const p of points) { x += p[0]; y += p[1]; }
  return [x / points.length, y / points.length];
}

function expand(points, factor) {
  const [cx, cy] = centroid(points);
  return points.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

function pushPoly(out, points, color, opts = {}) {
  const { shade = 1, material = 0, normal = null, outline = 0 } = opts;
  if (outline > 0) {
    const base = rgb(SWATCH[opts.side ?? 'blue'].outline);
    addTriangles(out, expand(points, outline), base, [0, 0], shade, material);
  }
  addTriangles(out, points, color, normal, shade, material);
}

function addTriangles(out, points, color, normal, shade, material) {
  const [cx, cy] = centroid(points);
  for (let i = 1; i < points.length - 1; i++) {
    for (const p of [points[0], points[i], points[i + 1]]) {
      const nx = normal ? normal[0] : (p[0] - cx) / Math.max(1, Math.hypot(p[0] - cx, p[1] - cy));
      const ny = normal ? normal[1] : (p[1] - cy) / Math.max(1, Math.hypot(p[0] - cx, p[1] - cy));
      out.push(p[0], p[1], color[0], color[1], color[2], nx, ny, shade, material);
    }
  }
}

function buildBlueMesh() {
  const s = SWATCH.blue;
  const out = [];
  const c = (key) => rgb(s[key]);
  const add = (pts, key, opts = {}) => pushPoly(out, pts, c(key), { side: 'blue', ...opts });
  const both = (pts, key, opts = {}) => {
    add(pts, key, opts);
    add(mirrorY(pts), key, { ...opts, normal: opts.normal ? [opts.normal[0], -opts.normal[1]] : null });
  };

  // Dark silhouettes first: swept blades, long tail spurs, needle spine.
  const blade = [[2.8, 1.95], [-1.15, 5.70], [-5.92, 5.70], [-4.62, 4.28], [-8.05, 4.45], [-5.28, 2.08]];
  both(blade, 'hull', { outline: 1.075, shade: 0.98 });
  const spur = [[-5.9, 2.10], [-11.35, 4.56], [-10.02, 2.20], [-7.15, 1.42]];
  both(spur, 'dark', { outline: 1.06, shade: 0.96 });

  const spine = [[11.42, 0], [7.92, 1.42], [3.35, 2.34], [-3.6, 2.66], [-8.35, 2.14],
                 [-11.30, 1.24], [-11.30, -1.24], [-8.35, -2.14], [-3.6, -2.66],
                 [3.35, -2.34], [7.92, -1.42]];
  add(spine, 'hull', { outline: 1.055, shade: 1.0 });

  // Armour panels on the swept blades: a pale leading edge and an ion strip.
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

  // Tail spurs get pale tips and dark roots.
  both([[-7.28, 2.28], [-11.05, 4.29], [-10.25, 2.90], [-8.61, 2.10]],
       'mid', { shade: 1.06, normal: [-0.3, -0.9] });
  both([[-6.38, 2.06], [-9.86, 2.32], [-8.08, 1.55], [-6.38, 1.38]],
       'dark', { shade: 0.95 });

  // The spine is built from a lit upper plate and a sunk lower channel.
  add([[10.95, 0], [7.62, 1.08], [3.18, 1.72], [-3.7, 1.92], [-8.35, 1.48], [-10.75, 0.82],
       [-10.75, 0.05], [-8.2, 0.55], [-3.6, 0.85], [3.0, 0.72], [7.2, 0.44]],
      'mid', { shade: 1.10, normal: [-0.5, -0.86] });
  add([[10.95, 0], [7.55, -0.52], [3.15, -0.98], [-3.7, -1.25], [-8.35, -1.10], [-10.75, -0.55],
       [-10.75, -0.95], [-8.35, -1.6], [-3.6, -1.86], [3.0, -1.64], [7.25, -0.72]],
      'shade', { shade: 0.84, normal: [0.45, 0.89] });
  add([[10.88, 0], [8.45, 0.66], [7.88, 0.14], [8.55, -0.22]],
      'light', { shade: 1.12, normal: [-0.8, -0.5] });

  // Canopy: dark frame, luminous glass, and a small white glint.
  add([[7.85, 0], [6.82, 0.92], [4.02, 1.10], [2.54, 0], [4.02, -1.10], [6.82, -0.92]],
      'dark', { shade: 1.0, outline: 1.08 });
  add([[7.22, 0], [6.46, 0.66], [4.22, 0.79], [3.16, 0], [4.22, -0.79], [6.46, -0.66]],
      'glass', { shade: 1.0, material: 1 });
  add([[6.25, -0.34], [5.42, -0.56], [5.30, 0.02], [6.02, 0.20]],
      'hot', { shade: 1.0, material: 1 });

  // Wire conduits down both flanks.
  both([[2.0, 1.76], [-4.9, 1.96], [-5.05, 1.52], [1.94, 1.32]],
       'dark', { shade: 0.96 });
  both([[-0.55, 1.82], [-3.55, 1.92], [-3.82, 1.66], [-0.62, 1.55]],
       'accent', { shade: 1.0, material: 1 });
  both([[-6.8, 1.46], [-9.68, 1.04], [-9.72, 0.68], [-6.84, 1.12]],
       'mid', { shade: 0.94 });

  // Engine pods: dark clamps with two hot cyan throats.
  both([[-8.25, 1.42], [-11.34, 2.46], [-11.52, 1.34], [-8.66, 0.96]],
       'hull', { shade: 0.98, outline: 1.07 });
  both([[-9.05, 1.54], [-11.24, 2.24], [-11.34, 1.58], [-9.22, 1.24]],
       'engine', { shade: 1.0, material: 1 });
  both([[-11.44, 1.48], [-12.38, 2.05], [-12.38, 1.72], [-11.44, 1.30]],
       'hot', { shade: 1.0, material: 1 });

  // A central auxiliary throat under the spine.
  add([[-9.25, 0.70], [-11.72, 0.52], [-11.72, -0.52], [-9.25, -0.70]],
      'dark', { shade: 0.92, outline: 1.06 });
  add([[-10.15, 0.46], [-11.78, 0.31], [-11.78, -0.31], [-10.15, -0.46]],
      'engine', { shade: 1.0, material: 1 });

  // Dorsal markings.
  add([[1.00, 0.04], [-0.55, 0.52], [-2.40, 0.50], [-0.92, 0.02], [-2.40, -0.46], [-0.55, -0.48]],
      'white', { shade: 1.0, material: 0 });
  return normalizeMesh(out, 24.0, 13.0);
}

function buildRedMesh() {
  const s = SWATCH.red;
  const out = [];
  const c = (key) => rgb(s[key]);
  const add = (pts, key, opts = {}) => pushPoly(out, pts, c(key), { side: 'red', ...opts });
  const both = (pts, key, opts = {}) => {
    add(pts, key, opts);
    add(mirrorY(pts), key, { ...opts, normal: opts.normal ? [opts.normal[0], -opts.normal[1]] : null });
  };

  // Blocky rear shoulders and outrigger fins: the rival reads wider and heavier.
  const sponson = [[0.85, 3.74], [-4.35, 5.72], [-8.10, 5.72], [-7.85, 3.72], [-3.82, 3.58]];
  both(sponson, 'hull', { outline: 1.065, shade: 1.0 });
  const fin = [[-7.86, 2.55], [-11.22, 4.74], [-10.06, 2.34], [-8.18, 1.62]];
  both(fin, 'dark', { outline: 1.065, shade: 0.98 });

  // Forked bow mandibles, with a wide gap down the centreline.
  const mandible = [[11.25, 3.62], [9.48, 4.05], [6.15, 2.68], [6.25, 1.12], [8.04, 1.33], [9.40, 2.52]];
  both(mandible, 'mid', { outline: 1.065, shade: 1.02 });

  // Main armoured body.
  const body = [[6.68, 0], [6.18, 2.62], [1.65, 4.02], [-5.95, 4.12], [-9.95, 3.18],
                [-11.20, 1.85], [-11.20, -1.85], [-9.95, -3.18], [-5.95, -4.12],
                [1.65, -4.02], [6.18, -2.62]];
  add(body, 'hull', { outline: 1.055, shade: 1.0 });

  // Upper and lower cheek armour make the big hull feel milled, not flat.
  add([[5.72, 0], [5.46, 1.62], [1.45, 2.55], [-5.35, 2.62], [-8.92, 1.78], [-9.92, 0.86],
       [-9.50, 0.10], [-5.62, 0.34], [1.20, 0.38], [5.05, 0.14]],
      'mid', { shade: 1.12, normal: [-0.45, -0.9] });
  add([[5.72, 0], [5.25, -0.46], [1.42, -0.88], [-5.55, -1.01], [-9.35, -0.71], [-10.04, -0.44],
       [-9.86, -1.48], [-5.85, -2.13], [1.38, -2.14], [5.28, -1.52]],
      'shade', { shade: 0.82, normal: [0.42, 0.91] });
  add([[5.50, 0.42], [4.92, 1.45], [1.42, 2.14], [-2.55, 2.24], [-2.78, 1.74], [1.18, 1.62], [4.53, 1.02]],
      'light', { shade: 1.08, normal: [-0.7, -0.7] });

  // Shoulder plates: pale bevel, dark recess, and three glowing heat vents.
  both([[-0.62, 4.90], [-4.48, 5.49], [-7.55, 5.49], [-7.38, 4.08], [-3.88, 4.02]],
       'mid', { shade: 1.06, normal: [-0.3, -0.95] });
  both([[-1.48, 4.04], [-4.28, 5.21], [-5.16, 5.21], [-3.66, 3.94]],
       'light', { shade: 1.10, normal: [-0.2, -0.98] });
  both([[-6.12, 5.26], [-7.45, 5.26], [-7.35, 4.13], [-6.02, 4.15]],
       'shade', { shade: 0.90 });
  for (let i = 0; i < 3; i++) {
    const x = -6.64 - i * 0.40;
    both([[x, 4.30 - i * 0.02], [x - 0.21, 4.30 - i * 0.02], [x - 0.19, 4.94 - i * 0.09], [x + 0.02, 4.94 - i * 0.09]],
         'engine', { shade: 1.0, material: 1 });
  }

  // Bright bow cutting edges and dark inner jaws.
  both([[11.05, 3.53], [9.50, 3.88], [8.22, 3.16], [8.28, 2.72], [9.58, 3.42]],
       'light', { shade: 1.12, normal: [-0.75, -0.65] });
  both([[8.08, 1.33], [6.66, 1.22], [6.65, 2.39], [7.10, 2.46], [7.28, 1.72]],
       'dark', { shade: 0.82 });
  both([[10.02, 3.50], [9.38, 3.63], [8.45, 2.88], [8.84, 2.74]],
       'accent', { shade: 1.0, material: 1 });

  // Broad armoured visor, split by a heavy centre mullion.
  add([[5.55, 0], [4.94, 1.42], [3.20, 1.72], [0.82, 1.70], [-0.12, 0.52],
       [-0.12, -0.52], [0.82, -1.70], [3.20, -1.72], [4.94, -1.42]],
      'dark', { shade: 0.98, outline: 1.07 });
  for (const sign of [1, -1]) {
    const pts = [[4.94, 0.25], [4.56, 1.12], [3.17, 1.38], [1.05, 1.36], [0.36, 0.50], [0.36, 0.25]];
    add(sign > 0 ? pts : mirrorY(pts).map(([x, y]) => [x, y]),
        'glass', { shade: 1.0, material: 1 });
    const glint = [[4.25, 0.55], [3.86, 0.96], [3.30, 1.03], [3.68, 0.61]];
    add(sign > 0 ? glint : mirrorY(glint), 'hot', { shade: 1.0, material: 1 });
  }
  add([[6.58, 0.32], [6.58, -0.32], [5.65, -0.50], [5.65, 0.50]], 'dark', { shade: 1.0 });

  // Panel seams, rivets, and a dorsal crest.
  both([[4.05, 1.92], [-3.95, 2.38], [-4.20, 2.08], [3.88, 1.63]],
       'dark', { shade: 0.94 });
  both([[-4.65, 2.46], [-5.38, 2.43], [-5.46, 1.86], [-4.74, 1.89]],
       'light', { shade: 1.05 });
  both([[-5.72, 2.41], [-6.45, 2.38], [-6.53, 1.81], [-5.81, 1.84]],
       'light', { shade: 1.05 });
  add([[-2.72, 0.22], [-4.38, 0.82], [-6.88, 0.72], [-5.02, 0.16], [-6.88, -0.38], [-4.38, -0.48]],
      'accent', { shade: 1.0, material: 1 });
  add([[-3.22, 0.10], [-4.55, 0.44], [-5.76, 0.38], [-4.67, 0.02], [-5.76, -0.36], [-4.55, -0.30]],
      'white', { shade: 1.0 });

  // Rear engine block and broad tail fin details.
  both([[-7.94, 2.66], [-11.02, 4.42], [-10.42, 2.68], [-8.96, 1.88]],
       'mid', { shade: 1.02, normal: [-0.35, -0.9] });
  both([[-8.38, 2.61], [-10.82, 3.97], [-10.20, 2.92], [-9.04, 2.21]],
       'accent', { shade: 1.0, material: 1 });
  add([[-8.48, 2.02], [-11.30, 2.74], [-11.30, 1.28], [-8.68, 1.10]],
      'dark', { shade: 0.95, outline: 1.06 });
  add([[-9.08, 2.03], [-11.22, 2.51], [-11.22, 1.48], [-9.10, 1.29]],
      'engine', { shade: 1.0, material: 1 });
  add(mirrorY([[-8.48, 2.02], [-11.30, 2.74], [-11.30, 1.28], [-8.68, 1.10]]),
      'dark', { shade: 0.95, outline: 1.06 });
  add(mirrorY([[-9.08, 2.03], [-11.22, 2.51], [-11.22, 1.48], [-9.10, 1.29]]),
      'engine', { shade: 1.0, material: 1 });
  add([[-8.92, 0.70], [-11.42, 0.46], [-11.42, -0.46], [-8.92, -0.70]],
      'dark', { shade: 0.94, outline: 1.06 });
  add([[-9.58, 0.45], [-11.48, 0.30], [-11.48, -0.30], [-9.58, -0.45]],
      'engine', { shade: 1.0, material: 1 });

  return normalizeMesh(out, 24.0, 13.0);
}

// Scale a mesh uniformly so its longest hull dimension is 24 map pixels,
// and, if needed, bring its width inside the 13 pixel limit.
function normalizeMesh(out, length, maxWidth) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < out.length; i += 9) {
    minX = Math.min(minX, out[i]); maxX = Math.max(maxX, out[i]);
    minY = Math.min(minY, out[i + 1]); maxY = Math.max(maxY, out[i + 1]);
  }
  const sx = length / (maxX - minX);
  const sy = maxWidth / (maxY - minY);
  const k = Math.min(sx, sy);
  const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  for (let i = 0; i < out.length; i += 9) {
    out[i] = (out[i] - mx) * k;
    out[i + 1] = (out[i + 1] - my) * k;
  }
  return new Float32Array(out);
}

function compile(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`shader link failed: ${log}`);
  }
  return p;
}

function fxBuffer(gl) {
  const data = new Float32Array(MAX_FX * FLOATS_PER_FX);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  return { data, buf, count: 0, bytes: 0 };
}

export function createRenderer(canvas, { WIDTH, HEIGHT }) {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;

  const bg = program(gl, BG_VS, BG_FS);
  const fx = program(gl, FX_VS, FX_FS);
  const hull = program(gl, HULL_VS, HULL_FS);
  const bgU = {
    res: gl.getUniformLocation(bg, 'uRes'),
    cam: gl.getUniformLocation(bg, 'uCam'),
    tick: gl.getUniformLocation(bg, 'uTick'),
    flash: gl.getUniformLocation(bg, 'uFlash'),
    flashCol: gl.getUniformLocation(bg, 'uFlashCol'),
    count: gl.getUniformLocation(bg, 'uCount'),
    planets: gl.getUniformLocation(bg, 'uPlanets[0]'),
    meta: gl.getUniformLocation(bg, 'uMeta[0]'),
  };
  const fxU = { cam: gl.getUniformLocation(fx, 'uCam') };
  const hullU = {
    cam: gl.getUniformLocation(hull, 'uCam'),
    tick: gl.getUniformLocation(hull, 'uTick'),
  };

  const fxBack = fxBuffer(gl);
  const fxFront = fxBuffer(gl);
  const bgVao = gl.createVertexArray();

  function makeHull(mesh) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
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
    gl.vertexAttribPointer(6, 2, gl.FLOAT, false, istride, 16);
    gl.vertexAttribDivisor(6, 1);
    gl.bindVertexArray(null);
    return {
      vao, vbo, ibo, vertices: mesh.length / FLOATS_PER_HULL_VERT,
      data: new Float32Array(MAX_FX * FLOATS_PER_HULL_INSTANCE),
      count: 0,
    };
  }

  const hulls = { blue: makeHull(buildBlueMesh()), red: makeHull(buildRedMesh()) };

  function bindFxBuffer(target) {
    gl.bindBuffer(gl.ARRAY_BUFFER, target.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 48, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 48, 40);
    for (const i of [0, 1, 2, 3]) gl.vertexAttribDivisor(i, 1);
  }

  function bindHullInstances(target) {
    gl.bindBuffer(gl.ARRAY_BUFFER, target.ibo);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 24, 8);
    gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 24, 16);
  }

  function uploadFx(target) {
    if (!target.count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, target.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, target.data, 0, target.count * FLOATS_PER_FX);
  }

  function drawFx(target, cam) {
    if (!target.count) return;
    gl.useProgram(fx);
    gl.uniform4f(fxU.cam, cam.x, cam.y, cam.w, cam.h);
    bindFxBuffer(target);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, target.count);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function writeFx(target, x, y, hw, hh, angle, kind, col, alpha, p1 = 0, p2 = 0) {
    if (target.count >= MAX_FX) return;
    const o = target.count * FLOATS_PER_FX;
    const d = target.data;
    d[o] = x; d[o + 1] = y;
    d[o + 2] = hw; d[o + 3] = hh; d[o + 4] = angle; d[o + 5] = kind;
    d[o + 6] = col[0]; d[o + 7] = col[1]; d[o + 8] = col[2]; d[o + 9] = alpha;
    d[o + 10] = p1; d[o + 11] = p2;
    target.count++;
  }

  function hash(seed, i) {
    let x = (seed * 374761393 + i * 668265263 + 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }

  function buildShipFx(state, tick) {
    fxBack.count = 0;
    fxFront.count = 0;
    const t = tick / 60;

    for (const sh of state.ships) {
      const col = ACCENT[sh.side] ?? ACCENT.neutral;
      const cs = Math.cos(sh.heading), sn = Math.sin(sh.heading);
      const isBlueMesh = sh.side === 'blue' || (sh.side === 'neutral' && (sh.id & 1) === 1);
      const engines = isBlueMesh ? [[-10.75, 1.55], [-10.75, -1.55]] : [[-10.25, 2.15], [-10.25, -2.15]];
      let cx = 0, cy = 0;
      if (sh.planet !== null) {
        const p = state.planets[sh.planet];
        const dx = p.x - sh.x, dy = p.y - sh.y;
        const d = Math.hypot(dx, dy) || 1;
        cx = dx / d;
        cy = dy / d;
      }
      const flicker = 0.82 + 0.18 * Math.sin(tick * 0.74 + sh.id * 2.11);
      const scale = sh.side === 'neutral' ? 0.62 : 1.0;

      for (let e = 0; e < 2; e++) {
        const ex = engines[e][0], ey = engines[e][1];
        const rx = ex * cs - ey * sn;
        const ry = ex * sn + ey * cs;
        const nx = sh.x + rx, ny = sh.y + ry;
        // Nozzle bloom and one smooth ion blade.
        writeFx(fxBack, nx, ny, 4.7 * scale, 4.7 * scale, 0, 0, col, 0.62 * flicker * scale, 0.4, 0);
        writeFx(fxBack, nx - cs * 6.4, ny - sn * 6.4, 10.0 * scale, 2.45 * scale,
                sh.heading, 1, e === 0 ? col : [1, 0.92, 0.80], 0.46 * flicker * scale, 0.96, 0);
        // A short curved wake: two fading embers bend toward an orbited world.
        for (let k = 0; k < 2; k++) {
          const back = 13.5 + k * 7.0;
          const bend = (back / 12) * (back / 12) * 2.5 * (sh.planet !== null ? 1 : 0);
          const px = nx - cs * back + cx * bend;
          const py = ny - sn * back + cy * bend;
          const size = (4.4 - k * 1.1) * scale;
          writeFx(fxBack, px, py, size, size, 0, 0, col, (0.14 - k * 0.045) * scale, 0.55, 0);
        }
      }
    }

    // Soft orbit guides under the ships.
    for (const p of state.planets) {
      const col = ACCENT[p.owner] ?? ACCENT.neutral;
      const r = p.radius + 19;
      writeFx(fxBack, p.x, p.y, r / 0.79, r / 0.79, 0, 2, col, p.owner === 'neutral' ? 0.16 : 0.30, 0.011, 0);
    }

    for (const e of state.effects) {
      const age = tick - e.born;
      if (age < 0) continue;
      const col = ACCENT[e.side] ?? ACCENT.neutral;
      if (e.type === 'shot') {
        if (age > 22) continue;
        const dx = e.tx - e.x, dy = e.ty - e.y;
        const len = Math.hypot(dx, dy) || 1;
        const ang = Math.atan2(dy, dx);
        if (age < 8) {
          const f = Math.min(1, (age + 1) / 8);
          const hx = e.x + dx * f, hy = e.y + dy * f;
          const backLen = Math.min(len * 0.72, 34 + 18 * f);
          writeFx(fxFront, hx - Math.cos(ang) * backLen * 0.5, hy - Math.sin(ang) * backLen * 0.5,
                  backLen * 0.5, 6.0, ang, 1, col, 0.60, 0.86, 0);
          writeFx(fxFront, hx - Math.cos(ang) * backLen * 0.42, hy - Math.sin(ang) * backLen * 0.42,
                  backLen * 0.42, 1.9, ang, 1, [1, 0.97, 0.86], 0.96, 0.92, 0);
          writeFx(fxFront, hx, hy, 6.6, 6.6, 0, 0, [1, 0.92, 0.76], 0.92, 0.2, 0);
        } else {
          const f = (age - 8) / 14;
          const a = (1 - f) * (1 - f);
          writeFx(fxFront, e.tx, e.ty, 7 + 8 * f, 7 + 8 * f, 0, 0, [1, 0.72, 0.38], 0.72 * a, 0.35, 0);
          writeFx(fxFront, e.tx, e.ty, 7 + 9 * f, 7 + 9 * f, 0, 2, col, 0.17 * a, 0.09, 0);
        }
      } else if (e.type === 'died') {
        if (age > 86) continue;
        const seed = e.id;
        const big = 0.88 + 0.32 * hash(seed, 3);
        const fFast = Math.min(1, age / 11);
        const fSlow = Math.min(1, age / 78);
        const fade = Math.max(0, 1 - age / 82);
        // White flash, orange fireball and a shock ring that opens quickly.
        writeFx(fxFront, e.x, e.y, (10 + 31 * Math.pow(age / 17, 0.55)) * big,
                (10 + 31 * Math.pow(age / 17, 0.55)) * big, 0, 0,
                [1.0, 0.88, 0.66], 0.98 * Math.max(0, 1 - age / 15), 0.24, 0);
        writeFx(fxFront, e.x, e.y, (11 + 25 * Math.sqrt(Math.min(1, age / 22))) * big,
                (11 + 25 * Math.sqrt(Math.min(1, age / 22))) * big, 0, 0,
                [1.0, 0.46, 0.16], 0.62 * Math.max(0, 1 - age / 54), 0.50, 0);
        writeFx(fxFront, e.x, e.y, 9 + 57 * Math.sqrt(fSlow) * big, 9 + 57 * Math.sqrt(fSlow) * big, 0, 2,
                age < 24 ? [1.0, 0.80, 0.48] : col, 0.68 * fade * (1 - 0.25 * fSlow), 0.050, 0);
        for (let k = 0; k < 8; k++) {
          const a = hash(seed, k * 5 + 1) * Math.PI * 2;
          const sp = (12 + hash(seed, k * 5 + 2) * 23) * big;
          const rr = sp * Math.pow(fFast, 0.64);
          const cx = e.x + Math.cos(a) * rr;
          const cy = e.y + Math.sin(a) * rr;
          const sz = (10.2 - k * 0.42) * big * (1 - 0.55 * fFast);
          const hot = k < 2;
          writeFx(fxFront, cx, cy, sz, sz, 0, 0,
                  hot ? [1.0, 0.92, 0.68] : (k < 5 ? [1.0, 0.53, 0.20] : col),
                  (0.80 - k * 0.045) * Math.max(0, 1 - age / 58), 0.5, 0);
        }
        // Twelve sparks fan out and curve as they cool.
        for (let k = 0; k < 12; k++) {
          const a = hash(seed, 40 + k) * Math.PI * 2 + (age / 60) * (k - 4) * 0.10;
          const speed = (62 + hash(seed, 70 + k) * 80) * big;
          const travel = speed * Math.min(0.85, age / 60) * (1 - 0.18 * fSlow);
          const cx = e.x + Math.cos(a) * travel;
          const cy = e.y + Math.sin(a) * travel;
          const len = 7 + 13 * (1 - fSlow);
          writeFx(fxFront, cx - Math.cos(a) * len, cy - Math.sin(a) * len, len, 3.3, a, 3,
                  k % 3 === 0 ? [1.0, 0.90, 0.65] : col, 0.86 * Math.max(0, 1 - age / 52), 0.6, 0.4);
        }
        // Loose pewter smoke stays behind when the light is gone.
        if (age > 7) {
          for (let k = 0; k < 3; k++) {
            const a = hash(seed, 110 + k) * Math.PI * 2;
            const rr = (5 + age * 0.42) * (0.4 + hash(seed, 120 + k) * 0.6);
            writeFx(fxFront, e.x + Math.cos(a) * rr, e.y + Math.sin(a) * rr,
                    (13 + fSlow * 17) * big, (13 + fSlow * 17) * big, 0, 0,
                    [0.26, 0.30, 0.43], 0.18 * Math.max(0, 1 - age / 80), 0.82, 0);
          }
        }
      } else if (e.type === 'captured') {
        if (age > 190) continue;
        const f = Math.min(1, age / 100);
        const fade = Math.max(0, 1 - age / 185);
        const R = e.radius;
        const owner = ACCENT[e.side] ?? ACCENT.neutral;
        const white = [1.0, 0.92, 0.74];
        // Eclipse flash and planetary bloom.
        if (age < 30) {
          const ff = age / 30;
          writeFx(fxFront, e.x, e.y, R * (0.8 + 2.3 * ff), R * (0.8 + 2.3 * ff), 0, 0,
                  white, 0.86 * (1 - ff) * (1 - ff), 0.22, 0);
        }
        writeFx(fxFront, e.x, e.y, R * (1.1 + 0.9 * fade), R * (1.1 + 0.9 * fade), 0, 0,
                owner, 0.26 * fade, 0.62, 0);
        // A double shock wave opens far beyond the orbit lane.
        for (let ring = 0; ring < 3; ring++) {
          const delay = ring * 8;
          if (age < delay) continue;
          const rr = R + 8 + (88 + ring * 42) * Math.pow(Math.min(1, (age - delay) / 115), 0.60);
          const ra = Math.max(0, 1 - (age - delay) / (145 + ring * 16));
          writeFx(fxFront, e.x, e.y, rr / 0.79, rr / 0.79, 0, 2,
                  ring === 0 ? white : owner, ra * (0.62 - ring * 0.13), 0.030 + ring * 0.012, 0);
        }
        // Long burning spokes: the captured world tears open toward the sky.
        for (let k = 0; k < 22; k++) {
          const a = (k / 22) * Math.PI * 2 + (hash(e.side === 'blue' ? 21 : 22, k) - 0.5) * 0.24;
          const sp = 95 + hash(e.seed, k + 5) * 125;
          const travel = Math.min(R + 7 + sp * 1.55, (R + 10) * 0.78 + sp * Math.min(0.98, (age / 60)) * (1 - 0.30 * f));
          const cx = e.x + Math.cos(a) * travel;
          const cy = e.y + Math.sin(a) * travel;
          const len = (24 + hash(e.seed, k + 30) * 34) * Math.max(0.12, 1 - age / 165);
          const cc = k % 4 === 0 ? white : (k % 3 === 0 ? owner : [1.0, 0.56, 0.24]);
          writeFx(fxFront, cx - Math.cos(a) * len, cy - Math.sin(a) * len, len, 4.2, a, 3,
                  cc, 0.82 * fade, 0.72, 0.6);
        }
        // Slow embers fall back inward and cool.
        for (let k = 0; k < 28; k++) {
          const a = hash(e.seed + 53, k * 3) * Math.PI * 2;
          const rr0 = R * (0.9 + hash(e.seed + 53, k * 3 + 1) * 3.2);
          const rr = rr0 * (1 - 0.18 * f) + Math.sin((age / 50) + k) * 4.0;
          const cx = e.x + Math.cos(a + age * 0.0008) * rr;
          const cy = e.y + Math.sin(a + age * 0.0008) * rr * 0.82;
          const sz = 2.0 + hash(e.seed + 53, k * 3 + 2) * 3.0;
          writeFx(fxFront, cx, cy, sz, sz, 0, 0,
                  k % 3 === 0 ? white : [1.0, 0.48, 0.18], 0.72 * fade, 0.4, 0);
        }
      } else if (e.type === 'launch') {
        if (age > 54) continue;
        const f = age / 54;
        const dx = e.tx - e.x, dy = e.ty - e.y;
        const len = Math.hypot(dx, dy) || 1;
        const ang = Math.atan2(dy, dx);
        const a = (1 - f) * 0.17;
        writeFx(fxBack, e.x + dx * 0.5, e.y + dy * 0.5, len * 0.48, 6.0, ang, 1, col, a, 0.05, 0);
        writeFx(fxFront, e.x, e.y, e.radius + 9 + 16 * Math.sqrt(f), e.radius + 9 + 16 * Math.sqrt(f),
                0, 2, col, 0.32 * (1 - f), 0.06, 0);
        for (let k = 0; k < 4; k++) {
          const u = Math.max(0, Math.min(1, (age - k * 9) / 28));
          if (u <= 0 || age < k * 9) continue;
          const px = e.x + dx * u, py = e.y + dy * u;
          writeFx(fxFront, px - Math.cos(ang) * 9, py - Math.sin(ang) * 9, 9, 3.2, ang, 3,
                  col, 0.6 * Math.sin(Math.PI * u), 0.55, 0.3);
        }
      } else if (e.type === 'built') {
        if (age > 26) continue;
        const f = age / 26;
        writeFx(fxFront, e.x, e.y, 5 + 10 * f, 5 + 10 * f, 0, 0, col, 0.36 * (1 - f), 0.35, 0);
      } else if (e.type === 'shieldEnd') {
        if (age > 30) continue;
        const f = age / 30;
        writeFx(fxFront, e.x, e.y, (e.radius + 24 + 35 * Math.sqrt(f)) / 0.79,
                (e.radius + 24 + 35 * Math.sqrt(f)) / 0.79, 0, 2, col, 0.55 * (1 - f), 0.035, 0);
      }
    }
  }

  function buildHullInstances(state) {
    const groups = { blue: { count: 0, neutral: 0 }, red: { count: 0, neutral: 0 } };
    for (const sh of state.ships) {
      let which;
      if (sh.side === 'blue') which = 'blue';
      else if (sh.side === 'red') which = 'red';
      else which = (sh.id & 1) ? 'blue' : 'red';
      const group = hulls[which];
      if (group.count >= MAX_FX) continue;
      const o = group.count * FLOATS_PER_HULL_INSTANCE;
      const d = group.data;
      d[o] = sh.x; d[o + 1] = sh.y;
      d[o + 2] = Math.cos(sh.heading); d[o + 3] = Math.sin(sh.heading);
      d[o + 4] = sh.side === 'neutral' ? 1 : 0;
      d[o + 5] = sh.id * 0.713;
      group.count++;
    }
    for (const side of ['blue', 'red']) {
      const group = hulls[side];
      if (group.count) {
        gl.bindBuffer(gl.ARRAY_BUFFER, group.ibo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, group.data, 0, group.count * FLOATS_PER_HULL_INSTANCE);
      }
    }
  }

  function draw(state, tick, camera, fxEvents, warmMode = false) {
    const px = camera.x, py = camera.y, pw = camera.w, ph = camera.h;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // Background, sky and all planets in one full-screen pass.
    buildHullInstances(state);
    buildShipFx(state, tick);
    if (warmMode) {
      // Exercise even an empty front layer and both mesh buffers before ready.
      if (fxFront.count === 0) writeFx(fxFront, -10000, -10000, 1, 1, 0, 0, [0, 0, 0], 0);
      if (fxBack.count === 0) writeFx(fxBack, -10000, -10000, 1, 1, 0, 0, [0, 0, 0], 0);
      for (const side of ['blue', 'red']) {
        const group = hulls[side];
        if (group.count === 0) {
          const o = group.count * FLOATS_PER_HULL_INSTANCE;
          group.data[o] = -10000; group.data[o + 1] = -10000;
          group.data[o + 2] = 1; group.data[o + 3] = 0;
          group.data[o + 4] = 1; group.data[o + 5] = 0;
          group.count++;
        }
      }
      // Re-upload the hull groups after filling any empty ones.
      for (const side of ['blue', 'red']) {
        const group = hulls[side];
        gl.bindBuffer(gl.ARRAY_BUFFER, group.ibo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, group.data, 0, group.count * FLOATS_PER_HULL_INSTANCE);
      }
    }
    uploadFx(fxBack);
    uploadFx(fxFront);

    const count = Math.min(12, state.planets.length);
    const pdata = new Float32Array(48);
    const mdata = new Float32Array(48);
    let flash = 0;
    let flashCol = [1, 0.55, 0.25];
    for (let i = 0; i < count; i++) {
      const p = state.planets[i];
      pdata[i * 4] = p.x; pdata[i * 4 + 1] = p.y; pdata[i * 4 + 2] = p.radius;
      pdata[i * 4 + 3] = p.owner === 'blue' ? 1 : p.owner === 'red' ? 2 : 0;
      mdata[i * 4] = p.id; mdata[i * 4 + 1] = p.size; mdata[i * 4 + 2] = p.strength / p.maxStrength;
      mdata[i * 4 + 3] = p.shield ? (p.shield.side === 'blue' ? 1 : 2) : 0;
    }
    for (const e of fxEvents) {
      if (e.type !== 'captured') continue;
      const age = tick - e.born;
      if (age >= 0 && age < 44) {
        const a = 0.32 * Math.pow(1 - age / 44, 2);
        if (a > flash) {
          flash = a;
          flashCol = e.side === 'blue' ? [0.35, 0.72, 1.0] : [1.0, 0.48, 0.20];
        }
      }
    }

    gl.disable(gl.BLEND);
    gl.useProgram(bg);
    gl.uniform2f(bgU.res, canvas.width, canvas.height);
    gl.uniform4f(bgU.cam, px, py, pw, ph);
    gl.uniform1f(bgU.tick, tick);
    gl.uniform1f(bgU.flash, flash);
    gl.uniform3f(bgU.flashCol, flashCol[0], flashCol[1], flashCol[2]);
    gl.uniform1i(bgU.count, count);
    gl.uniform4fv(bgU.planets, pdata);
    gl.uniform4fv(bgU.meta, mdata);
    gl.bindVertexArray(bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // Additive light behind the hulls.
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawFx(fxBack, camera);

    // Opaque ship hulls over their own wakes.
    gl.disable(gl.BLEND);
    gl.useProgram(hull);
    gl.uniform4f(hullU.cam, px, py, pw, ph);
    gl.uniform1f(hullU.tick, tick);
    for (const side of ['blue', 'red']) {
      const group = hulls[side];
      if (!group.count) continue;
      gl.bindVertexArray(group.vao);
      bindHullInstances(group);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, group.vertices, group.count);
    }
    gl.bindVertexArray(null);

    // Weapon flashes, fireballs and shock waves over the ships.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawFx(fxFront, camera);
    gl.disable(gl.BLEND);
  }

  function warm(state) {
    // Draw one real frame through every program before ready can be set.
    const camera = { x: 0, y: 0, w: WIDTH, h: HEIGHT };
    draw(state, state.tick, camera, state.effects ?? [], true);
    gl.finish();
  }

  return { gl, resize, draw, warm };
}
