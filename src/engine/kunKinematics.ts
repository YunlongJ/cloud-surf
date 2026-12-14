import { clamp, smoothstep, type CameraBasis } from './presets';
import {
  computeAircraftScreenIndicator,
  worldVecToThreeView,
  type AircraftScreenIndicator,
  type ChaseAutopilotResult,
} from './aircraftKinematics';
import type { FlightState } from './types';

/**
 * True 1:1 colossal physical dimensions of the Ancient Sky Kun (沧溟巨鲲)
 * relative to a human observer and 63m widebody airliners:
 *  - Length:   1,050 meters (~1.05 km, 17× longer than a Boeing 787)
 *  - Wingspan:   780 meters ("翼若垂天之云")
 *  - Width:      162 meters (vaulted leviathan cranium & chest)
 */
export const KUN_LENGTH_M = 1050;
export const KUN_WINGSPAN_M = 780;
export const KUN_HEIGHT_M = 136;

export interface KunEncounterState {
  active: boolean;
  cooldown: number;
  encounterId: number;
  /** Independent world-space center position in meters (East=+X, Alt=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Mean cruise altitude around which the Kun performs slow cloud-breaching waves */
  baseAlt: number;
  /** Independent horizontal velocity vector in m/s (slow titanic ~54-72 m/s) */
  vx: number;
  vz: number;
  /** Instantaneous vertical climb/dive speed from breaching arc (m/s) */
  vy: number;
  yaw: number;
  pitch: number;
  bank: number;
  /** Subtle colossal sky-arc turn rate (rad/s) */
  turnRate: number;
  /** Slow breaching phase (period ~46s) */
  breachPhase: number;
  /** Vertical breaching amplitude (m) */
  breachAmp: number;
  /** Continuous slow swimming undulation & wing-beat phase (1 beat ≈ 9-10s!) */
  swimPhase: number;
  age: number;
  cpaTime: number;
  duration: number;
  /** Smooth atmospheric cloud-emergence envelope (0..1) */
  visibilityAlpha: number;
}

export interface KunViewTransform {
  viewPos: [number, number, number];
  viewFwd: [number, number, number];
  viewUp: [number, number, number];
  distanceM: number;
  inView: boolean;
  indicator: AircraftScreenIndicator;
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
 * Initial Kun state: emerges gracefully out of the forward cloud horizon ~2.4s after launch
 * so the player naturally witnesses the colossal leviathan breaking through the cloud sea.
 */
export function createInitialKunEncounter(
  rng: () => number = Math.random,
): KunEncounterState {
  return {
    active: false,
    cooldown: 2.0 + rng() * 1.2,
    encounterId: 0,
    wx: 0,
    wy: 3650,
    wz: 0,
    baseAlt: 3650,
    vx: 0,
    vy: 0,
    vz: 60,
    yaw: 0,
    pitch: 0,
    bank: 0,
    turnRate: 0,
    breachPhase: 0,
    breachAmp: 155,
    swimPhase: 0,
    age: 0,
    cpaTime: 0,
    duration: 0,
    visibilityAlpha: 0,
  };
}

/**
 * Spawn an independent 1,050m-long colossal Sky Kun gliding majestically through the cloud tops
 * on a sweeping diagonal horizon trajectory that showcases true megalophobia (巨物感).
 */
export function spawnKunEncounter(
  flight: FlightState,
  basis: CameraBasis,
  prevEncounterId = 0,
  rng: () => number = Math.random,
  immediateSighting = false,
  localTerrainM = 0,
): KunEncounterState {
  const { hfx, hfz, urx, urz } = getHorizontalAxes(basis);
  const playerHeadingYaw = Math.atan2(hfx, hfz);

  // Sweeping majestic diagonal crossing (48°..78° across the player's cloud corridor)
  // so the user beholds the FULL 1,050m sweeping silhouette and 780m wing-fins!
  const side: 1 | -1 = rng() < 0.5 ? 1 : -1;
  const relDeg = 52 + rng() * 26;
  const airwayYaw = playerHeadingYaw + side * relDeg * (Math.PI / 180);

  // Colossal weight = unhurried titanic speed (~54-72 m/s, ~17s per body length!)
  const horizSpeed = 54 + rng() * 18;
  const vx = Math.sin(airwayYaw) * horizSpeed;
  const vz = Math.cos(airwayYaw) * horizSpeed;

  // Monumental framing distance:
  // A 1,050m-long, 780m-wingspan Kun at 1,050m-1,380m towers heroically across the sky & cloud sea!
  const forwardDistM = immediateSighting
    ? 1080 + rng() * 220
    : 1450 + rng() * 360;

  // Offset gently toward the entry side so its colossal head & wing-fins sweep dead-center across the sky
  const latOffsetM = immediateSighting
    ? -side * (95 + rng() * 110)
    : -side * (460 + rng() * 240);

  // Mythical Ancient Sky Kun roams ALL altitudes (650m low valley cloud seas up to 20,000m stratosphere & 8,848m Everest!)
  const minKunAlt = Math.max(650, localTerrainM + 260);
  const baseAlt = clamp(flight.alt + 115 + (rng() - 0.3) * 140, minKunAlt, 19800);
  // Start near the rising upward stroke of a cloud-sea breach!
  const breachPhase = immediateSighting ? 0.15 : -0.55 + rng() * 0.55;
  const breachAmp = 140 + rng() * 50;
  const wy = clamp(baseAlt + Math.sin(breachPhase) * breachAmp, minKunAlt, 20200);
  const breachFreq = 0.132;
  const vy = Math.cos(breachPhase) * breachAmp * breachFreq;
  const pitch = clamp(Math.atan2(vy, horizSpeed), -0.26, 0.26);

  // Place directly in the forward cloud corridor along its independent course
  const wx = flight.x + hfx * forwardDistM + urx * latOffsetM;
  const wz = flight.z + hfz * forwardDistM + urz * latOffsetM;

  // Very gentle colossal sky-arc curvature (massive ~14-24km radius turn)
  const turnRate = side * (0.0028 + rng() * 0.0026);
  const bank = clamp(-turnRate * 18.0, -0.14, 0.14);

  const cpaTime = immediateSighting ? 9.0 : 18.0;
  const duration = 76.0 + rng() * 24.0;

  return {
    active: true,
    cooldown: 0,
    encounterId: prevEncounterId + 1,
    wx,
    wy,
    wz,
    baseAlt,
    vx,
    vy,
    vz,
    yaw: airwayYaw,
    pitch,
    bank,
    turnRate,
    breachPhase,
    breachAmp,
    swimPhase: rng() * Math.PI * 2,
    age: 0,
    cpaTime,
    duration,
    visibilityAlpha: immediateSighting ? 0.96 : 0.04,
  };
}

/**
 * Step the independent colossal Sky Kun simulation.
 * Advances along its own slow sweeping migration arc + vertical cloud-sea breach wave at ANY altitude.
 * Cleanly freezes on pause.
 */
export function stepKunEncounter(
  state: KunEncounterState,
  flight: FlightState,
  basis: CameraBasis,
  dt: number,
  rng: () => number = Math.random,
  paused = false,
  chasing = false,
  localTerrainM = 0,
): KunEncounterState {
  if (paused) {
    return state;
  }

  const safeDt = clamp(dt, 0.001, 0.1);

  if (!state.active) {
    const nextCooldown = state.cooldown - safeDt;
    if (nextCooldown <= 0) {
      // First encounter uses scenic immediate sighting in the forward cloud corridor
      const isFirst = state.encounterId === 0;
      return spawnKunEncounter(flight, basis, state.encounterId, rng, isFirst, localTerrainM);
    }
    return {
      ...state,
      cooldown: nextCooldown,
      visibilityAlpha: 0,
    };
  }

  const nextAge = state.age + safeDt;

  // Gentle colossal curve in XZ plane
  let vx = state.vx;
  let vz = state.vz;
  if (Math.abs(state.turnRate) > 1e-6) {
    const dTheta = state.turnRate * safeDt;
    const c = Math.cos(dTheta);
    const s = Math.sin(dTheta);
    const nvx = vx * c + vz * s;
    const nvz = -vx * s + vz * c;
    vx = nvx;
    vz = nvz;
  }

  const horizSpeed = Math.hypot(vx, vz) || 60;
  const breachFreq = 0.132; // ~47.6s full breach-and-dive wave
  const nextBreachPhase = state.breachPhase + safeDt * breachFreq;
  const wx = state.wx + vx * safeDt;
  const wz = state.wz + vz * safeDt;
  const minKunAlt = Math.max(550, localTerrainM + 220);
  const wy = clamp(state.baseAlt + Math.sin(nextBreachPhase) * state.breachAmp, minKunAlt, 20500);
  const vy = Math.cos(nextBreachPhase) * state.breachAmp * breachFreq;

  const yaw = Math.atan2(vx, vz);
  const pitch = clamp(Math.atan2(vy, horizSpeed), -0.28, 0.28);

  // Slow, hypnotic colossal wing-beat & spine undulation (~0.66 rad/s -> ~9.5s per full stroke!)
  const nextSwimPhase = state.swimPhase + safeDt * 0.66;

  // Slight organic body roll synchronized with wing-stroke & grand arc
  const bank = clamp(
    -state.turnRate * 18.0 + Math.sin(nextSwimPhase * 0.5) * 0.055,
    -0.2,
    0.2,
  );

  const distM = Math.hypot(wx - flight.x, wy - flight.alt, wz - flight.z);
  const pastCpa = nextAge > state.cpaTime + 6.0;

  // Never despawn while the player is approaching/escorting or admiring within 4.5 km
  const shouldDespawn =
    !chasing &&
    pastCpa &&
    (distM > 7800 || (nextAge >= state.duration && distM > 4500));

  if (shouldDespawn) {
    return {
      ...state,
      active: false,
      cooldown: 32.0 + rng() * 26.0,
      visibilityAlpha: 0,
    };
  }

  // Slow cinematic cloud-mist fade in / horizon fade out
  const fadeIn = clamp(nextAge / 2.4, 0.08, 1);
  const fadeOutTime =
    chasing || distM < 4500 ? 1 : clamp((state.duration - nextAge) / 4.5, 0, 1);
  const distFade = chasing
    ? 1 - smoothstep(6400, 9600, distM)
    : 1 - smoothstep(4800, 7800, distM);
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
    bank,
    breachPhase: nextBreachPhase,
    swimPhase: nextSwimPhase,
    age: nextAge,
    visibilityAlpha,
  };
}

/**
 * Compute camera-local transform and screen indicator for the 1,050m Sky Kun.
 * Uses a generous 680m bounding radius pad so it never clips prematurely when its tail or wings remain in view!
 */
export function computeKunViewTransform(
  state: KunEncounterState,
  flight: FlightState,
  basis: CameraBasis,
  tan: [number, number],
): KunViewTransform {
  const rx = state.wx - flight.x;
  const ry = state.wy - flight.alt;
  const rz = state.wz - flight.z;

  const viewPos = worldVecToThreeView([rx, ry, rz], basis);
  const distanceM = Math.hypot(rx, ry, rz);

  const cy = Math.cos(state.yaw);
  const sy = Math.sin(state.yaw);
  const cp = Math.cos(state.pitch);
  const sp = Math.sin(state.pitch);
  const kfwd: [number, number, number] = [sy * cp, sp, cy * cp];
  const kr0: [number, number, number] = [cy, 0, -sy];
  const ku0: [number, number, number] = [
    kfwd[1] * kr0[2] - kfwd[2] * kr0[1],
    kfwd[2] * kr0[0] - kfwd[0] * kr0[2],
    kfwd[0] * kr0[1] - kfwd[1] * kr0[0],
  ];
  const cb = Math.cos(state.bank);
  const sb = Math.sin(state.bank);
  const kup: [number, number, number] = [
    ku0[0] * cb - kr0[0] * sb,
    ku0[1] * cb - kr0[1] * sb,
    ku0[2] * cb - kr0[2] * sb,
  ];

  const viewFwd = worldVecToThreeView(kfwd, basis);
  const viewUp = worldVecToThreeView(kup, basis);

  const depth = -viewPos[2];
  // 680m bounding sphere covers 1,050m length + 780m wingspan + trailing silk ribbons
  const boundPad = 680;
  const inView =
    state.active &&
    state.visibilityAlpha > 0.02 &&
    depth > -boundPad &&
    depth < 10500 &&
    Math.abs(viewPos[0]) < Math.max(depth, 0) * tan[0] + boundPad &&
    Math.abs(viewPos[1]) < Math.max(depth, 0) * tan[1] + boundPad;

  const indicator = computeAircraftScreenIndicator(viewPos, tan);

  return {
    viewPos,
    viewFwd,
    viewUp,
    distanceM,
    inView,
    indicator,
  };
}

/**
 * Colossal Leviathan Escort Autopilot:
 * Guides the player into a jaw-dropping 3/4 megalophobia vantage ~540m off the Kun's flank & slightly above
 * its massive brow/wing-fin, matching its serene glide speed so the 1km leviathan fills the horizon!
 */
export function computeKunEscortAutopilot(
  flight: FlightState,
  state: KunEncounterState,
): ChaseAutopilotResult {
  const speed = Math.hypot(state.vx, state.vy, state.vz) || 60;
  const fx = state.vx / speed;
  const fy = state.vy / speed;
  const fz = state.vz / speed;

  const hLen = Math.hypot(fx, fz) || 1;
  const rx = fz / hLen;
  const rz = -fx / hLen;

  const relX = flight.x - state.wx;
  const relZ = flight.z - state.wz;
  const side: 1 | -1 = relX * rx + relZ * rz >= 0 ? 1 : -1;

  // Dramatic 3/4 megalophobia vantage: 210m ahead of center (near colossal eye & brow), 520m lateral, +85m above
  const slotFwd = 210;
  const slotLat = 520;
  const slotUp = 85;

  const slotX = state.wx + fx * slotFwd + rx * (side * slotLat);
  const slotY = clamp(state.wy + fy * slotFwd + slotUp, 500, 20500);
  const slotZ = state.wz + fz * slotFwd + rz * (side * slotLat);

  const toSlotX = slotX - flight.x;
  const toSlotY = slotY - flight.alt;
  const toSlotZ = slotZ - flight.z;
  const slotDistM = Math.hypot(toSlotX, toSlotY, toSlotZ);
  const kunDistM = Math.hypot(state.wx - flight.x, state.wy - flight.alt, state.wz - flight.z);

  const caughtUp = slotDistM < 220 && kunDistM < 1150;

  const leadTime = clamp(slotDistM / 550, 0.1, 1.4);
  const aimX = toSlotX + state.vx * leadTime;
  const aimY = toSlotY + state.vy * leadTime;
  const aimZ = toSlotZ + state.vz * leadTime;

  let desiredYaw = Math.atan2(aimX, aimZ);
  let desiredPitch = clamp(Math.atan2(aimY, Math.hypot(aimX, aimZ) || 1), -0.55, 0.55);

  // Once near the vantage slot, gently angle camera inward toward the colossal Kun's massive flank & head!
  if (slotDistM < 260) {
    const tForm = 1 - clamp(slotDistM / 260, 0, 1);
    const toKunX = state.wx - flight.x;
    const toKunY = state.wy - flight.alt;
    const toKunZ = state.wz - flight.z;
    const kunYaw = Math.atan2(toKunX, toKunZ);
    const kunPitch = clamp(Math.atan2(toKunY, Math.hypot(toKunX, toKunZ) || 1), -0.35, 0.35);

    let dBlend = kunYaw - desiredYaw;
    while (dBlend > Math.PI) dBlend -= Math.PI * 2;
    while (dBlend < -Math.PI) dBlend += Math.PI * 2;
    desiredYaw += dBlend * tForm * 0.72;
    desiredPitch += (kunPitch - desiredPitch) * tForm * 0.72;
  }

  let dYaw = desiredYaw - flight.yaw;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;
  const dPitch = desiredPitch - flight.pitch;

  const yawRate = clamp(dYaw * 1.9, -1.25, 1.25);
  const pitchRate = clamp(dPitch * 1.6, -0.75, 0.75);

  const closingDot =
    (toSlotX * Math.sin(flight.yaw) + toSlotZ * Math.cos(flight.yaw)) / Math.max(slotDistM, 1);
  let targetSpeed: number;
  if (slotDistM > 240) {
    const turnBrake = closingDot > 0.2 ? 1.0 : 0.45;
    const surge = clamp(slotDistM * 0.55, 60, 400) * turnBrake;
    targetSpeed = clamp(speed + surge, 75, 460);
  } else {
    const alongErr = toSlotX * fx + toSlotY * fy + toSlotZ * fz;
    targetSpeed = clamp(speed + clamp(alongErr * 0.55, -35, 55), 42, 220);
  }

  return {
    yawRate,
    pitchRate,
    targetSpeed,
    caughtUp,
    slotDistM,
  };
}
