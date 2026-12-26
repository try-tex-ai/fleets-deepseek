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
 * The world pass is one instanced quad strip: instance 0 is the full screen
 * of sky, each further instance is the bounding quad of one world. That keeps
 * software WebGL from paying for every planet at every pixel.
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
const END_TICKS_LAST = 105;
const END_ZOOM = 1.42;
const END_ZOOM_LAST = 1.72;
const FALL_TICKS = 190;
const FALL_TICKS_LAST = 240;
const FLOATS_PER_FX = 12;
const MAX_FX = 1200;
const SHAKE_NORMAL = 0.0042;
const SHAKE_LAST = 0.0075;
const NEUTRAL_AIR = [0.34, 0.56, 0.88];
const PLANET_QUAD = 2.65;

const BG_VS = `#version 300 es
precision highp float;

uniform vec4 uCam;
uniform vec4 uPlanets[12];
uniform vec4 uMeta[12];
uniform vec4 uFall[12];
uniform vec4 uEnv[12];
uniform vec4 uTint[12];
uniform vec4 uHalo[12];
uniform vec4 uAir[12];
uniform float uSkyPass;

out vec2 vLocal;
flat out float vSky;
flat out vec4 vShape;
flat out vec4 vOwner;
flat out vec4 vEnv;
flat out vec4 vTint;
flat out vec4 vHalo;
flat out vec4 vAir;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0,
                     (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  if (uSkyPass > 0.5) {
    vSky = 1.0;
    vLocal = vec2(0.0);
    vShape = vec4(0.0);
    vOwner = vec4(0.0);
    vEnv = vec4(0.0);
    vTint = vec4(0.0);
    vHalo = vec4(1.0);
    vAir = vec4(0.0);
    gl_Position = vec4(corner, 0.0, 1.0);
  } else {
    int idx = gl_InstanceID;
    vec4 pl = uPlanets[idx];
    vec4 me = uMeta[idx];
    vec4 fl = uFall[idx];
    vec4 env = uEnv[idx];
    float extent = pl.z * ${PLANET_QUAD.toFixed(2)};
    vec2 local = corner * extent;
    vec2 world = pl.xy + local;
    vec2 uv = (world - uCam.xy) / uCam.zw;
    gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
    vSky = 0.0;
    vLocal = local;
    vShape = vec4(pl.z, me.x, me.w, me.y);
    vOwner = vec4(pl.w, fl.y, me.z, fl.x);
    vEnv = vec4(env.x, env.y, env.z, fl.z);
    vTint = uTint[idx];
    vHalo = uHalo[idx];
    vAir = uAir[idx];
  }
}`;

const BG_FS = `#version 300 es
precision highp float;

uniform vec2 uRes;
uniform vec4 uCam;
uniform float uTick;
uniform float uFlash;
uniform vec3 uFlashCol;
uniform float uCalm;

in vec2 vLocal;
flat in float vSky;
flat in vec4 vShape;
flat in vec4 vOwner;
flat in vec4 vEnv;
flat in vec4 vTint;
flat in vec4 vHalo;
flat in vec4 vAir;
out vec4 outColor;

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

// One crater per grid cell, without neighbour loops: a cheap ring and bowl.
vec2 craterCell(vec2 p, float density) {
  vec2 cell = floor(p);
  vec2 lp = fract(p) - 0.5;
  vec2 h = hash22(cell);
  vec2 c = (h - 0.5) * 0.34;
  float rad = 0.12 + 0.18 * fract(h.y * 7.3);
  float on = step(density, hash21(cell + vec2(3.1, 7.7)));
  float dd = length(lp - c) / rad;
  float rim = smoothstep(0.68, 0.90, dd) * (1.0 - smoothstep(0.97, 1.16, dd)) * on;
  float bowl = (1.0 - smoothstep(0.0, 0.72, dd)) * on;
  return vec2(rim, bowl);
}

vec3 spinSphere(vec3 n, float tilt, float angle) {
  vec3 ax = normalize(vec3(sin(tilt), cos(tilt), 0.0));
  float c = cos(angle);
  float s = sin(angle);
  return n * c + cross(ax, n) * s + ax * dot(ax, n) * (1.0 - c);
}

vec3 ownerColor(float code) {
  vec3 c = vec3(0.655, 0.706, 0.784);
  c = mix(c, vec3(0.220, 0.741, 0.973), step(0.5, code));
  c = mix(c, vec3(0.961, 0.620, 0.043), step(1.5, code));
  return c;
}

vec3 ownerLight(float code) {
  vec3 c = vec3(0.78, 0.83, 0.90);
  c = mix(c, vec3(0.729, 0.902, 0.992), step(0.5, code));
  c = mix(c, vec3(0.992, 0.902, 0.541), step(1.5, code));
  return c;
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

vec3 skyColor(vec2 uv, float aspect, float t, float calm) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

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

  // One huge, quiet, dim banded world far off in the lower right corner.
  vec2 huge = p - vec2(0.86, 0.46);
  float hugeD = length(huge);
  float hugeMask = 1.0 - smoothstep(0.388, 0.40, hugeD);
  if (hugeMask > 0.001) {
    vec2 hq = huge / 0.40;
    float hz = sqrt(max(0.0, 1.0 - dot(hq, hq)));
    vec3 hn = vec3(hq, hz);
    vec3 hL = normalize(vec3(-0.58, -0.64, 0.55));
    float hndl = max(dot(hn, hL), 0.0);
    float hband = 0.5 + 0.5 * sin(hn.y * 12.0 + vnoise(hq * 4.4 + vec2(4.3, 1.1)) * 2.6);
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
  return col;
}

vec3 planetSurface(
  float id, float sd, float size01, float t,
  vec2 sp, vec2 csp, float lat, float lonX,
  out float region, out vec3 emissive
) {
  float kind = mod(id, 9.0);
  float f1 = fbm(sp * 1.55 + vec2(sd * 3.7, sd * 1.3));
  float f2 = fbm(sp * 3.4 + vec2(sd * 11.3, sd * 4.1) + f1 * 0.7);
  float fcl = fbm(csp * 3.2 + vec2(sd * 7.1, sd * 2.3));
  float edge = voronoiEdge(sp * (3.2 + 0.8 * size01) + vec2(sd * 9.1, sd * 3.3));
  vec2 crA = craterCell(sp * 3.1 + vec2(1.7, 4.4) + vec2(sd * 5.0), 0.72);
  vec2 crB = craterCell(sp * 7.4 + vec2(4.4, 2.6) + vec2(sd * 9.0), 0.56);

  float k0 = 1.0 - step(0.5, kind);
  float k1 = step(0.5, kind) - step(1.5, kind);
  float k2 = step(1.5, kind) - step(2.5, kind);
  float k3 = step(2.5, kind) - step(3.5, kind);
  float k4 = step(3.5, kind) - step(4.5, kind);
  float k5 = step(4.5, kind) - step(5.5, kind);
  float k6 = step(5.5, kind) - step(6.5, kind);
  float k7 = step(6.5, kind) - step(7.5, kind);
  float k8 = step(7.5, kind);

  // 0 banded gas: wavy latitude bands and a great oval storm.
  float gasY = lat * 4.8 + (f1 - 0.5) * 1.25 + (f2 - 0.5) * 1.5;
  float gasB1 = 0.5 + 0.5 * sin(gasY * 5.2 + 0.4);
  float gasB2 = 0.5 + 0.5 * sin(gasY * 9.7 + 1.9 + f1 * 2.6);
  vec2 gs = vec2((lonX - 0.16) / 0.36, (lat + 0.04) / 0.17);
  vec3 gasC = mix(vec3(0.16, 0.11, 0.35), vec3(0.55, 0.42, 0.76),
                  smoothstep(0.32, 0.68, gasB1 * 0.62 + gasB2 * 0.38));
  gasC = mix(gasC, vec3(0.94, 0.82, 0.88), smoothstep(0.60, 0.92, gasB2) * 0.50);
  gasC = mix(gasC, vec3(0.68, 0.56, 0.86), 0.62 / (1.0 + dot(gs, gs) * 2.8));
  gasC *= 0.86 + 0.28 * f2;

  // 1 ocean and cloud: dark sea, island chains and white cloud bands.
  float oceV = f1 * 0.74 + f2 * 0.26;
  float oceLand = smoothstep(0.525, 0.575, oceV);
  float oceCoast = smoothstep(0.495, 0.53, oceV) * (1.0 - oceLand);
  vec3 oceC = mix(vec3(0.020, 0.115, 0.250), vec3(0.032, 0.205, 0.390),
                  smoothstep(0.28, 0.72, f2));
  vec3 oceGround = mix(vec3(0.09, 0.50, 0.56), vec3(0.20, 0.66, 0.58), f2);
  oceC = mix(oceC, oceGround, oceLand);
  oceC = mix(oceC, vec3(0.69, 0.74, 0.78), oceCoast * 0.35);
  float oceCloud = smoothstep(0.50, 0.72, fcl + 0.22 * (f2 - 0.5));

  // 2 cracked ice: bright plates split by a dark fracture web.
  float iceCrack = 1.0 - smoothstep(0.018, 0.070, edge);
  float iceHair = smoothstep(0.060, 0.085, edge) * (1.0 - smoothstep(0.085, 0.14, edge));
  vec3 iceC = mix(vec3(0.60, 0.75, 0.82), vec3(0.78, 0.91, 0.97), smoothstep(0.25, 0.75, f1));
  iceC = mix(iceC, vec3(0.97, 0.99, 1.0), smoothstep(0.46, 0.82, f2) * 0.65);
  iceC = mix(iceC, vec3(0.055, 0.12, 0.19), iceCrack * 0.86);
  iceC = mix(iceC, vec3(0.97, 0.99, 1.0), iceHair * 0.55);

  // 3 dry canyon: strata, winding dark rifts with sunlit rims, mesas.
  float canA = abs(f2 * 2.0 - 1.0);
  float canRift = 1.0 - smoothstep(0.0, 0.075, canA);
  float canRim = smoothstep(0.075, 0.12, canA) * (1.0 - smoothstep(0.13, 0.27, canA));
  float canStrata = 0.5 + 0.5 * sin(lat * 24.0 + f1 * 5.2 + f2 * 2.6);
  vec3 canC = mix(vec3(0.31, 0.12, 0.065), vec3(0.78, 0.44, 0.21),
                  smoothstep(0.28, 0.72, f1 * 0.7 + f2 * 0.3));
  canC = mix(canC, vec3(0.98, 0.83, 0.58), smoothstep(0.55, 0.95, canStrata) * 0.24);
  canC = mix(canC, vec3(0.075, 0.030, 0.016), canRift * 0.92);
  canC = mix(canC, vec3(0.98, 0.83, 0.58), canRim * 0.78);
  canC = mix(canC, vec3(0.92, 0.52, 0.25),
             smoothstep(0.66, 0.80, f2 * 0.6 + f1 * 0.4) * 0.30);
  canC *= 0.84 + 0.32 * f2;

  // 4 lava crust: basalt plates over a glowing molten web and lakes.
  float lavPlates = smoothstep(0.040, 0.21, edge);
  float lavCracks = 1.0 - lavPlates;
  float lavLakes = smoothstep(0.60, 0.77, f1 * 0.7 + f2 * 0.3);
  vec3 lavRock = mix(vec3(0.135, 0.085, 0.078), vec3(0.26, 0.17, 0.15), f2);
  vec3 lavHot = mix(vec3(0.95, 0.39, 0.075), vec3(1.0, 0.88, 0.52),
                    smoothstep(0.5, 0.9, lavLakes) * 0.38);
  float lavGlow = clamp(lavCracks * 0.90 + lavLakes * 0.72, 0.0, 1.0);
  vec3 lavC = mix(lavRock, lavHot, lavGlow);
  emissive = k4 * lavHot *
             (lavGlow * (0.78 + 0.22 * sin(t * 1.5 + sd * 9.0)) * 0.48);

  // 5 ringed world: fine gold bands and one long-lived oval.
  vec3 ringC = mix(vec3(0.25, 0.205, 0.105), vec3(0.73, 0.62, 0.36),
                   smoothstep(0.22, 0.78, 0.5 + 0.5 * sin(lat * 12.0 + (f1 - 0.5) * 3.0 + 0.7)));
  ringC = mix(ringC, vec3(0.97, 0.92, 0.74),
              smoothstep(0.58, 0.92, 0.5 + 0.5 * sin(lat * 27.0 - (f1 - 0.5) * 2.2 + 2.3)) * 0.34);
  vec2 ov = vec2(lonX - 0.26, (lat + 0.23) * 2.4);
  ringC = mix(ringC, vec3(0.92, 0.87, 0.70), 0.45 / (1.0 + dot(ov, ov) * 6.0));
  ringC *= 0.82 + 0.36 * f2;

  // 6 moss and sea: branching continents, uplands, rivers, little haze.
  float mossV = f1 * 0.74 + f2 * 0.26;
  float mossLand = smoothstep(0.48, 0.53, mossV);
  float mossHigh = smoothstep(0.58, 0.72, mossV);
  float mossRiver = 1.0 - smoothstep(0.0, 0.055, abs(f1 * 2.0 - 1.0 + (f2 - 0.5) * 0.7));
  vec3 mossC = mix(vec3(0.020, 0.088, 0.078), vec3(0.038, 0.166, 0.147),
                   smoothstep(0.25, 0.70, f2));
  vec3 mossLandC = mix(vec3(0.273, 0.499, 0.250), vec3(0.392, 0.717, 0.358), f2);
  mossC = mix(mossC, mossLandC, mossLand);
  mossC = mix(mossC, vec3(0.80, 0.88, 0.72), mossHigh * mossLand * 0.35);
  mossC = mix(mossC, vec3(0.82, 0.90, 0.75), mossRiver * mossLand * 0.55);
  float mossCloud = smoothstep(0.64, 0.84, fcl);

  // 7 storm world: a planet-wide cyclone with a dark eye.
  vec2 sv = vec2(lonX - 0.20, lat - 0.04);
  float sr = length(sv) + 0.07;
  float sa = atan(sv.y, sv.x);
  float spiral = sin(sa * 2.5 + sr * 4.4 + (f1 - 0.5) * 3.0);
  float stSwirl = smoothstep(0.26, 0.68, 0.5 + 0.36 * spiral + 0.32 * (f1 - 0.5));
  vec3 stormC = mix(vec3(0.075, 0.115, 0.235), vec3(0.46, 0.58, 0.78), stSwirl);
  stormC = mix(stormC, vec3(0.93, 0.97, 1.0),
               smoothstep(0.52, 0.86, 0.5 + 0.5 * sin(sa * 2.0 - sr * 5.2 + 1.3)) * 0.70);
  stormC = mix(stormC, vec3(0.82, 0.86, 0.90), 0.85 / (1.0 + sr * sr * 30.0));
  stormC *= 0.80 + 0.36 * f1;

  // 8 ash and dust: a cratered moon with dark maria and bright rims.
  float ashRim = max(crA.x, crB.x * 0.78);
  float ashBowl = max(crA.y, crB.y * 0.75);
  float ashMaria = smoothstep(0.56, 0.78, f2 * 0.7 + f1 * 0.3);
  vec3 ashC = mix(vec3(0.68, 0.62, 0.56), vec3(0.30, 0.26, 0.25),
                  clamp(ashMaria * 0.78 + (f1 - 0.5) * 0.5, 0.0, 1.0));
  ashC = mix(ashC, vec3(0.16, 0.14, 0.14), ashBowl * 0.82);
  ashC = mix(ashC, vec3(0.96, 0.93, 0.87), ashRim * 0.86);
  ashC *= 0.90 + 0.26 * f1;

  vec3 albedo = k0 * gasC + k1 * oceC + k2 * iceC + k3 * canC + k4 * lavC +
                k5 * ringC + k6 * mossC + k7 * stormC + k8 * ashC;
  region = smoothstep(0.16, 0.52, dot(albedo, vec3(0.30, 0.59, 0.11)));
  float cloudMask = k1 * oceCloud + k6 * mossCloud;
  albedo = mix(albedo, vec3(0.93, 0.97, 1.0), cloudMask * (0.95 * k1 + 0.58 * k6));
  return albedo;
}

void main() {
  vec2 uv = vec2(gl_FragCoord.x / max(1.0, uRes.x),
                 1.0 - gl_FragCoord.y / max(1.0, uRes.y));
  float t = uTick / 60.0;
  float calm = clamp(uCalm, 0.0, 1.0);
  vec2 vc = uv - 0.5;
  float vig = 1.0 - dot(vc, vc) * 0.42;

  if (vSky > 0.5) {
    float aspect = uRes.x / max(1.0, uRes.y);
    vec3 col = skyColor(uv, aspect, t, calm);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    col += uFlashCol * uFlash * (0.08 + 0.16 * exp(-dot(p, p) * 1.2));
    col *= vig;
    col += (hash21(uv * uRes + floor(t * 8.0)) - 0.5) * 0.008 * (1.0 - 0.6 * calm);
    outColor = vec4(col, 1.0);
    return;
  }

  vec2 d = vLocal;
  float dist = length(d);
  float R = vShape.x;
  float id = vShape.y;
  float sd = vShape.z;
  float rawRadius = vShape.w;
  float kind = mod(id, 9.0);
  float size01 = clamp((rawRadius - 16.0) / 14.0, 0.0, 1.0);
  float code = vOwner.x;
  float prevCode = vOwner.y;
  float strength = clamp(vOwner.z, 0.0, 1.0);
  float fall = vOwner.w;
  float oldEnv = vEnv.x;
  float newEnv = vEnv.y;
  float darkBeat = vEnv.z;
  float isLast = vEnv.w;
  float falling = step(0.0001, fall);
  float attackVis = vTint.w;

  float outD = max(0.0, dist - R);
  float kd = max(0.0, 1.0 - outD * vHalo.x);
  float h1 = max(0.0, 1.0 - outD * vHalo.y);
  float h2 = max(0.0, 1.0 - outD * vHalo.z);
  vec3 haloCol = vTint.rgb * (0.30 * h1 * h1 + 0.075 * h2);
  float aa = 1.45 * uCam.z / max(1.0, uRes.x);
  float mask = 1.0 - smoothstep(R - aa, R + aa, dist);

  vec3 body = vec3(0.0);
  if (mask > 0.001) {
    vec2 q = d / R;
    float z = sqrt(max(0.0, 1.0 - dot(q, q)));
    vec3 n = vec3(q, z);
    vec3 L = normalize(vec3(-0.58, -0.64, 0.55));
    vec3 sunTint = vec3(1.0, 0.94, 0.84);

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
    vec2 sph = vec2(atan(s.z, lonX), asin(clamp(lat, -1.0, 1.0))) +
               vec2(sd * 19.3, sd * 7.7);

    float region = 0.5;
    vec3 emissive = vec3(0.0);
    vec3 albedo = planetSurface(id, sd, size01, t, sp, csp, lat, lonX, region, emissive);
    float k3 = step(3.5, kind) - step(4.5, kind);
    float k1 = step(0.5, kind) - step(1.5, kind);
    float k2 = step(1.5, kind) - step(2.5, kind);
    float k7 = step(6.5, kind) - step(7.5, kind);
    float specAmt = 0.26 + 0.54 * k1 + 0.60 * k2 - 0.06 * k3 - 0.16 * k7;

    // A world under attack: dark scorch marks with embers that flare while
    // hostile fleets are at the planet and cool to a dull glow afterwards.
    float damage = 1.0 - strength;
    if (damage > 0.01 && falling < 0.5) {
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
    float lightAmt = 0.045 + 0.955 * daylight;
    float night = 1.0 - smoothstep(-0.02, 0.55, ndl);
    vec3 lit = albedo * (vec3(0.045, 0.062, 0.115) + sunTint * lightAmt * 1.04);
    float tq = (ndl - 0.06) * 6.667;
    float term = 1.0 / (1.0 + tq * tq);
    lit += vec3(0.62, 0.30, 0.14) * term * 0.18;
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(n, H), 0.0), 30.0) * specAmt;
    lit += sunTint * spec * 0.85;
    lit *= mix(1.0, 0.42, darkBeat);
    body = lit + emissive * mix(1.0, 0.42, darkBeat);

    // Thin air at the rim, tinted and dimmed by the active owner.
    vec3 airCol = vAir.rgb;
    float rim = pow(1.0 - z, 2.7);
    float rimLit = smoothstep(-0.22, 0.62, ndl);
    body += airCol * rim * (0.16 + 0.78 * rimLit);
    body += airCol * pow(1.0 - z, 4.5) * 0.14;

    // Captured world: a sharp rim flare, never a white-out.
    if (falling > 0.5) {
      float rimFlash = (1.0 - smoothstep(0.0, 0.09, fall)) * step(0.0001, fall);
      body += vec3(1.0, 0.92, 0.76) * rimFlash * rim * (0.9 * (1.0 - calm));
    }

    // Owner lights on the night side; bigger worlds carry more.
    float cells = mix(4.2, 5.6, size01);
    vec2 lq = sph * (cells * 0.637) + vec2(id * 1.37, id * 0.71);
    vec2 lc = floor(lq);
    vec2 lf = fract(lq) - 0.5;
    float h1c = hash21(lc + vec2(2.3, 7.1));
    float h2c = hash21(lc * 1.31 + vec2(4.1, id));
    vec2 loff = (vec2(h1c, h2c) - 0.5) * 0.62;
    float ldist = length(lf - loff);
    float lcore = 1.0 - smoothstep(0.13, 0.27, ldist);
    float lhalo = 0.75 / (1.0 + ldist * ldist * 16.0);
    float density = mix(0.58, 0.36, size01);
    float regionMask = 0.35 + 0.65 * smoothstep(0.12, 0.42, region);
    float town = step(density, h1c) * regionMask * (lcore + lhalo);
    vec2 fq = sph * (cells * 0.637 * 2.15) + vec2(id * 0.53, id * 1.19);
    vec2 fc = floor(fq);
    vec2 ff = fract(fq) - 0.5;
    float fh = hash21(fc * 1.7 + vec2(2.9, 5.3));
    float fdot = 1.0 - smoothstep(0.07, 0.17,
                   length(ff - (vec2(fh, fract(fh * 7.3)) - 0.5) * 0.6));
    float fine = step(0.50, fh) * regionMask * fdot * size01;
    float lightsOn = 0.05 + 0.95 * night;
    vec3 occ = ownerColor(code);
    vec3 lights = vec3(0.0);
    float ringR = 0.0;
    if (falling > 0.5) {
      float oldOn = 1.0 - smoothstep(0.01, 0.13, fall);
      float ringPhase = clamp((fall - 0.28) / 0.56, 0.0, 1.0);
      ringR = ringPhase * 1.32;
      float townR = length(q) + (h1c - 0.5) * 0.22 + (h2c - 0.5) * 0.10;
      float newOn = smoothstep(townR - 0.05, townR + 0.12, ringR);
      float oldOwn = step(0.5, prevCode);
      float newOwn = step(0.5, code);
      vec3 oldCol = ownerLight(prevCode);
      vec3 newCol = ownerLight(code);
      vec3 prevOcc = ownerColor(prevCode);
      lights = (oldCol * 0.85 + prevOcc * 0.90) * oldOwn * town * oldOn
             + (newCol * 0.85 + occ * 0.90) * newOwn * town * newOn
             + newCol * newOwn * fine * newOn * 0.8;
    } else {
      float own = step(0.5, code);
      lights = (ownerLight(code) * 0.85 + occ * 0.90) * town * own
             + ownerLight(code) * fine * own * 0.8;
    }
    body += lights * lightsOn * (1.55 + 0.65 * size01);

    // A ring of light races across the face as the world changes hands.
    if (falling > 0.5) {
      float ringPhase = clamp((fall - 0.28) / 0.56, 0.0, 1.0);
      if (ringPhase > 0.0) {
        float wob = 0.070 * (fbm(sp * 5.0 + vec2(sd * 3.0, 1.7)) - 0.5);
        float rd = abs(length(q) - ringR + wob);
        float band = 1.0 - smoothstep(0.0, 0.045 + 0.014 * ringPhase, rd);
        float glow = 0.50 / (1.0 + rd * rd * 220.0);
        float env = smoothstep(0.0, 0.10, ringPhase) *
                    (1.0 - smoothstep(0.86, 1.0, ringPhase));
        vec3 ringGlowC = mix(vec3(1.0, 0.95, 0.82), occ, 0.55);
        float motion = 1.0 - calm;
        body += ringGlowC * (band * 1.38 + glow) * env * motion *
                (isLast > 0.5 ? 1.18 : 1.0);
        float ignition = (1.0 - smoothstep(0.0, 0.22, ringPhase)) *
                         (1.1 / (1.0 + dot(q, q) * 18.0));
        body += ringGlowC * ignition * motion;
      }
    }
  }

  vec3 premul = haloCol * (1.0 - mask) + body * mask;
  float alphaOut = 1.0 - (1.0 - mask) * (1.0 - 0.46 * kd * kd);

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
      vec3 ringTone = mix(vec3(0.70, 0.62, 0.38),
                          vec3(0.97, 0.92, 0.76),
                          0.5 + 0.35 * sin(t01 * 19.0 + sd * 9.0));
      ringTone *= mix(1.0, 0.30, darkBeat);
      premul += ringTone * alpha * lit * 0.62 * vis;
    }
  }

  // Air flares where an attacked world is hit, from the real state.
  if (dist < R * 1.45 + 2.0 * aa && attackVis > 0.001) {
    float ang = atan(d.y, d.x);
    float phase = mix(floor(uTick / 13.0 + sd * 11.0), 1.0, calm);
    float ang1 = hash21(vec2(id * 3.7, phase)) * 6.283185;
    float ang2 = hash21(vec2(id * 5.1, phase + 3.0)) * 6.283185;
    float pulse = mix(0.62 + 0.38 * sin(uTick * 0.9 + sd * 40.0), 1.0, calm);
    float dA = atan(sin(ang - ang1), cos(ang - ang1));
    float dB = atan(sin(ang - ang2), cos(ang - ang2));
    float fA = exp(-dA * dA * 26.0);
    float fB = exp(-dB * dB * 46.0);
    float rimBand = exp(-pow((dist - R * 1.02) / (R * 0.11), 2.0));
    float lick = exp(-pow((dist - R * 1.13) / (R * 0.22), 2.0));
    vec3 hitCol = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.48, 0.18), 0.45);
    premul += hitCol * (fA + 0.62 * fB) * rimBand * attackVis * pulse * 1.25;
    premul += mix(hitCol, vAir.rgb, 0.35) * (fA + 0.40 * fB) * lick * attackVis * pulse * 0.50;
  }

  premul *= vig;
  outColor = vec4(premul, alphaOut);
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

function scaleRgb(c, k) {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function addRgb(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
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

      if (!this.endCancelled && !still && state && winner(state)) {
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
            rect.x = clamp(rect.x, 0, VIEW_WIDTH - rect.width);
            rect.y = clamp(rect.y, 0, VIEW_HEIGHT - rect.height);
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
    planets: gl.getUniformLocation(bg, 'uPlanets[0]'),
    meta: gl.getUniformLocation(bg, 'uMeta[0]'),
    fall: gl.getUniformLocation(bg, 'uFall[0]'),
    env: gl.getUniformLocation(bg, 'uEnv[0]'),
    tint: gl.getUniformLocation(bg, 'uTint[0]'),
    halo: gl.getUniformLocation(bg, 'uHalo[0]'),
    air: gl.getUniformLocation(bg, 'uAir[0]'),
    skyPass: gl.getUniformLocation(bg, 'uSkyPass'),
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
    const edata = new Float32Array(MAX_PLANETS * 4);
    const tdata = new Float32Array(MAX_PLANETS * 4);
    const hdata = new Float32Array(MAX_PLANETS * 4);
    const adata = new Float32Array(MAX_PLANETS * 4);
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
      const code = ownerCode(planet.owner);

      const latest = latestCapture(state, flight, tick, planet.id);
      const fall = latest ? clamp(latest.age / latest.duration, 0, 1) : 0;
      const prevCode = latest ? ownerCode(latest.event.previousOwner) : code;
      const falling = fall > 0.0001;
      const oldEnv = falling ? 1 - smoothstep(0.04, 0.26, fall) : 1;
      const newEnv = falling ? smoothstep(0.56, 0.96, fall) : 0;
      const glowVis = falling ? oldEnv + newEnv : 1;
      const darkBeat = falling
        ? smoothstep(0.03, 0.16, fall) * (1 - smoothstep(0.40, 0.58, fall))
        : 0;
      const occ = colorForOwner(planet.owner);
      const prevOwner = latest ? latest.event.previousOwner : planet.owner;
      const prevOcc = colorForOwner(prevOwner);
      const owned = planet.owner === 0 || planet.owner === 1;
      const prevOwnFlag = prevCode === 1 || prevCode === 2;
      const occStrength = owned ? 1 : 0.42;
      const prevStrength = prevOwnFlag ? 1 : 0.42;
      const glowCol = falling
        ? addRgb(scaleRgb(prevOcc, prevStrength * oldEnv), scaleRgb(occ, occStrength * newEnv))
        : scaleRgb(occ, occStrength);
      const haloScale = glowVis * (0.72 + 0.28 * strength);
      const curLight = lightForOwner(planet.owner);
      const prevLight = lightForOwner(prevOwner);
      const ownerAirCol = falling
        ? addRgb(scaleRgb(prevLight, (prevOwnFlag ? 1 : 0) * oldEnv),
                 scaleRgb(curLight, (owned ? 1 : 0) * newEnv))
        : scaleRgb(curLight, owned ? 1 : 0);
      const ownerAir = clamp(ownerAirCol[0] + ownerAirCol[1] + ownerAirCol[2], 0, 1);
      const airCol = scaleRgb(mixRgb(NEUTRAL_AIR, ownerAirCol, 0.55 * ownerAir),
                              1 - 0.70 * darkBeat);

      const size01 = clamp((planet.radius - 16) / 14, 0, 1);
      const reach = 0.92 + 0.36 * size01;

      pdata[i * 4] = center.x;
      pdata[i * 4 + 1] = center.y;
      pdata[i * 4 + 2] = radius;
      pdata[i * 4 + 3] = code;
      mdata[i * 4] = planet.id;
      mdata[i * 4 + 1] = planet.radius;
      mdata[i * 4 + 2] = strength;
      mdata[i * 4 + 3] = hash(seedBase, planet.id * 31 + 5);
      fdata[i * 4] = fall;
      fdata[i * 4 + 1] = prevCode;
      fdata[i * 4 + 2] = latest && latest.last ? 1 : 0;
      fdata[i * 4 + 3] = attack;
      edata[i * 4] = oldEnv;
      edata[i * 4 + 1] = newEnv;
      edata[i * 4 + 2] = darkBeat;
      edata[i * 4 + 3] = falling ? 1 : 0;
      tdata[i * 4] = glowCol[0] * haloScale;
      tdata[i * 4 + 1] = glowCol[1] * haloScale;
      tdata[i * 4 + 2] = glowCol[2] * haloScale;
      tdata[i * 4 + 3] = falling ? 0 : attack;
      hdata[i * 4] = 1 / (radius * 0.95);
      hdata[i * 4 + 1] = 1 / (radius * 1.15 * reach);
      hdata[i * 4 + 2] = 1 / (radius * 1.95 * reach);
      hdata[i * 4 + 3] = 0;
      adata[i * 4] = airCol[0];
      adata[i * 4 + 1] = airCol[1];
      adata[i * 4 + 2] = airCol[2];
      adata[i * 4 + 3] = falling ? 0 : attack;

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
    return { planets, pdata, mdata, fdata, edata, tdata, hdata, adata, flash, flashCol };
  }

  function draw(frame) {
    if (!frame || !frame.state || !frame.width || !frame.height) return;
    const { camera, tick } = frame;
    const u = planetUniforms(frame);
    gl.viewport(0, 0, frame.width, frame.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(bg);
    gl.uniform2f(bgU.res, frame.width, frame.height);
    gl.uniform4f(bgU.cam, camera.x, camera.y, camera.width, camera.height);
    gl.uniform1f(bgU.tick, tick);
    gl.uniform1f(bgU.flash, u.flash);
    gl.uniform3f(bgU.flashCol, u.flashCol[0], u.flashCol[1], u.flashCol[2]);
    gl.uniform1f(bgU.calm, frame.reducedMotion ? 1 : 0);
    gl.uniform4fv(bgU.planets, u.pdata);
    gl.uniform4fv(bgU.meta, u.mdata);
    gl.uniform4fv(bgU.fall, u.fdata);
    gl.uniform4fv(bgU.env, u.edata);
    gl.uniform4fv(bgU.tint, u.tdata);
    gl.uniform4fv(bgU.halo, u.hdata);
    gl.uniform4fv(bgU.air, u.adata);
    gl.bindVertexArray(bgVao);
    gl.disable(gl.BLEND);
    gl.uniform1f(bgU.skyPass, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (u.planets > 0) {
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(bgU.skyPass, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, u.planets);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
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
        const rr = R * (0.60 + 0.78 * snap) * big;
        writeFx(
          x, y, rr / 0.78, rr / 0.78, 0, 2, white,
          0.46 * (1 - k) * (1 - k) * calmFlash,
          0.050, f * 9.0,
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
    if (frame.warm) {
      for (let kind = 0; kind < 4; kind += 1) {
        writeFx(-10000, -10000, 1, 1, 0, kind, [0, 0, 0], 0.0001, 0.05, 0.1);
      }
    }
  }

  function drawEffects(frame) {
    if (!frame || !frame.state || !frame.width || !frame.height) return;
    if (frame.reducedMotion && !frame.warm) return;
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
