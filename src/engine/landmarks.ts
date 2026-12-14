import { clamp, DEG, smoothstep, type CameraBasis } from './presets';
import { TERRAIN_SPAN_M } from './terrainHeightfield';
import type { FlightState, TerrainConfig, WeatherMode, CloudSpecies } from './types';

export type FamousPeakId = 'fuji' | 'matterhorn' | 'everest' | 'huangshan' | 'meili';

export interface FamousPeakLandmark {
  id: FamousPeakId;
  name: string;
  region: string;
  subtitle: string;
  /** Authentic real-world summit elevation (meters) — matched 1:1 by the sculpted heightfield at peakScale = 1.0 */
  realElevationM: number;
  /** Simulated summit altitude inside the 56km terrain tile at peakScale = 1.0 (meters, 1:1 with realElevationM) */
  simSummitM: number;
  /** Authentic sea-of-clouds base altitude wrapping this peak's flanks (meters) */
  cloudBaseM: number;
  /** Safe scenic summit-overlook orbit radius (meters) */
  orbitRadiusM: number;
  /** Exact world X/Z center inside the centered [-28km, +28km] periodic alpine tile (meters) */
  worldX: number;
  worldZ: number;
  /** Real Earth coordinates for telemetry & sun latitude */
  lat: number;
  lon: number;
  /** Ideal golden-hour / alpenglow local solar time (0..24) */
  recommendedHour: number;
  /** Scenic approach offset (meters from summit) so jumping frames the peak piercing the cloud sea */
  approachOffsetX: number;
  approachOffsetZ: number;
  approachAltM: number;
  /** Distance threshold from summit (meters) within which the player can Check In ("打卡") */
  checkinRadiusM: number;
  /** Signature natural cloud-sea atmosphere for this famous peak */
  weatherMode: WeatherMode;
  cloudSpecies: CloudSpecies;
  /** Recommended terrain preset tuning for authentic snowline / pine forest / glacial lake */
  terrainPatch: Partial<TerrainConfig>;
}

export interface LandmarkCheckinRecord {
  id: FamousPeakId;
  checkedAtIso: string;
  altitudeM: number;
}

export interface LandmarkTrackingTelemetry {
  id: FamousPeakId | null;
  name: string;
  region: string;
  realElevationM: number;
  distanceM: number;
  tracking: boolean;
  arrived: boolean;
  canCheckin: boolean;
  visible: boolean;
  screenX: number;
  screenY: number;
  edgeAngleDeg: number;
}

export const LANDMARK_CHECKIN_STORAGE_KEY = 'cloud_surfing_peak_checkins_v1';
export const DEFAULT_CLOUD_BASE_M = 1350;

/**
 * 5 World-Famous Cloud-Sea Mountain Landmarks physically sculpted 1:1 to their authentic real-world elevations:
 * - Mount Fuji (3,776m stratovolcano + caldera crater + Fuji cloud sea @ 1,350m)
 * - Matterhorn (4,478m 4-faced alpine horn + banner clouds @ 1,550m)
 * - Mount Everest (8,848m Himalayan 3-ridge pyramid + Lhotse/Nuptse + Himalayan cloud sea @ 4,200m)
 * - Huangshan (1,860m fluted granite needle spires + low valley sea of clouds @ 760m)
 * - Meili Snow Mountain / Kawagarbo (6,740m 13-peak snow cathedral + Yunnan cloud sea @ 2,800m)
 */
export const FAMOUS_PEAK_LANDMARKS: FamousPeakLandmark[] = [
  {
    id: 'fuji',
    name: '富士山',
    region: '日本 · 本州',
    subtitle: '对称火山锥 · 富士云海',
    realElevationM: 3776,
    simSummitM: 3776,
    cloudBaseM: 1150,
    orbitRadiusM: 2800,
    worldX: -10800,
    worldZ: 7600,
    lat: 35.3606,
    lon: 138.7274,
    recommendedHour: 17.55,
    approachOffsetX: 4800,
    approachOffsetZ: -2500,
    approachAltM: 3650,
    checkinRadiusM: 6400,
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    terrainPatch: {
      enabled: true,
      presetId: 'alpine_lake',
      peakScale: 1.0,
      snowlineM: 2450,
      vegetationDensity: 1.05,
      waterLevelM: 0,
      waterWave: 0.28,
      waterReflect: 0.92,
    },
  },
  {
    id: 'matterhorn',
    name: '马特洪峰',
    region: '瑞士 · 阿尔卑斯',
    subtitle: '四面金字塔角峰 · 旗云',
    realElevationM: 4478,
    simSummitM: 4478,
    cloudBaseM: 1550,
    orbitRadiusM: 2900,
    worldX: -17800,
    worldZ: 2400,
    lat: 45.9763,
    lon: 7.6586,
    recommendedHour: 17.85,
    approachOffsetX: 4900,
    approachOffsetZ: 2400,
    approachAltM: 4320,
    checkinRadiusM: 6400,
    weatherMode: 'clear',
    cloudSpecies: 'lenticularis',
    terrainPatch: {
      enabled: true,
      presetId: 'high_peaks',
      peakScale: 1.0,
      snowlineM: 2550,
      vegetationDensity: 0.95,
      waterLevelM: -40,
      waterWave: 0.25,
      waterReflect: 0.86,
    },
  },
  {
    id: 'everest',
    name: '珠穆朗玛峰',
    region: '中国/尼泊尔 · 喜马拉雅',
    subtitle: '世界之巅 8,848m · 穿云雪冠',
    realElevationM: 8848,
    simSummitM: 8848,
    cloudBaseM: 4200,
    orbitRadiusM: 4200,
    worldX: 11200,
    worldZ: 13600,
    lat: 27.9881,
    lon: 86.925,
    recommendedHour: 17.42,
    approachOffsetX: -6600,
    approachOffsetZ: -3600,
    approachAltM: 8560,
    checkinRadiusM: 9000,
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    terrainPatch: {
      enabled: true,
      presetId: 'high_peaks',
      peakScale: 1.0,
      snowlineM: 5300,
      vegetationDensity: 0.55,
      waterLevelM: -120,
      waterWave: 0.22,
      waterReflect: 0.78,
    },
  },
  {
    id: 'huangshan',
    name: '黄山 · 光明顶',
    region: '中国 · 安徽',
    subtitle: '奇松花岗岩群峰 · 低谷云海',
    realElevationM: 1860,
    simSummitM: 1860,
    cloudBaseM: 760,
    orbitRadiusM: 2200,
    worldX: -7800,
    worldZ: -12600,
    lat: 30.1375,
    lon: 118.1694,
    recommendedHour: 17.7,
    approachOffsetX: 3000,
    approachOffsetZ: 2100,
    approachAltM: 1920,
    checkinRadiusM: 4800,
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    terrainPatch: {
      enabled: true,
      presetId: 'emerald_valley',
      peakScale: 1.0,
      snowlineM: 2850,
      vegetationDensity: 1.45,
      waterLevelM: 40,
      waterWave: 0.18,
      waterReflect: 0.92,
    },
  },
  {
    id: 'meili',
    name: '梅里雪山 · 卡瓦格博',
    region: '中国 · 云南德钦',
    subtitle: '太子十三峰 · 日照金山',
    realElevationM: 6740,
    simSummitM: 6740,
    cloudBaseM: 2800,
    orbitRadiusM: 3600,
    worldX: 16800,
    worldZ: -13800,
    lat: 28.4383,
    lon: 98.6844,
    recommendedHour: 17.92,
    approachOffsetX: -5800,
    approachOffsetZ: 3400,
    approachAltM: 6460,
    checkinRadiusM: 7800,
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    terrainPatch: {
      enabled: true,
      presetId: 'high_peaks',
      peakScale: 1.0,
      snowlineM: 4200,
      vegetationDensity: 0.9,
      waterLevelM: -80,
      waterWave: 0.24,
      waterReflect: 0.84,
    },
  },
];

export function getLandmarkById(id: FamousPeakId | string): FamousPeakLandmark | undefined {
  return FAMOUS_PEAK_LANDMARKS.find((lm) => lm.id === id);
}

/** Shortest signed delta on the periodic 56 km × 56 km alpine terrain torus */
export function wrapTerrainDelta(targetM: number, originM: number, spanM = TERRAIN_SPAN_M): number {
  let d = ((targetM - originM) % spanM + spanM) % spanM;
  if (d > spanM * 0.5) d -= spanM;
  return d;
}

/**
 * Computes the natural sea-of-clouds base altitude for the player's current world location:
 * blends smoothly toward a nearby famous peak's authentic cloud-sea base (e.g., 760m at Huangshan,
 * 4,200m at Mount Everest, 2,800m at Meili) and returns to 1,350m in open alpine sky.
 */
export function computeTargetCloudBaseM(
  flight: Pick<FlightState, 'x' | 'z'>,
  terrainEnabled = true,
): number {
  if (!terrainEnabled) return DEFAULT_CLOUD_BASE_M;
  let bestWeight = 0;
  let weightedBase = DEFAULT_CLOUD_BASE_M;
  for (const lm of FAMOUS_PEAK_LANDMARKS) {
    const dx = wrapTerrainDelta(lm.worldX, flight.x);
    const dz = wrapTerrainDelta(lm.worldZ, flight.z);
    const d = Math.hypot(dx, dz);
    const innerR = lm.id === 'everest' ? 12500 : lm.id === 'meili' ? 10500 : 8500;
    const outerR = innerR + 7500;
    const w = 1 - smoothstep(innerR, outerR, d);
    if (w > bestWeight) {
      bestWeight = w;
      weightedBase = DEFAULT_CLOUD_BASE_M + (lm.cloudBaseM - DEFAULT_CLOUD_BASE_M) * w;
    }
  }
  return weightedBase;
}

/** Checks if a world XZ position lies inside Mount Everest's extreme-altitude Himalayan aviation exclusion zone */
export function isInEverestNoFlyZone(x: number, z: number): boolean {
  const everest = getLandmarkById('everest');
  if (!everest) return false;
  const dx = wrapTerrainDelta(everest.worldX, x);
  const dz = wrapTerrainDelta(everest.worldZ, z);
  return Math.hypot(dx, dz) < 9800;
}

/** Computes camera-relative 3D vector to a famous peak's summit (respecting periodic 56km wrap & peakScale) */
export function getLandmarkRelativeSummit(
  flight: Pick<FlightState, 'x' | 'z' | 'alt'>,
  landmark: FamousPeakLandmark,
  peakScale = 1.0,
): { dx: number; dy: number; dz: number; horizDistM: number; dist3dM: number; summitAltM: number } {
  const dx = wrapTerrainDelta(landmark.worldX, flight.x);
  const dz = wrapTerrainDelta(landmark.worldZ, flight.z);
  const summitAltM = landmark.simSummitM * peakScale;
  const dy = summitAltM - flight.alt;
  const horizDistM = Math.hypot(dx, dz);
  const dist3dM = Math.hypot(dx, dy, dz);
  return { dx, dy, dz, horizDistM, dist3dM, summitAltM };
}

/** Finds the closest famous cloud-sea peak to the player's current world position */
export function findNearestLandmark(
  flight: Pick<FlightState, 'x' | 'z' | 'alt'>,
  peakScale = 1.0,
): { landmark: FamousPeakLandmark; distM: number; horizDistM: number; summitAltM: number } {
  let best = FAMOUS_PEAK_LANDMARKS[0];
  let bestDist = Infinity;
  let bestHoriz = Infinity;
  let bestSummit = best.simSummitM * peakScale;

  for (const lm of FAMOUS_PEAK_LANDMARKS) {
    const rel = getLandmarkRelativeSummit(flight, lm, peakScale);
    if (rel.horizDistM < bestHoriz) {
      best = lm;
      bestDist = rel.dist3dM;
      bestHoriz = rel.horizDistM;
      bestSummit = rel.summitAltM;
    }
  }
  return { landmark: best, distM: bestDist, horizDistM: bestHoriz, summitAltM: bestSummit };
}

/**
 * Computes scenic jump coordinates placing the player at an authentic altitude facing straight at the
 * famous peak's summit piercing above its signature sea of clouds.
 */
export function computeLandmarkJumpFlight(
  landmark: FamousPeakLandmark,
  peakScale = 1.0,
): Partial<FlightState> {
  const x = landmark.worldX + landmark.approachOffsetX;
  const z = landmark.worldZ + landmark.approachOffsetZ;
  const summitAlt = landmark.simSummitM * peakScale;
  const alt = Math.max(landmark.approachAltM * peakScale, summitAlt - 360);
  const dx = landmark.worldX - x;
  const dz = landmark.worldZ - z;
  const horiz = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(dx, dz);
  const pitch = clamp(Math.atan2(summitAlt - 160 - alt, horiz), -0.18, 0.14);
  return {
    x,
    z,
    alt,
    lat: landmark.lat,
    lon: landmark.lon,
    yaw,
    pitch,
    roll: 0,
    paused: false,
  };
}

/**
 * Smooth autopilot tracking toward a chosen famous peak:
 * Flies directly to a majestic summit overlook orbit scaled to each peak's real-world elevation & footprint,
 * banking smoothly into a scenic panorama circle once arrived so the player can admire & check in!
 */
export function computeLandmarkAutopilot(
  flight: FlightState,
  landmark: FamousPeakLandmark,
  peakScale = 1.0,
): {
  yawRate: number;
  pitchRate: number;
  targetSpeed: number;
  arrived: boolean;
  distanceM: number;
} {
  const rel = getLandmarkRelativeSummit(flight, landmark, peakScale);
  const orbitRadiusM = landmark.orbitRadiusM;
  const arrived = rel.horizDistM <= landmark.checkinRadiusM * 0.85;

  // Target point: far away -> aim straight toward summit flank; within orbit zone -> smooth counter-clockwise panorama orbit
  let aimDx = rel.dx;
  let aimDz = rel.dz;
  if (rel.horizDistM < orbitRadiusM + 1400) {
    const nx = rel.dx / Math.max(rel.horizDistM, 1);
    const nz = rel.dz / Math.max(rel.horizDistM, 1);
    const tx = -nz;
    const tz = nx;
    const radialErr = clamp((rel.horizDistM - orbitRadiusM) / 1400, -1, 1);
    aimDx = tx * 1800 + nx * radialErr * 1200;
    aimDz = tz * 1800 + nz * radialErr * 1200;
  }

  const desiredYaw = Math.atan2(aimDx, aimDz);
  let yawErr = ((desiredYaw - flight.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  if (yawErr < -Math.PI) yawErr += Math.PI * 2;

  // Hold authentic summit-viewing altitude matching real peak elevation (1,950m at Huangshan up to 9,050m at Everest!)
  const desiredAlt = clamp(rel.summitAltM + (arrived ? 140 : 90), 1400, 12500);
  const altErr = desiredAlt - flight.alt;
  const desiredPitch = clamp(Math.atan2(altErr, Math.max(rel.horizDistM * 0.45, 1600)), -0.26, 0.28);
  const pitchErr = desiredPitch - flight.pitch;

  const yawRate = clamp(yawErr * 1.45, -0.95, 0.95);
  const pitchRate = clamp(pitchErr * 1.5, -0.55, 0.55);

  const dist01 = smoothstep(orbitRadiusM + 400, 14000, rel.horizDistM);
  const targetSpeed = arrived ? 175 : 220 + dist01 * 215;

  return {
    yawRate,
    pitchRate,
    targetSpeed,
    arrived,
    distanceM: rel.horizDistM,
  };
}

/** Projects a famous peak's summit into normalized screen coordinates + off-screen directional edge arrow */
export function computeLandmarkScreenIndicator(
  flight: Pick<FlightState, 'x' | 'z' | 'alt'>,
  basis: CameraBasis,
  tan: [number, number],
  landmark: FamousPeakLandmark,
  peakScale = 1.0,
): { visible: boolean; screenX: number; screenY: number; edgeAngleDeg: number; distanceM: number } {
  const rel = getLandmarkRelativeSummit(flight, landmark, peakScale);
  const rx = rel.dx;
  const ry = rel.dy;
  const rz = rel.dz;

  const vx = rx * basis.right[0] + ry * basis.right[1] + rz * basis.right[2];
  const vy = rx * basis.up[0] + ry * basis.up[1] + rz * basis.up[2];
  const vz = rx * basis.fwd[0] + ry * basis.fwd[1] + rz * basis.fwd[2];

  const ndcX = vx / (Math.max(Math.abs(vz), 1) * tan[0]);
  const ndcY = vy / (Math.max(Math.abs(vz), 1) * tan[1]);
  const visible = vz > 120 && Math.abs(ndcX) <= 0.92 && Math.abs(ndcY) <= 0.9;

  if (visible) {
    return {
      visible: true,
      screenX: clamp(ndcX * 0.5 + 0.5, 0.06, 0.94),
      screenY: clamp(0.5 - ndcY * 0.5, 0.1, 0.88),
      edgeAngleDeg: 0,
      distanceM: rel.horizDistM,
    };
  }

  let dirX = vx / Math.max(tan[0], 1e-4);
  let dirY = -vy / Math.max(tan[1], 1e-4);
  if (vz < 0) {
    dirX = -dirX;
    dirY = -dirY;
  }
  const len = Math.hypot(dirX, dirY) || 1;
  dirX /= len;
  dirY /= len;

  const edgeX = clamp(0.5 + dirX * 0.42, 0.08, 0.92);
  const edgeY = clamp(0.5 + dirY * 0.36, 0.16, 0.84);
  const edgeAngleDeg = Math.atan2(dirY, dirX) / DEG;

  return {
    visible: false,
    screenX: edgeX,
    screenY: edgeY,
    edgeAngleDeg,
    distanceM: rel.horizDistM,
  };
}

export function loadLandmarkCheckins(): Record<string, LandmarkCheckinRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LANDMARK_CHECKIN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, LandmarkCheckinRecord>;
    }
  } catch {
    // Ignore storage read errors in restricted iframes
  }
  return {};
}

export function saveLandmarkCheckins(records: Record<string, LandmarkCheckinRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANDMARK_CHECKIN_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage write errors in restricted iframes
  }
}
