import { clamp, smoothstep, type CameraBasis } from './presets';
import { worldVecToThreeView, type AircraftEncounterState } from './aircraftKinematics';
import type { AircraftType, FlightState } from './types';

export interface ContrailEmitterSpec {
  /** Local aircraft-frame emitter offset [right (+X), up (+Y), aft (+Z)] in meters (includes natural hot-exhaust gap!) */
  localOffset: [number, number, number];
  /** Initial plume half-width right as condensation blooms (meters) */
  startRadiusM: number;
  /** Expanded dispersed plume half-width near tail dissipation (meters) */
  endRadiusM: number;
  /** Lifetime of each trail node / puff in seconds */
  lifetimeS: number;
  /** Peak opacity of this emitter (engine contrails denser than delicate wingtip wisps) */
  peakOpacity: number;
  /** Cross-stream vortex curl direction (+1 / -1) for Crow-instability pairing */
  vortexSign: 1 | -1;
  /** True for subtle aerodynamic wingtip wisps vs. primary turbine condensation plumes */
  isWingtip: boolean;
}

export interface ContrailRibbonNode {
  /** World-space position (East=+X, Alt=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Slow aerodynamic drift velocity (downwash + vortex curl + upper-air wind shear) */
  vx: number;
  vy: number;
  vz: number;
  age: number;
  lifetime: number;
  startRadius: number;
  endRadius: number;
  peakOpacity: number;
  /** Cumulative world-space arc coordinate (meters) so FBM turbulence stays locked to the air mass */
  arcDistM: number;
  seed: number;
  vortexSign: 1 | -1;
  isWingtip: number;
}

export interface ContrailPuff {
  active: boolean;
  /** World-space position (East=+X, Alt=+Y, North=+Z) */
  wx: number;
  wy: number;
  wz: number;
  /** Slow aerodynamic drift velocity (downwash + vortex curl + high-altitude wind shear) */
  vx: number;
  vy: number;
  vz: number;
  age: number;
  lifetime: number;
  startRadius: number;
  endRadius: number;
  peakOpacity: number;
  /** Deterministic per-puff shader seed (0..1) for unique billowing FBM silhouette */
  seed: number;
  /** Current billboard roll angle (radians) */
  spin: number;
  /** Roll speed (rad/s) from wake vortex turbulence */
  spinRate: number;
  /** 1 = wingtip vortex wisp, 0 = turbine exhaust condensation */
  isWingtip: number;
}

export interface ContrailSimulationState {
  encounterId: number;
  aircraftType: AircraftType | null;
  /** Continuous ordered world-space ribbon spines (one per emitter: 2 engines + 2 delicate wingtips) */
  ribbons: ContrailRibbonNode[][];
  /** Cumulative emitted arc distance per emitter (keeps noise locked to world air mass) */
  emitterArcM: number[];
  /** Dense overlapping 3D volumetric cumulus/cirrus condensation puffs along turbine wakes */
  puffs: ContrailPuff[];
  writeCursor: number;
  /** Per-emitter distance accumulator so puffs sample smoothly at any FPS */
  emitCarryM: number[];
  rngState: number;
}

export const MAX_CONTRAIL_EMITTERS = 4;
export const MAX_RIBBON_NODES = 72;
export const MAX_RIBBON_VERTS = MAX_CONTRAIL_EMITTERS * MAX_RIBBON_NODES * 2;
export const MAX_RIBBON_INDICES = MAX_CONTRAIL_EMITTERS * (MAX_RIBBON_NODES - 1) * 6;
export const MAX_CONTRAIL_PUFFS = 320;

export const AIRCRAFT_CONTRAIL_EMITTERS: Record<AircraftType, readonly ContrailEmitterSpec[]> = {
  airliner: [
    // Twin underwing turbofan contrails with authentic ~16m transparent hot-exhaust nucleation gap aft of nozzles!
    {
      localOffset: [-10.2, -2.65, 22.0],
      startRadiusM: 2.2,
      endRadiusM: 28.0,
      lifetimeS: 8.2,
      peakOpacity: 0.72,
      vortexSign: -1,
      isWingtip: false,
    },
    {
      localOffset: [10.2, -2.65, 22.0],
      startRadiusM: 2.2,
      endRadiusM: 28.0,
      lifetimeS: 8.2,
      peakOpacity: 0.72,
      vortexSign: 1,
      isWingtip: false,
    },
    // Gossamer-thin sharklet aerodynamic wisps (subtle & short so aircraft + trails never look like a rigid cross!)
    {
      localOffset: [-30.7, 6.1, 16.5],
      startRadiusM: 0.45,
      endRadiusM: 2.8,
      lifetimeS: 2.2,
      peakOpacity: 0.16,
      vortexSign: -1,
      isWingtip: true,
    },
    {
      localOffset: [30.7, 6.1, 16.5],
      startRadiusM: 0.45,
      endRadiusM: 2.8,
      lifetimeS: 2.2,
      peakOpacity: 0.16,
      vortexSign: 1,
      isWingtip: true,
    },
  ],
  business_jet: [
    // Twin rear-fuselage turbofan condensation plumes with ~7m hot-exhaust gap behind nozzles
    {
      localOffset: [-2.48, 0.42, 20.5],
      startRadiusM: 1.5,
      endRadiusM: 18.5,
      lifetimeS: 6.8,
      peakOpacity: 0.68,
      vortexSign: -1,
      isWingtip: false,
    },
    {
      localOffset: [2.48, 0.42, 20.5],
      startRadiusM: 1.5,
      endRadiusM: 18.5,
      lifetimeS: 6.8,
      peakOpacity: 0.68,
      vortexSign: 1,
      isWingtip: false,
    },
    // Subtle executive wingtip wisps
    {
      localOffset: [-15.9, 3.45, 10.5],
      startRadiusM: 0.38,
      endRadiusM: 2.2,
      lifetimeS: 1.9,
      peakOpacity: 0.14,
      vortexSign: -1,
      isWingtip: true,
    },
    {
      localOffset: [15.9, 3.45, 10.5],
      startRadiusM: 0.38,
      endRadiusM: 2.2,
      lifetimeS: 1.9,
      peakOpacity: 0.14,
      vortexSign: 1,
      isWingtip: true,
    },
  ],
  fighter: [
    // Twin supersonic jet exhaust condensation trails blooming smoothly behind the Mach-diamond afterburner
    {
      localOffset: [-0.82, 0.02, 16.2],
      startRadiusM: 1.05,
      endRadiusM: 11.5,
      lifetimeS: 4.8,
      peakOpacity: 0.56,
      vortexSign: -1,
      isWingtip: false,
    },
    {
      localOffset: [0.82, 0.02, 16.2],
      startRadiusM: 1.05,
      endRadiusM: 11.5,
      lifetimeS: 4.8,
      peakOpacity: 0.56,
      vortexSign: 1,
      isWingtip: false,
    },
    // Sleek high-G wingtip condensation filaments (faint & translucent, never thick bars)
    {
      localOffset: [-7.2, -0.04, 6.2],
      startRadiusM: 0.36,
      endRadiusM: 2.6,
      lifetimeS: 2.4,
      peakOpacity: 0.24,
      vortexSign: -1,
      isWingtip: true,
    },
    {
      localOffset: [7.2, -0.04, 6.2],
      startRadiusM: 0.36,
      endRadiusM: 2.6,
      lifetimeS: 2.4,
      peakOpacity: 0.24,
      vortexSign: 1,
      isWingtip: true,
    },
  ],
};

function nextRand(state: ContrailSimulationState): number {
  state.rngState = (state.rngState * 1664525 + 1013904223) >>> 0;
  return state.rngState / 0x100000000;
}

function makeEmptyPuff(): ContrailPuff {
  return {
    active: false,
    wx: 0,
    wy: 0,
    wz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    lifetime: 1,
    startRadius: 1,
    endRadius: 5,
    peakOpacity: 0.5,
    seed: 0,
    spin: 0,
    spinRate: 0,
    isWingtip: 0,
  };
}

export function createContrailSimulation(): ContrailSimulationState {
  const puffs: ContrailPuff[] = [];
  for (let i = 0; i < MAX_CONTRAIL_PUFFS; i++) {
    puffs.push(makeEmptyPuff());
  }
  const ribbons: ContrailRibbonNode[][] = [];
  for (let e = 0; e < MAX_CONTRAIL_EMITTERS; e++) {
    ribbons.push([]);
  }
  return {
    encounterId: -1,
    aircraftType: null,
    ribbons,
    emitterArcM: [0, 0, 0, 0],
    puffs,
    writeCursor: 0,
    emitCarryM: [0, 0, 0, 0],
    rngState: 918273645,
  };
}

export function clearContrailSimulation(sim: ContrailSimulationState) {
  for (let i = 0; i < sim.puffs.length; i++) {
    sim.puffs[i].active = false;
  }
  for (let e = 0; e < sim.ribbons.length; e++) {
    sim.ribbons[e].length = 0;
  }
  sim.emitterArcM.fill(0);
  sim.writeCursor = 0;
  sim.emitCarryM.fill(0);
}

/**
 * Computes the world-space orthonormal frame of an aircraft matching AircraftOverlayRenderer:
 *  - fwd: velocity direction
 *  - right: starboard wing (+X local)
 *  - up: dorsal (+Y local, banked by encounter.bank)
 *  - aft = -fwd (+Z local in aircraft rig)
 */
function computeAircraftWorldFrame(enc: AircraftEncounterState) {
  const cy = Math.cos(enc.yaw);
  const sy = Math.sin(enc.yaw);
  const cp = Math.cos(enc.pitch);
  const sp = Math.sin(enc.pitch);
  const fwd: [number, number, number] = [sy * cp, sp, cy * cp];
  const r0: [number, number, number] = [cy, 0, -sy];
  const u0: [number, number, number] = [
    fwd[1] * r0[2] - fwd[2] * r0[1],
    fwd[2] * r0[0] - fwd[0] * r0[2],
    fwd[0] * r0[1] - fwd[1] * r0[0],
  ];
  const cb = Math.cos(enc.bank);
  const sb = Math.sin(enc.bank);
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
  return { fwd, right, up };
}

function allocatePuff(sim: ContrailSimulationState): ContrailPuff {
  const puff = sim.puffs[sim.writeCursor];
  sim.writeCursor = (sim.writeCursor + 1) % sim.puffs.length;
  return puff;
}

/**
 * Pre-warms continuous curved world-space ribbon spines + dense overlapping 3D billowing puffs
 * behind a freshly spawned aircraft so it displays organic curved vapor wakes from frame 1.
 */
function prewarmAircraftContrails(sim: ContrailSimulationState, enc: AircraftEncounterState) {
  clearContrailSimulation(sim);
  const emitters = AIRCRAFT_CONTRAIL_EMITTERS[enc.type];
  const { fwd, right, up } = computeAircraftWorldFrame(enc);
  const speed = Math.hypot(enc.vx, enc.vy, enc.vz) || 180;

  for (let eIdx = 0; eIdx < emitters.length; eIdx++) {
    const em = emitters[eIdx];
    const spine = sim.ribbons[eIdx];
    const seedBase = (eIdx + 1) * 0.213 + nextRand(sim) * 0.17;
    const nodeSpacingM = em.isWingtip ? 12 : 16;
    const nodeCount = Math.min(MAX_RIBBON_NODES, em.isWingtip ? 28 : 62);
    const totalPrewarmM = (nodeCount - 1) * nodeSpacingM;
    sim.emitterArcM[eIdx] = totalPrewarmM;

    for (let k = 0; k < nodeCount; k++) {
      const distBack = k * nodeSpacingM;
      const age = distBack / speed;
      if (age >= em.lifetimeS * 0.96 && k > 2) break;

      const histTheta = -enc.turnRate * age;
      const c = Math.cos(histTheta);
      const s = Math.sin(histTheta);
      const hFwdX = fwd[0] * c + fwd[2] * s;
      const hFwdZ = -fwd[0] * s + fwd[2] * c;
      const hRightX = right[0] * c + right[2] * s;
      const hRightZ = -right[0] * s + right[2] * c;

      const baseX = enc.wx - hFwdX * distBack;
      const baseY = enc.wy - fwd[1] * distBack;
      const baseZ = enc.wz - hFwdZ * distBack;

      const [lx, ly, lz] = em.localOffset;
      const life01 = clamp(age / em.lifetimeS, 0, 1);

      // Wing downwash sink + gentle Crow-instability sinusoidal vortex pairing + crosswind shear
      const curl = em.vortexSign * (1.15 + 0.55 * Math.sin(k * 0.42 + seedBase * 14.0));
      const downwash = -(1.55 + 0.45 * Math.cos(k * 0.35)) * (em.isWingtip ? 0.55 : 1.0);
      const windX = 2.6;
      const windZ = -1.8;
      const crowWave = Math.sin(age * 2.25 + seedBase * 21.0) * life01 * life01 * (em.isWingtip ? 1.6 : 6.4);
      const crowLift = Math.cos(age * 1.7 + seedBase * 13.0) * life01 * life01 * (em.isWingtip ? 1.1 : 4.2);

      const vx = hRightX * curl + windX;
      const vy = downwash;
      const vz = hRightZ * curl + windZ;

      const wx = baseX + hRightX * (lx + crowWave) + up[0] * (ly + crowLift) - hFwdX * lz + vx * age;
      const wy = baseY + right[1] * (lx + crowWave) + up[1] * (ly + crowLift) - fwd[1] * lz + vy * age;
      const wz = baseZ + hRightZ * (lx + crowWave) + up[2] * (ly + crowLift) - hFwdZ * lz + vz * age;

      spine.push({
        wx,
        wy,
        wz,
        vx,
        vy,
        vz,
        age,
        lifetime: em.lifetimeS,
        startRadius: em.startRadiusM,
        endRadius: em.endRadiusM,
        peakOpacity: em.peakOpacity,
        arcDistM: totalPrewarmM - distBack,
        seed: seedBase,
        vortexSign: em.vortexSign,
        isWingtip: em.isWingtip ? 1 : 0,
      });

      // Layer rich overlapping 3D volumetric cauliflower billows along the entire turbine wake
      if (!em.isWingtip && k >= 1) {
        const puff = allocatePuff(sim);
        const r1 = nextRand(sim) - 0.5;
        const r2 = nextRand(sim) - 0.5;
        const r3 = nextRand(sim) - 0.5;
        const spread = 1.6 + life01 * 5.2;
        puff.active = true;
        puff.wx = wx + r1 * spread;
        puff.wy = wy + r2 * spread * 0.8;
        puff.wz = wz + r3 * spread;
        puff.vx = vx + r1 * 2.4;
        puff.vy = vy + r2 * 1.5;
        puff.vz = vz + r3 * 2.4;
        puff.age = age;
        puff.lifetime = em.lifetimeS * (0.86 + nextRand(sim) * 0.26);
        puff.startRadius = em.startRadiusM * 2.2;
        puff.endRadius = em.endRadiusM * 1.48;
        puff.peakOpacity = em.peakOpacity * 0.46;
        puff.seed = nextRand(sim);
        puff.spin = nextRand(sim) * Math.PI * 2;
        puff.spinRate = em.vortexSign * (0.35 + nextRand(sim) * 0.65);
        puff.isWingtip = 0;
      }
    }
  }
}

/**
 * Advances continuous world-space contrail ribbon spines & billowing 3D wake puffs (downwash sink,
 * wind shear, Crow instability curl, turbulent expansion, smooth condensation & dissipation).
 * Cleanly freezes when `paused === true`.
 */
export function stepContrailSimulation(
  sim: ContrailSimulationState,
  enc: AircraftEncounterState,
  dt: number,
  enabled: boolean,
  paused: boolean,
): number {
  if (!enabled || !enc.active || enc.visibilityAlpha <= 0.01) {
    if (sim.encounterId !== -1) {
      clearContrailSimulation(sim);
      sim.encounterId = -1;
      sim.aircraftType = null;
    }
    return 0;
  }

  if (sim.encounterId !== enc.encounterId || sim.aircraftType !== enc.type) {
    sim.encounterId = enc.encounterId;
    sim.aircraftType = enc.type;
    prewarmAircraftContrails(sim, enc);
  }

  const safeDt = paused ? 0 : clamp(dt, 0, 0.1);

  if (safeDt > 0) {
    const emitters = AIRCRAFT_CONTRAIL_EMITTERS[enc.type];
    const { fwd, right, up } = computeAircraftWorldFrame(enc);
    const speed = Math.hypot(enc.vx, enc.vy, enc.vz) || 180;
    const stepDist = speed * safeDt;

    for (let eIdx = 0; eIdx < emitters.length; eIdx++) {
      const em = emitters[eIdx];
      const spine = sim.ribbons[eIdx];
      sim.emitterArcM[eIdx] += stepDist;

      for (let i = 1; i < spine.length; i++) {
        const n = spine[i];
        n.age += safeDt;
        const life01 = clamp(n.age / Math.max(n.lifetime, 0.1), 0, 1);
        const turbAmp = (0.45 + life01 * 3.8) * safeDt * (em.isWingtip ? 0.45 : 1.0);
        n.wx += n.vx * safeDt + Math.sin(n.age * 2.1 + n.arcDistM * 0.019 + n.seed * 19.0) * turbAmp;
        n.wy += n.vy * safeDt + Math.cos(n.age * 1.65 + n.arcDistM * 0.015 + n.seed * 13.0) * turbAmp * 0.78;
        n.wz += n.vz * safeDt + Math.cos(n.age * 1.85 + n.arcDistM * 0.017 + n.seed * 23.0) * turbAmp;
      }

      while (spine.length > 2 && spine[spine.length - 1].age >= spine[spine.length - 1].lifetime) {
        spine.pop();
      }

      const [lx, ly, lz] = em.localOffset;
      const headWx = enc.wx + right[0] * lx + up[0] * ly - fwd[0] * lz;
      const headWy = enc.wy + right[1] * lx + up[1] * ly - fwd[1] * lz;
      const headWz = enc.wz + right[2] * lx + up[2] * ly - fwd[2] * lz;

      const seedBase = spine.length > 0 ? spine[0].seed : (eIdx + 1) * 0.213;
      const curl = em.vortexSign * (1.15 + nextRand(sim) * 0.65);
      const downwash = -(1.55 + nextRand(sim) * 0.65) * (em.isWingtip ? 0.55 : 1.0);
      const vx = right[0] * curl + 2.6;
      const vy = downwash;
      const vz = right[2] * curl - 1.8;

      if (spine.length === 0) {
        spine.push({
          wx: headWx,
          wy: headWy,
          wz: headWz,
          vx,
          vy,
          vz,
          age: 0,
          lifetime: em.lifetimeS,
          startRadius: em.startRadiusM,
          endRadius: em.endRadiusM,
          peakOpacity: em.peakOpacity,
          arcDistM: sim.emitterArcM[eIdx],
          seed: seedBase,
          vortexSign: em.vortexSign,
          isWingtip: em.isWingtip ? 1 : 0,
        });
      } else {
        const head = spine[0];
        const prevHeadWx = head.wx;
        const prevHeadWy = head.wy;
        const prevHeadWz = head.wz;
        const prevHeadArc = head.arcDistM;

        head.wx = headWx;
        head.wy = headWy;
        head.wz = headWz;
        head.vx = vx;
        head.vy = vy;
        head.vz = vz;
        head.age = 0;
        head.arcDistM = sim.emitterArcM[eIdx];

        const nodeSpacingM = em.isWingtip ? 11 : 14;
        const next = spine[1];
        const segDist = next
          ? Math.hypot(headWx - next.wx, headWy - next.wy, headWz - next.wz)
          : nodeSpacingM + 1;
        if (segDist >= nodeSpacingM) {
          // Insert strictly AFT of live head (using previous head or midpoint) so spine[0] and spine[1]
          // are NEVER coincident — eliminates the zero-tangent 90° twisted cross-bar artifact completely!
          const movedFromPrev = Math.hypot(
            headWx - prevHeadWx,
            headWy - prevHeadWy,
            headWz - prevHeadWz,
          );
          let insWx: number;
          let insWy: number;
          let insWz: number;
          let insArc: number;
          let insAge: number;
          if (movedFromPrev > 1.2) {
            insWx = prevHeadWx;
            insWy = prevHeadWy;
            insWz = prevHeadWz;
            insArc = prevHeadArc;
            insAge = Math.max(0.015, movedFromPrev / speed);
          } else if (next) {
            const frac = clamp((nodeSpacingM * 0.5) / Math.max(segDist, 0.5), 0.15, 0.65);
            insWx = headWx + (next.wx - headWx) * frac;
            insWy = headWy + (next.wy - headWy) * frac;
            insWz = headWz + (next.wz - headWz) * frac;
            insArc = head.arcDistM + (next.arcDistM - head.arcDistM) * frac;
            insAge = Math.max(0.015, next.age * frac);
          } else {
            insWx = headWx - fwd[0] * 4.0;
            insWy = headWy - fwd[1] * 4.0;
            insWz = headWz - fwd[2] * 4.0;
            insArc = head.arcDistM - 4.0;
            insAge = Math.max(0.015, 4.0 / speed);
          }

          spine.splice(1, 0, {
            wx: insWx,
            wy: insWy,
            wz: insWz,
            vx,
            vy,
            vz,
            age: insAge,
            lifetime: em.lifetimeS * (0.92 + nextRand(sim) * 0.16),
            startRadius: em.startRadiusM,
            endRadius: em.endRadiusM,
            peakOpacity: em.peakOpacity,
            arcDistM: insArc,
            seed: seedBase,
            vortexSign: em.vortexSign,
            isWingtip: em.isWingtip ? 1 : 0,
          });
          if (spine.length > MAX_RIBBON_NODES) {
            spine.length = MAX_RIBBON_NODES;
          }
        }
      }

      // Emit dense overlapping 3D turbulent condensation puffs along turbine wakes (full 3D volume from EVERY angle!)
      if (!em.isWingtip) {
        const puffSpacingM = enc.type === 'fighter' ? 14 : 16;
        sim.emitCarryM[eIdx] = (sim.emitCarryM[eIdx] ?? 0) + stepDist;
        let emitted = 0;
        while (sim.emitCarryM[eIdx] >= puffSpacingM && emitted < 4) {
          sim.emitCarryM[eIdx] -= puffSpacingM;
          const backM = sim.emitCarryM[eIdx];
          emitted++;

          const puff = allocatePuff(sim);
          const r1 = nextRand(sim) - 0.5;
          const r2 = nextRand(sim) - 0.5;
          const r3 = nextRand(sim) - 0.5;
          puff.active = true;
          puff.wx = headWx - fwd[0] * backM + r1 * 1.8;
          puff.wy = headWy - fwd[1] * backM + r2 * 1.5;
          puff.wz = headWz - fwd[2] * backM + r3 * 1.8;
          puff.vx = vx + r1 * 2.4;
          puff.vy = vy + r2 * 1.4;
          puff.vz = vz + r3 * 2.4;
          puff.age = backM / speed;
          puff.lifetime = em.lifetimeS * (0.86 + nextRand(sim) * 0.26);
          puff.startRadius = em.startRadiusM * 2.2;
          puff.endRadius = em.endRadiusM * 1.48;
          puff.peakOpacity = em.peakOpacity * 0.46;
          puff.seed = nextRand(sim);
          puff.spin = nextRand(sim) * Math.PI * 2;
          puff.spinRate = em.vortexSign * (0.35 + nextRand(sim) * 0.65);
          puff.isWingtip = 0;
        }
      }
    }

    // Advect 3D billowing puffs with turbulent curl & downwash
    for (let i = 0; i < sim.puffs.length; i++) {
      const p = sim.puffs[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.lifetime) {
        p.active = false;
        continue;
      }
      const life01 = p.age / p.lifetime;
      const turb = (0.65 + life01 * 3.2) * safeDt;
      p.wx += p.vx * safeDt + Math.sin(p.age * 2.0 + p.seed * 19.0) * turb;
      p.wy += p.vy * safeDt + Math.cos(p.age * 1.6 + p.seed * 13.0) * turb * 0.78;
      p.wz += p.vz * safeDt + Math.cos(p.age * 1.8 + p.seed * 23.0) * turb;
      p.spin += p.spinRate * safeDt;
    }
  }

  let activeCount = 0;
  for (let e = 0; e < sim.ribbons.length; e++) {
    activeCount += sim.ribbons[e].length;
  }
  for (let i = 0; i < sim.puffs.length; i++) {
    if (sim.puffs[i].active) activeCount++;
  }
  return activeCount;
}

// Pre-allocated scratch buffers for zero-GC ribbon geometry packing
const _spineViewX = new Float32Array(MAX_RIBBON_NODES);
const _spineViewY = new Float32Array(MAX_RIBBON_NODES);
const _spineViewZ = new Float32Array(MAX_RIBBON_NODES);

export interface PackedContrailRibbonResult {
  vertexCount: number;
  indexCount: number;
}

/**
 * Builds camera-aligned 3D volumetric ribbon triangle strips from all active world-space contrail spines.
 * Uses guaranteed non-degenerate tangents, smooth end-on grazing fade (where 3D billows seamlessly take over),
 * and zero-to-full organic condensation bloom so there are NEVER cross-bar twists or rigid stick seams!
 */
export function packContrailRibbonGeometry(
  sim: ContrailSimulationState,
  flight: FlightState,
  basis: CameraBasis,
  globalAlpha: number,
  outPositions: Float32Array,
  outSideView: Float32Array,
  outUv: Float32Array,
  outMeta: Float32Array,
  outIndices: Uint16Array,
): PackedContrailRibbonResult {
  if (globalAlpha <= 0.004) {
    return { vertexCount: 0, indexCount: 0 };
  }

  let vCursor = 0;
  let iCursor = 0;

  for (let eIdx = 0; eIdx < sim.ribbons.length; eIdx++) {
    const spine = sim.ribbons[eIdx];
    const nCount = Math.min(spine.length, MAX_RIBBON_NODES);
    if (nCount < 2) continue;

    let anyInFront = false;
    for (let i = 0; i < nCount; i++) {
      const node = spine[i];
      const vp = worldVecToThreeView(
        [node.wx - flight.x, node.wy - flight.alt, node.wz - flight.z],
        basis,
      );
      _spineViewX[i] = vp[0];
      _spineViewY[i] = vp[1];
      _spineViewZ[i] = vp[2];
      if (-vp[2] > -20 && -vp[2] < 22000) {
        anyInFront = true;
      }
    }
    if (!anyInFront) continue;

    const baseVert = vCursor;
    let hasPrevSide = false;
    let prevSx = 1;
    let prevSy = 0;
    let prevSz = 0;

    for (let i = 0; i < nCount; i++) {
      const node = spine[i];
      const vx = _spineViewX[i];
      const vy = _spineViewY[i];
      const vz = _spineViewZ[i];

      // Find nearest non-coincident backward & forward spine nodes so tangent is NEVER degenerate
      let iPrev = Math.max(0, i - 1);
      while (
        iPrev > 0 &&
        Math.hypot(
          _spineViewX[i] - _spineViewX[iPrev],
          _spineViewY[i] - _spineViewY[iPrev],
          _spineViewZ[i] - _spineViewZ[iPrev],
        ) < 0.35
      ) {
        iPrev--;
      }
      let iNext = Math.min(nCount - 1, i + 1);
      while (
        iNext < nCount - 1 &&
        Math.hypot(
          _spineViewX[iNext] - _spineViewX[i],
          _spineViewY[iNext] - _spineViewY[i],
          _spineViewZ[iNext] - _spineViewZ[i],
        ) < 0.35
      ) {
        iNext++;
      }

      let tx = _spineViewX[iNext] - _spineViewX[iPrev];
      let ty = _spineViewY[iNext] - _spineViewY[iPrev];
      let tz = _spineViewZ[iNext] - _spineViewZ[iPrev];
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-3) {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      } else {
        tx = 0;
        ty = 0;
        tz = 1;
      }

      const vLen = Math.hypot(vx, vy, vz) || 1;
      const rx = vx / vLen;
      const ry = vy / vLen;
      const rz = vz / vLen;

      // Smoothly attenuate ribbon when viewing nearly straight down the exhaust axis (3D puffs seamlessly take over!)
      const axialCos = Math.abs(tx * rx + ty * ry + tz * rz);
      const grazingFade = 1 - smoothstep(0.84, 0.985, axialCos);

      // Side vector S = normalize(cross(tangent, viewRay)) -> always camera-aligned
      let sx = ty * rz - tz * ry;
      let sy = tz * rx - tx * rz;
      let sz = tx * ry - ty * rx;
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-3) {
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;
        if (hasPrevSide && sx * prevSx + sy * prevSy + sz * prevSz < 0) {
          sx = -sx;
          sy = -sy;
          sz = -sz;
        }
        hasPrevSide = true;
      } else if (hasPrevSide) {
        sx = prevSx;
        sy = prevSy;
        sz = prevSz;
      } else {
        sx = 1;
        sy = 0;
        sz = 0;
      }
      prevSx = sx;
      prevSy = sy;
      prevSz = sz;

      const life01 = clamp(node.age / Math.max(node.lifetime, 0.05), 0, 1);
      // Zero-to-full organic ice-crystal condensation bloom behind hot exhaust (no blunt start bar!)
      const fadeIn = smoothstep(0.0, 0.022, life01);
      const fadeOut = Math.pow(1 - smoothstep(0.14, 1.0, life01), 1.45);
      const alpha = clamp(node.peakOpacity * fadeIn * fadeOut * grazingFade * globalAlpha, 0, 1);

      // Smooth tapered condensation onset -> wide turbulent billowing cirrus plume
      const onsetTaper = 0.28 + 0.72 * smoothstep(0.0, 0.03, life01);
      const expand = Math.pow(life01, 0.68);
      const halfWidth = (node.startRadius + (node.endRadius - node.startRadius) * expand) * onsetTaper;

      for (const sideSign of [-1, 1] as const) {
        const p3 = vCursor * 3;
        const u2 = vCursor * 2;
        const m4 = vCursor * 4;
        outPositions[p3 + 0] = vx + sx * halfWidth * sideSign;
        outPositions[p3 + 1] = vy + sy * halfWidth * sideSign;
        outPositions[p3 + 2] = vz + sz * halfWidth * sideSign;

        outSideView[p3 + 0] = sx;
        outSideView[p3 + 1] = sy;
        outSideView[p3 + 2] = sz;

        outUv[u2 + 0] = node.arcDistM;
        outUv[u2 + 1] = sideSign;

        outMeta[m4 + 0] = alpha;
        outMeta[m4 + 1] = life01;
        outMeta[m4 + 2] = node.seed;
        outMeta[m4 + 3] = node.isWingtip;
        vCursor++;
      }

      if (i > 0) {
        const a = baseVert + (i - 1) * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        outIndices[iCursor++] = a;
        outIndices[iCursor++] = b;
        outIndices[iCursor++] = c;
        outIndices[iCursor++] = b;
        outIndices[iCursor++] = d;
        outIndices[iCursor++] = c;
      }
    }
  }

  return { vertexCount: vCursor, indexCount: iCursor };
}

export interface PackedContrailPuff {
  viewPos: [number, number, number];
  radius: number;
  alpha: number;
  life01: number;
  seed: number;
  spin: number;
}

/**
 * Evaluates camera-local view position, billowing radius, and soft fade envelope for dense overlapping
 * 3D volumetric wake billows (provides full 3D cumulus volume from all viewing angles including chase tail-on!).
 */
export function evaluateContrailPuffVisual(
  puff: ContrailPuff,
  flight: FlightState,
  basis: CameraBasis,
  globalAlpha: number,
): PackedContrailPuff | null {
  if (!puff.active) return null;
  const life01 = clamp(puff.age / Math.max(puff.lifetime, 0.05), 0, 1);
  if (life01 >= 1) return null;

  // Smooth condensation bloom right after the transparent hot-exhaust zone -> lingering wispy cirrus fade
  const fadeIn = smoothstep(0.015, 0.11, life01);
  const fadeOut = Math.pow(1 - smoothstep(0.20, 1.0, life01), 1.5);
  const alpha = clamp(puff.peakOpacity * fadeIn * fadeOut * globalAlpha, 0, 1);
  if (alpha <= 0.004) return null;

  const expand = Math.pow(life01, 0.68);
  const radius = puff.startRadius + (puff.endRadius - puff.startRadius) * expand;

  const viewPos = worldVecToThreeView(
    [puff.wx - flight.x, puff.wy - flight.alt, puff.wz - flight.z],
    basis,
  );
  if (-viewPos[2] < -radius || -viewPos[2] > 18000) return null;

  return {
    viewPos,
    radius,
    alpha,
    life01,
    seed: puff.seed,
    spin: puff.spin,
  };
}
