import { clamp, smoothstep, type CameraBasis } from './presets';
import type { AircraftType, FlightState } from './types';

export interface AircraftMeta {
  type: AircraftType;
  label: string;
  liveryCount: number;
  callsigns: string[];
  /** Authentic real-world dimensions in meters (1:1 human-eye perspective scale) */
  lengthM: number;
  wingspanM: number;
  /** Authentic cruising true airspeed in world m/s */
  minAirspeedMs: number;
  maxAirspeedMs: number;
  /** Authentic operational airspace altitude bounds (meters above sea level) */
  minAltM: number;
  maxAltM: number;
  /** Max terrain elevation below airway (real civil aviation avoids >4,200m Himalayan massifs!) */
  maxTerrainBelowM: number;
}

export const AIRCRAFT_CATALOG: Record<AircraftType, AircraftMeta> = {
  airliner: {
    type: 'airliner',
    label: '宽体客机',
    liveryCount: 4,
    callsigns: ['CX-882', 'NH-787', 'CA-919', 'SQ-350', 'JL-044', 'AF-118'],
    lengthM: 63.0,
    wingspanM: 61.2,
    minAirspeedMs: 235,
    maxAirspeedMs: 268,
    minAltM: 3200,
    maxAltM: 12200,
    maxTerrainBelowM: 4200,
  },
  business_jet: {
    type: 'business_jet',
    label: '远程公务机',
    liveryCount: 3,
    callsigns: ['G700-V', 'N880GX', 'B-8299', 'VP-CSK'],
    lengthM: 33.5,
    wingspanM: 31.6,
    minAirspeedMs: 255,
    maxAirspeedMs: 292,
    minAltM: 2400,
    maxAltM: 14800,
    maxTerrainBelowM: 4800,
  },
  fighter: {
    type: 'fighter',
    label: '隐身战机',
    liveryCount: 2,
    callsigns: ['RAPTOR-1', 'VIPER-07', 'EAGLE-22', 'SKY-09'],
    lengthM: 20.6,
    wingspanM: 14.4,
    minAirspeedMs: 325,
    maxAirspeedMs: 420,
    minAltM: 1200,
    maxAltM: 17500,
    maxTerrainBelowM: 6000,
  },
};

const AIRCRAFT_TYPES: AircraftType[] = ['airliner', 'business_jet', 'fighter'];

export interface AircraftAirspaceEligibility {
  eligibleTypes: AircraftType[];
  reason: string;
}

/**
 * Evaluates which aircraft archetypes are legally and physically able to operate at the given
 * altitude and underlying terrain:
 * - Mount Everest / extreme Himalayan summit zone: strictly NO aircraft (real-world aviation no-fly zone)
 * - < 1,200 m: low mountain valley / lake corridor (no jet airways)
 * - 1,200 - 2,400 m: stealth fighter patrols only (never commercial airliners skimming low peaks)
 * - 2,400 - 3,200 m: business jets & fighters
 * - 3,200 - 12,200 m (open/mid-mountain airspace): widebody airliners, business jets & fighters
 * - 12,200 - 14,800 m: ultra-long-range business jets & fighters (above commercial airliner FL400 ceiling)
 * - 14,800 - 17,500 m: stealth fighters only
 * - > 17,500 m: above operational aircraft ceiling (only mythical Sky Kun roams here!)
 */
export function getAircraftAirspaceEligibility(
  altM: number,
  localTerrainM = 0,
  inEverestNoFly = false,
): AircraftAirspaceEligibility {
  if (inEverestNoFly || (localTerrainM > 5200 && altM < 11500)) {
    return {
      eligibleTypes: [],
      reason: '珠峰高空禁飞区 · 航线飞机禁入',
    };
  }

  const eligibleTypes = AIRCRAFT_TYPES.filter((type) => {
    const meta = AIRCRAFT_CATALOG[type];
    return (
      altM >= meta.minAltM &&
      altM <= meta.maxAltM &&
      localTerrainM <= meta.maxTerrainBelowM &&
      altM >= localTerrainM + 360
    );
  });

  if (eligibleTypes.length > 0) {
    return { eligibleTypes, reason: '' };
  }
  if (altM < 1200) {
    return { eligibleTypes: [], reason: '低空山谷 · 航线飞机需在 1,200m 以上' };
  }
  if (altM > 17500) {
    return { eligibleTypes: [], reason: '超出飞机升限 (17,500m) · 仅巨鲲可见' };
  }
  return { eligibleTypes: [], reason: '高海拔山峰净空区 · 航线绕飞' };
}

export interface AircraftEncounterState {
  /** Whether an aircraft is currently cruising on an independent airway near the player's sector */
  active: boolean;
  /** Seconds of quiet open sky until the next random airway encounter spawns */
  cooldown: number;
  /** Unique incrementing encounter ID */
  encounterId: number;
  /** Aircraft model archetype */
  type: AircraftType;
  /** Procedural livery/paint index */
  liveryIndex: number;
  /** Aviation transponder callsign */
  callsign: string;
  /** Localized short aircraft label */
  label: string;
  /** Independent world-space position in meters (East=+X, Altitude=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Independent world-space velocity vector in m/s (NEVER tracks or follows player camera!) */
  vx: number;
  vy: number;
  vz: number;
  /** World-space attitude derived strictly from independent airway flight path (radians) */
  yaw: number;
  pitch: number;
  bank: number;
  /** Subtle constant airway turn rate (rad/s, 0 for straight airways) */
  turnRate: number;
  /** Elapsed age along this airway pass (s) */
  age: number;
  /** Planned closest-point-of-approach timestamp (s) */
  cpaTime: number;
  /** Maximum lifetime of this airway pass before despawning (s) */
  duration: number;
  /** Smooth atmospheric fade-in / far-haze visibility envelope (0..1) */
  visibilityAlpha: number;
  /** Continuous engine fan / strobe clock */
  propPhase: number;
}

export interface AircraftViewTransform {
  /** Position in Three.js camera-local space (right=+X, up=+Y, forward=-Z) in real meters */
  viewPos: [number, number, number];
  /** Forward direction of aircraft nose in Three.js camera-local space */
  viewFwd: [number, number, number];
  /** Up direction of aircraft dorsal spine in Three.js camera-local space */
  viewUp: [number, number, number];
  /** True Euclidean 3D distance from human-scale observer camera in meters */
  distanceM: number;
  /** True when aircraft is active, within atmospheric range, and inside the camera frustum */
  inView: boolean;
}

/**
 * Project any world-space vector (East=+X, Up=+Y, North=+Z) into Three.js camera-local space
 * matching the WebGL2 cloud ray-marcher's exact basis (right, up, fwd).
 */
export function worldVecToThreeView(
  v: [number, number, number],
  basis: CameraBasis,
): [number, number, number] {
  const vx = v[0] * basis.right[0] + v[1] * basis.right[1] + v[2] * basis.right[2];
  const vy = v[0] * basis.up[0] + v[1] * basis.up[1] + v[2] * basis.up[2];
  const vz = -(v[0] * basis.fwd[0] + v[1] * basis.fwd[1] + v[2] * basis.fwd[2]);
  return [vx, vy, vz];
}

function getHorizontalAxes(basis: CameraBasis) {
  const fLen = Math.hypot(basis.fwd[0], basis.fwd[2]) || 1;
  const hfx = basis.fwd[0] / fLen;
  const hfz = basis.fwd[2] / fLen;
  const rLen = Math.hypot(basis.right[0], basis.right[2]) || 1;
  const urx = basis.right[0] / rLen;
  const urz = basis.right[2] / rLen;
  return { hfx, hfz, urx, urz };
}

/**
 * Create an initial quiet-sky state so aircraft are NOT permanently stuck in view;
 * after a brief natural random interval (5-9s), an independent airway aircraft sweeps past.
 */
export function createInitialAircraftEncounter(
  rng: () => number = Math.random,
): AircraftEncounterState {
  return {
    active: false,
    cooldown: 5.0 + rng() * 4.5,
    encounterId: 0,
    type: 'airliner',
    liveryIndex: 0,
    callsign: '',
    label: '',
    wx: 0,
    wy: 4000,
    wz: 0,
    vx: 0,
    vy: 0,
    vz: 1,
    yaw: 0,
    pitch: 0,
    bank: 0,
    turnRate: 0,
    age: 0,
    cpaTime: 0,
    duration: 0,
    visibilityAlpha: 0,
    propPhase: 0,
  };
}

/**
 * Spawn an independent 1:1 human-scale aircraft flying along a real straight/gently-curved
 * airway ONLY if the current altitude & airspace legally permit aircraft (never in Everest no-fly zone
 * or outside operational altitude envelopes!).
 *
 * Once spawned, the aircraft NEVER follows or tracks the player's camera or steering.
 */
export function spawnRandomAircraftEncounter(
  flight: FlightState,
  basis: CameraBasis,
  prevEncounterId = 0,
  rng: () => number = Math.random,
  immediateApproach = false,
  avoidType?: AircraftType,
  localTerrainM = 0,
  inEverestNoFly = false,
): AircraftEncounterState {
  const { eligibleTypes } = getAircraftAirspaceEligibility(flight.alt, localTerrainM, inEverestNoFly);
  if (eligibleTypes.length === 0) {
    return {
      ...createInitialAircraftEncounter(rng),
      encounterId: prevEncounterId,
      cooldown: 3.5,
      active: false,
      visibilityAlpha: 0,
    };
  }

  let pool = eligibleTypes;
  if (avoidType && pool.length > 1) {
    pool = eligibleTypes.filter((t) => t !== avoidType);
  }

  const rType = rng();
  const type: AircraftType =
    pool.length === 3
      ? rType < 0.52
        ? 'airliner'
        : rType < 0.8
          ? 'business_jet'
          : 'fighter'
      : pool[Math.min(pool.length - 1, Math.floor(rType * pool.length))];

  const meta = AIRCRAFT_CATALOG[type];
  const liveryIndex = Math.floor(rng() * meta.liveryCount) % meta.liveryCount;
  const callsign = meta.callsigns[Math.floor(rng() * meta.callsigns.length) % meta.callsigns.length];

  const { hfx, hfz, urx, urz } = getHorizontalAxes(basis);
  const playerHeadingYaw = Math.atan2(hfx, hfz);
  const playerSpeed = flight.paused ? 0 : flight.speed;
  const pvx = basis.fwd[0] * playerSpeed;
  const pvy = basis.fwd[1] * playerSpeed;
  const pvz = basis.fwd[2] * playerSpeed;

  // Choose an authentic independent airway geometry relative to the player's current heading:
  const side: 1 | -1 = rng() < 0.5 ? 1 : -1;
  const patternRoll = rng();
  let relHeadingRad: number;
  let isOvertake = false;
  let isOncoming = false;
  if (immediateApproach) {
    if (patternRoll < 0.65) {
      relHeadingRad = side * ((20 + rng() * 18) * (Math.PI / 180));
    } else {
      relHeadingRad = side * ((12 + rng() * 10) * (Math.PI / 180));
      isOvertake = true;
    }
  } else if (patternRoll < 0.55) {
    relHeadingRad = side * ((24 + rng() * 28) * (Math.PI / 180));
  } else if (patternRoll < 0.8) {
    relHeadingRad = side * ((12 + rng() * 12) * (Math.PI / 180));
    isOvertake = true;
  } else {
    relHeadingRad = side * ((150 + rng() * 20) * (Math.PI / 180));
    isOncoming = true;
  }

  const airwayYaw = playerHeadingYaw + relHeadingRad;
  const minSpeed = isOvertake ? Math.max(meta.minAirspeedMs, playerSpeed + 55) : meta.minAirspeedMs;
  const maxSpeed = Math.max(minSpeed + 28, meta.maxAirspeedMs);
  const airspeed = minSpeed + rng() * (maxSpeed - minSpeed);

  const climbAngle = (rng() - 0.48) * (type === 'fighter' ? 0.075 : 0.028);
  const horizSpeed = airspeed * Math.cos(climbAngle);
  const vx = Math.sin(airwayYaw) * horizSpeed;
  const vy = Math.sin(climbAngle) * airspeed;
  const vz = Math.cos(airwayYaw) * horizSpeed;

  const cpaForwardM =
    type === 'airliner'
      ? 118 + rng() * 44
      : type === 'business_jet'
        ? 82 + rng() * 34
        : 66 + rng() * 30;

  const relLatSpeed = Math.sin(relHeadingRad) * horizSpeed;
  let tCpa: number;
  if (immediateApproach) {
    const startLatOffset = Math.max(24, cpaForwardM * 0.36);
    tCpa = clamp(startLatOffset / Math.max(Math.abs(relLatSpeed), 35), 0.55, 1.85);
  } else if (isOncoming) {
    tCpa = 3.2 + rng() * 1.4;
  } else {
    tCpa = type === 'fighter' ? 3.8 + rng() * 1.8 : 4.8 + rng() * 2.4;
  }

  const latBias = immediateApproach ? side * (cpaForwardM * 0.08) : (rng() - 0.5) * 48;
  const overhead = rng() < 0.72;
  const cpaUpM =
    type === 'airliner'
      ? overhead
        ? 18 + rng() * 30
        : -(16 + rng() * 20)
      : overhead
        ? 12 + rng() * 22
        : -(10 + rng() * 16);

  // Strictly enforce aircraft operational altitude band & safe mountain clearance
  const safeMinAlt = Math.max(meta.minAltM, localTerrainM + 420);
  const safeMaxAlt = Math.max(safeMinAlt + 120, meta.maxAltM);

  const predPlayerX = flight.x + pvx * tCpa;
  const predPlayerY = clamp(flight.alt + pvy * tCpa, safeMinAlt, safeMaxAlt);
  const predPlayerZ = flight.z + pvz * tCpa;

  const cpaX = predPlayerX + hfx * cpaForwardM + urx * latBias;
  const cpaY = clamp(predPlayerY + cpaUpM, safeMinAlt, safeMaxAlt);
  const cpaZ = predPlayerZ + hfz * cpaForwardM + urz * latBias;

  const wx = cpaX - vx * tCpa;
  const wy = clamp(cpaY - vy * tCpa, safeMinAlt, safeMaxAlt);
  const wz = cpaZ - vz * tCpa;

  const turnRate =
    type === 'fighter'
      ? (rng() - 0.5) * 0.048
      : type === 'business_jet'
        ? (rng() - 0.5) * 0.016
        : (rng() - 0.5) * 0.007;
  const bank = clamp(-turnRate * 7.5 + (rng() - 0.5) * (type === 'fighter' ? 0.22 : 0.06), -0.42, 0.42);

  const duration = tCpa + (type === 'fighter' ? 9.5 : 14.0) + rng() * 4.5;

  return {
    active: true,
    cooldown: 0,
    encounterId: prevEncounterId + 1,
    type,
    liveryIndex,
    callsign,
    label: meta.label,
    wx,
    wy,
    wz,
    vx,
    vy,
    vz,
    yaw: airwayYaw,
    pitch: clamp(climbAngle, -0.22, 0.22),
    bank,
    turnRate,
    age: 0,
    cpaTime: tCpa,
    duration,
    visibilityAlpha: immediateApproach ? 0.92 : 0.02,
    propPhase: rng() * Math.PI * 2,
  };
}

/**
 * Step the independent world-space airway encounter simulation.
 * Respects realistic aircraft altitude ceilings and Mount Everest no-fly airspace!
 */
export function stepAircraftEncounter(
  state: AircraftEncounterState,
  flight: FlightState,
  basis: CameraBasis,
  dt: number,
  rng: () => number = Math.random,
  paused = false,
  chasing = false,
  localTerrainM = 0,
  inEverestNoFly = false,
): AircraftEncounterState {
  if (paused) {
    return state;
  }

  const safeDt = clamp(dt, 0.001, 0.1);

  if (!state.active) {
    const nextCooldown = state.cooldown - safeDt;
    if (nextCooldown <= 0) {
      return spawnRandomAircraftEncounter(
        flight,
        basis,
        state.encounterId,
        rng,
        false,
        state.type,
        localTerrainM,
        inEverestNoFly,
      );
    }
    return {
      ...state,
      cooldown: nextCooldown,
      visibilityAlpha: 0,
    };
  }

  // If the player entered Everest's no-fly airspace and is not actively escorting, clear distant aircraft cleanly
  if (inEverestNoFly && !chasing) {
    return {
      ...state,
      active: false,
      cooldown: 4.0,
      visibilityAlpha: 0,
    };
  }

  const nextAge = state.age + safeDt;
  const meta = AIRCRAFT_CATALOG[state.type];

  let vx = state.vx;
  const vy = state.vy;
  let vz = state.vz;
  if (Math.abs(state.turnRate) > 1e-5) {
    const dTheta = state.turnRate * safeDt;
    const c = Math.cos(dTheta);
    const s = Math.sin(dTheta);
    const nvx = vx * c + vz * s;
    const nvz = -vx * s + vz * c;
    vx = nvx;
    vz = nvz;
  }

  const wx = state.wx + vx * safeDt;
  const safeMinAlt = Math.max(meta.minAltM - 150, localTerrainM + 350);
  const wy = clamp(state.wy + vy * safeDt, safeMinAlt, meta.maxAltM + 150);
  const wz = state.wz + vz * safeDt;

  const yaw = Math.atan2(vx, vz);
  const horiz = Math.hypot(vx, vz) || 1;
  const pitch = clamp(Math.atan2(vy, horiz), -0.28, 0.28);

  const distM = Math.hypot(wx - flight.x, wy - flight.alt, wz - flight.z);
  const pastCpa = nextAge > state.cpaTime + 1.5;

  const shouldDespawn =
    !chasing &&
    pastCpa &&
    (distM > 3400 || (nextAge >= state.duration && distM > 1450));

  if (shouldDespawn) {
    return {
      ...state,
      active: false,
      cooldown: 11.0 + rng() * 13.0,
      visibilityAlpha: 0,
    };
  }

  const fadeIn = clamp(nextAge / 1.15, 0.05, 1);
  const fadeOutTime =
    chasing || distM < 1450 ? 1 : clamp((state.duration - nextAge) / 2.2, 0, 1);
  const distFade = chasing
    ? 1 - smoothstep(2600, 4200, distM)
    : 1 - smoothstep(1950, 3350, distM);
  const visibilityAlpha = clamp(Math.min(fadeIn, fadeOutTime) * distFade, 0, 1);

  return {
    ...state,
    wx,
    wy,
    wz,
    vx,
    vy,
    vz,
    yaw,
    pitch,
    age: nextAge,
    visibilityAlpha,
    propPhase: state.propPhase + safeDt * 28.0,
  };
}

/**
 * Compute exact Three.js camera-local transform from the aircraft's independent world coordinates
 * and the player's current world position & camera orientation.
 */
export function computeAircraftViewTransform(
  state: AircraftEncounterState,
  flight: FlightState,
  basis: CameraBasis,
  tan: [number, number],
): AircraftViewTransform {
  const rx = state.wx - flight.x;
  const ry = state.wy - flight.alt;
  const rz = state.wz - flight.z;

  const viewPos = worldVecToThreeView([rx, ry, rz], basis);
  const distanceM = Math.hypot(rx, ry, rz);

  const cy = Math.cos(state.yaw);
  const sy = Math.sin(state.yaw);
  const cp = Math.cos(state.pitch);
  const sp = Math.sin(state.pitch);
  const afwd: [number, number, number] = [sy * cp, sp, cy * cp];
  const ar0: [number, number, number] = [cy, 0, -sy];
  const au0: [number, number, number] = [
    afwd[1] * ar0[2] - afwd[2] * ar0[1],
    afwd[2] * ar0[0] - afwd[0] * ar0[2],
    afwd[0] * ar0[1] - afwd[1] * ar0[0],
  ];
  const cb = Math.cos(state.bank);
  const sb = Math.sin(state.bank);
  const aup: [number, number, number] = [
    au0[0] * cb - ar0[0] * sb,
    au0[1] * cb - ar0[1] * sb,
    au0[2] * cb - ar0[2] * sb,
  ];

  const viewFwd = worldVecToThreeView(afwd, basis);
  const viewUp = worldVecToThreeView(aup, basis);

  const depth = -viewPos[2];
  const halfSpanPad = AIRCRAFT_CATALOG[state.type].wingspanM * 0.55;
  const inView =
    state.active &&
    state.visibilityAlpha > 0.03 &&
    depth > 10 &&
    depth < 3800 &&
    Math.abs(viewPos[0]) < depth * tan[0] + halfSpanPad &&
    Math.abs(viewPos[1]) < depth * tan[1] + halfSpanPad;

  return {
    viewPos,
    viewFwd,
    viewUp,
    distanceM,
    inView,
  };
}

export interface AircraftScreenIndicator {
  /** Normalized CSS viewport X (0 = left, 1 = right), clamped inside safe HUD margins */
  screenX: number;
  /** Normalized CSS viewport Y (0 = top, 1 = bottom), clamped inside safe HUD margins */
  screenY: number;
  /** Angle in degrees pointing toward off-screen aircraft (0 = right, 90 = down, -90 = up, 180 = left) */
  edgeAngleDeg: number;
  /** True when aircraft is outside the forward camera frustum */
  offscreen: boolean;
}

/**
 * Projects the aircraft's camera-local position onto a clean clamped screen-edge radar indicator
 * so the player always knows which direction to steer to manually track down & catch the aircraft.
 */
export function computeAircraftScreenIndicator(
  viewPos: [number, number, number],
  tan: [number, number],
): AircraftScreenIndicator {
  const depth = -viewPos[2];
  let ndcX: number;
  let ndcY: number;
  let offscreen = false;

  if (depth > 2) {
    ndcX = viewPos[0] / (depth * Math.max(tan[0], 0.05));
    ndcY = viewPos[1] / (depth * Math.max(tan[1], 0.05));
    offscreen = Math.abs(ndcX) > 0.94 || Math.abs(ndcY) > 0.9;
  } else {
    // Aircraft is beside or behind the camera: push direction outward to the viewport rim
    offscreen = true;
    const bx = viewPos[0] / Math.max(tan[0], 0.05);
    const by = viewPos[1] / Math.max(tan[1], 0.05);
    const len = Math.hypot(bx, by);
    if (len < 1e-4) {
      ndcX = 1.4;
      ndcY = 0;
    } else {
      ndcX = (bx / len) * 1.4;
      ndcY = (by / len) * 1.4;
    }
  }

  // Edge arrow direction in CSS screen space (+X right, +Y down)
  const edgeAngleDeg = (Math.atan2(-ndcY, ndcX) * 180) / Math.PI;

  // Clamp radially to safe inner mobile viewport box so edge badge never touches HUD/dock
  const maxX = 0.84;
  const maxY = 0.62;
  const scale = Math.max(1, Math.abs(ndcX) / maxX, Math.abs(ndcY) / maxY);
  const clampedX = ndcX / scale;
  const clampedY = ndcY / scale;

  return {
    screenX: clamp(0.5 + clampedX * 0.5, 0.08, 0.92),
    screenY: clamp(0.46 - clampedY * 0.5, 0.16, 0.74),
    edgeAngleDeg,
    offscreen,
  };
}

export interface ChaseAutopilotResult {
  yawRate: number;
  pitchRate: number;
  targetSpeed: number;
  /** True once player has physically caught up into close 3/4 wingman escort formation */
  caughtUp: boolean;
  /** Distance from player to the ideal escort slot (m) */
  slotDistM: number;
}

/**
 * Physical Lead-Pursuit Intercept & 3/4 Wingman Escort Autopilot.
 * The aircraft stays 100% on its own independent world airway — this steers the PLAYER's
 * heading, pitch, and airspeed to thunder after it, catch up, and cruise right behind its wingtip!
 */
export function computeChaseAutopilot(
  flight: FlightState,
  state: AircraftEncounterState,
): ChaseAutopilotResult {
  const airspeed = Math.hypot(state.vx, state.vy, state.vz) || 240;
  const fx = state.vx / airspeed;
  const fy = state.vy / airspeed;
  const fz = state.vz / airspeed;

  // Aircraft horizontal right vector (East/North plane)
  const hLen = Math.hypot(fx, fz) || 1;
  const rx = fz / hLen;
  const rz = -fx / hLen;

  // Pick port or starboard escort quarter based on whichever side the player is currently nearer
  const relX = flight.x - state.wx;
  const relZ = flight.z - state.wz;
  const side: 1 | -1 = relX * rx + relZ * rz >= 0 ? 1 : -1;

  // Trailing 3/4 wingman slot scaled to true 1:1 aircraft size so the whole jet fills ~45% of view!
  const slotAft = state.type === 'airliner' ? 88 : state.type === 'business_jet' ? 56 : 40;
  const slotLat = state.type === 'airliner' ? 32 : state.type === 'business_jet' ? 21 : 15;
  const slotUp = state.type === 'airliner' ? 11 : state.type === 'business_jet' ? 8 : 6;

  const slotX = state.wx - fx * slotAft + rx * (side * slotLat);
  const slotY = clamp(state.wy - fy * slotAft + slotUp, 350, 21000);
  const slotZ = state.wz - fz * slotAft + rz * (side * slotLat);

  const toSlotX = slotX - flight.x;
  const toSlotY = slotY - flight.alt;
  const toSlotZ = slotZ - flight.z;
  const slotDistM = Math.hypot(toSlotX, toSlotY, toSlotZ);
  const aircraftDistM = Math.hypot(state.wx - flight.x, state.wy - flight.alt, state.wz - flight.z);

  const caughtUp = slotDistM < (state.type === 'airliner' ? 68 : 48) && aircraftDistM < 185;

  // Lead-intercept point ahead of the moving escort slot when far away; blends directly into aircraft-centered look when in formation!
  const leadTime = clamp(slotDistM / 420, 0.08, 1.35);
  const aimX = toSlotX + state.vx * leadTime;
  const aimY = toSlotY + state.vy * leadTime;
  const aimZ = toSlotZ + state.vz * leadTime;

  let desiredYaw = Math.atan2(aimX, aimZ);
  let desiredPitch = clamp(Math.atan2(aimY, Math.hypot(aimX, aimZ) || 1), -0.68, 0.68);

  if (slotDistM < 55) {
    // Smoothly align with the aircraft's airway course + slight inward angle toward fuselage so it stays centered!
    const tForm = 1 - clamp(slotDistM / 55, 0, 1);
    const toPlaneX = state.wx - flight.x;
    const toPlaneY = state.wy - flight.alt;
    const toPlaneZ = state.wz - flight.z;
    const planeYaw = Math.atan2(toPlaneX, toPlaneZ);
    const planePitch = clamp(Math.atan2(toPlaneY, Math.hypot(toPlaneX, toPlaneZ) || 1), -0.45, 0.45);
    const airwayYaw = Math.atan2(fx, fz);

    let dForm = planeYaw - airwayYaw;
    while (dForm > Math.PI) dForm -= Math.PI * 2;
    while (dForm < -Math.PI) dForm += Math.PI * 2;
    const escortYaw = airwayYaw + clamp(dForm * 0.45, -0.32, 0.32);

    let dBlend = escortYaw - desiredYaw;
    while (dBlend > Math.PI) dBlend -= Math.PI * 2;
    while (dBlend < -Math.PI) dBlend += Math.PI * 2;
    desiredYaw += dBlend * tForm;
    desiredPitch += (planePitch * 0.55 + state.pitch * 0.45 - desiredPitch) * tForm;
  }

  let dYaw = desiredYaw - flight.yaw;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;
  const dPitch = desiredPitch - flight.pitch;

  // Crisp proportional steering rates (smooth natural bank without snapping)
  const yawRate = clamp(dYaw * 2.4, -1.48, 1.48);
  const pitchRate = clamp(dPitch * 2.1, -0.95, 0.95);

  // Dynamic intercept throttle: surges fast to close huge gaps, smoothly matches airspeed in formation!
  const closingDot =
    (toSlotX * Math.sin(flight.yaw) + toSlotZ * Math.cos(flight.yaw)) / Math.max(slotDistM, 1);
  let targetSpeed: number;
  if (slotDistM > 50) {
    // While turning around, moderate speed so turning radius is tight; once pointed at target, hit fighter afterburner!
    const turnBrake = closingDot > 0.25 ? 1.0 : 0.48;
    const surge = clamp(slotDistM * 0.85, 45, 220) * turnBrake;
    targetSpeed = clamp(airspeed + surge, 140, 460);
  } else {
    // Match exact cruising airspeed with fine longitudinal trim to hold steady wingman distance!
    const alongAirwayErr = toSlotX * fx + toSlotY * fy + toSlotZ * fz;
    targetSpeed = clamp(airspeed + clamp(alongAirwayErr * 1.4, -65, 85), 110, 460);
  }

  return {
    yawRate,
    pitchRate,
    targetSpeed,
    caughtUp,
    slotDistM,
  };
}

