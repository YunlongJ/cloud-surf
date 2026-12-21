import * as THREE from 'three';
import { clamp, smoothstep, type CameraBasis, type CelestialState } from './presets';
import { worldVecToThreeView } from './aircraftKinematics';
import {
  KUN_RENDER_SCALE,
  computeKunViewTransform,
  createInitialKunEncounter,
  spawnKunEncounter,
  stepKunEncounter,
  type KunEncounterState,
} from './kunKinematics';
import type { FlightState } from './types';

export interface KunRenderResult {
  active: boolean;
  distanceM: number;
  visible: boolean;
  screenX: number;
  screenY: number;
  edgeAngleDeg: number;
}

interface KunShaderUniforms {
  uSwimPhase: { value: number };
  uBreachArch: { value: number };
  uElapsed: { value: number };
  uAerialColor: { value: THREE.Color };
  uCloudVeilColor: { value: THREE.Color };
  uAerialDensity: { value: number };
  uVisibility: { value: number };
  uCloudDeckRelY: { value: number };
  uSunDirView: { value: THREE.Vector3 };
}

// Pre-allocated scratch objects (zero GC in render loop)
const _kBasisX = new THREE.Vector3();
const _kBasisY = new THREE.Vector3();
const _kBasisZ = new THREE.Vector3();
const _kMat4 = new THREE.Matrix4();
const _birdDummy = new THREE.Object3D();

interface BodyStation {
  z: number;
  halfW: number;
  topH: number;
  botH: number;
  centerY: number;
  keelHeight: number;
  pleatStrength: number;
  jawGroove: number;
  browBump: number;
}

/**
 * Generates a high-precision 48-station sculpted organic leviathan body (1,050m long: z=-510..+435m)
 * with vaulted baleen-dragon cranium, twin orbital brow ridges, mouth-line recess, 24 deep ventral
 * throat pleats, ossified dorsal keel ridge, and hydrodynamic caudal peduncle.
 */
function createKunBodyGeometry(): THREE.BufferGeometry {
  const stations: BodyStation[] = [
    { z: -510, halfW: 2.2, topH: 2.0, botH: 1.8, centerY: -6, keelHeight: 0.0, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
    { z: -492, halfW: 20.0, topH: 15.0, botH: 12.0, centerY: -5, keelHeight: 0.5, pleatStrength: 0.15, jawGroove: 0.35, browBump: 0.0 },
    { z: -465, halfW: 41.0, topH: 27.0, botH: 23.0, centerY: -3, keelHeight: 1.5, pleatStrength: 0.45, jawGroove: 0.72, browBump: 0.0 },
    { z: -428, halfW: 58.0, topH: 39.0, botH: 34.0, centerY: -1, keelHeight: 3.0, pleatStrength: 0.75, jawGroove: 0.95, browBump: 0.15 },
    { z: -382, halfW: 71.0, topH: 51.0, botH: 44.0, centerY: 2, keelHeight: 4.5, pleatStrength: 0.95, jawGroove: 1.0, browBump: 0.65 },
    { z: -332, halfW: 79.0, topH: 61.0, botH: 52.0, centerY: 4, keelHeight: 6.2, pleatStrength: 1.0, jawGroove: 0.85, browBump: 1.0 },
    { z: -278, halfW: 83.0, topH: 68.0, botH: 58.0, centerY: 6, keelHeight: 7.8, pleatStrength: 1.0, jawGroove: 0.42, browBump: 0.55 },
    { z: -215, halfW: 85.0, topH: 72.0, botH: 62.0, centerY: 6, keelHeight: 9.0, pleatStrength: 0.92, jawGroove: 0.1, browBump: 0.1 },
    { z: -145, halfW: 84.0, topH: 73.0, botH: 61.0, centerY: 5, keelHeight: 9.4, pleatStrength: 0.78, jawGroove: 0.0, browBump: 0.0 },
    { z: -70, halfW: 79.0, topH: 70.0, botH: 57.0, centerY: 4, keelHeight: 8.8, pleatStrength: 0.55, jawGroove: 0.0, browBump: 0.0 },
    { z: 10, halfW: 71.0, topH: 64.0, botH: 50.0, centerY: 2, keelHeight: 8.0, pleatStrength: 0.3, jawGroove: 0.0, browBump: 0.0 },
    { z: 95, halfW: 60.0, topH: 55.0, botH: 42.0, centerY: 0, keelHeight: 7.0, pleatStrength: 0.12, jawGroove: 0.0, browBump: 0.0 },
    { z: 180, halfW: 47.0, topH: 44.0, botH: 34.0, centerY: -2, keelHeight: 5.8, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
    { z: 265, halfW: 34.0, topH: 34.0, botH: 26.0, centerY: -3, keelHeight: 4.5, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
    { z: 345, halfW: 22.0, topH: 24.0, botH: 19.0, centerY: -3, keelHeight: 3.2, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
    { z: 410, halfW: 13.5, topH: 14.5, botH: 12.0, centerY: -2, keelHeight: 2.0, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
    { z: 452, halfW: 6.5, topH: 6.2, botH: 5.5, centerY: -1, keelHeight: 0.6, pleatStrength: 0.0, jawGroove: 0.0, browBump: 0.0 },
  ];

  // Smoothly densify to 65 stations via Catmull-Rom interpolation for ultra-silky organic silhouette at 1,680m scale
  const denseStations: BodyStation[] = [];
  const subSteps = 4;
  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[Math.max(0, i - 1)];
    const s1 = stations[i];
    const s2 = stations[i + 1];
    const s3 = stations[Math.min(stations.length - 1, i + 2)];
    const steps = i === stations.length - 2 ? subSteps + 1 : subSteps;
    for (let k = 0; k < steps; k++) {
      const t = k / subSteps;
      const t2 = t * t;
      const t3 = t2 * t;
      const catmull = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b +
          (-a + c) * t +
          (2 * a - 5 * b + 4 * c - d) * t2 +
          (-a + 3 * b - 3 * c + d) * t3);
      denseStations.push({
        z: catmull(s0.z, s1.z, s2.z, s3.z),
        halfW: Math.max(1.5, catmull(s0.halfW, s1.halfW, s2.halfW, s3.halfW)),
        topH: Math.max(1.5, catmull(s0.topH, s1.topH, s2.topH, s3.topH)),
        botH: Math.max(1.5, catmull(s0.botH, s1.botH, s2.botH, s3.botH)),
        centerY: catmull(s0.centerY, s1.centerY, s2.centerY, s3.centerY),
        keelHeight: Math.max(0, catmull(s0.keelHeight, s1.keelHeight, s2.keelHeight, s3.keelHeight)),
        pleatStrength: clamp(catmull(s0.pleatStrength, s1.pleatStrength, s2.pleatStrength, s3.pleatStrength), 0, 1),
        jawGroove: clamp(catmull(s0.jawGroove, s1.jawGroove, s2.jawGroove, s3.jawGroove), 0, 1),
        browBump: clamp(catmull(s0.browBump, s1.browBump, s2.browBump, s3.browBump), 0, 1),
      });
    }
  }

  const radialSegs = 56;
  const ringVerts = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < denseStations.length; i++) {
    const st = denseStations[i];
    const v = i / (denseStations.length - 1);

    for (let j = 0; j < ringVerts; j++) {
      const u = j / radialSegs; // 0 = belly (-Y), 0.25 = port (-X), 0.5 = dorsal (+Y), 0.75 = starboard (+X), 1 = belly
      const theta = u * Math.PI * 2;
      const sx = -Math.sin(theta); // 0 at belly, -1 at port, 0 at dorsal, +1 at starboard
      const cy = -Math.cos(theta); // -1 at belly, 0 at flanks, +1 at dorsal

      // Broad vaulted upper back + rounded muscular whale belly
      let rx = sx * st.halfW;
      let ry = cy >= 0 ? Math.pow(cy, 0.86) * st.topH : -Math.pow(-cy, 0.92) * st.botH;

      // Sculpted dorsal ossified keel ridge along top spine (u ≈ 0.5)
      const dorsalMask = Math.exp(-Math.pow((u - 0.5) / 0.065, 2));
      ry += dorsalMask * st.keelHeight;

      // Twin armored orbital brow ridges flanking the dorsal cranium (u ≈ 0.36 & 0.64)
      if (st.browBump > 0.01) {
        const browL = Math.exp(-Math.pow((u - 0.37) / 0.052, 2));
        const browR = Math.exp(-Math.pow((u - 0.63) / 0.052, 2));
        const brow = (browL + browR) * st.browBump;
        ry += brow * 8.5;
        rx += Math.sign(sx) * brow * 5.2;
      }

      // Sculpted deep mouth-line crease separating massive upper rostrum & lower baleen jaw (u ≈ 0.22 & 0.78)
      if (st.jawGroove > 0.01) {
        const jawL = Math.exp(-Math.pow((u - 0.225) / 0.022, 2));
        const jawR = Math.exp(-Math.pow((u - 0.775) / 0.022, 2));
        const recess = (jawL + jawR) * st.jawGroove * 5.5;
        rx -= Math.sign(sx) * recess;
      }

      // 24 longitudinal baleen ventral throat pleats (u near 0 or 1 -> belly)
      if (st.pleatStrength > 0.01 && cy < -0.18) {
        const bellyWeight = smoothstep(-0.18, -0.58, cy) * st.pleatStrength;
        const pleat = Math.cos(theta * 24.0) * 2.1 * bellyWeight;
        ry += pleat * cy;
        rx += pleat * sx * 0.45;
      }

      positions.push(rx, st.centerY + ry, st.z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < denseStations.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, c, b, a, d, c);
    }
  }

  // Close rostrum nose cap & peduncle tail cap
  const addCap = (ringStart: number, zTip: number, yTip: number, flip: boolean) => {
    const centerIdx = positions.length / 3;
    positions.push(0, yTip, zTip);
    uvs.push(0.5, flip ? 0 : 1);
    for (let j = 0; j < radialSegs; j++) {
      if (flip) {
        indices.push(centerIdx, ringStart + j, ringStart + j + 1);
      } else {
        indices.push(centerIdx, ringStart + j + 1, ringStart + j);
      }
    }
  };
  addCap(0, -514, -6, true);
  addCap((denseStations.length - 1) * ringVerts, 458, -1, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates colossal curved celestial pectoral wing-fins ("翼若垂天之云", 390m half-span each = 780m full wingspan!)
 * with thick hydrofoil root, scalloped humpback-style leading-edge tubercles, sweeping ancient fin-lobe curve,
 * and graceful upturned celestial wingtip.
 */
function createKunWingFinGeometry(side: 1 | -1): THREE.BufferGeometry {
  interface WingStation {
    span: number;
    y: number;
    zLead: number;
    chord: number;
    thickness: number;
    twist: number;
  }

  const stations: WingStation[] = [
    { span: 56, y: -18, zLead: -205, chord: 225, thickness: 24.0, twist: 0.04 },
    { span: 96, y: -15, zLead: -190, chord: 215, thickness: 19.5, twist: 0.02 },
    { span: 148, y: -8, zLead: -162, chord: 192, thickness: 15.0, twist: -0.02 },
    { span: 204, y: 2, zLead: -124, chord: 162, thickness: 11.2, twist: -0.05 },
    { span: 258, y: 15, zLead: -78, chord: 130, thickness: 8.2, twist: -0.08 },
    { span: 312, y: 30, zLead: -24, chord: 96, thickness: 5.8, twist: -0.1 },
    { span: 356, y: 46, zLead: 34, chord: 62, thickness: 3.8, twist: -0.12 },
    { span: 386, y: 62, zLead: 88, chord: 30, thickness: 2.2, twist: -0.14 },
    { span: 398, y: 71, zLead: 120, chord: 8, thickness: 1.0, twist: -0.15 },
  ];

  // Densify spanwise for smooth curved tubercles & scalloped trailing edge
  const dense: WingStation[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const sub = 3;
    const count = i === stations.length - 2 ? sub + 1 : sub;
    for (let k = 0; k < count; k++) {
      const t = k / sub;
      const s = a.span + (b.span - a.span) * t;
      const frac = clamp((s - 56) / (398 - 56), 0, 1);
      // Humpback-leviathan leading-edge tubercles & scalloped trailing lobes
      const tubercle = Math.sin(frac * Math.PI * 10) * 6.5 * smoothstep(0.1, 0.35, frac) * (1 - frac * 0.7);
      const scallop = Math.sin(frac * Math.PI * 6) * 14.0 * smoothstep(0.15, 0.45, frac) * (1 - frac * 0.5);
      dense.push({
        span: s,
        y: a.y + (b.y - a.y) * t,
        zLead: a.zLead + (b.zLead - a.zLead) * t - tubercle,
        chord: Math.max(6, a.chord + (b.chord - a.chord) * t + scallop),
        thickness: a.thickness + (b.thickness - a.thickness) * t,
        twist: a.twist + (b.twist - a.twist) * t,
      });
    }
  }

  const profileSegs = 22;
  const ringVerts = profileSegs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < dense.length; i++) {
    const st = dense[i];
    const u = i / (dense.length - 1);
    const ct = Math.cos(st.twist);
    const stw = Math.sin(st.twist);

    for (let j = 0; j < ringVerts; j++) {
      const theta = (j / profileSegs) * Math.PI * 2;
      const cFrac = 0.5 * (1 + Math.cos(theta)); // 0 = LE, 1 = TE
      const upper = theta <= Math.PI;
      const yt =
        5 *
        (0.2969 * Math.sqrt(Math.max(cFrac, 0)) -
          0.126 * cFrac -
          0.3516 * cFrac * cFrac +
          0.2843 * Math.pow(cFrac, 3) -
          0.1036 * Math.pow(cFrac, 4));
      const camber = 0.045 * Math.sin(Math.PI * Math.pow(cFrac, 0.8));
      // Fin ray ribbing across aft half of wing
      const finRay = Math.sin(u * Math.PI * 18) * 0.09 * smoothstep(0.35, 0.85, cFrac);
      const localY = (camber + (upper ? yt + finRay : -yt * 0.72 - finRay * 0.5)) * st.thickness;
      const localZ = cFrac * st.chord;

      const zPiv = localZ - st.chord * 0.3;
      const rz = zPiv * ct - localY * stw + st.chord * 0.3;
      const ry = zPiv * stw + localY * ct;

      pos.push(st.span * side, st.y + ry, st.zLead + rz);
      uvs.push(u, cFrac);
    }
  }

  for (let i = 0; i < dense.length - 1; i++) {
    for (let j = 0; j < profileSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      if (side === 1) {
        idx.push(a, b, c, a, c, d);
      } else {
        idx.push(a, c, b, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates sweeping translucent celestial silk fin-veils trailing 270m behind each pectoral wing-fin
 * so the Kun trails luminous gossamer cloud-silks through the sky.
 */
function createKunWingVeilGeometry(side: 1 | -1): THREE.BufferGeometry {
  const spanSegs = 26;
  const chordSegs = 12;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= spanSegs; i++) {
    const u = i / spanSegs; // 0 = root, 1 = wingtip
    const spanX = (86 + u * 316) * side;
    const baseY = -12 + u * 80 + Math.sin(u * Math.PI) * 8;
    const baseZ = -20 + u * 155;
    // Gossamer veil sweeps longest around mid-outer wing and tapers gracefully to flowing ribbons
    const trailLen = (115 + Math.sin(u * Math.PI * 0.92) * 195) * (0.85 + 0.15 * Math.sin(u * Math.PI * 7));

    for (let j = 0; j <= chordSegs; j++) {
      const v = j / chordSegs; // 0 = wing trailing edge, 1 = gossamer silk tip
      const driftX = spanX + side * v * 28 * u;
      const driftY = baseY + Math.sin(v * Math.PI + u * 3.0) * 14 * v;
      const driftZ = baseZ + v * trailLen;
      pos.push(driftX, driftY, driftZ);
      uvs.push(u, v);
    }
  }

  const stride = chordSegs + 1;
  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < chordSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      if (side === 1) {
        idx.push(a, b, c, a, c, d);
      } else {
        idx.push(a, c, b, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates the monumental 360m-wide crescent whale-leviathan tail fluke (z = +380..+555m)
 * with sculpted medial notch, cambered hydrofoil blades, and sweeping tapered fluke tips.
 */
function createKunTailFlukeGeometry(side: 1 | -1): THREE.BufferGeometry {
  interface FlukeStation {
    span: number;
    y: number;
    zLead: number;
    chord: number;
    thickness: number;
  }
  const stations: FlukeStation[] = [
    { span: 4, y: -1, zLead: 392, chord: 72, thickness: 11.5 },
    { span: 28, y: 1, zLead: 396, chord: 96, thickness: 9.8 },
    { span: 68, y: 4, zLead: 416, chord: 108, thickness: 7.5 },
    { span: 116, y: 9, zLead: 452, chord: 94, thickness: 5.2 },
    { span: 158, y: 15, zLead: 498, chord: 64, thickness: 3.2 },
    { span: 184, y: 20, zLead: 540, chord: 24, thickness: 1.5 },
    { span: 192, y: 22, zLead: 560, chord: 6, thickness: 0.7 },
  ];

  const profileSegs = 18;
  const ringVerts = profileSegs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const u = i / (stations.length - 1);
    for (let j = 0; j < ringVerts; j++) {
      const theta = (j / profileSegs) * Math.PI * 2;
      const cFrac = 0.5 * (1 + Math.cos(theta));
      const sign = theta <= Math.PI ? 1 : -1;
      const yt =
        5 *
        (0.2969 * Math.sqrt(Math.max(cFrac, 0)) -
          0.126 * cFrac -
          0.3516 * cFrac * cFrac +
          0.2843 * Math.pow(cFrac, 3) -
          0.1036 * Math.pow(cFrac, 4));
      const x = st.span * side;
      const y = st.y + sign * yt * st.thickness;
      const z = st.zLead + cFrac * st.chord;
      pos.push(x, y, z);
      uvs.push(u, cFrac);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < profileSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      if (side === 1) {
        idx.push(a, b, c, a, c, d);
      } else {
        idx.push(a, c, b, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates sweeping silk tail streamers trailing 360m behind the crescent tail fluke.
 */
function createKunTailRibbonGeometry(side: 1 | -1): THREE.BufferGeometry {
  const segs = 24;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const v = i / segs;
    const z = 515 + v * 365;
    const xCenter = side * (128 + v * 52 + Math.sin(v * Math.PI * 1.6) * 24);
    const yCenter = 12 + Math.sin(v * Math.PI * 1.5) * 22;
    const halfWidth = (28 * (1 - v * 0.88) + 2.5) * Math.sin(Math.min(1, v * 5) * Math.PI * 0.5);

    pos.push(xCenter - side * halfWidth, yCenter - halfWidth * 0.25, z);
    uvs.push(0, v);
    pos.push(xCenter + side * halfWidth, yCenter + halfWidth * 0.25, z);
    uvs.push(1, v);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    idx.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a swept curved dorsal spine-fin / ossified ancient ridge plate.
 */
function createDorsalFinGeometry(height: number, length: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(length * 0.28, height * 0.72, length * 0.92, height);
  shape.quadraticCurveTo(length * 0.74, height * 0.42, length, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    steps: 2,
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.35,
    bevelSize: thickness * 0.3,
    bevelSegments: 2,
  });
  // Center thickness on X and align length along +Z, height along +Y
  geo.translate(0, 0, -thickness * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-resolution 2048x1024 procedural Ancient Sky Kun PBR textures:
 *  - Albedo (SRGB): abyssal pelagic ink-indigo dorsal hide, weathered jade-bronze mineral ridges,
 *    overlapping ancient scale striations, gill-slit shadows, and pale moonlit-ivory throat pleats
 *  - Bump (Linear): scale edges, deep baleen throat grooves, armored brow plates
 *  - Emissive (SRGB): subtle ancient celestial cyan-gold star-vein runes (星汉云纹) along flanks & gill rims
 */
function createKunHideTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const W = 2048;
  const H = 1024;

  const albedo = document.createElement('canvas');
  albedo.width = W;
  albedo.height = H;
  const ctx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = W;
  bump.height = H;
  const bctx = bump.getContext('2d')!;

  const emis = document.createElement('canvas');
  emis.width = W;
  emis.height = H;
  const ectx = emis.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = W;
  rough.height = H;
  const rctx = rough.getContext('2d')!;

  // Base countershading gradient across circumference (u=0/1 belly -> u=0.5 dorsal crown)
  const bodyGrad = ctx.createLinearGradient(0, 0, W, 0);
  bodyGrad.addColorStop(0.0, '#c2ced8'); // luminous ivory-pearl ventral belly
  bodyGrad.addColorStop(0.14, '#8da2b4');
  bodyGrad.addColorStop(0.24, '#36526b'); // slate-cerulean flank
  bodyGrad.addColorStop(0.38, '#1b3147'); // deep abyssal ocean-indigo
  bodyGrad.addColorStop(0.5, '#132234');  // ancient ink-indigo dorsal crown
  bodyGrad.addColorStop(0.62, '#1b3147');
  bodyGrad.addColorStop(0.76, '#36526b');
  bodyGrad.addColorStop(0.86, '#8da2b4');
  bodyGrad.addColorStop(1.0, '#c2ced8');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, W, H);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, W, H);

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, W, H);

  // Roughness: dorsal satin-wet (0.42), weathered bronze-mineral patches (0.72), belly (0.56)
  const roughGrad = rctx.createLinearGradient(0, 0, W, 0);
  roughGrad.addColorStop(0.0, '#969696');
  roughGrad.addColorStop(0.25, '#767676');
  roughGrad.addColorStop(0.5, '#646464');
  roughGrad.addColorStop(0.75, '#767676');
  roughGrad.addColorStop(1.0, '#969696');
  rctx.fillStyle = roughGrad;
  rctx.fillRect(0, 0, W, H);

  // Deterministic pseudo-random helper for ancient barnacle scars, mineral mottling & scales
  let seed = 42197;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Ancient dorsal jade-teal & weathered bronze-slate mottling patches (gives true kilometer-scale organic variation)
  for (let i = 0; i < 240; i++) {
    const u = 0.22 + rand() * 0.56;
    const v = 0.04 + rand() * 0.9;
    const rx = 22 + rand() * 88;
    const ry = 14 + rand() * 52;
    const x = u * W;
    const y = v * H;
    const isBronze = rand() < 0.26;
    const g = ctx.createRadialGradient(x, y, 2, x, y, Math.max(rx, ry));
    if (isBronze) {
      g.addColorStop(0, 'rgba(96, 114, 112, 0.28)');
      g.addColorStop(1, 'rgba(96, 114, 112, 0)');
    } else {
      g.addColorStop(0, 'rgba(42, 92, 116, 0.24)');
      g.addColorStop(1, 'rgba(20, 40, 60, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, (rand() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();

    // Slightly rougher weathered mineral crust on bumps
    rctx.fillStyle = 'rgba(185, 185, 185, 0.22)';
    rctx.beginPath();
    rctx.ellipse(x, y, rx * 0.6, ry * 0.6, 0, 0, Math.PI * 2);
    rctx.fill();
  }

  // Fine overlapping ancient mythic fish-dragon scales across dorsal & upper flank hide
  ctx.strokeStyle = 'rgba(140, 188, 212, 0.14)';
  ctx.lineWidth = 1.6;
  bctx.strokeStyle = 'rgba(218, 218, 218, 0.35)';
  bctx.lineWidth = 2.0;
  const scaleStepX = 28;
  const scaleStepY = 22;
  for (let row = 3; row < H / scaleStepY - 2; row++) {
    const y = row * scaleStepY;
    const rowOff = (row % 2) * (scaleStepX * 0.5);
    for (let x = W * 0.21; x < W * 0.79; x += scaleStepX) {
      const sx = x + rowOff;
      ctx.beginPath();
      ctx.arc(sx, y, 13, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();

      bctx.beginPath();
      bctx.arc(sx, y, 13, 0.18 * Math.PI, 0.82 * Math.PI);
      bctx.stroke();
    }
  }

  // Deeply sculpted ventral baleen throat pleats (24 longitudinal channels from chin to mid-belly)
  for (let k = 0; k < 24; k++) {
    const frac = k / 24;
    if (frac > 0.21 && frac < 0.79) continue;
    const x = frac * W;
    const g = ctx.createLinearGradient(x - 8, 0, x + 8, 0);
    g.addColorStop(0, 'rgba(30, 48, 66, 0)');
    g.addColorStop(0.5, 'rgba(28, 44, 62, 0.52)');
    g.addColorStop(1, 'rgba(30, 48, 66, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 8, H * 0.04, 16, H * 0.58);

    bctx.strokeStyle = '#383838';
    bctx.lineWidth = 5;
    bctx.beginPath();
    bctx.moveTo(x, H * 0.04);
    bctx.lineTo(x, H * 0.62);
    bctx.stroke();
  }

  // Colossal ancient gill-slit arcs on both flanks (5 massive curved gill clefts per side!)
  for (const sideU of [0.265, 0.735]) {
    const dir = sideU < 0.5 ? 1 : -1;
    for (let g = 0; g < 5; g++) {
      const gy = H * (0.24 + g * 0.036);
      const gx = sideU * W;
      ctx.strokeStyle = 'rgba(8, 16, 28, 0.82)';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gx - dir * 32, gy - 14);
      ctx.quadraticCurveTo(gx + dir * 24, gy, gx - dir * 20, gy + 16);
      ctx.stroke();

      bctx.strokeStyle = '#181818';
      bctx.lineWidth = 10;
      bctx.beginPath();
      bctx.moveTo(gx - dir * 32, gy - 14);
      bctx.quadraticCurveTo(gx + dir * 24, gy, gx - dir * 20, gy + 16);
      bctx.stroke();

      // Subtle inner cyan-gold mist-vent glow nestled inside gill chambers
      ectx.strokeStyle = '#6fe7ff';
      ectx.lineWidth = 4.5;
      ectx.beginPath();
      ctx.lineCap = 'round';
      ectx.moveTo(gx - dir * 26, gy - 10);
      ectx.quadraticCurveTo(gx + dir * 18, gy, gx - dir * 14, gy + 12);
      ectx.stroke();
    }
  }

  // Ancient celestial star-vein markings & cloud-scroll runes (星汉云纹) sweeping down both flanks
  for (const sideU of [0.33, 0.67]) {
    const baseX = sideU * W;
    const dir = sideU < 0.5 ? -1 : 1;

    // Flowing celestial meridian line
    ctx.strokeStyle = 'rgba(130, 212, 232, 0.42)';
    ctx.lineWidth = 5;
    ectx.strokeStyle = '#7adfff';
    ectx.lineWidth = 5;

    ctx.beginPath();
    ectx.beginPath();
    for (let s = 0; s <= 40; s++) {
      const t = s / 40;
      const y = H * (0.12 + t * 0.78);
      const wave = Math.sin(t * Math.PI * 5.0) * 26 * dir;
      if (s === 0) {
        ctx.moveTo(baseX + wave, y);
        ectx.moveTo(baseX + wave, y);
      } else {
        ctx.lineTo(baseX + wave, y);
        ectx.lineTo(baseX + wave, y);
      }
    }
    ctx.stroke();
    ectx.stroke();

    // Constellation nodes & ancient cloud-spiral glyphs along the flanks
    for (let n = 0; n < 18; n++) {
      const t = (n + 0.5) / 18;
      const y = H * (0.14 + t * 0.74);
      const x = baseX + Math.sin(t * Math.PI * 5.0) * 26 * dir + (n % 2 === 0 ? 18 : -16) * dir;
      const r = 4.5 + (n % 3) * 2.2;

      ctx.fillStyle = 'rgba(218, 240, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      const glow = ectx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      glow.addColorStop(0, n % 3 === 0 ? 'rgba(255, 224, 152, 0.95)' : 'rgba(118, 228, 255, 0.95)');
      glow.addColorStop(0.45, 'rgba(84, 198, 242, 0.35)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ectx.fillStyle = glow;
      ectx.beginPath();
      ectx.arc(x, y, r * 3.2, 0, Math.PI * 2);
      ectx.fill();
    }
  }

  // Pale weathered ancient cloud-barnacle ridges along the dorsal crown & snout
  for (let i = 0; i < 65; i++) {
    const x = (0.44 + rand() * 0.12) * W;
    const y = (0.04 + rand() * 0.78) * H;
    const r = 4 + rand() * 14;
    ctx.fillStyle = 'rgba(182, 198, 206, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.7, r * 1.4, (rand() - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();

    bctx.fillStyle = 'rgba(240, 240, 240, 0.45)';
    bctx.beginPath();
    bctx.ellipse(x, y, r * 0.65, r * 1.25, 0, 0, Math.PI * 2);
    bctx.fill();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.anisotropy = maxAniso;

  const emissiveMap = new THREE.CanvasTexture(emis);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.anisotropy = maxAniso;

  return { map, bumpMap, emissiveMap, roughnessMap };
}

/**
 * Generates procedural gossamer celestial silk-veil texture with delicate iridescent fin-rays & feathered edges.
 */
function createSilkVeilTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = wing edge root, 1 = feathered trailing tip
    const alongFade = smoothstep(0.0, 0.08, v) * Math.pow(1 - v, 1.35);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const edgeFade = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.92, u);
      const ray = 0.65 + 0.35 * Math.pow(0.5 + 0.5 * Math.sin(u * Math.PI * 26.0 + v * 4.5), 2);
      const shimmer = 0.8 + 0.2 * Math.sin(u * 18.0 - v * 22.0);
      // Graceful cyan-pearl transitioning to pale golden cloud-silk at trailing tips
      const r = Math.round(clamp((162 + v * 86) * shimmer, 0, 255));
      const g = Math.round(clamp((218 + v * 24) * shimmer, 0, 255));
      const b = Math.round(clamp((238 - v * 36) * shimmer, 0, 255));
      const a = Math.round(clamp(alongFade * edgeFade * ray * 215, 0, 255));
      const idx = (y * w + x) * 4;
      d[idx] = r;
      d[idx + 1] = g;
      d[idx + 2] = b;
      d[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Generates soft volumetric cloud-shroud wisp texture for billowing mist peeling off the Kun's back & wingtips.
 */
function createCloudShroudTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const dist = Math.hypot(nx * 0.9, ny * 1.15);
      const base = Math.max(0, 1 - dist);
      const billow =
        0.72 +
        0.18 * Math.sin(nx * 7.2 + ny * 4.4) +
        0.1 * Math.cos(nx * 13.5 - ny * 11.2);
      const alpha = clamp(Math.pow(base, 1.85) * billow, 0, 1);
      const idx = (y * size + x) * 4;
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
      d[idx + 3] = Math.round(alpha * 195);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Injects unified GPU vertex swimming undulation + slow 10-second pectoral wing-beat +
 * kilometer-scale atmospheric aerial perspective & cloud-deck immersion haze into any Three.js PBR material!
 */
function enhanceKunMaterial(
  mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  uniforms: KunShaderUniforms,
  options: { isVeil?: boolean; isCloudShroud?: boolean; wingFlexBoost?: number } = {},
) {
  mat.fog = false; // Replace 3.2km aircraft fog with true 10km kilometer-scale aerial perspective!
  const isVeil = options.isVeil ? '1.0' : '0.0';
  const isCloudShroud = options.isCloudShroud ? '1.0' : '0.0';
  const wingBoost = (options.wingFlexBoost ?? 1.0).toFixed(2);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSwimPhase = uniforms.uSwimPhase;
    shader.uniforms.uBreachArch = uniforms.uBreachArch;
    shader.uniforms.uElapsed = uniforms.uElapsed;
    shader.uniforms.uAerialColor = uniforms.uAerialColor;
    shader.uniforms.uCloudVeilColor = uniforms.uCloudVeilColor;
    shader.uniforms.uAerialDensity = uniforms.uAerialDensity;
    shader.uniforms.uVisibility = uniforms.uVisibility;
    shader.uniforms.uCloudDeckRelY = uniforms.uCloudDeckRelY;
    shader.uniforms.uSunDirView = uniforms.uSunDirView;

    shader.vertexShader =
      `
      uniform float uSwimPhase;
      uniform float uBreachArch;
      uniform float uElapsed;
      varying float vKunViewDist;
      varying float vKunLocalY;
      varying float vKunBodyFrac;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      // Normalized longitudinal coordinate along 1,050m body (0 = snout z=-510, 1 = tail tip z=+550)
      float kunZFrac = clamp((transformed.z + 510.0) / 1060.0, 0.0, 1.25);
      vKunBodyFrac = kunZFrac;

      // 1. Authentic Whale Dorso-Ventral (Vertical Up-Down) Traveling Spinal & Caudal-Fluke Wave:
      // Unlike fish (side-to-side), whales drive powerfully vertically with their horizontal tail fluke!
      float headNodY = -sin(uSwimPhase + 0.45) * 11.0 * (1.0 - smoothstep(0.0, 0.28, kunZFrac));
      float tailWaveEnv = pow(clamp(kunZFrac, 0.0, 1.38), 1.65);
      float spineWaveY = sin(uSwimPhase - kunZFrac * 3.85) * tailWaveEnv * 64.0 + headNodY;
      // Subtle whale spinal arch along the breach arc (bows gracefully over the crest & dive!)
      float bodyCenter = kunZFrac - 0.48;
      float breachBendY = -uBreachArch * (bodyCenter * bodyCenter - 0.18) * 58.0;
      // Minimal lateral sway (cetacean stability)
      float spineWaveX = cos(uSwimPhase * 0.5 - kunZFrac * 2.2) * pow(clamp(kunZFrac, 0.0, 1.2), 2.1) * 4.5;

      // 2. Weighty Whale Pectoral Flipper Rowing Stroke (vertical lift + fore-aft hydrofoil sweepback)
      float absX = abs(transformed.x);
      float wingSpan = clamp((absX - 62.0) / 335.0, 0.0, 1.25);
      float wingStrokeY = pow(wingSpan, 1.36) * 84.0 * ${wingBoost} * sin(uSwimPhase * 0.92 - wingSpan * 1.45);
      float wingSweepZ = pow(wingSpan, 1.25) * 26.0 * ${wingBoost} * cos(uSwimPhase * 0.92 - wingSpan * 1.25);

      // 3. Delicate wind-silk ripple on translucent fin-veils & whiskers
      float veilRipple = ${isVeil} * (
        sin(uElapsed * 2.1 - transformed.z * 0.025 + absX * 0.02) * 10.5 +
        cos(uElapsed * 1.4 + transformed.z * 0.015) * 5.5
      ) * clamp(wingSpan + max(0.0, kunZFrac - 0.85), 0.15, 1.0);

      transformed.y += spineWaveY + breachBendY + wingStrokeY + veilRipple;
      transformed.z += wingSweepZ;
      transformed.x += spineWaveX;
      vKunLocalY = transformed.y;
      `,
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      #include <project_vertex>
      vKunViewDist = length(mvPosition.xyz);
      `,
    );

    shader.fragmentShader =
      `
      uniform vec3 uAerialColor;
      uniform vec3 uCloudVeilColor;
      uniform float uAerialDensity;
      uniform float uVisibility;
      uniform float uCloudDeckRelY;
      uniform vec3 uSunDirView;
      varying float vKunViewDist;
      varying float vKunLocalY;
      varying float vKunBodyFrac;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `
      // High-altitude kilometer-scale Rayleigh/Mie aerial perspective calibrated for the 16.8 km Sky Kun:
      float aerialFactor = 1.0 - exp(-max(0.0, vKunViewDist - 1350.0) * uAerialDensity);
      aerialFactor = clamp(aerialFactor, 0.0, 0.54);

      // Subtle cloud-sea immersion mist kissing only the lowest ventral belly where it breaches the cloud deck
      float bellyMist = smoothstep(-20.0, -110.0, vKunLocalY - uCloudDeckRelY) * 0.22;
      vec3 hazeColor = mix(uAerialColor, uCloudVeilColor, clamp(bellyMist * 1.3 + ${isCloudShroud} * 0.65, 0.0, 1.0));

      gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, clamp(aerialFactor + bellyMist * 0.45, 0.0, 0.60));
      ${options.isVeil || options.isCloudShroud ? 'gl_FragColor.a *= clamp(uVisibility, 0.0, 1.0);' : 'gl_FragColor.a = 1.0;'}
      `,
    );
  };
  mat.customProgramCacheKey = () => `kun-megalith-v3-${isVeil}-${isCloudShroud}-${wingBoost}`;
}

/**
 * High-Precision Colossal Ancient Sky Kun (沧溟巨鲲 · 1,050m long, 780m wingspan)
 * Mounted directly inside the shared Three.js sky scene so 63m airliners & the 1km leviathan
 * share exact 1:1 physical proportions, PBR solar lighting, and hardware depth sorting!
 */
export class KunEntity {
  public readonly root: THREE.Group;
  private encounter: KunEncounterState;
  private uniforms: KunShaderUniforms;

  // Materials for live solar / twilight / storm adaptation
  private hideMat: THREE.MeshPhysicalMaterial;
  private eyeGlowMat: THREE.MeshBasicMaterial;
  private veilMat: THREE.MeshBasicMaterial;
  private shroudMat: THREE.MeshBasicMaterial;

  // Scale-cue circling sky-swallows (36 tiny 4-6m birds orbiting the 1,050m leviathan!)
  private birdFlock: THREE.InstancedMesh;
  private birdParams: { angle: number; speed: number; radiusX: number; radiusZ: number; yOff: number; zCenter: number; scale: number }[] = [];

  // Disposables
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private elapsed = 0;

  constructor(maxAniso: number) {
    this.root = new THREE.Group();
    this.root.visible = false;
    this.encounter = createInitialKunEncounter();

    this.uniforms = {
      uSwimPhase: { value: 0 },
      uBreachArch: { value: 0 },
      uElapsed: { value: 0 },
      uAerialColor: { value: new THREE.Color(0x88b4dc) },
      uCloudVeilColor: { value: new THREE.Color(0xffe6cc) },
      uAerialDensity: { value: 0.00014 },
      uVisibility: { value: 1.0 },
      uCloudDeckRelY: { value: -45.0 },
      uSunDirView: { value: new THREE.Vector3(0.4, 0.5, -0.7) },
    };

    const hideTex = createKunHideTextures(maxAniso);
    const veilTex = createSilkVeilTexture(maxAniso);
    const shroudTex = createCloudShroudTexture();
    this.textures.push(
      hideTex.map,
      hideTex.bumpMap,
      hideTex.emissiveMap,
      hideTex.roughnessMap,
      veilTex,
      shroudTex,
    );

    // 1. Primary sculpted abyssal-obsidian & jade-indigo ancient hide PBR material (100% solid opaque!)
    this.hideMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xdbe7f2,
        map: hideTex.map,
        bumpMap: hideTex.bumpMap,
        bumpScale: 5.6,
        roughnessMap: hideTex.roughnessMap,
        roughness: 0.44,
        metalness: 0.2,
        clearcoat: 0.52,
        clearcoatRoughness: 0.24,
        iridescence: 0.24,
        iridescenceIOR: 1.42,
        emissive: 0x6ce8ff,
        emissiveMap: hideTex.emissiveMap,
        emissiveIntensity: 0.78,
        transparent: false,
      }),
    );
    enhanceKunMaterial(this.hideMat, this.uniforms, { wingFlexBoost: 1.0 });

    // 2. Ancient weathered obsidian-bronze bone material (horns, dorsal spine-crests, leading ribs)
    const boneMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1a2836,
        roughness: 0.28,
        metalness: 0.52,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
        emissive: 0x1a4a5e,
        emissiveIntensity: 0.34,
        transparent: false,
      }),
    );
    enhanceKunMaterial(boneMat, this.uniforms, { wingFlexBoost: 0.95 });

    // 3. Whisker-barbel celestial jade-gold material
    const whiskerMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xaad4e8,
        roughness: 0.25,
        metalness: 0.35,
        emissive: 0x62d2f5,
        emissiveIntensity: 0.55,
        transparent: false,
      }),
    );
    enhanceKunMaterial(whiskerMat, this.uniforms, { wingFlexBoost: 0.5 });

    // 4. Translucent gossamer celestial fin-veil silk material
    this.veilMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x9ce2ff,
        map: veilTex,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    enhanceKunMaterial(this.veilMat, this.uniforms, { isVeil: true, wingFlexBoost: 1.15 });

    // 5. Glowing ancient amber-gold eye material
    this.eyeGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffc852,
        transparent: false,
      }),
    );
    enhanceKunMaterial(this.eyeGlowMat, this.uniforms);

    const pupilMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x050910,
        roughness: 0.08,
        metalness: 0.2,
        transparent: false,
      }),
    );
    enhanceKunMaterial(pupilMat, this.uniforms);

    // 6. Subtle volumetric wingtip vortex mist ribbons (strictly trailing wingtips & lower belly, never obscuring torso!)
    this.shroudMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe6f0fa,
        map: shroudTex,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    enhanceKunMaterial(this.shroudMat, this.uniforms, { isCloudShroud: true, wingFlexBoost: 1.08 });

    // ---- ASSEMBLE COMPOSITE MULTI-PART 1,050m COLOSSAL SKY KUN ----

    // Part A: Primary 48-station sculpted leviathan hull
    const bodyMesh = new THREE.Mesh(this.trackGeo(createKunBodyGeometry()), this.hideMat);
    bodyMesh.frustumCulled = false;
    this.root.add(bodyMesh);

    // Part B: Colossal Sweeping Celestial Pectoral Wing-Fins (780m full wingspan!) + Silk Fin-Veils
    for (const side of [-1, 1] as const) {
      const wingMesh = new THREE.Mesh(this.trackGeo(createKunWingFinGeometry(side)), this.hideMat);
      wingMesh.frustumCulled = false;
      this.root.add(wingMesh);

      const veilMesh = new THREE.Mesh(this.trackGeo(createKunWingVeilGeometry(side)), this.veilMat);
      veilMesh.frustumCulled = false;
      veilMesh.renderOrder = 2;
      this.root.add(veilMesh);

      // Sweeping secondary pelvic stabilizer fins near aft torso
      const pelvicFin = new THREE.Mesh(
        this.trackGeo(createDorsalFinGeometry(34, 115, 6.5)),
        this.hideMat,
      );
      pelvicFin.position.set(side * 44, -28, 86);
      pelvicFin.rotation.z = -side * 1.15;
      pelvicFin.rotation.y = side * 0.22;
      pelvicFin.frustumCulled = false;
      this.root.add(pelvicFin);
    }

    // Part C: Monumental 360m Crescent Tail Fluke + Trailing Silk Ribbon-Tails
    for (const side of [-1, 1] as const) {
      const flukeMesh = new THREE.Mesh(this.trackGeo(createKunTailFlukeGeometry(side)), this.hideMat);
      flukeMesh.frustumCulled = false;
      this.root.add(flukeMesh);

      const ribbonMesh = new THREE.Mesh(this.trackGeo(createKunTailRibbonGeometry(side)), this.veilMat);
      ribbonMesh.frustumCulled = false;
      ribbonMesh.renderOrder = 2;
      this.root.add(ribbonMesh);
    }

    // Part D: 16 Sculpted Sweeping Dorsal Spine-Fins / Ancient Bony Crest Plates along the spine
    const dorsalSpecs: { z: number; y: number; h: number; len: number; t: number }[] = [
      { z: -345, y: 61, h: 32, len: 58, t: 5.0 },
      { z: -295, y: 68, h: 46, len: 74, t: 5.8 },
      { z: -238, y: 73, h: 56, len: 86, t: 6.4 },
      { z: -175, y: 75, h: 60, len: 92, t: 6.4 },
      { z: -110, y: 73, h: 54, len: 86, t: 5.8 },
      { z: -45, y: 69, h: 48, len: 80, t: 5.2 },
      { z: 20, y: 63, h: 42, len: 74, t: 4.8 },
      { z: 85, y: 55, h: 36, len: 68, t: 4.4 },
      { z: 148, y: 47, h: 31, len: 62, t: 4.0 },
      { z: 208, y: 39, h: 27, len: 55, t: 3.6 },
      { z: 265, y: 31, h: 23, len: 48, t: 3.2 },
      { z: 318, y: 24, h: 19, len: 42, t: 2.8 },
      { z: 365, y: 17, h: 15, len: 36, t: 2.4 },
    ];
    for (const sp of dorsalSpecs) {
      const fin = new THREE.Mesh(
        this.trackGeo(createDorsalFinGeometry(sp.h, sp.len, sp.t)),
        boneMat,
      );
      fin.position.set(0, sp.y - 4, sp.z);
      fin.frustumCulled = false;
      this.root.add(fin);
    }

    // Continuous translucent celestial dorsal sail webbing spanning between the 13 bony dorsal spine-crests
    {
      const sailPos: number[] = [];
      const sailUvs: number[] = [];
      const sailIdx: number[] = [];
      for (let i = 0; i < dorsalSpecs.length; i++) {
        const sp = dorsalSpecs[i];
        const u = i / (dorsalSpecs.length - 1);
        sailPos.push(0, sp.y - 5, sp.z);
        sailUvs.push(u, 0);
        sailPos.push(0, sp.y + sp.h * 0.72, sp.z + sp.len * 0.28);
        sailUvs.push(u, 1);
      }
      for (let i = 0; i < dorsalSpecs.length - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = (i + 1) * 2;
        const d = c + 1;
        sailIdx.push(a, c, b, b, c, d);
      }
      const sailGeo = this.trackGeo(new THREE.BufferGeometry());
      sailGeo.setAttribute('position', new THREE.Float32BufferAttribute(sailPos, 3));
      sailGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sailUvs, 2));
      sailGeo.setIndex(sailIdx);
      sailGeo.computeVertexNormals();
      const sailMesh = new THREE.Mesh(sailGeo, this.veilMat);
      sailMesh.frustumCulled = false;
      sailMesh.renderOrder = 2;
      this.root.add(sailMesh);
    }

    // Part D2: Physical 3D Sculpted Opercular Gill-Slit Arches + Wing Leading-Edge Spurs & Fin-Ray Ribs
    const gillGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x70ecff,
        transparent: true,
        opacity: 0.72,
      }),
    );
    enhanceKunMaterial(gillGlowMat, this.uniforms);

    const ribGeo = this.trackGeo(new THREE.CylinderGeometry(1.15, 2.6, 1.0, 7));
    ribGeo.rotateZ(Math.PI * 0.5);
    const spurGeo = this.trackGeo(new THREE.ConeGeometry(4.2, 22, 6));

    for (const side of [-1, 1] as const) {
      // 5 pairs of sculpted curved opercular gill-arch plates with inner bioluminescent mist slits
      for (let g = 0; g < 5; g++) {
        const gz = -275 + g * 24;
        const archCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * (79 - g * 0.6), 24 - g * 1.4, gz - 7),
          new THREE.Vector3(side * (85 - g * 0.5), 0, gz + 2),
          new THREE.Vector3(side * (76 - g * 0.8), -26 + g * 1.2, gz - 5),
        ]);
        const archGeo = this.trackGeo(new THREE.TubeGeometry(archCurve, 12, 2.6 - g * 0.16, 7, false));
        const archMesh = new THREE.Mesh(archGeo, boneMat);
        archMesh.frustumCulled = false;
        this.root.add(archMesh);

        const glowGeo = this.trackGeo(new THREE.TubeGeometry(archCurve, 10, 1.25, 6, false));
        const glowMesh = new THREE.Mesh(glowGeo, gillGlowMat);
        glowMesh.position.set(-side * 1.4, 0, -2.5);
        glowMesh.frustumCulled = false;
        this.root.add(glowMesh);
      }

      // 8 sculpted radiating structural fin-ray ribs & 5 armored leading-edge bone spurs along each 630m wing-fin!
      for (let r = 0; r < 8; r++) {
        const f = (r + 0.5) / 8;
        const spanMid = 86 + f * 265;
        const yMid = -12 + f * 58;
        const zLead = -192 + f * 245;
        const chord = 205 * (1 - f * 0.78);
        const rib = new THREE.Mesh(ribGeo, boneMat);
        rib.position.set(side * spanMid, yMid + 5.5 - f * 2.5, zLead + chord * 0.42);
        rib.scale.set(chord * 0.72, 1.15 - f * 0.4, 1.15 - f * 0.4);
        rib.rotation.y = side * (-0.52 - f * 0.25);
        rib.rotation.z = side * (0.14 + f * 0.14);
        rib.frustumCulled = false;
        this.root.add(rib);
      }
      for (let sp = 0; sp < 5; sp++) {
        const f = 0.14 + sp * 0.17;
        const spur = new THREE.Mesh(spurGeo, boneMat);
        spur.position.set(side * (76 + f * 280), -11 + f * 62, -196 + f * 255);
        spur.rotation.x = -Math.PI * 0.36;
        spur.rotation.z = -side * 0.58;
        const sc = 1.15 - sp * 0.14;
        spur.scale.setScalar(sc);
        spur.frustumCulled = false;
        this.root.add(spur);
      }
    }

    // Part E: Twin Branched Ancient Celestial Antler-Horns + 4 Pairs of Flowing Whisker-Barbels (长须)
    const corneaMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.04,
        metalness: 0.0,
        transparent: true,
        opacity: 0.34,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        depthWrite: false,
      }),
    );
    enhanceKunMaterial(corneaMat, this.uniforms);

    for (const side of [-1, 1] as const) {
      // Sweeping obsidian-bronze primary crown horn-antlers curving heroically back from the vaulted brow
      const hornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 34, 48, -360),
        new THREE.Vector3(side * 60, 78, -300),
        new THREE.Vector3(side * 82, 98, -218),
        new THREE.Vector3(side * 94, 88, -132),
      ]);
      const hornGeo = this.trackGeo(new THREE.TubeGeometry(hornCurve, 24, 6.6, 12, false));
      const hPos = hornGeo.attributes.position;
      for (let i = 0; i < hPos.count; i++) {
        const ringIdx = Math.floor(i / 13);
        const t = clamp(ringIdx / 24, 0, 1);
        const center = hornCurve.getPoint(t);
        const scale = Math.pow(1 - t, 0.72) * 0.92 + 0.08;
        hPos.setXYZ(
          i,
          center.x + (hPos.getX(i) - center.x) * scale,
          center.y + (hPos.getY(i) - center.y) * scale,
          center.z + (hPos.getZ(i) - center.z) * scale,
        );
      }
      hornGeo.computeVertexNormals();
      const hornMesh = new THREE.Mesh(hornGeo, boneMat);
      hornMesh.frustumCulled = false;
      this.root.add(hornMesh);

      // Secondary upper branched ancient antler tine curving gracefully skyward
      const tineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 62, 79, -292),
        new THREE.Vector3(side * 76, 110, -258),
        new THREE.Vector3(side * 84, 130, -214),
      ]);
      const tineGeo = this.trackGeo(new THREE.TubeGeometry(tineCurve, 14, 3.6, 9, false));
      const tPos = tineGeo.attributes.position;
      for (let i = 0; i < tPos.count; i++) {
        const ringIdx = Math.floor(i / 10);
        const t = clamp(ringIdx / 14, 0, 1);
        const center = tineCurve.getPoint(t);
        const scale = Math.pow(1 - t, 0.75) * 0.88 + 0.12;
        tPos.setXYZ(
          i,
          center.x + (tPos.getX(i) - center.x) * scale,
          center.y + (tPos.getY(i) - center.y) * scale,
          center.z + (tPos.getZ(i) - center.z) * scale,
        );
      }
      tineGeo.computeVertexNormals();
      const tineMesh = new THREE.Mesh(tineGeo, boneMat);
      tineMesh.frustumCulled = false;
      this.root.add(tineMesh);

      // Primary long flowing snout whisker-barbel (rippling gracefully in the wind!)
      const whiskerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 38, -8, -462),
        new THREE.Vector3(side * 88, -26, -380),
        new THREE.Vector3(side * 126, -12, -275),
        new THREE.Vector3(side * 142, 14, -172),
      ]);
      const wGeo = this.trackGeo(new THREE.TubeGeometry(whiskerCurve, 24, 2.8, 8, false));
      const wPos = wGeo.attributes.position;
      for (let i = 0; i < wPos.count; i++) {
        const ringIdx = Math.floor(i / 9);
        const t = clamp(ringIdx / 24, 0, 1);
        const center = whiskerCurve.getPoint(t);
        const scale = Math.pow(1 - t, 0.65) * 0.88 + 0.12;
        wPos.setXYZ(
          i,
          center.x + (wPos.getX(i) - center.x) * scale,
          center.y + (wPos.getY(i) - center.y) * scale,
          center.z + (wPos.getZ(i) - center.z) * scale,
        );
      }
      wGeo.computeVertexNormals();
      const wMesh = new THREE.Mesh(wGeo, whiskerMat);
      wMesh.frustumCulled = false;
      this.root.add(wMesh);

      // Secondary lower jaw streamer-barbel
      const whisker2Curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 54, -22, -412),
        new THREE.Vector3(side * 96, -44, -330),
        new THREE.Vector3(side * 116, -34, -242),
      ]);
      const w2Geo = this.trackGeo(new THREE.TubeGeometry(whisker2Curve, 16, 1.9, 7, false));
      const w2Mesh = new THREE.Mesh(w2Geo, whiskerMat);
      w2Mesh.frustumCulled = false;
      this.root.add(w2Mesh);

      // Multi-layered Glowing Ancient Amber-Gold Eye (23m diameter at 1.6x!) + Armored Orbital Collar + Cornea Dome
      const orbitalRing = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(8.6, 1.9, 10, 20)), boneMat);
      orbitalRing.position.set(side * 71.2, 16.5, -356);
      orbitalRing.rotation.y = side * (Math.PI * 0.5);
      orbitalRing.scale.set(1.16, 0.74, 0.58);
      orbitalRing.frustumCulled = false;
      this.root.add(orbitalRing);

      const eyeOuter = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(7.2, 20, 14)), this.eyeGlowMat);
      eyeOuter.position.set(side * 71.8, 16.5, -356);
      eyeOuter.scale.set(0.42, 0.70, 1.12);
      eyeOuter.frustumCulled = false;
      this.root.add(eyeOuter);

      const eyePupil = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(4.1, 14, 12)), pupilMat);
      eyePupil.position.set(side * 73.6, 16.5, -356);
      eyePupil.scale.set(0.28, 0.74, 0.58);
      eyePupil.frustumCulled = false;
      this.root.add(eyePupil);

      corneaMat.color.setHex(0xffe0a0);
      corneaMat.opacity = 0.14;
      const eyeCornea = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(7.5, 18, 14)), corneaMat);
      eyeCornea.position.set(side * 72.1, 16.5, -356);
      eyeCornea.scale.set(0.45, 0.72, 1.15);
      eyeCornea.frustumCulled = false;
      this.root.add(eyeCornea);
    }

    // Part F: Subtle Volumetric Wingtip Vortex & Ventral Cloud-Wake Mist Plumes (never covering dorsal silhouette!)
    const shroudGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const shroudPlacements: { pos: [number, number, number]; scale: [number, number]; rot: [number, number, number] }[] = [
      // Wingtip vortex mist plumes streaming cleanly behind the colossal wingtips
      { pos: [-372, 58, 165], scale: [140, 260], rot: [-Math.PI / 2 + 0.14, 0, 0.22] },
      { pos: [372, 58, 165], scale: [140, 260], rot: [-Math.PI / 2 + 0.14, 0, -0.22] },
      // Lower ventral belly cloud-wake wisps
      { pos: [0, -78, -80], scale: [240, 340], rot: [-Math.PI / 2, 0, 0] },
      { pos: [0, -68, 180], scale: [220, 320], rot: [-Math.PI / 2, 0, 0] },
    ];
    for (const sp of shroudPlacements) {
      const m = new THREE.Mesh(shroudGeo, this.shroudMat);
      m.position.set(sp.pos[0], sp.pos[1], sp.pos[2]);
      m.scale.set(sp.scale[0], sp.scale[1], 1);
      m.rotation.set(sp.rot[0], sp.rot[1], sp.rot[2]);
      m.frustumCulled = false;
      m.renderOrder = 3;
      this.root.add(m);
    }

    // Part G: Scale-Cue Circling High-Altitude Sky-Birds (60 tiny silhouettes orbiting the 1,680m Kun for overwhelming scale!)
    const birdGeo = this.trackGeo(new THREE.BufferGeometry());
    const birdVerts = new Float32Array([
      0, 0, -2.0,   -3.2, 0.5, 0.8,   0, 0.2, 0.5,
      0, 0, -2.0,    0, 0.2, 0.5,     3.2, 0.5, 0.8,
      0, 0.2, 0.5,  -0.7, 0, 2.2,     0.7, 0, 2.2,
    ]);
    birdGeo.setAttribute('position', new THREE.BufferAttribute(birdVerts, 3));
    birdGeo.computeVertexNormals();
    const birdMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe6eef6,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
      }),
    );
    enhanceKunMaterial(birdMat, this.uniforms);

    const birdCount = 60;
    this.birdFlock = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
    this.birdFlock.frustumCulled = false;
    for (let i = 0; i < birdCount; i++) {
      const cluster = i % 3; // 0 = brow/head, 1 = port wingtip, 2 = starboard wingtip
      this.birdParams.push({
        angle: (i / birdCount) * Math.PI * 2 * 4,
        speed: 0.19 + (i % 5) * 0.05,
        radiusX: cluster === 0 ? 118 + (i % 7) * 18 : 88 + (i % 6) * 20,
        radiusZ: cluster === 0 ? 145 + (i % 5) * 24 : 112 + (i % 5) * 22,
        yOff: cluster === 0 ? 78 + (i % 6) * 14 : 58 + (i % 5) * 18,
        zCenter: cluster === 0 ? -310 : -20,
        scale: 0.58 + (i % 4) * 0.18, // Kept realistically small relative to the 1.6x upscaled Kun!
      });
    }
    this.root.add(this.birdFlock);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  public getEncounter(): KunEncounterState {
    return this.encounter;
  }

  /** Summon the colossal 16.8km Sky Kun immediately sailing high in the upper sky above all mountains! */
  public triggerImmediateSighting(
    flight: FlightState,
    basis: CameraBasis,
    localTerrainM = 0,
    terrainHeightAt?: (x: number, z: number) => number,
  ) {
    this.encounter = spawnKunEncounter(
      flight,
      basis,
      this.encounter.encounterId,
      Math.random,
      true,
      localTerrainM,
      terrainHeightAt,
    );
  }

  public update(
    dt: number,
    flight: FlightState,
    basis: CameraBasis,
    tan: [number, number],
    cel: CelestialState,
    belowDeck: number,
    enabled: boolean,
    paused = false,
    chasing = false,
    localTerrainM = 0,
    cloudBaseM = 1350,
    terrainHeightAt?: (x: number, z: number) => number,
  ): KunRenderResult {
    const empty: KunRenderResult = {
      active: false,
      distanceM: 0,
      visible: false,
      screenX: 0.5,
      screenY: 0.5,
      edgeAngleDeg: 0,
    };

    if (!enabled) {
      this.root.visible = false;
      return empty;
    }

    if (!paused) {
      this.elapsed += dt;
    }

    this.encounter = stepKunEncounter(
      this.encounter,
      flight,
      basis,
      dt,
      Math.random,
      paused,
      chasing,
      localTerrainM,
      terrainHeightAt,
    );

    if (!this.encounter.active || this.encounter.visibilityAlpha <= 0.01) {
      this.root.visible = false;
      return empty;
    }

    const view = computeKunViewTransform(this.encounter, flight, basis, tan);

    if (!view.inView) {
      this.root.visible = false;
      return {
        active: true,
        distanceM: view.distanceM,
        visible: false,
        screenX: view.indicator.screenX,
        screenY: view.indicator.screenY,
        edgeAngleDeg: view.indicator.edgeAngleDeg,
      };
    }

    this.root.visible = true;
    this.root.position.set(view.viewPos[0], view.viewPos[1], view.viewPos[2]);

    _kBasisZ.set(-view.viewFwd[0], -view.viewFwd[1], -view.viewFwd[2]).normalize();
    _kBasisY.set(view.viewUp[0], view.viewUp[1], view.viewUp[2]).normalize();
    _kBasisX.crossVectors(_kBasisY, _kBasisZ);
    if (_kBasisX.lengthSq() < 1e-6) {
      _kBasisX.set(1, 0, 0);
    } else {
      _kBasisX.normalize();
    }
    _kBasisY.crossVectors(_kBasisZ, _kBasisX).normalize();
    _kMat4.makeBasis(_kBasisX, _kBasisY, _kBasisZ);
    this.root.quaternion.setFromRotationMatrix(_kMat4);
    this.root.scale.setScalar(KUN_RENDER_SCALE);

    // Sync GPU whale dorso-ventral swimming wave, breach spinal arch, and 16.8km atmospheric haze
    this.uniforms.uSwimPhase.value = this.encounter.swimPhase;
    this.uniforms.uBreachArch.value = this.encounter.breachArch;
    this.uniforms.uElapsed.value = this.elapsed;
    this.uniforms.uVisibility.value = this.encounter.visibilityAlpha;
    // Cloud deck mist gently rises higher around the Kun when breaching near the local cloud deck
    const cloudTopApprox = cloudBaseM + 2100;
    this.uniforms.uCloudDeckRelY.value = clamp((cloudTopApprox - this.encounter.wy) / KUN_RENDER_SCALE, -140, 85);

    const sunView = worldVecToThreeView(cel.lightDir, basis);
    this.uniforms.uSunDirView.value.set(sunView[0], sunView[1], sunView[2]).normalize();

    const sunHigh = smoothstep(-0.04, 0.34, cel.sunEl);
    const sunsetWarmth = (1 - sunHigh) * (1 - cel.night);
    const overcastAtten = 1 - belowDeck * 0.45;

    if (cel.night > 0.5) {
      this.uniforms.uAerialColor.value.setRGB(0.04, 0.07, 0.15);
      this.uniforms.uCloudVeilColor.value.setRGB(0.10, 0.16, 0.28);
      this.uniforms.uAerialDensity.value = 0.000018;
      this.hideMat.emissiveIntensity = 1.65 + 0.35 * Math.sin(this.elapsed * 1.1);
      this.veilMat.color.setRGB(0.56, 0.88, 1.0);
      this.veilMat.opacity = 0.52;
      this.shroudMat.color.setRGB(0.22, 0.32, 0.48);
      this.shroudMat.opacity = 0.22;
      this.eyeGlowMat.color.setRGB(1.0, 0.86, 0.45);
    } else {
      // Properly calibrated linear-HDR Rayleigh aerial perspective for 8-42 km viewing of a 16.8 km whale-titan!
      this.uniforms.uAerialColor.value.setRGB(
        (0.24 + sunsetWarmth * 0.26) * (0.78 + 0.22 * overcastAtten),
        (0.34 + sunsetWarmth * 0.04) * (0.8 + 0.2 * overcastAtten),
        (0.54 - sunsetWarmth * 0.16) * (0.82 + 0.18 * overcastAtten),
      );
      this.uniforms.uCloudVeilColor.value.setRGB(
        (0.62 + sunsetWarmth * 0.18) * (0.78 + 0.22 * overcastAtten),
        (0.60 + sunsetWarmth * 0.04) * (0.78 + 0.22 * overcastAtten),
        (0.64 - sunsetWarmth * 0.12) * (0.8 + 0.2 * overcastAtten),
      );
      this.uniforms.uAerialDensity.value = 0.000014 + belowDeck * 0.000018;
      this.hideMat.emissiveIntensity =
        (0.68 + sunsetWarmth * 0.52 + belowDeck * 0.38) * (0.9 + 0.1 * Math.sin(this.elapsed * 1.2));
      this.veilMat.color.setRGB(
        0.58 + sunsetWarmth * 0.28,
        0.84 - sunsetWarmth * 0.06,
        0.96 - sunsetWarmth * 0.24,
      );
      this.veilMat.opacity = 0.48;
      this.shroudMat.color.setRGB(0.88 + sunsetWarmth * 0.1, 0.88, 0.92 - sunsetWarmth * 0.15);
      this.shroudMat.opacity = 0.26;
      this.eyeGlowMat.color.setRGB(1.0, 0.80, 0.36);
    }

    // Animate scale-cue circling sky-swallows around brow & wingtips (kept proportionally tiny at 10× Kun scale!)
    for (let i = 0; i < this.birdParams.length; i++) {
      const bp = this.birdParams[i];
      const cluster = i % 3;
      const a = bp.angle + this.elapsed * bp.speed;
      const xCenter = cluster === 0 ? 0 : cluster === 1 ? -275 : 275;
      const bx = xCenter + Math.cos(a) * bp.radiusX;
      const bz = bp.zCenter + Math.sin(a) * bp.radiusZ;
      const by = bp.yOff + Math.sin(a * 2.0 + i) * 14;
      _birdDummy.position.set(bx, by, bz);
      _birdDummy.rotation.set(0, -a, Math.sin(a * 3.0) * 0.28);
      _birdDummy.scale.setScalar(bp.scale * 0.22);
      _birdDummy.updateMatrix();
      this.birdFlock.setMatrixAt(i, _birdDummy.matrix);
    }
    this.birdFlock.instanceMatrix.needsUpdate = true;

    return {
      active: true,
      distanceM: view.distanceM,
      visible: true,
      screenX: view.indicator.screenX,
      screenY: view.indicator.screenY,
      edgeAngleDeg: view.indicator.edgeAngleDeg,
    };
  }

  public dispose() {
    this.textures.forEach((t) => t.dispose());
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
  }
}
