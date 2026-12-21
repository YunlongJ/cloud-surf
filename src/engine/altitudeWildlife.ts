import { clamp, smoothstep, type CameraBasis } from './presets';
import { worldVecToThreeView } from './aircraftKinematics';
import { evaluateWhaleBreachKinematics } from './kunKinematics';
import type { FlightState } from './types';

export type WildlifeSpeciesId =
  | 'valley_macaws'
  | 'cloud_storks'
  | 'highland_flamingos'
  | 'cloud_whale';

export interface WildlifeSpeciesSpec {
  id: WildlifeSpeciesId;
  nameZh: string;
  nameEn: string;
  /** Relative GLB path inside /public/models/ (works on dev server + GitHub Pages subpath) */
  modelPath: string;
  /** Inclusive ecological altitude envelope (meters) */
  minAltM: number;
  maxAltM: number;
  /** Number of individual animated creatures in one formation group */
  flockSize: number;
  /** Three.js uniform scale factor applied to the GLB model */
  modelScale: number;
  /** Approximate visual bounding radius of the whole group in meters */
  groupRadiusM: number;
  /** Base horizontal flight/swim speed in m/s */
  speedMps: number;
  /** Minimum vertical clearance above alpine terrain (meters) */
  minTerrainClearanceM: number;
  /** Spawn forward distance range [min, max] in meters */
  spawnForwardRangeM: [number, number];
  /** Spawn lateral offset range in meters */
  spawnLateralMaxM: number;
  /** Maximum viewing/despawn distance in meters */
  maxRangeM: number;
  /** Animation playback speed multiplier */
  animTimeScale: number;
  /** Motion archetype: agile bird flock vs. whale breaching arc */
  motionStyle: 'flock_weave' | 'thermal_soar' | 'high_chevron' | 'whale_breach';
}

export const WILDLIFE_SPECIES: readonly WildlifeSpeciesSpec[] = [
  {
    id: 'valley_macaws',
    nameZh: '翠谷金刚鹦鹉',
    nameEn: 'Valley Macaws',
    modelPath: './models/Parrot.glb',
    minAltM: 450,
    maxAltM: 3000,
    flockSize: 5,
    modelScale: 0.12,
    groupRadiusM: 95,
    speedMps: 48,
    minTerrainClearanceM: 260,
    spawnForwardRangeM: [520, 1550],
    spawnLateralMaxM: 480,
    maxRangeM: 4600,
    animTimeScale: 1.35,
    motionStyle: 'flock_weave',
  },
  {
    id: 'cloud_storks',
    nameZh: '云海白鹳群',
    nameEn: 'Cloud-Rim Storks',
    modelPath: './models/Stork.glb',
    minAltM: 1800,
    maxAltM: 5800,
    flockSize: 5,
    modelScale: 0.085,
    groupRadiusM: 145,
    speedMps: 56,
    minTerrainClearanceM: 380,
    spawnForwardRangeM: [680, 1950],
    spawnLateralMaxM: 640,
    maxRangeM: 6200,
    animTimeScale: 0.95,
    motionStyle: 'thermal_soar',
  },
  {
    id: 'highland_flamingos',
    nameZh: '雪峰朱鹤群',
    nameEn: 'Alpine Flamingos',
    modelPath: './models/Flamingo.glb',
    minAltM: 3200,
    maxAltM: 7800,
    flockSize: 5,
    modelScale: 0.09,
    groupRadiusM: 155,
    speedMps: 66,
    minTerrainClearanceM: 480,
    spawnForwardRangeM: [780, 2250],
    spawnLateralMaxM: 720,
    maxRangeM: 7400,
    animTimeScale: 1.05,
    motionStyle: 'high_chevron',
  },
  {
    id: 'cloud_whale',
    nameZh: '云海苍鲸',
    nameEn: 'Cloud Blue Whale',
    modelPath: './models/blue-whale.glb',
    minAltM: 5800,
    maxAltM: 14500,
    flockSize: 1,
    // Native blue-whale.glb length is 5.12 units -> 10.5× gives an elegant 54m long × 25m flipper-span sky blue whale
    modelScale: 10.5,
    groupRadiusM: 65,
    speedMps: 64,
    minTerrainClearanceM: 1600,
    spawnForwardRangeM: [950, 2100],
    spawnLateralMaxM: 750,
    maxRangeM: 7800,
    animTimeScale: 0.85,
    motionStyle: 'whale_breach',
  },
] as const;

export const WILDLIFE_SPECIES_MAP: Record<WildlifeSpeciesId, WildlifeSpeciesSpec> = {
  valley_macaws: WILDLIFE_SPECIES[0],
  cloud_storks: WILDLIFE_SPECIES[1],
  highland_flamingos: WILDLIFE_SPECIES[2],
  cloud_whale: WILDLIFE_SPECIES[3],
};

export interface WildlifeMemberOffset {
  /** Longitudinal offset along group forward vector (m) */
  fwdM: number;
  /** Lateral offset along group right vector (m) */
  latM: number;
  /** Vertical offset (m) */
  upM: number;
  /** Individual wing-flap / swim phase offset (seconds) */
  phaseOffsetS: number;
  /** Individual scale variation (0.88..1.12) */
  scaleJitter: number;
}

export interface WildlifeGroupState {
  id: number;
  species: WildlifeSpeciesId;
  active: boolean;
  /** Group center world position (East=+X, Alt=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Mean altitude around which whale breaches or birds oscillate */
  baseAlt: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  bank: number;
  turnRate: number;
  phase: number;
  breachAmp: number;
  rollSign: 1 | -1;
  age: number;
  duration: number;
  visibilityAlpha: number;
  members: WildlifeMemberOffset[];
}

export interface AltitudeWildlifeState {
  groups: WildlifeGroupState[];
  nextId: number;
  respawnCooldown: number;
}

export interface WildlifeMemberWorldPose {
  wx: number;
  wy: number;
  wz: number;
  viewPos: [number, number, number];
  viewFwd: [number, number, number];
  viewUp: [number, number, number];
  distanceM: number;
  inView: boolean;
  scale: number;
  phaseOffsetS: number;
}

export function getWildlifeSpeciesSpec(id: WildlifeSpeciesId): WildlifeSpeciesSpec {
  return WILDLIFE_SPECIES_MAP[id];
}

/**
 * Returns every wildlife species whose ecological altitude envelope contains `altM`.
 */
export function getEligibleWildlifeSpecies(altM: number): WildlifeSpeciesSpec[] {
  return WILDLIFE_SPECIES.filter((s) => altM >= s.minAltM && altM <= s.maxAltM);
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

function buildFormationMembers(
  spec: WildlifeSpeciesSpec,
  rng: () => number,
): WildlifeMemberOffset[] {
  if (spec.flockSize <= 1) {
    return [{ fwdM: 0, latM: 0, upM: 0, phaseOffsetS: 0, scaleJitter: 1.0 }];
  }

  const members: WildlifeMemberOffset[] = [];
  const baseSpacing = spec.id === 'valley_macaws' ? 32 : spec.id === 'cloud_storks' ? 52 : 58;
  for (let i = 0; i < spec.flockSize; i++) {
    if (i === 0) {
      members.push({
        fwdM: 0,
        latM: 0,
        upM: 0,
        phaseOffsetS: rng() * 0.8,
        scaleJitter: 1.06,
      });
      continue;
    }
    const rank = Math.ceil(i / 2);
    const side = i % 2 === 1 ? 1 : -1;
    const jitter = (rng() - 0.5) * 0.28;
    members.push({
      fwdM: -rank * baseSpacing * (0.95 + jitter * 0.4),
      latM: side * rank * baseSpacing * (0.92 + jitter * 0.35),
      upM: (rng() - 0.5) * baseSpacing * 0.42 + rank * (spec.motionStyle === 'high_chevron' ? 7 : 4),
      phaseOffsetS: i * 0.31 + rng() * 0.45,
      scaleJitter: 0.9 + rng() * 0.2,
    });
  }
  return members;
}

export function createAltitudeWildlifeState(): AltitudeWildlifeState {
  return {
    groups: [],
    nextId: 1,
    respawnCooldown: 0.35,
  };
}

/**
 * Spawns a single wildlife group (bird flock or Cloud Blue Whale) inside the player's forward
 * flight corridor at a valid ecological altitude with guaranteed terrain clearance.
 */
export function spawnWildlifeGroup(
  speciesId: WildlifeSpeciesId,
  flight: FlightState,
  basis: CameraBasis,
  groupId: number,
  rng: () => number = Math.random,
  localTerrainM = 0,
  terrainHeightAt?: (x: number, z: number) => number,
): WildlifeGroupState {
  const spec = WILDLIFE_SPECIES_MAP[speciesId];
  const { hfx, hfz, urx, urz } = getHorizontalAxes(basis);
  const playerYaw = Math.atan2(hfx, hfz);

  const side: 1 | -1 = rng() < 0.5 ? 1 : -1;
  // Diagonal crossing angle (38°..74°) so birds and whale present dramatic broadside & 3/4 silhouettes
  const crossDeg = spec.motionStyle === 'whale_breach' ? 46 + rng() * 28 : 34 + rng() * 38;
  const yaw = playerYaw + side * crossDeg * (Math.PI / 180);

  const speed = spec.speedMps * (0.88 + rng() * 0.24);
  const vx = Math.sin(yaw) * speed;
  const vz = Math.cos(yaw) * speed;

  const [minFwd, maxFwd] = spec.spawnForwardRangeM;
  const fwdDist = minFwd + rng() * (maxFwd - minFwd);
  // Start slightly on the entry side so the formation glides cleanly across the camera view
  const latDist = -side * (spec.spawnLateralMaxM * (0.22 + rng() * 0.65));

  const wx = flight.x + hfx * fwdDist + urx * latDist;
  const wz = flight.z + hfz * fwdDist + urz * latDist;

  const isWhale = spec.motionStyle === 'whale_breach';
  const probeR = isWhale ? 520 : 220;
  const terrainHere = terrainHeightAt
    ? Math.max(
        localTerrainM,
        terrainHeightAt(wx, wz),
        terrainHeightAt(wx + probeR, wz),
        terrainHeightAt(wx - probeR, wz),
        terrainHeightAt(wx, wz + probeR),
        terrainHeightAt(wx, wz - probeR),
      )
    : localTerrainM;
  const minSafeAlt = Math.max(spec.minAltM, terrainHere + spec.minTerrainClearanceM);
  const maxSafeAlt = Math.max(minSafeAlt + 240, spec.maxAltM);

  const altBias = isWhale ? 360 : 80;
  const baseAlt = clamp(flight.alt + altBias + (rng() - 0.5) * 320, minSafeAlt + (isWhale ? 260 : 40), maxSafeAlt);
  const breachAmp = isWhale ? 170 + rng() * 80 : 32 + rng() * 28;
  const phase = isWhale ? 0.12 + rng() * 0.55 : rng() * Math.PI * 2;
  const rollSign: 1 | -1 = side;

  let wy = baseAlt;
  let vy = 0;
  let pitch = 0;
  let bank = 0;
  if (isWhale) {
    const sample = evaluateWhaleBreachKinematics(phase, breachAmp, speed, rollSign, 0.14);
    wy = clamp(baseAlt + sample.offsetY, minSafeAlt, maxSafeAlt + breachAmp);
    vy = sample.vy;
    pitch = sample.pitch;
    bank = sample.apexRoll;
  } else {
    wy = clamp(baseAlt + Math.sin(phase) * breachAmp, minSafeAlt, maxSafeAlt);
    vy = Math.cos(phase) * breachAmp * 0.26;
    pitch = clamp(Math.atan2(vy, speed), -0.22, 0.22);
  }

  const turnRate =
    spec.motionStyle === 'thermal_soar'
      ? side * (0.042 + rng() * 0.032)
      : spec.motionStyle === 'flock_weave'
        ? side * (0.055 + rng() * 0.04)
        : spec.motionStyle === 'high_chevron'
          ? side * (0.022 + rng() * 0.018)
          : side * (0.008 + rng() * 0.007);

  if (!isWhale) {
    bank = clamp(-turnRate * 4.5, -0.34, 0.34);
  }

  return {
    id: groupId,
    species: speciesId,
    active: true,
    wx,
    wy,
    wz,
    baseAlt,
    vx,
    vy,
    vz,
    yaw,
    pitch,
    bank,
    turnRate,
    phase,
    breachAmp,
    rollSign,
    age: 0,
    duration: isWhale ? 72 + rng() * 24 : 44 + rng() * 18,
    visibilityAlpha: 0.05,
    members: buildFormationMembers(spec, rng),
  };
}

/**
 * Advances all active altitude-band wildlife groups and organically spawns new flocks / Cloud Blue Whales
 * matching the player's current altitude band. Freezes cleanly when `paused === true`.
 */
export function stepAltitudeWildlife(
  state: AltitudeWildlifeState,
  flight: FlightState,
  basis: CameraBasis,
  dt: number,
  enabled: boolean,
  paused: boolean,
  rng: () => number = Math.random,
  localTerrainM = 0,
  terrainHeightAt?: (x: number, z: number) => number,
): AltitudeWildlifeState {
  if (!enabled) {
    if (state.groups.length === 0) return state;
    return { ...state, groups: [] };
  }
  if (paused || dt <= 0) {
    return state;
  }

  const safeDt = clamp(dt, 0.001, 0.1);
  const nextGroups: WildlifeGroupState[] = [];

  for (const g of state.groups) {
    if (!g.active) continue;
    const spec = WILDLIFE_SPECIES_MAP[g.species];
    const nextAge = g.age + safeDt;

    // Smooth XZ curve (thermal circling for storks, weaving for parrots, grand curve for whale)
    const weaveTurn =
      spec.motionStyle === 'flock_weave'
        ? g.turnRate * Math.cos(nextAge * 0.55 + g.id)
        : g.turnRate;
    let vx = g.vx;
    let vz = g.vz;
    if (Math.abs(weaveTurn) > 1e-6) {
      const dTheta = weaveTurn * safeDt;
      const c = Math.cos(dTheta);
      const s = Math.sin(dTheta);
      const nvx = vx * c + vz * s;
      const nvz = -vx * s + vz * c;
      vx = nvx;
      vz = nvz;
    }

    const horizSpeed = Math.hypot(vx, vz) || spec.speedMps;
    const isWhale = spec.motionStyle === 'whale_breach';
    const phaseFreq = isWhale ? 0.14 : spec.motionStyle === 'flock_weave' ? 0.42 : 0.25;
    const nextPhase = g.phase + safeDt * phaseFreq;

    let speedMult = 1.0;
    let offsetY = 0;
    let vy = 0;
    let pitch = 0;
    let bank = 0;

    if (isWhale) {
      const b = evaluateWhaleBreachKinematics(nextPhase, g.breachAmp, horizSpeed, g.rollSign, phaseFreq);
      speedMult = b.speedFactor;
      offsetY = b.offsetY;
      vy = b.vy;
      pitch = b.pitch;
      bank = clamp(-weaveTurn * 9.0 + b.apexRoll, -0.42, 0.42);
    } else {
      offsetY = Math.sin(nextPhase) * g.breachAmp;
      vy = Math.cos(nextPhase) * g.breachAmp * phaseFreq;
      pitch = clamp(Math.atan2(vy, horizSpeed), -0.26, 0.26);
      bank = clamp(-weaveTurn * 4.8 + Math.sin(nextPhase * 1.4) * 0.08, -0.38, 0.38);
    }

    let wx = g.wx + vx * speedMult * safeDt;
    let wz = g.wz + vz * speedMult * safeDt;

    // Smooth personal-space glide-around so a breaching whale or bird flock arcs gracefully past
    // the player's flank instead of swimming head-on into the camera lens!
    const toGroupX = wx - flight.x;
    const toGroupZ = wz - flight.z;
    const horizPlayerDist = Math.hypot(toGroupX, toGroupZ);
    const minPersonalDist = isWhale ? 260 : 160;
    if (horizPlayerDist > 1e-3 && horizPlayerDist < minPersonalDist) {
      const pushMag = (minPersonalDist - horizPlayerDist) * Math.min(1, safeDt * 4.5);
      wx += (toGroupX / horizPlayerDist) * pushMag;
      wz += (toGroupZ / horizPlayerDist) * pushMag;
    }

    // Guarantee 5-point anti-clipping mountain clearance underneath the group
    let groundH = localTerrainM;
    if (terrainHeightAt) {
      const fx = vx / horizSpeed;
      const fz = vz / horizSpeed;
      const rx = fz;
      const rz = -fx;
      const probeDist = isWhale ? 520 : 220;
      groundH = Math.max(
        terrainHeightAt(wx, wz),
        terrainHeightAt(wx + fx * probeDist, wz + fz * probeDist),
        terrainHeightAt(wx - fx * probeDist, wz - fz * probeDist),
        terrainHeightAt(wx + rx * probeDist, wz + rz * probeDist),
        terrainHeightAt(wx - rx * probeDist, wz - rz * probeDist),
      );
    }
    const minAlt = Math.max(spec.minAltM, groundH + spec.minTerrainClearanceM);
    const nextBaseAlt = Math.max(g.baseAlt, minAlt + (isWhale ? g.breachAmp + 180 : 60));
    const targetWy = clamp(nextBaseAlt + offsetY, minAlt, spec.maxAltM + (isWhale ? g.breachAmp : 300));
    const wy =
      targetWy > g.wy + 12
        ? Math.max(minAlt, g.wy + (targetWy - g.wy) * Math.min(1, safeDt * 3.0))
        : Math.max(minAlt, targetWy);

    const yaw = Math.atan2(vx, vz);
    const distM = Math.hypot(wx - flight.x, wy - flight.alt, wz - flight.z);

    if (distM > spec.maxRangeM || nextAge >= g.duration) {
      continue;
    }

    const fadeIn = clamp(nextAge / 1.4, 0.05, 1);
    const fadeOut = clamp((g.duration - nextAge) / 2.8, 0, 1);
    const distFade = 1 - smoothstep(spec.maxRangeM * 0.72, spec.maxRangeM, distM);
    const visibilityAlpha = clamp(Math.min(fadeIn, fadeOut) * distFade, 0, 1);

    nextGroups.push({
      ...g,
      wx,
      wy,
      wz,
      baseAlt: nextBaseAlt,
      vx,
      vy,
      vz,
      yaw,
      pitch,
      bank,
      phase: nextPhase,
      age: nextAge,
      visibilityAlpha,
    });
  }

  // Spawn altitude-appropriate wildlife groups up to 2–3 active simultaneously (max 1 per species!)
  let nextId = state.nextId;
  let respawnCooldown = Math.max(0, state.respawnCooldown - safeDt);
  const eligible = getEligibleWildlifeSpecies(flight.alt);

  const desiredMax = Math.min(3, eligible.length);
  if (eligible.length > 0 && nextGroups.length < desiredMax && respawnCooldown <= 0) {
    const activeSpecies = new Set(nextGroups.map((g) => g.species));
    const missing = eligible.filter((s) => !activeSpecies.has(s.id));
    if (missing.length > 0) {
      // Pick randomly among missing eligible species so players encounter every altitude creature organically
      const chosen = missing[Math.floor(rng() * missing.length) % missing.length];
      nextGroups.push(
        spawnWildlifeGroup(chosen.id, flight, basis, nextId++, rng, localTerrainM, terrainHeightAt),
      );
      // Fast initial population (<1s), relaxed ambient cadence afterwards
      respawnCooldown = nextGroups.length < Math.min(2, desiredMax) ? 0.5 : 2.8 + rng() * 2.5;
    }
  }

  return {
    groups: nextGroups,
    nextId,
    respawnCooldown,
  };
}

/**
 * Evaluates camera-local view poses for every member of a wildlife group (zero allocations beyond return array).
 */
export function computeWildlifeGroupViewPoses(
  group: WildlifeGroupState,
  flight: FlightState,
  basis: CameraBasis,
  tan: [number, number],
): WildlifeMemberWorldPose[] {
  const spec = WILDLIFE_SPECIES_MAP[group.species];
  const cy = Math.cos(group.yaw);
  const sy = Math.sin(group.yaw);
  const cp = Math.cos(group.pitch);
  const sp = Math.sin(group.pitch);
  const fwd: [number, number, number] = [sy * cp, sp, cy * cp];
  const r0: [number, number, number] = [cy, 0, -sy];
  const u0: [number, number, number] = [
    fwd[1] * r0[2] - fwd[2] * r0[1],
    fwd[2] * r0[0] - fwd[0] * r0[2],
    fwd[0] * r0[1] - fwd[1] * r0[0],
  ];
  const cb = Math.cos(group.bank);
  const sb = Math.sin(group.bank);
  const up: [number, number, number] = [
    u0[0] * cb - r0[0] * sb,
    u0[1] * cb - r0[1] * sb,
    u0[2] * cb - r0[2] * sb,
  ];
  const right: [number, number, number] = [
    r0[0] * cb + u0[0] * sb,
    r0[1] * cb + u0[1] * sb,
    r0[2] * cb + u0[2] * sb,
  ];

  const viewFwd = worldVecToThreeView(fwd, basis);
  const viewUp = worldVecToThreeView(up, basis);
  const pad = spec.motionStyle === 'whale_breach' ? 140 : 75;

  return group.members.map((m, idx) => {
    // Subtle independent bobbing per bird so the flock feels organic rather than rigid
    const bobY =
      spec.flockSize > 1
        ? Math.sin(group.age * 2.2 + m.phaseOffsetS * 4.0 + idx) * 4.5
        : 0;
    const wx = group.wx + fwd[0] * m.fwdM + right[0] * m.latM + up[0] * (m.upM + bobY);
    const wy = group.wy + fwd[1] * m.fwdM + right[1] * m.latM + up[1] * (m.upM + bobY);
    const wz = group.wz + fwd[2] * m.fwdM + right[2] * m.latM + up[2] * (m.upM + bobY);

    const rx = wx - flight.x;
    const ry = wy - flight.alt;
    const rz = wz - flight.z;
    const distanceM = Math.hypot(rx, ry, rz);
    const viewPos = worldVecToThreeView([rx, ry, rz], basis);
    const depth = -viewPos[2];
    const inView =
      group.active &&
      group.visibilityAlpha > 0.02 &&
      depth > -pad &&
      depth < spec.maxRangeM &&
      Math.abs(viewPos[0]) < Math.max(depth, 0) * tan[0] + pad &&
      Math.abs(viewPos[1]) < Math.max(depth, 0) * tan[1] + pad;

    return {
      wx,
      wy,
      wz,
      viewPos,
      viewFwd,
      viewUp,
      distanceM,
      inView,
      scale: spec.modelScale * m.scaleJitter,
      phaseOffsetS: m.phaseOffsetS,
    };
  });
}
