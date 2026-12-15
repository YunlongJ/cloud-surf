import { clamp, smoothstep, WORLD_WRAP } from './presets';
import type { AlpineHeightfield } from './terrainHeightfield';
import type { FlightState } from './types';

export interface SnowSerpentSpec {
  id: string;
  landmarkId: string;
  name: string;
  mountainName: string;
  /** World peak center XZ matching terrainHeightfield.ts */
  peakX: number;
  peakZ: number;
  /** Approximate peak elevation (m) for telemetry/framing */
  peakElevM: number;
  /** Target total anatomical length from snout to tail tip (3,000 - 5,000 meters) */
  lengthM: number;
  /** Mid-body muscular cylindrical radius (20 - 40 m => 40 - 80 m trunk diameter!) */
  maxRadiusM: number;
  /** Sculpted anatomical head length (120 - 150 m) */
  headLengthM: number;
  /** Sculpted anatomical head width across temporal jaw muscles (~60 - 74 m) */
  headWidthM: number;
  /** Sculpted anatomical head height (~34 - 44 m) */
  headHeightM: number;
  /** Single glacial-mirror vertical-slit eye diameter (10 - 15 m) */
  eyeDiameterM: number;
  /** Approximate individual white-jade scale width at mid-trunk (8 - 12 m) */
  scaleWidthM: number;
  /** Starting polar angle around peak (radians) where the colossal head perches on the summit */
  headAngleRad: number;
  /** Radial distance from summit apex at the neck base (meters) */
  headRadiusFromPeakM: number;
  /** Radial distance from summit apex at the lowest coiled tail apron (meters) */
  tailRadiusFromPeakM: number;
  /** Total angular wrap around the snow peak (radians — ~3 full spiral turns = 6*PI ≈ 18.85 rad!) */
  coilArcRad: number;
  /** Coil winding sign (+1 CCW, -1 CW) */
  coilDir: 1 | -1;
  /** Subtle lift of chin/neck crest above the summit snow peak (meters) */
  headRearLiftM: number;
  /** Number of dense spine samples along all 3 coils */
  spineSamples: number;
  /** Deterministic phase seed */
  phaseSeed: number;
}

/**
 * Single locked snow-mountain peak that hosts the colossal White Serpent.
 * Strictly guarantees ONLY ONE peak in the world has a White Serpent at any time (for dramatic rarity & 4x better performance).
 */
export const LOCKED_SERPENT_PEAK_ID = 'everest' as const;

/**
 * Colossal 5× Titan Snow-Mountain White Serpent (珠峰白蛇) — locked strictly to Mount Everest (珠穆朗玛峰, 8,848m):
 * - Total length: ~23.25 km spiraling 3 full turns around Mount Everest's snow massif
 * - Trunk diameter: 380 m (towering alpine ridge width!)
 * - Head: 740 m long × 350 m wide actively patrolling & rearing atop the summit
 * - Eyes: 70 m glacial-lake mirror vertical-slit eyes
 * - Individual scales: 54 m wide tilted white-jade ice-rock platforms
 */
export const SNOW_SERPENT_SPECS: SnowSerpentSpec[] = [
  {
    id: 'everest_white_serpent',
    landmarkId: LOCKED_SERPENT_PEAK_ID,
    name: '珠峰白蛇',
    mountainName: '珠穆朗玛峰',
    peakX: 11200,
    peakZ: 13600,
    peakElevM: 8848,
    lengthM: 23250,
    maxRadiusM: 190, // 380 m trunk diameter!
    headLengthM: 740,
    headWidthM: 350,
    headHeightM: 210,
    eyeDiameterM: 70,
    scaleWidthM: 54,
    headAngleRad: -2.42,
    headRadiusFromPeakM: 260,
    tailRadiusFromPeakM: 2320,
    coilArcRad: Math.PI * 5.85, // ~3 full sweeping spiral turns around Everest's massif!
    coilDir: 1,
    headRearLiftM: 68,
    spineSamples: 224,
    phaseSeed: 0.4,
  },
];

export interface SerpentSpineNode {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Exact terrain elevation directly beneath this spine node */
  groundY: number;
  /** Normalized body coordinate 0 (neck base behind skull) .. 1 (tail tip) */
  s: number;
  /** Cumulative 3D arc length from neck base (meters) */
  arcM: number;
}

export interface SerpentCollisionSegment {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
}

export interface SerpentPose {
  spec: SnowSerpentSpec;
  /** Dense terrain-conforming spine samples from neck-base (0) to tail tip (N-1) */
  spine: SerpentSpineNode[];
  /** Measured actual 3D arc length including sculpted head (meters) */
  actualLengthM: number;
  /** World-space position of the sculpted head skull occiput/base */
  headPos: [number, number, number];
  /** Unit forward direction the serpent head is gazing across the snow domain */
  headFwd: [number, number, number];
  /** Unit dorsal up direction of the head */
  headUp: [number, number, number];
  /** Unit right axis of the head */
  headRight: [number, number, number];
  /** Bounding center for quick frustum / distance checks */
  center: [number, number, number];
  /** Bounding sphere radius around center */
  boundRadius: number;
  /** Breathing & subtle living tongue-flick phase */
  breathPhase: number;
  tongueExtend01: number;
  /** Solid-body collision capsules covering the 124-148 m head + all 3 coiled rings */
  collisionSegments: SerpentCollisionSegment[];
}

export interface SerpentViewStatus {
  active: boolean;
  spec: SnowSerpentSpec | null;
  distanceM: number;
  visible: boolean;
  screenX: number;
  screenY: number;
  edgeAngleDeg: number;
}

function wrapDelta(a: number, b: number, wrap = WORLD_WRAP): number {
  let d = ((a - b) % wrap + wrap) % wrap;
  if (d > wrap * 0.5) d -= wrap;
  return d;
}

/**
 * Anatomical cross-sectional body radius along normalized spine s in [0 (neck) .. 1 (tail tip)].
 * Broad muscular neck (0.76x) seamlessly joins the 70m skull, swells to monumental 48-76m trunk across
 * the upper & middle coils, then tapers gracefully to a glacier-carving pointed tail tip.
 */
export function serpentRadiusAt(s: number, maxRadiusM: number): number {
  const t = clamp(s, 0, 1);
  if (t < 0.08) {
    // Powerful muscular neck smoothly swelling into the broad skyscraper-width trunk
    const k = t / 0.08;
    return maxRadiusM * (0.76 + 0.24 * smoothstep(0, 1, k));
  }
  if (t < 0.68) {
    // Monumental 48-76m full-width body coils across all 3 mountain-hugging rings!
    const k = (t - 0.08) / 0.60;
    return maxRadiusM * (1.0 - 0.14 * k + 0.04 * Math.sin(k * Math.PI));
  }
  // Bold anatomical posterior taper to pointed glacier-carving tail tip
  const k = (t - 0.68) / 0.32;
  return maxRadiusM * Math.max(0.11, 0.86 * Math.pow(1 - k, 1.18));
}

/**
 * Evaluates a Snow-Mountain White Serpent's exact terrain-hugging 3-coil 3D spine, summit-perched
 * colossal head pose, living micro-breathing, and solid anti-clipping collision capsules.
 */
export function evaluateSerpentPose(
  spec: SnowSerpentSpec,
  heightfield: AlpineHeightfield,
  peakScale: number,
  timeSec: number,
): SerpentPose {
  const N = spec.spineSamples;
  const spine: SerpentSpineNode[] = new Array(N);
  const breathPhase = timeSec * 0.68 + spec.phaseSeed;
  const breathScale = 1 + 0.026 * Math.sin(breathPhase);

  // Continuous living helical glide around the snow mountain (~0.068 rad/s -> unmistakable living motion!)
  const crawlAngle = timeSec * 0.068 * -spec.coilDir;
  const liveHeadAngle = spec.headAngleRad + crawlAngle;
  const coilBreath = 1 + 0.042 * Math.sin(timeSec * 0.34 + spec.phaseSeed);
  const rearCycle = Math.sin(timeSec * 0.42 + spec.phaseSeed * 1.3);

  // Lively forked crimson tongue flick every ~7.5 seconds
  const flickCycle = (timeSec * 0.135 + spec.phaseSeed * 0.37) % 1;
  let tongueExtend01 = 0;
  if (flickCycle > 0.84 && flickCycle < 0.96) {
    const f = (flickCycle - 0.84) / 0.12;
    tongueExtend01 = Math.sin(f * Math.PI);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  let prevX = 0;
  let prevY = 0;
  let prevZ = 0;
  let cumArc = 0;

  for (let i = 0; i < N; i++) {
    const s = i / (N - 1);

    // Propagating sinusoidal muscular slither wave traveling visibly from neck (s=0) to tail (s=1)!
    const wavePhase = s * Math.PI * 16.0 - timeSec * 1.55 + spec.phaseSeed;
    const slitherEnv = smoothstep(0.02, 0.14, s) * (1 - smoothstep(0.86, 0.995, s));
    const headSlither = Math.sin(-timeSec * 0.72 + spec.phaseSeed) * (1 - smoothstep(0.0, 0.12, s));

    // Active helical coil around the mountain waist + concertina angular muscle wave
    const thetaWave = Math.cos(wavePhase) * 0.065 * slitherEnv;
    const theta = liveHeadAngle + spec.coilDir * spec.coilArcRad * s + thetaWave;

    const baseR =
      (spec.headRadiusFromPeakM +
        (spec.tailRadiusFromPeakM - spec.headRadiusFromPeakM) * Math.pow(s, 1.04)) *
      coilBreath;

    const slitherRadial =
      Math.sin(wavePhase) * (spec.maxRadiusM * 1.48) * slitherEnv +
      headSlither * (spec.maxRadiusM * 0.55);
    const r = Math.max(95, baseR + slitherRadial);

    const wx = spec.peakX + Math.cos(theta) * r;
    const wz = spec.peakZ + Math.sin(theta) * r;

    // Traveling muscular ribcage peristalsis along the colossal trunk
    const musclePulse = 1 + 0.032 * Math.sin(wavePhase * 0.5);
    const rad = serpentRadiusAt(s, spec.maxRadiusM) * (s < 0.5 ? breathScale : 1) * musclePulse;

    // Sample terrain beneath centerline + lateral flanks so the massive 250-380 m trunk NEVER sinks into cliffs!
    const hCenter = heightfield.heightAt(wx, wz, peakScale);
    const tangentX = -Math.sin(theta) * spec.coilDir;
    const tangentZ = Math.cos(theta) * spec.coilDir;
    const perpX = -tangentZ;
    const perpZ = tangentX;
    const probeSpan = rad * 0.72;
    const hSideA = heightfield.heightAt(wx + perpX * probeSpan, wz + perpZ * probeSpan, peakScale);
    const hSideB = heightfield.heightAt(wx - perpX * probeSpan, wz - perpZ * probeSpan, peakScale);
    const hFwd = heightfield.heightAt(wx + tangentX * probeSpan * 0.6, wz + tangentZ * probeSpan * 0.6, peakScale);
    const groundY = Math.max(
      hCenter,
      (hSideA + hSideB) * 0.5,
      Math.max(hSideA, hSideB) - rad * 0.22,
      hFwd - rad * 0.2,
    );

    // Living rearing lift near the summit neck + subtle muscular dorsal arching along traveling slither crests
    const summitLift =
      spec.headRearLiftM * (0.86 + 0.42 * rearCycle) * Math.pow(Math.max(0, 1 - s / 0.10), 1.65) +
      Math.sin(breathPhase) * 9.0 * Math.max(0, 1 - s / 0.14);
    const archLift = (0.5 + 0.5 * Math.sin(wavePhase * 0.5 + 0.7)) * (rad * 0.22) * slitherEnv;

    // Ventral belly glides flush over the snow mountain flanks (zero floating, zero sinking!)
    const wy = groundY + rad * 0.84 + summitLift + archLift;

    if (i > 0) {
      cumArc += Math.hypot(wx - prevX, wy - prevY, wz - prevZ);
    }
    prevX = wx;
    prevY = wy;
    prevZ = wz;

    spine[i] = { x: wx, y: wy, z: wz, radius: rad, groundY, s, arcM: cumArc };

    if (wx - rad < minX) minX = wx - rad;
    if (wx + rad > maxX) maxX = wx + rad;
    if (wy - rad < minY) minY = wy - rad;
    if (wy + rad > maxY) maxY = wy + rad;
    if (wz - rad < minZ) minZ = wz - rad;
    if (wz + rad > maxZ) maxZ = wz + rad;
  }

  // Smooth the vertical spine profile over 2 gentle passes while NEVER dropping below groundY + rad * 0.80
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < N - 1; i++) {
      const avgY = spine[i - 1].y * 0.25 + spine[i].y * 0.5 + spine[i + 1].y * 0.25;
      const minSafeY = spine[i].groundY + spine[i].radius * 0.80;
      spine[i].y = Math.max(minSafeY, avgY);
    }
  }

  // Living patrolling 620-740 m head gliding around the summit crest & scanning the snow domain!
  const n0 = spine[0];
  const n2 = spine[Math.min(3, N - 1)];
  const neckDirX = n0.x - n2.x;
  const neckDirZ = n0.z - n2.z;
  const neckLen = Math.hypot(neckDirX, neckDirZ) || 1;
  const outX = Math.cos(liveHeadAngle);
  const outZ = Math.sin(liveHeadAngle);

  // Expressive wide lateral predator scanning sway (+/- 26 deg)
  const sway =
    Math.sin(timeSec * 0.52 + spec.phaseSeed) * 0.34 +
    Math.sin(timeSec * 0.23 + spec.phaseSeed * 2.1) * 0.14;
  // Blend forward crawl tangent (55%) with outward summit gaze (45%) so the moving head leads its slithering body!
  let rawFx = (neckDirX / neckLen) * 0.55 + outX * 0.45;
  let rawFz = (neckDirZ / neckLen) * 0.55 + outZ * 0.45;
  const rawLen = Math.hypot(rawFx, rawFz) || 1;
  rawFx /= rawLen;
  rawFz /= rawLen;

  const cosS = Math.cos(sway);
  const sinS = Math.sin(sway);
  const horizFx = rawFx * cosS - rawFz * sinS;
  const horizFz = rawFx * sinS + rawFz * cosS;

  // Dynamic rearing/dipping gaze pitch as the colossal white serpent surveys the peaks & clouds
  const pitchRad = -0.09 + rearCycle * 0.15 + Math.sin(breathPhase * 0.7) * 0.035;
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);

  const headFwd: [number, number, number] = [horizFx * cp, sp, horizFz * cp];
  let hrX = headFwd[2];
  let hrZ = -headFwd[0];
  const hrLen = Math.hypot(hrX, hrZ) || 1;
  hrX /= hrLen;
  hrZ /= hrLen;

  // Natural subtle head banking roll into turns
  const headRoll = -Math.cos(timeSec * 0.52 + spec.phaseSeed) * 0.11;
  const cRoll = Math.cos(headRoll);
  const sRoll = Math.sin(headRoll);

  const hu0X = headFwd[1] * hrZ;
  const hu0Y = headFwd[2] * hrX - headFwd[0] * hrZ;
  const hu0Z = -headFwd[1] * hrX;
  const hu0Len = Math.hypot(hu0X, hu0Y, hu0Z) || 1;
  const u0X = hu0X / hu0Len;
  const u0Y = hu0Y / hu0Len;
  const u0Z = hu0Z / hu0Len;

  const headRight: [number, number, number] = [
    hrX * cRoll + u0X * sRoll,
    u0Y * sRoll,
    hrZ * cRoll + u0Z * sRoll,
  ];
  const headUp: [number, number, number] = [
    u0X * cRoll - hrX * sRoll,
    u0Y * cRoll,
    u0Z * cRoll - hrZ * sRoll,
  ];

  // Ensure the colossal 620-740 m head & chin NEVER dip into the summit snow ridge
  const snoutCheckX = n0.x + headFwd[0] * (spec.headLengthM * 0.62);
  const snoutCheckZ = n0.z + headFwd[2] * (spec.headLengthM * 0.62);
  const summitUnderHead = Math.max(
    n0.groundY,
    heightfield.heightAt(spec.peakX, spec.peakZ, peakScale),
    heightfield.heightAt(snoutCheckX, snoutCheckZ, peakScale),
  );
  const headBaseY = Math.max(n0.y + 18, summitUnderHead + spec.headHeightM * 0.58 + Math.max(0, rearCycle) * 42);
  const headPos: [number, number, number] = [n0.x, headBaseY, n0.z];

  // Smoothly blend first 8 neck nodes up to meet the moving summit head base with zero kink
  for (let i = 0; i < Math.min(8, N); i++) {
    const blend = Math.pow(1 - i / 8, 1.5);
    spine[i].y = Math.max(spine[i].y, spine[i].y * (1 - blend) + headBaseY * blend);
  }

  // Expand bounding box for the colossal 620-740 m head
  const headReach = spec.headLengthM * 1.08;
  minX = Math.min(minX, headPos[0] - headReach);
  maxX = Math.max(maxX, headPos[0] + headReach);
  minY = Math.min(minY, headPos[1] - spec.headHeightM);
  maxY = Math.max(maxY, headPos[1] + spec.headHeightM * 1.45);
  minZ = Math.min(minZ, headPos[2] - headReach);
  maxZ = Math.max(maxZ, headPos[2] + headReach);

  const center: [number, number, number] = [
    (minX + maxX) * 0.5,
    (minY + maxY) * 0.5,
    (minZ + maxZ) * 0.5,
  ];
  const boundRadius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 360;

  // Build dense solid-body anti-clipping collision capsules covering the 740m head + all 3 coiled rings
  const collisionSegments: SerpentCollisionSegment[] = [];
  collisionSegments.push({
    ax: headPos[0] - headFwd[0] * (spec.headLengthM * 0.08),
    ay: headPos[1] - headFwd[1] * (spec.headLengthM * 0.08),
    az: headPos[2] - headFwd[2] * (spec.headLengthM * 0.08),
    bx: headPos[0] + headFwd[0] * (spec.headLengthM * 0.45),
    by: headPos[1] + headFwd[1] * (spec.headLengthM * 0.45),
    bz: headPos[2] + headFwd[2] * (spec.headLengthM * 0.45),
    radius: spec.headWidthM * 0.52,
  });
  collisionSegments.push({
    ax: headPos[0] + headFwd[0] * (spec.headLengthM * 0.42),
    ay: headPos[1] + headFwd[1] * (spec.headLengthM * 0.42),
    az: headPos[2] + headFwd[2] * (spec.headLengthM * 0.42),
    bx: headPos[0] + headFwd[0] * (spec.headLengthM * 0.92),
    by: headPos[1] + headFwd[1] * (spec.headLengthM * 0.92),
    bz: headPos[2] + headFwd[2] * (spec.headLengthM * 0.92),
    radius: spec.headWidthM * 0.34,
  });
  // ~64 dense spine capsules covering the entire 17-23 km moving body
  const stride = Math.max(2, Math.floor(N / 64));
  for (let i = 0; i < N - 1; i += stride) {
    const j = Math.min(N - 1, i + stride);
    const a = spine[i];
    const b = spine[j];
    collisionSegments.push({
      ax: a.x,
      ay: a.y,
      az: a.z,
      bx: b.x,
      by: b.y,
      bz: b.z,
      radius: Math.max(a.radius, b.radius) * 1.06,
    });
  }

  return {
    spec,
    spine,
    actualLengthM: cumArc + spec.headLengthM,
    headPos,
    headFwd,
    headUp,
    headRight,
    center,
    boundRadius,
    breathPhase,
    tongueExtend01,
    collisionSegments,
  };
}

/**
 * Evaluates all high-altitude Snow-Mountain White Serpents across the world.
 */
export function evaluateAllSerpents(
  heightfield: AlpineHeightfield,
  peakScale: number,
  timeSec: number,
): SerpentPose[] {
  return SNOW_SERPENT_SPECS.map((spec) => evaluateSerpentPose(spec, heightfield, peakScale, timeSec));
}

/**
 * Finds the nearest snow-mountain White Serpent to the player and projects its summit-perched head into screen space.
 */
export function computeNearestSerpentView(
  poses: SerpentPose[],
  flight: FlightState,
  aspect: number,
  fovDeg = 45,
): SerpentViewStatus {
  if (poses.length === 0) {
    return {
      active: false,
      spec: null,
      distanceM: 0,
      visible: false,
      screenX: 0.5,
      screenY: 0.5,
      edgeAngleDeg: 0,
    };
  }

  let bestPose = poses[0];
  let bestDist = Infinity;
  let bestDx = 0;
  let bestDy = 0;
  let bestDz = 0;

  for (const pose of poses) {
    const dx = wrapDelta(pose.headPos[0], flight.x);
    const dy = pose.headPos[1] - flight.alt;
    const dz = wrapDelta(pose.headPos[2], flight.z);
    const d = Math.hypot(dx, dy, dz);
    if (d < bestDist) {
      bestDist = d;
      bestPose = pose;
      bestDx = dx;
      bestDy = dy;
      bestDz = dz;
    }
  }

  const cp = Math.cos(flight.pitch);
  const sp = Math.sin(flight.pitch);
  const sy = Math.sin(flight.yaw);
  const cy = Math.cos(flight.yaw);
  const fwdX = cp * sy;
  const fwdY = sp;
  const fwdZ = cp * cy;

  let rX = fwdZ;
  let rZ = -fwdX;
  const rLen = Math.hypot(rX, rZ) || 1;
  rX /= rLen;
  rZ /= rLen;
  const uX = -fwdY * rZ;
  const uY = rZ * fwdX - rX * fwdZ;
  const uZ = fwdY * rX;

  const camX = bestDx * rX + bestDz * rZ;
  const camY = bestDx * uX + bestDy * uY + bestDz * uZ;
  const camZ = bestDx * fwdX + bestDy * fwdY + bestDz * fwdZ;

  const tanY = Math.tan((fovDeg * Math.PI) / 360);
  const tanX = tanY * Math.max(aspect, 0.5);
  const ndcX = camZ > 1 ? camX / (camZ * tanX) : camX >= 0 ? 1.5 : -1.5;
  const ndcY = camZ > 1 ? camY / (camZ * tanY) : camY >= 0 ? 1.5 : -1.5;

  const screenX = clamp(ndcX * 0.5 + 0.5, 0.04, 0.96);
  const screenY = clamp(0.5 - ndcY * 0.5, 0.06, 0.94);
  const edgeAngleDeg = (Math.atan2(-ndcY, ndcX) * 180) / Math.PI;
  const visible =
    camZ > 25 &&
    bestDist < 55000 &&
    Math.abs(ndcX) < 1.25 &&
    Math.abs(ndcY) < 1.25;

  return {
    active: bestDist < 58000,
    spec: bestPose.spec,
    distanceM: bestDist,
    visible,
    screenX,
    screenY,
    edgeAngleDeg,
  };
}
