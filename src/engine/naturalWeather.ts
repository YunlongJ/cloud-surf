import { clamp, getSpeciesMeta, getWeatherAtmosphere, lerpShape, smoothstep } from './presets';
import type { CloudShapeParams, CloudSpecies, WeatherAtmosphere, WeatherMode } from './types';

export type NaturalWeatherRegimeId =
  | 'clear_cumulus'
  | 'sea_of_clouds'
  | 'high_waves'
  | 'high_cirrus'
  | 'overcast_deck'
  | 'thunderstorm_cell';

export interface NaturalWeatherRegime {
  id: NaturalWeatherRegimeId;
  label: string;
  weatherMode: WeatherMode;
  cloudSpecies: CloudSpecies;
  /** Natural long-run climate probability weight (sums to 1.0) */
  initialWeight: number;
  /** Natural dwell range in seconds before the next weather front begins rolling in */
  dwellSec: [number, number];
  /** Smooth atmospheric transition duration in seconds */
  transitionSec: [number, number];
  shapeBase: CloudShapeParams;
  atmoBase: WeatherAtmosphere;
  /** Markov transition weights to subsequent meteorologically plausible regimes */
  nextWeights: Record<NaturalWeatherRegimeId, number>;
}

export const NATURAL_WEATHER_REGIMES: Record<NaturalWeatherRegimeId, NaturalWeatherRegime> = {
  clear_cumulus: {
    id: 'clear_cumulus',
    label: '晴空积云',
    weatherMode: 'clear',
    cloudSpecies: 'natural_mix',
    initialWeight: 0.34,
    dwellSec: [42, 76],
    transitionSec: [16, 26],
    shapeBase: {
      ...getSpeciesMeta('natural_mix').defaultShape,
      coverage: 0.42,
      towerHeight: 0.78,
      cirrusAmount: 0.42,
    },
    atmoBase: getWeatherAtmosphere('clear'),
    nextWeights: {
      clear_cumulus: 0.24,
      sea_of_clouds: 0.28,
      high_waves: 0.22,
      high_cirrus: 0.12,
      overcast_deck: 0.12,
      thunderstorm_cell: 0.02,
    },
  },
  sea_of_clouds: {
    id: 'sea_of_clouds',
    label: '层积云海',
    weatherMode: 'clear',
    cloudSpecies: 'stratocumulus',
    initialWeight: 0.22,
    dwellSec: [40, 72],
    transitionSec: [18, 28],
    shapeBase: {
      ...getSpeciesMeta('stratocumulus').defaultShape,
      coverage: 0.58,
      towerHeight: 0.38,
      cirrusAmount: 0.28,
    },
    atmoBase: {
      overcast: 0.14,
      storm: 0.0,
      rainShafts: 0.0,
      lightningRate: 0.0,
    },
    nextWeights: {
      clear_cumulus: 0.34,
      sea_of_clouds: 0.14,
      high_waves: 0.16,
      high_cirrus: 0.06,
      overcast_deck: 0.25,
      thunderstorm_cell: 0.05,
    },
  },
  high_waves: {
    id: 'high_waves',
    label: '高积波云',
    weatherMode: 'clear',
    cloudSpecies: 'altocumulus',
    initialWeight: 0.16,
    dwellSec: [36, 66],
    transitionSec: [16, 26],
    shapeBase: {
      ...getSpeciesMeta('altocumulus').defaultShape,
      coverage: 0.45,
      waveBanding: 0.72,
      cirrusAmount: 0.36,
    },
    atmoBase: getWeatherAtmosphere('clear'),
    nextWeights: {
      clear_cumulus: 0.36,
      sea_of_clouds: 0.22,
      high_waves: 0.10,
      high_cirrus: 0.14,
      overcast_deck: 0.15,
      thunderstorm_cell: 0.03,
    },
  },
  high_cirrus: {
    id: 'high_cirrus',
    label: '晴空卷云',
    weatherMode: 'clear',
    cloudSpecies: 'cirrus',
    initialWeight: 0.10,
    dwellSec: [34, 60],
    transitionSec: [16, 24],
    shapeBase: {
      ...getSpeciesMeta('cirrus').defaultShape,
      coverage: 0.34,
      density: 0.62,
      cirrusAmount: 0.92,
    },
    atmoBase: getWeatherAtmosphere('clear'),
    nextWeights: {
      clear_cumulus: 0.42,
      sea_of_clouds: 0.18,
      high_waves: 0.24,
      high_cirrus: 0.06,
      overcast_deck: 0.09,
      thunderstorm_cell: 0.01,
    },
  },
  overcast_deck: {
    id: 'overcast_deck',
    label: '阴云厚层',
    weatherMode: 'overcast',
    cloudSpecies: 'stratus',
    initialWeight: 0.12,
    dwellSec: [36, 68],
    transitionSec: [20, 32],
    shapeBase: {
      ...getSpeciesMeta('stratus').defaultShape,
      coverage: 0.74,
      density: 1.32,
      towerHeight: 0.34,
    },
    atmoBase: getWeatherAtmosphere('overcast'),
    nextWeights: {
      clear_cumulus: 0.24,
      sea_of_clouds: 0.30,
      high_waves: 0.08,
      high_cirrus: 0.04,
      overcast_deck: 0.12,
      thunderstorm_cell: 0.22,
    },
  },
  thunderstorm_cell: {
    id: 'thunderstorm_cell',
    label: '雷暴对流',
    weatherMode: 'thunderstorm',
    cloudSpecies: 'cumulonimbus',
    initialWeight: 0.06,
    dwellSec: [32, 58],
    transitionSec: [18, 28],
    shapeBase: {
      ...getSpeciesMeta('cumulonimbus').defaultShape,
      coverage: 0.64,
      towerHeight: 1.28,
      anvilSpread: 0.82,
      density: 1.46,
    },
    atmoBase: getWeatherAtmosphere('thunderstorm'),
    nextWeights: {
      clear_cumulus: 0.22,
      sea_of_clouds: 0.24,
      high_waves: 0.06,
      high_cirrus: 0.02,
      overcast_deck: 0.40,
      thunderstorm_cell: 0.06,
    },
  },
};

const REGIME_IDS: NaturalWeatherRegimeId[] = [
  'clear_cumulus',
  'sea_of_clouds',
  'high_waves',
  'high_cirrus',
  'overcast_deck',
  'thunderstorm_cell',
];

function lerpAtmo(a: WeatherAtmosphere, b: WeatherAtmosphere, t: number): WeatherAtmosphere {
  const k = clamp(t, 0, 1);
  return {
    overcast: a.overcast + (b.overcast - a.overcast) * k,
    storm: a.storm + (b.storm - a.storm) * k,
    rainShafts: a.rainShafts + (b.rainShafts - a.rainShafts) * k,
    lightningRate: a.lightningRate + (b.lightningRate - a.lightningRate) * k,
  };
}

/** Add subtle, meteorologically valid natural jitter to a regime's base cloud shape */
function jitterShape(base: CloudShapeParams, rng: () => number): CloudShapeParams {
  const j = (amp: number) => (rng() - 0.5) * 2 * amp;
  return {
    coverage: clamp(base.coverage + j(0.06), 0.18, 0.88),
    towerHeight: clamp(base.towerHeight + j(0.10), 0.18, 1.36),
    anvilSpread: clamp(base.anvilSpread + j(0.08), 0.02, 0.94),
    billowScale: clamp(base.billowScale + j(0.12), 0.55, 1.55),
    erosion: clamp(base.erosion + j(0.07), 0.16, 0.82),
    density: clamp(base.density + j(0.10), 0.45, 1.65),
    windShear: clamp(base.windShear + j(0.12), 0.12, 0.94),
    cirrusAmount: clamp(base.cirrusAmount + j(0.14), 0.08, 0.98),
    // Calm atmospheric evolution speed so nearby clouds never churn or pop abruptly
    evolutionSpeed: clamp(base.evolutionSpeed * 0.58 + j(0.08), 0.25, 0.78),
    deckBias: clamp(base.deckBias + j(0.12), -0.88, 0.85),
    waveBanding: clamp(base.waveBanding + j(0.10), 0.0, 0.96),
  };
}

function jitterAtmo(base: WeatherAtmosphere, rng: () => number): WeatherAtmosphere {
  const j = (amp: number) => (rng() - 0.5) * 2 * amp;
  return {
    overcast: base.overcast > 0.02 ? clamp(base.overcast + j(0.08), 0, 1) : 0,
    storm: base.storm > 0.02 ? clamp(base.storm + j(0.12), 0, 1) : 0,
    rainShafts: base.rainShafts > 0.02 ? clamp(base.rainShafts + j(0.12), 0, 1) : 0,
    lightningRate: base.lightningRate > 0.02 ? clamp(base.lightningRate + j(0.25), 0.25, 1.5) : 0,
  };
}

export function pickWeightedRegime(
  weights: Record<NaturalWeatherRegimeId, number>,
  rng: () => number = Math.random,
): NaturalWeatherRegimeId {
  let total = 0;
  for (const id of REGIME_IDS) {
    total += Math.max(0, weights[id] ?? 0);
  }
  if (total <= 0) return 'clear_cumulus';
  let r = rng() * total;
  for (const id of REGIME_IDS) {
    r -= Math.max(0, weights[id] ?? 0);
    if (r <= 0) return id;
  }
  return REGIME_IDS[REGIME_IDS.length - 1];
}

export function pickInitialNaturalRegime(rng: () => number = Math.random): NaturalWeatherRegimeId {
  const weights = {} as Record<NaturalWeatherRegimeId, number>;
  for (const id of REGIME_IDS) {
    weights[id] = NATURAL_WEATHER_REGIMES[id].initialWeight;
  }
  return pickWeightedRegime(weights, rng);
}

/** Spatial distance ahead of camera where a newly approaching weather front starts (34 km over horizon) */
export const FRONT_START_DIST_M = 34000;
/** Spatial distance behind camera where the old weather regime has fully passed (-24 km) */
export const FRONT_END_DIST_M = -24000;

export interface NaturalWeatherState {
  currentId: NaturalWeatherRegimeId;
  targetId: NaturalWeatherRegimeId;
  fromShape: CloudShapeParams;
  targetShape: CloudShapeParams;
  fromAtmo: WeatherAtmosphere;
  targetAtmo: WeatherAtmosphere;
  /** Seconds elapsed in current dwell phase */
  phaseElapsed: number;
  /** Dwell duration before next distant front forms on the horizon (seconds) */
  dwellDuration: number;
  /** Whether a spatial far-to-near weather front is currently sweeping across the sky */
  transitioning: boolean;
  /** Nominal transition duration (seconds) */
  transitionDuration: number;
  /** Signed distance (m) from camera to approaching weather front plane (+34km ahead -> 0 overhead -> -24km behind) */
  frontDistM: number;
  /** Unit horizontal normal vector pointing toward the approaching weather front (East X, North Z) */
  frontDirX: number;
  frontDirZ: number;
  /** Continuous atmospheric breathing clock (seconds) */
  breathClock: number;
  /** Camera-local live output parameters (reflects air mass directly at the observer!) */
  shape: CloudShapeParams;
  atmosphere: WeatherAtmosphere;
  weatherMode: WeatherMode;
  cloudSpecies: CloudSpecies;
  label: string;
}

export function createNaturalWeatherState(
  rng: () => number = Math.random,
  forcedInitialId?: NaturalWeatherRegimeId,
): NaturalWeatherState {
  const id = forcedInitialId ?? pickInitialNaturalRegime(rng);
  const regime = NATURAL_WEATHER_REGIMES[id];
  const shape = jitterShape(regime.shapeBase, rng);
  const atmo = jitterAtmo(regime.atmoBase, rng);
  const dwellDuration =
    regime.dwellSec[0] + rng() * (regime.dwellSec[1] - regime.dwellSec[0]);

  return {
    currentId: id,
    targetId: id,
    fromShape: shape,
    targetShape: shape,
    fromAtmo: atmo,
    targetAtmo: atmo,
    phaseElapsed: 0,
    dwellDuration,
    transitioning: false,
    transitionDuration: 120,
    frontDistM: FRONT_START_DIST_M,
    frontDirX: -0.96,
    frontDirZ: 0.28,
    breathClock: rng() * 100,
    shape,
    atmosphere: atmo,
    weatherMode: regime.weatherMode,
    cloudSpecies: regime.cloudSpecies,
    label: regime.label,
  };
}

/**
 * Advance the autonomous spatial natural weather simulation:
 * - Freezes completely when `paused` is true.
 * - Weather changes NEVER pop clouds in right in front of the camera! Instead, the incoming
 *   weather system forms 34 km away on the forward horizon (`frontDistM = +34000m`) and sweeps
 *   organically from far to near as you fly toward it and as upper-level winds advect it overhead.
 * - Camera-local atmosphere & sky label update smoothly only as the physical front crosses overhead.
 */
export function stepNaturalWeather(
  state: NaturalWeatherState,
  dt: number,
  speedMs: number,
  paused: boolean,
  rng: () => number = Math.random,
  headingX?: number,
  headingZ?: number,
): NaturalWeatherState {
  if (paused) return state;

  const safeDt = clamp(dt, 0.001, 0.25);
  const frontPace = clamp(0.85 + speedMs / 460, 0.85, 1.9);
  const nextBreath = state.breathClock + safeDt;

  let currentId = state.currentId;
  let targetId = state.targetId;
  let fromShape = state.fromShape;
  let targetShape = state.targetShape;
  let fromAtmo = state.fromAtmo;
  let targetAtmo = state.targetAtmo;
  let phaseElapsed = state.phaseElapsed + safeDt * frontPace;
  let dwellDuration = state.dwellDuration;
  let transitioning = state.transitioning;
  let transitionDuration = state.transitionDuration;
  let frontDistM = state.frontDistM;
  let frontDirX = state.frontDirX;
  let frontDirZ = state.frontDirZ;

  // Normalize player forward heading for placing incoming horizon fronts ahead of flight corridor
  const hLen =
    headingX !== undefined && headingZ !== undefined ? Math.hypot(headingX, headingZ) : 0;
  const fwdX = hLen > 0.01 ? headingX! / hLen : frontDirX;
  const fwdZ = hLen > 0.01 ? headingZ! / hLen : frontDirZ;

  let baseShape: CloudShapeParams;
  let baseAtmo: WeatherAtmosphere;

  if (!transitioning) {
    baseShape = fromShape;
    baseAtmo = fromAtmo;
    if (phaseElapsed >= dwellDuration) {
      const curRegime = NATURAL_WEATHER_REGIMES[currentId];
      targetId = pickWeightedRegime(curRegime.nextWeights, rng);
      const nextRegime = NATURAL_WEATHER_REGIMES[targetId];
      targetShape = jitterShape(nextRegime.shapeBase, rng);
      targetAtmo = jitterAtmo(nextRegime.atmoBase, rng);
      transitioning = true;
      phaseElapsed = 0;
      // Place approaching weather front 34km ahead on the horizon with slight natural oblique angle (±22°)
      const oblique = (rng() - 0.5) * 0.76;
      const co = Math.cos(oblique);
      const so = Math.sin(oblique);
      frontDirX = fwdX * co - fwdZ * so;
      frontDirZ = fwdX * so + fwdZ * co;
      frontDistM = FRONT_START_DIST_M;
      transitionDuration = 120;
    }
  } else {
    // Advance physical front from far horizon (+34km) toward & past observer (-24km):
    // Driven by calm natural synoptic wind (~175 m/s effective advection) + player's projected velocity into the front!
    const closingProj = Math.max(0.25, fwdX * frontDirX + fwdZ * frontDirZ);
    const advectRateMs = 180 + clamp(speedMs, 0, 460) * closingProj * 0.95;
    frontDistM -= advectRateMs * safeDt;

    // Camera-local air mass smoothly blends strictly as the front crosses overhead (+11km .. -11km)
    const localFrontK = smoothstep(11000, -11000, frontDistM);
    baseShape = lerpShape(fromShape, targetShape, localFrontK);
    baseAtmo = lerpAtmo(fromAtmo, targetAtmo, localFrontK);

    if (frontDistM <= FRONT_END_DIST_M) {
      currentId = targetId;
      fromShape = targetShape;
      fromAtmo = targetAtmo;
      const curRegime = NATURAL_WEATHER_REGIMES[currentId];
      dwellDuration =
        curRegime.dwellSec[0] + rng() * (curRegime.dwellSec[1] - curRegime.dwellSec[0]);
      transitioning = false;
      phaseElapsed = 0;
      frontDistM = FRONT_START_DIST_M;
    }
  }

  // Ultra-subtle continuous atmospheric breathing (imperceptible frame-to-frame, keeps living depth)
  const w1 = Math.sin(nextBreath * 0.042);
  const w2 = Math.sin(nextBreath * 0.028 + 1.9);
  const w3 = Math.cos(nextBreath * 0.019 + 0.7);
  const shape: CloudShapeParams = {
    ...baseShape,
    coverage: clamp(baseShape.coverage + w1 * 0.022 + w3 * 0.012, 0.16, 0.9),
    towerHeight: clamp(baseShape.towerHeight + w2 * 0.035, 0.18, 1.38),
    windShear: clamp(baseShape.windShear + w3 * 0.045, 0.1, 0.96),
    cirrusAmount: clamp(baseShape.cirrusAmount + w2 * 0.05, 0.05, 0.98),
  };

  const atmosphere: WeatherAtmosphere = {
    overcast: clamp(baseAtmo.overcast + (baseAtmo.overcast > 0.05 ? w1 * 0.02 : 0), 0, 1),
    storm: clamp(baseAtmo.storm + (baseAtmo.storm > 0.05 ? w2 * 0.025 : 0), 0, 1),
    rainShafts: clamp(baseAtmo.rainShafts, 0, 1),
    lightningRate: clamp(baseAtmo.lightningRate, 0, 1.6),
  };

  // Switch active readout label only once the approaching front actually reaches the observer (frontDistM <= 0)
  const activeRegimeId = transitioning && frontDistM <= 0 ? targetId : currentId;
  const activeRegime = NATURAL_WEATHER_REGIMES[activeRegimeId];
  const weatherMode: WeatherMode =
    atmosphere.storm >= 0.45
      ? 'thunderstorm'
      : atmosphere.overcast >= 0.5
        ? 'overcast'
        : 'clear';

  return {
    currentId,
    targetId,
    fromShape,
    targetShape,
    fromAtmo,
    targetAtmo,
    phaseElapsed,
    dwellDuration,
    transitioning,
    transitionDuration,
    frontDistM,
    frontDirX,
    frontDirZ,
    breathClock: nextBreath,
    shape,
    atmosphere,
    weatherMode,
    cloudSpecies: activeRegime.cloudSpecies,
    label: activeRegime.label,
  };
}
