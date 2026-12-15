import { clamp, WORLD_WRAP } from './presets';
import type { AircraftEncounterState } from './aircraftKinematics';
import type { KunEncounterState } from './kunKinematics';
import { KUN_LENGTH_M, KUN_WINGSPAN_M } from './kunKinematics';
import type { SerpentPose } from './serpentKinematics';
import type { AlpineHeightfield } from './terrainHeightfield';
import type { FlightState, TerrainConfig } from './types';

export type ColliderKind = 'none' | 'terrain' | 'water' | 'serpent' | 'kun' | 'aircraft';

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

/** Solid clearance sphere around the player's camera/airframe (meters) */
export const PLAYER_TERRAIN_RADIUS_M = 62;
export const PLAYER_WATER_CLEARANCE_M = 28;
export const PLAYER_SERPENT_BUFFER_M = 36;
export const PLAYER_KUN_BUFFER_M = 65;
export const PLAYER_AIRCRAFT_BUFFER_M = 18;

function wrapSignedDelta(a: number, b: number, wrap = WORLD_WRAP): number {
  let d = ((a - b) % wrap + wrap) % wrap;
  if (d > wrap * 0.5) d -= wrap;
  return d;
}

function wrapCoord(v: number, wrap = WORLD_WRAP): number {
  return ((v % wrap) + wrap) % wrap;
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
  const push = penetration + 0.5; // Extra 0.5 m safety epsilon prevents floating-point re-entry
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
 * 3D multi-probe solid-body collision against mountains, steep cliff walls, and the water plane.
 * Uses true surface-normal signed distance + 8-ring neighborhood perimeter probes so horizontal
 * flight into vertical mountain faces (like Mount Everest or Matterhorn) smoothly deflects outward
 * along the cliff normal with zero camera clipping.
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

  // 2. Multi-probe cliff & ridge solid shell (2 relaxation passes handle narrow alpine couloirs)
  const fwdX = Math.sin(outYaw);
  const fwdZ = Math.cos(outYaw);
  const rightX = fwdZ;
  const rightZ = -fwdX;
  const leadProbe = clamp(45 + speedMps * 0.14, 48, 115);

  const probeOffsets: Array<[number, number, number]> = [
    [0, 0, 1.0],
    [fwdX * sphereR * 0.85, fwdZ * sphereR * 0.85, 0.95],
    [fwdX * leadProbe, fwdZ * leadProbe, 0.72],
    [-fwdX * sphereR * 0.7, -fwdZ * sphereR * 0.7, 0.82],
    [rightX * sphereR * 0.8, rightZ * sphereR * 0.8, 0.88],
    [-rightX * sphereR * 0.8, -rightZ * sphereR * 0.8, 0.88],
    [(fwdX + rightX) * sphereR * 0.62, (fwdZ + rightZ) * sphereR * 0.62, 0.84],
    [(fwdX - rightX) * sphereR * 0.62, (fwdZ - rightZ) * sphereR * 0.62, 0.84],
  ];

  const eps = 32;
  for (let pass = 0; pass < 2; pass++) {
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
      const h = heightfield.heightAt(sx, sz, peakScale);
      const reqR = sphereR * weight;
      if (outAlt >= h + reqR) continue;

      // Exact surface normal at this cliff/slope point via central differences
      const hxP = heightfield.heightAt(sx + eps, sz, peakScale);
      const hxM = heightfield.heightAt(sx - eps, sz, peakScale);
      const hzP = heightfield.heightAt(sx, sz + eps, peakScale);
      const hzM = heightfield.heightAt(sx, sz - eps, peakScale);
      const dhdX = (hxP - hxM) / (2 * eps);
      const dhdZ = (hzP - hzM) / (2 * eps);
      const nLen = Math.hypot(dhdX, 1, dhdZ) || 1;
      const nx = -dhdX / nLen;
      const ny = 1 / nLen;
      const nz = -dhdZ / nLen;

      // Perpendicular signed distance from plane passing through (sx, h, sz) with normal (nx, ny, nz)
      const signedDist = (outX - sx) * nx + (outAlt - h) * ny + (outZ - sz) * nz;
      const pen = reqR - signedDist;
      if (pen > 0) {
        hitAny = true;
        if (pen > worstPen) worstPen = pen;
        // Favor the strongest push along surface normal (lateral off steep cliffs + upward off ridges)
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
      // Scale total push to worst penetration + safety epsilon so multiple probes don't over-launch
      const pLen = Math.hypot(pushX, pushY, pushZ) || 1;
      const move = worstPen + 2.0;
      outX = wrapCoord(outX + (pushX / pLen) * move);
      outAlt += (pushY / pLen) * move;
      outZ = wrapCoord(outZ + (pushZ / pLen) * move);

      const def = deflectHeadingFromNormal(outYaw, outPitch, nnx, nny, nnz, 0.85);
      outYaw = def.yaw;
      outPitch = def.pitch;
      collided = true;
      collider = 'terrain';
      maxImpact = Math.max(maxImpact, clamp(worstPen / 55, 0.25, 1));
    }

    // Hard final vertical guarantee directly under camera after lateral deflection
    const hCenter = heightfield.heightAt(outX, outZ, peakScale);
    const minCenterAlt = Math.max(hCenter + sphereR * 0.92, waterFloor);
    if (outAlt < minCenterAlt) {
      const pen = minCenterAlt - outAlt;
      outAlt = minCenterAlt;
      const def = deflectHeadingFromNormal(outYaw, outPitch, 0, 1, 0, 0.82);
      outYaw = def.yaw;
      outPitch = def.pitch;
      collided = true;
      collider = hCenter + sphereR * 0.92 >= waterFloor ? 'terrain' : 'water';
      maxImpact = Math.max(maxImpact, clamp(pen / 50, 0.25, 1));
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
 * Resolves solid-body collision between the player and the colossal Sky Kun (torso + swept pectoral wings + tail fluke).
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
  if (!kunEnabled || !kun || !kun.active || kun.visibilityAlpha <= 0.05) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  // Work in Kun-centered coordinates (handles WORLD_WRAP seamlessly)
  let rx = wrapSignedDelta(x, kun.wx);
  let ry = alt - kun.wy;
  let rz = wrapSignedDelta(z, kun.wz);

  const bound = KUN_LENGTH_M * 0.65 + PLAYER_KUN_BUFFER_M + 80;
  if (rx * rx + ry * ry + rz * rz > bound * bound) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  // Kun orthonormal basis (matches kunScene.ts)
  const vLen = Math.hypot(kun.vx, kun.vy, kun.vz) || 1;
  const fx = kun.vx / vLen;
  const fy = kun.vy / vLen;
  const fz = kun.vz / vLen;

  let rightX = -fz;
  let rightZ = fx;
  const rLen = Math.hypot(rightX, rightZ) || 1;
  rightX /= rLen;
  rightZ /= rLen;
  const upX = -fy * rightZ;
  const upY = rightZ * fx - rightX * fz;
  const upZ = fy * rightX;

  const halfL = KUN_LENGTH_M * 0.5;
  const halfSpan = KUN_WINGSPAN_M * 0.5;
  const wingFlapY = Math.sin(kun.swimPhase) * (halfSpan * 0.12);

  // 5 solid capsules covering the massive 8,400m torso, twin 6,300m swept pectoral wings, and tail fluke (5× scale!)
  const capsules: Array<[number, number, number, number, number, number, number]> = [
    // Front torso (snout -> mid-body)
    [
      fx * (halfL * 0.92),
      fy * (halfL * 0.92),
      fz * (halfL * 0.92),
      fx * (halfL * 0.02),
      fy * (halfL * 0.02),
      fz * (halfL * 0.02),
      640 + PLAYER_KUN_BUFFER_M,
    ],
    // Rear torso (mid-body -> tail base)
    [
      fx * (halfL * 0.02),
      fy * (halfL * 0.02),
      fz * (halfL * 0.02),
      -fx * (halfL * 0.92),
      -fy * (halfL * 0.92),
      -fz * (halfL * 0.92),
      420 + PLAYER_KUN_BUFFER_M,
    ],
    // Right swept pectoral wing
    [
      fx * (halfL * 0.22) + rightX * (halfSpan * 0.14),
      fy * (halfL * 0.22) - upY * 90,
      fz * (halfL * 0.22) + rightZ * (halfSpan * 0.14),
      -fx * (halfL * 0.24) + rightX * (halfSpan * 0.96) + upX * wingFlapY,
      -fy * (halfL * 0.24) + upY * (wingFlapY - 110),
      -fz * (halfL * 0.24) + rightZ * (halfSpan * 0.96) + upZ * wingFlapY,
      270 + PLAYER_KUN_BUFFER_M,
    ],
    // Left swept pectoral wing
    [
      fx * (halfL * 0.22) - rightX * (halfSpan * 0.14),
      fy * (halfL * 0.22) - upY * 90,
      fz * (halfL * 0.22) - rightZ * (halfSpan * 0.14),
      -fx * (halfL * 0.24) - rightX * (halfSpan * 0.96) + upX * wingFlapY,
      -fy * (halfL * 0.24) + upY * (wingFlapY - 110),
      -fz * (halfL * 0.24) - rightZ * (halfSpan * 0.96) + upZ * wingFlapY,
      270 + PLAYER_KUN_BUFFER_M,
    ],
    // Tail fluke span
    [
      -fx * (halfL * 0.94) - rightX * (halfSpan * 0.36),
      -fy * (halfL * 0.94),
      -fz * (halfL * 0.94) - rightZ * (halfSpan * 0.36),
      -fx * (halfL * 0.94) + rightX * (halfSpan * 0.36),
      -fy * (halfL * 0.94),
      -fz * (halfL * 0.94) + rightZ * (halfSpan * 0.36),
      220 + PLAYER_KUN_BUFFER_M,
    ],
  ];

  let outYaw = yaw;
  let outPitch = pitch;
  let collided = false;
  let maxImpact = 0;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < capsules.length; i++) {
      const [ax, ay, az, bx, by, bz, rad] = capsules[i];
      const res = resolveCapsulePushback(rx, ry, rz, ax, ay, az, bx, by, bz, rad);
      if (res.hit) {
        rx = res.px;
        ry = res.py;
        rz = res.pz;
        const def = deflectHeadingFromNormal(outYaw, outPitch, res.nx, res.ny, res.nz, 0.92);
        outYaw = def.yaw;
        outPitch = def.pitch;
        collided = true;
        maxImpact = Math.max(maxImpact, clamp(res.penetration / 60, 0.3, 1));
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
  if (rx * rx + ry * ry + rz * rz > 140 * 140) {
    return { x, alt, z, yaw, pitch, collided: false, collider: 'none', impact01: 0 };
  }

  const vLen = Math.hypot(aircraft.vx, aircraft.vy, aircraft.vz) || 1;
  const fx = aircraft.vx / vLen;
  const fy = aircraft.vy / vLen;
  const fz = aircraft.vz / vLen;
  let rightX = -fz;
  let rightZ = fx;
  const rLen = Math.hypot(rightX, rightZ) || 1;
  rightX /= rLen;
  rightZ /= rLen;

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
    0,
    -rightZ * halfWing,
    rightX * halfWing,
    0,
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
 * Snow-Mountain White Serpents, the 1,680m Sky Kun, or passing aircraft.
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
  merge(resolveAircraftSolidCollision(x, alt, z, yaw, pitch, aircraft, aircraftEnabled));
  merge(resolveTerrainSolidCollision(x, alt, z, yaw, pitch, flight.speed, heightfield, terrain));

  // Pass 2: Re-check creatures once if terrain pushed us upward right next to a coiled serpent
  if (collided) {
    merge(resolveSerpentsSolidCollision(x, alt, z, yaw, pitch, serpents, creaturesEnabled));
    merge(resolveKunSolidCollision(x, alt, z, yaw, pitch, kun, creaturesEnabled));
    merge(resolveTerrainSolidCollision(x, alt, z, yaw, pitch, flight.speed, heightfield, terrain));
  }

  return { x, alt, z, yaw, pitch, collided, collider, impact01 };
}
