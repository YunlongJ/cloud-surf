import type {
  CloudShapeParams,
  CloudSpecies,
  CloudSpeciesMeta,
  EarthLandmark,
  FlightState,
  LightningBolt,
  ScenePreset,
  WeatherAtmosphere,
  WeatherMode,
} from './types';

export const DEG = Math.PI / 180;
export const WORLD_WRAP = 360000;
export const R_EARTH_M = 6371000;

export const CLOUD_SPECIES_LIST: CloudSpeciesMeta[] = [
  {
    id: 'natural_mix',
    name: '自然混生',
    latin: 'Natural Sky',
    description: '积云、层积云与高空卷云随航程自然过渡演化',
    recommendedAlt: 3950,
    defaultShape: {
      coverage: 0.45,
      towerHeight: 0.82,
      anvilSpread: 0.16,
      billowScale: 1.0,
      erosion: 0.52,
      density: 1.05,
      windShear: 0.42,
      cirrusAmount: 0.48,
      evolutionSpeed: 1.15,
      deckBias: 0.12,
      waveBanding: 0.1,
    },
  },
  {
    id: 'cumulus',
    name: '晴空积云',
    latin: 'Cumulus',
    description: '底部平坦、顶部如棉团花椰菜般蓬松翻涌',
    recommendedAlt: 3200,
    defaultShape: {
      coverage: 0.36,
      towerHeight: 0.68,
      anvilSpread: 0.08,
      billowScale: 0.92,
      erosion: 0.64,
      density: 1.15,
      windShear: 0.25,
      cirrusAmount: 0.18,
      evolutionSpeed: 0.9,
      deckBias: 0.55,
      waveBanding: 0.0,
    },
  },
  {
    id: 'cumulonimbus',
    name: '雷暴积雨云',
    latin: 'Cumulonimbus',
    description: '直冲对流层顶的巨塔云墙与展开的砧状云冠',
    recommendedAlt: 3650,
    defaultShape: {
      coverage: 0.62,
      towerHeight: 1.32,
      anvilSpread: 0.86,
      billowScale: 1.15,
      erosion: 0.56,
      density: 1.5,
      windShear: 0.48,
      cirrusAmount: 0.52,
      evolutionSpeed: 1.15,
      deckBias: 0.72,
      waveBanding: 0.05,
    },
  },
  {
    id: 'stratocumulus',
    name: '波状云海',
    latin: 'Stratocumulus',
    description: '一望无际的翻滚云毯，适合云海之上巡航',
    recommendedAlt: 3650,
    defaultShape: {
      coverage: 0.62,
      towerHeight: 0.3,
      anvilSpread: 0.05,
      billowScale: 1.12,
      erosion: 0.45,
      density: 1.08,
      windShear: 0.35,
      cirrusAmount: 0.25,
      evolutionSpeed: 0.7,
      deckBias: -0.68,
      waveBanding: 0.3,
    },
  },
  {
    id: 'altocumulus',
    name: '鱼鳞高积云',
    latin: 'Altocumulus',
    description: '中空成排波纹斑块，透出天空光隙',
    recommendedAlt: 4200,
    defaultShape: {
      coverage: 0.46,
      towerHeight: 0.34,
      anvilSpread: 0.12,
      billowScale: 0.62,
      erosion: 0.58,
      density: 0.85,
      windShear: 0.65,
      cirrusAmount: 0.32,
      evolutionSpeed: 0.85,
      deckBias: -0.45,
      waveBanding: 0.78,
    },
  },
  {
    id: 'lenticularis',
    name: '荚状飞碟云',
    latin: 'Lenticularis',
    description: '气流过山形成的层叠光滑透镜状奇云',
    recommendedAlt: 4600,
    defaultShape: {
      coverage: 0.42,
      towerHeight: 0.58,
      anvilSpread: 0.68,
      billowScale: 1.35,
      erosion: 0.16,
      density: 1.2,
      windShear: 0.78,
      cirrusAmount: 0.22,
      evolutionSpeed: 0.65,
      deckBias: 0.2,
      waveBanding: 0.95,
    },
  },
  {
    id: 'cirrus',
    name: '高空丝卷云',
    latin: 'Cirrus',
    description: '高空冰晶拉出的轻盈羽毛状丝缕云带',
    recommendedAlt: 7800,
    defaultShape: {
      coverage: 0.34,
      towerHeight: 0.22,
      anvilSpread: 0.25,
      billowScale: 1.45,
      erosion: 0.72,
      density: 0.52,
      windShear: 0.92,
      cirrusAmount: 0.98,
      evolutionSpeed: 0.95,
      deckBias: -0.82,
      waveBanding: 0.42,
    },
  },
  {
    id: 'stratus',
    name: '低空阴层云',
    latin: 'Stratus',
    description: '厚重低垂的灰白阴云层，穿出云顶即可重见阳光',
    recommendedAlt: 1080,
    defaultShape: {
      coverage: 0.76,
      towerHeight: 0.28,
      anvilSpread: 0.12,
      billowScale: 0.92,
      erosion: 0.48,
      density: 1.38,
      windShear: 0.32,
      cirrusAmount: 0.12,
      evolutionSpeed: 0.5,
      deckBias: -0.82,
      waveBanding: 0.28,
    },
  },
];

export function getSpeciesMeta(id: CloudSpecies): CloudSpeciesMeta {
  return CLOUD_SPECIES_LIST.find((s) => s.id === id) ?? CLOUD_SPECIES_LIST[0];
}

export function getWeatherAtmosphere(mode: WeatherMode): WeatherAtmosphere {
  switch (mode) {
    case 'overcast':
      return {
        overcast: 0.86,
        storm: 0.18,
        rainShafts: 0.42,
        lightningRate: 0.0,
      };
    case 'thunderstorm':
      return {
        overcast: 0.96,
        storm: 1.0,
        rainShafts: 0.85,
        lightningRate: 1.0,
      };
    case 'clear':
    default:
      return {
        overcast: 0.0,
        storm: 0.0,
        rainShafts: 0.0,
        lightningRate: 0.0,
      };
  }
}

export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: 'golden_hour',
    name: '落日霞云',
    subtitle: '金色低阳斜照云海边缘',
    weatherMode: 'clear',
    cloudSpecies: 'natural_mix',
    hour: 17.85,
    flight: { alt: 3950, pitch: -0.045, yaw: -22 * DEG, speed: 210 },
  },
  {
    id: 'thunderstorm',
    name: '雷暴风暴',
    subtitle: '积雨云巨塔内部闪雷与暗涌云墙',
    weatherMode: 'thunderstorm',
    cloudSpecies: 'cumulonimbus',
    hour: 16.8,
    flight: { alt: 3650, pitch: 0.02, yaw: -18 * DEG, speed: 235 },
  },
  {
    id: 'overcast_ceiling',
    name: '阴云压城',
    subtitle: '低空厚重灰幕与弥漫雨雾',
    weatherMode: 'overcast',
    cloudSpecies: 'stratus',
    hour: 14.5,
    flight: { alt: 1080, pitch: 0.09, yaw: 15 * DEG, speed: 175 },
  },
  {
    id: 'sea_of_clouds',
    name: '无垠云海',
    subtitle: '穿出层积云顶俯瞰金色云浪',
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    hour: 17.5,
    flight: { alt: 3800, pitch: -0.07, yaw: 24 * DEG, speed: 255 },
  },
  {
    id: 'lenticular_wave',
    name: '荚状奇云',
    subtitle: '高空层叠透镜云与柔和风切变',
    weatherMode: 'clear',
    cloudSpecies: 'lenticularis',
    hour: 7.1,
    flight: { alt: 4600, pitch: 0.01, yaw: 68 * DEG, speed: 205 },
  },
  {
    id: 'mackerel_sky',
    name: '鱼鳞波云',
    subtitle: '晴朗高积云波带与日光透隙',
    weatherMode: 'clear',
    cloudSpecies: 'altocumulus',
    hour: 11.2,
    flight: { alt: 4100, pitch: 0.05, yaw: -45 * DEG, speed: 190 },
  },
  {
    id: 'night_lightning',
    name: '夜幕惊雷',
    subtitle: '月夜暴风云层中划破天际的电弧',
    weatherMode: 'thunderstorm',
    cloudSpecies: 'cumulonimbus',
    hour: 23.2,
    flight: { alt: 3500, pitch: 0.02, yaw: -120 * DEG, speed: 230 },
  },
  {
    id: 'cirrus_strato',
    name: '平流层卷云',
    subtitle: '万米高空丝缕冰晶云与地球弧线',
    weatherMode: 'clear',
    cloudSpecies: 'cirrus',
    hour: 13.5,
    flight: { alt: 10800, pitch: -0.14, yaw: 42 * DEG, speed: 410 },
  },
];

export const EARTH_LANDMARKS: EarthLandmark[] = [
  { id: 'fuji', name: '富士山云海', region: '日本本州', lat: 35.3606, lon: 138.7274, alt: 4100, recommendedHour: 17.65 },
  { id: 'everest', name: '珠穆朗玛峰', region: '喜马拉雅', lat: 27.9881, lon: 86.925, alt: 6900, recommendedHour: 17.45 },
  { id: 'alps', name: '少女峰云脊', region: '瑞士阿尔卑斯', lat: 46.5475, lon: 7.9826, alt: 4400, recommendedHour: 18.1 },
  { id: 'iceland', name: '雷克雅未克', region: '冰岛高纬', lat: 64.1466, lon: -21.9426, alt: 3300, recommendedHour: 19.8 },
  { id: 'hawaii', name: '茂宜岛云洋', region: '太平洋夏威夷', lat: 20.7097, lon: -156.2533, alt: 3600, recommendedHour: 17.55 },
  { id: 'south_sea', name: '南海晴空', region: '热带云塔', lat: 18.2528, lon: 109.5119, alt: 3500, recommendedHour: 16.8 },
];

export const TIME_SPEED_OPTIONS = [
  { id: 'pause', label: '静止', speed: 0 },
  { id: 'drift', label: '缓流日落', speed: 0.08 },
  { id: 'sunset', label: '落日流逝', speed: 0.24 },
  { id: 'fast', label: '极速昼夜', speed: 0.65 },
] as const;

export const INITIAL_FLIGHT: FlightState = {
  x: 1200,
  z: -200,
  alt: 3950,
  lat: 35.3606,
  lon: 138.7274,
  // Face WNW (-74 deg) right toward the golden setting sun over the cloud horizon!
  yaw: -74 * DEG,
  pitch: -0.025,
  roll: 0,
  speed: 210,
  paused: false,
  autoCruise: true,
};

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function modPos(a: number, m: number): number {
  return ((a % m) + m) % m;
}

/** Fastest fighter-jet afterburner ceiling (~1,656 km/h, Mach 1.48 at altitude) */
export const MAX_FIGHTER_SPEED_MS = 460;
/** Fighter military-power / afterburner detent (~1,116 km/h); pushing past lights full afterburner */
export const MIL_POWER_SPEED_MS = 310;

export function sliderToSpeed(v: number): number {
  if (v < 0.002) return 0;
  return 20 * Math.pow(MAX_FIGHTER_SPEED_MS / 20, clamp(v, 0, 1));
}

export function speedToSlider(speedMs: number): number {
  if (speedMs <= 20) return 0;
  return clamp(Math.log(speedMs / 20) / Math.log(MAX_FIGHTER_SPEED_MS / 20), 0, 1);
}

export interface FighterPropulsionStep {
  speed: number;
  accelMs2: number;
  /** Signed visceral thrust/brake impulse (-1 = hard airbrake, 0 = steady cruise, +1 = full afterburner punch) */
  thrustKick: number;
  /** 0..1 afterburner engagement intensity */
  afterburner: number;
}

/**
 * Authentic fighter-jet propulsion & aerodynamic braking model:
 * - Military power (0..310 m/s): crisp turbofan spool-up (~68 m/s²)
 * - Afterburner (>310..460 m/s): punchy surge kick (~118-145 m/s²) with subtle gravity dive energy exchange
 * - Deceleration: aerodynamic airbrakes + quadratic Mach drag (~85-215 m/s²)
 */
export function stepFighterPropulsion(
  currentSpeed: number,
  targetSpeed: number,
  pitchRad: number,
  dt: number,
  paused: boolean,
): FighterPropulsionStep {
  const safeCurrent = clamp(currentSpeed, 0, MAX_FIGHTER_SPEED_MS);
  const safeTarget = clamp(targetSpeed, 0, MAX_FIGHTER_SPEED_MS);
  if (paused || dt <= 0) {
    return {
      speed: safeCurrent,
      accelMs2: 0,
      thrustKick: 0,
      afterburner: smoothstep(MIL_POWER_SPEED_MS - 12, MAX_FIGHTER_SPEED_MS, safeCurrent),
    };
  }

  const safeDt = clamp(dt, 0.001, 0.1);
  const diff = safeTarget - safeCurrent;
  const machFrac = safeCurrent / MAX_FIGHTER_SPEED_MS;
  // Subtle dive/climb gravity energy assist (diving accelerates faster, steep climb resists slightly)
  const gravityBoost = -Math.sin(pitchRad) * 14.0;

  let accelMs2 = 0;
  if (Math.abs(diff) > 0.35) {
    if (diff > 0) {
      const engagingAB = safeTarget > MIL_POWER_SPEED_MS;
      // High-punch jet thrust curve: strong initial kick tapering cleanly into target speed
      const baseThrust = engagingAB ? 132 : 76;
      const machDragFactor = 1.0 - machFrac * machFrac * 0.24;
      const maxAccel = Math.max(28, baseThrust * machDragFactor + gravityBoost);
      const desiredAccel = clamp(diff * (engagingAB ? 2.85 : 2.25), 0, maxAccel);
      accelMs2 = desiredAccel;
    } else {
      // Fighter airbrake + quadratic aerodynamic drag bite
      const maxDecel = Math.max(40, 82 + machFrac * machFrac * 138 - gravityBoost);
      const desiredDecel = clamp(-diff * 2.7, 0, maxDecel);
      accelMs2 = -desiredDecel;
    }
  }

  let nextSpeed = safeCurrent + accelMs2 * safeDt;
  if ((diff > 0 && nextSpeed > safeTarget) || (diff < 0 && nextSpeed < safeTarget)) {
    nextSpeed = safeTarget;
    accelMs2 = (nextSpeed - safeCurrent) / safeDt;
  }
  nextSpeed = clamp(nextSpeed, 0, MAX_FIGHTER_SPEED_MS);

  const abNorm = smoothstep(MIL_POWER_SPEED_MS - 15, MAX_FIGHTER_SPEED_MS, Math.max(nextSpeed, safeTarget));
  const rawKick =
    accelMs2 >= 0
      ? clamp((accelMs2 / 105) * (0.85 + abNorm * 0.35), 0, 1)
      : -clamp((-accelMs2) / 135, 0, 1);

  return {
    speed: nextSpeed,
    accelMs2,
    thrustKick: rawKick,
    afterburner: smoothstep(MIL_POWER_SPEED_MS - 12, MAX_FIGHTER_SPEED_MS, nextSpeed),
  };
}

export function formatHour(hour: number): string {
  const h = modPos(hour, 24);
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function stepEarthCoordinates(
  lat: number,
  lon: number,
  dxEastM: number,
  dzNorthM: number,
): { lat: number; lon: number } {
  const dLat = (dzNorthM / R_EARTH_M) * (180 / Math.PI);
  const nextLat = clamp(lat + dLat, -84.9, 84.9);
  const cosLat = Math.max(0.08, Math.cos(nextLat * DEG));
  const dLon = (dxEastM / (R_EARTH_M * cosLat)) * (180 / Math.PI);
  let nextLon = ((lon + dLon + 180) % 360 + 360) % 360 - 180;
  if (nextLon === -180 && dLon > 0) nextLon = 180;
  return { lat: nextLat, lon: nextLon };
}

export function computeCompassHeadingDeg(yaw: number): number {
  return Math.round(modPos(yaw / DEG, 360)) % 360;
}

export function formatHeadingCardinal(headingDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(modPos(headingDeg, 360) / 45) % 8;
  return dirs[idx];
}

export function formatLat(lat: number): string {
  const hemi = lat >= 0 ? 'N' : 'S';
  return `${Math.abs(lat).toFixed(2)}°${hemi}`;
}

export function formatLon(lon: number): string {
  const hemi = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lon).toFixed(2)}°${hemi}`;
}

export function computeSunYaw(hour: number, latDeg = 35.36): number {
  const cel = computeCelestial(
    hour,
    { overcast: 0, storm: 0, rainShafts: 0, lightningRate: 0 },
    4000,
    CLOUD_SPECIES_LIST[0].defaultShape,
    latDeg,
  );
  return Math.atan2(cel.sun[0], cel.sun[2]);
}

export interface CelestialState {
  sun: [number, number, number];
  moon: [number, number, number];
  sunEl: number;
  moonEl: number;
  night: number;
  lightDir: [number, number, number];
  lightIntensity: [number, number, number];
  /** Full unattenuated solar/lunar radiance above the cloud deck (for sunlit cloud tops & above-cloud sky) */
  topLightIntensity: [number, number, number];
  useSun: boolean;
}

/**
 * Computes the physical upper shell altitude (m) corresponding to a local cloud-sea base altitude.
 * Low valley cloud seas (e.g. Huangshan 760m base) cap around ~4.8km so 1,860m peaks pierce cleanly above;
 * default 1,350m base preserves the classic 9,400m convective troposphere; Himalayan 4,200m base extends to 10,400m.
 */
export function computeCloudShellTopM(cloudBaseM = 1350): number {
  if (cloudBaseM <= 1350) {
    const t = clamp((cloudBaseM - 760) / (1350 - 760), 0, 1);
    return 3400 + t * (9400 - 3400);
  }
  const t = clamp((cloudBaseM - 1350) / (4200 - 1350), 0, 1);
  return clamp(9400 + t * (10400 - 9400), 9400, 10800);
}

/**
 * Estimate the physical altitude (m) of the main cloud ceiling top based on cloud shape and local cloud base.
 */
export function computeCloudDeckTopM(
  shape: Pick<CloudShapeParams, 'towerHeight' | 'deckBias'>,
  cloudBaseM = 1350,
): number {
  const deckFrac = clamp(
    0.18 + clamp(shape.towerHeight, 0.15, 1.35) * 0.42 + Math.max(0, shape.deckBias) * 0.18,
    0.22,
    0.9,
  );
  const shellTop = computeCloudShellTopM(cloudBaseM);
  return cloudBaseM + deckFrac * (shellTop - cloudBaseM);
}

/**
 * Returns 0 when flying below the cloud deck, transitioning smoothly to 1 once breaking out above cloud tops.
 */
export function computeAboveCloudFactor(
  altM: number,
  shape: Pick<CloudShapeParams, 'towerHeight' | 'deckBias'>,
  cloudBaseM = 1350,
): number {
  const topM = computeCloudDeckTopM(shape, cloudBaseM);
  return smoothstep(topM - 550, topM + 450, altM);
}

export function computeCelestial(
  hour: number,
  atmosphere: WeatherAtmosphere,
  altM = 1200,
  shape: Pick<CloudShapeParams, 'towerHeight' | 'deckBias'> = CLOUD_SPECIES_LIST[0].defaultShape,
  latDeg = 35.36,
  cloudBaseM = 1350,
): CelestialState {
  const lat = clamp(latDeg, -82, 82) * DEG;
  const cosLat = Math.max(0.08, Math.cos(lat));
  const dec = 12 * DEG;
  const H = ((hour - 12) / 24) * 2 * Math.PI;
  const sinE = Math.sin(lat) * Math.sin(dec) + cosLat * Math.cos(dec) * Math.cos(H);
  const sunEl = Math.asin(clamp(sinE, -1, 1));
  const az = Math.atan2(
    -Math.sin(H) * Math.cos(dec),
    (Math.sin(dec) - Math.sin(lat) * sinE) / cosLat,
  );
  const sun: [number, number, number] = [
    Math.cos(sunEl) * Math.sin(az),
    Math.sin(sunEl),
    Math.cos(sunEl) * Math.cos(az),
  ];

  const dm = -14 * DEG;
  const Hm = H + Math.PI * 1.04;
  const sm = Math.sin(lat) * Math.sin(dm) + cosLat * Math.cos(dm) * Math.cos(Hm);
  const moonEl = Math.asin(clamp(sm, -1, 1));
  const azm = Math.atan2(
    -Math.sin(Hm) * Math.cos(dm),
    (Math.sin(dm) - Math.sin(lat) * sm) / cosLat,
  );
  const moon: [number, number, number] = [
    Math.cos(moonEl) * Math.sin(azm),
    Math.sin(moonEl),
    Math.cos(moonEl) * Math.cos(azm),
  ];

  const sunW = smoothstep(-12 * DEG, -1 * DEG, sunEl);
  const moonUp = smoothstep(-3 * DEG, 3 * DEG, moonEl);
  const night = 1 - smoothstep(-10 * DEG, -3 * DEG, sunEl);

  // Overcast & storm only attenuate radiance BELOW the thick cloud deck!
  // Climbing above the cloud tops restores full bright sunlight and blue sky.
  const aboveCloud = computeAboveCloudFactor(altM, shape, cloudBaseM);
  const belowCloud = 1 - aboveCloud;
  const effOvercast = atmosphere.overcast * belowCloud;
  const effStorm = atmosphere.storm * belowCloud;

  const weatherAtten = 1 - effOvercast * 0.48 - effStorm * 0.24;
  const fullSunI = 22 * sunW;
  const fullMoonI = 0.12 * moonUp + 0.004;
  const moonI = fullMoonI * (1 - effOvercast * 0.35);
  const sunI = fullSunI * Math.max(0.24, weatherAtten);

  const useSun = fullSunI * 0.025 >= fullMoonI;
  const lightDir = useSun ? sun : moon;

  let lightIntensity: [number, number, number];
  let topLightIntensity: [number, number, number];
  if (useSun) {
    const coolR = 1 - effOvercast * 0.12 - effStorm * 0.14;
    const coolG = 1 - effOvercast * 0.05 - effStorm * 0.08;
    const coolB = 1 + effOvercast * 0.06 + effStorm * 0.12;
    lightIntensity = [sunI * coolR, sunI * coolG, sunI * coolB];
    topLightIntensity = [fullSunI, fullSunI, fullSunI];
  } else {
    lightIntensity = [moonI * 0.84, moonI * 0.96, moonI * 1.24];
    topLightIntensity = [fullMoonI * 0.84, fullMoonI * 0.96, fullMoonI * 1.24];
  }

  return {
    sun,
    moon,
    sunEl,
    moonEl,
    night,
    lightDir,
    lightIntensity,
    topLightIntensity,
    useSun,
  };
}

export interface CameraBasis {
  fwd: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
}

export function computeCameraBasis(yaw: number, pitch: number, roll: number): CameraBasis {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const fwd: [number, number, number] = [sy * cp, sp, cy * cp];
  const r0: [number, number, number] = [cy, 0, -sy];
  // cross(fwd, r0)
  const u0: [number, number, number] = [
    fwd[1] * r0[2] - fwd[2] * r0[1],
    fwd[2] * r0[0] - fwd[0] * r0[2],
    fwd[0] * r0[1] - fwd[1] * r0[0],
  ];

  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const right: [number, number, number] = [
    r0[0] * cr + u0[0] * sr,
    r0[1] * cr + u0[1] * sr,
    r0[2] * cr + u0[2] * sr,
  ];
  const up: [number, number, number] = [
    u0[0] * cr - r0[0] * sr,
    u0[1] * cr - r0[1] * sr,
    u0[2] * cr - r0[2] * sr,
  ];

  return { fwd, right, up };
}

/**
 * Compute camera half-tangent FOV for both landscape and portrait viewports.
 * Supports subtle dynamic fighter-jet thrust FOV kick (`fovBoostDeg`, e.g. -3..+11 deg).
 */
export function computeViewportTan(
  width: number,
  height: number,
  fovBoostDeg = 0,
): [number, number] {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  // Natural ~45 deg vertical FOV (~67-73 deg horizontal on desktop, ~40mm cinematic lens)
  // instead of an overly wide panoramic action-cam lens, making peaks, clouds & creatures feel closer and grander
  const halfFovDeg = clamp(22.5 + fovBoostDeg * 0.36, 18.5, 29.5);
  const baseTan = Math.tan(halfFovDeg * DEG);
  if (safeW < safeH) {
    const tanX = baseTan * 0.90;
    const tanY = tanX * (safeH / safeW);
    return [tanX, Math.min(tanY, 1.18)];
  }
  return [baseTan * (safeW / safeH), baseTan];
}

export interface DragSteeringResult {
  yawDelta: number;
  pitchDelta: number;
  yawImpulse: number;
  pitchImpulse: number;
}

/**
 * Orientation-independent direct + gentle-inertia drag steering.
 * Uses min(width, height) so portrait and landscape touch/mouse drags have identical feel
 * without velocity runaway on high-refresh-rate mobile screens.
 */
export function computeDragSteeringDelta(
  dx: number,
  dy: number,
  viewportMinDim: number,
): DragSteeringResult {
  const scale = 1.65 / Math.max(viewportMinDim, 320);
  const yawDelta = clamp(dx * scale, -0.35, 0.35);
  const pitchDelta = clamp(-dy * scale * 0.85, -0.28, 0.28);
  return {
    yawDelta,
    pitchDelta,
    yawImpulse: clamp(dx * scale * 2.1, -1.25, 1.25),
    pitchImpulse: clamp(-dy * scale * 1.6, -0.95, 0.95),
  };
}

export interface FlightInput {
  yawRate: number;
  pitchRate: number;
  idleSeconds: number;
  time: number;
}

export function stepFlightState(
  state: FlightState,
  input: FlightInput,
  dt: number,
): { next: FlightState; yawVel: number; pitchVel: number } {
  let yawV = clamp(input.yawRate, -1.55, 1.55);
  let pitchV = clamp(input.pitchRate, -1.15, 1.15);

  if (state.autoCruise && !state.paused && input.idleSeconds > 8.0) {
    yawV += Math.sin(input.time * 0.06) * dt * 0.045;
    const targetPitch =
      state.alt > 8800 ? -0.1 : state.alt < 1900 ? 0.06 : -0.03 + 0.04 * Math.sin(input.time * 0.045);
    pitchV += (targetPitch - state.pitch) * dt * 0.28;
  }

  const yaw = state.yaw + yawV * dt;
  const pitch = clamp(state.pitch + pitchV * dt, -1.22, 1.22);
  // Smooth cinematic aircraft banking strictly clamped to +-24 degrees (never flips horizon)
  const targetRoll = clamp(-yawV * 0.34, -0.42, 0.42);
  const roll = clamp(state.roll + (targetRoll - state.roll) * Math.min(1, dt * 3.8), -0.42, 0.42);

  const damp = Math.exp(-dt * 4.6);
  yawV *= damp;
  pitchV *= damp;

  const basis = computeCameraBasis(yaw, pitch, roll);
  const vel = state.paused ? 0 : state.speed;
  const dx = basis.fwd[0] * vel * dt;
  const dz = basis.fwd[2] * vel * dt;
  const x = state.x + dx;
  const z = state.z + dz;
  const alt = clamp(state.alt + basis.fwd[1] * vel * dt, 220, 22000);
  const geo = stepEarthCoordinates(state.lat, state.lon, dx, dz);

  return {
    next: {
      ...state,
      x,
      z,
      alt,
      lat: geo.lat,
      lon: geo.lon,
      yaw,
      pitch,
      roll,
    },
    yawVel: yawV,
    pitchVel: pitchV,
  };
}

export function createEmptyBolt(): LightningBolt {
  return {
    active: false,
    x: 0,
    y: 3500,
    z: 0,
    endX: 0,
    endY: 800,
    endZ: 0,
    intensity: 0,
    age: 0,
    duration: 0.6,
    boltSeed: 1,
    hasBolt: 0,
    distance: 8000,
  };
}

/**
 * Multi-stroke natural lightning envelope: sharp initial surge + 1-2 decaying restrikes.
 */
export function evaluateLightningEnvelope(age: number, duration: number, seed: number): number {
  if (age < 0 || age >= duration) return 0;
  const u = age / duration;
  // Primary return stroke
  const main = Math.exp(-u * 9.5) * smoothstep(0.0, 0.035, u);
  // Secondary restrike pulse
  const p2Start = 0.22 + (seed % 17) * 0.01;
  const p2 = u > p2Start ? Math.exp(-(u - p2Start) * 14.0) * 0.82 : 0;
  // Tertiary flicker
  const p3Start = 0.48 + (seed % 11) * 0.012;
  const p3 = u > p3Start ? Math.exp(-(u - p3Start) * 16.0) * 0.48 : 0;
  const flicker = 0.85 + 0.15 * Math.sin(age * 95 + seed * 3.1);
  return clamp((main + p2 + p3) * flicker, 0, 1);
}

export function spawnLightningBolt(
  flight: FlightState,
  windOffset: number,
  seedCounter: number,
  rand: () => number = Math.random,
  forceFrontVisible = false,
): LightningBolt {
  const basis = computeCameraBasis(flight.yaw, flight.pitch, 0);
  // Horizontal forward direction
  const fx = basis.fwd[0];
  const fz = basis.fwd[2];
  const fl = Math.hypot(fx, fz) || 1;
  const hfx = fx / fl;
  const hfz = fz / fl;
  const hrx = basis.right[0];
  const hrz = basis.right[2];

  const dist = forceFrontVisible ? 3800 + rand() * 3400 : 3600 + rand() * 11000;
  const spread = forceFrontVisible ? (rand() - 0.5) * 0.52 : (rand() - 0.5) * 1.25;
  const dx = (hfx + hrx * spread) * dist;
  const dz = (hfz + hrz * spread) * dist;

  const startX = flight.x + windOffset + dx;
  const startZ = flight.z + windOffset * 0.35 + dz;
  const startY = Math.max(flight.alt + 1200, 3600) + rand() * 1800;

  // 82% visible forked bolt (cloud-to-ground or tall diagonal cloud-to-cloud), 18% pure intra-cloud sheet flash
  const hasBolt = forceFrontVisible || rand() < 0.82 ? 1 : 0;
  const isCloudToCloud = !forceFrontVisible && rand() < 0.28;
  const endY = isCloudToCloud
    ? startY - 1200 - rand() * 1400
    : Math.max(150, Math.min(flight.alt - 1900, 1400) + rand() * 500);
  const endX = startX + (rand() - 0.5) * (isCloudToCloud ? 3800 : 1200);
  const endZ = startZ + (rand() - 0.5) * (isCloudToCloud ? 3800 : 1200);

  return {
    active: true,
    x: startX,
    y: startY,
    z: startZ,
    endX,
    endY,
    endZ,
    intensity: 1,
    age: 0,
    duration: 0.55 + rand() * 0.55,
    boltSeed: seedCounter * 13.7 + rand() * 100,
    hasBolt,
    distance: dist,
  };
}

export function stepLightningBolts(
  bolts: LightningBolt[],
  dt: number,
  stormStrength: number,
  lightningRate: number,
  flight: FlightState,
  windOffset: number,
  nextTimer: { value: number },
  counter: { value: number },
  rand: () => number = Math.random,
): { bolts: LightningBolt[]; triggeredBolt: LightningBolt | null } {
  let triggeredBolt: LightningBolt | null = null;

  for (let i = 0; i < bolts.length; i++) {
    const b = bolts[i];
    if (!b.active) continue;
    b.age += dt;
    if (b.age >= b.duration) {
      b.active = false;
      b.intensity = 0;
    } else {
      b.intensity = evaluateLightningEnvelope(b.age, b.duration, b.boltSeed);
    }
  }

  if (stormStrength > 0.25 && lightningRate > 0.01) {
    nextTimer.value -= dt * stormStrength * lightningRate;
    if (nextTimer.value <= 0) {
      const slot = bolts.findIndex((b) => !b.active);
      if (slot >= 0) {
        counter.value += 1;
        const spawned = spawnLightningBolt(flight, windOffset, counter.value, rand, false);
        bolts[slot] = spawned;
        triggeredBolt = spawned;
      }
      nextTimer.value = 1.6 + rand() * 3.8;
    }
  }

  return { bolts, triggeredBolt };
}

export function lerpShape(a: CloudShapeParams, b: CloudShapeParams, t: number): CloudShapeParams {
  const k = clamp(t, 0, 1);
  const mix = (x: number, y: number) => x + (y - x) * k;
  return {
    coverage: mix(a.coverage, b.coverage),
    towerHeight: mix(a.towerHeight, b.towerHeight),
    anvilSpread: mix(a.anvilSpread, b.anvilSpread),
    billowScale: mix(a.billowScale, b.billowScale),
    erosion: mix(a.erosion, b.erosion),
    density: mix(a.density, b.density),
    windShear: mix(a.windShear, b.windShear),
    cirrusAmount: mix(a.cirrusAmount, b.cirrusAmount),
    evolutionSpeed: mix(a.evolutionSpeed, b.evolutionSpeed),
    deckBias: mix(a.deckBias, b.deckBias),
    waveBanding: mix(a.waveBanding, b.waveBanding),
  };
}
