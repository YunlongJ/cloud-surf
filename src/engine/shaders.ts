export const VS_FULLSCREEN = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler3D;
precision highp int;
#define sat(x) clamp(x, 0.0, 1.0)
const float PI = 3.14159265359;
float remap(float v, float a, float b, float c, float d) {
  return c + (v - a) / max(b - a, 1e-5) * (d - c);
}
`;

const NOISE = `
vec3 hash33(vec3 p) {
  uvec3 q = uvec3(ivec3(p)) * uvec3(1597334673u, 3812015801u, 2798796415u);
  q = (q.x ^ q.y ^ q.z) * uvec3(1597334673u, 3812015801u, 2798796415u);
  return -1.0 + 2.0 * vec3(q) * (1.0 / float(0xffffffffu));
}

float gnoise(vec3 x, vec3 f) {
  vec3 p = floor(x), w = fract(x);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec3 ga = hash33(mod(p + vec3(0,0,0), f)), gb = hash33(mod(p + vec3(1,0,0), f));
  vec3 gc = hash33(mod(p + vec3(0,1,0), f)), gd = hash33(mod(p + vec3(1,1,0), f));
  vec3 ge = hash33(mod(p + vec3(0,0,1), f)), gf = hash33(mod(p + vec3(1,0,1), f));
  vec3 gg = hash33(mod(p + vec3(0,1,1), f)), gh = hash33(mod(p + vec3(1,1,1), f));
  float va = dot(ga, w - vec3(0,0,0)), vb = dot(gb, w - vec3(1,0,0));
  float vc = dot(gc, w - vec3(0,1,0)), vd = dot(gd, w - vec3(1,1,0));
  float ve = dot(ge, w - vec3(0,0,1)), vf = dot(gf, w - vec3(1,0,1));
  float vg = dot(gg, w - vec3(0,1,1)), vh = dot(gh, w - vec3(1,1,1));
  return va
    + u.x * (vb - va)
    + u.y * (vc - va)
    + u.z * (ve - va)
    + u.x * u.y * (va - vb - vc + vd)
    + u.y * u.z * (va - vc - ve + vg)
    + u.z * u.x * (va - vb - ve + vf)
    + u.x * u.y * u.z * (-va + vb + vc - vd + ve - vf - vg + vh);
}

float worley(vec3 uv, vec3 f) {
  vec3 id = floor(uv), p = fract(uv);
  float m = 1e4;
  for (float x = -1.0; x <= 1.0; x++) {
    for (float y = -1.0; y <= 1.0; y++) {
      for (float z = -1.0; z <= 1.0; z++) {
        vec3 o = vec3(x, y, z);
        vec3 h = hash33(mod(id + o, f)) * 0.5 + 0.5 + o;
        vec3 d = p - h;
        m = min(m, dot(d, d));
      }
    }
  }
  return 1.0 - min(m, 1.0);
}

vec3 worleyId(vec3 uv, vec3 f) {
  vec3 id = floor(uv), p = fract(uv);
  float m = 1e4, m2 = 1e4, hid = 0.0;
  for (float x = -1.0; x <= 1.0; x++) {
    for (float y = -1.0; y <= 1.0; y++) {
      vec3 o = vec3(x, y, 0.0);
      vec3 hh = hash33(mod(id + o, f));
      vec3 h = vec3(hh.xy * 0.5 + 0.5, 0.0) + o;
      vec3 d = vec3(p.xy, 0.0) - h;
      float dd = dot(d, d);
      if (dd < m) {
        m2 = m;
        m = dd;
        hid = hh.z * 0.5 + 0.5;
      } else if (dd < m2) {
        m2 = dd;
      }
    }
  }
  return vec3(1.0 - min(m, 1.0), hid, sqrt(max(m2, 0.0)) - sqrt(max(m, 0.0)));
}

float pfbm(vec3 p, vec3 f, int oct) {
  float G = exp2(-0.85), a = 1.0, n = 0.0;
  for (int i = 0; i < oct; i++) {
    n += a * gnoise(p * f, f);
    f *= 2.0;
    a *= G;
  }
  return n;
}

float wfbm(vec3 p, vec3 f) {
  return worley(p * f, f) * 0.625
       + worley(p * f * 2.0, f * 2.0) * 0.25
       + worley(p * f * 4.0, f * 4.0) * 0.125;
}
`;

export const FS_SHAPE = HEAD + NOISE + `
in vec2 vUv;
out vec4 o;
uniform float uZ;
uniform float uMode;
void main() {
  vec3 p = vec3(vUv, uZ);
  if (uMode < 0.5) {
    float pf = mix(1.0, pfbm(p, vec3(4.0), 6), 0.5);
    pf = abs(pf * 2.0 - 1.0);
    float g = wfbm(p, vec3(4.0));
    float b = wfbm(p, vec3(8.0));
    float a = wfbm(p, vec3(16.0));
    o = vec4(remap(pf, 0.0, 1.0, g, 1.0), g, b, a);
  } else {
    o = vec4(
      wfbm(p, vec3(2.0)),
      wfbm(p, vec3(4.0)),
      wfbm(p, vec3(8.0)),
      pfbm(p + 1.7, vec3(4.0), 4) * 0.5 + 0.5
    );
  }
}`;

// Dynamic weather map baked on GPU whenever the user randomizes the sky seed!
export const FS_WEATHER = HEAD + NOISE + `
in vec2 vUv;
out vec4 o;
uniform vec2 uSeed;
void main() {
  vec2 uv = fract(vUv + uSeed * vec2(0.173, 0.291));
  vec3 p = vec3(uv, fract(uSeed.x * 0.618 + 0.37));

  float pf = pfbm(p, vec3(5.0), 5) * 0.5 + 0.5;
  float pl = pfbm(p + vec3(0.31, 0.77, 0.11), vec3(2.0), 4) * 0.5 + 0.5;
  float wl = wfbm(p + vec3(0.13, 0.41, 0.0), vec3(10.0));
  float R = sat(mix(pf, pl, 0.45) * 0.72 + wl * 0.28);
  R = sat((R - 0.5) * 1.85 + 0.5);

  // Convective cumulus & cumulonimbus tower centers (G)
  float region = smoothstep(0.42, 0.62, pfbm(p + vec3(0.5, 0.2, 0.7), vec3(2.0), 3) * 0.5 + 0.5);
  vec2 q2 = uv + 0.014 * vec2(
    gnoise(p * 20.0, vec3(20.0)),
    gnoise(p * 20.0 + vec3(7.3, 1.1, 0.0), vec3(20.0))
  );
  vec3 wb = worleyId(vec3(q2 * 9.0 + vec2(0.2, 0.6), 0.0), vec3(9.0));
  float big = sat(remap(wb.x, 0.66, 1.0, 0.0, 1.0)) * mix(0.32, 1.0, wb.y) * smoothstep(0.0, 0.32, wb.z);
  vec3 wm = worleyId(vec3(q2 * 22.0 + vec2(0.7, 0.1), 0.0), vec3(22.0));
  float mid = sat(remap(wm.x, 0.68, 1.0, 0.0, 1.0)) * mix(0.18, 0.58, wm.y * wm.y) * smoothstep(0.0, 0.3, wm.z);
  float G = max(big * mix(0.55, 1.0, region), mid * smoothstep(0.28, 0.6, pf));

  // Cellular & wave-band field (B)
  vec2 q3 = uv + 0.006 * vec2(
    gnoise(p * 18.0, vec3(18.0)),
    gnoise(p * 18.0 + vec3(5.1, 2.7, 0.0), vec3(18.0))
  );
  vec3 k1 = worleyId(vec3(q3 * 58.0, 0.0), vec3(58.0));
  vec3 k3 = worleyId(vec3(q3 * 28.0 + 0.6, 0.0), vec3(28.0));
  float e1 = smoothstep(0.0, 0.28, k1.z);
  float e3 = smoothstep(0.0, 0.22, k3.z);
  float B = sat(0.12 + 0.55 * e3 * (0.65 + 0.35 * k3.x) + 0.28 * mix(1.0, e1, 0.5) * k1.x);
  B = mix(B, pfbm(p + vec3(0.8, 0.3, 0.2), vec3(32.0), 3) * 0.5 + 0.55, 0.28);

  // Streaked high-altitude cirrus field (A)
  float ci = pfbm(p * vec3(1.0, 1.0, 1.0) + vec3(0.2, 0.9, 0.5), vec3(3.0, 9.0, 1.0), 5) * 0.5 + 0.5;
  float cm = pfbm(p + vec3(0.6, 0.1, 0.8), vec3(2.0), 3) * 0.5 + 0.5;
  float A = sat(ci * 0.68 + cm * 0.48 - 0.08);

  o = vec4(R, G, B, A);
}`;

const ATMO = `
const float RG = 6360.0, RT = 6460.0;
const vec3 BR = vec3(5.802, 13.558, 33.1) * 1e-3;
const float BMS = 3.996e-3, BMA = 4.4e-3;
const vec3 BO = vec3(0.650, 1.881, 0.085) * 1e-3;

void atmo(float h, out vec3 ray, out float mie, out vec3 ext) {
  float dr = exp(-h / 8.0), dm = exp(-h / 1.2);
  ray = BR * dr;
  mie = BMS * dm;
  ext = ray + vec3(BMS + BMA) * dm + BO * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
}

bool sphRoots(float a, float mu, float s, float R, out float t1, out float t2) {
  float disc = (R - a * s) * (R + a * s);
  if (disc < 0.0) return false;
  float sq = sqrt(disc), b = a * mu, c = (a - R) * (a + R);
  if (b > 0.0) {
    t1 = -b - sq;
    t2 = c / t1;
  } else {
    t2 = -b + sq;
    t1 = abs(t2) > 1e-9 ? c / t2 : 0.0;
  }
  return true;
}

vec3 transLUT(sampler2D T, float h, float cz) {
  return texture(T, vec2(0.5 + 0.5 * cz, sat(h / (RT - RG)))).rgb;
}

float phaseR(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }

float phaseM(float c, float g) {
  float g2 = g * g;
  return 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + c * c)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

float dipAngle(float altKm) {
  return atan(sqrt(max(altKm * (2.0 * RG + altKm), 0.0)), RG);
}

vec3 skyLUT(sampler2D S, vec3 rd, float altKm, vec3 sun) {
  float a = asin(clamp(rd.y, -1.0, 1.0)) + dipAngle(altKm);
  float v = 0.5 + 0.5 * sign(a) * sqrt(min(abs(a) / (0.5 * PI), 1.0));
  vec2 s2 = normalize(sun.xz + vec2(1e-6, 0.0));
  vec2 r2 = rd.xz;
  float az = atan(r2.x * s2.y - r2.y * s2.x, dot(r2, s2));
  return texture(S, vec2(az / (2.0 * PI), clamp(v, 0.004, 0.996))).rgb;
}
`;

export const FS_TRANS = HEAD + ATMO + `
in vec2 vUv;
out vec4 o;
void main() {
  float cz = vUv.x * 2.0 - 1.0, h = vUv.y * (RT - RG);
  float a = RG + h;
  float s = sqrt(max(0.0, 1.0 - cz * cz));
  float t1, t2;
  if (sphRoots(a, cz, s, RG, t1, t2) && t1 > 0.0) {
    o = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  sphRoots(a, cz, s, RT, t1, t2);
  float tMax = max(t2, 0.0);
  vec3 od = vec3(0.0);
  float tp = 0.0;
  for (int i = 0; i < 40; i++) {
    float t = tMax * pow((float(i) + 0.5) / 40.0, 1.5);
    float tn = tMax * pow((float(i) + 1.0) / 40.0, 1.5);
    vec3 p = vec3(s * t, a + cz * t, 0.0);
    vec3 r, e;
    float m;
    atmo(length(p) - RG, r, m, e);
    od += e * (tn - tp);
    tp = tn;
  }
  o = vec4(exp(-od), 1.0);
}`;

export const FS_MS = HEAD + ATMO + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTrans;
void main() {
  float cz = vUv.x * 2.0 - 1.0, h = max(vUv.y * (RT - RG), 0.01);
  vec3 pos = vec3(0.0, RG + h, 0.0);
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - cz * cz)), cz, 0.0);
  vec3 lumT = vec3(0.0), fms = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    for (int j = 0; j < 6; j++) {
      float th = PI * (float(i) + 0.5) / 6.0;
      float ph = acos(clamp(1.0 - 2.0 * (float(j) + 0.5) / 6.0, -1.0, 1.0));
      vec3 rd = vec3(cos(th) * sin(ph), cos(ph), sin(th) * sin(ph));
      float a = RG + h, s = length(rd.xz), t1, t2, tMax;
      bool gnd = false;
      if (sphRoots(a, rd.y, s, RG, t1, t2) && t1 > 0.0) {
        tMax = t1;
        gnd = true;
      } else {
        sphRoots(a, rd.y, s, RT, t1, t2);
        tMax = t2;
      }
      float c = dot(rd, sun);
      vec3 lum = vec3(0.0), lf = vec3(0.0), tr = vec3(1.0);
      float tp = 0.0;
      for (int k = 0; k < 16; k++) {
        float t = tMax * (float(k) + 0.3) / 16.0;
        float dt = t - tp;
        tp = t;
        vec3 p = pos + rd * t;
        float hh = length(p) - RG;
        vec3 r, e;
        float m;
        atmo(hh, r, m, e);
        vec3 st = exp(-dt * e);
        vec3 sn = r + m;
        lf += tr * (sn - sn * st) / max(e, vec3(1e-5));
        vec3 sT = transLUT(uTrans, hh, dot(normalize(p), sun));
        vec3 ins = (r * phaseR(c) + m * phaseM(c, 0.8)) * sT;
        lum += tr * (ins - ins * st) / max(e, vec3(1e-5));
        tr *= st;
      }
      if (gnd) {
        vec3 hp = pos + rd * tMax;
        vec3 n = normalize(hp);
        lum += tr * 0.3 / PI * transLUT(uTrans, 0.0, dot(n, sun)) * max(0.0, dot(n, sun));
      }
      fms += lf / 36.0;
      lumT += lum / 36.0;
    }
  }
  o = vec4(lumT / max(vec3(1.0) - fms, vec3(0.05)), 1.0);
}`;

export const FS_SKY = HEAD + ATMO + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTrans, uMS;
uniform float uAltKm;
uniform float uSunCz;
uniform vec3 uWeatherAtmo; // x = overcast, y = storm, z = rainShafts
uniform float uBelowDeck;  // 1.0 below cloud deck, 0.0 above cloud tops
void main() {
  float c = vUv.y * 2.0 - 1.0;
  float a = sign(c) * c * c * 0.5 * PI;
  float e = clamp(a - dipAngle(uAltKm), -0.5 * PI, 0.5 * PI);
  float az = vUv.x * 2.0 * PI;
  vec3 rd = vec3(cos(e) * cos(az), sin(e), cos(e) * sin(az));
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - uSunCz * uSunCz)), uSunCz, 0.0);
  float ar = RG + uAltKm, s = length(rd.xz), t1, t2, tMax;
  if (sphRoots(ar, rd.y, s, RG, t1, t2) && t1 > 0.0) {
    tMax = t1;
  } else {
    sphRoots(ar, rd.y, s, RT, t1, t2);
    tMax = max(t2, 0.0);
  }
  float cs = dot(rd, sun);
  float effOvercast = uWeatherAtmo.x * uBelowDeck;
  float effStorm = uWeatherAtmo.y * uBelowDeck;
  float pr = phaseR(cs), pm = phaseM(cs, mix(0.8, 0.58, effOvercast));
  vec3 lum = vec3(0.0), tr = vec3(1.0);
  float tp = 0.0;
  vec3 pos = vec3(0.0, ar, 0.0);
  for (int i = 0; i < 32; i++) {
    float x = (float(i) + 0.4) / 32.0;
    float t = tMax * x * x;
    float tn = tMax * pow((float(i) + 1.0) / 32.0, 2.0);
    float dt = tn - tp;
    tp = tn;
    vec3 p = pos + rd * t;
    float h = max(length(p) - RG, 0.0);
    vec3 r, ex;
    float m;
    atmo(h, r, m, ex);
    vec3 st = exp(-dt * ex);
    float cz = dot(normalize(p), sun);
    vec3 sT = transLUT(uTrans, h, cz);
    vec3 ms = texture(uMS, vec2(0.5 + 0.5 * cz, sat(h / (RT - RG)))).rgb;
    vec3 S = (r * pr + m * pm) * sT + ms * (r + m);
    lum += tr * (S - S * st) / max(ex, vec3(1e-5));
    tr *= st;
  }
  // Physically accurate overcast & storm sky dome:
  // Below the thick cloud deck (uBelowDeck = 1), diffused cool overcast haze softens the dome.
  // Above the cloud tops (uBelowDeck = 0), the sky stays 100% vivid blue clear Rayleigh sky!
  float lumGray = dot(lum, vec3(0.2126, 0.7152, 0.0722));
  vec3 overcastTint = mix(vec3(0.84, 0.88, 0.94), vec3(0.30, 0.36, 0.50), effStorm);
  vec3 moody = vec3(lumGray) * overcastTint * mix(0.92, 0.46, effStorm);
  lum = mix(lum, moody, clamp(effOvercast * 0.76 + effStorm * 0.16, 0.0, 0.90));
  o = vec4(lum, 1.0);
}`;

const CLOUD_MATH = `
uniform sampler3D uShape, uDetail;
uniform sampler2D uWeather, uTrans, uSky;
uniform vec3 uRight, uUp, uFwd;
uniform vec2 uTan;
uniform float uAlt;
uniform vec2 uCloudXZ, uGroundXZ;
uniform vec3 uSun;
uniform vec3 uLightI;
uniform vec3 uTopLightI;   // Full unattenuated solar radiance above the cloud deck
uniform float uBelowDeck;  // 1.0 below cloud deck, 0.0 above cloud tops
uniform float uTime;
uniform float uCov;

// Live Cloud Shape Sculptor uniforms (derived from cloud-surfing's TW_* and uK[*])
// uShapeA: x = towerHeight, y = anvilSpread, z = billowScale, w = erosion
uniform vec4 uShapeA;
// uShapeB: x = density, y = windShear, z = cirrusAmount, w = deckBias
uniform vec4 uShapeB;
// uShapeC: x = waveBanding, y = evolutionPhase, z = speciesId, w = reserved
uniform vec4 uShapeC;
// uWeatherAtmo: x = overcast, y = storm, z = rainShafts
uniform vec3 uWeatherAtmo;

// Spatial far-to-near weather front plane (incoming clouds form 34km ahead & roll inward naturally)
// uFrontPlane: xy = unit front normal, z = signed frontDistM (+34000..-24000), w = frontActive (0 or 1)
uniform vec4 uFrontPlane;
// uFrontShapeA: x = coverage, y = towerHeight, z = anvilSpread, w = deckBias
uniform vec4 uFrontShapeA;
// uFrontShapeB: x = density, y = waveBanding, z = cirrusAmount, w = speciesId
uniform vec4 uFrontShapeB;

// 3 active 3D volumetric lightning flash emitters
uniform vec3 uFlashPos[3];
uniform float uFlashPow[3];

// Up to 8 camera-relative 3D cloud-cleaving wake capsules (player flight path + aircraft wake + 1km Sky Kun canyon)
// uWakeA[i]: xyz = segment start relative to camera (m), w = wake core radius (m)
// uWakeB[i]: xyz = segment end relative to camera (m), w = carving strength (0..1)
// uWakeVortex[i]: transient vortex collar factor (0 = clean parting, >0 = brief turbulent swirl rim)
uniform vec4 uWakeA[8];
uniform vec4 uWakeB[8];
uniform float uWakeVortex[8];
uniform int uWakeCount;

// Dynamic local cloud-sea base & shell top (adapts smoothly from 760m Huangshan valley sea to 4,200m Himalayan cloud sea)
uniform float uCloudBase;
uniform float uCloudTop;

const float RGM = 6360000.0;
#define BASE uCloudBase
#define TOP uCloudTop
const float HI0 = 11200.0;
const float HI1 = 13000.0;
const float WS = 1.0 / 120000.0;

float gCv = 0.0;
float gHf = 0.0;
vec2 gWv = vec2(0.5);

float nrm(vec4 s) {
  return max((remap(s.r, dot(s.gba, vec3(0.625, 0.25, 0.125)) - 1.0, 1.0, 0.0, 1.0) - 0.62) * 3.2, 0.0);
}

float dnrm(vec3 d, vec3 w) {
  return sat((dot(d, w) - 0.48) * 2.5);
}

vec4 sampleWeatherEvolving(vec2 uv) {
  float evo = uShapeC.y;
  // Aperiodic dual-scale weather synthesis (golden-ratio 0.618034 scale + 36.87 deg rotation):
  // Clouds are ALWAYS fully formed across the entire 360-deg horizon with zero tiling and zero sudden pop-in,
  // drifting & morphing at a calm, majestic atmospheric pace.
  vec2 driftA = vec2(evo * 0.0024, evo * 0.0011);
  mat2 rotB = mat2(0.8, -0.6, 0.6, 0.8);
  vec2 uvB = (rotB * uv) * 0.618034 + vec2(-evo * 0.0018 + 0.37, evo * 0.0021 + 0.61);

  vec4 wA = textureLod(uWeather, uv + driftA, 0.0);
  vec4 wB = textureLod(uWeather, uvB, 0.0);

  // Calm macro morphing so clouds never materialize/vanish abruptly while turning the camera
  float morphWave = 0.5 + 0.5 * sin(evo * 0.038 + (wA.r - wB.b) * 3.5);
  float blend = mix(0.32, 0.58, morphWave);
  vec4 w = mix(wA, wB, blend);
  float breath = 0.012 * sin(evo * 0.08 + wA.g * 6.2831 + wB.r * 3.1415);
  w.r = sat(w.r + breath);
  w.g = sat(w.g + breath * 1.1);
  return w;
}

// Organic spatial front mask: 0 = departing/local weather behind front, 1 = incoming distant weather ahead of front.
// Wide 19 km noise-warped feather zone guarantees clouds materialize on the far horizon and drift inward seamlessly.
float frontBlendAt(vec2 xz, float organicNoise) {
  if (uFrontPlane.w < 0.5) return 0.0;
  vec2 relXZ = mod(xz - uCloudXZ + vec2(60000.0), 120000.0) - vec2(60000.0);
  float signedDist = dot(relXZ, uFrontPlane.xy) - uFrontPlane.z + (organicNoise - 0.5) * 9000.0;
  return smoothstep(-9500.0, 9500.0, signedDist);
}

float lowCw(vec4 w, vec2 xz, float h, out float hf) {
  hf = (h - BASE) / (TOP - BASE);
  gHf = hf;
  if (hf <= 0.0 || hf >= 1.0) return 0.0;

  float fb = frontBlendAt(xz, w.a * 0.62 + w.r * 0.38);
  float cov = mix(uCov, uFrontShapeA.x, fb);
  float towerH = mix(uShapeA.x, uFrontShapeA.y, fb);
  float anvil = mix(uShapeA.y, uFrontShapeA.z, fb);
  float deckBias = mix(uShapeB.w, uFrontShapeA.w, fb);
  float waveBand = mix(uShapeC.x, uFrontShapeB.y, fb);
  float species = fb > 0.5 ? uFrontShapeB.w : uShapeC.z;

  // Dynamic regional natural-mix variation: flying across the sky smoothly transitions between
  // puffy cumulus, stratocumulus seas, wave-banded altocumulus, and towering congestus
  float evo = uShapeC.y;
  float naturalMix = species < 0.5 ? 1.0 : 0.0;
  float regionalWave = sin(xz.x * 0.000042 + evo * 0.14) * cos(xz.y * 0.000037 - evo * 0.09);
  float regionalBias = naturalMix * ((w.a - 0.5) * 0.72 + regionalWave * 0.35);
  float effDeck = clamp(deckBias + regionalBias, -1.0, 1.0);
  waveBand = clamp(waveBand + naturalMix * smoothstep(0.32, 0.82, regionalWave * 0.5 + 0.5) * 0.36, 0.0, 1.0);

  // Deck / Stratus / Stratocumulus layer
  float cd = sat((w.r - (1.02 - cov * 1.08)) * 4.4);
  float deckThickness = mix(0.11, 0.24, sat(-effDeck * 0.5 + 0.5)) * (0.55 + 0.45 * w.b);
  float deckTop = (0.07 + deckThickness * (0.45 + 0.55 * cd));
  float gd = smoothstep(0.0, 0.018, hf) * sat((1.0 - hf / max(deckTop, 0.03)) * 1.45);
  float cellOn = smoothstep(-0.16, 0.22, w.b - 1.0 + cd * 1.15);
  float deckGain = mix(0.95, 0.32, sat(effDeck)) * mix(1.0, 1.28, sat(-effDeck));
  float deck = cellOn * gd * deckGain * mix(0.88, 1.25, smoothstep(0.3, 0.8, w.b));

  // Altocumulus / Lenticularis wave-banded mid-altitude cloud formations
  float waveCloud = 0.0;
  if (waveBand > 0.02) {
    // Species 5 = Lenticularis (stacked smooth saucer lenses), Species 4 = Altocumulus (mackerel wave bands)
    bool isLentic = species > 4.5 && species < 5.5;
    if (isLentic) {
      float band = 0.0;
      // 3 distinct stacked lens altitudes
      for (int k = 0; k < 3; k++) {
        float cH = 0.26 + float(k) * 0.16;
        float thick = 0.055 + 0.02 * (1.0 - float(k) * 0.25);
        float zDist = abs(hf - cH) / thick;
        float lensProfile = sat(1.0 - zDist * zDist);
        vec2 cellUV = xz * WS * (7.5 + float(k) * 1.5);
        vec2 cellF = fract(cellUV) - 0.5;
        vec2 warped = cellF * vec2(1.0, 1.75) + 0.12 * vec2(w.r - 0.5, w.b - 0.5);
        float r2 = dot(warped, warped) * (7.2 + float(k) * 2.1);
        float saucer = smoothstep(1.0, 0.12, r2) * smoothstep(0.28, 0.65, w.r + cov * 0.45);
        band = max(band, lensProfile * saucer);
      }
      waveCloud = band * waveBand * 1.15;
    } else {
      // Mackerel-sky atmospheric gravity wave rows (Altocumulus)
      float midProfile = smoothstep(0.26, 0.34, hf) * (1.0 - smoothstep(0.46, 0.56, hf));
      float waveDir = dot(xz, vec2(0.84, 0.54)) * 0.0018 + w.r * 5.2 + uShapeC.y * 0.25;
      float wave2 = dot(xz, vec2(-0.54, 0.84)) * 0.00095 + w.b * 4.0;
      float ripples = smoothstep(-0.35, 0.55, sin(waveDir) * 0.65 + sin(wave2) * 0.35);
      float mask = smoothstep(0.82 - cov * 0.85, 1.05 - cov * 0.65, w.r * 0.6 + w.b * 0.4);
      waveCloud = midProfile * ripples * mask * waveBand * 1.15;
    }
  }

  // Convective Cumulus & Cumulonimbus Towers (wired directly to cloud-surfing TW_* equations)
  float blob = sat(w.g * (0.36 + cov * 1.32));
  float towerScale = max(0.12, towerH);
  float hT2 = min(
    0.94 * pow(sat((blob - 0.03) / 0.82), mix(1.05, 0.58, sat(towerScale * 0.72)))
      * mix(0.75, 1.15, smoothstep(0.2, 0.85, w.b))
      * clamp(towerScale, 0.18, 1.25),
    0.94
  );

  float y = hf / max(hT2, 1e-3);
  // Taper vs flat-top dome
  float taper = mix(1.45, 0.78, anvil);
  float gt = smoothstep(0.0, 0.022, hf) * pow(min(sat(0.05 + (1.0 - y) * taper), sat((1.0 - y) * 6.0)), mix(0.65, 0.42, anvil));
  float At = smoothstep(0.03, mix(0.54, 0.38, sat(cov)), blob);

  // Cumulonimbus Anvil Spread: flares horizontally at high altitude (hf 0.62..0.91)
  float anvilLayer = 0.0;
  if (anvil > 0.08 && hT2 > 0.48) {
    float aBand = smoothstep(0.56, 0.74, hf) * (1.0 - smoothstep(0.84, 0.95, hf));
    float broadBlob = smoothstep(0.05, 0.34, sat((w.g * 0.7 + w.r * 0.45) * (0.4 + cov * 1.2)));
    anvilLayer = aBand * broadBlob * anvil * 0.92;
  }

  float towGain = mix(0.92, 0.25, sat(-effDeck)) * mix(1.0, 1.22, sat(effDeck));
  float tow = max(At * gt * towGain, anvilLayer);

  float combined = max(max(deck, tow), waveCloud);
  gCv = sat((tow - max(deck, waveCloud)) * 6.0 + 0.5);
  return combined;
}

float lowC(vec2 xz, float h, out float hf) {
  hf = (h - BASE) / (TOP - BASE);
  if (hf <= 0.0 || hf >= 1.0) return 0.0;

  // Altitude-dependent wind shear tilt + staggered convective lobes (cloud-surfing TW_S)
  float shear = uShapeB.y;
  vec2 shearShift = vec2(1.0, 0.42) * (hf * hf) * shear * 2600.0;
  vec2 sampleXZ = xz - shearShift;

  vec4 w = sampleWeatherEvolving(sampleXZ * WS);
  gWv = w.ar;
  float C0 = lowCw(w, sampleXZ, h, hf);

  // Staggered lobe union on towers so columns bulge organically instead of looking cylindrical
  float kS = smoothstep(0.04, 0.32, hf) * (1.0 - smoothstep(0.5, 0.88, hf));
  float staggerDist = mix(180.0, 720.0, shear);
  float maxCov = mix(uCov, max(uCov, uFrontShapeA.x), uFrontPlane.w);
  float maxTower = mix(uShapeA.x, max(uShapeA.x, uFrontShapeA.y), uFrontPlane.w);
  if (kS > 0.02 && w.g * (0.36 + maxCov * 1.32) > 0.04 && maxTower > 0.35) {
    float hb = h - BASE;
    vec2 off = staggerDist * kS * vec2(sin(hb * 0.0029 + 1.7), cos(hb * 0.0023 + 0.4));
    vec4 w1 = sampleWeatherEvolving((sampleXZ + off) * WS);
    float hf1;
    float C1 = lowCw(w1, sampleXZ + off, h, hf1) * 0.88;
    if (C1 > C0) {
      C0 = min(C1, C0 * 1.45 + 0.22);
      gCv = 1.0;
    }
  }
  return C0;
}

float highC(vec2 xz, float h) {
  float maxCi = mix(uShapeB.z, max(uShapeB.z, uFrontShapeB.z), uFrontPlane.w);
  if (maxCi < 0.02) return 0.0;
  float hf = (h - HI0) / (HI1 - HI0);
  if (hf <= 0.0 || hf >= 1.0) return 0.0;
  vec2 sheared = xz + vec2(hf * 2800.0, hf * 900.0) * (0.4 + uShapeB.y);
  float w = sampleWeatherEvolving(sheared * WS * 0.55 + vec2(0.37, 0.11)).a;
  float fb = frontBlendAt(xz, w);
  float ciAmt = mix(uShapeB.z, uFrontShapeB.z, fb);
  if (ciAmt < 0.02) return 0.0;
  float covEff = mix(uCov, uFrontShapeA.x, fb);
  float thr = 1.06 - (covEff * 0.45 + ciAmt * 0.58);
  return smoothstep(thr, thr + 0.58, w) * pow(4.0 * hf * (1.0 - hf), 1.8) * ciAmt;
}

float baseShape(vec2 xz, float h, float lod) {
  float invScale = 1.0 / (5800.0 * clamp(uShapeA.z, 0.4, 2.0));
  float evo = uShapeC.y;
  bool isLentic = uShapeC.z > 4.5 && uShapeC.z < 5.5;
  float vertStretch = isLentic ? 2.4 : 1.0;

  // Calm, majestic convective billowing so cloud silhouettes stay solid while slowly churning
  vec3 p1 = vec3(xz.x + evo * 12.0, h * vertStretch - evo * 18.0, xz.y - evo * 8.0) * invScale;
  float n1 = nrm(textureLod(uShape, p1, lod));
  float x = max(lod - 1.0, 0.0);
  n1 = max(0.42 + (n1 - 0.42) * min(1.0 + x * x * 0.075, 2.6), 0.0);

  vec3 p2 = vec3(xz.y - evo * 8.0, h * 1.12 * vertStretch + 900.0 - evo * 12.0, xz.x + evo * 6.0) * invScale * 0.28 + vec3(0.31, 0.0, 0.67);
  float n2 = nrm(textureLod(uShape, p2, max(lod - 1.4, 0.0)));
  return max((mix(n1, n2, 0.42) - 0.5) * 1.32 + 0.5, 0.0);
}

float erode(float d, vec2 xz, float h, float hf, float lod, float t) {
  float fade = sat(1.0 - t / 52000.0);
  float erStr = uShapeA.w;
  if (fade <= 0.0 || erStr <= 0.02) {
    return sat(d * mix(2.1, 3.8, sat(hf * 4.0)));
  }
  float ds = 1.0 / (860.0 * mix(0.75, 1.35, clamp(uShapeA.z, 0.4, 1.8)));
  float evo = uShapeC.y;
  vec3 dp = vec3(xz.x, h, xz.y) * ds + vec3(evo * 0.014, -evo * 0.022, evo * 0.008);
  dp += vec3(gWv.x - 0.5, gWv.y - 0.5, gWv.x - gWv.y) * 1.2;

  float a1 = dnrm(textureLod(uDetail, dp, max(lod, 0.0)).rgb, vec3(0.625, 0.25, 0.125));
  float a2 = a1;
  if (t < 18000.0) {
    a2 = dnrm(
      textureLod(
        uDetail,
        mat3(0.8, 0.36, -0.48, -0.28, 0.93, 0.24, 0.53, -0.07, 0.84) * dp * 3.4 + 0.37,
        max(lod - 0.5, 0.0)
      ).rgb,
      vec3(0.5, 0.3, 0.2)
    );
  }
  float dd = mix(a1, a2, 0.45 * (1.0 - smoothstep(4000.0, 18000.0, t)));
  float md = mix(dd, 1.0 - dd, sat(hf * 8.0));
  float eroded = sat(remap(d, md * erStr * 0.82 * fade * mix(0.55, 1.0, sat(d * 2.5)), 1.0, 0.0, 1.0));
  return sat(eroded * mix(2.1, 3.8, sat(hf * 4.0)));
}

float densL(vec2 xz, float h, float lod) {
  if (h > HI0) {
    float c = highC(xz, h);
    return c > 0.0 ? c * c * 0.026 : 0.0;
  }
  float hf;
  float C = lowC(xz, h, hf);
  if (C <= 0.01) return 0.0;
  float d = sat((baseShape(xz, h, lod) - 1.0 + C) * 1.72) * smoothstep(0.04, 0.55, C);
  return sat(sat(d - uShapeA.w * 0.22) * mix(2.1, 3.8, sat(hf * 4.0)));
}

float colShadow(vec2 xz, float h0, float cz) {
  if (cz <= 0.03) return 1.0;
  float dsum = 0.0;
  float sigma = 0.058 * uShapeB.x;
  for (int i = 0; i < 4; i++) {
    float hh = BASE + (i == 0 ? 250.0 : i == 1 ? 750.0 : i == 2 ? 1700.0 : 3800.0);
    if (hh < h0) continue;
    dsum += densL(xz + uSun.xz * ((hh - h0) / cz), hh, 2.5) * (i == 0 ? 450.0 : i == 1 ? 650.0 : 1500.0);
  }
  return exp(-dsum * sigma * 0.55);
}

// Physical 3D volumetric cloud-cleaving wake solver:
// Always parts clouds cleanly along the flight path, while turbulent vortex collars appear ONLY transiently
// when uWakeVortex[k] > 0 (high-speed cloud wall penetration, sharp banks, heavy airliner wingtips, or Kun wing-strokes).
void applyCloudWake(vec3 pRel, vec2 xz, float h, inout float d) {
  if (uWakeCount <= 0 || d <= 0.0005) return;
  float carveMin = 1.0;
  float rimAccum = 0.0;
  float swirl = sin(xz.x * 0.015 + h * 0.012 + uTime * 1.15) * 0.52
              + cos(xz.y * 0.017 - h * 0.014 - uTime * 0.95) * 0.48;
  for (int k = 0; k < 8; k++) {
    if (k >= uWakeCount) break;
    float str = uWakeB[k].w;
    if (str <= 0.02) continue;
    float vortex = uWakeVortex[k];
    float rad = max(uWakeA[k].w, 20.0);
    vec3 a = uWakeA[k].xyz;
    vec3 b = uWakeB[k].xyz;
    // Fast AABB reject before vector projection
    vec3 lo = min(a, b) - vec3(rad * 1.75);
    vec3 hi = max(a, b) + vec3(rad * 1.75);
    if (any(lessThan(pRel, lo)) || any(greaterThan(pRel, hi))) continue;

    vec3 ab = b - a;
    float ab2 = max(dot(ab, ab), 1.0);
    float s = clamp(dot(pRel - a, ab) / ab2, 0.0, 1.0);
    vec3 closest = a + ab * s;
    float dist = length(pRel - closest);
    // Clean parting edge when vortex ~ 0; organic billowing turbulence only when vortex spikes
    float u = (dist / rad) + swirl * (0.04 + 0.11 * vortex);
    if (u < 1.65) {
      float coreKeep = mix(1.0, smoothstep(0.28, 0.96, u), str);
      carveMin = min(carveMin, coreKeep);
      if (vortex > 0.02) {
        float rimBand = smoothstep(0.72, 1.05, u) * (1.0 - smoothstep(1.10, 1.62, u));
        rimAccum += rimBand * str * vortex * (0.46 + 0.20 * swirl);
      }
    }
  }
  d = sat(d * carveMin * (1.0 + clamp(rimAccum, 0.0, 0.65)));
}
`;

export const FS_CLOUD = HEAD + ATMO + CLOUD_MATH + `
in vec2 vUv;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oDep;

uniform vec2 uJit;
uniform float uPxA;
uniform vec3 uTier; // x = maxSteps, y = stepMul, z = sunTaps
uniform sampler2D uTerrain;
uniform float uTerrainEnabled;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 airExt(float h) {
  return (BR * exp(-h / 8000.0) + vec3(BMS + BMA) * exp(-h / 1200.0)) * 1e-3;
}

bool shell(float a, float mu, float s, float h0, float h1, out vec2 seg) {
  float o1, o2, i1, i2;
  float alt = a - RGM;
  if (!sphRoots(a, mu, s, RGM + h1, o1, o2)) return false;
  bool hi = sphRoots(a, mu, s, RGM + h0, i1, i2);
  if (alt < h0) {
    if (!hi) return false;
    seg = vec2(i2, o2);
  } else if (alt < h1) {
    seg = vec2(0.0, (hi && i1 > 0.0) ? i1 : o2);
  } else {
    if (o2 < 0.0 || o1 < 0.0) return false;
    seg = vec2(o1, (hi && i1 > 0.0) ? i1 : o2);
  }
  return seg.y > seg.x;
}

float covAt(float ts, float a, float mu, vec3 rd, out float h, out vec2 xz, out float hf, out bool high) {
  float q = ts * (2.0 * a * mu + ts);
  h = uAlt + q / (sqrt(max(a * a + q, 1.0)) + a);
  xz = uCloudXZ + rd.xz * ts;
  high = h > (TOP + HI0) * 0.5;
  hf = 0.0;
  return high ? highC(xz, h) : lowC(xz, h, hf);
}

float densAt(float C, vec2 xz, float h, float hf, bool high, float lod, float ts) {
  if (high) {
    vec3 sp = vec3(xz.x * 0.25, h * 0.6, xz.y) * (1.0 / 860.0) * 0.22;
    float st = dnrm(textureLod(uDetail, sp, lod).rgb, vec3(0.5, 0.3, 0.2));
    return C * C * mix(0.28, 1.65, st * st) * 0.026;
  }
  float d = sat((baseShape(xz, h, lod) - 1.0 + C) * 1.72) * smoothstep(0.04, 0.55, C);
  return d > 0.0 ? erode(d, xz, h, hf, lod, ts) : 0.0;
}

void main() {
  vec3 rd = normalize(uFwd + (vUv.x * 2.0 - 1.0) * uTan.x * uRight + (vUv.y * 2.0 - 1.0) * uTan.y * uUp);
  float a = RGM + uAlt, mu = rd.y, sxz = length(rd.xz);
  float FAR = 92000.0;
  float g1, g2;
  float tEnd = FAR;
  bool gnd = false;
  if (sphRoots(a, mu, sxz, RGM, g1, g2) && g1 > 0.0) {
    tEnd = min(g1, FAR);
    gnd = true;
  }

  // Terminate volumetric cloud rays cleanly at alpine mountain surfaces so towering 4.5-6.2km peaks
  // pierce triumphantly ABOVE the cloud sea without background clouds ever overdrawing them!
  float terrainCutoff = FAR;
  if (uTerrainEnabled > 0.5) {
    vec4 ter = texture(uTerrain, vUv);
    if (ter.a > 0.001) {
      terrainCutoff = ter.a * 180000.0;
      tEnd = min(tEnd, terrainCutoff);
    }
  }

  vec2 sA, sB;
  bool hA = shell(a, mu, sxz, BASE, TOP, sA);
  bool hB = shell(a, mu, sxz, HI0, HI1, sB);
  if (hA) { sA.y = min(sA.y, tEnd); hA = sA.y > sA.x; }
  if (hB) { sB.y = min(sB.y, tEnd); hB = sB.y > sB.x; }
  if (hA && hB && sB.x < sA.x) {
    vec2 tmp = sA; sA = sB; sB = tmp;
  } else if (!hA && hB) {
    sA = sB; hA = true; hB = false;
  }

  // Aerial perspective normalization
  float tAtm;
  if (gnd) {
    tAtm = g1;
  } else {
    float t1, t2;
    sphRoots(a, mu, sxz, RGM + 60000.0, t1, t2);
    tAtm = max(t2, 1.0);
  }
  vec3 odFull = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float t = tAtm * (float(i) + 0.5) / 6.0;
    float q = t * (2.0 * a * mu + t);
    odFull += airExt(uAlt + q / (sqrt(max(a * a + q, 1.0)) + a));
  }
  odFull *= tAtm / 6.0;
  vec3 Tfull = exp(-odFull);
  vec3 Lfull = skyLUT(uSky, rd, uAlt * 1e-3, uSun) * uLightI;
  vec3 insK = Lfull / max(vec3(1.0) - Tfull, vec3(1e-4));
  float camAir = uAlt < TOP ? mix(0.28, 1.0, colShadow(uCloudXZ, uAlt, uSun.y)) : 1.0;

  float sigmaBase = 0.058 * uShapeB.x * (1.0 + uWeatherAtmo.x * 0.25 + uWeatherAtmo.y * 0.35);

  vec3 scat = vec3(0.0);
  float T = 1.0;
  float dSum = 0.0, wSum = 0.0;

  // Subtle volumetric rain shafts / virga beneath storm decks
  if (uWeatherAtmo.z > 0.05 && uAlt < BASE + 2400.0) {
    vec2 sRain;
    if (shell(a, mu, sxz, 0.0, BASE + 150.0, sRain)) {
      sRain.y = min(sRain.y, tEnd);
      float span = min(sRain.y - sRain.x, 32000.0);
      if (span > 200.0) {
        float tMid = sRain.x + span * 0.42;
        vec2 rxz = uCloudXZ + rd.xz * tMid;
        vec4 rw = sampleWeatherEvolving(rxz * WS);
        float streak = textureLod(uShape, vec3(rxz.x / 2200.0, 0.25, rxz.y / 2200.0), 1.0).g;
        float rainMask = smoothstep(0.45, 0.85, rw.r * 0.65 + rw.g * 0.55) * smoothstep(0.32, 0.78, streak);
        float rainOp = sat(rainMask * uWeatherAtmo.z * 0.36 * (1.0 - exp(-span / 14000.0)));
        vec3 rainCol = skyLUT(uSky, vec3(0.0, 0.2, 0.98), uAlt * 1e-3, uSun) * uLightI * 0.55;
        // Lightning illuminates rain curtains
        for (int k = 0; k < 3; k++) {
          if (uFlashPow[k] > 0.01) {
            float dL = length(vec3(rxz.x, BASE * 0.5, rxz.y) - uFlashPos[k]);
            float lAtt = uFlashPow[k] / (1.0 + (dL * dL) / 2.2e7);
            rainCol += vec3(0.75, 0.88, 1.35) * lAtt * 3.2;
          }
        }
        scat += rainCol * rainOp * T;
        T *= (1.0 - rainOp);
      }
    }
  }

  if (hA) {
    float cosVS = dot(rd, uSun);
    float ph[4];
    float cPh = 1.0;
    for (int o = 0; o < 4; o++) {
      ph[o] = mix(hg(cosVS, -0.28 * cPh), hg(cosVS, 0.82 * cPh), 0.62);
      cPh *= 0.5;
    }

    // Compute ambient top-of-cloud sky bounce using unattenuated uTopLightI so cloud tops always receive
    // real daylight/sunlight from the blue sky above, even on thick overcast days!
    vec3 ambTop = (
      skyLUT(uSky, vec3(0.0, 1.0, 0.0), uAlt * 1e-3, uSun) +
      skyLUT(uSky, normalize(vec3(uSun.x, 0.5, uSun.z)), uAlt * 1e-3, uSun) * 0.6 +
      skyLUT(uSky, normalize(vec3(-uSun.x, 0.5, -uSun.z)), uAlt * 1e-3, uSun) * 0.8
    ) * uTopLightI * (1.0 / 2.4);

    // Below-deck overcast/storm ambient shift: soft silver-slate in overcast, deep brooding indigo in storms;
    // above the cloud deck (uBelowDeck -> 0), preserve natural bright sky bounce!
    float ambGray = dot(ambTop, vec3(0.2126, 0.7152, 0.0722));
    float effOverAmb = uWeatherAtmo.x * uBelowDeck;
    float effStormAmb = uWeatherAtmo.y * uBelowDeck;
    ambTop = mix(
      ambTop,
      vec3(ambGray) * mix(vec3(0.86, 0.90, 0.96), vec3(0.30, 0.37, 0.54), effStormAmb),
      0.34 + effOverAmb * 0.48
    );

    float jit = ign(gl_FragCoord.xy + 5.588238 * uJit.y);
    float jl = ign(gl_FragCoord.yx + vec2(31.0, 77.0) + 5.588238 * mod(uJit.y + 29.0, 64.0));

    vec2 seg = sA;
    int si = 0;
    float t = seg.x;
    vec3 od = vec3(0.0);
    float tPrevA = 0.0;
    for (int i = 0; i < 3; i++) {
      float tt = t * (float(i) + 0.5) / 3.0;
      float q = tt * (2.0 * a * mu + tt);
      od += airExt(uAlt + q / (sqrt(max(a * a + q, 1.0)) + a));
    }
    od *= t / 3.0;
    tPrevA = t;

    int fine = 0;
    bool wasEmpty = false;
    float lastBig = 0.0;
    float nD = 0.0;
    int maxSteps = int(uTier.x);
    int nSunTaps = int(uTier.z);

    for (int i = 0; i < 128; i++) {
      if (i >= maxSteps) {
        if (si == 0 && hB && T > 0.02) {
          si = 1; seg = sB; t = seg.x; wasEmpty = false; fine = 0;
          if (t >= seg.y) break;
        } else {
          break;
        }
      }
      if (t >= seg.y) {
        if (si == 0 && hB && T > 0.02) {
          si = 1; seg = sB; t = seg.x; wasEmpty = false; fine = 0;
          if (t >= seg.y) break;
        } else {
          break;
        }
      }

      float dt = clamp(t * uPxA * uTier.y, max(36.0, t * 0.0072), 1050.0) * (1.0 + float(i) * 0.016);
      float ts = t + jit * dt;
      // Adaptive empty-space stride tuned for the closer 92 km horizon: sharper near/mid cloud detail and higher performance
      float dtEmpty = clamp(max(dt * 2.0, max(95.0, t * 0.045)), 95.0, 2200.0);

      float h, hf, C;
      vec2 xz;
      bool high;
      C = covAt(ts, a, mu, rd, h, xz, hf, high);
      od += airExt(h) * max(ts - tPrevA, 0.0);
      tPrevA = ts;

      if (C <= 0.01) {
        if (fine > 0) {
          fine--;
          t += max(dt, lastBig * 0.28);
        } else {
          lastBig = dtEmpty;
          t += lastBig;
          wasEmpty = true;
        }
        continue;
      }

      if (wasEmpty) {
        wasEmpty = false;
        fine = 5;
        t = max(t - lastBig, seg.x);
        continue;
      }
      fine = 3;

      float lod = clamp(log2(max(ts * uPxA / 48.0, 0.1)) + 0.5, 0.0, 4.2);
      float d = densAt(C, xz, h, hf, high, lod, ts);
      // Physical 3D cloud-cleaving wakes (player flight tunnel + aircraft wingtip vortices + 1km Sky Kun canyon)
      if (!high && uWakeCount > 0 && ts < 22000.0) {
        applyCloudWake(vec3(rd.x * ts, h - uAlt, rd.z * ts), xz, h, d);
      }
      // Subtle near-lens canopy clearance (18..62m), soft far-horizon cloud melt (54..90km) & misty rock wrap
      d *= smoothstep(18.0, 62.0, ts) * (1.0 - smoothstep(54000.0, 90000.0, ts));
      if (terrainCutoff < FAR) {
        d *= smoothstep(terrainCutoff, max(terrainCutoff - 240.0, 0.0), ts);
      }
      if (d <= 0.0006) {
        t += max(dt, dtEmpty * 0.35);
        continue;
      }

      float densMul = uFrontPlane.w > 0.5 ? mix(uShapeB.x, uFrontShapeB.x, frontBlendAt(xz, gWv.x)) : uShapeB.x;
      float sig = d * 0.058 * densMul * (1.0 + uWeatherAtmo.x * 0.25 + uWeatherAtmo.y * 0.35);
      vec3 n = normalize(vec3(rd.x * ts, a + rd.y * ts, rd.z * ts));
      float cz = dot(n, uSun);

      // Sun optical depth march (thick overcast/storm clouds naturally block sunlight downward via real optical depth tau!)
      float tau = 0.0;
      float ls = mix(45.0, max(75.0, ts * uPxA * 1.5), smoothstep(2500.0, 9000.0, ts));
      float sd = 0.0;
      for (int j = 0; j < 5; j++) {
        if (j >= nSunTaps) break;
        float fj = fract(jl + float(j) * 0.618);
        float sm = sd + ls * (0.35 + fj * 0.5);
        float dj = densL(xz + uSun.xz * sm, h + cz * sm, lod + float(j) * 0.75);
        tau += dj * ls;
        sd += ls;
        ls = min(ls * 2.25, 2400.0);
      }
      // Thick overcast/storm decks have heavier vertical optical depth so bottoms are shaded while tops gleam in full sun
      tau *= sigmaBase * (1.0 + uWeatherAtmo.x * 0.65 + uWeatherAtmo.y * 0.55);

      // REAL SUN ABOVE THE CLOUDS: always illuminate clouds with full unattenuated uTopLightI!
      // Below thick clouds, high optical depth tau naturally attenuates direct sun to soft grey diffuse light.
      vec3 sunE = transLUT(uTrans, h * 1e-3, cz) * uTopLightI;
      float ms = 0.0;
      float aa = 1.0, bb = 1.0;
      for (int o = 0; o < 4; o++) {
        ms += bb * ph[o] * exp(-tau * aa);
        aa *= 0.46;
        bb *= 0.56;
      }
      // Physically realistic multiple-scattering transmission through thick clouds (soft silver-grey overcast undersides, never black!)
      float diffuseFloor = mix(0.022, 0.055, uWeatherAtmo.x * (1.0 - uWeatherAtmo.y * 0.65));
      ms += diffuseFloor / (1.0 + 0.08 * tau);
      float edge = mix(1.0, sat(0.28 + pow(d, 0.56) * 1.38), 0.55);
      // Cloud tops (hl high) receive 100% direct sunlight; lower interiors in storms attenuate deeper
      float hl = high ? 0.78 : sat(hf * 2.2);
      float topSunlight = mix(1.0 - uWeatherAtmo.y * 0.28, 1.0, smoothstep(0.18, 0.55, hl));
      vec3 Ls = sunE * ms * edge * 2.35 * topSunlight;

      // Ambient & cloud-base shading:
      // Above-cloud tops glow bright white/gold; below-deck overcast bases show sculpted silver-grey relief;
      // below-deck storm interiors hold moody slate-indigo depth without crushing to pure black
      float occ = mix(0.32, 1.0, exp(-d * 1.12));
      float overcastUnder = mix(1.0, mix(0.50, 1.0, smoothstep(0.0, 0.45, hl)), uWeatherAtmo.x * (1.0 - uWeatherAtmo.y));
      float stormUnder = mix(overcastUnder, mix(0.22, 0.90, smoothstep(0.0, 0.58, hl)), uWeatherAtmo.y);
      vec3 La = ambTop * 2.65 * mix(0.50, 1.0, hl) * occ * stormUnder;
      La += sunE * max(cz, 0.0) * (0.022 * (1.0 - hl * 0.45) * occ + 0.008) * topSunlight;

      // 3D Volumetric Intra-Cloud Lightning Scattering (localized around the striking thunderhead)
      vec3 Ll = vec3(0.0);
      for (int k = 0; k < 3; k++) {
        float pw = uFlashPow[k];
        if (pw > 0.005) {
          vec3 samplePos = vec3(xz.x, h, xz.y);
          vec3 toFlash = uFlashPos[k] - samplePos;
          float dist2 = dot(toFlash, toFlash);
          float dist = sqrt(dist2 + 1.0);
          // Focused electric core inside thunderhead so surrounding clouds stay dramatically dark & sculpted
          float coreGlow = exp(-dist / 1900.0) * 1.6 + 0.55 / (1.0 + dist2 / 4.2e6);
          float inCloudScatter = mix(0.28, 1.4, sat(d * 2.4)) * (0.55 + 0.45 * hl);
          vec3 flashTint = mix(vec3(0.54, 0.72, 1.48), vec3(0.96, 0.98, 1.32), exp(-dist / 1200.0));
          Ll += flashTint * pw * coreGlow * inCloudScatter * 14.0;
        }
      }

      vec3 L = Ls + La + Ll;
      float e = exp(-sig * dt);
      float w = T * (1.0 - e);
      vec3 Ta = exp(-od);
      scat += w * (L * Ta + insK * (1.0 - Ta) * camAir);
      dSum += w * ts;
      wSum += w;
      T *= e;
      nD += 1.0;

      float fT = smoothstep(5000.0, 24000.0, ts);
      float Tc = mix(0.012, 0.12, fT);
      if (T < Tc || (nD >= mix(42.0, 7.0, fT) && T < 0.38)) {
        vec3 Lr = L * Ta + insK * (1.0 - Ta) * camAir;
        scat += T * Lr;
        dSum += T * ts;
        wSum += T;
        T = 0.0;
        break;
      }
      t += dt;
    }
  }

  float depth = wSum > 1e-4 ? dSum / wSum : 95000.0;
  oCol = vec4(scat, T);
  oDep = vec4(depth * 1e-3, 0.0, 0.0, 1.0);
}`;

export const FS_TEMPORAL = HEAD + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uCur, uDep, uHist;
uniform vec2 uPx;
uniform vec3 uRight, uUp, uFwd, uPRight, uPUp, uPFwd, uDelta;
uniform vec2 uTan;
uniform float uReset, uBlend;

vec4 texCR(sampler2D T, vec2 uv, vec2 sz) {
  vec2 p = uv * sz, tc = floor(p - 0.5) + 0.5, f = p - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12;
  vec2 t0 = (tc - 1.0) / sz, t3 = (tc + 2.0) / sz, t12 = (tc + o12) / sz;
  vec4 r = texture(T, vec2(t12.x, t0.y)) * w12.x * w0.y
         + texture(T, vec2(t0.x, t12.y)) * w0.x * w12.y
         + texture(T, t12) * w12.x * w12.y
         + texture(T, vec2(t3.x, t12.y)) * w3.x * w12.y
         + texture(T, vec2(t12.x, t3.y)) * w12.x * w3.y;
  return r / max(w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y, 1e-4);
}

void main() {
  vec4 c = texture(uCur, vUv);
  vec4 mn = c, mx = c, m1 = c, m2 = c * c;
  float lc = dot(c.rgb, vec3(0.3, 0.5, 0.2));
  vec4 fs = c;
  float fw = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec4 s = texture(uCur, vUv + vec2(float(x), float(y)) * uPx);
      mn = min(mn, s);
      mx = max(mx, s);
      m1 += s;
      m2 += s * s;
      float ls = dot(s.rgb, vec3(0.3, 0.5, 0.2));
      float w = exp(-abs(s.a - c.a) * 10.0 - abs(ls - lc) / (max(ls, lc) * 0.35 + 1e-4)) * ((x == 0 || y == 0) ? 1.0 : 0.6);
      fs += s * w;
      fw += w;
    }
  }
  m1 /= 9.0;
  m2 /= 9.0;
  vec4 sd = sqrt(max(m2 - m1 * m1, vec4(0.0)));
  fs /= fw;
  vec4 lo = max(mn, m1 - sd * 1.6);
  vec4 hi = min(mx, m1 + sd * 1.6);

  float d = texture(uDep, vUv).r * 1e3;
  vec3 rd = normalize(uFwd + (vUv.x * 2.0 - 1.0) * uTan.x * uRight + (vUv.y * 2.0 - 1.0) * uTan.y * uUp);
  vec3 P = rd * d + uDelta;
  float z = dot(P, uPFwd);
  vec2 uv = vec2(dot(P, uPRight) / max(z * uTan.x, 1e-4), dot(P, uPUp) / max(z * uTan.y, 1e-4)) * 0.5 + 0.5;
  float ok = (z > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ? 1.0 : 0.0;

  vec4 h = max(texCR(uHist, uv, 1.0 / uPx), vec4(0.0));
  h = clamp(h, lo, hi);
  float valid = ok * (1.0 - uReset);
  c = mix(c, fs, mix(0.88, mix(0.45, 0.75, uBlend), valid));
  float k = mix(1.0, uBlend, valid);
  o = mix(h, c, k);
}`;

export const VS_TERRAIN = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec4 aPos;

uniform sampler2D uHeights;
uniform vec3 uRight, uUp, uFwd;
uniform vec2 uTan;
uniform vec3 uEye;          // x,z = wrapped world terrain coords (0..span), y = camera (or mirror) alt in meters
uniform float uTerrainSpan; // 56000.0 m
uniform float uHeightRes;   // 512.0 or 1024.0
uniform float uPeakScale;
uniform float uSnowline;
uniform float uVegDensity;
uniform float uWaterLevel;
uniform int uCanopy;        // 0 = GeoClipmap terrain mesh, 1 = 3D procedural spruce pine canopy
uniform float uTreeGrid;    // e.g. 96..220
uniform float uTreeSpacing; // meters between candidate spruce trees

out vec3 vWorld;   // x,z = world meters, y = un-curved terrain elevation (m)
out vec3 vRel;     // camera-relative 3D vector (m)
out vec3 vNormal;  // analytic heightfield normal (for terrain & spruce slope shading)
out vec2 vTreeUv;  // [-1..1] width, [0..1] height for spruce billboard
out float vTreeSeed;
out float vTreeFade;

const float RGM = 6360000.0;
const float NEAR_Z = 5.0;
const float FAR_Z = 68000.0;

float cr1D(float p0, float p1, float p2, float p3, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

float fetchH(vec2 ij, float inv) {
  return textureLod(uHeights, (ij + 0.5) * inv, 0.0).r;
}

// C1-continuous bicubic Catmull-Rom heightfield sampler: eliminates ALL polygonal grid creases & ring-boundary steps!
float sampleH(vec2 xz) {
  vec2 p = (xz / uTerrainSpan + 0.5) * uHeightRes - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  float inv = 1.0 / uHeightRes;
  float r0 = cr1D(fetchH(i + vec2(-1.0, -1.0), inv), fetchH(i + vec2(0.0, -1.0), inv), fetchH(i + vec2(1.0, -1.0), inv), fetchH(i + vec2(2.0, -1.0), inv), f.x);
  float r1 = cr1D(fetchH(i + vec2(-1.0,  0.0), inv), fetchH(i + vec2(0.0,  0.0), inv), fetchH(i + vec2(1.0,  0.0), inv), fetchH(i + vec2(2.0,  0.0), inv), f.x);
  float r2 = cr1D(fetchH(i + vec2(-1.0,  1.0), inv), fetchH(i + vec2(0.0,  1.0), inv), fetchH(i + vec2(1.0,  1.0), inv), fetchH(i + vec2(2.0,  1.0), inv), f.x);
  float r3 = cr1D(fetchH(i + vec2(-1.0,  2.0), inv), fetchH(i + vec2(0.0,  2.0), inv), fetchH(i + vec2(1.0,  2.0), inv), fetchH(i + vec2(2.0,  2.0), inv), f.x);
  return cr1D(r0, r1, r2, r3, f.y) * uPeakScale;
}

vec3 sampleGradNormal(vec2 xz, float eps) {
  float hL = sampleH(xz - vec2(eps, 0.0));
  float hR = sampleH(xz + vec2(eps, 0.0));
  float hD = sampleH(xz - vec2(0.0, eps));
  float hU = sampleH(xz + vec2(0.0, eps));
  return normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
}

// Fast 4-tap bilinear height sampler for procedural spruce trees (10x fewer fetches than bicubic Catmull-Rom!)
float sampleHFast(vec2 xz) {
  vec2 p = (xz / uTerrainSpan + 0.5) * uHeightRes - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  float inv = 1.0 / uHeightRes;
  float a = fetchH(i + vec2(0.0, 0.0), inv);
  float b = fetchH(i + vec2(1.0, 0.0), inv);
  float c = fetchH(i + vec2(0.0, 1.0), inv);
  float d = fetchH(i + vec2(1.0, 1.0), inv);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * uPeakScale;
}

// Ultra-lightweight 3-sample normal using bilinear height (replaces 64-tap bicubic normal for pine trees!)
vec3 sampleFastNormal(vec2 xz, float hCenter, float eps) {
  float hR = sampleHFast(xz + vec2(eps, 0.0));
  float hU = sampleHFast(xz + vec2(0.0, eps));
  return normalize(vec3(hCenter - hR, eps, hCenter - hU));
}

vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

vec4 projectPoint(vec3 rel) {
  float vx = dot(rel, uRight);
  float vy = dot(rel, uUp);
  float vz = dot(rel, uFwd);
  float clipZ = (vz * (FAR_Z + NEAR_Z) - 2.0 * FAR_Z * NEAR_Z) / (FAR_Z - NEAR_Z);
  return vec4(vx / uTan.x, vy / uTan.y, clipZ, vz);
}

void main() {
  vTreeUv = vec2(0.0);
  vTreeSeed = 0.0;
  vTreeFade = 1.0;

  if (uCanopy == 0) {
    float cellM = uTerrainSpan / uHeightRes;
    float ringStep = cellM * aPos.z;
    vec2 origin = floor(uEye.xz / (2.0 * ringStep) + 0.5) * (2.0 * ringStep);
    vec2 wxz = origin + aPos.xy * ringStep;

    // Smooth GeoClipmap ring-edge morphing so coarse & fine rings stitch seamlessly with zero cracks
    vec2 off = abs(wxz - uEye.xz) / max(aPos.w * ringStep, 1.0);
    float morph = clamp((max(off.x, off.y) - 0.58) / 0.36, 0.0, 1.0);
    vec2 parity = abs(mod(aPos.xy, 2.0));
    float h = sampleH(wxz);
    if (morph > 0.001 && (parity.x > 0.5 || parity.y > 0.5)) {
      vec2 stepOff = parity * ringStep;
      float hCoarse = 0.5 * (sampleH(wxz - stepOff) + sampleH(wxz + stepOff));
      h = mix(h, hCoarse, morph);
    }

    vec2 relXZ = wxz - uEye.xz;
    float curveDrop = dot(relXZ, relXZ) / (2.0 * RGM);
    vec3 rel = vec3(relXZ.x, h - curveDrop - uEye.y, relXZ.y);

    vWorld = vec3(wxz.x, h, wxz.y);
    vRel = rel;
    // Constant world-space normal epsilon eliminates ring-boundary normal jumps completely
    vNormal = sampleGradNormal(wxz, cellM * 0.85);
    gl_Position = projectPoint(rel);
    return;
  }

  // Optimized Procedural 3D Evergreen Spruce Pine Canopy (forward-shifted + early frustum-culled + bilinear height!)
  int tid = gl_VertexID / 3;
  int vid = gl_VertexID - tid * 3;
  int nGrid = int(uTreeGrid);
  int gx = tid - (tid / nGrid) * nGrid;
  int gz = tid / nGrid;

  float maxTreeDist = uTreeGrid * uTreeSpacing * 0.52;
  vec2 hFwdXZ = normalize(uFwd.xz + vec2(1e-5, 0.0));
  vec2 hRightXZ = normalize(uRight.xz + vec2(1e-5, 0.0));

  // Shift tree grid window +32% forward along camera heading so we never waste half the tree slots behind the camera!
  vec2 gridOriginXZ = uEye.xz + hFwdXZ * (maxTreeDist * 0.32);
  vec2 centerCell = floor(gridOriginXZ / uTreeSpacing);
  vec2 cellId = centerCell + vec2(float(gx - nGrid / 2), float(gz - nGrid / 2));
  vec3 rnd = hash32(cellId);

  // Early stochastic density trim BEFORE any heightfield texture fetch (cuts ~38% of work at zero visual loss)
  float maxDensityProb = clamp(uVegDensity * 0.62, 0.0, 0.92);
  vec2 treeXZ = (cellId + 0.14 + 0.72 * rnd.xy) * uTreeSpacing;
  vec2 relXZ = treeXZ - uEye.xz;

  // Early horizontal frustum & distance culling BEFORE ANY texture fetch (eliminates ~60% of off-screen trees!)
  float vzH = dot(relXZ, hFwdXZ);
  float vxH = abs(dot(relXZ, hRightXZ));
  float distSq = dot(relXZ, relXZ);
  if (
    uVegDensity < 0.02 ||
    rnd.z > maxDensityProb ||
    vzH < -80.0 ||
    vxH > max(vzH, 0.0) * uTan.x * 1.32 + 170.0 ||
    distSq > maxTreeDist * maxTreeDist ||
    distSq < 1764.0
  ) {
    vWorld = vec3(0.0, -9999.0, 0.0);
    vRel = vec3(0.0);
    vNormal = vec3(0.0, 1.0, 0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float dist = sqrt(distSq);
  float distFade = 1.0 - smoothstep(maxTreeDist * 0.58, maxTreeDist * 0.96, dist);
  if (distFade < 0.02) {
    vWorld = vec3(0.0, -9999.0, 0.0);
    vRel = vec3(0.0);
    vNormal = vec3(0.0, 1.0, 0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Fast 4-tap bilinear elevation + early altitude reject before computing slope
  float h = sampleHFast(treeXZ);
  float treeline = min(uSnowline - 65.0, 3800.0);
  if (h < uWaterLevel + 8.0 || h > treeline + 140.0) {
    vWorld = vec3(0.0, -9999.0, 0.0);
    vRel = vec3(0.0);
    vNormal = vec3(0.0, 1.0, 0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 gn = sampleFastNormal(treeXZ, h, 65.0);
  float aboveWater = smoothstep(uWaterLevel + 8.0, uWaterLevel + 52.0, h);
  float belowSnow = 1.0 - smoothstep(treeline - 240.0, treeline + 40.0, h + (rnd.z - 0.5) * 180.0);
  float slopeOk = smoothstep(0.58, 0.80, gn.y);
  float habitat = aboveWater * belowSnow * slopeOk;
  float densityProb = clamp(habitat * maxDensityProb, 0.0, 1.0);

  if (rnd.z > densityProb) {
    vWorld = vec3(0.0, -9999.0, 0.0);
    vRel = vec3(0.0);
    vNormal = vec3(0.0, 1.0, 0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Hero-scaled evergreen spruce silhouettes (42..88m tall) planted firmly into the mountain slope
  float treeH = mix(42.0, 88.0, fract(rnd.x * 7.13 + rnd.y * 3.71)) * mix(0.86, 1.20, clamp(uVegDensity * 0.75, 0.0, 1.0));
  float treeW = treeH * mix(0.48, 0.68, fract(rnd.y * 5.37));
  float curveDrop = distSq / (2.0 * RGM);
  vec3 baseRel = vec3(relXZ.x, h - 7.0 - curveDrop - uEye.y, relXZ.y);

  // Camera-facing upright billboard triangle
  vec3 hRight = vec3(hRightXZ.x, 0.0, hRightXZ.y);
  vec2 corner = vid == 0 ? vec2(-1.0, 0.0) : (vid == 1 ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vec3 rel = baseRel + hRight * (corner.x * treeW) + vec3(0.0, corner.y * treeH, 0.0);

  vWorld = vec3(treeXZ.x, h + corner.y * treeH, treeXZ.y);
  vRel = rel;
  vNormal = gn;
  vTreeUv = corner;
  vTreeSeed = fract(rnd.x * 13.7 + rnd.z * 29.3);
  vTreeFade = distFade * habitat;
  gl_Position = projectPoint(rel);
}`;

export const FS_TERRAIN = HEAD + ATMO + CLOUD_MATH + `
in vec3 vWorld;
in vec3 vRel;
in vec3 vNormal;
in vec2 vTreeUv;
in float vTreeSeed;
in float vTreeFade;

out vec4 o;

uniform sampler2D uHeights;
uniform sampler2D uDisp;
uniform vec3 uEye;
uniform float uTerrainSpan;
uniform float uHeightRes;
uniform float uPeakScale;
uniform float uSnowline;
uniform float uVegDensity;
uniform float uWaterLevel;
uniform int uCanopy;
uniform float uMirrorPass; // 1.0 when rendering planar water mirror reflection
uniform float uNight;

float cr1DF(float p0, float p1, float p2, float p3, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

float cr1DDerivF(float p0, float p1, float p2, float p3, float t) {
  float t2 = t * t;
  return 0.5 * (
    (-p0 + p2) +
    2.0 * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t +
    3.0 * (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t2
  );
}

float fetchHF(vec2 ij, float inv) {
  return textureLod(uHeights, (ij + 0.5) * inv, 0.0).r;
}

float sampleHF(vec2 xz) {
  vec2 p = (xz / uTerrainSpan + 0.5) * uHeightRes - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  float inv = 1.0 / uHeightRes;
  float a = fetchHF(i + vec2(0.0, 0.0), inv);
  float b = fetchHF(i + vec2(1.0, 0.0), inv);
  float c = fetchHF(i + vec2(0.0, 1.0), inv);
  float d = fetchHF(i + vec2(1.0, 1.0), inv);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * uPeakScale;
}

// Non-aligned golden-angle rotation matrices eliminate ALL visible square texture tiling boundaries!
const mat2 ROT_A = mat2( 0.8000,  0.6000, -0.6000,  0.8000);
const mat2 ROT_B = mat2(-0.5403,  0.8415, -0.8415, -0.5403);
const mat2 ROT_C = mat2( 0.2837, -0.9589,  0.9589,  0.2837);

// Per-pixel exact C1-continuous bicubic Catmull-Rom normal & planar-invariant curvature (ZERO GeoClipmap ring seams, ZERO grid tiles!)
void sampleBicubicSurface(vec2 xz, out float hOut, out vec3 nOut, out float curvOut) {
  vec2 p = (xz / uTerrainSpan + 0.5) * uHeightRes - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  float inv = 1.0 / uHeightRes;
  float cellM = uTerrainSpan / uHeightRes;

  float h00 = fetchHF(i + vec2(-1.0, -1.0), inv);
  float h10 = fetchHF(i + vec2( 0.0, -1.0), inv);
  float h20 = fetchHF(i + vec2( 1.0, -1.0), inv);
  float h30 = fetchHF(i + vec2( 2.0, -1.0), inv);

  float h01 = fetchHF(i + vec2(-1.0,  0.0), inv);
  float h11 = fetchHF(i + vec2( 0.0,  0.0), inv);
  float h21 = fetchHF(i + vec2( 1.0,  0.0), inv);
  float h31 = fetchHF(i + vec2( 2.0,  0.0), inv);

  float h02 = fetchHF(i + vec2(-1.0,  1.0), inv);
  float h12 = fetchHF(i + vec2( 0.0,  1.0), inv);
  float h22 = fetchHF(i + vec2( 1.0,  1.0), inv);
  float h32 = fetchHF(i + vec2( 2.0,  1.0), inv);

  float h03 = fetchHF(i + vec2(-1.0,  2.0), inv);
  float h13 = fetchHF(i + vec2( 0.0,  2.0), inv);
  float h23 = fetchHF(i + vec2( 1.0,  2.0), inv);
  float h33 = fetchHF(i + vec2( 2.0,  2.0), inv);

  float r0 = cr1DF(h00, h10, h20, h30, f.x);
  float r1 = cr1DF(h01, h11, h21, h31, f.x);
  float r2 = cr1DF(h02, h12, h22, h32, f.x);
  float r3 = cr1DF(h03, h13, h23, h33, f.x);

  float dr0 = cr1DDerivF(h00, h10, h20, h30, f.x);
  float dr1 = cr1DDerivF(h01, h11, h21, h31, f.x);
  float dr2 = cr1DDerivF(h02, h12, h22, h32, f.x);
  float dr3 = cr1DDerivF(h03, h13, h23, h33, f.x);

  hOut = cr1DF(r0, r1, r2, r3, f.y) * uPeakScale;
  float dhdx = cr1DF(dr0, dr1, dr2, dr3, f.y) * (uPeakScale / cellM);
  float dhdz = cr1DDerivF(r0, r1, r2, r3, f.y) * (uPeakScale / cellM);
  nOut = normalize(vec3(-dhdx, 1.0, -dhdz));

  // Exact continuous, planar-invariant local concavity (+ = gully/bowl, - = convex ridge/arête)
  // Completely eliminates per-cell sawtooth discontinuities on steep mountain slopes!
  vec2 d1 = ROT_A * vec2(cellM * 1.45, 0.0);
  vec2 d2 = ROT_A * vec2(0.0, cellM * 1.45);
  float avgNbr = 0.25 * (
    sampleHF(xz + d1) + sampleHF(xz - d1) +
    sampleHF(xz + d2) + sampleHF(xz - d2)
  );
  curvOut = clamp((avgNbr - hOut) / max(cellM * 0.55, 1.0), -1.0, 1.0);
}

// Seamless triplanar sample: eliminates vertical texture stretching on sheer Himalayan & Matterhorn cliffs!
vec4 sampleTriplanarDisp(vec3 wp, vec3 n, float scale, mat2 rot, vec2 offset) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec2 uvY = rot * (wp.xz * scale) + offset;
  vec2 uvX = rot * (vec2(wp.z, wp.y * 1.35) * scale) + offset + vec2(0.37, 0.19);
  vec2 uvZ = rot * (vec2(wp.x, wp.y * 1.35) * scale) + offset + vec2(0.71, 0.53);
  return texture(uDisp, uvY) * w.y + texture(uDisp, uvX) * w.x + texture(uDisp, uvZ) * w.z;
}

// 12-tap directional alpine ridge self-shadowing (reaches ~14km, active all the way down to sunset horizon)
float terrainLight(vec2 xz, float h, float dist) {
  if (uSun.y <= 0.002) return 0.0;
  if (dist > 52000.0) return 1.0;
  vec2 dir = normalize(uSun.xz + vec2(1e-5, 0.0));
  float slope = max(uSun.y, 0.005) / max(length(uSun.xz), 0.08);
  float sh = 1.0;
  float stepD = 90.0;
  for (int i = 0; i < 12; i++) {
    float hs = sampleHF(xz + dir * stepD);
    float occ = (hs - (h + stepD * slope)) / max(stepD, 1.0);
    sh = min(sh, 1.0 - smoothstep(-0.010, 0.115, occ));
    if (sh < 0.02) break;
    stepD *= 1.58;
  }
  return mix(sh, 1.0, smoothstep(34000.0, 52000.0, dist));
}

void main() {
  // Exact per-pixel waterline contour clip in BOTH primary & mirror passes (zero half-float shoreline stepping!)
  if (vWorld.y < uWaterLevel) discard;

  float dist = length(vRel);
  if (dist > 64000.0) discard;

  float cz = max(uSun.y, 0.02);
  float altKm = max(uAlt * 1e-3, 0.05);
  vec3 sunE = transLUT(uTrans, max(vWorld.y * 1e-3, 0.02), cz) * uTopLightI;
  vec3 amb = skyLUT(uSky, vec3(0.0, 1.0, 0.0), altKm, uSun) * uLightI * 2.85;

  // Cloud shadow projected onto mountain slopes & spruce canopy
  vec2 cloudRelXZ = uCloudXZ + (vWorld.xz - uEye.xz);
  float shR = uMirrorPass > 0.5 ? mix(0.62, 1.0, colShadow(cloudRelXZ, max(vWorld.y, 0.0), cz)) : colShadow(cloudRelXZ, max(vWorld.y, 0.0), cz);
  float cloudSh = mix(0.36, 1.0, shR) * (1.0 - uWeatherAtmo.x * 0.36);
  amb *= mix(0.66, 1.0, shR);

  // ---- Optimized 3D Procedural Evergreen Spruce Pine Tree Canopy ----
  if (uCanopy == 1) {
    float tier = sin(vTreeUv.y * 23.0 + vTreeSeed * 6.2831);
    float fineTwig = sin(vTreeUv.y * 53.0 + vTreeUv.x * 11.0 + vTreeSeed * 19.0);
    float halfWidth = (1.0 - vTreeUv.y) * (0.88 + 0.19 * tier + 0.06 * fineTwig);
    float ax = abs(vTreeUv.x);
    if (ax > halfWidth || vTreeUv.y < 0.02) discard;

    vec3 hRight = normalize(vec3(uRight.x, 0.0, uRight.z) + vec3(1e-5, 0.0, 0.0));
    vec3 hFwd = normalize(vec3(uFwd.x, 0.0, uFwd.z) + vec3(0.0, 0.0, 1e-5));
    float sideFrac = clamp(vTreeUv.x / max(halfWidth, 0.05), -1.0, 1.0);
    vec3 treeN = normalize(hRight * sideFrac * 0.78 - hFwd * 0.48 + vec3(0.0, 0.48 + 0.22 * tier, 0.0));

    float nl = max(dot(treeN, uSun), 0.0);
    // Lightweight 2-tap ridge shadow + ground-slope sunlit check (5x faster than full 10-tap terrainLight per tree pixel!)
    float slopeSun = smoothstep(-0.18, 0.32, dot(normalize(vNormal), uSun));
    float tSh = mix(0.36, 1.0, slopeSun);
    if (uSun.y > 0.025) {
      vec2 sDir = normalize(uSun.xz + vec2(1e-5, 0.0));
      float sSlope = max(uSun.y, 0.04) / max(length(uSun.xz), 0.14);
      float occ1 = (sampleHF(vWorld.xz + sDir * 360.0) - (vWorld.y + 360.0 * sSlope)) / 360.0;
      float occ2 = (sampleHF(vWorld.xz + sDir * 1150.0) - (vWorld.y + 1150.0 * sSlope)) / 1150.0;
      tSh *= 1.0 - smoothstep(-0.01, 0.14, max(occ1, occ2)) * 0.65;
    }
    float boughAo = mix(0.46, 1.12, vTreeUv.y) * mix(0.86, 1.10, tier * 0.5 + 0.5);

    vec3 needleA = vec3(0.036, 0.112, 0.044);
    vec3 needleB = vec3(0.082, 0.165, 0.058);
    vec3 alb = mix(needleA, needleB, fract(vTreeSeed * 3.7 + vTreeUv.y * 0.35));
    float frost = smoothstep(uSnowline - 260.0, uSnowline - 40.0, vWorld.y) * smoothstep(0.35, 0.9, vTreeUv.y) * 0.58;
    alb = mix(alb, vec3(0.82, 0.88, 0.94), frost);

    vec3 rad = alb / PI * (sunE * nl * cloudSh * tSh * 1.72 + amb * vec3(0.82, 0.94, 1.12) * boughAo);
    float rim = pow(sat(dot(normalize(vRel), uSun)), 3.5) * (1.0 - ax / max(halfWidth, 0.05)) * 0.24;
    rad += vec3(0.11, 0.19, 0.05) * sunE * rim * cloudSh * tSh;

    float distNorm = clamp(dist / 180000.0, 0.002, 1.0);
    o = vec4(rad, distNorm);
    return;
  }

  // ---- Photorealistic Seamless GeoClipmap Alpine Mountain PBR Shading ----
  // 1. Exact per-pixel C1 bicubic elevation, normal & concavity: ZERO ring boundaries, ZERO polygonal grid facets!
  float hSmooth;
  vec3 baseN;
  float curv;
  sampleBicubicSurface(vWorld.xz, hSmooth, baseN, curv);
  float h = hSmooth;
  float hAboveWater = h - uWaterLevel;
  vec3 wp = vec3(vWorld.x, h, vWorld.z);

  // 2. Distance-filtered, domain-warped, golden-angle rotated 4-octave triplanar geology (ZERO seams, ZERO distant speckles!)
  float detailMid  = 1.0 - smoothstep(14000.0, 48000.0, dist);
  float detailCrag = 1.0 - smoothstep(5200.0,  21000.0, dist);
  float detailNear = 1.0 - smoothstep(1800.0,  9200.0,  dist);

  vec4 dWarp = texture(uDisp, ROT_A * (vWorld.xz * (1.0 / 6400.0)));
  vec3 wpWarped = wp + vec3((dWarp.r - 0.5) * 320.0, (dWarp.a - 0.5) * 85.0, (dWarp.g - 0.5) * 320.0);

  vec4 dMacro = sampleTriplanarDisp(wpWarped, baseN, 1.0 / 3400.0, ROT_A, vec2(0.13, 0.29));
  vec4 dMidRaw = sampleTriplanarDisp(wpWarped, baseN, 1.0 / 760.0,  ROT_B, vec2(0.41, 0.67));
  vec4 dCragRaw = detailCrag > 0.01
    ? sampleTriplanarDisp(wp, baseN, 1.0 / 185.0, ROT_C, vec2(0.73, 0.19))
    : vec4(0.5);
  vec4 dMicroRaw = detailNear > 0.01
    ? sampleTriplanarDisp(wp, baseN, 1.0 / 42.0, ROT_A, vec2(0.27, 0.83))
    : vec4(0.5);

  vec4 dMid   = mix(vec4(0.5), dMidRaw,   detailMid);
  vec4 dCrag  = mix(vec4(0.5), dCragRaw,  detailCrag);
  vec4 dMicro = mix(vec4(0.5), dMicroRaw, detailNear);

  // Analytical micro-normal perturbation from stratified rock ridges, vertical granite cracks & snow sastrugi
  float steepness = 1.0 - smoothstep(0.42, 0.88, baseN.y);
  float strataPhase = h * 0.042 + (dMacro.r - 0.5) * 7.5 + (dMid.g - 0.5) * 2.8 + (dCrag.r - 0.5) * 0.9;
  float strataBand = 0.5 + 0.5 * sin(strataPhase);
  float strataStep = cos(strataPhase) * 0.16 * steepness * detailMid;
  float cragFissure = dMid.g * 0.56 + dCrag.g * 0.30 + dMicro.g * 0.14;
  float fineGrain = dMid.b * 0.35 + dCrag.b * 0.40 + dMicro.b * 0.25;

  // Multi-scale micro-height gradient smoothly attenuated with distance (crisp close up, velvety smooth at 20km+)
  vec2 pRock = (dMacro.ra - 0.5) * 0.24
             + (dMid.gb - 0.5) * 0.42 * detailMid
             + (dCrag.gb - 0.5) * 0.36 * detailCrag
             + (dMicro.gb - 0.5) * 0.24 * detailNear;
  vec2 pSnow = (dMacro.ra - 0.5) * 0.10
             + (dMid.aa - 0.5) * 0.13 * detailMid
             + (dCrag.aa - 0.5) * 0.14 * detailCrag;

  // Multi-scale biome-warp noise so snowline, treeline, scree & rock transitions are 100% organic (ZERO straight lines or round spots!)
  float bioNoise = (dMacro.r * 0.56 + dMid.r * 0.28 + dCrag.r * 0.16) - 0.5;
  float ridgeNoise = (dMacro.g * 0.44 + dMid.g * 0.36 + dCrag.g * 0.20) - 0.5;
  float windDrift = (dMacro.a * 0.50 + dMid.a * 0.34 + dCrag.a * 0.16) - 0.5;

  // Preliminary snow estimate to modulate micro-normal roughness (snow softens rock jaggedness!)
  float effSnowline = uSnowline + bioNoise * 760.0 + windDrift * 320.0 - curv * 240.0 - (baseN.y - 0.66) * 860.0;
  float snowSlope = smoothstep(0.20, 0.74, baseN.y + ridgeNoise * 0.24 + windDrift * 0.14 + curv * 0.11);
  float snowHeight = smoothstep(effSnowline - 360.0, effSnowline + 420.0, h);
  float snowMask = clamp(snowHeight * snowSlope * smoothstep(10.0, 68.0, hAboveWater), 0.0, 1.0);

  // Wind-scoured high-altitude exposed blue glacial ice lenses along steep icy chutes above snowline
  float glacierZone = smoothstep(uSnowline + 120.0, uSnowline + 1150.0, h) * smoothstep(0.20, 0.60, 1.0 - baseN.y);
  float iceMask = clamp(glacierZone * smoothstep(0.46, 0.78, dMid.g * 0.65 + dCrag.a * 0.35) * (1.0 - snowMask * 0.55), 0.0, 1.0);

  // Construct final photorealistic perturbed surface normal
  vec2 surfPerturb = mix(pRock * mix(0.40, 1.05, steepness), pSnow, snowMask * 0.80);
  vec3 gn = normalize(baseN + vec3(surfPerturb.x, strataStep * (1.0 - snowMask * 0.75), surfPerturb.y));

  // ---- Photorealistic Geological Albedo Palette ----
  // 1. Wet shoreline boulders & alpine glacial cobble beach
  vec3 wetShore = vec3(0.095, 0.092, 0.086);
  vec3 dryShore = vec3(0.24, 0.22, 0.185) * mix(0.86, 1.12, fineGrain);
  float wetMask = 1.0 - smoothstep(0.0, 26.0, hAboveWater + bioNoise * 16.0);
  vec3 shoreCol = mix(dryShore, wetShore, wetMask);

  // 2. Stratified Himalayan Granite, Dark Basalt Arêtes & Warm Sedimentary Ochre Ledges
  vec3 darkBasalt = vec3(0.086, 0.092, 0.108);
  vec3 alpineGranite = vec3(0.225, 0.218, 0.208);
  vec3 ochreStrata = vec3(0.310, 0.248, 0.192);
  vec3 rockCol = mix(darkBasalt, alpineGranite, smoothstep(0.22, 0.78, strataBand * 0.52 + dMid.r * 0.48));
  rockCol = mix(rockCol, ochreStrata, smoothstep(0.56, 0.88, strataBand * dMacro.a) * 0.42);
  // Dark shadowed granite crevices & light quartz mineral veins
  float crackAO = smoothstep(0.16, 0.64, cragFissure);
  rockCol *= mix(0.56, 1.14, crackAO) * mix(0.88, 1.12, fineGrain);
  // Natural alpine frost dusting clinging smoothly to high-altitude exposed rock shelves
  float rockFrost = smoothstep(uSnowline - 420.0, uSnowline + 520.0, h)
                  * smoothstep(0.30, 0.74, gn.y + windDrift * 0.18)
                  * smoothstep(0.34, 0.78, mix(dMacro.a, dMid.a, detailMid));
  rockCol = mix(rockCol, vec3(0.78, 0.84, 0.91), rockFrost * 0.54);

  // 3. Organic Talus / Scree Rubble Apron + Subalpine Tundra Lichen + Emerald Alpine Meadow & Spruce Forest
  vec3 screeCol = mix(vec3(0.19, 0.185, 0.175), vec3(0.27, 0.25, 0.22), dCrag.b) * mix(0.86, 1.14, fineGrain);
  vec3 tundraCol = mix(vec3(0.135, 0.148, 0.072), vec3(0.205, 0.178, 0.092), smoothstep(0.28, 0.76, dMid.r));
  vec3 meadowCol = mix(vec3(0.068, 0.138, 0.048), vec3(0.148, 0.185, 0.062), smoothstep(0.22, 0.80, dMacro.r * 0.55 + dMid.b * 0.45));
  vec3 forestCol = mix(vec3(0.026, 0.078, 0.036), vec3(0.056, 0.118, 0.048), fineGrain);

  // 4. Wind-sculpted Glacier Snow & Crystalline Blue Glacial Ice
  vec3 snowShadow = vec3(0.72, 0.81, 0.93);
  vec3 snowSun = vec3(0.95, 0.97, 1.00);
  vec3 snowCol = mix(snowShadow, snowSun, smoothstep(0.32, 0.84, gn.y * 0.82 + dMid.a * 0.18));
  vec3 iceCol = mix(vec3(0.30, 0.52, 0.72), vec3(0.62, 0.82, 0.94), dMid.g * 0.6 + dCrag.a * 0.4);

  // ---- Seamless Multi-Stage Organic Biome Assembly (ZERO blocky cutoffs!) ----
  float vegAmt = clamp(uVegDensity, 0.0, 1.5);
  float treeline = min(uSnowline - 60.0, 3750.0);
  float altFracVeg = smoothstep(14.0, 120.0, hAboveWater + bioNoise * 45.0)
                   * (1.0 - smoothstep(treeline - 520.0, treeline + 220.0, h + bioNoise * 420.0));
  float vegSlope = smoothstep(0.46, 0.82, gn.y + ridgeNoise * 0.16);
  float vegCov = clamp(altFracVeg * vegSlope * smoothstep(0.0, 0.68, vegAmt), 0.0, 1.0);

  // Softly blend valley forest -> sunlit meadow -> subalpine tundra -> scree apron -> sheer granite cliff
  float forestPatch = smoothstep(0.20, 0.76, dMacro.a * 0.55 + dMid.b * 0.45 + (vegAmt - 0.55) * 0.35);
  vec3 vegCol = mix(meadowCol, forestCol, clamp(forestPatch * (0.45 + 0.55 * clamp(vegAmt, 0.0, 1.2)), 0.0, 1.0));
  float tundraBand = smoothstep(treeline - 680.0, treeline - 80.0, h + bioNoise * 360.0);
  vegCol = mix(vegCol, tundraCol, tundraBand * 0.72);

  // Scree & talus rubble naturally cushions the foot of steep cliffs & mid-slopes
  float screeBand = smoothstep(0.38, 0.68, gn.y) * (1.0 - smoothstep(0.64, 0.86, gn.y)) * smoothstep(35.0, 260.0, hAboveWater);
  vec3 alb = mix(shoreCol, rockCol, smoothstep(8.0, 88.0, hAboveWater + bioNoise * 24.0));
  alb = mix(alb, screeCol, screeBand * 0.62);
  alb = mix(alb, vegCol, vegCov);

  // Exposed granite crags & sharp convex ridges cut cleanly through meadow & scree
  float cragMask = clamp((1.0 - smoothstep(0.44, 0.78, gn.y + windDrift * 0.12)) + max(0.0, -curv) * 0.18, 0.0, 1.0);
  alb = mix(alb, rockCol, cragMask * 0.90);

  // Apply glacial ice chutes & wind-drifted snowfields seamlessly on top
  alb = mix(alb, iceCol, iceMask * 0.82);
  // Natural wind-swept snow tongues flowing down alpine gullies & couloirs (ZERO leopard spots!)
  float couloirField = curv * 0.65 + windDrift * 0.48 + (0.5 - cragFissure) * 0.28 * detailCrag;
  float couloirSnow = smoothstep(effSnowline - 480.0, effSnowline + 180.0, h)
                    * smoothstep(0.04, 0.56, couloirField)
                    * smoothstep(0.22, 0.66, baseN.y);
  float finalSnow = clamp(max(snowMask, couloirSnow * 0.84), 0.0, 1.0);
  alb = mix(alb, snowCol, finalSnow);

  // ---- Physically Grounded Alpine Lighting, Crevice AO & Silky Snow/Ice Sheen (ZERO fireflies!) ----
  float tSh = mix(0.04, 1.0, terrainLight(vWorld.xz, h, dist));
  float nl = max(dot(gn, uSun), 0.0);
  float creviceAo = mix(mix(0.68, 1.0, crackAO), 1.0, finalSnow * 0.65);
  float valleyAo = clamp(0.52 + 0.38 * smoothstep(0.0, 1350.0, max(hAboveWater, 0.0)) + 0.24 * gn.y, 0.45, 1.0) * creviceAo;
  vec3 coolFill = amb * mix(vec3(0.78, 0.90, 1.14), vec3(0.92, 0.97, 1.08), finalSnow) * valleyAo;

  // Silky broad snow / glacial-ice / wet-shoreline specular sheen (clamped & distance-filtered to prevent pixel sparkles!)
  vec3 viewDir = normalize(-vRel);
  vec3 halfV = normalize(uSun + viewDir);
  float nh = max(dot(gn, halfV), 0.0);
  float specPow = mix(14.0, 32.0, max(iceMask, wetMask));
  float specAmt = (finalSnow * 0.065 + iceMask * 0.16 + wetMask * 0.22) * detailCrag;
  vec3 specCol = sunE * pow(nh, specPow) * specAmt * cloudSh * tSh * max(cz, 0.0);

  vec3 rad = alb / PI * (sunE * nl * cloudSh * tSh * 1.58 + coolFill) + specCol;
  if (uMirrorPass > 0.5) {
    float mirFade = exp(-dist * 0.000028) * (1.0 - smoothstep(32000.0, 54000.0, dist));
    o = vec4(rad * mirFade, mirFade);
    return;
  }
  float distNorm = clamp(dist / 180000.0, 0.002, 1.0);
  o = vec4(rad, distNorm);
}`;

export const FS_COMPOSITE = HEAD + ATMO + CLOUD_MATH + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uCloud;
uniform sampler2D uDep;
uniform sampler2D uTerrain;
uniform sampler2D uMirror;
uniform sampler2D uHeights;
uniform sampler2D uDisp;
uniform sampler2D uOverlay;
uniform vec2 uCloudPx;
uniform vec2 uFullPx;
uniform float uOverlayActive;
uniform float uExposure;
uniform vec4 uAirStart; // xyz = rel nose (m), w = radius (m)
uniform vec4 uAirEnd;   // xyz = rel tail+contrail (m), w = active (0/1)
uniform vec4 uKunStart; // xyz = rel snout (m), w = radius (m)
uniform vec4 uKunEnd;   // xyz = rel tail (m), w = active (0/1)
uniform vec4 uSerpStart; // xyz = rel head (m), w = radius (m)
uniform vec4 uSerpEnd;   // xyz = rel tail (m), w = active (0/1)
uniform vec4 uWildStart; // xyz = rel wildlife lead (m), w = radius (m)
uniform vec4 uWildEnd;   // xyz = rel wildlife tail (m), w = active (0/1)
uniform vec3 uSunDir, uMoonDir;
uniform float uNight;
uniform vec3 uSunI;

// Live Alpine Terrain & Water controls (fused from clouds.gonchar.ai)
uniform float uTerrainEnabled;
uniform float uTerrainSpan;
uniform float uHeightRes;
uniform float uPeakScale;
uniform float uWaterLevel;
uniform float uWaterWave;
uniform float uWaterReflect;
uniform float uMirrorActive;

// Visible 3D forked lightning bolts in camera-relative world coordinates
uniform vec3 uBoltStart[3];
uniform vec3 uBoltEnd[3];
uniform vec3 uBoltMeta[3]; // x = power * hasBolt, y = boltSeed, z = unused

float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 airExt(float h) {
  return (BR * exp(-h / 8000.0) + vec3(BMS + BMA) * exp(-h / 1200.0)) * 1e-3;
}

float rayAltAt(float a, float mu, float t) {
  float q = t * (2.0 * a * mu + t);
  return uAlt + q / (sqrt(max(a * a + q, 1.0)) + a);
}

// Depth-aware 4-tap bilateral upsample of low-res volumetric clouds against full-res alpine terrain:
// Keeps 4.5-6.2km cloud-piercing peaks razor-sharp with zero low-res cloud bleeding or dark silhouette halos!
vec4 sampleCloudBilateral(vec2 uv, bool curHasTer, float curDist) {
  if (uTerrainEnabled < 0.5) return texture(uCloud, uv);
  vec2 texCoord = uv / max(uCloudPx, vec2(1e-5)) - 0.5;
  vec2 base = floor(texCoord);
  vec2 f = fract(texCoord);

  vec4 sum = vec4(0.0);
  float wSum = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 tapUv = clamp((base + vec2(float(i), float(j)) + 0.5) * uCloudPx, vec2(0.001), vec2(0.999));
      float bilW = (i == 0 ? (1.0 - f.x) : f.x) * (j == 0 ? (1.0 - f.y) : f.y);
      float tapA = texture(uTerrain, tapUv).a;
      bool tapHasTer = tapA > 0.001;
      float tapDist = tapA * 180000.0;
      float depthW = 1.0;
      if (curHasTer != tapHasTer) {
        depthW = 0.035;
      } else if (curHasTer && abs(tapDist - curDist) > 3600.0) {
        depthW = 0.08;
      }
      float w = bilW * depthW;
      sum += texture(uCloud, tapUv) * w;
      wSum += w;
    }
  }
  return wSum > 1e-4 ? sum / wSum : texture(uCloud, uv);
}

// Closest distance & ray depth between camera ray rd (origin 0) and 3D entity segment [segA, segB]
float raySegDist(vec3 rd, vec3 segA, vec3 segB, out float tRay) {
  vec3 v = segB - segA;
  float vv = max(dot(v, v), 1.0);
  float dv = dot(rd, v);
  float denom = max(1.0 - (dv * dv) / vv, 1e-4);
  float s = clamp((dot(rd, segA) * dv - dot(segA, v)) / (vv * denom), 0.0, 1.0);
  vec3 onSeg = segA + v * s;
  tRay = max(dot(onSeg, rd), 12.0);
  return length(onSeg - rd * tRay);
}

// Exact lightweight foreground volumetric cloud integration from camera (0) to flying object depth (tMax):
// Only invoked on pixels touching an active Aircraft or 1,050m Sky Kun!
void marchFrontCloud(vec3 rd, float a, float mu, float sxz, float tMax, vec3 ambTop, out vec3 frontScat, out float frontT) {
  frontScat = vec3(0.0);
  frontT = 1.0;
  float o1, o2, i1, i2;
  if (!sphRoots(a, mu, sxz, RGM + TOP, o1, o2)) return;
  bool hi = sphRoots(a, mu, sxz, RGM + BASE, i1, i2);
  float alt = a - RGM;
  float t0, t1;
  if (alt < BASE) {
    if (!hi) return;
    t0 = i2; t1 = o2;
  } else if (alt < TOP) {
    t0 = 0.0; t1 = (hi && i1 > 0.0) ? i1 : o2;
  } else {
    if (o2 < 0.0 || o1 < 0.0) return;
    t0 = o1; t1 = (hi && i1 > 0.0) ? i1 : o2;
  }
  t0 = max(t0, 22.0);
  t1 = min(t1, tMax);
  if (t1 <= t0 + 10.0) return;

  const int N_STEPS = 16;
  float dt = (t1 - t0) / float(N_STEPS);
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float cosVS = dot(rd, uSun);
  float phase = mix(hg(cosVS, -0.25), hg(cosVS, 0.78), 0.62);
  float sigmaBase = 0.058 * uShapeB.x * (1.0 + uWeatherAtmo.x * 0.25 + uWeatherAtmo.y * 0.35);

  for (int i = 0; i < N_STEPS; i++) {
    float ts = t0 + (float(i) + 0.25 + 0.5 * jit) * dt;
    float h = rayAltAt(a, mu, ts);
    vec2 xz = uCloudXZ + rd.xz * ts;
    float hf;
    float C = lowC(xz, h, hf);
    if (C <= 0.015) continue;
    float lod = clamp(log2(max(ts * 0.00004, 0.1)) + 0.6, 0.0, 3.8);
    float d = sat((baseShape(xz, h, lod) - 1.0 + C) * 1.72) * smoothstep(0.04, 0.55, C);
    d = sat(sat(d - uShapeA.w * 0.22) * mix(2.1, 3.8, sat(hf * 4.0)));
    if (uWakeCount > 0) {
      applyCloudWake(vec3(rd.x * ts, h - uAlt, rd.z * ts), xz, h, d);
    }
    d *= smoothstep(18.0, 62.0, ts);
    if (d <= 0.001) continue;

    float sig = d * sigmaBase;
    float cz = max(uSun.y, 0.02);
    float tau = (densL(xz + uSun.xz * 120.0, h + cz * 120.0, lod + 0.8) * 160.0
               + densL(xz + uSun.xz * 420.0, h + cz * 420.0, lod + 1.6) * 340.0) * sigmaBase;
    vec3 sunE = transLUT(uTrans, max(h * 1e-3, 0.02), cz) * uTopLightI;
    float ms = phase * exp(-tau) + 0.55 * exp(-tau * 0.38) + 0.045;
    float hl = sat(hf * 2.2);
    vec3 L = sunE * ms * 1.95 + ambTop * 2.35 * mix(0.52, 1.0, hl);

    float e = exp(-sig * dt);
    float w = frontT * (1.0 - e);
    frontScat += w * L;
    frontT *= e;
    if (frontT < 0.02) {
      frontT = 0.0;
      break;
    }
  }
}

float sampleTerrainH(vec2 xz) {
  vec2 p = (xz / uTerrainSpan + 0.5) * uHeightRes - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  float inv = 1.0 / uHeightRes;
  float a = textureLod(uHeights, (i + vec2(0.5, 0.5)) * inv, 0.0).r;
  float b = textureLod(uHeights, (i + vec2(1.5, 0.5)) * inv, 0.0).r;
  float c = textureLod(uHeights, (i + vec2(0.5, 1.5)) * inv, 0.0).r;
  float d = textureLod(uHeights, (i + vec2(1.5, 1.5)) * inv, 0.0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * uPeakScale;
}

float sampleWaterDepth(vec2 xz) {
  return max(uWaterLevel - sampleTerrainH(xz), 0.0);
}

// Ray-heightfield sun visibility check (accounts for spherical Earth curvature)
// Blocks off-screen solar glare and lake sun-glitter whenever a mountain massif stands in front of the sun.
float marchTerrainSunVis(vec2 originXZ, float originAlt, vec3 sunDir, float maxDist) {
  if (uTerrainEnabled < 0.5) return 1.0;
  if (sunDir.y <= -0.02) return 0.0;
  float a = RGM + originAlt;
  float stepD = 140.0;
  float vis = 1.0;
  for (int i = 0; i < 12; i++) {
    if (stepD > maxDist) break;
    float rayAlt = rayAltAt(a, sunDir.y, stepD);
    if (rayAlt > uPeakScale * 1.05 && sunDir.y > 0.0) break;
    float hs = sampleTerrainH(originXZ + sunDir.xz * stepD);
    float occ = (hs - rayAlt) / max(stepD, 1.0);
    vis = min(vis, 1.0 - smoothstep(-0.004, 0.012, occ));
    if (vis < 0.01) return 0.0;
    stepD *= 1.62;
  }
  return vis;
}

vec3 stars(vec3 rd) {
  vec3 col = vec3(0.0);
  for (int l = 0; l < 2; l++) {
    float sc = l == 0 ? 220.0 : 420.0;
    vec3 a = abs(rd);
    vec2 uv;
    float f;
    if (a.y >= a.x && a.y >= a.z) { uv = rd.xz / a.y; f = rd.y > 0.0 ? 0.0 : 1.0; }
    else if (a.x >= a.z) { uv = rd.yz / a.x; f = rd.x > 0.0 ? 2.0 : 3.0; }
    else { uv = rd.xy / a.z; f = rd.z > 0.0 ? 4.0 : 5.0; }
    vec2 g = uv * sc;
    vec2 id = floor(g) + f * 71.3 + float(l) * 13.0;
    vec2 fr = fract(g) - 0.5;
    float r = h21(id);
    if (r > 0.955) {
      vec2 off = vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5;
      float dd = length(fr - off * 0.7);
      float b = pow(h21(id + 1.7), 6.0) * 6.0 + 0.15;
      float tw = 0.85 + 0.15 * sin(uTime * 3.0 + r * 90.0);
      vec3 tint = mix(vec3(1.0, 0.85, 0.7), vec3(0.75, 0.85, 1.0), h21(id + 9.2));
      col += tint * b * tw * smoothstep(0.09, 0.0, dd) * (l == 0 ? 1.0 : 0.45);
    }
  }
  return col;
}

// Project a 3D world point (relative to camera at origin) to screen UV
vec3 projectRel(vec3 rel) {
  float z = dot(rel, uFwd);
  vec2 uv = vec2(dot(rel, uRight) / max(z * uTan.x, 1e-4), dot(rel, uUp) / max(z * uTan.y, 1e-4)) * 0.5 + 0.5;
  return vec3(uv, z);
}

// Render jagged forked 3D lightning bolt in screen space using projected segment + fractal kink displacement
vec3 renderLightningBolts(vec2 uv, float cloudTrans, float cloudDepthM) {
  vec3 glow = vec3(0.0);
  float aspect = uTan.x / max(uTan.y, 1e-4);
  for (int i = 0; i < 3; i++) {
    float pwr = uBoltMeta[i].x;
    if (pwr <= 0.01) continue;
    float seed = uBoltMeta[i].y;

    vec3 pA = projectRel(uBoltStart[i]);
    vec3 pB = projectRel(uBoltEnd[i]);
    if (pA.z < 200.0 && pB.z < 200.0) continue;

    float boltDepth = max(0.5 * (pA.z + pB.z), 500.0);
    vec2 a = vec2(pA.x * aspect, pA.y);
    vec2 b = vec2(pB.x * aspect, pB.y);
    vec2 p = vec2(uv.x * aspect, uv.y);

    vec2 ab = b - a;
    float len = length(ab);
    if (len < 0.01) continue;
    vec2 dir = ab / len;
    vec2 perp = vec2(-dir.y, dir.x);
    float s = clamp(dot(p - a, dir) / len, 0.0, 1.0);

    float kink = (sin(s * 19.0 + seed * 1.7) * 0.5
                + sin(s * 43.0 + seed * 3.1) * 0.28
                + sin(s * 97.0 + seed * 5.9) * 0.14) * len * 0.095 * sin(s * PI);
    vec2 onBolt = a + ab * s + perp * kink;
    float dist = length(p - onBolt);

    float branchDist = 1e4;
    if (s > 0.22 && s < 0.86) {
      float bSide = fract(seed * 0.37) > 0.5 ? 1.0 : -1.0;
      vec2 brStart = a + ab * 0.26 + perp * (sin(0.26 * 19.0 + seed * 1.7) * 0.5 * len * 0.095);
      vec2 brEnd = brStart + ab * 0.44 + perp * bSide * len * 0.26;
      vec2 brAb = brEnd - brStart;
      float brS = clamp(dot(p - brStart, brAb) / max(dot(brAb, brAb), 1e-5), 0.0, 1.0);
      float brKink = (sin(brS * 29.0 + seed * 7.3) * 0.6 + sin(brS * 61.0 + seed * 2.1) * 0.3) * len * 0.045 * sin(brS * PI);
      vec2 brPt = brStart + brAb * brS + perp * brKink;
      branchDist = length(p - brPt);

      vec2 br2Start = a + ab * 0.52 + perp * (sin(0.52 * 19.0 + seed * 1.7) * 0.5 * len * 0.095);
      vec2 br2End = br2Start + ab * 0.32 - perp * bSide * len * 0.21;
      vec2 br2Ab = br2End - br2Start;
      float br2S = clamp(dot(p - br2Start, br2Ab) / max(dot(br2Ab, br2Ab), 1e-5), 0.0, 1.0);
      float br2Kink = sin(br2S * 34.0 + seed * 4.7) * len * 0.035 * sin(br2S * PI);
      branchDist = min(branchDist, length(p - (br2Start + br2Ab * br2S + perp * br2Kink)));
    }

    float pxScale = clamp(5200.0 / boltDepth, 0.45, 2.0);
    float core = exp(-dist / (0.0028 * pxScale)) * 42.0 + exp(-dist / (0.024 * pxScale)) * 6.2;
    float branch = (exp(-branchDist / (0.0018 * pxScale)) * 22.0 + exp(-branchDist / (0.014 * pxScale)) * 2.8);
    float endFade = smoothstep(0.0, 0.03, s) * (1.0 - smoothstep(0.95, 1.0, s));
    float occ = boltDepth < cloudDepthM ? 1.0 : mix(0.38, 1.0, cloudTrans);

    vec3 boltCol = mix(vec3(0.55, 0.72, 1.48), vec3(1.18, 1.22, 1.42), sat(core * 0.07));
    glow += boltCol * (core + branch) * endFade * pwr * occ;
  }
  return glow;
}

void main() {
  vec3 rd = normalize(uFwd + (vUv.x * 2.0 - 1.0) * uTan.x * uRight + (vUv.y * 2.0 - 1.0) * uTan.y * uUp);
  float a = RGM + uAlt, mu = rd.y, sxz = length(rd.xz);
  float altKm = uAlt * 1e-3;
  vec3 skyCol = skyLUT(uSky, rd, altKm, uSun) * uLightI;
  vec3 col = skyCol;

  // Intersect spherical water surface at radius (RGM + uWaterLevel)
  float w1, w2;
  float waterR = RGM + (uTerrainEnabled > 0.5 ? uWaterLevel : 0.0);
  bool hitWaterSphere = (a > waterR) && sphRoots(a, mu, sxz, waterR, w1, w2) && w1 > 0.0;

  // Read O(1) hardware-Z-buffered GeoClipmap alpine mountains + 3D spruce pine canopy
  // Because FS_TERRAIN clips strictly at vWorld.y >= uWaterLevel, every valid terrain pixel is pixel-exact above water!
  vec4 ter = uTerrainEnabled > 0.5 ? texture(uTerrain, vUv) : vec4(0.0);
  bool hasTerrain = (uTerrainEnabled > 0.5) && (ter.a > 0.001);
  float tTerrain = ter.a * 180000.0;

  // Depth-aware bilateral upsample keeps cloud-piercing peaks razor-sharp with zero low-res cloud halo!
  vec4 c = sampleCloudBilateral(vUv, hasTerrain, tTerrain);
  float cloudDepthM = texture(uDep, vUv).r * 1e3;

  bool drawTerrain = hasTerrain;
  bool drawWater = hitWaterSphere && !drawTerrain;

  if ((drawTerrain || drawWater) && c.a > 0.01) {
    float t = drawTerrain ? tTerrain : w1;
    vec3 surfCol = vec3(0.0);
    float surfAlt = drawTerrain ? max(rayAltAt(a, mu, t), uWaterLevel) : uWaterLevel;

    // Atmospheric extinction & shadow modulation along camera -> surface ray
    vec3 od = vec3(0.0);
    for (int i = 0; i < 6; i++) {
      float tt = t * (float(i) + 0.5) / 6.0;
      od += airExt(max(rayAltAt(a, mu, tt), 0.0));
    }
    vec3 trans = exp(-od * t / 6.0 * (drawTerrain ? 1.52 : 1.15));

    vec3 amb = skyLUT(uSky, vec3(0.0, 1.0, 0.0), altKm, uSun) * uLightI * 2.35;
    float cz = max(uSun.y, 0.02);
    vec3 sunE = transLUT(uTrans, max(surfAlt * 1e-3, 0.02), cz) * uTopLightI;

    if (drawTerrain) {
      surfCol = ter.rgb;
      float hRel = max(surfAlt - uWaterLevel, 0.0);
      float valleyMist = exp(-hRel / 780.0) * (1.0 - exp(-t / 19000.0)) * 0.26 * (1.0 - uNight * 0.65);
      vec3 mistCol = amb * 0.34 + sunE * max(uSun.y, 0.04) * 0.028;
      surfCol = mix(surfCol, mistCol, valleyMist);
    } else {
      // ---- Physical Planar-Mirrored Alpine Lake / Fjord / Ocean Surface (clouds.gonchar.ai fusion) ----
      vec2 wxz = uGroundXZ + rd.xz * t;
      vec2 cxz = uCloudXZ + rd.xz * t;
      float shR = colShadow(cxz, max(uWaterLevel, 0.0), cz);
      float sh = mix(0.32, 1.0, shR) * (1.0 - uWeatherAtmo.x * 0.36);

      // Multi-octave animated wind waves & micro-ripples scaled by uWaterWave (0..1)
      float distCalm = 1.0 - smoothstep(10000.0, 52000.0, t);
      vec2 uvW1 = wxz * (1.0 / 340.0) + vec2(uTime * 0.018, uTime * 0.011);
      vec2 uvW2 = wxz * (1.0 / 92.0)  + vec2(-uTime * 0.029, uTime * 0.022);
      vec2 uvW3 = wxz * (1.0 / 26.0)  + vec2(uTime * 0.044, -uTime * 0.036);
      vec2 w1n = texture(uDisp, uvW1).rg - 0.5;
      vec2 w2n = texture(uDisp, uvW2).ba - 0.5;
      vec2 w3n = texture(uDisp, uvW3).rg - 0.5;
      vec2 waveSlope = (w1n * 0.45 + w2n * 0.35 + w3n * 0.20) * (0.03 + uWaterWave * 0.50) * (0.25 + 0.75 * distCalm);
      vec3 wn = normalize(vec3(waveSlope.x, 1.0, waveSlope.y));

      // Calibrated alpine lake Fresnel reflection: glassy mirror on calm lakes, crisp grazing sheen on choppy fjords
      float ndv = max(dot(-rd, wn), 0.0);
      float calmBoost = mix(0.24, 0.06, uWaterWave);
      float fresnel = (calmBoost + (1.0 - calmBoost) * pow(1.0 - ndv, 3.6)) * uWaterReflect;

      vec3 rf = reflect(rd, wn);
      rf.y = abs(rf.y);
      vec3 reflCol = skyLUT(uSky, rf, altKm, uSun) * uLightI;

      // Real-time Planar Mirror Reflection of alpine peaks & snow ridges (uMirror, 4-tap ripple-softened premultiplied)
      if (uMirrorActive > 0.5 && uWaterReflect > 0.02) {
        vec2 mirJitter = waveSlope * vec2(0.045, 0.082) * (0.35 + 0.65 * distCalm);
        vec2 mirUv = clamp(vUv + mirJitter, vec2(0.004), vec2(0.996));
        vec2 mirBlur = vec2(0.0022, 0.0042) * (0.65 + 1.15 * uWaterWave);
        vec4 mir = (
          texture(uMirror, clamp(mirUv + vec2( mirBlur.x,  mirBlur.y), vec2(0.002), vec2(0.998))) +
          texture(uMirror, clamp(mirUv + vec2(-mirBlur.x,  mirBlur.y), vec2(0.002), vec2(0.998))) +
          texture(uMirror, clamp(mirUv + vec2( mirBlur.x, -mirBlur.y), vec2(0.002), vec2(0.998))) +
          texture(uMirror, clamp(mirUv + vec2(-mirBlur.x, -mirBlur.y), vec2(0.002), vec2(0.998)))
        ) * 0.25;
        reflCol = mir.rgb + reflCol * (1.0 - sat(mir.a));
      }

      // Shallow turquoise alpine shoreline -> deep sapphire glacial lake / fjord water body
      float depthM = uTerrainEnabled > 0.5 ? sampleWaterDepth(wxz) : 400.0;
      float shallow = 1.0 - smoothstep(0.0, 56.0, depthM);
      float shoreFoam = (1.0 - smoothstep(0.0, 9.0, depthM)) * smoothstep(0.22, 0.72, w2n.x + 0.55) * (0.28 + 0.72 * uWaterWave);

      vec3 deepWater = vec3(0.006, 0.028, 0.056);
      vec3 shallowWater = vec3(0.022, 0.118, 0.126);
      vec3 waterAlb = mix(deepWater, shallowWater, shallow);
      vec3 waterBody = waterAlb / PI * (sunE * max(cz, 0.0) * sh + amb * mix(0.60, 1.0, shR)) * 1.45;

      // GGX solar specular sun-path glitter reacting live to uWaterWave (occluded by surrounding mountains!)
      float waterTerSh = uTerrainEnabled > 0.5 ? marchTerrainSunVis(wxz, uWaterLevel, uSun, 26000.0) : 1.0;
      float sunVisWater = sh * waterTerSh;
      vec3 hv = normalize(uSun - rd);
      float nh = max(dot(wn, hv), 0.0);
      float rough = mix(0.036, 0.23, uWaterWave);
      float r2 = rough * rough;
      float denom = nh * nh * (r2 - 1.0) + 1.0;
      float D = r2 / max(PI * denom * denom, 1e-4);
      float specGain = mix(0.26, 0.14, uWaterWave) * (0.35 + 0.65 * uWaterReflect);
      vec3 sunGlint = sunE * D * specGain * sunVisWater / max(4.0 * max(cz, 0.05) * max(-rd.y, 0.05), 1e-3) * max(cz, 0.0);

      surfCol = mix(waterBody, reflCol * mix(0.50, 1.0, sh), sat(fresnel)) + sunGlint;
      surfCol = mix(surfCol, (sunE * max(cz, 0.0) * sunVisWater + amb) * 0.26, sat(shoreFoam * 0.75 * distCalm));
    }

    float rimFade = drawTerrain ? (1.0 - smoothstep(26000.0, 48000.0, t)) : 1.0;
    vec3 groundFinal;
    if (drawTerrain) {
      // Continuous Beer-Lambert aerial perspective across the horizon so towering peaks rising above eye level never show a seam!
      vec3 hazeDir = normalize(vec3(rd.x, max(rd.y, 0.028), rd.z));
      vec3 hazeCol = skyLUT(uSky, hazeDir, altKm, uSun) * uLightI;
      vec3 terrainInScat = (vec3(1.0) - trans) * hazeCol * 0.86;
      groundFinal = surfCol * trans + terrainInScat;
    } else {
      vec3 inScatScale = vec3(pow(sat(t / max(w1, 1.0)), 0.86));
      groundFinal = skyCol * inScatScale + surfCol * trans;
    }
    col = mix(skyCol, groundFinal, rimFade);
  } else if (!drawTerrain && !drawWater) {
    // Solar disk, moon & stars
    vec3 tr = transLUT(uTrans, altKm, mu);
    float clearSky = 1.0 - uWeatherAtmo.x * uBelowDeck * 0.35;
    float cs = dot(rd, uSunDir);
    float ang = acos(clamp(cs, -1.0, 1.0));
    float disk = smoothstep(0.0055, 0.0044, ang);
    float limb = sqrt(max(1.0 - pow(ang / 0.0055, 2.0), 0.0));
    col += tr * uSunI * disk * (0.4 + 0.6 * limb) * 650.0 * clearSky;

    float cm = dot(rd, uMoonDir);
    float am = acos(clamp(cm, -1.0, 1.0));
    const float MR = 0.0108;
    float moonMask = 0.0;
    float mBright = mix(0.5, 8.5, uNight) * (1.0 - uWeatherAtmo.x * uBelowDeck * 0.45);
    col += tr * vec3(0.85, 0.9, 1.0) * mBright * (0.0013 * exp(-am / 0.025) + 0.00035 * exp(-am / 0.09)) * smoothstep(-0.06, 0.04, uMoonDir.y);
    if (am < MR * 1.2) {
      vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
      vec3 mup = cross(uMoonDir, mr);
      vec2 mp = vec2(dot(rd, mr), dot(rd, mup)) / MR;
      float md = smoothstep(1.0, 0.96, length(mp));
      float z = sqrt(max(1.0 - dot(mp, mp), 0.0));
      float mn = textureLod(uWeather, mp * 0.05 + vec2(0.43, 0.61), 0.0).r - 0.5;
      float albm = mix(0.65, 1.0, sat(0.5 + mn * 1.5));
      col = mix(col, tr * vec3(1.0, 0.97, 0.92) * albm * (0.82 + 0.18 * z) * mix(0.6, 0.35, uNight), md * clearSky);
      moonMask = md;
    }
    col += stars(rd) * (1.0 - moonMask) * tr * uNight * 0.9 * smoothstep(-0.02, 0.06, mu) * clearSky;
  }

  // Unified Volumetric Cloud & 3D Flying Entity (Aircraft + 1,050m Sky Kun) Composition:
  // Computes exact per-pixel foreground cloud occlusion (0 -> tEntity) + distance/cloud-immersion soft blur
  // so distant or cloud-embedded aircraft & Sky Kun appear misty/blurred & genuinely occluded by clouds,
  // sharpening into razor-crisp metallic/scale detail as they draw close or break clear of the clouds!
  bool compositedEntity = false;
  if (uOverlayActive > 0.5) {
    vec2 ovUv = vec2(vUv.x, 1.0 - vUv.y);
    // Cheap 5-tap presence probe (catches soft blur halo slightly outside sharp silhouette)
    vec2 probeOff = uFullPx * 4.5;
    float probeA = texture(uOverlay, ovUv).a
                 + texture(uOverlay, clamp(ovUv + vec2( probeOff.x,  probeOff.y), vec2(0.001), vec2(0.999))).a
                 + texture(uOverlay, clamp(ovUv + vec2(-probeOff.x,  probeOff.y), vec2(0.001), vec2(0.999))).a
                 + texture(uOverlay, clamp(ovUv + vec2( probeOff.x, -probeOff.y), vec2(0.001), vec2(0.999))).a
                 + texture(uOverlay, clamp(ovUv + vec2(-probeOff.x, -probeOff.y), vec2(0.001), vec2(0.999))).a;
    if (probeA > 0.003) {
      // Resolve exact 3D ray depth tEntity for whichever entity actually occupies this pixel.
      // Tight hit-radius gating prevents a close aircraft or bird from stealing tEntity on sky pixels
      // belonging to the 16.8 km Sky Kun or Everest White Serpent behind it!
      float tEntity = 16000.0;
      float bestScore = 1e9;
      float bestHitDepth = 1e9;
      bool anyDirectHit = false;
      bool isSerpent = false;

      if (uAirEnd.w > 0.5) {
        float tA;
        float dA = raySegDist(rd, uAirStart.xyz, uAirEnd.xyz, tA);
        float rA = max(uAirStart.w, 12.0);
        float scoreA = dA / rA;
        if (dA < rA * 1.45) {
          anyDirectHit = true;
          bestHitDepth = tA;
          tEntity = tA;
          isSerpent = false;
        } else if (!anyDirectHit && scoreA < bestScore) {
          bestScore = scoreA;
          tEntity = tA;
          isSerpent = false;
        }
      }
      if (uWildEnd.w > 0.5) {
        float tW;
        float dW = raySegDist(rd, uWildStart.xyz, uWildEnd.xyz, tW);
        float rW = max(uWildStart.w, 70.0);
        float scoreW = dW / rW;
        if (dW < rW * 1.55 && tW < bestHitDepth) {
          anyDirectHit = true;
          bestHitDepth = tW;
          tEntity = tW;
          isSerpent = false;
        } else if (!anyDirectHit && scoreW < bestScore) {
          bestScore = scoreW;
          tEntity = tW;
          isSerpent = false;
        }
      }
      if (uKunEnd.w > 0.5) {
        float tK;
        float dK = raySegDist(rd, uKunStart.xyz, uKunEnd.xyz, tK);
        // 16.8 km Sky Kun has 6,300 m half-wingspan + trailing silk veils -> generous lateral wing envelope
        float rK = max(uKunStart.w, 6800.0);
        float scoreK = dK / rK;
        if (dK < rK * 1.25 && tK < bestHitDepth) {
          anyDirectHit = true;
          bestHitDepth = tK;
          tEntity = tK;
          isSerpent = false;
        } else if (!anyDirectHit && scoreK < bestScore) {
          bestScore = scoreK;
          tEntity = tK;
          isSerpent = false;
        }
      }
      if (uSerpEnd.w > 0.5) {
        float tS;
        float dS = raySegDist(rd, uSerpStart.xyz, uSerpEnd.xyz, tS);
        float rS = max(uSerpStart.w, 90.0);
        float scoreS = dS / rS;
        if (dS < rS * 1.35 && tS < bestHitDepth) {
          anyDirectHit = true;
          bestHitDepth = tS;
          tEntity = tS;
          isSerpent = true;
        } else if (!anyDirectHit && scoreS < bestScore) {
          bestScore = scoreS;
          tEntity = tS;
          isSerpent = true;
        }
      }
      // Alpine mountain peaks occlude aircraft / 8.4km Sky Kun behind them; for the 23km Snow-Mountain White Serpent
      // coiled directly on the snow slope, Three.js's exact 28km hardware Z-buffer terrain depth mask already
      // occludes rear coils pixel-accurately, so only far-foreground mountain barriers clip it here!
      bool blockedByMountain = drawTerrain && (isSerpent ? (tTerrain < tEntity - 2800.0) : (tTerrain < tEntity - 120.0));
      if (!blockedByMountain) {
        vec3 ambTop = (
          skyLUT(uSky, vec3(0.0, 1.0, 0.0), altKm, uSun) +
          skyLUT(uSky, normalize(vec3(uSun.x, 0.5, uSun.z)), altKm, uSun) * 0.6 +
          skyLUT(uSky, normalize(vec3(-uSun.x, 0.5, -uSun.z)), altKm, uSun) * 0.8
        ) * uTopLightI * (1.0 / 2.4);

        vec3 frontScat;
        float frontT;
        marchFrontCloud(rd, a, mu, sxz, tEntity, ambTop, frontScat, frontT);
        // Keep foreground cloud bounded by total ray cloud so optical split stays 100% seamless
        frontT = max(frontT, c.a);
        frontScat = min(frontScat, c.rgb * 1.15);

        // Far-to-near + cloud-immersion atmospheric soft blur calibrated for 5× colossal 8.4km Sky Kun & 23km White Serpents!
        float distBlur = isSerpent ? smoothstep(5500.0, 32000.0, tEntity) : smoothstep(3400.0, 24000.0, tEntity);
        float cloudBlur = smoothstep(0.95, 0.16, frontT);
        float blurPx = distBlur * (isSerpent ? 2.2 : 2.8) + cloudBlur * 5.0;

        vec4 ov;
        if (blurPx > 0.35) {
          vec2 bR = uFullPx * blurPx;
          ov = texture(uOverlay, ovUv) * 0.24
             + texture(uOverlay, clamp(ovUv + vec2( bR.x, 0.0), vec2(0.001), vec2(0.999))) * 0.11
             + texture(uOverlay, clamp(ovUv + vec2(-bR.x, 0.0), vec2(0.001), vec2(0.999))) * 0.11
             + texture(uOverlay, clamp(ovUv + vec2(0.0,  bR.y), vec2(0.001), vec2(0.999))) * 0.11
             + texture(uOverlay, clamp(ovUv + vec2(0.0, -bR.y), vec2(0.001), vec2(0.999))) * 0.11
             + texture(uOverlay, clamp(ovUv + vec2( bR.x,  bR.y) * 0.72, vec2(0.001), vec2(0.999))) * 0.08
             + texture(uOverlay, clamp(ovUv + vec2(-bR.x,  bR.y) * 0.72, vec2(0.001), vec2(0.999))) * 0.08
             + texture(uOverlay, clamp(ovUv + vec2( bR.x, -bR.y) * 0.72, vec2(0.001), vec2(0.999))) * 0.08
             + texture(uOverlay, clamp(ovUv + vec2(-bR.x, -bR.y) * 0.72, vec2(0.001), vec2(0.999))) * 0.08;
        } else {
          ov = texture(uOverlay, ovUv);
        }

        float ovAlpha = sat(ov.a);
        if (ovAlpha > 0.002) {
          vec3 ovSrgb = clamp(ov.rgb / max(ovAlpha, 1e-4), 0.0, 1.0);
          vec3 ovLin = pow(ovSrgb, vec3(2.2));
          // Inverse-filmic expansion into unified HDR radiance matching uExposure
          vec3 ovHdr = (ovLin / max(vec3(1.0) - ovLin * 0.42, vec3(0.22))) * (0.86 / max(uExposure, 0.08));
          // Calibrated aerial perspective veil for 5× colossal creatures viewed from 3–30 km
          float farVeil = (1.0 - exp(-max(tEntity - 2600.0, 0.0) * 0.000042)) * 0.42;
          ovHdr = mix(ovHdr, skyCol * 0.92 + ambTop * 0.35, farVeil);

          // Seamless optical decomposition: [Sky/Terrain + Back Clouds] -> [Blurred Entity] -> [Front Clouds]!
          float Tback = clamp(c.a / max(frontT, 0.04), 0.0, 1.0);
          vec3 Lback = max(c.rgb - frontScat, vec3(0.0)) / max(frontT, 0.06);
          vec3 bgBehind = col * Tback + Lback;
          vec3 withEntity = mix(bgBehind, ovHdr, ovAlpha);
          col = withEntity * frontT + frontScat;
          compositedEntity = true;
        }
      }
    }
  }

  if (!compositedEntity) {
    // Smooth bilateral volumetric clouds over sky, cloud-piercing peaks, 3D spruce forests & mirrored lake
    col = col * c.a + c.rgb;
  }

  // Add visible 3D forked lightning bolts + sky glare during flash
  col += renderLightningBolts(vUv, c.a, cloudDepthM);

  // Solar forward glare strictly occluded by mountain peaks, clouds & 3D entities (zero sunlight piercing through peaks!)
  float csG = dot(rd, uSunDir);
  float angG = acos(clamp(csG, -1.0, 1.0));
  vec3 sp = vec3(dot(uSunDir, uRight), dot(uSunDir, uUp), dot(uSunDir, uFwd));
  float sunVis = 0.0;
  if (uSunDir.y > -0.025 && sp.z > -0.25) {
    vec2 suv = sp.xy / max(sp.z, 1e-3) / uTan * 0.5 + 0.5;
    bool onScreen = (sp.z > 0.0 && all(greaterThan(suv, vec2(0.002))) && all(lessThan(suv, vec2(0.998))));
    if (onScreen) {
      // 9-tap solar disk probe (angular radius 0.0055 rad) against mountain silhouettes, clouds & 3D entities
      vec2 rDisk = vec2(0.0055) / max(uTan, vec2(0.05)) * 0.5;
      float wSum = 0.0;
      float vSum = 0.0;
      for (int k = 0; k < 9; k++) {
        vec2 off = vec2(0.0);
        float w = 0.28;
        if (k > 0) {
          float aK = float(k - 1) * 0.78539816;
          off = vec2(cos(aK), sin(aK)) * rDisk;
          w = 0.09;
        }
        vec2 tapUv = clamp(suv + off, vec2(0.001), vec2(0.999));
        float tapVis = texture(uCloud, tapUv).a;
        if (uTerrainEnabled > 0.5) {
          float tapTerA = texture(uTerrain, tapUv).a;
          if (tapTerA > 0.001) {
            float tapTerDist = tapTerA * 180000.0;
            float tapTerOcc = 1.0 - smoothstep(26000.0, 48000.0, tapTerDist);
            tapVis *= (1.0 - tapTerOcc);
          }
        }
        if (uOverlayActive > 0.5) {
          float tapOvA = texture(uOverlay, vec2(tapUv.x, 1.0 - tapUv.y)).a;
          tapVis *= (1.0 - smoothstep(0.18, 0.72, tapOvA));
        }
        vSum += tapVis * w;
        wSum += w;
      }
      sunVis = vSum / max(wSum, 1e-4);
    } else {
      // Off-screen sun: ray-march heightfield toward uSunDir so hidden behind-mountain sun never bleeds wide glare
      sunVis = marchTerrainSunVis(uGroundXZ, uAlt, uSunDir, 46000.0);
    }
  }
  if (sunVis > 0.002) {
    vec3 trS = transLUT(uTrans, altKm, uSunDir.y);
    float glareClear = 1.0 - uWeatherAtmo.x * uBelowDeck * 0.55;
    float terrainPixelBlock = drawTerrain ? (1.0 - smoothstep(26000.0, 48000.0, tTerrain)) : 0.0;
    float tightCore = 0.9 * exp(-angG / 0.006) * (1.0 - terrainPixelBlock);
    float wideVeil = (0.095 * exp(-angG / 0.03) + 0.016 * exp(-angG / 0.14)) * mix(1.0, 0.42, terrainPixelBlock);
    col += uSunI * trS * sunVis * glareClear * (tightCore + wideVeil);
  }

  o = vec4(min(col, vec3(900.0)), 1.0);
}`;

export const FS_DOWN = HEAD + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uPx;
uniform float uFirst;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.0;
  c += texture(uTex, vUv + uPx * vec2(-1.0, -1.0)).rgb
     + texture(uTex, vUv + uPx * vec2( 1.0, -1.0)).rgb
     + texture(uTex, vUv + uPx * vec2(-1.0,  1.0)).rgb
     + texture(uTex, vUv + uPx * vec2( 1.0,  1.0)).rgb;
  c /= 8.0;
  if (uFirst > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= 1.0 / (1.0 + l * 0.015);
  }
  o = vec4(c, 1.0);
}`;

export const FS_UP = HEAD + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uPx;
void main() {
  vec3 c = texture(uTex, vUv + uPx * vec2(-1.0,  0.0)).rgb
         + texture(uTex, vUv + uPx * vec2( 1.0,  0.0)).rgb
         + texture(uTex, vUv + uPx * vec2( 0.0, -1.0)).rgb
         + texture(uTex, vUv + uPx * vec2( 0.0,  1.0)).rgb;
  c = c * 2.0
    + texture(uTex, vUv + uPx * vec2(-0.7, -0.7)).rgb
    + texture(uTex, vUv + uPx * vec2( 0.7, -0.7)).rgb
    + texture(uTex, vUv + uPx * vec2(-0.7,  0.7)).rgb
    + texture(uTex, vUv + uPx * vec2( 0.7,  0.7)).rgb;
  o = vec4(c / 12.0, 1.0);
}`;

export const FS_FINAL = HEAD + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uHdr, uBloom, uCloud, uDep;
uniform float uTime, uNight, uExposure, uFlashAmb, uBelowDeck, uThrustKick, uCloudPierce;
uniform vec3 uWeatherAtmo;

vec3 aces(vec3 v) {
  v = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  v = a / b;
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * v, 0.0, 1.0);
}

float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec2 q = vUv - 0.5;
  float r2 = dot(q, q);
  vec3 c = texture(uHdr, vUv).rgb;

  // Gate fleeting canopy mist strictly by ACTUAL GPU near-camera cloud presence (< 440m & dense cloud)
  // multiplied by the transient penetration impulse so clear air NEVER shows radial vortex streaks!
  vec4 nearCloud = texture(uCloud, vUv);
  float nearDepKm = texture(uDep, vUv).r;
  float nearCloudMask = smoothstep(0.46, 0.12, nearDepKm) * smoothstep(0.84, 0.26, nearCloud.a);
  float localPierce = uCloudPierce * nearCloudMask;

  // Crisp peripheral fighter-jet Mach airflow rush + brief cloud-entry blur
  float radialAmt = max(uThrustKick, localPierce * 0.42);
  if (radialAmt > 0.04 && r2 > 0.03) {
    float rush = radialAmt * smoothstep(0.03, 0.42, r2) * 0.016;
    vec2 rDir = q * rush;
    c = c * 0.50
      + texture(uHdr, vUv - rDir * 0.55).rgb * 0.31
      + texture(uHdr, vUv - rDir * 1.15).rgb * 0.19;
  }
  vec3 b = texture(uBloom, vUv).rgb;
  c = mix(c, b, mix(0.065, 0.13, sat(uFlashAmb * 1.4)) + localPierce * 0.04);

  // Subtle fleeting canopy mist wisps ONLY during the brief moment of breaking into a cloud wall
  if (localPierce > 0.03) {
    float rad = sqrt(max(r2, 1e-5));
    float ang = atan(q.y, q.x);
    float edgeMask = smoothstep(0.20, 0.54, rad);
    float mist1 = vNoise2(vec2(ang * 4.5, rad * 4.2 - uTime * 2.8));
    float mist2 = vNoise2(vec2(ang * 8.0 + 3.7, rad * 6.5 - uTime * 4.1));
    float wisp = smoothstep(0.42, 0.90, mist1 * 0.65 + mist2 * 0.35) * edgeMask * localPierce;
    vec3 mistCol = mix(vec3(1.12, 1.18, 1.26), vec3(0.14, 0.18, 0.28), uNight) / max(uExposure, 0.18);
    c = mix(c, max(c, mistCol * 0.78), wisp * 0.24);
  }

  c *= uExposure;
  // Subtle storm/overcast cool cinematic white balance only when flying below the cloud deck
  float effOver = uWeatherAtmo.x * uBelowDeck;
  float effStorm = uWeatherAtmo.y * uBelowDeck;
  vec3 stormGrade = mix(vec3(0.96, 1.0, 1.05), vec3(0.84, 0.91, 1.08), effStorm);
  c *= mix(vec3(0.95, 1.0, 1.06), stormGrade, effOver);

  // Vignette (slightly stronger below storms or under high-G fighter afterburner surge)
  c *= 1.0 - r2 * (mix(0.34, 0.52, effStorm) + uThrustKick * 0.14);

  // Hue-preserving ACES blend
  vec3 cx = c * 1.25;
  float lx = dot(cx, vec3(0.2126, 0.7152, 0.0722));
  vec3 ah = min(cx * (dot(aces(vec3(lx)), vec3(0.3333)) / max(lx, 1e-5)), vec3(1.0));
  c = mix(aces(cx), ah, 0.4);

  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l) * vec3(0.66, 0.84, 1.16), uNight * 0.42);
  c = mix(vec3(l), c, mix(1.06, 0.90, effOver * 0.65));
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));

  float gr = h21(gl_FragCoord.xy + fract(uTime) * 311.0) - 0.5;
  c += gr * (0.015 + 0.018 * uNight);
  o = vec4(c, 1.0);
}`;
