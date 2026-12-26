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
const MAX_FX = 900;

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

float falloff(float d, float r) {
  return 1.0 - smoothstep(0.0, r, d);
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
    // Banded gas: violet and indigo.
    a = mix(vec3(0.16, 0.12, 0.34), vec3(0.26, 0.17, 0.44), k);
    b = mix(vec3(0.52, 0.42, 0.74), vec3(0.62, 0.50, 0.78), k);
    c = vec3(0.94, 0.84, 0.92);
  } else if (kind < 1.5) {
    // Ocean and cloud.
    a = mix(vec3(0.02, 0.16, 0.36), vec3(0.03, 0.24, 0.42), k);
    b = mix(vec3(0.08, 0.48, 0.58), vec3(0.14, 0.60, 0.56), k);
    c = vec3(0.90, 0.96, 1.0);
  } else if (kind < 2.5) {
    // Cracked ice.
    a = mix(vec3(0.22, 0.38, 0.52), vec3(0.30, 0.48, 0.60), k);
    b = mix(vec3(0.72, 0.88, 0.95), vec3(0.84, 0.94, 0.99), k);
    c = vec3(0.96, 0.99, 1.0);
  } else if (kind < 3.5) {
    // Dry canyon.
    a = mix(vec3(0.36, 0.15, 0.09), vec3(0.46, 0.20, 0.11), k);
    b = mix(vec3(0.76, 0.49, 0.26), vec3(0.86, 0.60, 0.34), k);
    c = vec3(0.96, 0.82, 0.60);
  } else if (kind < 4.5) {
    // Lava crust.
    a = mix(vec3(0.13, 0.08, 0.09), vec3(0.20, 0.10, 0.09), k);
    b = mix(vec3(0.86, 0.30, 0.08), vec3(0.98, 0.52, 0.12), k);
    c = vec3(1.0, 0.86, 0.50);
  } else if (kind < 5.5) {
    // Ringed one: old gold and olive.
    a = mix(vec3(0.24, 0.22, 0.12), vec3(0.32, 0.28, 0.15), k);
    b = mix(vec3(0.68, 0.61, 0.38), vec3(0.80, 0.72, 0.48), k);
    c = vec3(0.96, 0.92, 0.76);
  } else if (kind < 6.5) {
    // Moss and sea.
    a = mix(vec3(0.05, 0.22, 0.16), vec3(0.06, 0.30, 0.22), k);
    b = mix(vec3(0.28, 0.62, 0.42), vec3(0.42, 0.72, 0.48), k);
    c = vec3(0.84, 0.95, 0.84);
  } else if (kind < 7.5) {
    // Storm world: slate navy.
    a = mix(vec3(0.06, 0.11, 0.23), vec3(0.10, 0.16, 0.30), k);
    b = mix(vec3(0.30, 0.44, 0.66), vec3(0.40, 0.54, 0.74), k);
    c = vec3(0.88, 0.93, 1.0);
  } else {
    // Ash and dust.
    a = mix(vec3(0.18, 0.16, 0.17), vec3(0.25, 0.22, 0.22), k);
    b = mix(vec3(0.54, 0.48, 0.45), vec3(0.66, 0.58, 0.53), k);
    c = vec3(0.90, 0.86, 0.82);
  }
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
  float core = 1.0 - smoothstep(0.0, r, d);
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

  // A dusty seam and one vast dim world far off, behind the map.
  float lane = exp(-pow((p.y * 1.25 - p.x * 0.36 + 0.08) * 3.5, 2.0));
  float dust = smoothstep(0.38, 0.78,
                          0.56 * vnoise(p * 6.2 + vec2(2.4, 8.1)) +
                          0.44 * vnoise(p * 13.0 + vec2(8.1, 1.7)));
  col += vec3(0.075, 0.115, 0.290) * lane * dust * 0.34;
  col += vec3(0.190, 0.060, 0.255) * lane * smoothstep(0.52, 0.83, n2) * 0.22;

  vec3 L = normalize(vec3(-0.58, -0.64, 0.55));
  vec2 huge = p - vec2(0.66, 0.36);
  float hugeD = length(huge);
  vec3 hugeBody = mix(vec3(0.012, 0.018, 0.038), vec3(0.055, 0.082, 0.150),
                      smoothstep(0.0, 0.34, dot(normalize(vec3(huge, 0.0) + vec3(0.0, 0.0, 1.0)), L)));
  hugeBody += vec3(0.11, 0.17, 0.30) * exp(-abs(hugeD - 0.34) * 34.0) * 0.6;
  col = mix(col, hugeBody, 1.0 - smoothstep(0.334, 0.34, hugeD));

  // A warm distant star just off the upper-left edge: the one sun.
  vec2 sun = p - vec2(-0.80, -0.34);
  float sunD = length(sun * vec2(0.86, 1.0));
  col += vec3(1.00, 0.72, 0.42) * (exp(-sunD * 7.5) * 0.14 +
                                   exp(-sunD * 23.0) * 0.24 +
                                   exp(-sunD * 88.0) * 0.86);
  col += vec3(1.0, 0.93, 0.78) * (1.0 - smoothstep(0.0, 0.014, sunD)) * 0.85;
  col += vec3(0.82, 0.60, 0.36) * exp(-abs(sun.y) * 72.0) *
         exp(-abs(sun.x) * 5.0) * 0.16;

  // A warm ember cloud balances the cool sky; a dark hollow centres the map.
  float ember = pow(max(0.0, 1.0 - length(p - vec2(0.48, 0.17)) * 1.12), 3.0);
  col += vec3(0.20, 0.035, 0.014) * ember * 0.38;
  col += vec3(0.010, 0.022, 0.062) * exp(-dot(p, p) * 2.2);

  // A single vast, faint astrolabe arc gives the sky a drafted feel.
  float orbit = abs(length((p - vec2(0.0, 0.43)) * vec2(1.0, 1.52)) - 1.18);
  float arcFade = smoothstep(0.72, 0.98, uv.x) * (1.0 - smoothstep(0.32, 0.72, uv.y));
  col += vec3(0.07, 0.13, 0.27) * falloff(orbit, 0.0035) * arcFade * 0.36;

  // Three depths of stars, drifting very slowly.
  vec2 starP = p + vec2(t * 0.0009, t * 0.0004);
  col += stars(starP, 66.0, 0.47, 0.027, t, vec2(2.0, 5.0)) * 0.86;
  col += stars(starP, 31.0, 0.63, 0.032, t, vec2(13.0, 1.0)) * 0.98;
  col += stars(starP, 13.0, 0.83, 0.034, t, vec2(1.0, 17.0)) * 1.34;

  float aa = 1.45 * uCam.z / max(1.0, uRes.x);
  vec2 world = uCam.xy + uv * uCam.zw;

  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    vec4 pl = uPlanets[i];
    vec4 me = uMeta[i];
    vec4 fl = uFall[i];
    vec2 d = world - pl.xy;
    float dist = length(d);
    float R = pl.z;
    float code = pl.w;
    float fall = fl.x;
    float prevCode = fl.y;
    float isLast = fl.z;
    float oldCode = fall > 0.0 && fall < 0.5 ? prevCode : code;
    vec3 occ = ownerColor(oldCode);
    vec3 occLight = ownerLight(oldCode);
    vec3 newOcc = ownerColor(code);
    vec3 prevOcc = ownerColor(prevCode);
    float strength = clamp(me.z, 0.0, 1.0);
    float ownerFrac = step(0.5, code);

    // Calmer sky behind the world; then a quiet halo and owner haze.
    float outD = max(0.0, dist - R);
    col *= 1.0 - 0.46 * exp(-outD / (R * 0.80)) * smoothstep(-R, 0.0, -outD);
    float halo = exp(-outD / (R * 0.40)) * 0.30 + exp(-outD / (R * 1.30)) * 0.09;
    halo *= mix(0.42, 1.0, ownerFrac) * (0.72 + 0.28 * strength);
    col += occ * halo;

    // Owner ring just outside the world: circle (side 0), hex nodes (side 1),
    // dashed grey when neutral.
    if (outD > 0.0) {
      float ringBand = exp(-pow((outD - 3.6) / 1.55, 2.0));
      float ang = atan(d.y, d.x);
      float pattern = 1.0;
      if (code < 0.5) {
        pattern = step(0.42, fract(ang * 3.0));
      } else if (code > 1.5) {
        pattern = 0.50 + 0.50 * pow(max(cos(ang * 6.0), 0.0), 5.0);
      }
      vec3 ringCol = fall > 0.0 ? mix(prevOcc, newOcc, smoothstep(0.3, 0.7, fall)) : occ;
      col += ringCol * ringBand * pattern * (0.38 + 0.30 * strength);
    }

    if (dist < R + 1.5 * aa) {
      float mask = 1.0 - smoothstep(R - aa, R + aa, dist);
      if (mask > 0.001) {
        vec2 q = d / R;
        float z = sqrt(max(0.0, 1.0 - dot(q, q)));
        vec3 n = vec3(q, z);
        float ndl = max(dot(n, L), 0.0);
        float light = 0.045 + 0.955 * pow(smoothstep(-0.12, 0.92, ndl), 0.95);
        float night = 1.0 - smoothstep(-0.02, 0.55, ndl);

        float id = me.x;
        float rawSize = me.y;
        float size01 = clamp((rawSize - 16.0) / 14.0, 0.0, 1.0);
        float kind = mod(id, 9.0);
        float ang = id * 1.83 + 0.6 + t * 0.045;
        mat2 rot = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
        vec2 sq = rot * q;
        vec2 cq = mat2(cos(ang + t * 0.03), sin(ang + t * 0.03),
                       -sin(ang + t * 0.03), cos(ang + t * 0.03)) * q;

        float f = fbm(sq * (3.0 + 0.9 * size01) + vec2(id * 3.7, id * 1.3));
        float g = fbm(sq * 5.3 - vec2(f * 1.1, -f * 0.9) + vec2(id, id * 0.41));
        float gc = fbm(cq * 4.8 + vec2(id * 1.7, f * 1.2));
        vec3 palA;
        vec3 palB;
        vec3 palC;
        palette(kind, fract(id * 0.371 + 0.13), palA, palB, palC);

        float land = smoothstep(0.34, 0.62, f * 0.62 + g * 0.30);
        if (kind > 3.5 && kind < 4.5) {
          land = smoothstep(0.42, 0.58, g);
        } else if (kind > 1.5 && kind < 2.5) {
          land = smoothstep(0.28, 0.52, f);
        } else if (kind > 0.5 && kind < 1.5) {
          land = smoothstep(0.46, 0.60, f * 0.70 + g * 0.34);
        } else if (kind > 6.5 && kind < 7.5) {
          land = smoothstep(0.36, 0.60, gc * 0.8 + f * 0.2);
        }
        vec3 surf = mix(palA, palB, land);
        surf *= 0.62 + 0.72 * g;

        // Bands for gas giants and canyon strata.
        if (kind < 0.5 || (kind > 2.5 && kind < 3.5)) {
          float bands = 0.5 + 0.5 * sin((sq.y * 0.95 + sq.x * 0.22 + f * 0.72) * 8.5 + id * 2.1);
          surf = mix(surf, palC, bands * (kind < 0.5 ? 0.30 : 0.16));
        }
        // Cracks on ice and glowing veins on lava.
        float vein = pow(1.0 - abs(g * 2.0 - 1.0), 14.0);
        if (kind > 1.5 && kind < 2.5) {
          surf = mix(surf, vec3(0.16, 0.30, 0.44), vein * 0.58);
        } else if (kind > 3.5 && kind < 4.5) {
          surf += palB * vein * 1.25 + palC * pow(vein, 3.0) * 0.9;
        } else {
          surf += mix(occ, vec3(1.0, 0.86, 0.62), 0.42) * vein * (0.16 + (1.0 - strength) * 0.26);
        }
        // Clouds turn a little faster than the surface.
        float cloud = smoothstep(0.55, 0.78, gc) * smoothstep(0.16, 0.62, f);
        float cloudAmt = kind > 0.5 && kind < 1.5 ? 0.56 : (kind > 2.5 && kind < 3.5 ? 0.24 : 0.20);
        surf = mix(surf, palC, cloud * cloudAmt);

        vec3 body = surf * light;
        float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 38.0) * 0.62;
        body += vec3(0.90, 0.96, 1.0) * spec;
        vec3 air = mix(vec3(0.36, 0.58, 0.84), occLight, 0.55 * ownerFrac);
        float rim = pow(1.0 - z, 2.7);
        body += air * rim * (0.20 + 0.62 * ndl);
        body += mix(vec3(0.02, 0.04, 0.09), occ, 0.45) * night * 0.12;

        // Night-side lights in the owner's colour. Bigger worlds carry more.
        float cells = 5.2 + 3.2 * size01;
        vec2 lq = sq * cells;
        vec2 lc = floor(lq * 2.1);
        vec2 lf = fract(lq * 2.1) - 0.5;
        float h1 = hash21(lc + id * 13.7);
        float h2 = hash21(lc * 1.31 + vec2(4.1, id));
        vec2 loff = (vec2(h1, h2) - 0.5) * 0.52;
        float ldot = smoothstep(0.30, 0.05, length(lf - loff));
        float cluster = smoothstep(0.42, 0.70, fbm(q * 2.7 + vec2(id * 1.7, 3.1)));
        float density = mix(0.58, 0.34, size01);
        float towns = step(density, h1) * ldot * cluster;
        float lightsOn = 0.08 + 0.92 * night;
        vec3 lights = vec3(0.0);
        if (fall > 0.0) {
          float oldOn = 1.0 - smoothstep(0.02, 0.30, fall);
          float thr = 0.50 + 0.34 * hash21(lc + 9.1) + 0.12 * length(q);
          float newOn = smoothstep(thr, thr + 0.14, fall);
          lights = prevOcc * towns * oldOn * step(0.5, prevCode) +
                   newOcc * towns * newOn * step(0.5, code);
        } else {
          lights = ownerColor(code) * towns * step(0.5, code);
        }
        body += lights * lightsOn * (1.85 + 0.65 * size01);

        // A captured world: eclipse flash, dark breath, then a ring of light
        // racing across the face as the new towns light up.
        if (fall > 0.0) {
          float calm = 1.0 - uCalm;
          float blink = (1.0 - smoothstep(0.0, 0.16, fall)) * step(0.0001, fall) * calm;
          body += vec3(1.0, 0.90, 0.72) * blink * 0.58;
          float ringPhase = clamp((fall - 0.10) / 0.72, 0.0, 1.0);
          if (ringPhase > 0.0) {
            float ringR = ringPhase * 1.28;
            float ring = 1.0 - smoothstep(0.0, 0.095, abs(length(q) - ringR));
            ring *= smoothstep(0.0, 0.16, ringPhase) * (1.0 - smoothstep(0.84, 1.0, ringPhase));
            vec3 ringCol = mix(vec3(1.0, 0.94, 0.78), newOcc, 0.35);
            body += ringCol * ring * (isLast > 0.5 ? 1.55 : 1.15) * calm;
          }
        }

        col = mix(col, body, mask);
      }
    }

    // The ringed world's quiet tilted band.
    if (mod(me.x, 9.0) > 4.5 && mod(me.x, 9.0) < 5.5) {
      vec2 rq = vec2(d.x * 0.88 - d.y * 0.45, d.x * 0.45 + d.y * 0.88);
      float rd = length(vec2(rq.x / (R * 1.85), rq.y / (R * 0.46)));
      float ringBand = 1.0 - smoothstep(0.0, 0.12, abs(rd - 1.0));
      float ringGap = 0.55 + 0.45 * sin(rd * 24.0 + me.x);
      vec3 ringCol = mix(vec3(0.68, 0.61, 0.38), vec3(0.96, 0.92, 0.76), 0.5);
      col += ringCol * ringBand * ringGap * 0.52 * (1.0 - smoothstep(R * 1.25, R * 2.25, dist));
    }
  }

  // A captured world washes the sky with a brief warm pulse.
  col += uFlashCol * uFlash * (0.08 + 0.16 * exp(-dot(p, p) * 1.2));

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
    float edge = 1.0 - smoothstep(0.84, 1.0, abs(vP.x));
    amount = (body + core) * head * edge;
  } else if (kind < 2.5) {
    // Shock ring; p1 is its normalized thickness.
    float r = length(vP);
    float w = max(0.02, p1);
    float shell = smoothstep(w, 0.0, abs(r - 0.79));
    shell += exp(-abs(r - 0.79) * 13.0 / max(w, 0.08)) * 0.26;
    amount = shell * (1.0 - smoothstep(0.91, 1.0, r));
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
      const explicit = sanitizeLook(view && view.look);
      if (explicit) {
        this.rect = {
          x: explicit.x,
          y: explicit.y,
          width: explicit.width,
          height: (explicit.width * VIEW_HEIGHT) / VIEW_WIDTH,
          zoomed: true,
          look: true,
        };
        return this.rect;
      }
      const touching = Boolean(view && (view.touch || view.dragging));
      if (touching) {
        this.introCancelled = true;
        this.endCancelled = true;
      }
      const still = Boolean(reducedMotion);

      if (!this.endCancelled && !still && state && winner(state)) {
        if (!this.end) {
          const captures = captureEvents(state, flight);
          let latest = null;
          for (const event of captures) {
            if (!latest || event.tick >= latest.tick) latest = event;
          }
          if (latest) {
            const planet = (state.planets || []).find((p) => p.id === latest.planet);
            if (planet) {
              this.end = {
                tick: latest.tick,
                planet,
                isLast: isLastPlanetCapture(state, latest),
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
            this.rect = {
              x: targetX * eased,
              y: targetY * eased,
              width: VIEW_WIDTH + (width - VIEW_WIDTH) * eased,
              height: VIEW_HEIGHT + (height - VIEW_HEIGHT) * eased,
              zoomed: eased > 0.02,
              look: false,
            };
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

      this.rect = full();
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
      pdata[i * 4] = center.x;
      pdata[i * 4 + 1] = center.y;
      pdata[i * 4 + 2] = radius;
      pdata[i * 4 + 3] = ownerCode(planet.owner);
      mdata[i * 4] = planet.id;
      mdata[i * 4 + 1] = planet.radius;
      mdata[i * 4 + 2] = strength;
      mdata[i * 4 + 3] = 0;

      let latest = null;
      for (const event of captures) {
        if (!event || event.planet !== planet.id) continue;
        const age = tick - event.tick;
        if (age < 0) continue;
        const last = isLastPlanetCapture(state, event);
        const duration = fallDurationTicks(last);
        if (age > duration) continue;
        if (!latest || event.tick >= latest.event.tick) {
          latest = { event, age, duration, last };
        }
      }
      if (latest) {
        fdata[i * 4] = clamp(latest.age / latest.duration, 0, 1);
        fdata[i * 4 + 1] = ownerCode(latest.event.previousOwner);
        fdata[i * 4 + 2] = latest.last ? 1 : 0;
        fdata[i * 4 + 3] = 0;
      }

      if (!frame.reducedMotion) {
        for (const event of captures) {
          if (!event) continue;
          const age = tick - event.tick;
          if (age < 0 || age >= 44) continue;
          const a = 0.32 * Math.pow(1 - age / 44, 2);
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
    const { state, flight, camera, tick } = frame;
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
    const { state, flight, tick, camera } = frame;
    const scale = boardScale(state);
    const captures = captureEvents(state, flight);
    const screenScale = VIEW_WIDTH / camera.width;
    for (const event of captures) {
      const planet = (state.planets || []).find((p) => p.id === event.planet);
      if (!planet) continue;
      const last = isLastPlanetCapture(state, event);
      const duration = fallDurationTicks(last);
      const age = tick - event.tick;
      if (age < 0 || age > duration) continue;
      const a = age * (190 / duration);
      const big = (last ? 1.34 : 1) * screenScale;
      const R = planet.radius * scale * PLANET_DRAW_SCALE * screenScale;
      const c = worldToCanvas(state, planet.x, planet.y);
      const x = (c.x - camera.x) * screenScale;
      const y = (c.y - camera.y) * screenScale;
      const owner = colorForOwner(event.newOwner);
      const white = [1.0, 0.93, 0.76];
      const f = Math.min(1, a / 100);
      const fade = Math.max(0, 1 - a / 190);

      if (a < 30) {
        const ff = a / 30;
        writeFx(x, y, R * (0.9 + 2.2 * ff) * big, R * (0.9 + 2.2 * ff) * big, 0, 0,
          white, 0.68 * (1 - ff) * (1 - ff), 0.22, 0);
      }
      writeFx(x, y, R * (1.15 + 0.85 * fade) * big, R * (1.15 + 0.85 * fade) * big, 0, 0,
        owner, 0.22 * fade, 0.62, 0);
      for (let ring = 0; ring < 3; ring += 1) {
        const delay = ring * 10;
        if (a < delay) continue;
        const rr = (R + 8 + (78 + ring * 40) * Math.pow(Math.min(1, (a - delay) / 115), 0.60)) * big;
        const ra = Math.max(0, 1 - (a - delay) / (150 + ring * 18));
        writeFx(x, y, rr / 0.79, rr / 0.79, 0, 2,
          ring === 0 ? white : owner, ra * (0.58 - ring * 0.12), 0.032 + ring * 0.011, 0);
      }
      const seed = Math.floor(hash(planet.id + 1, 7) * 1e6) + planet.id * 97;
      for (let k = 0; k < 22; k += 1) {
        const angle = (k / 22) * TAU + (hash(seed, k) - 0.5) * 0.24;
        const sp = (85 + hash(seed, k + 5) * 115) * big;
        const travel =
          (R + 9) * 0.72 + sp * Math.min(0.98, a / 60) * (1 - 0.28 * f);
        const cx = x + Math.cos(angle) * travel;
        const cy = y + Math.sin(angle) * travel;
        const len = (22 + hash(seed, k + 30) * 32) * big * Math.max(0.12, 1 - a / 170);
        const col3 = k % 4 === 0 ? white : k % 3 === 0 ? owner : [1.0, 0.56, 0.24];
        writeFx(cx - Math.cos(angle) * len, cy - Math.sin(angle) * len, len, 4.0 * big, angle, 3,
          col3, 0.74 * fade, 0.72, 0.6);
      }
      for (let k = 0; k < 26; k += 1) {
        const angle = hash(seed + 53, k * 3) * TAU;
        const rr0 = R * (0.9 + hash(seed + 53, k * 3 + 1) * 3.0);
        const rr = rr0 * (1 - 0.18 * f) + Math.sin(a / 50 + k) * 4.0 * big;
        const cx = x + Math.cos(angle + a * 0.0008) * rr;
        const cy = y + Math.sin(angle + a * 0.0008) * rr * 0.82;
        const sz = (2.0 + hash(seed + 53, k * 3 + 2) * 3.0) * big;
        writeFx(cx, cy, sz, sz, 0, 0, k % 3 === 0 ? white : [1.0, 0.48, 0.18],
          0.62 * fade, 0.4, 0);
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
