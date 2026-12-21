import { clamp, computeCloudDeckTopM, smoothstep, WORLD_WRAP } from './presets';
import type { AircraftEncounterState } from './aircraftKinematics';
import type { KunEncounterState } from './kunKinematics';
import type { SerpentPose } from './serpentKinematics';
import { WILDLIFE_SPECIES_MAP, type WildlifeGroupState } from './altitudeWildlife';
import type { CloudShapeParams, FlightState } from './types';

/** Number of GPU 3D wake capsule segments passed to FS_CLOUD and FS_COMPOSITE */
export const MAX_WAKE_CAPSULES = 8;
/** Player breadcrumb wake segments (trailing up to ~1.8 km behind the player's flight path) */
const PLAYER_WAKE_SEGMENTS = 5;

export interface WakeNode {
  x: number;
  y: number;
  z: number;
  age: number;
  radiusM: number;
  strength: number;
  /** Transient 0..1 aerodynamic vortex collar intensity (0 during gentle flight; rises briefly on high-speed entry / hard banking) */
  vortexFactor: number;
}

export interface CloudWakeState {
  /** Ordered newest [0] -> oldest [N-1] world-space breadcrumb nodes behind the player */
  playerNodes: WakeNode[];
  /** Distance accumulated since last wake breadcrumb drop (meters) */
  distSinceDropM: number;
  /** Localized 0..1 cloud-wall occupancy at player position from the previous step */
  prevCloudOccupancy: number;
  /** Transient 0..1 boundary-crossing cloud-wall penetration impulse (decays back to 0 in ~1.4s) */
  pierceImpulse: number;
  /** Transient 0..1 canopy mist/pierce intensity (zero in clear air; fades quickly after entering clouds) */
  playerCloudPierce: number;
  /** Smoothed 0..1 aerodynamic turbulence buffet while cleaving cloud walls */
  turbulenceBuffet: number;
}

export interface PackedWakeUniforms {
  /** 8 * 4 floats: [startRelX, startRelY, startRelZ, radiusM] in camera-relative meters */
  wakeA: Float32Array;
  /** 8 * 4 floats: [endRelX, endRelY, endRelZ, strength01] in camera-relative meters */
  wakeB: Float32Array;
  /** 8 floats: per-capsule transient vortex collar strength (0 = clean cloud parting, >0 = brief turbulent vortex rim) */
  wakeVortex: Float32Array;
  activeCount: number;
}

export interface EntityOcclusionSegment {
  active: boolean;
  startRel: [number, number, number];
  endRel: [number, number, number];
  radiusM: number;
  centerDistM: number;
}

function wrapSignedDelta(a: number, b: number, wrap = WORLD_WRAP): number {
  let d = ((a - b) % wrap + wrap) % wrap;
  if (d > wrap * 0.5) d -= wrap;
  return d;
}

/**
 * Estimates localized 0..1 cloud-patch occupancy at a 3D world point so cloud-breaking impulses
 * only fire when actually piercing cloud walls rather than continuously across an entire altitude band.
 */
export function estimateLocalCloudOccupancy(
  x: number,
  altM: number,
  z: number,
  shape: CloudShapeParams,
  cloudBaseM = 1350,
): number {
  const cloudTop = computeCloudDeckTopM(shape, cloudBaseM);
  const inBand =
    smoothstep(cloudBaseM - 120, cloudBaseM + 200, altM) *
    (1 - smoothstep(cloudTop - 360, cloudTop + 220, altM));
  if (inBand <= 0.005 || shape.coverage <= 0.05) return 0;

  // Deterministic multi-scale spatial cloud-cell mask (3-7 km cells separated by clear sky gaps)
  const f1 =
    0.5 +
    0.5 *
      Math.sin(x * 0.00058 + Math.cos(z * 0.00044) * 1.45) *
      Math.cos(z * 0.00052 - Math.sin(x * 0.00036) * 1.25);
  const f2 =
    0.5 +
    0.5 *
      Math.sin(x * 0.00125 - z * 0.00095 + 1.3) *
      Math.cos(z * 0.00118 + x * 0.00072 - 0.8);
  const cell = f1 * 0.64 + f2 * 0.36;
  const threshold = clamp(0.86 - shape.coverage * 0.72, 0.16, 0.82);
  const patchMask = smoothstep(threshold - 0.12, threshold + 0.18, cell);
  return clamp(inBand * patchMask, 0, 1);
}

export function createCloudWakeState(): CloudWakeState {
  return {
    playerNodes: [],
    distSinceDropM: 0,
    prevCloudOccupancy: 0,
    pierceImpulse: 0,
    playerCloudPierce: 0,
    turbulenceBuffet: 0,
  };
}

/**
 * Advances the player's 3D volumetric cloud-cleaving wake trail and transient cloud-entry dynamics.
 * Clouds always part physically along the flight path, while swirling vortex collars and canopy mist
 * occur ONLY transiently when piercing cloud walls at speed or banking sharply (never permanently!).
 */
export function stepCloudWakeState(
  state: CloudWakeState,
  flight: FlightState,
  fwd: [number, number, number],
  shape: CloudShapeParams,
  dt: number,
  paused: boolean,
  cloudBaseM = 1350,
  overrideOccupancy?: number,
): CloudWakeState {
  if (paused || dt <= 0) return state;

  const speed = Math.max(0, flight.speed);
  const speed01 = clamp(speed / 460, 0, 1);
  const bankIntensity = smoothstep(0.08, 0.34, Math.abs(flight.roll));
  const highSpeedShear = smoothstep(0.58, 0.96, speed01);

  const occupancy =
    overrideOccupancy !== undefined
      ? clamp(overrideOccupancy, 0, 1)
      : estimateLocalCloudOccupancy(flight.x, flight.alt, flight.z, shape, cloudBaseM);

  // Detect cloud-wall boundary crossing (entering a cloud from clearer air) -> brief transient impulse!
  // Seed baseline occupancy on the very first frame so startup never triggers a phantom pierce spike.
  const isFirstStep = state.playerNodes.length === 0;
  const entryDelta = isFirstStep ? 0 : Math.max(0, occupancy - state.prevCloudOccupancy);
  const entrySpike = clamp(entryDelta * (1.85 + speed01 * 2.2), 0, 1);
  const decayedImpulse = state.pierceImpulse * Math.exp(-dt * 1.85);
  const nextImpulse = clamp(Math.max(decayedImpulse, entrySpike), 0, 1);

  // Transient vortex intensity for newly dropped wake segments:
  // Calm straight flight -> ~0 (clean parting only); high-speed entry or sharp banking -> brief vortex swirl!
  const liveVortex = clamp(
    (nextImpulse * 0.72 + bankIntensity * 0.45 + highSpeedShear * 0.28) * (0.25 + 0.75 * occupancy),
    0,
    0.85,
  );

  // Drop new breadcrumb nodes every ~180..300m so flight paths carve smooth parting tunnels
  const dropSpacingM = 175 + speed01 * 125;
  let distSinceDropM = state.distSinceDropM + speed * dt;
  const nodes: WakeNode[] = state.playerNodes
    .map((n) => ({
      ...n,
      age: n.age + dt,
      radiusM: n.radiusM + dt * (14 + speed01 * 12),
      strength: n.strength * Math.exp(-dt * 0.21),
      // Vortices dissipate significantly faster (~1.2s half-life) than the parted air channel (~4s)
      vortexFactor: n.vortexFactor * Math.exp(-dt * 1.15),
    }))
    .filter((n) => n.age < 9.5 && n.strength > 0.04);

  const bowRadiusM = 112 + speed01 * 82;
  const bowStrength = clamp(0.42 + speed01 * 0.56, 0.42, 1.0);

  if (nodes.length === 0) {
    nodes.unshift(
      {
        x: flight.x,
        y: flight.alt,
        z: flight.z,
        age: 0,
        radiusM: bowRadiusM,
        strength: bowStrength,
        vortexFactor: liveVortex,
      },
      {
        x: flight.x - fwd[0] * 240,
        y: flight.alt - fwd[1] * 240,
        z: flight.z - fwd[2] * 240,
        age: 0.7,
        radiusM: bowRadiusM * 1.18,
        strength: bowStrength * 0.82,
        vortexFactor: liveVortex * 0.5,
      },
    );
    distSinceDropM = 0;
  } else {
    nodes[0] = {
      x: flight.x,
      y: flight.alt,
      z: flight.z,
      age: 0,
      radiusM: bowRadiusM,
      strength: bowStrength,
      vortexFactor: liveVortex,
    };
    if (distSinceDropM >= dropSpacingM) {
      nodes.splice(1, 0, {
        x: flight.x,
        y: flight.alt,
        z: flight.z,
        age: 0.05,
        radiusM: bowRadiusM * 1.05,
        strength: bowStrength,
        vortexFactor: liveVortex,
      });
      distSinceDropM = 0;
    }
  }

  while (nodes.length > PLAYER_WAKE_SEGMENTS + 1) {
    nodes.pop();
  }

  // Transient canopy mist & buffet: peaks briefly on cloud-wall penetration, settles near zero in steady air
  const targetPierce = clamp(
    nextImpulse * (0.45 + 0.55 * speed01) + occupancy * highSpeedShear * bankIntensity * 0.32,
    0,
    1,
  );
  const targetBuffet = clamp(
    nextImpulse * (0.38 + 0.62 * speed01) + occupancy * highSpeedShear * 0.16,
    0,
    1,
  );

  const riseRate = targetPierce > state.playerCloudPierce ? 8.5 : 3.2;
  const blend = 1 - Math.exp(-dt * riseRate);
  return {
    playerNodes: nodes,
    distSinceDropM,
    prevCloudOccupancy: occupancy,
    pierceImpulse: nextImpulse,
    playerCloudPierce: state.playerCloudPierce + (targetPierce - state.playerCloudPierce) * blend,
    turbulenceBuffet: state.turbulenceBuffet + (targetBuffet - state.turbulenceBuffet) * blend,
  };
}

/**
 * Packs up to 8 active camera-relative 3D wake capsules (Player parting path + Aircraft wake + 1,050m Sky Kun canyon)
 * and per-capsule transient vortex strengths directly into pre-allocated Float32Arrays.
 */
export function packWakeUniforms(
  state: CloudWakeState,
  flight: FlightState,
  aircraft: AircraftEncounterState | null,
  aircraftEnabled: boolean,
  kun: KunEncounterState | null,
  kunEnabled: boolean,
  outA: Float32Array,
  outB: Float32Array,
  outVortex?: Float32Array,
): PackedWakeUniforms {
  const vortexBuf = outVortex ?? new Float32Array(MAX_WAKE_CAPSULES);
  outA.fill(0);
  outB.fill(0);
  vortexBuf.fill(0);

  let idx = 0;

  // 1. Player cloud-cleaving wake segments (slots 0..4)
  for (let i = 0; i < Math.min(PLAYER_WAKE_SEGMENTS, state.playerNodes.length - 1); i++) {
    const a = state.playerNodes[i];
    const b = state.playerNodes[i + 1];
    const strength = clamp(0.5 * (a.strength + b.strength), 0, 1);
    if (strength <= 0.03) continue;
    const rad = Math.max(85, 0.5 * (a.radiusM + b.radiusM));
    const o = idx * 4;
    outA[o + 0] = wrapSignedDelta(a.x, flight.x);
    outA[o + 1] = a.y - flight.alt;
    outA[o + 2] = wrapSignedDelta(a.z, flight.z);
    outA[o + 3] = rad;
    outB[o + 0] = wrapSignedDelta(b.x, flight.x);
    outB[o + 1] = b.y - flight.alt;
    outB[o + 2] = wrapSignedDelta(b.z, flight.z);
    outB[o + 3] = strength;
    vortexBuf[idx] = clamp(0.5 * (a.vortexFactor + b.vortexFactor), 0, 1);
    idx++;
  }

  // 2. Aircraft cloud-parting wake capsule (slot 5) — wingtip vortices strongest on heavy airliners
  if (idx < MAX_WAKE_CAPSULES && aircraftEnabled && aircraft && aircraft.active && aircraft.visibilityAlpha > 0.05) {
    const dx = aircraft.wx - flight.x;
    const dy = aircraft.wy - flight.alt;
    const dz = aircraft.wz - flight.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 14000) {
      const vLen = Math.hypot(aircraft.vx, aircraft.vy, aircraft.vz) || 1;
      const fx = aircraft.vx / vLen;
      const fy = aircraft.vy / vLen;
      const fz = aircraft.vz / vLen;
      const wakeLen = aircraft.type === 'airliner' ? 920 : aircraft.type === 'business_jet' ? 680 : 540;
      const wakeRad = aircraft.type === 'airliner' ? 115 : aircraft.type === 'business_jet' ? 82 : 68;
      const o = idx * 4;
      outA[o + 0] = dx + fx * 30;
      outA[o + 1] = dy + fy * 30;
      outA[o + 2] = dz + fz * 30;
      outA[o + 3] = wakeRad;
      outB[o + 0] = dx - fx * wakeLen;
      outB[o + 1] = dy - fy * wakeLen;
      outB[o + 2] = dz - fz * wakeLen;
      outB[o + 3] = clamp(aircraft.visibilityAlpha * 0.96, 0, 1);
      vortexBuf[idx] =
        (aircraft.type === 'airliner' ? 0.55 : aircraft.type === 'business_jet' ? 0.28 : 0.34) *
        aircraft.visibilityAlpha;
      idx++;
    }
  }

  // 3. Colossal 16,800m Ancient Sky Kun whale-breaching cloud-parting canyon (slots 6..7)
  if (idx < MAX_WAKE_CAPSULES && kunEnabled && kun && kun.active && kun.visibilityAlpha > 0.05) {
    const dx = kun.wx - flight.x;
    const dy = kun.wy - flight.alt;
    const dz = kun.wz - flight.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 90000) {
      const vLen = Math.hypot(kun.vx, kun.vy, kun.vz) || 1;
      const fx = kun.vx / vLen;
      const fy = kun.vy / vLen;
      const fz = kun.vz / vLen;

      // Primary 16,800m body cleave capsule (cleaves a colossal sky canyon as it breaches through cloud decks!)
      const o1 = idx * 4;
      outA[o1 + 0] = dx + fx * 7600;
      outA[o1 + 1] = dy + fy * 7600;
      outA[o1 + 2] = dz + fz * 7600;
      outA[o1 + 3] = 3600;
      outB[o1 + 0] = dx - fx * 8600;
      outB[o1 + 1] = dy - fy * 8600;
      outB[o1 + 2] = dz - fz * 8600;
      outB[o1 + 3] = clamp(kun.visibilityAlpha * 1.0, 0, 1);
      vortexBuf[idx] = 0.18 * kun.visibilityAlpha;
      idx++;

      // Trailing billowing 20 km cloud-sea canyon pulsing with the Kun's dorso-ventral whale tail-fluke stroke
      if (idx < MAX_WAKE_CAPSULES) {
        const o2 = idx * 4;
        outA[o2 + 0] = dx - fx * 8400;
        outA[o2 + 1] = dy - fy * 8400;
        outA[o2 + 2] = dz - fz * 8400;
        outA[o2 + 3] = 4000;
        outB[o2 + 0] = dx - fx * 20000;
        outB[o2 + 1] = dy - fy * 20000;
        outB[o2 + 2] = dz - fz * 20000;
        outB[o2 + 3] = clamp(kun.visibilityAlpha * 0.72, 0, 1);
        const wingStrokePulse = 0.16 + 0.48 * Math.pow(Math.abs(Math.sin(kun.swimPhase)), 1.6);
        vortexBuf[idx] = wingStrokePulse * kun.visibilityAlpha;
        idx++;
      }
    }
  }

  return { wakeA: outA, wakeB: outB, wakeVortex: vortexBuf, activeCount: idx };
}

export interface PackedOcclusionUniforms {
  airStart: Float32Array;
  airEnd: Float32Array;
  kunStart: Float32Array;
  kunEnd: Float32Array;
  serpStart: Float32Array;
  serpEnd: Float32Array;
  wildStart: Float32Array;
  wildEnd: Float32Array;
}

/**
 * Builds camera-relative 3D bounding segments for Aircraft, Colossal 16.8 km Sky Kun,
 * Snow-Mountain White Serpent, and nearest altitude wildlife group so FS_COMPOSITE computes
 * exact per-pixel foreground volumetric cloud occlusion & distance haze!
 */
export function computeEntityOcclusionSegments(
  flight: FlightState,
  aircraft: AircraftEncounterState | null,
  kun: KunEncounterState | null,
  serpents?: SerpentPose[],
  creaturesEnabled = true,
  wildlifeGroup?: WildlifeGroupState | null,
): PackedOcclusionUniforms {
  const airStart = new Float32Array([0, 0, 0, 1]);
  const airEnd = new Float32Array([0, 0, 0, 0]);
  const kunStart = new Float32Array([0, 0, 0, 1]);
  const kunEnd = new Float32Array([0, 0, 0, 0]);
  const serpStart = new Float32Array([0, 0, 0, 1]);
  const serpEnd = new Float32Array([0, 0, 0, 0]);
  const wildStart = new Float32Array([0, 0, 0, 1]);
  const wildEnd = new Float32Array([0, 0, 0, 0]);

  if (aircraft && aircraft.active && aircraft.visibilityAlpha > 0.01) {
    const dx = aircraft.wx - flight.x;
    const dy = aircraft.wy - flight.alt;
    const dz = aircraft.wz - flight.z;
    const vLen = Math.hypot(aircraft.vx, aircraft.vy, aircraft.vz) || 1;
    const fx = aircraft.vx / vLen;
    const fy = aircraft.vy / vLen;
    const fz = aircraft.vz / vLen;
    const nose = aircraft.type === 'airliner' ? 35 : aircraft.type === 'business_jet' ? 20 : 14;
    const tail = aircraft.type === 'airliner' ? 820 : aircraft.type === 'business_jet' ? 640 : 480;
    const rad = aircraft.type === 'airliner' ? 76 : 48;
    airStart[0] = dx + fx * nose;
    airStart[1] = dy + fy * nose;
    airStart[2] = dz + fz * nose;
    airStart[3] = rad;
    airEnd[0] = dx - fx * tail;
    airEnd[1] = dy - fy * tail;
    airEnd[2] = dz - fz * tail;
    airEnd[3] = 1;
  }

  if (creaturesEnabled && kun && kun.active && kun.visibilityAlpha > 0.01) {
    const dx = kun.wx - flight.x;
    const dy = kun.wy - flight.alt;
    const dz = kun.wz - flight.z;
    const vLen = Math.hypot(kun.vx, kun.vy, kun.vz) || 1;
    const fx = kun.vx / vLen;
    const fy = kun.vy / vLen;
    const fz = kun.vz / vLen;
    kunStart[0] = dx + fx * 8200;
    kunStart[1] = dy + fy * 8200;
    kunStart[2] = dz + fz * 8200;
    kunStart[3] = 6400;
    kunEnd[0] = dx - fx * 9200;
    kunEnd[1] = dy - fy * 9200;
    kunEnd[2] = dz - fz * 9200;
    kunEnd[3] = 1;
  }

  if (creaturesEnabled && serpents && serpents.length > 0) {
    let best: SerpentPose | null = null;
    let bestD2 = Infinity;
    for (const s of serpents) {
      const dx = wrapSignedDelta(s.center[0], flight.x);
      const dy = s.center[1] - flight.alt;
      const dz = wrapSignedDelta(s.center[2], flight.z);
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    if (best && bestD2 < 56000 * 56000 && best.spine.length >= 2) {
      const head = best.headPos;
      const tail = best.spine[best.spine.length - 1];
      serpStart[0] = wrapSignedDelta(head[0], flight.x);
      serpStart[1] = head[1] - flight.alt;
      serpStart[2] = wrapSignedDelta(head[2], flight.z);
      serpStart[3] = Math.max(1400, best.boundRadius * 0.72);
      serpEnd[0] = wrapSignedDelta(tail.x, flight.x);
      serpEnd[1] = tail.y - flight.alt;
      serpEnd[2] = wrapSignedDelta(tail.z, flight.z);
      serpEnd[3] = 1;
    }
  }

  if (creaturesEnabled && wildlifeGroup && wildlifeGroup.active && wildlifeGroup.visibilityAlpha > 0.01) {
    const spec = WILDLIFE_SPECIES_MAP[wildlifeGroup.species];
    const dx = wildlifeGroup.wx - flight.x;
    const dy = wildlifeGroup.wy - flight.alt;
    const dz = wildlifeGroup.wz - flight.z;
    const vLen = Math.hypot(wildlifeGroup.vx, wildlifeGroup.vy, wildlifeGroup.vz) || 1;
    const fx = wildlifeGroup.vx / vLen;
    const fy = wildlifeGroup.vy / vLen;
    const fz = wildlifeGroup.vz / vLen;
    const halfSpan = spec.motionStyle === 'whale_breach' ? 360 : 120;
    wildStart[0] = dx + fx * halfSpan;
    wildStart[1] = dy + fy * halfSpan;
    wildStart[2] = dz + fz * halfSpan;
    wildStart[3] = Math.max(95, spec.groupRadiusM);
    wildEnd[0] = dx - fx * halfSpan;
    wildEnd[1] = dy - fy * halfSpan;
    wildEnd[2] = dz - fz * halfSpan;
    wildEnd[3] = 1;
  }

  return { airStart, airEnd, kunStart, kunEnd, serpStart, serpEnd, wildStart, wildEnd };
}
