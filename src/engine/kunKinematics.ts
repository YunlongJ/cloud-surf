import { clamp, smoothstep, type CameraBasis } from './presets';
import {
  computeAircraftScreenIndicator,
  worldVecToThreeView,
  type AircraftScreenIndicator,
  type ChaseAutopilotResult,
} from './aircraftKinematics';
import type { FlightState } from './types';

/**
 * True 1:1 colossal physical dimensions of the Ancient Sky Kun (沧溟巨鲲) — 10× mythic titan scale (2× expanded):
 *  - Length:   16,800 meters (~16.8 km, spanning an entire alpine horizon)
 *  - Wingspan: 12,600 meters ("翼若垂天之云")
 *  - Height:   2,160 meters (vaulted whale-leviathan cranium & dorsal crest)
 */
export const KUN_RENDER_SCALE = 16.0;
export const KUN_LENGTH_M = 16800;
export const KUN_WINGSPAN_M = 12600;
export const KUN_HEIGHT_M = 2160;

export const KUN_BREACH_FREQ = 0.085; // ~74s full whale breach-crest-plunge cycle
/** Strictly keep the 16.8 km Sky Kun in high-altitude sky airspace above all clouds & mountains */
export const KUN_MIN_HIGH_ALT_M = 11200;
/** Full-body vertical clearance above highest terrain point under the Kun's 16.8 km × 12.6 km footprint */
export const KUN_TERRAIN_CLEARANCE_M = 5200;

export interface KunEncounterState {
  active: boolean;
  cooldown: number;
  encounterId: number;
  /** Independent world-space center position in meters (East=+X, Alt=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Mean cruise altitude around which the Kun performs colossal whale breaching arcs */
  baseAlt: number;
  /** Independent horizontal velocity vector in m/s */
  vx: number;
  vz: number;
  /** Instantaneous vertical climb/dive speed from whale breaching arc (m/s) */
  vy: number;
  yaw: number;
  pitch: number;
  bank: number;
  /** Subtle colossal sky-arc turn rate (rad/s) */
  turnRate: number;
  /** Whale breaching cycle phase (asymmetric surge -> crest -> plunge) */
  breachPhase: number;
  /** Vertical whale breaching amplitude (m) */
  breachAmp: number;
  /** Direction (+1/-1) of slow whale barrel-roll at breach apex */
  breachRollSign: 1 | -1;
  /** Instantaneous whale dorsal spinal arch (-1..+1) synced to breach crest & plunge */
  breachArch: number;
  /** Continuous dorso-ventral whale tail-fluke propulsion & pectoral rowing phase */
  swimPhase: number;
  age: number;
  cpaTime: number;
  duration: number;
  /** Smooth atmospheric cloud-emergence envelope (0..1) */
  visibilityAlpha: number;
}

export interface WhaleBreachSample {
  /** Vertical offset relative to baseAlt (meters) */
  offsetY: number;
  /** Instantaneous vertical velocity dY/dt (m/s) */
  vy: number;
  /** Whale pitch angle in radians (steep nose-up breach -> level crest -> nose-down plunge) */
  pitch: number;
  /** Humpback-style apex barrel-bank angle in radians */
  apexRoll: number;
  /** Spinal arch (-1 ventral bend during breach rise, +1 arched back over crest/plunge) */
  spinalArch: number;
  /** Forward speed multiplier (surges on breach ascent, glides weightlessly over crest) */
  speedFactor: number;
}

/**
 * Pure whale breaching & porpoising trajectory profile modeled on humpback/blue whales:
 *  - Powerful nose-up breaching ascent out of the cloud sea (+22°..+28°)
 *  - Weightless sunlit crest with majestic slow lateral barrel-bank (±18°..24°)
 *  - Smooth arched-back nose-down plunge (-20°..-26°) back into the clouds
 */
export function evaluateWhaleBreachKinematics(
  phase: number,
  breachAmp: number,
  horizSpeed: number,
  rollSign: 1 | -1 = 1,
  breachFreq = KUN_BREACH_FREQ,
): WhaleBreachSample {
  const s1 = Math.sin(phase);
  const c1 = Math.cos(phase);
  const s2 = Math.sin(2 * phase - 0.55);
  const c2 = Math.cos(2 * phase - 0.55);
  const s3 = Math.sin(3 * phase);
  const c3 = Math.cos(3 * phase);

  // Asymmetric whale porpoising waveform: sharper energetic climb out of clouds, fuller lofted crest, graceful dive
  const wave = s1 + 0.24 * s2 - 0.08 * c3;
  const dWaveDp = c1 + 0.48 * c2 + 0.24 * s3;
  const d2WaveDp2 = -s1 - 0.96 * s2 + 0.72 * c3;

  const offsetY = wave * breachAmp;
  const vy = dWaveDp * breachAmp * breachFreq;
  const safeHoriz = Math.max(horizSpeed, 40);
  const pitch = clamp(Math.atan2(vy, safeHoriz) * 1.48, -0.46, 0.48);

  // Humpback whale rolls gently onto its flank near the sunlit breach apex, leveling out for the deep dive
  const crest01 = smoothstep(0.18, 0.96, s1);
  const apexRoll = rollSign * crest01 * 0.36;

  // Spinal curvature matches real cetacean breaching: body bows upward over the crest and into the plunge
  const spinalArch = clamp(-d2WaveDp2 * 0.65, -1, 1);

  // Momentum surge during upward climb out of cloud deck, weightless hang near crest
  const speedFactor = clamp(1.0 + 0.14 * clamp(dWaveDp, -1, 1) - 0.1 * crest01, 0.84, 1.18);

  return {
    offsetY,
    vy,
    pitch,
    apexRoll,
    spinalArch,
    speedFactor,
  };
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
 * so the player naturally witnesses the colossal leviathan breaching through the cloud sea.
 */
export function createInitialKunEncounter(
  rng: () => number = Math.random,
): KunEncounterState {
  return {
    active: false,
    cooldown: 2.0 + rng() * 1.2,
    encounterId: 0,
    wx: 0,
    wy: 12400,
    wz: 0,
    baseAlt: 12400,
    vx: 0,
    vy: 0,
    vz: 135,
    yaw: 0,
    pitch: 0,
    bank: 0,
    turnRate: 0,
    breachPhase: 0,
    breachAmp: 920,
    breachRollSign: 1,
    breachArch: 0,
    swimPhase: 0,
    age: 0,
    cpaTime: 0,
    duration: 0,
    visibilityAlpha: 0,
  };
}

/**
 * Samples the highest terrain elevation across a 9-point footprint covering the entire
 * 16.8 km length × 12.6 km wingspan of the Sky Kun so neither its pitching snout/tail
 * nor its barrel-rolling pectoral wingtips can ever clip ground or mountain peaks.
 */
function sampleKunFootprintTerrainM(
  wx: number,
  wz: number,
  fx: number,
  fz: number,
  localTerrainM: number,
  terrainHeightAt?: (x: number, z: number) => number,
): number {
  if (!terrainHeightAt) return localTerrainM;
  const rx = fz;
  const rz = -fx;
  return Math.max(
    localTerrainM,
    terrainHeightAt(wx, wz),
    terrainHeightAt(wx + fx * 8200, wz + fz * 8200),
    terrainHeightAt(wx - fx * 8200, wz - fz * 8200),
    terrainHeightAt(wx + fx * 4200, wz + fz * 4200),
    terrainHeightAt(wx - fx * 4200, wz - fz * 4200),
    terrainHeightAt(wx + rx * 6200, wz + rz * 6200),
    terrainHeightAt(wx - rx * 6200, wz - rz * 6200),
    terrainHeightAt(wx + fx * 3000 + rx * 4800, wz + fz * 3000 + rz * 4800),
    terrainHeightAt(wx + fx * 3000 - rx * 4800, wz + fz * 3000 - rz * 4800),
  );
}

/**
 * Spawn an independent 16.8 km colossal Sky Kun breaching like a mythic humpback whale
 * across the forward cloud horizon to showcase awe-inspiring megalophobia (巨物感).
 */
export function spawnKunEncounter(
  flight: FlightState,
  basis: CameraBasis,
  prevEncounterId = 0,
  rng: () => number = Math.random,
  immediateSighting = false,
  localTerrainM = 0,
  terrainHeightAt?: (x: number, z: number) => number,
): KunEncounterState {
  const { hfx, hfz, urx, urz } = getHorizontalAxes(basis);
  const playerHeadingYaw = Math.atan2(hfx, hfz);

  // Sweeping majestic diagonal crossing (50°..78° across the player's cloud corridor)
  // so the user beholds the FULL 16.8 km whale-breach silhouette & 12.6 km wing-fins high in the sky!
  const side: 1 | -1 = rng() < 0.5 ? 1 : -1;
  const relDeg = 50 + rng() * 28;
  const airwayYaw = playerHeadingYaw + side * relDeg * (Math.PI / 180);

  // Titanic 16.8 km whale-glide cruising speed (~138-176 m/s)
  const horizSpeed = 138 + rng() * 38;
  const fx = Math.sin(airwayYaw);
  const fz = Math.cos(airwayYaw);
  const vx = fx * horizSpeed;
  const vz = fz * horizSpeed;

  // Monumental high-altitude framing distance for a 16,800m-long, 12,600m-wingspan leviathan:
  // At 16.5-20.5 km ahead and 11.5-15 km high, the colossal Sky Kun sails across the upper sky with ZERO ground clipping!
  const forwardDistM = immediateSighting
    ? 16200 + rng() * 2600
    : 18500 + rng() * 3400;

  // Offset gently toward the entry side so its breaching rostrum & 12.6 km wing-fins sweep heroically across the sky
  const latOffsetM = immediateSighting
    ? -side * (1800 + rng() * 1200)
    : -side * (4200 + rng() * 2200);

  const wx = flight.x + hfx * forwardDistM + urx * latOffsetM;
  const wz = flight.z + hfz * forwardDistM + urz * latOffsetM;

  // Strictly high-altitude sky domain (>= 11,200 m and >= 5,200 m above ANY peak under its 16.8km × 12.6km footprint!)
  const footprintGroundM = sampleKunFootprintTerrainM(wx, wz, fx, fz, localTerrainM, terrainHeightAt);
  const minKunAlt = Math.max(KUN_MIN_HIGH_ALT_M, footprintGroundM + KUN_TERRAIN_CLEARANCE_M);
  const breachAmp = 820 + rng() * 280;
  const preferredHighAlt = Math.max(flight.alt + 4200, minKunAlt + breachAmp + 550);
  const baseAlt = clamp(preferredHighAlt + (rng() - 0.3) * 1400, minKunAlt + breachAmp + 400, 21500);

  // Start right on the dramatic upward breaching surge high above the cloud sea!
  const breachPhase = immediateSighting ? 0.22 : -0.35 + rng() * 0.65;
  const breachRollSign: 1 | -1 = side;
  const breach = evaluateWhaleBreachKinematics(breachPhase, breachAmp, horizSpeed, breachRollSign);
  const wy = clamp(baseAlt + breach.offsetY, minKunAlt, 22500);

  // Very gentle colossal whale-migration curve (~42-68km radius turn)
  const turnRate = side * (0.0018 + rng() * 0.0018);
  const bank = clamp(-turnRate * 16.0 + breach.apexRoll, -0.44, 0.44);

  const cpaTime = immediateSighting ? 22.0 : 38.0;
  const duration = 140.0 + rng() * 40.0;

  return {
    active: true,
    cooldown: 0,
    encounterId: prevEncounterId + 1,
    wx,
    wy,
    wz,
    baseAlt,
    vx,
    vy: breach.vy,
    vz,
    yaw: airwayYaw,
    pitch: breach.pitch,
    bank,
    turnRate,
    breachPhase,
    breachAmp,
    breachRollSign,
    breachArch: breach.spinalArch,
    swimPhase: rng() * Math.PI * 2,
    age: 0,
    cpaTime,
    duration,
    visibilityAlpha: immediateSighting ? 0.96 : 0.04,
  };
}

/**
 * Step the independent 16.8 km colossal Sky Kun simulation.
 * Advances along its own sweeping whale-migration curve + dramatic breaching-and-diving arc.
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
  terrainHeightAt?: (x: number, z: number) => number,
): KunEncounterState {
  if (paused) {
    return state;
  }

  const safeDt = clamp(dt, 0.001, 0.1);

  if (!state.active) {
    const nextCooldown = state.cooldown - safeDt;
    if (nextCooldown <= 0) {
      const isFirst = state.encounterId === 0;
      return spawnKunEncounter(
        flight,
        basis,
        state.encounterId,
        rng,
        isFirst,
        localTerrainM,
        terrainHeightAt,
      );
    }
    return {
      ...state,
      cooldown: nextCooldown,
      visibilityAlpha: 0,
    };
  }

  const nextAge = state.age + safeDt;

  // Gentle colossal whale-migration curve in XZ plane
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

  const horizSpeed = Math.hypot(vx, vz) || 150;
  const nextBreachPhase = state.breachPhase + safeDt * KUN_BREACH_FREQ;
  const breach = evaluateWhaleBreachKinematics(
    nextBreachPhase,
    state.breachAmp,
    horizSpeed,
    state.breachRollSign,
  );

  // Modulate forward advance slightly with whale breach momentum (surges on climb, hangs gracefully at crest)
  const wx = state.wx + vx * breach.speedFactor * safeDt;
  const wz = state.wz + vz * breach.speedFactor * safeDt;

  // Sample 9-point terrain footprint beneath the full 16.8 km × 12.6 km body so it NEVER clips ground or mountains!
  const fx = vx / horizSpeed;
  const fz = vz / horizSpeed;
  const groundUnderKun = sampleKunFootprintTerrainM(
    wx,
    wz,
    fx,
    fz,
    localTerrainM,
    terrainHeightAt,
  );
  const minKunAlt = Math.max(KUN_MIN_HIGH_ALT_M, groundUnderKun + KUN_TERRAIN_CLEARANCE_M);
  const nextBaseAlt = Math.max(state.baseAlt, minKunAlt + state.breachAmp + 350);
  const targetWy = clamp(nextBaseAlt + breach.offsetY, minKunAlt, 22500);
  // Smoothly lift above towering peaks (like Mount Everest) with strict hard floor at minKunAlt
  const wy =
    targetWy > state.wy + 28
      ? Math.max(minKunAlt, state.wy + (targetWy - state.wy) * Math.min(1, safeDt * 2.4))
      : Math.max(minKunAlt, targetWy);

  const yaw = Math.atan2(vx, vz);

  // Authentic cetacean dorso-ventral tail-fluke strokes: slightly faster during upward breach climb, slower at sunlit crest
  const strokeRate = 0.48 + 0.14 * clamp(breach.vy / 80, -0.5, 1.0);
  const nextSwimPhase = state.swimPhase + safeDt * strokeRate;

  // Combine whale apex barrel-roll + migration turn bank + subtle tail-stroke roll
  const bank = clamp(
    -state.turnRate * 16.0 + breach.apexRoll + Math.sin(nextSwimPhase * 0.5) * 0.045,
    -0.46,
    0.46,
  );

  const distM = Math.hypot(wx - flight.x, wy - flight.alt, wz - flight.z);
  const pastCpa = nextAge > state.cpaTime + 14.0;

  // Never despawn while the player is approaching/escorting or admiring the 16.8 km titan within 44 km
  const shouldDespawn =
    !chasing &&
    pastCpa &&
    (distM > 78000 || (nextAge >= state.duration && distM > 44000));

  if (shouldDespawn) {
    return {
      ...state,
      active: false,
      cooldown: 32.0 + rng() * 26.0,
      visibilityAlpha: 0,
    };
  }

  // Slow cinematic cloud-mist fade in / horizon fade out calibrated for 16.8 km viewing ranges
  const fadeIn = clamp(nextAge / 2.4, 0.08, 1);
  const fadeOutTime =
    chasing || distM < 44000 ? 1 : clamp((state.duration - nextAge) / 6.0, 0, 1);
  const distFade = chasing
    ? 1 - smoothstep(62000, 90000, distM)
    : 1 - smoothstep(52000, 78000, distM);
  const visibilityAlpha = clamp(Math.min(fadeIn, fadeOutTime) * distFade, 0, 1);

  return {
    ...state,
    wx,
    wy,
    wz,
    baseAlt: nextBaseAlt,
    vx,
    vy: breach.vy,
    vz,
    yaw,
    pitch: breach.pitch,
    bank,
    breachPhase: nextBreachPhase,
    breachArch: breach.spinalArch,
    swimPhase: nextSwimPhase,
    age: nextAge,
    visibilityAlpha,
  };
}

/**
 * Compute camera-local transform and screen indicator for the 16.8 km Sky Kun.
 * Uses a generous 11,200m bounding radius pad so it never clips prematurely when its tail or wings remain in view!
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
  // 11,200m bounding sphere covers 16,800m length + 12,600m wingspan + trailing silk ribbons
  const boundPad = 11200;
  const inView =
    state.active &&
    state.visibilityAlpha > 0.02 &&
    depth > -boundPad &&
    depth < 92000 &&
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
 * Guides the player into a jaw-dropping 3/4 megalophobia vantage off the 16.8 km Kun's flank & slightly above
 * its massive brow/wing-fin, matching its serene glide speed so the breaching whale-titan fills the horizon!
 */
export function computeKunEscortAutopilot(
  flight: FlightState,
  state: KunEncounterState,
): ChaseAutopilotResult {
  const speed = Math.hypot(state.vx, state.vy, state.vz) || 145;
  const fx = state.vx / speed;
  const fy = state.vy / speed;
  const fz = state.vz / speed;

  const hLen = Math.hypot(fx, fz) || 1;
  const rx = fz / hLen;
  const rz = -fx / hLen;

  const relX = flight.x - state.wx;
  const relZ = flight.z - state.wz;
  const side: 1 | -1 = relX * rx + relZ * rz >= 0 ? 1 : -1;

  // Dramatic 3/4 megalophobia vantage for the 16.8 km × 12.6 km titan:
  // 3,800m ahead of center, 8,600m lateral (safely outside 6.3 km banked half-wing!), +2,050m above
  const slotFwd = 3800;
  const slotLat = 8600;
  const slotUp = 2050;

  const slotX = state.wx + fx * slotFwd + rx * (side * slotLat);
  const slotY = clamp(state.wy + fy * slotFwd + slotUp, 9500, 22500);
  const slotZ = state.wz + fz * slotFwd + rz * (side * slotLat);

  const toSlotX = slotX - flight.x;
  const toSlotY = slotY - flight.alt;
  const toSlotZ = slotZ - flight.z;
  const slotDistM = Math.hypot(toSlotX, toSlotY, toSlotZ);
  const kunDistM = Math.hypot(state.wx - flight.x, state.wy - flight.alt, state.wz - flight.z);

  const caughtUp = slotDistM < 1800 && kunDistM < 11500;

  const leadTime = clamp(slotDistM / 550, 0.1, 1.4);
  const aimX = toSlotX + state.vx * leadTime;
  const aimY = toSlotY + state.vy * leadTime;
  const aimZ = toSlotZ + state.vz * leadTime;

  let desiredYaw = Math.atan2(aimX, aimZ);
  let desiredPitch = clamp(Math.atan2(aimY, Math.hypot(aimX, aimZ) || 1), -0.55, 0.55);

  // Once near the vantage slot, gently angle camera inward toward the colossal 16.8 km Kun's massive flank & head!
  if (slotDistM < 1900) {
    const tForm = 1 - clamp(slotDistM / 1900, 0, 1);
    const toKunX = state.wx - flight.x;
    const toKunY = state.wy - flight.alt;
    const toKunZ = state.wz - flight.z;
    const kunYaw = Math.atan2(toKunX, toKunZ);
    const kunPitch = clamp(Math.atan2(toKunY, Math.hypot(toKunX, toKunZ) || 1), -0.35, 0.35);

    let dBlend = kunYaw - desiredYaw;
    while (dBlend > Math.PI) dBlend -= Math.PI * 2;
    while (dBlend < -Math.PI) dBlend += Math.PI * 2;
    desiredYaw += dBlend * tForm * 0.74;
    desiredPitch += (kunPitch - desiredPitch) * tForm * 0.74;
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
  if (slotDistM > 1400) {
    const turnBrake = closingDot > 0.2 ? 1.0 : 0.45;
    const surge = clamp(slotDistM * 0.38, 100, 380) * turnBrake;
    targetSpeed = clamp(speed + surge, 115, 460);
  } else {
    const alongErr = toSlotX * fx + toSlotY * fy + toSlotZ * fz;
    targetSpeed = clamp(speed + clamp(alongErr * 0.35, -50, 85), 95, 310);
  }

  return {
    yawRate,
    pitchRate,
    targetSpeed,
    caughtUp,
    slotDistM,
  };
}
