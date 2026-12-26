/**
 * Sky, worlds, camera and a falling planet, drawn in WebGL2.
 *
 * Owns one full-screen pass for the sky and every planet, and one small
 * instanced additive pass for a planet falling. It is given a live WebGL2
 * context and nothing else from the game. Each draw is called once per frame:
 *
 *   const worlds = createWorlds(gl);
 *   worlds.draw(frame);        // sky + all planets (1 draw call), first
 *   worlds.drawEffects(frame); // planet-falling light (0 or 1 draw call), after ships
 *
 * frame = {
 *   state, flight, view, camera, tick, reducedMotion, warm,
 *   width, height,              // backing pixels of the battle canvas
 * }
 *
 * `camera` is { x, y, width, height, zoomed } in the 1280x720 logical space
 * shared with render.js. `createCamera()` in this file owns the start intro,
 * the end/last-planet lean-in and the explicit look rectangle from
 * window.fleets.look. Camera moves stop at once when a finger is down, and
 * reduced motion turns off zoom, shake and flash.
 *
 * The nine worlds are distinguished by surface, not by owner colour: banded
 * gas, ocean and cloud, cracked ice, dry canyon, lava crust, a ringed world,
 * moss and sea, a storm world and cratered ash. Ownership is shown on the world
 * itself by night-side towns in the side's colour, and by the rim, halo and
 * marking ring. Attack scorch and air flares come from the real planet state.
 */

import { winner } from '../rules/world.js';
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
const INTRO_TICKS = 150;
const INTRO_ZOOM = 1.03;
const END_TICKS = 110;
const END_TICKS_LAST = 150;
const END_ZOOM = 1.42;
const END_ZOOM_LAST = 1.72;
const FALL_TICKS = 190;
const FALL_TICKS_LAST = 240;
const FLOATS_PER_FX = 12;
const MAX_FX = 1200;
const SHAKE_NORMAL = 0.0042;
const SHAKE_LAST = 0.0075;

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
uniform float uCalm;
uniform int uCount;
uniform vec4 uPlanets[12];
uniform vec4 uMeta[12];
uniform vec4 uFall[12];

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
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

// Distance to the nearest cell border: zero on a crack, growing inside plates.
float voronoiEdge(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return sqrt(f2) - sqrt(f1);
}

// Returns (bright rim, dark bowl) of a scatter of craters.
vec2 craterLayer(vec2 p, float density) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float rim = 0.0;
  float bowl = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 h = hash22(n + g);
      if (h.x < density) {
        vec2 center = g + 0.5 + (h - 0.5) * 0.52 - f;
        float rad = 0.15 + 0.30 * fract(h.y * 7.3);
        float dd = length(center) / rad;
        float ring = smoothstep(0.70, 0.90, dd) * (1.0 - smoothstep(0.97, 1.17, dd));
        float floorD = 1.0 - smoothstep(0.0, 0.72, dd);
        rim = max(rim, ring * (0.62 + 0.38 * h.y));
        bowl = max(bowl, floorD);
      }
    }
  }
  return vec2(rim, bowl);
}

vec3 spinSphere(vec3 n, float tilt, float angle) {
  vec3 ax = normalize(vec3(sin(tilt), cos(tilt), 0.0));
  float c = cos(angle);
  float s = sin(angle);
  return n * c + cross(ax, n) * s + ax * dot(ax, n) * (1.0 - c);
}

vec3 ownerColor(float code) {
  if (code < 0.5) return vec3(0.655, 0.706, 0.784);
  if (code < 1.5) return vec3(0.220, 0.741, 0.973);
  return vec3(0.961, 0.620, 0.043);
}

vec3 ownerLight(float code) {
  if (code < 0.5) return vec3(0.78, 0.83, 0.90);
  if (code < 1.5) return vec3(0.729, 0.902, 0.992);
  return vec3(0.992, 0.902, 0.541);
}

void palette(float kind, float k, out vec3 a, out vec3 b, out vec3 c) {
  if (kind < 0.5) {
    // Banded gas: indigo, lavender, rose cream.
    a = mix(vec3(0.12, 0.09, 0.30), vec3(0.20, 0.13, 0.39), k);
    b = mix(vec3(0.47, 0.36, 0.72), vec3(0.62, 0.47, 0.79), k);
    c = vec3(0.94, 0.82, 0.88);
  } else if (kind < 1.5) {
    // Ocean and cloud: deep trench blue, teal shallows, white cloud.
    a = mix(vec3(0.015, 0.10, 0.27), vec3(0.02, 0.17, 0.33), k);
    b = mix(vec3(0.07, 0.42, 0.52), vec3(0.16, 0.58, 0.48), k);
    c = vec3(0.93, 0.97, 1.0);
  } else if (kind < 2.5) {
    // Cracked ice: glaucous shadow, glacier blue, snow white.
    a = mix(vec3(0.10, 0.24, 0.42), vec3(0.16, 0.32, 0.50), k);
    b = mix(vec3(0.62, 0.82, 0.93), vec3(0.78, 0.91, 0.97), k);
    c = vec3(0.97, 0.99, 1.0);
  } else if (kind < 3.5) {
    // Dry canyon: umber, rust ochre, pale sand.
    a = mix(vec3(0.26, 0.10, 0.06), vec3(0.36, 0.14, 0.07), k);
    b = mix(vec3(0.70, 0.36, 0.16), vec3(0.85, 0.52, 0.26), k);
    c = vec3(0.98, 0.83, 0.58);
  } else if (kind < 4.5) {
    // Lava crust: basalt, molten orange, white-hot.
    a = mix(vec3(0.075, 0.055, 0.06), vec3(0.15, 0.085, 0.075), k);
    b = mix(vec3(0.90, 0.26, 0.05), vec3(1.0, 0.52, 0.10), k);
    c = vec3(1.0, 0.88, 0.52);
  } else if (kind < 5.5) {
    // Ringed one: bronze shadow, pale gold, moonstone.
    a = mix(vec3(0.20, 0.17, 0.09), vec3(0.30, 0.24, 0.12), k);
    b = mix(vec3(0.64, 0.54, 0.30), vec3(0.82, 0.70, 0.42), k);
    c = vec3(0.97, 0.92, 0.74);
  } else if (kind < 6.5) {
    // Moss and sea: deep forest, emerald meadow, pale sand.
    a = mix(vec3(0.03, 0.14, 0.13), vec3(0.05, 0.21, 0.18), k);
    b = mix(vec3(0.25, 0.56, 0.30), vec3(0.46, 0.72, 0.34), k);
    c = vec3(0.86, 0.94, 0.78);
  } else if (kind < 7.5) {
    // Storm world: abyss slate, steel blue, lightning white.
    a = mix(vec3(0.04, 0.075, 0.17), vec3(0.08, 0.12, 0.25), k);
    b = mix(vec3(0.26, 0.38, 0.60), vec3(0.42, 0.54, 0.74), k);
    c = vec3(0.90, 0.95, 1.0);
  } else {
    // Ash and dust: basalt grey, dust taupe, pale rim.
    a = mix(vec3(0.10, 0.09, 0.10), vec3(0.17, 0.15, 0.15), k);
    b = mix(vec3(0.46, 0.41, 0.38), vec3(0.62, 0.55, 0.50), k);
    c = vec3(0.92, 0.88, 0.82);
  }
}

vec3 stars(vec2 p, float scale, float threshold, float radius, float t,
           vec2 cellOffset, float twinkle) {
  vec2 sp = p * scale;
  vec2 ci = floor(sp) + cellOffset;
  vec2 f = fract(sp) - 0.5;
  float h = hash21(ci + scale * 0.173);
  float h2 = hash21(ci * 1.31 + vec2(7.1, 2.3));
  vec2 off = (vec2(h, h2) - 0.5) * 0.58;
  float d = length(f - off);
  float r = radius * (0.65 + 0.75 * h2);
  float core = 1.0 - smoothstep(0.0, r, d);
  float halo = exp(-d * d / max(r * r * 5.0, 0.00001)) * 0.22;
  float on = step(threshold, h);
  float tw = mix(1.0, 0.74 + 0.26 * sin(t * (1.25 + h2 * 2.6) + h * 47.0), twinkle);
  vec3 tint = mix(vec3(0.64, 0.78, 1.0), vec3(1.0, 0.83, 0.66), step(0.86, h2));
  return tint * (core + halo) * on * tw * (0.55 + 0.45 * h2);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = uTick / 60.0;
  float calm = clamp(uCalm, 0.0, 1.0);

  // Deep ink-blue space, with broad cobalt, violet and teal veils.
  vec3 col = mix(vec3(0.0020, 0.0042, 0.014), vec3(0.0055, 0.0115, 0.034),
                 smoothstep(-0.7, 0.7, uv.y * 0.7 + (1.0 - uv.x) * 0.3));
  vec2 drift = vec2(t * 0.0045, -t * 0.0032);
  float n1 = fbm(p * 1.55 + vec2(1.7, 3.2) + drift);
  float n2 = fbm(p * 2.65 + vec2(n1 * 1.5, -n1 * 0.8) + vec2(8.3, 1.1) - drift);
  float veil = smoothstep(0.34, 0.76, n1 * 0.62 + n2 * 0.52);
  float ridge = pow(max(0.0, 1.0 - abs(n2 * 2.0 - 1.0)), 2.2);
  col += vec3(0.030, 0.085, 0.235) * veil * 0.62;
  col += vec3(0.165, 0.036, 0.290) * ridge * veil * 0.32;
  col += vec3(0.008, 0.150, 0.235) * ridge * 0.13;

  // A dusty galactic seam running diagonally behind the map.
  float lane = exp(-pow((p.y * 1.25 - p.x * 0.36 + 0.08) * 3.2, 2.0));
  float dust = smoothstep(0.38, 0.78,
                          0.56 * vnoise(p * 6.2 + vec2(2.4, 8.1)) +
                          0.44 * vnoise(p * 13.0 + vec2(8.1, 1.7)));
  col += vec3(0.070, 0.105, 0.270) * lane * dust * 0.32;
  col += vec3(0.175, 0.055, 0.235) * lane * smoothstep(0.52, 0.83, n2) * 0.20;

  // One huge, quiet, dim world far off in the lower right corner.
  vec2 huge = p - vec2(0.86, 0.46);
  float hugeD = length(huge);
  float hugeMask = 1.0 - smoothstep(0.388, 0.40, hugeD);
  if (hugeMask > 0.001) {
    vec2 hq = huge / 0.40;
    float hz = sqrt(max(0.0, 1.0 - dot(hq, hq)));
    vec3 hn = vec3(hq, hz);
    vec3 hL = normalize(vec3(-0.58, -0.64, 0.55));
    float hndl = max(dot(hn, hL), 0.0);
    float hband = 0.5 + 0.5 * sin(hn.y * 12.0 + fbm(hq * 2.4 + vec2(4.3, 1.1)) * 2.6);
    vec3 hcol = mix(vec3(0.010, 0.014, 0.030), vec3(0.034, 0.050, 0.098), hband * 0.72);
    hcol *= 0.10 + 0.55 * smoothstep(-0.12, 0.9, hndl);
    hcol += vec3(0.046, 0.072, 0.140) * pow(1.0 - hz, 3.4) * (0.22 + 0.78 * hndl) * 0.55;
    col = mix(col, col * 0.55 + hcol, hugeMask);
  }

  // A warm distant star just off the upper-left edge: the one sun.
  vec2 sun = p - vec2(-0.80, -0.34);
  float sunD = length(sun * vec2(0.86, 1.0));
  col += vec3(1.00, 0.72, 0.42) * (exp(-sunD * 7.5) * 0.14 +
                                   exp(-sunD * 23.0) * 0.22 +
                                   exp(-sunD * 88.0) * 0.78);
  col += vec3(1.0, 0.93, 0.78) * (1.0 - smoothstep(0.0, 0.014, sunD)) * 0.85;
  col += vec3(0.82, 0.60, 0.36) * exp(-abs(sun.y) * 72.0) *
         exp(-abs(sun.x) * 5.0) * 0.14;

  // A warm ember cloud on the rival's side, a teal veil lower left, and a
  // dark hollow behind the map so ships stand out.
  float ember = pow(max(0.0, 1.0 - length(p - vec2(0.50, 0.20)) * 1.10), 3.0);
  col += vec3(0.20, 0.038, 0.016) * ember * 0.40;
  float teal = pow(max(0.0, 1.0 - length(p - vec2(-0.52, 0.34)) * 1.35), 2.6);
  col += vec3(0.015, 0.115, 0.125) * teal * 0.42;
  col += vec3(0.010, 0.022, 0.062) * exp(-dot(p, p) * 2.2);

  // Three depths of stars, each drifting at its own slow pace.
  float twinkle = 1.0 - 0.65 * calm;
  col += stars(p + vec2(t * 0.00035, t * 0.00015), 62.0, 0.46, 0.023, t, vec2(2.0, 5.0), twinkle) * 0.78;
  col += stars(p + vec2(t * 0.00080, t * 0.00035), 30.0, 0.62, 0.030, t, vec2(13.0, 1.0), twinkle) * 0.96;
  col += stars(p + vec2(t * 0.00135, t * 0.00060), 13.0, 0.83, 0.036, t, vec2(1.0, 17.0), twinkle) * 1.30;

  float aa = 1.45 * uCam.z / max(1.0, uRes.x);
  vec2 world = uCam.xy + uv * uCam.zw;
  vec3 L = normalize(vec3(-0.58, -0.64, 0.55));
  vec3 sunTint = vec3(1.0, 0.94, 0.84);
  vec3 neutralAir = vec3(0.34, 0.56, 0.88);

  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    vec4 pl = uPlanets[i];
    vec4 me = uMeta[i];
    vec4 fl = uFall[i];
    vec2 d = world - pl.xy;
    float dist = length(d);
    float R = pl.z;
    float code = pl.w;
    float prevCode = fl.y;
    float fall = fl.x;
    float isLast = fl.z;
    float attack = clamp(fl.w, 0.0, 1.0);
    float id = me.x;
    float sd = me.w;
    float kind = mod(id, 9.0);
    float rawSize = me.y;
    float size01 = clamp((rawSize - 16.0) / 14.0, 0.0, 1.0);
    float strength = clamp(me.z, 0.0, 1.0);

    bool falling = fall > 0.0001;
    float oldEnv = falling ? 1.0 - smoothstep(0.04, 0.26, fall) : 1.0;
    float newEnv = falling ? smoothstep(0.56, 0.96, fall) : 0.0;
    float glowVis = falling ? oldEnv + newEnv : 1.0;
    float darkBeat = falling
      ? smoothstep(0.03, 0.16, fall) * (1.0 - smoothstep(0.40, 0.58, fall))
      : 0.0;

    vec3 occ = ownerColor(code);
    vec3 prevOcc = ownerColor(prevCode);
    vec3 glowCol = falling
      ? (prevOcc * mix(0.42, 1.0, step(0.5, prevCode)) * oldEnv +
         occ * mix(0.42, 1.0, step(0.5, code)) * newEnv)
      : occ * mix(0.42, 1.0, step(0.5, code));
    vec3 ringCol = falling ? (prevOcc * oldEnv + occ * newEnv) : occ;
    vec3 ownerAirCol = falling
      ? (ownerLight(prevCode) * step(0.5, prevCode) * oldEnv +
         ownerLight(code) * step(0.5, code) * newEnv)
      : ownerLight(code) * step(0.5, code);
    float ownerAir = clamp(ownerAirCol.r + ownerAirCol.g + ownerAirCol.b, 0.0, 1.0);
    float attackVis = attack * (falling ? 0.0 : 1.0);

    // Calmer sky behind the world; then a quiet halo and owner haze.
    float outD = max(0.0, dist - R);
    float reach = mix(0.92, 1.28, size01);
    if (outD < R * 4.5 + 10.0) {
      col *= 1.0 - 0.46 * exp(-outD / (R * 0.80)) * smoothstep(-R, 0.0, -outD);
      float halo = exp(-outD / (R * 0.40 * reach)) * 0.30 +
                   exp(-outD / (R * 1.30 * reach)) * 0.09;
      halo *= glowVis * (0.72 + 0.28 * strength);
      col += glowCol * halo;

      // Owner ring just outside the world: circle (side 0), hex nodes (side 1),
      // dashed grey when neutral.
      if (outD > 0.0) {
        float ringBand = exp(-pow((outD - 3.6) / 1.55, 2.0));
        float ang = atan(d.y, d.x);
        float pattern = 1.0;
        if (code < 0.5) {
          pattern = step(0.46, fract(ang * 2.546479));
        } else if (code > 1.5) {
          pattern = 0.50 + 0.50 * pow(max(cos(ang * 6.0), 0.0), 5.0);
        }
        col += ringCol * ringBand * pattern * glowVis * (0.38 + 0.30 * strength);
      }
    }

    if (dist < R + 1.5 * aa) {
      float mask = 1.0 - smoothstep(R - aa, R + aa, dist);
      if (mask > 0.001) {
        vec2 q = d / R;
        float z = sqrt(max(0.0, 1.0 - dot(q, q)));
        vec3 n = vec3(q, z);

        // Every world spins on its own tilted axis; clouds turn at their own speed.
        float hA = fract(sd * 7.31 + 0.17);
        float hB = fract(sd * 13.77 + 0.53);
        float hC = fract(sd * 23.19 + 0.87);
        float dir = mix(-1.0, 1.0, step(0.5, hC));
        float tilt = 0.28 + (hA - 0.5) * 1.10;
        float spin = sd * 6.283 + t * (0.040 + 0.045 * hB) * dir;
        float cloudSpin = spin + t * (0.055 + 0.050 * hA) * dir;
        vec3 s = spinSphere(n, tilt, spin);
        vec3 sc = spinSphere(n, tilt, cloudSpin);
        vec3 ax = vec3(sin(tilt), cos(tilt), 0.0);
        vec3 east = vec3(cos(tilt), -sin(tilt), 0.0);
        float lat = dot(s, ax);
        float lonX = dot(s, east);
        vec2 sp = vec2(lonX, lat) + vec2(sd * 19.3, sd * 7.7);
        vec2 csp = vec2(dot(sc, east), dot(sc, ax)) + vec2(sd * 11.1, sd * 5.3);

        vec3 palA;
        vec3 palB;
        vec3 palC;
        palette(kind, fract(sd * 7.9 + 0.13), palA, palB, palC);

        vec3 albedo = palA;
        vec3 emissive = vec3(0.0);
        float region = 0.5;
        float specPower = 30.0;
        float specAmt = 0.3;

        if (kind < 0.5) {
          // Banded gas giant: wavy latitude bands and a slow great storm.
          float warp = fbm(sp * 1.55 + vec2(3.7, 1.3)) - 0.5;
          float warp2 = fbm(sp * 3.1 + vec2(11.3, 4.1)) - 0.5;
          float yy = lat * 4.8 + warp * 1.25 + warp2 * 1.5;
          float b1 = 0.5 + 0.5 * sin(yy * 5.2 + 0.4);
          float b2 = 0.5 + 0.5 * sin(yy * 9.7 + 1.9 + warp * 2.6);
          float bmix = smoothstep(0.32, 0.68, b1 * 0.62 + b2 * 0.38);
          albedo = mix(palA, palB, bmix);
          albedo = mix(albedo, palC, smoothstep(0.60, 0.92, b2) * 0.50);
          vec2 sv = vec2((lonX - 0.16) / 0.36, (lat + 0.04) / 0.17);
          float storm = exp(-dot(sv, sv) * 2.2);
          albedo = mix(albedo, mix(palB, palC, 0.45) * 1.12, storm * 0.62);
          albedo *= 0.86 + 0.28 * (warp2 + 0.5);
          region = smoothstep(0.35, 0.68, fbm(sp * 2.2 + vec2(8.0, 2.0)));
          specPower = 18.0;
          specAmt = 0.16;
        } else if (kind < 1.5) {
          // Ocean and cloud: smooth dark sea, island chains, bright cloud bands.
          float cont = fbm(sp * 1.55 + vec2(4.1, 9.3));
          float det = fbm(sp * 3.4 + vec2(7.7, 2.1));
          float landV = cont * 0.74 + det * 0.26;
          float land = smoothstep(0.525, 0.575, landV);
          float coast = smoothstep(0.495, 0.53, landV) * (1.0 - land);
          vec3 ocean = mix(palA * 0.62, palA * 1.02, smoothstep(0.28, 0.72, det));
          vec3 shore = mix(palC * 0.42, palC * 0.75, det);
          vec3 ground = mix(shore, mix(palB * 0.62, palB * 1.05, det),
                            smoothstep(0.18, 0.50, det));
          albedo = mix(ocean, ground, land);
          albedo = mix(albedo, palC * 0.85, coast * 0.35);
          vec2 cp = vec2(csp.x * 1.25 + csp.y * 0.35, csp.y * 2.7 - csp.x * 0.25);
          float cn = fbm(cp * 1.85 + vec2(3.3, 6.1));
          float cdet = fbm(csp * 4.6 + vec2(1.7, 8.3));
          float cl = smoothstep(0.52, 0.72, cn + 0.22 * (cdet - 0.5));
          albedo = mix(albedo, vec3(0.93, 0.97, 1.0), cl * 0.86);
          region = cont;
          specPower = 42.0;
          specAmt = 0.85;
        } else if (kind < 2.5) {
          // Cracked ice: bright plates split by a dark fracture web.
          vec2 ip = sp * (3.0 + 0.9 * size01) + vec2(1.7, 4.2);
          float edge = voronoiEdge(ip);
          float crack = 1.0 - smoothstep(0.012, 0.058, edge);
          float plates = fbm(sp * 2.6 + vec2(3.3, 7.1));
          float snow = fbm(sp * 4.4 + vec2(2.2, 9.6));
          albedo = mix(palB * 0.86, palB * 1.06, smoothstep(0.25, 0.75, plates));
          albedo = mix(albedo, palC, smoothstep(0.46, 0.82, snow) * 0.68);
          albedo = mix(albedo, palA * 0.42, crack * 0.84);
          float hair = smoothstep(0.050, 0.072, edge) * (1.0 - smoothstep(0.072, 0.11, edge));
          albedo = mix(albedo, palC, hair * 0.55);
          region = smoothstep(0.3, 0.7, plates);
          specPower = 56.0;
          specAmt = 0.95;
        } else if (kind < 3.5) {
          // Dry canyon: strata, deep winding rifts with sunlit rims, mesas.
          float base = fbm(sp * 2.2 + vec2(5.5, 1.7));
          float det = fbm(sp * 5.2 + vec2(2.2, 8.8));
          float strata = 0.5 + 0.5 * sin(lat * 24.0 + base * 5.2 + det * 1.6);
          albedo = mix(palA, palB, smoothstep(0.28, 0.72, base * 0.7 + det * 0.3));
          albedo = mix(albedo, palC, smoothstep(0.55, 0.95, strata) * 0.24);
          float rn = fbm(sp * 1.9 + vec2(7.3, 1.9));
          float rr = abs(rn * 2.0 - 1.0);
          float rift = 1.0 - smoothstep(0.0, 0.075, rr);
          float riftRim = smoothstep(0.075, 0.12, rr) * (1.0 - smoothstep(0.13, 0.27, rr));
          albedo = mix(albedo, palA * 0.24, rift * 0.92);
          albedo = mix(albedo, palC, riftRim * 0.78);
          float mesa = smoothstep(0.66, 0.80, fbm(sp * 4.2 + vec2(1.4, 6.6)));
          albedo = mix(albedo, palB * 1.18, mesa * 0.30);
          albedo *= 0.84 + 0.32 * det;
          region = smoothstep(0.32, 0.68, base) * (1.0 - rift);
          specPower = 20.0;
          specAmt = 0.18;
        } else if (kind < 4.5) {
          // Lava crust: basalt plates over a glowing molten web.
          vec2 lp = sp * (3.1 + 0.7 * size01) + vec2(2.6, 8.4);
          float edge = voronoiEdge(lp);
          float plates = smoothstep(0.030, 0.175, edge);
          float cracks = 1.0 - plates;
          float rockN = fbm(sp * 3.9 + vec2(4.4, 2.2));
          float lakes = smoothstep(0.63, 0.78, fbm(sp * 1.8 + vec2(12.1, 3.6)));
          float pulse = 0.78 + 0.22 * sin(t * 1.5 + sd * 9.0 + edge * 9.0);
          vec3 rock = mix(palA * 0.62, palA * 1.08, rockN);
          vec3 hot = mix(palB, palC, smoothstep(0.5, 0.9, lakes) * 0.55);
          albedo = mix(rock, hot, clamp(cracks * 0.92 + lakes * 0.80, 0.0, 1.0));
          float glowAmt = clamp(cracks * 0.85 + lakes * 0.85, 0.0, 1.2) * pulse;
          emissive += hot * glowAmt * 0.42;
          region = plates * (1.0 - lakes);
          specPower = 26.0;
          specAmt = 0.32;
        } else if (kind < 5.5) {
          // Ringed world: fine gold bands and one long-lived oval.
          float warp = fbm(sp * 1.6 + vec2(3.1, 6.4)) - 0.5;
          float bands = 0.5 + 0.5 * sin(lat * 12.0 + warp * 3.0 + 0.7);
          float bands2 = 0.5 + 0.5 * sin(lat * 27.0 - warp * 2.2 + 2.3);
          float det = fbm(sp * 3.6 + vec2(9.2, 1.8));
          albedo = mix(palA, palB, smoothstep(0.22, 0.78, bands));
          albedo = mix(albedo, palC, smoothstep(0.58, 0.92, bands2) * 0.34);
          vec2 ov = vec2(lonX - 0.26, (lat + 0.23) * 2.4);
          albedo = mix(albedo, palC * 0.95, exp(-dot(ov, ov) * 5.0) * 0.45);
          albedo *= 0.82 + 0.36 * det;
          region = 0.30 + 0.40 * bands;
          specPower = 24.0;
          specAmt = 0.22;
        } else if (kind < 6.5) {
          // Moss and sea: branching continents, uplands, rivers, little haze.
          float f1 = fbm(sp * 1.7 + vec2(3.7, 6.1));
          float f2 = fbm(sp * 4.2 + vec2(2.5, 8.4));
          float landV = f1 * 0.74 + f2 * 0.26;
          float land = smoothstep(0.48, 0.53, landV);
          float high = smoothstep(0.58, 0.72, landV);
          float riverBase = fbm(sp * 2.7 + vec2(7.7, 1.1));
          float river = 1.0 - smoothstep(0.0, 0.045, abs(riverBase * 2.0 - 1.0));
          vec3 sea = mix(palA * 0.50, palA * 0.95, smoothstep(0.25, 0.70, f2));
          vec3 meadow = mix(palB * 0.78, palB * 1.12, smoothstep(0.25, 0.70, f2));
          vec3 upland = mix(meadow, palC * 0.62, high * 0.55);
          albedo = mix(sea, upland, land);
          albedo = mix(albedo, palC * 0.95, river * land * 0.55);
          float cl = smoothstep(0.66, 0.86, fbm(csp * 3.2 + vec2(4.4, 2.2)));
          albedo = mix(albedo, vec3(0.94, 0.98, 0.96), cl * 0.32);
          region = land * (1.0 - high * 0.35);
          specPower = 30.0;
          specAmt = 0.45;
        } else if (kind < 7.5) {
          // Storm world: spiral cloud bands and a dark eye.
          vec2 v1 = sp - vec2(-0.20, 0.04);
          vec2 v2 = sp - vec2(0.36, -0.26);
          float r1 = length(v1) + 0.07;
          float a1 = atan(v1.y, v1.x);
          float r2 = length(v2) + 0.07;
          float a2 = atan(v2.y, v2.x);
          float spiral1 = sin(a1 * 2.5 + log(r1) * 4.4 - t * 0.42);
          float spiral2 = sin(a2 * 2.0 - log(r2) * 5.2 + 1.3 + t * 0.28);
          float flow = fbm(sp * 2.4 + vec2(4.2, 7.6) + 0.55 * vec2(spiral1, spiral2));
          float swirl = smoothstep(0.32, 0.74, 0.5 + 0.34 * spiral1 + 0.22 * spiral2 + 0.34 * (flow - 0.5));
          albedo = mix(palA * 0.82, palB, swirl);
          albedo = mix(albedo, palC, smoothstep(0.58, 0.90, 0.5 + 0.5 * spiral2) * 0.56);
          float eye = exp(-r1 * r1 * 38.0);
          albedo = mix(albedo, palC * 0.75, eye * 0.78);
          albedo *= 0.76 + 0.40 * flow;
          region = 0.25 + 0.50 * flow;
          specPower = 20.0;
          specAmt = 0.20;
        } else {
          // Ash and dust: cratered moon with dark maria and bright rims.
          float base = fbm(sp * 2.4 + vec2(3.9, 6.7));
          float maria = smoothstep(0.53, 0.72, fbm(sp * 1.35 + vec2(9.0, 2.4)));
          vec2 c1 = craterLayer(sp * 3.1 + vec2(1.7, 4.4), 0.72);
          vec2 c2 = craterLayer(sp * 7.4 + vec2(4.4, 2.6), 0.56);
          float rim = max(c1.x, c2.x * 0.78);
          float bowl = max(c1.y, c2.y * 0.75);
          albedo = mix(palB, palA, clamp(maria * 0.85 + base * 0.30, 0.0, 1.0));
          albedo = mix(albedo, palA * 0.42, bowl * 0.78);
          albedo = mix(albedo, palC, rim * 0.82);
          albedo *= 0.84 + 0.30 * fbm(sp * 8.6 + vec2(2.2, 7.7));
          region = 0.35 + 0.40 * base;
          specPower = 16.0;
          specAmt = 0.12;
        }

        // A world under attack: dark scorch marks with embers that flare while
        // hostile fleets are at the planet and cool to a dull glow afterwards.
        float damage = 1.0 - strength;
        if (damage > 0.01 && !falling) {
          float sn = fbm(sp * 3.3 + vec2(sd * 5.0, 2.7));
          float scorch = smoothstep(0.60, 0.74, sn) * smoothstep(0.04, 0.45, damage);
          albedo = mix(albedo, albedo * vec3(0.20, 0.16, 0.14) + vec3(0.015, 0.010, 0.008),
                       scorch * 0.78);
          float emberEdge = 1.0 - smoothstep(0.0, 0.045, abs(sn - 0.60));
          float emberPulse = mix(0.62 + 0.38 * sin(uTick * 0.33 + sd * 19.0 + sn * 19.0),
                                 0.85, calm);
          float emberAmt = emberEdge * smoothstep(0.02, 0.35, damage) *
                           (0.10 + 0.32 * attackVis) * emberPulse;
          emissive += vec3(1.0, 0.44, 0.12) * emberAmt;
        }

        // One warm sun from the upper left, a soft terminator, cool ambient.
        float ndl = max(dot(n, L), 0.0);
        float daylight = smoothstep(-0.12, 0.92, ndl);
        float lightAmt = 0.045 + 0.955 * pow(daylight, 0.95);
        float night = 1.0 - smoothstep(-0.02, 0.55, ndl);
        vec3 lit = albedo * (vec3(0.045, 0.062, 0.115) + sunTint * lightAmt * 1.04);
        float term = exp(-pow((ndl - 0.06) / 0.15, 2.0));
        lit += vec3(0.62, 0.30, 0.14) * term * 0.18;
        vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(n, H), 0.0), max(8.0, specPower)) * specAmt;
        lit += sunTint * spec * 0.85;
        lit *= mix(1.0, 0.42, darkBeat);
        vec3 body = lit + emissive * mix(1.0, 0.42, darkBeat);

        // Thin air at the rim, tinted by the active owner.
        vec3 airCol = mix(neutralAir, ownerAirCol, 0.55 * ownerAir);
        airCol *= mix(1.0, 0.30, darkBeat);
        float rim = pow(1.0 - z, 2.7);
        float rimLit = smoothstep(-0.22, 0.62, ndl);
        body += airCol * rim * (0.16 + 0.78 * rimLit);
        body += airCol * pow(1.0 - z, 4.5) * 0.14;

        // Captured world: a sharp rim flare, never a white-out.
        if (falling) {
          float rimFlash = (1.0 - smoothstep(0.0, 0.09, fall)) * step(0.0001, fall);
          body += vec3(1.0, 0.92, 0.76) * rimFlash * rim * (0.9 * (1.0 - 0.78 * calm));
        }

        // Owner lights on the night side; bigger worlds carry more.
        float cells = mix(5.0, 7.4, size01);
        vec2 lq = sp * cells + vec2(id * 1.37, id * 0.71);
        vec2 lc = floor(lq);
        vec2 lf = fract(lq) - 0.5;
        float h1 = hash21(lc + vec2(2.3, 7.1));
        float h2 = hash21(lc * 1.31 + vec2(4.1, id));
        vec2 loff = (vec2(h1, h2) - 0.5) * 0.62;
        float ldist = length(lf - loff);
        float lcore = 1.0 - smoothstep(0.085, 0.185, ldist);
        float lhalo = exp(-ldist * ldist * 20.0) * 0.62;
        float density = mix(0.74, 0.46, size01);
        float regionMask = smoothstep(0.20, 0.48, region);
        float town = step(density, h1) * regionMask * (lcore + lhalo);
        vec2 fq = sp * cells * 2.15 + vec2(id * 0.53, id * 1.19);
        vec2 fc = floor(fq);
        vec2 ff = fract(fq) - 0.5;
        float fh = hash21(fc * 1.7 + vec2(2.9, 5.3));
        float fdot = 1.0 - smoothstep(0.055, 0.15,
                       length(ff - (vec2(fh, fract(fh * 7.3)) - 0.5) * 0.6));
        float fine = step(0.48, fh) * regionMask * fdot * size01;
        float lightsOn = 0.05 + 0.95 * night;
        vec3 lights = vec3(0.0);
        float ringR = 0.0;
        if (falling) {
          float oldOn = 1.0 - smoothstep(0.02, 0.20, fall);
          float ringPhase = clamp((fall - 0.28) / 0.56, 0.0, 1.0);
          ringR = ringPhase * 1.32;
          float townR = length(q) + (h1 - 0.5) * 0.22 + (h2 - 0.5) * 0.10;
          float newOn = smoothstep(townR - 0.05, townR + 0.12, ringR);
          float oldOwn = step(0.5, prevCode);
          float newOwn = step(0.5, code);
          vec3 oldCol = ownerLight(prevCode);
          vec3 newCol = ownerLight(code);
          lights = (oldCol * 0.85 + ownerColor(prevCode) * 0.90) * oldOwn * town * oldOn
                 + (newCol * 0.85 + ownerColor(code) * 0.90) * newOwn * town * newOn
                 + newCol * newOwn * fine * newOn * 0.8;
        } else {
          float own = step(0.5, code);
          lights = (ownerLight(code) * 0.85 + ownerColor(code) * 0.90) * town * own
                 + ownerLight(code) * fine * own * 0.8;
        }
        body += lights * lightsOn * (1.25 + 0.55 * size01);

        // A ring of light races across the face as the world changes hands.
        if (falling) {
          float ringPhase = clamp((fall - 0.28) / 0.56, 0.0, 1.0);
          if (ringPhase > 0.0) {
            float wob = 0.045 * (fbm(sp * 5.0 + vec2(sd * 3.0, 1.7)) - 0.5);
            float rd = abs(length(q) - ringR + wob);
            float band = 1.0 - smoothstep(0.0, 0.075 + 0.02 * ringPhase, rd);
            float glow = exp(-rd * rd * 240.0) * 0.55;
            float env = smoothstep(0.0, 0.10, ringPhase) *
                        (1.0 - smoothstep(0.86, 1.0, ringPhase));
            vec3 ringC = mix(vec3(1.0, 0.95, 0.82), occ, 0.45);
            body += ringC * (band * 1.55 + glow) * env * (isLast > 0.5 ? 1.45 : 1.0);
            float ignition = (1.0 - smoothstep(0.0, 0.22, ringPhase)) *
                             exp(-dot(q, q) * 16.0) * 1.1;
            body += ringC * ignition;
          }
        }

        col = mix(col, body, mask);
      }
    }

    // The ringed world's wide tilted ring: far half behind the globe, near
    // half crossing in front of it.
    if (kind > 4.5 && kind < 5.5 && dist < R * 2.45 + 2.0 * aa) {
      float tiltR = 0.44;
      float cr = cos(tiltR);
      float sr = sin(tiltR);
      vec2 rq = vec2(d.x * cr + d.y * sr, -d.x * sr + d.y * cr) / R;
      float rr = length(vec2(rq.x, rq.y / 0.30));
      float bandMask = smoothstep(1.30, 1.38, rr) * (1.0 - smoothstep(2.18, 2.28, rr));
      if (bandMask > 0.001) {
        float t01 = clamp((rr - 1.30) / 0.98, 0.0, 1.0);
        float fine = 0.58 + 0.42 * sin(t01 * 42.0 + sd * 17.0);
        float gap = smoothstep(0.42, 0.47, t01) * (1.0 - smoothstep(0.52, 0.58, t01));
        float seam = 1.0 - smoothstep(0.0, 0.025, abs(t01 - 0.74));
        float alpha = bandMask * (1.0 - gap * 0.88) * fine * (1.0 - seam * 0.6);
        float lit = 0.55 + 0.45 * clamp(0.5 - rq.x * 0.45 - rq.y * 0.5, 0.0, 1.0);
        float inside = 1.0 - smoothstep(R - aa, R + aa, dist);
        float nearSide = step(0.0, rq.y);
        float vis = mix(1.0, nearSide, inside);
        vec3 ringC = mix(vec3(0.70, 0.62, 0.38),
                         vec3(0.97, 0.92, 0.76),
                         0.5 + 0.35 * sin(t01 * 19.0 + sd * 9.0));
        ringC *= mix(1.0, 0.30, darkBeat);
        col += ringC * alpha * lit * 0.62 * vis;
      }
    }

    // Air flares where an attacked world is hit, from the real state.
    if (attackVis > 0.001) {
      float ang = atan(d.y, d.x);
      float phase = mix(floor(uTick / 13.0 + sd * 11.0), 1.0, calm);
      float ang1 = hash21(vec2(id * 3.7, phase)) * 6.283185;
      float ang2 = hash21(vec2(id * 5.1, phase + 3.0)) * 6.283185;
      float pulse = mix(0.62 + 0.38 * sin(uTick * 0.9 + sd * 40.0), 1.0, calm);
      float d1 = atan(sin(ang - ang1), cos(ang - ang1));
      float d2 = atan(sin(ang - ang2), cos(ang - ang2));
      float f1 = exp(-d1 * d1 * 26.0);
      float f2 = exp(-d2 * d2 * 46.0);
      float rimBand = exp(-pow((dist - R * 1.02) / (R * 0.11), 2.0));
      float lick = exp(-pow((dist - R * 1.13) / (R * 0.22), 2.0));
      vec3 hitCol = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.48, 0.18), 0.45);
      col += hitCol * (f1 + 0.62 * f2) * rimBand * attackVis * pulse * 1.25;
      col += mix(hitCol, occ, 0.35) * (f1 + 0.40 * f2) * lick * attackVis * pulse * 0.50;
    }
  }

  // A captured world washes the sky with a brief warm pulse (calm: none).
  col += uFlashCol * uFlash * (0.08 + 0.16 * exp(-dot(p, p) * 1.2));

  // Gentle vignette, and a breath of film grain so dark gradients stay alive.
  vec2 vc = uv - 0.5;
  col *= 1.0 - dot(vc, vc) * 0.42;
  col += (hash21(uv * uRes + floor(t * 8.0)) - 0.5) * 0.008 * (1.0 - 0.6 * calm);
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
    float core = exp(-r2 * 22.0) * 0.55;
    float rim = p1 > 0.5
      ? smoothstep(0.40, 0.76, sqrt(r2)) * (1.0 - smoothstep(0.82, 1.0, sqrt(r2))) * 0.42
      : 0.0;
    amount = body * (1.0 - 0.38 * p1) + core + rim;
  } else if (kind < 1.5) {
    // Oriented streak. p1=0 is uniform, p1=1 fades from head (+x) to tail.
    float across = abs(vP.y);
    float body = pow(max(0.0, 1.0 - across), 2.7) * 0.62;
    float core = exp(-across * across * 9.0) * 0.72;
    float head = mix(1.0, clamp(vP.x * 0.5 + 0.5, 0.0, 1.0), clamp(p1, 0.0, 1.0));
    float edge = 1.0 - smoothstep(0.84, 1.0, abs(vP.x));
    amount = (body + core) * head * edge;
  } else if (kind < 2.5) {
    // Shock ring: a bright broken leading edge with a soft pressure haze.
    float r = length(vP);
    float ang = atan(vP.y, vP.x);
    float wob = sin(ang * 5.0 + p2 * 6.5) * 0.016 + sin(ang * 9.0 - p2 * 9.0) * 0.008;
    float rr = r - wob;
    float w = max(0.018, p1);
    float lead = smoothstep(w, 0.0, abs(rr - 0.78));
    float halo = exp(-abs(rr - 0.78) * 16.0 / max(w, 0.06)) * 0.30;
    float trail = rr > 0.78
      ? exp(-(rr - 0.78) * 5.0 / max(w, 0.08)) * 0.22
      : 0.0;
    float breakup = 0.78 + 0.22 * sin(ang * 7.0 - p2 * 12.0 + r * 9.0);
    amount = (lead * 0.95 + halo + trail) * breakup * (1.0 - smoothstep(0.93, 1.0, r));
  } else {
    // Tapered comet spark, brightest near its head at +x.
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

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function hash(seed, i) {
  let x = ((seed >>> 0) * 374761393 + Math.imul(i + 1, 668265263) + 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function boardScale(state) {
  const board = state && state.board ? state.board : null;
  const width =
    board && Number.isFinite(board.width) && board.width > 0 ? board.width : 1000;
  const height =
    board && Number.isFinite(board.height) && board.height > 0 ? board.height : 600;
  return Math.min((VIEW_WIDTH - 56) / width, (VIEW_HEIGHT - 56) / height);
}

export function drawnPlanetRadius(state, planet) {
  return planet.radius * boardScale(state) * PLANET_DRAW_SCALE;
}

function ownerCode(owner) {
  if (owner === 0) return 1;
  if (owner === 1) return 2;
  return 0;
}

function colorForOwner(owner) {
  if (owner === 0) return SIDE_RGB[0];
  if (owner === 1) return SIDE_RGB[1];
  return NEUTRAL_RGB;
}

function lightForOwner(owner) {
  if (owner === 0) return SIDE_RGB_LIGHT[0];
  if (owner === 1) return SIDE_RGB_LIGHT[1];
  return [0.78, 0.83, 0.9];
}

function captureEvents(state, flight) {
  const source =
    flight && Array.isArray(flight.events) && flight.events.length > 0
      ? flight.events
      : state && Array.isArray(state.events)
        ? state.events
        : [];
  return source.filter(
    (event) =>
      event &&
      event.type === 'capture' &&
      event.planet !== null &&
      event.planet !== undefined,
  );
}

export function isLastPlanetCapture(state, event) {
  if (!state || !event || !(state.planets && state.planets.length > 0)) return false;
  if (!winner(state)) return false;
  if (event.previousOwner === null || event.previousOwner === undefined) return false;
  return state.planets.every((planet) => planet.owner !== event.previousOwner);
}

export function fallDurationTicks(isLast) {
  return isLast ? FALL_TICKS_LAST : FALL_TICKS;
}

function latestCapture(state, flight, tick, planetId = null) {
  const captures = captureEvents(state, flight);
  let latest = null;
  for (const event of captures) {
    if (planetId !== null && event.planet !== planetId) continue;
    const age = tick - event.tick;
    if (age < 0) continue;
    const last = isLastPlanetCapture(state, event);
    const duration = fallDurationTicks(last);
    if (age > duration) continue;
    if (!latest || event.tick >= latest.event.tick) {
      latest = { event, age, duration, last };
    }
  }
  return latest;
}

// A short, deterministic kick when the shock wave leaves a falling world.
// Scaled by the visible width so a close-up and the whole map feel alike.
function fallShake(state, flight, tick, reducedMotion, touching, width) {
  if (reducedMotion || touching || !state) return null;
  const latest = latestCapture(state, flight, tick, null);
  if (!latest) return null;
  const f = latest.age / latest.duration;
  const rise = smoothstep(0.24, 0.31, f);
  const falloff = 1 - smoothstep(0.31, 0.66, f);
  const env = rise * falloff;
  if (env <= 0.0001) return null;
  const seed = hash(
    Number.isFinite(state.seed) ? state.seed >>> 0 : 1,
    (latest.event.planet ?? 0) * 17 + 3,
  );
  const phase = seed * TAU;
  const amp = width * (latest.last ? SHAKE_LAST : SHAKE_NORMAL);
  const age = latest.age;
  return {
    dx: Math.sin(age * 1.45 + phase) * amp * env,
    dy: Math.cos(age * 1.92 + phase * 1.6) * amp * 0.82 * env,
  };
}

/**
 * Camera state for the whole look. One instance per match; reset() starts a
 * fresh intro. `update` is deterministic from the flight tick and events.
 */
export function createCamera() {
  const full = () => ({
    x: 0,
    y: 0,
    width: VIEW_WIDTH,
    height: VIEW_HEIGHT,
    zoomed: false,
    look: false,
  });
  const cam = {
    rect: full(),
    introCancelled: false,
    endCancelled: false,
    end: null,
    reset() {
      this.rect = full();
      this.introCancelled = false;
      this.endCancelled = false;
      this.end = null;
    },
    update({ state, flight, view, tick, reducedMotion }) {
      const safeTick = Number.isFinite(Number(tick)) ? Number(tick) : 0;
      const touching = Boolean(view && (view.touch || view.dragging));
      const still = Boolean(reducedMotion);
      const explicit = sanitizeLook(view && view.look);
      if (explicit) {
        const rect = {
          x: explicit.x,
          y: explicit.y,
          width: explicit.width,
          height: (explicit.width * VIEW_HEIGHT) / VIEW_WIDTH,
          zoomed: true,
          look: true,
        };
        const shake = fallShake(state, flight, safeTick, still, touching, explicit.width);
        if (shake) {
          rect.x += shake.dx;
          rect.y += shake.dy;
        }
        this.rect = rect;
        return this.rect;
      }
      if (touching) {
        this.introCancelled = true;
        this.endCancelled = true;
      }
      const stillMotion = still;

      if (!this.endCancelled && !stillMotion && state && winner(state)) {
        if (!this.end) {
          const latest = latestCapture(state, flight, safeTick, null);
          if (latest) {
            const planet = (state.planets || []).find((p) => p.id === latest.event.planet);
            if (planet) {
              this.end = {
                tick: latest.event.tick,
                planet,
                isLast: latest.last,
              };
            }
          }
        }
        if (this.end) {
          const duration = this.end.isLast ? END_TICKS_LAST : END_TICKS;
          const p = clamp((safeTick - this.end.tick) / duration, 0, 1);
          if (p > 0) {
            const eased = easeInOutCubic(p);
            const zoom = 1 + ((this.end.isLast ? END_ZOOM_LAST : END_ZOOM) - 1) * eased;
            const width = VIEW_WIDTH / zoom;
            const height = VIEW_HEIGHT / zoom;
            const anchor = worldToCanvas(state, this.end.planet.x, this.end.planet.y);
            const targetX = clamp(anchor.x - width / 2, 0, VIEW_WIDTH - width);
            const targetY = clamp(anchor.y - height / 2, 0, VIEW_HEIGHT - height);
            const rect = {
              x: targetX * eased,
              y: targetY * eased,
              width: VIEW_WIDTH + (width - VIEW_WIDTH) * eased,
              height: VIEW_HEIGHT + (height - VIEW_HEIGHT) * eased,
              zoomed: eased > 0.02,
              look: false,
            };
            const shake = fallShake(state, flight, safeTick, still, touching, rect.width);
            if (shake) {
              rect.x += shake.dx;
              rect.y += shake.dy;
            }
            this.rect = rect;
            return this.rect;
          }
        }
      }

      if (!this.introCancelled && !still && !this.end && safeTick < INTRO_TICKS) {
        const p = clamp(safeTick / INTRO_TICKS, 0, 1);
        const zoom = 1 + (INTRO_ZOOM - 1) * (1 - easeOutCubic(p));
        const width = VIEW_WIDTH / zoom;
        const height = VIEW_HEIGHT / zoom;
        this.rect = {
          x: (VIEW_WIDTH - width) / 2,
          y: (VIEW_HEIGHT - height) / 2,
          width,
          height,
          zoomed: zoom > 1.001,
          look: false,
        };
        return this.rect;
      }

      const rect = full();
      const shake = fallShake(state, flight, safeTick, still, touching, rect.width);
      if (shake) {
        rect.x += shake.dx;
        rect.y += shake.dy;
      }
      this.rect = rect;
      return this.rect;
    },
  };
  return cam;
}

export function sanitizeLook(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  const width = Number(value.width);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || width <= 0) {
    return null;
  }
  return { x, y, width };
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`worlds shader compile failed: ${log}`);
  }
  return shader;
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
    throw new Error(`worlds shader link failed: ${log}`);
  }
  return prog;
}

export function createWorlds(gl) {
  const bg = program(gl, BG_VS, BG_FS);
  const fx = program(gl, FX_VS, FX_FS);
  const bgU = {
    res: gl.getUniformLocation(bg, 'uRes'),
    cam: gl.getUniformLocation(bg, 'uCam'),
    tick: gl.getUniformLocation(bg, 'uTick'),
    flash: gl.getUniformLocation(bg, 'uFlash'),
    flashCol: gl.getUniformLocation(bg, 'uFlashCol'),
    calm: gl.getUniformLocation(bg, 'uCalm'),
    count: gl.getUniformLocation(bg, 'uCount'),
    planets: gl.getUniformLocation(bg, 'uPlanets[0]'),
    meta: gl.getUniformLocation(bg, 'uMeta[0]'),
    fall: gl.getUniformLocation(bg, 'uFall[0]'),
  };
  const fxU = { cam: gl.getUniformLocation(fx, 'uCam') };

  const bgVao = gl.createVertexArray();
  const fxData = new Float32Array(MAX_FX * FLOATS_PER_FX);
  const fxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, fxBuf);
  gl.bufferData(gl.ARRAY_BUFFER, fxData.byteLength, gl.DYNAMIC_DRAW);
  let fxCount = 0;

  function writeFx(x, y, hw, hh, angle, kind, col, alpha, p1 = 0, p2 = 0) {
    if (fxCount >= MAX_FX) return;
    const o = fxCount * FLOATS_PER_FX;
    fxData[o] = x;
    fxData[o + 1] = y;
    fxData[o + 2] = hw;
    fxData[o + 3] = hh;
    fxData[o + 4] = angle;
    fxData[o + 5] = kind;
    fxData[o + 6] = col[0];
    fxData[o + 7] = col[1];
    fxData[o + 8] = col[2];
    fxData[o + 9] = alpha;
    fxData[o + 10] = p1;
    fxData[o + 11] = p2;
    fxCount += 1;
  }

  function planetUniforms(frame) {
    const { state, flight, tick } = frame;
    const planets = Math.min(MAX_PLANETS, state.planets.length);
    const pdata = new Float32Array(MAX_PLANETS * 4);
    const mdata = new Float32Array(MAX_PLANETS * 4);
    const fdata = new Float32Array(MAX_PLANETS * 4);
    const captures = captureEvents(state, flight);
    const scale = boardScale(state);
    const seedBase = Number.isFinite(state.seed) ? state.seed >>> 0 : 1;
    const fleets = Array.isArray(state.fleets) ? state.fleets : [];
    let flash = 0;
    let flashCol = SIDE_RGB[0];
    for (let i = 0; i < planets; i += 1) {
      const planet = state.planets[i];
      const center = worldToCanvas(state, planet.x, planet.y);
      const radius = planet.radius * scale * PLANET_DRAW_SCALE;
      const strength =
        planet.maxDefense > 0 && Number.isFinite(planet.defense)
          ? clamp(planet.defense / planet.maxDefense, 0, 1)
          : 1;
      let hostiles = 0;
      for (const fleet of fleets) {
        if (!fleet || !(fleet.count > 0)) continue;
        if (fleet.planet !== planet.id) continue;
        if ((planet.owner === 0 || planet.owner === 1) && fleet.owner === planet.owner) {
          continue;
        }
        hostiles += fleet.count;
      }
      const attack = hostiles > 0 ? clamp(0.35 + hostiles / 14, 0.35, 1) : 0;
      pdata[i * 4] = center.x;
      pdata[i * 4 + 1] = center.y;
      pdata[i * 4 + 2] = radius;
      pdata[i * 4 + 3] = ownerCode(planet.owner);
      mdata[i * 4] = planet.id;
      mdata[i * 4 + 1] = planet.radius;
      mdata[i * 4 + 2] = strength;
      mdata[i * 4 + 3] = hash(seedBase, planet.id * 31 + 5);

      const latest = latestCapture(state, flight, tick, planet.id);
      if (latest) {
        fdata[i * 4] = clamp(latest.age / latest.duration, 0, 1);
        fdata[i * 4 + 1] = ownerCode(latest.event.previousOwner);
        fdata[i * 4 + 2] = latest.last ? 1 : 0;
      }
      fdata[i * 4 + 3] = attack;

      if (!frame.reducedMotion) {
        for (const event of captures) {
          if (!event) continue;
          const age = tick - event.tick;
          if (age < 0 || age >= 44) continue;
          const a = 0.24 * Math.pow(1 - age / 44, 2);
          if (a > flash) {
            flash = a;
            flashCol = colorForOwner(event.newOwner);
          }
        }
      }
    }
    return { planets, pdata, mdata, fdata, flash, flashCol };
  }

  function draw(frame) {
    if (!frame || !frame.state || !frame.width || !frame.height) return;
    const { camera, tick } = frame;
    const u = planetUniforms(frame);
    gl.viewport(0, 0, frame.width, frame.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.useProgram(bg);
    gl.uniform2f(bgU.res, frame.width, frame.height);
    gl.uniform4f(bgU.cam, camera.x, camera.y, camera.width, camera.height);
    gl.uniform1f(bgU.tick, tick);
    gl.uniform1f(bgU.flash, u.flash);
    gl.uniform3f(bgU.flashCol, u.flashCol[0], u.flashCol[1], u.flashCol[2]);
    gl.uniform1f(bgU.calm, frame.reducedMotion ? 1 : 0);
    gl.uniform1i(bgU.count, u.planets);
    gl.uniform4fv(bgU.planets, u.pdata);
    gl.uniform4fv(bgU.meta, u.mdata);
    gl.uniform4fv(bgU.fall, u.fdata);
    gl.bindVertexArray(bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  function buildFallFx(frame) {
    fxCount = 0;
    const { state, flight, tick, camera, reducedMotion } = frame;
    const scale = boardScale(state);
    const captures = captureEvents(state, flight);
    const screenScale = VIEW_WIDTH / camera.width;
    const seedBase = Number.isFinite(state.seed) ? state.seed >>> 0 : 1;
    const calm = reducedMotion ? 0.55 : 1;
    const calmFlash = reducedMotion ? 0 : 1;
    for (const event of captures) {
      const planet = (state.planets || []).find((p) => p.id === event.planet);
      if (!planet) continue;
      const last = isLastPlanetCapture(state, event);
      const duration = fallDurationTicks(last);
      const age = tick - event.tick;
      if (age < 0 || age > duration) continue;
      const f = clamp(age / duration, 0, 1);
      // R is already in screen pixels; big only lets the last world's wave
      // spread a little further.
      const big = last ? 1.42 : 1;
      const R = planet.radius * scale * PLANET_DRAW_SCALE * screenScale;
      const c = worldToCanvas(state, planet.x, planet.y);
      const x = (c.x - camera.x) * screenScale;
      const y = (c.y - camera.y) * screenScale;
      const owner = colorForOwner(event.newOwner);
      const white = [1.0, 0.93, 0.76];
      const ember = [1.0, 0.56, 0.22];
      const blend = [
        white[0] * 0.6 + owner[0] * 0.4,
        white[1] * 0.6 + owner[1] * 0.4,
        white[2] * 0.6 + owner[2] * 0.4,
      ];
      const seed =
        Math.floor(hash(seedBase, planet.id * 13 + 7) * 1e6) + planet.id * 97;

      // Sharp start: one quick ring snaps out to the limb and is gone.
      if (f < 0.17) {
        const k = f / 0.17;
        const snap = 1 - Math.pow(1 - k, 2.4);
        const rr = R * (0.30 + 0.85 * snap) * big;
        writeFx(
          x, y, rr / 0.78, rr / 0.78, 0, 2, white,
          0.52 * (1 - k) * (1 - k) * calmFlash,
          0.055, f * 9.0,
        );
      }

      // Held breath of dark: nothing is added between 0.14 and 0.23.

      // The ring of light erupts on the face and air answers it.
      if (f > 0.23 && f < 0.64) {
        const k = clamp((f - 0.23) / 0.41, 0, 1);
        const env = Math.pow(Math.sin(Math.PI * k), 1.25);
        const size = R * (1.18 + 0.85 * env) * big;
        writeFx(x, y, size, size, 0, 0, blend, 0.20 * env * calm, 0.70, 0);
      }

      // Shock waves roll outward, bright at the broken leading edge.
      for (let ring = 0; ring < 3; ring += 1) {
        const start = 0.27 + ring * 0.075;
        if (f < start) continue;
        const k = clamp((f - start) / (0.94 - start), 0, 1);
        if (k >= 1) continue;
        const grow = 1 - Math.pow(1 - k, 2.3);
        const rr = R * 0.88 + (R * (1.25 + ring * 0.62) + 26 * big) * grow;
        const alpha =
          Math.pow(1 - k, 1.55) * (0.62 - ring * 0.13) * calm * (ring === 0 ? 1 : 0.86);
        writeFx(
          x, y, rr / 0.78, rr / 0.78, 0, 2,
          ring === 0 ? blend : owner,
          Math.max(0, alpha),
          0.036 + ring * 0.013,
          f * 6.0 + ring * 1.7,
        );
      }

      // Debris streaks flung off the limb.
      for (let k = 0; k < 18; k += 1) {
        const angle = (k / 18) * TAU + (hash(seed, k) - 0.5) * 0.42;
        const delay = 0.28 + hash(seed, k + 5) * 0.12;
        if (f < delay) continue;
        const kk = clamp((f - delay) / (0.97 - delay), 0, 1);
        const speed = R * (0.8 + hash(seed, k + 11) * 1.4) + 34 * big;
        const travel = R * 0.98 + speed * (1 - Math.pow(1 - kk, 1.6));
        const cx = x + Math.cos(angle) * travel;
        const cy = y + Math.sin(angle) * travel;
        const len = (R * (0.14 + hash(seed, k + 23) * 0.30) + 12 * big) * (1 - 0.45 * kk);
        const col3 = k % 4 === 0 ? white : k % 3 === 0 ? owner : ember;
        writeFx(
          cx - Math.cos(angle) * len,
          cy - Math.sin(angle) * len,
          len,
          (1.6 + hash(seed, k + 30) * 2.2) * big,
          angle, 3, col3,
          0.78 * Math.pow(1 - kk, 1.35) * calm,
          0.70, 0.55,
        );
      }

      // Glowing embers cooling as they drift outward.
      for (let k = 0; k < 14; k += 1) {
        const angle = hash(seed + 53, k * 3) * TAU;
        const start = 0.27 + hash(seed + 53, k * 3 + 3) * 0.18;
        if (f < start) continue;
        const kk = clamp((f - start) / (0.98 - start), 0, 1);
        const rr = R * 1.04 + (R * 0.62 + 22 * big) * kk;
        const cx = x + Math.cos(angle + kk * 0.25) * rr;
        const cy = y + Math.sin(angle + kk * 0.25) * rr * 0.94;
        const sz =
          (R * (0.05 + hash(seed + 53, k * 3 + 1) * 0.075) + 2.2 * big) * (1 - 0.5 * kk);
        const colE = k % 3 === 0 ? white : k % 2 === 0 ? owner : ember;
        writeFx(cx, cy, sz * 2.1, sz * 2.1, 0, 0, colE,
          0.50 * Math.pow(1 - kk, 1.5) * calm, 0.30, 0);
      }
    }
    if (frame.warm && fxCount === 0) {
      for (let kind = 0; kind < 4; kind += 1) {
        writeFx(-10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
      }
    }
  }

  function drawEffects(frame) {
    if (!frame || !frame.state || !frame.width || !frame.height) return;
    buildFallFx(frame);
    if (fxCount === 0) return;
    gl.viewport(0, 0, frame.width, frame.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(fx);
    gl.uniform4f(fxU.cam, 0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, fxData, 0, fxCount * FLOATS_PER_FX);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 48, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 48, 40);
    for (const i of [0, 1, 2, 3]) gl.vertexAttribDivisor(i, 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, fxCount);
    for (const i of [0, 1, 2, 3]) gl.vertexAttribDivisor(i, 0);
    gl.disable(gl.BLEND);
  }

  return { draw, drawEffects };
}
