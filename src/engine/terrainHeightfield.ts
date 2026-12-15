import { clamp } from './presets';
import type { QualityTier, TerrainConfig, TerrainPresetId } from './types';

/** World span of one seamless periodic alpine terrain tile (meters): 56 km × 56 km */
export const TERRAIN_SPAN_M = 56000;

/** Base vertical scale mapping heightfield units (~0..3.45) to physical alpine meters */
export const TERRAIN_HEIGHT_UNIT_M = 1000;

export interface TerrainPresetMeta {
  id: TerrainPresetId;
  name: string;
  subtitle: string;
  config: TerrainConfig;
}

export const DEFAULT_TERRAIN_CONFIG: TerrainConfig = {
  enabled: true,
  presetId: 'alpine_lake',
  peakScale: 1.0,
  snowlineM: 1680,
  vegetationDensity: 1.0,
  waterLevelM: 0,
  waterWave: 0.34,
  waterReflect: 0.88,
};

export const TERRAIN_PRESETS: TerrainPresetMeta[] = [
  {
    id: 'alpine_lake',
    name: '阿尔卑斯湖',
    subtitle: '雪峰映湖 · 针叶林坡',
    config: { ...DEFAULT_TERRAIN_CONFIG },
  },
  {
    id: 'high_peaks',
    name: '巍峨雪峰',
    subtitle: '高耸脊峰 · 冰川峡谷',
    config: {
      enabled: true,
      presetId: 'high_peaks',
      peakScale: 1.42,
      snowlineM: 1320,
      vegetationDensity: 0.85,
      waterLevelM: -120,
      waterWave: 0.24,
      waterReflect: 0.78,
    },
  },
  {
    id: 'archipelago',
    name: '碧海群岛',
    subtitle: '峡湾海域 · 粼粼波光',
    config: {
      enabled: true,
      presetId: 'archipelago',
      peakScale: 1.12,
      snowlineM: 2050,
      vegetationDensity: 1.15,
      waterLevelM: 760,
      waterWave: 0.62,
      waterReflect: 0.92,
    },
  },
  {
    id: 'emerald_valley',
    name: '青翠林谷',
    subtitle: '密林云杉 · 静谧镜湖',
    config: {
      enabled: true,
      presetId: 'emerald_valley',
      peakScale: 0.82,
      snowlineM: 2250,
      vegetationDensity: 1.45,
      waterLevelM: 110,
      waterWave: 0.14,
      waterReflect: 0.96,
    },
  },
];

export function sanitizeTerrainConfig(partial: Partial<TerrainConfig>, base: TerrainConfig = DEFAULT_TERRAIN_CONFIG): TerrainConfig {
  return {
    enabled: partial.enabled ?? base.enabled,
    presetId: partial.presetId ?? base.presetId,
    peakScale: clamp(partial.peakScale ?? base.peakScale, 0.3, 1.6),
    snowlineM: clamp(partial.snowlineM ?? base.snowlineM, 950, 5800),
    vegetationDensity: clamp(partial.vegetationDensity ?? base.vegetationDensity, 0, 1.5),
    waterLevelM: clamp(partial.waterLevelM ?? base.waterLevelM, -240, 1250),
    waterWave: clamp(partial.waterWave ?? base.waterWave, 0, 1),
    waterReflect: clamp(partial.waterReflect ?? base.waterReflect, 0, 1),
  };
}

export interface AlpineHeightfield {
  size: number;
  spanM: number;
  cellM: number;
  /** Raw height values in meters (at peakScale = 1.0); < 0 represents central glacial lake basin */
  data: Float32Array;
  /** Sample bilinear-interpolated elevation in meters at any world (x, z) meters */
  heightAt: (xM: number, zM: number, peakScale?: number) => number;
}

/**
 * Generates a periodic high-resolution alpine heightfield fused from clouds.gonchar.ai's
 * central glacial lake basin + flanking pyramidal alpine massifs + 7-octave zero-contour
 * folded ridge-and-gully erosion. Completely seamless across tile wrap boundaries.
 */
export function generateAlpineHeightfield(
  size = 512,
  spanM = TERRAIN_SPAN_M,
): AlpineHeightfield {
  const spanKm = spanM * 1e-3; // 56 km
  const data = new Float32Array(size * size);
  const gx = new Float32Array(8192);
  const gz = new Float32Array(8192);

  let seed = 0x31c5719;
  for (let i = 0; i < gx.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const angle = (seed * Math.PI) / 2147483648;
    gx[i] = Math.cos(angle);
    gz[i] = Math.sin(angle);
  }

  function noise(x: number, z: number, period: number, offset: number): number {
    const u = x * (period / spanKm) + offset * 0.173;
    const v = z * (period / spanKm) + offset * 0.317;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const mask = period - 1;
    const fx = u - i;
    const fz = v - j;
    const sx = fx * fx * (3 - 2 * fx);
    const sz = fz * fz * (3 - 2 * fz);
    const i0 = i & mask;
    const i1 = (i + 1) & mask;
    const j0 = offset * 43 + 241 * (j & mask);
    const j1 = offset * 43 + 241 * ((j + 1) & mask);
    const a = (i0 + j0) & 8191;
    const b = (i1 + j0) & 8191;
    const c = (i0 + j1) & 8191;
    const d = (i1 + j1) & 8191;
    const lo =
      (1 - sx) * (gx[a] * fx + gz[a] * fz) +
      sx * (gx[b] * (fx - 1) + gz[b] * fz);
    const hi =
      (1 - sx) * (gx[c] * fx + gz[c] * (fz - 1)) +
      sx * (gx[d] * (fx - 1) + gz[d] * (fz - 1));
    return 2.1 * (lo + sz * (hi - lo));
  }

  function smooth(t: number): number {
    const s = Math.max(0, Math.min(1, t));
    return s * s * (3 - 2 * s);
  }

  function massif(x: number, z: number, peak: number, shear: number): number {
    const u = x + z * shear;
    return peak - Math.sqrt(0.41 * u * u + 0.255 * z * z);
  }

  /** Shortest periodic offset across 56 km seamless tile */
  function periodicDelta(val: number, center: number): number {
    let d = val - center;
    if (d > spanKm * 0.5) d -= spanKm;
    if (d < -spanKm * 0.5) d += spanKm;
    return d;
  }

  /**
   * 1. Mount Fuji (富士山, 3,776m): iconic symmetrical concave stratovolcano cone with genuine summit caldera crater
   */
  function fujiVolcano(x: number, z: number, cx: number, cz: number, peakKm: number, radiusKm: number): number {
    const dx = periodicDelta(x, cx);
    const dz = periodicDelta(z, cz);
    const r = Math.hypot(dx, dz);
    if (r >= radiusKm * 1.2) return -1.0;
    const rn = r / radiusKm;
    // Graceful classic Japanese Mount Fuji concave exponential skirt
    const cone = (peakKm + 0.14) * Math.exp(-Math.pow(rn * 1.38, 1.32)) * smooth((1.16 - rn) / 0.28);
    // Authentic recessed volcanic summit caldera rim (~0.7 km diameter)
    const crater = 0.22 * Math.exp(-Math.pow(r / 0.36, 2.4));
    // Subtle radial lava-gully ribs down the upper cone
    const ang = Math.atan2(dz, dx);
    const gullies = 0.048 * Math.sin(ang * 14.0) * smooth(r / 0.55) * (1 - smooth((r - 3.6) / 4.2));
    return cone - crater + gullies;
  }

  /**
   * 2. Matterhorn (马特洪峰, 4,478m): razor-sharp 4-faced pyramidal alpine horn (Hörnli, Zmutt, Lion, Furggen arêtes)
   */
  function matterhornPeak(x: number, z: number, cx: number, cz: number, peakKm: number, radiusKm: number): number {
    const dx = periodicDelta(x, cx);
    const dz = periodicDelta(z, cz);
    const rx = dx + dz * 0.16;
    const rz = dz - dx * 0.08;
    const r = Math.hypot(rx, rz);
    if (r >= radiusKm * 1.25) return -1.0;
    const ang = Math.atan2(rz, rx) + 0.35;
    // Sharp 4-ridged pyramidal cross-section
    const fourArete = 0.78 + 0.22 * Math.pow(Math.abs(Math.cos(ang * 2.0)), 0.65);
    const rn = r / (radiusKm * fourArete);
    if (rn >= 1.08) return -1.0;
    const falloff = Math.max(0, 1 - rn / 1.08);
    // Steep horn spire rising out of broad glacial shoulders
    return peakKm * Math.pow(falloff, 1.44) * (0.76 + 0.24 * smooth(falloff * 2.6));
  }

  /**
   * 3. Mount Everest / Qomolangma (珠穆朗玛峰, 8,848m): monumental 3-ridge Himalayan pyramid + Lhotse (8,516m) & Nuptse (7,861m) shoulders
   */
  function everestMassif(x: number, z: number, cx: number, cz: number, peakKm: number, radiusKm: number): number {
    const dx = periodicDelta(x, cx);
    const dz = periodicDelta(z, cz);
    const r = Math.hypot(dx, dz);
    if (r >= radiusKm * 1.38) return -1.0;
    const ang = Math.atan2(dz, dx) + 0.55;
    // Iconic 3 great Himalayan ridges (West, Northeast, Southeast)
    const threeRidge = 0.84 + 0.16 * Math.abs(Math.cos(ang * 1.5));
    const rn = r / (radiusKm * threeRidge);
    const mainPeak = rn < 1.12 ? peakKm * Math.pow(Math.max(0, 1 - rn / 1.12), 1.18) : -1.0;
    // High Tibetan/Khumbu apron (~4.8-5.3 km Base Camp foothills) so 8,848m summit sits on a broad Himalayan massif
    const apronR = r / (radiusKm * 1.26);
    const apron = apronR < 1.0 ? 5.15 * Math.pow(1 - apronR, 0.85) : -1.0;
    // Twin Lhotse (8,516m SE) & Nuptse (7,861m SW) high glacial shoulders flanking the Western Cwm cirque
    const rLhotse = Math.hypot(dx - 3.6, dz + 3.0) / (radiusKm * 0.68);
    const lhotse = rLhotse < 1.0 ? 8.516 * Math.pow(1 - rLhotse, 1.28) : -1.0;
    const rNuptse = Math.hypot(dx + 4.1, dz + 2.7) / (radiusKm * 0.62);
    const nuptse = rNuptse < 1.0 ? 7.861 * Math.pow(1 - rNuptse, 1.32) : -1.0;
    return Math.max(mainPeak, apron, lhotse, nuptse);
  }

  /**
   * 4. Huangshan (黄山 · 光明顶群峰, 1,860m): dramatic cluster of steep fluted granite pinnacles & Lotus/Celestial spires
   */
  function huangshanSpires(x: number, z: number, cx: number, cz: number, peakKm: number, radiusKm: number): number {
    const dx = periodicDelta(x, cx);
    const dz = periodicDelta(z, cz);
    const r = Math.hypot(dx, dz);
    if (r >= radiusKm * 1.3) return -1.0;
    const rn = r / radiusKm;
    const basePlateau = rn < 1.15 ? peakKm * 0.64 * Math.pow(Math.max(0, 1 - rn / 1.15), 1.12) : -1.0;
    // 5 clustered dramatic granite spires (Bright Summit 1860m, Lotus Peak 1864m, Celestial Capital 1810m, etc.)
    const offsets: [number, number, number, number][] = [
      [0.0, 0.0, 1.0, 2.35],
      [-1.95, 1.25, 0.99, 1.95],
      [2.05, -1.05, 0.96, 1.95],
      [-1.35, -2.05, 0.91, 1.8],
      [1.6, 1.9, 0.88, 1.8],
    ];
    let spires = basePlateau;
    for (const [ox, oz, hMul, rad] of offsets) {
      const sr = Math.hypot(dx - ox, dz - oz) / rad;
      if (sr < 1.0) {
        const flute = 0.93 + 0.07 * Math.cos(Math.atan2(dz - oz, dx - ox) * 5.0);
        spires = Math.max(spires, peakKm * hMul * flute * Math.pow(1 - sr, 1.5));
      }
    }
    return spires;
  }

  /**
   * 5. Meili Snow Mountain · Kawagarbo (梅里雪山 · 卡瓦格博, 6,740m): serrated 13-peak snow cathedral ridge
   */
  function meiliCathedral(x: number, z: number, cx: number, cz: number, peakKm: number, radiusKm: number): number {
    const dx = periodicDelta(x, cx);
    const dz = periodicDelta(z, cz);
    const r = Math.hypot(dx, dz);
    if (r >= radiusKm * 1.42) return -1.0;
    // Rotate along NNW-SSE snow cathedral spine
    const along = dx * 0.38 + dz * 0.925;
    const across = -dx * 0.925 + dz * 0.38;
    const spineSpan = radiusKm * 1.22;
    const widthSpan = radiusKm * 0.72;
    const dSpine = Math.abs(along) / spineSpan;
    const dAcross = Math.abs(across) / widthSpan;
    const env = Math.max(0, 1 - Math.hypot(dSpine, dAcross));
    if (env <= 0) return -1.0;
    // Normalized serrated multi-peak cathedral crest crowned by Kawagarbo main pyramid at exact peakKm
    const serration = 0.76 + 0.24 * Math.abs(Math.cos(along * 1.05));
    const mainPyramid = Math.exp(-Math.pow(along / 2.5, 2.0)) * 0.28;
    return peakKm * Math.pow(env, 1.22) * ((serration + mainPyramid) / 1.28);
  }

  const maxPeriod = size >= 1024 ? 1024 : 512;

  for (let iz = 0; iz < size; iz++) {
    const z = (iz + 0.5) * (spanKm / size) - spanKm * 0.5;
    for (let ix = 0; ix < size; ix++) {
      const x = (ix + 0.5) * (spanKm / size) - spanKm * 0.5;
      const a = noise(x, z, 4, 33);
      const b = noise(x, z, 8, 92);
      const c = noise(x, z, 16, 67);
      const d = noise(x, z, 32, 29);

      const u = x + 0.79 * a + 0.43 * c + 0.12 * d;
      const v = z + 0.88 * b - 0.33 * c + 0.16 * d;
      const region = noise(u, v, 4, 15);
      const folds = noise(u, v, 8, 17);

      let h = 1.28 + 1.08 * region + 0.78 * a - 0.95 * Math.abs(folds) + 0.36 * b;

      // Central glacial lake basin & flanking soaring alpine massif chains
      const r2 = x * x + z * z;
      if (r2 < 529) {
        const valleyX = x + 0.39 * c + 0.27 * d + 0.12 * b;
        const valleyZ = Math.abs(z + 0.45 * c + 0.12 * d);
        const t = Math.min(6.75, valleyZ);
        let basin =
          0.166 * (Math.abs(valleyX) + 0.029 * t * t - 1.315) +
          0.074 * Math.max(0, valleyZ - 6.75);
        basin += smooth(4.0 * basin) * (0.17 * c + 0.083 * d - 0.096 * b);

        if (z > 0) {
          basin = Math.max(
            basin,
            massif(u + 4.65, v - 11.6, 2.92, -0.5),
            massif(u + 6.7, v - 9.9, 2.45, 0.6),
            massif(u + 9.8, v - 7.6, 2.16, -0.26),
            massif(u - 5.85, v - 10.8, 3.0, 0.51),
            massif(u - 4.22, v - 9.65, 2.09, -0.43),
            massif(u - 9.25, v - 8.52, 2.57, 0.5),
          );
        } else {
          basin = Math.max(
            basin,
            massif(u + 5.9, v + 9.7, 2.63, 0.52),
            massif(u - 6.4, v + 11.8, 2.9, -0.37),
            massif(u - 1.3, v + 13.7, 2.15, 0.16),
          );
        }
        basin -= Math.max(0, Math.abs(valleyX) - 7) * 0.091;
        h = basin + (h - basin) * smooth((r2 - 169) / 360);
      }

      // Gently shape authentic foothill basins around lower-elevation iconic peaks (Huangshan ~420m, Fuji ~760m)
      // so background alpine noise never swallows their true real-world elevations!
      const dHuangR = Math.hypot(periodicDelta(x, -7.8), periodicDelta(z, -12.6));
      if (dHuangR < 9.5) {
        const flatten = 1 - smooth((dHuangR - 5.2) / 4.3);
        h = h + (Math.min(h, 0.42 + 0.12 * a) - h) * flatten;
      }
      const dFujiR = Math.hypot(periodicDelta(x, -10.8), periodicDelta(z, 7.6));
      if (dFujiR < 10.0) {
        const flatten = 1 - smooth((dFujiR - 5.8) / 4.2);
        h = h + (Math.min(h, 0.76 + 0.15 * a) - h) * flatten;
      }

      // 5 World-Famous Sculpted Cloud-Sea Mountain Landmarks calibrated 1:1 to real-world elevations (km):
      // Huangshan 1,860m | Fuji 3,776m | Matterhorn 4,478m | Meili Kawagarbo 6,740m | Mount Everest 8,848m
      const uL = x + 0.18 * a + 0.10 * c;
      const vL = z + 0.20 * b - 0.09 * c;
      const pFuji = fujiVolcano(uL, vL, -10.8, 7.6, 3.776, 7.6);
      const pMatterhorn = matterhornPeak(uL, vL, -17.8, 2.4, 4.478, 7.0);
      const pEverest = everestMassif(uL, vL, 11.2, 13.6, 8.848, 12.6);
      const pHuangshan = huangshanSpires(uL, vL, -7.8, -12.6, 1.86, 6.2);
      const pMeili = meiliCathedral(uL, vL, 16.8, -13.8, 6.74, 10.2);
      const pHigh = Math.max(pFuji, pMatterhorn, pEverest, pHuangshan, pMeili);

      if (pHigh > h - 0.25) {
        const k = 0.28;
        const diff = Math.max(k - Math.abs(pHigh - h), 0) / k;
        h = Math.max(pHigh, h) + diff * diff * k * 0.18;
      }

      // Zero-contour folded alpine crests & progressively finer rocky gullies (damped right at famous summit apexes for accurate elevation)
      const e = noise(u, v, 16, 81);
      const f = noise(u, v, 32, 58);
      const px = u + 0.27 * e + 0.078 * f;
      const pz = v - 0.21 * e + 0.11 * f;
      let crags =
        0.48 -
        0.59 * Math.abs(e) -
        0.35 * Math.abs(f) -
        0.207 * Math.abs(noise(px, pz, 64, 49)) -
        0.116 * Math.abs(noise(px, pz, 128, 27)) -
        0.069 * Math.abs(noise(px, pz, 256, 91)) -
        0.036 * Math.abs(noise(px, pz, 512, 38));
      if (maxPeriod >= 1024) {
        crags -= 0.017 * Math.abs(noise(px, pz, 1024, 44));
      }

      const dMatterR = Math.hypot(periodicDelta(x, -17.8), periodicDelta(z, 2.4));
      const dEverR = Math.hypot(periodicDelta(x, 11.2), periodicDelta(z, 13.6));
      const dMeiliR = Math.hypot(periodicDelta(x, 16.8), periodicDelta(z, -13.8));
      const nearestApex = Math.min(dFujiR, dMatterR, dEverR, dHuangR, dMeiliR);
      const apexDamp = smooth((nearestApex - 0.45) / 1.4);
      const fujiSmooth = pFuji > 1.5 ? 0.34 : 1.0;
      const cragScale = (0.08 + 0.94 * smooth((h + 0.1) / 1.67)) * (0.08 + 0.92 * apexDamp) * fujiSmooth;
      const hKm = h + crags * cragScale;
      data[iz * size + ix] = hKm * TERRAIN_HEIGHT_UNIT_M;
    }
  }

  function heightAt(xM: number, zM: number, peakScale = 1.0): number {
    const u = (xM / spanM + 0.5) * size - 0.5;
    const v = (zM / spanM + 0.5) * size - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const x0 = ((i % size) + size) % size;
    const x1 = (x0 + 1) % size;
    const z0 = ((j % size) + size) % size;
    const z1 = (z0 + 1) % size;
    const lo = (1 - a) * data[z0 * size + x0] + a * data[z0 * size + x1];
    const hi = (1 - a) * data[z1 * size + x0] + a * data[z1 * size + x1];
    return (lo + (hi - lo) * b) * peakScale;
  }

  return {
    size,
    spanM,
    cellM: spanM / size,
    data,
    heightAt,
  };
}

/**
 * Computes safe minimum camera altitude above both alpine mountain relief and water surface
 * so low-altitude valley swooping stays thrilling without clipping through rock or water.
 */
export function computeSafeGroundFloorM(
  rawGroundM: number,
  terrain: TerrainConfig,
): number {
  if (!terrain.enabled) return 180;
  const surfaceM = Math.max(rawGroundM, terrain.waterLevelM);
  return Math.max(120, surfaceM + 75);
}

/**
 * Generates a tileable 4-channel micro-displacement & geological texture used seamlessly by the
 * photorealistic alpine terrain shader (triplanar granite strata, crag crevices, scree, snow sastrugi)
 * and animated lake/fjord water surface shader:
 *  - R: Smooth 5-octave seamless FBM (macro albedo, organic biome warp, terrain patina)
 *  - G: Ridged multifractal alpine rock cracks, glacial ridges & fracture veins
 *  - B: High-frequency granite grain, talus scree rubble & lichen speckles
 *  - A: Smooth wind-swept anisotropic ripples (snow sastrugi & alpine water waves)
 */
export function generateTerrainDisplacementMap(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const hash = (ix: number, iy: number, ch: number) => {
    let n = (ix * 374761393 + iy * 668265263 + ch * 1442695041) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const vnoise = (x: number, y: number, period: number, ch: number) => {
    const fx = x * period;
    const fy = y * period;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const tx = fx - i;
    const ty = fy - j;
    // Quintic smoothstep for C2-continuous zero-artifact gradients
    const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
    const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
    const m = period - 1;
    const x0 = i & m;
    const x1 = (i + 1) & m;
    const y0 = j & m;
    const y1 = (j + 1) & m;
    const a = hash(x0, y0, ch);
    const b = hash(x1, y0, ch);
    const c = hash(x0, y1, ch);
    const d = hash(x1, y1, ch);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
  const fbm = (x: number, y: number, ch: number) =>
    vnoise(x, y, 4, ch) * 0.42 +
    vnoise(x, y, 8, ch + 11) * 0.27 +
    vnoise(x, y, 16, ch + 23) * 0.16 +
    vnoise(x, y, 32, ch + 37) * 0.095 +
    vnoise(x, y, 64, ch + 53) * 0.055;

  const ridged = (x: number, y: number, ch: number) => {
    const r0 = 1 - Math.abs(vnoise(x, y, 4, ch) * 2 - 1);
    const r1 = 1 - Math.abs(vnoise(x, y, 8, ch + 7) * 2 - 1);
    const r2 = 1 - Math.abs(vnoise(x, y, 16, ch + 19) * 2 - 1);
    const r3 = 1 - Math.abs(vnoise(x, y, 32, ch + 31) * 2 - 1);
    const r4 = 1 - Math.abs(vnoise(x, y, 64, ch + 47) * 2 - 1);
    return r0 * r0 * 0.36 + r1 * r1 * 0.28 + r2 * r2 * 0.18 + r3 * r3 * 0.11 + r4 * r4 * 0.07;
  };

  const fineGrain = (x: number, y: number, ch: number) =>
    vnoise(x, y, 8, ch) * 0.24 +
    vnoise(x, y, 16, ch + 13) * 0.26 +
    vnoise(x, y, 32, ch + 29) * 0.24 +
    vnoise(x, y, 64, ch + 43) * 0.16 +
    vnoise(x, y, 128, ch + 61) * 0.10;

  for (let iy = 0; iy < size; iy++) {
    const v = iy / size;
    for (let ix = 0; ix < size; ix++) {
      const u = ix / size;
      const idx = (iy * size + ix) * 4;
      const wX = fbm(u + 0.13, v + 0.41, 21) - 0.5;
      const wY = fbm(u + 0.57, v + 0.19, 29) - 0.5;
      const rSmooth = fbm(u + wX * 0.08, v + wY * 0.08, 1);
      const gRidge = ridged(u + wX * 0.06, v + wY * 0.06, 5);
      const bGrain = fineGrain(u + 0.67, v + 0.43, 9);
      const aFlow = fbm(u + 0.19 + wX * 0.05, v + 0.81 - wY * 0.05, 13);
      out[idx + 0] = Math.round(clamp(rSmooth, 0, 1) * 255);
      out[idx + 1] = Math.round(clamp(gRidge, 0, 1) * 255);
      out[idx + 2] = Math.round(clamp(bGrain, 0, 1) * 255);
      out[idx + 3] = Math.round(clamp(aFlow, 0, 1) * 255);
    }
  }
  return out;
}

export interface TreeCanopyDispatch {
  enabled: boolean;
  grid: number;
  spacingM: number;
  vertexCount: number;
}

/**
 * Computes optimal GPU dispatch parameters for the procedural 3D spruce pine canopy.
 * Skips the canopy draw call completely at high altitude (above treeline + 2.5km) or steep upward pitch,
 * and trims candidate grid density by ~65-79% while widening spacing so valleys remain lush at a fraction of GPU cost.
 */
export function computeTreeCanopyDispatch(
  eyeAltM: number,
  snowlineM: number,
  vegetationDensity: number,
  camFwdY: number,
  quality: QualityTier,
  isSoftwareGl: boolean,
): TreeCanopyDispatch {
  if (vegetationDensity <= 0.02) {
    return { enabled: false, grid: 0, spacingM: 0, vertexCount: 0 };
  }
  const treelineM = Math.min(snowlineM - 65, 3800);
  // Skip completely when flying far above treeline (e.g. Everest 8,848m or stratosphere) or looking up into open sky
  if (eyeAltM > treelineM + 2500 || (eyeAltM > treelineM + 550 && camFwdY > 0.45)) {
    return { enabled: false, grid: 0, spacingM: 0, vertexCount: 0 };
  }

  let grid: number;
  let spacingM: number;
  if (isSoftwareGl || quality === 'low') {
    grid = 60;
    spacingM = 84;
  } else if (quality === 'high') {
    grid = 108;
    spacingM = 60;
  } else {
    grid = 88;
    spacingM = 68;
  }
  return {
    enabled: true,
    grid,
    spacingM,
    vertexCount: grid * grid * 3,
  };
}

