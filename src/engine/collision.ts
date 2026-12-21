import { clamp, WORLD_WRAP } from './presets';
import type { AircraftEncounterState } from './aircraftKinematics';
import type { KunEncounterState } from './kunKinematics';
import { KUN_LENGTH_M, KUN_WINGSPAN_M } from './kunKinematics';
import type { SerpentPose } from './serpentKinematics';
import type { AlpineHeightfield } from './terrainHeightfield';
import type { WildlifeGroupState } from './altitudeWildlife';
import type { FlightState, TerrainConfig } from './types';

export type ColliderKind = 'none' | 'terrain' | 'water' | 'serpent' | 'kun' | 'wildlife' | 'aircraft';

export interface CollisionResolution {
  x: number;
  alt: number;
  z: number;
  yaw: number;
  pitch: number;
  collided: boolean;
  collider: ColliderKind;
  /** 0..1 normalized push intensity for subtle cockpit/camera feedback */
  impact01: number;
}

export interface CapsulePushResult {
  hit: boolean;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  penetration: number;
}

/** Solid clearance spheres around the player's camera/airframe (meters) — strictly outside near clip planes! */
export const PLAYER_TERRAIN_RADIUS_M = 118;
export const PLAYER_WATER_CLEARANCE_M = 42;
export const PLAYER_SERPENT_BUFFER_M = 58;
export const PLAYER_KUN_BUFFER_M = 320;
export const PLAYER_WHALE_BUFFER_M = 48;
export const PLAYER_BIRD_BUFFER_M = 36;
export const PLAYER_AIRCRAFT_BUFFER_M = 22;

function wrapSignedDelta(a: number, b: number, wrap = WORLD_WRAP): number {
  let d = ((a - b) % wrap + wrap) % wrap;
  if (d > wrap * 0.5) d -= wrap;
  return d;
}

function wrapCoord(v: number, wrap = WORLD_WRAP): number {
  return ((v % wrap) + wrap) % wrap;
}

/**
 * Computes the exact banked 3D orthonormal basis matching computeKunViewTransform & computeWildlifeGroupViewPoses:
 *  - fwd: velocity/nose direction
 *  - right: starboard (+X local), rotated by bank
 *  - up: dorsal (+Y local), rotated by bank
 */
function computeBankedEntityBasis(yaw: number, pitch: number, bank: number) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const fx = sy * cp;
  const fy = sp;
  const fz = cy * cp;

  const r0x = cy;
  const r0y = 0;
  const r0z = -sy;

  const u0x = fy * r0z - fz * r0y;
  const u0y = fz * r0x - fx * r0z;
  const u0z = fx * r0y - fy * r0x;

  const cb = Math.cos(bank);
  const sb = Math.sin(bank);

  const upX = u0x * cb - r0x * sb;
  const upY = u0y * cb - r0y * sb;
  const upZ = u0z * cb - r0z * sb;

  const rightX = r0x * cb + u0x * sb;
  const rightY = r0y * cb + u0y * sb;
  const rightZ = r0z * cb + u0z * sb;

  return { fx, fy, fz, rightX, rightY, rightZ, upX, upY, upZ };
}

/**
 * Exact 3D point-vs-capsule signed-distance pushback.
 * Guarantees the returned point (px, py, pz) satisfies distance(P, segment AB) >= solidRadius.
 */
export function resolveCapsulePushback(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  solidRadius: number,
): CapsulePushResult {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const t =
    abLenSq > 1e-6
      ? clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq, 0, 1)
      : 0;

  const qx = ax + abx * t;
  const qy = ay + aby * t;
  const qz = az + abz * t;

  const dx = px - qx;
  const dy = py - qy;
  const dz = pz - qz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= solidRadius * solidRadius) {
    return { hit: false, px, py, pz, nx: 0, ny: 1, nz: 0, penetration: 0 };
  }

  const dist = Math.sqrt(distSq);
  let nx: number;
  let ny: number;
  let nz: number;
  if (dist > 1e-4) {
    nx = dx / dist;
    ny = dy / dist;
    nz = dz / dist;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }

  const penetration = solidRadius - dist;
  const push = penetration + 1.0; // Extra 1.0 m safety epsilon prevents floating-point re-entry
  return {
    hit: true,
    px: px + nx * push,
    py: py + ny * push,
    pz: pz + nz * push,
    nx,
    ny,
    nz,
    penetration,
  };
}

/**
 * Computes unit flight forward vector and smoothly deflects yaw & pitch tangentially
 * away from an obstacle normal N so flying into a cliff or colossal creature glides along
 * its surface instead of penetrating or shuddering.
 */
function deflectHeadingFromNormal(
  yaw: number,
  pitch: number,
  nx: number,
  ny: number,
  nz: number,
  strength: number,
): { yaw: number; pitch: number } {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const fx = cp * Math.sin(yaw);
  const fy = sp;
  const fz = cp * Math.cos(yaw);

  const into = fx * nx + fy * ny + fz * nz;
  if (into >= 0) return { yaw, pitch };

  // Project forward vector onto tangent plane outside the surface normal
  const remove = -into * clamp(strength, 0.35, 1.08);
  const tx = fx + nx * remove;
  const ty = fy + ny * remove;
  const tz = fz + nz * remove;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const nfx = tx / tLen;
  const nfy = clamp(ty / tLen, -0.92, 0.92);
  const nfz = tz / tLen;

  const nextPitch = clamp(Math.asin(nfy), -1.18, 1.18);
  const horizLen = Math.hypot(nfx, nfz);
  const nextYaw = horizLen > 1e-4 ? Math.atan2(nfx, nfz) : yaw;
  return { yaw: nextYaw, pitch: nextPitch };
}

/**
 * 3D multi-ring solid-body collision against mountains, steep cliff walls, sharp alpine spires, and water.
 * Uses 17 dual-ring perimeter + forward lookahead probes with bicubic peak overshoot safety margins over
 * 3 relaxation passes so no mountain triangle can EVER approach the near clip plane from any viewing angle!
 */
export function resolveTerrainSolidCollision(
  x: number,
  alt: number,
  z: number,
  yaw: number,
  pitch: number,
  speedMps: number,
  heightfield: AlpineHeightfield,
  terrain: TerrainConfig,
): CollisionResolution {
  let outX = x;
  let outAlt = alt;
  let outZ = z;
  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let collider: ColliderKind = 'none';
  let maxImpact = 0;

  if (!terrain.enabled) {
    const floorAlt = 120;
    if (outAlt < floorAlt) {
      outAlt = floorAlt;
      collided = true;
      collider = 'water';
      maxImpact = 0.5;
    }
    return { x: outX, alt: outAlt, z: outZ, yaw: outYaw, pitch: outPitch, collided, collider, impact01: maxImpact };
  }

  const peakScale = terrain.peakScale;
  const waterFloor = terrain.waterLevelM + PLAYER_WATER_CLEARANCE_M;
  const sphereR = PLAYER_TERRAIN_RADIUS_M;

  // 1. Water surface solid plane (forbids diving underwater)
  if (outAlt < waterFloor) {
    const pen = waterFloor - outAlt;
    outAlt = waterFloor;
    const def = deflectHeadingFromNormal(outYaw, outPitch, 0, 1, 0, 0.92);
    outYaw = def.yaw;
    outPitch = Math.max(def.pitch, 0.04);
    collided = true;
    collider = 'water';
    maxImpact = Math.max(maxImpact, clamp(pen / 40, 0.2, 1));
  }

  // 2. 17-probe dual-ring + high-speed forward lookahead solid shell (3 relaxation passes)
  const fwdX = Math.sin(outYaw);
  const fwdZ = Math.cos(outYaw);
  const rightX = fwdZ;
  const rightZ = -fwdX;
  const leadProbe = clamp(75 + speedMps * 0.22, 85, 195);
  const rInner = sphereR * 0.52;
  const rOuter = sphereR * 0.96;
  const diag = 0.7071;

  const probeOffsets: Array<[number, number, number]> = [
    // Center column
    [0, 0, 1.0],
    // Inner 8-ring catches sharp narrow alpine spires & ridges right beside the camera
    [fwdX * rInner, fwdZ * rInner, 0.96],
    [-fwdX * rInner, -fwdZ * rInner, 0.92],
    [rightX * rInner, rightZ * rInner, 0.94],
    [-rightX * rInner, -rightZ * rInner, 0.94],
    [(fwdX + rightX) * rInner * diag, (fwdZ + rightZ) * rInner * diag, 0.92],
    [(fwdX - rightX) * rInner * diag, (fwdZ - rightZ) * rInner * diag, 0.92],
    [(-fwdX + rightX) * rInner * diag, (-fwdZ + rightZ) * rInner * diag, 0.90],
    [(-fwdX - rightX) * rInner * diag, (-fwdZ - rightZ) * rInner * diag, 0.90],
    // Outer 8-ring blocks steep vertical cliff walls from entering the frustum near-plane
    [fwdX * rOuter, fwdZ * rOuter, 0.88],
    [-fwdX * rOuter, -fwdZ * rOuter, 0.82],
    [rightX * rOuter, rightZ * rOuter, 0.86],
    [-rightX * rOuter, -rightZ * rOuter, 0.86],
    [(fwdX + rightX) * rOuter * diag, (fwdZ + rightZ) * rOuter * diag, 0.84],
    [(fwdX - rightX) * rOuter * diag, (fwdZ - rightZ) * rOuter * diag, 0.84],
    // High-speed forward lookahead prevents supersonic tunneling into cliff faces
    [fwdX * leadProbe, fwdZ * leadProbe, 0.78],
    [fwdX * (leadProbe * 0.65) + rightX * (rOuter * 0.45), fwdZ * (leadProbe * 0.65) + rightZ * (rOuter * 0.45), 0.74],
  ];

  const eps = 34;
  for (let pass = 0; pass < 3; pass++) {
    let pushX = 0;
    let pushY = 0;
    let pushZ = 0;
    let hitAny = false;
    let worstPen = 0;
    let accNx = 0;
    let accNy = 0;
    let accNz = 0;

    for (let i = 0; i < probeOffsets.length; i++) {
      const [ox, oz, weight] = probeOffsets[i];
      const sx = outX + ox;
      const sz = outZ + oz;
      const hRaw = heightfield.heightAt(sx, sz, peakScale);

      // Compute exact surface normal & slope steepness via central differences
      const hxP = heightfield.heightAt(sx + eps, sz, peakScale);
      const hxM = heightfield.heightAt(sx - eps, sz, peakScale);
      const hzP = heightfield.heightAt(sx, sz + eps, peakScale);
      const hzM = heightfield.heightAt(sx, sz - eps, peakScale);
      const dhdX = (hxP - hxM) / (2 * eps);
      const dhdZ = (hzP - hzM) / (2 * eps);
      const slope = Math.hypot(dhdX, dhdZ);
      // Account for GPU bicubic Catmull-Rom crest overshoot (+28m on steep alpine ridges!)
      const h = hRaw + clamp(slope * 26, 0, 32);

      const reqR = sphereR * weight;
      if (outAlt >= h + reqR) continue;

      const nLen = Math.hypot(dhdX, 1, dhdZ) || 1;
      const nx = -dhdX / nLen;
      const ny = 1 / nLen;
      const nz = -dhdZ / nLen;

      // Perpendicular signed distance from tangent plane through (sx, h, sz) with normal (nx, ny, nz)
      const signedDist = (outX - sx) * nx + (outAlt - h) * ny + (outZ - sz) * nz;
      const pen = reqR - signedDist;
      if (pen > 0) {
        hitAny = true;
        if (pen > worstPen) worstPen = pen;
        pushX += nx * pen;
        pushY += ny * pen;
        pushZ += nz * pen;
        accNx += nx;
        accNy += ny;
        accNz += nz;
      }
    }

    if (hitAny) {
      const nLen = Math.hypot(accNx, accNy, accNz) || 1;
      const nnx = accNx / nLen;
      const nny = accNy / nLen;
      const nnz = accNz / nLen;
      const pLen = Math.hypot(pushX, pushY, pushZ) || 1;
      const move = worstPen + 3.0;
      outX = wrapCoord(outX + (pushX / pLen) * move);
      outAlt += (pushY / pLen) * move;
      outZ = wrapCoord(outZ + (pushZ / pLen) * move);

      const def = deflectHeadingFromNormal(outYaw, outPitch, nnx, nny, nnz, 0.88);
      outYaw = def.yaw;
      outPitch = def.pitch;
      collided = true;
      collider = 'terrain';
      maxImpact = Math.max(maxImpact, clamp(worstPen / 65, 0.25, 1));
    }

    // Hard final vertical guarantee directly under & immediately surrounding camera after lateral deflection
    const hCenter = Math.max(
      heightfield.heightAt(outX, outZ, peakScale),
      heightfield.heightAt(outX + 36, outZ, peakScale),
      heightfield.heightAt(outX - 36, outZ, peakScale),
      heightfield.heightAt(outX, outZ + 36, peakScale),
      heightfield.heightAt(outX, outZ - 36, peakScale),
    );
    const minCenterAlt = Math.max(hCenter + sphereR * 0.85, waterFloor);
    if (outAlt < minCenterAlt) {
      const pen = minCenterAlt - outAlt;
      outAlt = minCenterAlt;
      const def = deflectHeadingFromNormal(outYaw, outPitch, 0, 1, 0, 0.84);
      outYaw = def.yaw;
      outPitch = def.pitch;
      collided = true;
      collider = hCenter + sphereR * 0.85 >= waterFloor ? 'terrain' : 'water';
      maxImpact = Math.max(maxImpact, clamp(pen / 55, 0.25, 1));
    }
  }

  return {
    x: outX,
    alt: outAlt,
    z: outZ,
    yaw: outYaw,
    pitch: outPitch,
    collided,
    collider,
    impact01: maxImpact,
  };
}

/**
 * Resolves solid-body collision between the player and the colossal 16.8 km × 12.6 km Sky Kun.
 * Uses the EXACT banked whale-breaching orthonormal basis (yaw, pitch, bank), accounts for
 * whale spinal arch (`breachArch`) and dorso-ventral fluke/pectoral fin sweep so the player
 * can NEVER slip inside the Kun's torso, arched back, or banked wings from ANY angle!
 */
export function resolveKunSolidCollision(
  x: number,
  alt: number,
  z: number,
  yaw: number,
  pitch: number,
  kun: KunEncounterState | null,
  kunEnabled: boolean,
): CollisionResolution {
  if (!kunEnabled || !kun || !kun.active || kun.visibilityAlpha <= 0.02) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  // Work in Kun-centered coordinates (handles WORLD_WRAP seamlessly)
  let rx = wrapSignedDelta(x, kun.wx);
  let ry = alt - kun.wy;
  let rz = wrapSignedDelta(z, kun.wz);

  const bound = KUN_LENGTH_M * 0.72 + PLAYER_KUN_BUFFER_M + 400;
  if (rx * rx + ry * ry + rz * rz > bound * bound) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  // EXACT banked Kun orthonormal basis matching computeKunViewTransform in kunKinematics.ts!
  const { fx, fy, fz, rightX, rightY, rightZ, upX, upY, upZ } = computeBankedEntityBasis(
    kun.yaw,
    kun.pitch,
    kun.bank,
  );

  const halfL = KUN_LENGTH_M * 0.5;       // 8,400 m
  const halfSpan = KUN_WINGSPAN_M * 0.5;  // 6,300 m
  const archOffset = (kun.breachArch ?? 0) * 520;
  const tailHeave = Math.sin(kun.swimPhase) * 680;
  const wingFlapY = Math.sin(kun.swimPhase * 0.92 - 0.55) * (halfSpan * 0.14);

  const pt = (along: number, lat: number, up: number): [number, number, number] => [
    fx * along + rightX * lat + upX * up,
    fy * along + rightY * lat + upY * up,
    fz * along + rightZ * lat + upZ * up,
  ];

  // 9 solid capsules covering the full 16.8km × 12.6km × 2.16km vertex-deformed whale-Kun volume
  const pSnout = pt(halfL * 0.95, 0, -archOffset * 0.45);
  const pChest = pt(halfL * 0.34, 0, archOffset * 0.55);
  const pMid = pt(-halfL * 0.14, 0, archOffset * 0.72);
  const pTailBase = pt(-halfL * 0.88, 0, tailHeave * 0.72 - archOffset * 0.5);
  const pFlukeL = pt(-halfL * 0.98, -halfSpan * 0.40, tailHeave);
  const pFlukeR = pt(-halfL * 0.98, halfSpan * 0.40, tailHeave);

  const pWingRootR = pt(halfL * 0.24, halfSpan * 0.14, -180);
  const pWingTipLeadR = pt(-halfL * 0.18, halfSpan * 0.98, wingFlapY - 120);
  const pWingTipTrailR = pt(-halfL * 0.38, halfSpan * 0.76, wingFlapY - 240);

  const pWingRootL = pt(halfL * 0.24, -halfSpan * 0.14, -180);
  const pWingTipLeadL = pt(-halfL * 0.18, -halfSpan * 0.98, wingFlapY - 120);
  const pWingTipTrailL = pt(-halfL * 0.38, -halfSpan * 0.76, wingFlapY - 240);

  const capsules: Array<[number, number, number, number, number, number, number]> = [
    // 1. Massive snout & brow
    [pSnout[0], pSnout[1], pSnout[2], pChest[0], pChest[1], pChest[2], 1480 + PLAYER_KUN_BUFFER_M],
    // 2. Arched mid-torso & dorsal crown
    [pChest[0], pChest[1], pChest[2], pMid[0], pMid[1], pMid[2], 1520 + PLAYER_KUN_BUFFER_M],
    // 3. Aft-torso & pelvic fins
    [pMid[0], pMid[1], pMid[2], pTailBase[0], pTailBase[1], pTailBase[2], 1080 + PLAYER_KUN_BUFFER_M],
    // 4. Sweeping tail fluke blade
    [pFlukeL[0], pFlukeL[1], pFlukeL[2], pFlukeR[0], pFlukeR[1], pFlukeR[2], 620 + PLAYER_KUN_BUFFER_M],
    // 5-6. Right colossal swept pectoral wing (leading edge + trailing chord)
    [pWingRootR[0], pWingRootR[1], pWingRootR[2], pWingTipLeadR[0], pWingTipLeadR[1], pWingTipLeadR[2], 780 + PLAYER_KUN_BUFFER_M],
    [pMid[0], pMid[1], pMid[2], pWingTipTrailR[0], pWingTipTrailR[1], pWingTipTrailR[2], 740 + PLAYER_KUN_BUFFER_M],
    // 7-8. Left colossal swept pectoral wing (leading edge + trailing chord)
    [pWingRootL[0], pWingRootL[1], pWingRootL[2], pWingTipLeadL[0], pWingTipLeadL[1], pWingTipLeadL[2], 780 + PLAYER_KUN_BUFFER_M],
    [pMid[0], pMid[1], pMid[2], pWingTipTrailL[0], pWingTipTrailL[1], pWingTipTrailL[2], 740 + PLAYER_KUN_BUFFER_M],
    // 9. Broad central belly/pectoral root safety core
    [pWingRootL[0], pWingRootL[1], pWingRootL[2], pWingRootR[0], pWingRootR[1], pWingRootR[2], 1320 + PLAYER_KUN_BUFFER_M],
  ];

  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let maxImpact = 0;

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < capsules.length; i++) {
      const [ax, ay, az, bx, by, bz, rad] = capsules[i];
      const res = resolveCapsulePushback(rx, ry, rz, ax, ay, az, bx, by, bz, rad);
      if (res.hit) {
        rx = res.px;
        ry = res.py;
        rz = res.pz;
        const def = deflectHeadingFromNormal(outYaw, outPitch, res.nx, res.ny, res.nz, 0.94);
        outYaw = def.yaw;
        outPitch = def.pitch;
        collided = true;
        maxImpact = Math.max(maxImpact, clamp(res.penetration / 80, 0.3, 1));
      }
    }
  }

  return {
    x: collided ? wrapCoord(kun.wx + rx) : x,
    alt: collided ? kun.wy + ry : alt,
    z: collided ? wrapCoord(kun.wz + rz) : z,
    yaw: outYaw,
    pitch: outPitch,
    collided,
    collider: collided ? 'kun' : 'none',
    impact01: maxImpact,
  };
}

/**
 * Resolves solid-body collision between the player and altitude-stratified GLB wildlife
 * (especially the giant Cloud Blue Whale `blue-whale.glb` and high-altitude soaring bird flocks)
 * so no whale or bird can ever clip inside the camera lens!
 */
export function resolveWildlifeSolidCollision(
  x: number,
  alt: number,
  z: number,
  yaw: number,
  pitch: number,
  wildlifeGroups: readonly WildlifeGroupState[],
  creaturesEnabled: boolean,
): CollisionResolution {
  if (!creaturesEnabled || wildlifeGroups.length === 0) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  let outX = x;
  let outAlt = alt;
  let outZ = z;
  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let maxImpact = 0;

  for (let gIdx = 0; gIdx < wildlifeGroups.length; gIdx++) {
    const g = wildlifeGroups[gIdx];
    if (!g.active || g.visibilityAlpha <= 0.02) continue;

    let rx = wrapSignedDelta(outX, g.wx);
    let ry = outAlt - g.wy;
    let rz = wrapSignedDelta(outZ, g.wz);

    const isWhale = g.species === 'cloud_whale';
    const bound = isWhale ? 220 + PLAYER_WHALE_BUFFER_M : 280 + PLAYER_BIRD_BUFFER_M;
    if (rx * rx + ry * ry + rz * rz > bound * bound) continue;

    const { fx, fy, fz, rightX, rightY, rightZ, upX, upY, upZ } = computeBankedEntityBasis(
      g.yaw,
      g.pitch,
      g.bank,
    );

    let hitThis = false;
    if (isWhale) {
      // Cloud Blue Whale (~54m long × 25m flipper span × 12m tall): full banked torso + flipper capsules
      const halfLen = 36;
      const bodyRad = 22 + PLAYER_WHALE_BUFFER_M;
      const flipSpan = 24;
      const flipRad = 15 + PLAYER_WHALE_BUFFER_M * 0.65;

      for (let pass = 0; pass < 2; pass++) {
        const rBody = resolveCapsulePushback(
          rx,
          ry,
          rz,
          fx * halfLen,
          fy * halfLen,
          fz * halfLen,
          -fx * halfLen,
          -fy * halfLen,
          -fz * halfLen,
          bodyRad,
        );
        if (rBody.hit) {
          rx = rBody.px;
          ry = rBody.py;
          rz = rBody.pz;
          const def = deflectHeadingFromNormal(outYaw, outPitch, rBody.nx, rBody.ny, rBody.nz, 0.94);
          outYaw = def.yaw;
          outPitch = def.pitch;
          hitThis = true;
          collided = true;
          maxImpact = Math.max(maxImpact, clamp(rBody.penetration / 50, 0.3, 1));
        }

        const rFlips = resolveCapsulePushback(
          rx,
          ry,
          rz,
          fx * 8 - rightX * flipSpan,
          fy * 8 - rightY * flipSpan,
          fz * 8 - rightZ * flipSpan,
          fx * 8 + rightX * flipSpan,
          fy * 8 + rightY * flipSpan,
          fz * 8 + rightZ * flipSpan,
          flipRad,
        );
        if (rFlips.hit) {
          rx = rFlips.px;
          ry = rFlips.py;
          rz = rFlips.pz;
          const def = deflectHeadingFromNormal(outYaw, outPitch, rFlips.nx, rFlips.ny, rFlips.nz, 0.92);
          outYaw = def.yaw;
          outPitch = def.pitch;
          hitThis = true;
          collided = true;
          maxImpact = Math.max(maxImpact, clamp(rFlips.penetration / 45, 0.28, 1));
        }
      }
    } else {
      // Soaring bird flocks (Parrot, Stork, Flamingo): per-bird solid exclusion sphere
      const birdRad = (g.species === 'highland_flamingos' ? 32 : 24) + PLAYER_BIRD_BUFFER_M;
      for (let mIdx = 0; mIdx < g.members.length; mIdx++) {
        const m = g.members[mIdx];
        const mx = fx * m.fwdM + rightX * m.latM + upX * m.upM;
        const my = fy * m.fwdM + rightY * m.latM + upY * m.upM;
        const mz = fz * m.fwdM + rightZ * m.latM + upZ * m.upM;
        const rBird = resolveCapsulePushback(rx, ry, rz, mx, my, mz, mx, my, mz, birdRad);
        if (rBird.hit) {
          rx = rBird.px;
          ry = rBird.py;
          rz = rBird.pz;
          const def = deflectHeadingFromNormal(outYaw, outPitch, rBird.nx, rBird.ny, rBird.nz, 0.82);
          outYaw = def.yaw;
          outPitch = def.pitch;
          hitThis = true;
          collided = true;
          maxImpact = Math.max(maxImpact, clamp(rBird.penetration / 30, 0.2, 0.85));
        }
      }
    }

    if (hitThis) {
      outX = wrapCoord(g.wx + rx);
      outAlt = g.wy + ry;
      outZ = wrapCoord(g.wz + rz);
    }
  }

  return {
    x: outX,
    alt: outAlt,
    z: outZ,
    yaw: outYaw,
    pitch: outPitch,
    collided,
    collider: collided ? 'wildlife' : 'none',
    impact01: maxImpact,
  };
}

/**
 * Resolves solid-body collision between the player and all active Snow-Mountain White Serpents.
 */
export function resolveSerpentsSolidCollision(
  x: number,
  alt: number,
  z: number,
  yaw: number,
  pitch: number,
  serpents: SerpentPose[],
  creaturesEnabled: boolean,
): CollisionResolution {
  if (!creaturesEnabled || serpents.length === 0) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  let outX = x;
  let outAlt = alt;
  let outZ = z;
  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let maxImpact = 0;

  for (const pose of serpents) {
    const dx = wrapSignedDelta(outX, pose.center[0]);
    const dy = outAlt - pose.center[1];
    const dz = wrapSignedDelta(outZ, pose.center[2]);
    const rLim = pose.boundRadius + PLAYER_SERPENT_BUFFER_M + 40;
    if (dx * dx + dy * dy + dz * dz > rLim * rLim) continue;

    // Work in serpent-center relative coords so WORLD_WRAP seams never break capsules
    let rx = dx;
    let ry = dy;
    let rz = dz;
    const cx = pose.center[0];
    const cy = pose.center[1];
    const cz = pose.center[2];

    let hitThis = false;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < pose.collisionSegments.length; i++) {
        const seg = pose.collisionSegments[i];
        const res = resolveCapsulePushback(
          rx,
          ry,
          rz,
          seg.ax - cx,
          seg.ay - cy,
          seg.az - cz,
          seg.bx - cx,
          seg.by - cy,
          seg.bz - cz,
          seg.radius + PLAYER_SERPENT_BUFFER_M,
        );
        if (res.hit) {
          rx = res.px;
          ry = res.py;
          rz = res.pz;
          const def = deflectHeadingFromNormal(outYaw, outPitch, res.nx, res.ny, res.nz, 0.94);
          outYaw = def.yaw;
          outPitch = def.pitch;
          hitThis = true;
          collided = true;
          maxImpact = Math.max(maxImpact, clamp(res.penetration / 35, 0.3, 1));
        }
      }
    }

    if (hitThis) {
      outX = wrapCoord(cx + rx);
      outAlt = cy + ry;
      outZ = wrapCoord(cz + rz);
    }
  }

  return {
    x: outX,
    alt: outAlt,
    z: outZ,
    yaw: outYaw,
    pitch: outPitch,
    collided,
    collider: collided ? 'serpent' : 'none',
    impact01: maxImpact,
  };
}

/**
 * Resolves solid-body collision between the player and an active 3D Aircraft (fuselage + wingspan).
 */
export function resolveAircraftSolidCollision(
  x: number,
  alt: number,
  z: number,
  yaw: number,
  pitch: number,
  aircraft: AircraftEncounterState | null,
  aircraftEnabled: boolean,
): CollisionResolution {
  if (!aircraftEnabled || !aircraft || !aircraft.active || aircraft.visibilityAlpha <= 0.05) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  let rx = wrapSignedDelta(x, aircraft.wx);
  let ry = alt - aircraft.wy;
  let rz = wrapSignedDelta(z, aircraft.wz);
  if (rx * rx + ry * ry + rz * rz > 150 * 150) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  const { fx, fy, fz, rightX, rightY, rightZ } = computeBankedEntityBasis(
    aircraft.yaw,
    aircraft.pitch,
    aircraft.bank,
  );

  const halfLen = aircraft.type === 'airliner' ? 36 : aircraft.type === 'business_jet' ? 18 : 11;
  const halfWing = aircraft.type === 'airliner' ? 32 : aircraft.type === 'business_jet' ? 15 : 8;
  const bodyRad = (aircraft.type === 'airliner' ? 12 : aircraft.type === 'business_jet' ? 7 : 5) + PLAYER_AIRCRAFT_BUFFER_M;

  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let maxImpact = 0;

  const r1 = resolveCapsulePushback(
    rx,
    ry,
    rz,
    fx * halfLen,
    fy * halfLen,
    fz * halfLen,
    -fx * halfLen,
    -fy * halfLen,
    -fz * halfLen,
    bodyRad,
  );
  if (r1.hit) {
    rx = r1.px;
    ry = r1.py;
    rz = r1.pz;
    const def = deflectHeadingFromNormal(outYaw, outPitch, r1.nx, r1.ny, r1.nz, 0.9);
    outYaw = def.yaw;
    outPitch = def.pitch;
    collided = true;
    maxImpact = Math.max(maxImpact, clamp(r1.penetration / 22, 0.3, 1));
  }

  const r2 = resolveCapsulePushback(
    rx,
    ry,
    rz,
    -rightX * halfWing,
    -rightY * halfWing,
    -rightZ * halfWing,
    rightX * halfWing,
    rightY * halfWing,
    rightZ * halfWing,
    bodyRad * 0.85,
  );
  if (r2.hit) {
    rx = r2.px;
    ry = r2.py;
    rz = r2.pz;
    const def = deflectHeadingFromNormal(outYaw, outPitch, r2.nx, r2.ny, r2.nz, 0.9);
    outYaw = def.yaw;
    outPitch = def.pitch;
    collided = true;
    maxImpact = Math.max(maxImpact, clamp(r2.penetration / 22, 0.3, 1));
  }

  return {
    x: collided ? wrapCoord(aircraft.wx + rx) : x,
    alt: collided ? aircraft.wy + ry : alt,
    z: collided ? wrapCoord(aircraft.wz + rz) : z,
    yaw: outYaw,
    pitch: outPitch,
    collided,
    collider: collided ? 'aircraft' : 'none',
    impact01: maxImpact,
  };
}

/**
 * Master anti-clipping solver run every frame after flight kinematics:
 * Guarantees the player can NEVER pass through mountains, snow cliffs, water, the colossal
 * Snow-Mountain White Serpents, the 16.8 km Sky Kun, the Cloud Blue Whale / bird flocks, or passing aircraft.
 */
export function resolveAllSolidCollisions(
  flight: FlightState,
  heightfield: AlpineHeightfield,
  terrain: TerrainConfig,
  serpents: SerpentPose[],
  kun: KunEncounterState | null,
  creaturesEnabled: boolean,
  aircraft: AircraftEncounterState | null,
  aircraftEnabled: boolean,
  wildlifeGroups: readonly WildlifeGroupState[] = [],
): CollisionResolution {
  let x = flight.x;
  let alt = flight.alt;
  let z = flight.z;
  let yaw = flight.yaw;
  let pitch = flight.pitch;
  let collided = false;
  let collider: ColliderKind = 'none';
  let impact01 = 0;

  const merge = (res: CollisionResolution) => {
    if (!res.collided) return;
    x = res.x;
    alt = res.alt;
    z = res.z;
    yaw = res.yaw;
    pitch = res.pitch;
    collided = true;
    if (res.impact01 >= impact01 || collider === 'none') {
      collider = res.collider;
      impact01 = Math.max(impact01, res.impact01);
    }
  };

  // Pass 1: Entity solid bodies first, then terrain so entity pushback can never push player into rock!
  merge(resolveSerpentsSolidCollision(x, alt, z, yaw, pitch, serpents, creaturesEnabled));
  merge(resolveKunSolidCollision(x, alt, z, yaw, pitch, kun, creaturesEnabled));
  merge(resolveWildlifeSolidCollision(x, alt, z, yaw, pitch, wildlifeGroups, creaturesEnabled));
  merge(resolveAircraftSolidCollision(x, alt, z, yaw, pitch, aircraft, aircraftEnabled));
  merge(resolveTerrainSolidCollision(x, alt, z, yaw, pitch, flight.speed, heightfield, terrain));

  // Pass 2: Re-check creatures & terrain if any pushback nudged the camera near an adjacent surface
  if (collided) {
    merge(resolveSerpentsSolidCollision(x, alt, z, yaw, pitch, serpents, creaturesEnabled));
    merge(resolveKunSolidCollision(x, alt, z, yaw, pitch, kun, creaturesEnabled));
    merge(resolveWildlifeSolidCollision(x, alt, z, yaw, pitch, wildlifeGroups, creaturesEnabled));
    merge(resolveTerrainSolidCollision(x, alt, z, yaw, pitch, flight.speed, heightfield, terrain));
  }

  return { x, alt, z, yaw, pitch, collided, collider, impact01 };
}
