import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  computeAircraftScreenIndicator,
  computeAircraftViewTransform,
  createInitialAircraftEncounter,
  spawnRandomAircraftEncounter,
  stepAircraftEncounter,
  worldVecToThreeView,
  type AircraftEncounterState,
} from './aircraftKinematics';
import { clamp, smoothstep, type CameraBasis, type CelestialState } from './presets';
import { KunEntity, type KunRenderResult } from './kunScene';
import type { KunEncounterState } from './kunKinematics';
import { SnowSerpentFleet, TerrainDepthOcclusionMesh } from './serpentScene';
import type { SerpentPose } from './serpentKinematics';
import { AltitudeWildlifeRenderer } from './wildlifeScene';
import type { WildlifeGroupState } from './altitudeWildlife';
import {
  MAX_CONTRAIL_PUFFS,
  MAX_RIBBON_INDICES,
  MAX_RIBBON_VERTS,
  createContrailSimulation,
  evaluateContrailPuffVisual,
  packContrailRibbonGeometry,
  stepContrailSimulation,
  type ContrailSimulationState,
} from './contrailSystem';
import type { AlpineHeightfield } from './terrainHeightfield';
import type { AircraftType, FlightState } from './types';

export interface AircraftRenderResult {
  active: boolean;
  distanceM: number;
  visible: boolean;
  label: string;
  callsign: string;
  screenX: number;
  screenY: number;
  edgeAngleDeg: number;
  kun: KunRenderResult;
  serpentVisible: boolean;
  wildlifeVisible: boolean;
  nearestWildlife: WildlifeGroupState | null;
}

interface LiveryTheme {
  name: string;
  reg: string;
  belly: string;
  stripeMain: string;
  stripeAccent: string;
  tailBase: string;
  tailAccent: string;
  wingletColor: number;
  nacelleColor: number;
}

const AIRLINER_LIVERIES: LiveryTheme[] = [
  {
    name: 'SKY PACIFIC',
    reg: 'B-208A',
    belly: '#c6d1df',
    stripeMain: '#0e3c78',
    stripeAccent: '#e4aa3a',
    tailBase: '#0e3c78',
    tailAccent: '#e4aa3a',
    wingletColor: 0x0e3c78,
    nacelleColor: 0xe6ecf4,
  },
  {
    name: 'NIPPON AIR',
    reg: 'JA892A',
    belly: '#ccd3dc',
    stripeMain: '#b51b2b',
    stripeAccent: '#8692a2',
    tailBase: '#b51b2b',
    tailAccent: '#f2f5f9',
    wingletColor: 0xb51b2b,
    nacelleColor: 0xe9eef4,
  },
  {
    name: 'JADE PACIFIC',
    reg: 'B-KQX',
    belly: '#c5d0d4',
    stripeMain: '#0a5b56',
    stripeAccent: '#d6b065',
    tailBase: '#0a5b56',
    tailAccent: '#d6b065',
    wingletColor: 0x0a5b56,
    nacelleColor: 0x0a5b56,
  },
  {
    name: 'STARLINE',
    reg: 'F-HTYA',
    belly: '#c0cbd8',
    stripeMain: '#162849',
    stripeAccent: '#e65835',
    tailBase: '#162849',
    tailAccent: '#e65835',
    wingletColor: 0xe65835,
    nacelleColor: 0x162849,
  },
];

const BIZJET_LIVERIES: LiveryTheme[] = [
  {
    name: 'G700',
    reg: 'N880GX',
    belly: '#1b2c44',
    stripeMain: '#c89b3c',
    stripeAccent: '#38bdf8',
    tailBase: '#1b2c44',
    tailAccent: '#c89b3c',
    wingletColor: 0xc89b3c,
    nacelleColor: 0x1b2c44,
  },
  {
    name: 'GLOBAL',
    reg: 'B-8299',
    belly: '#28323e',
    stripeMain: '#9e1c2b',
    stripeAccent: '#d4dce6',
    tailBase: '#9e1c2b',
    tailAccent: '#e4eaf2',
    wingletColor: 0x9e1c2b,
    nacelleColor: 0xe8edf3,
  },
  {
    name: 'VISTAJET',
    reg: 'VP-CSK',
    belly: '#163746',
    stripeMain: '#2aa198',
    stripeAccent: '#eef3f8',
    tailBase: '#163746',
    tailAccent: '#2aa198',
    wingletColor: 0x2aa198,
    nacelleColor: 0x163746,
  },
];

// Pre-allocated scratch helpers (zero GC in render loop)
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _sunColor = new THREE.Color();
const _skyColor = new THREE.Color();
const _groundColor = new THREE.Color();
const _rimColor = new THREE.Color();
const _trailColor = new THREE.Color();
const _fogColor = new THREE.Color();

interface LiveryTextureSet {
  fuselageMap: THREE.CanvasTexture;
  fuselageEmissive: THREE.CanvasTexture;
  fuselageBump: THREE.CanvasTexture;
  tailMap: THREE.CanvasTexture;
}

interface AirfoilStation {
  x: number;
  y: number;
  zLead: number;
  chord: number;
  thickness: number;
  twistRad?: number;
}

interface TailStation {
  y: number;
  xOffset?: number;
  zLead: number;
  chord: number;
  thickness: number;
}

/**
 * Generates a real smooth lofted 3D NACA supercritical airfoil wing / stabilizer / curved winglet!
 * Zero flat extruded slabs: authentic rounded leading edge, cambered upper surface, razor trailing edge,
 * smooth root-to-tip taper, flight-load aeroelastic wing flex, and seamless curved winglets.
 */
function createLoftedAirfoilSurface(
  stations: AirfoilStation[],
  side: 1 | -1,
  profileSegments = 24,
): THREE.BufferGeometry {
  const nStations = stations.length;
  const ringVerts = profileSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Normalized airfoil contour (theta 0..2PI: 0 = TE upper, PI = LE, 2PI = TE lower)
  const profT: number[] = [];
  const profY: number[] = [];
  for (let j = 0; j < ringVerts; j++) {
    const theta = (j / profileSegments) * Math.PI * 2;
    // Cosine spacing bunches vertices cleanly at leading edge & trailing edge
    const cFrac = 0.5 * (1 + Math.cos(theta)); // 1 at TE -> 0 at LE -> 1 at TE
    const upper = theta <= Math.PI;
    // NACA 4-digit supercritical thickness distribution
    const yt =
      5 *
      (0.2969 * Math.sqrt(Math.max(cFrac, 0)) -
        0.126 * cFrac -
        0.3516 * cFrac * cFrac +
        0.2843 * Math.pow(cFrac, 3) -
        0.1036 * Math.pow(cFrac, 4));
    // Subtle supercritical camber (flatter top, slight aft reflex)
    const camber = 0.022 * Math.sin(Math.PI * Math.pow(cFrac, 0.85));
    const py = camber + (upper ? yt : -yt * 0.82);
    profT.push(cFrac);
    profY.push(py);
  }

  for (let i = 0; i < nStations; i++) {
    const st = stations[i];
    const u = i / Math.max(nStations - 1, 1);
    const twist = st.twistRad ?? 0;
    const ct = Math.cos(twist);
    const stw = Math.sin(twist);

    // Compute local tangent along span so curved winglets orient airfoil thickness perpendicular to span!
    const prev = stations[Math.max(0, i - 1)];
    const next = stations[Math.min(nStations - 1, i + 1)];
    const spanDx = (next.x - prev.x) * side;
    const spanDy = next.y - prev.y;
    const spanLen = Math.hypot(spanDx, spanDy) || 1;
    // Normal perpendicular to span in XY plane pointing "up / inward" for upper airfoil surface
    let nx = -(spanDy / spanLen) * side;
    let ny = (spanDx / spanLen) * side;
    if (side === -1) {
      nx = -nx;
      ny = -ny;
    }

    for (let j = 0; j < ringVerts; j++) {
      const cFrac = profT[j];
      const localZ = cFrac * st.chord;
      const localY = profY[j] * st.thickness;

      // Apply slight aerodynamic washout twist around 30% chord
      const zPivot = localZ - st.chord * 0.3;
      const rz = zPivot * ct - localY * stw + st.chord * 0.3;
      const ry = zPivot * stw + localY * ct;

      const wx = st.x * side + nx * ry;
      const wy = st.y + ny * ry;
      const wz = st.zLead + rz;

      positions.push(wx, wy, wz);
      uvs.push(u, cFrac);
    }
  }

  for (let i = 0; i < nStations - 1; i++) {
    for (let j = 0; j < profileSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      if (side === 1) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, c, b, a, d, c);
      }
    }
  }

  // Close wingtip end-cap cleanly
  const tipStart = (nStations - 1) * ringVerts;
  const tipCenterIdx = positions.length / 3;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let j = 0; j < profileSegments; j++) {
    cx += positions[(tipStart + j) * 3];
    cy += positions[(tipStart + j) * 3 + 1];
    cz += positions[(tipStart + j) * 3 + 2];
  }
  positions.push(cx / profileSegments, cy / profileSegments, cz / profileSegments);
  uvs.push(1, 0.5);
  for (let j = 0; j < profileSegments; j++) {
    const a = tipStart + j;
    const b = tipStart + j + 1;
    if (side === 1) {
      indices.push(tipCenterIdx, a, b);
    } else {
      indices.push(tipCenterIdx, b, a);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a true symmetric airfoil-section swept vertical tail fin with clean livery UVs.
 * Always sweeps cleanly BACKWARD toward +Z as y increases!
 */
function createLoftedTailFin(stations: TailStation[], profileSegments = 20): THREE.BufferGeometry {
  const nStations = stations.length;
  const ringVerts = profileSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < nStations; i++) {
    const st = stations[i];
    const v = i / Math.max(nStations - 1, 1);
    const xOff = st.xOffset ?? 0;

    for (let j = 0; j < ringVerts; j++) {
      const theta = (j / profileSegments) * Math.PI * 2;
      const cFrac = 0.5 * (1 + Math.cos(theta)); // 1 at TE -> 0 at LE -> 1 at TE
      const sign = theta <= Math.PI ? 1 : -1;
      const yt =
        5 *
        (0.2969 * Math.sqrt(Math.max(cFrac, 0)) -
          0.126 * cFrac -
          0.3516 * cFrac * cFrac +
          0.2843 * Math.pow(cFrac, 3) -
          0.1036 * Math.pow(cFrac, 4));
      const x = xOff + sign * yt * st.thickness;
      const y = st.y;
      const z = st.zLead + cFrac * st.chord;

      positions.push(x, y, z);
      // u = 0 at leading edge, 1 at trailing edge; v = 0 at root, 1 at tip
      uvs.push(cFrac, v);
    }
  }

  for (let i = 0; i < nStations - 1; i++) {
    for (let j = 0; j < profileSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, c, b, a, d, c);
    }
  }

  // Close fin tip cleanly
  const tipStart = (nStations - 1) * ringVerts;
  const tipCenterIdx = positions.length / 3;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let j = 0; j < profileSegments; j++) {
    cx += positions[(tipStart + j) * 3];
    cy += positions[(tipStart + j) * 3 + 1];
    cz += positions[(tipStart + j) * 3 + 2];
  }
  positions.push(cx / profileSegments, cy / profileSegments, cz / profileSegments);
  uvs.push(0.5, 1);
  for (let j = 0; j < profileSegments; j++) {
    indices.push(tipCenterIdx, tipStart + j + 1, tipStart + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates an authentic chined 5th-gen stealth fighter blended fuselage (flat weapons bay underside,
 * razor side chines flaring into wings, twin dorsal engine humps).
 */
function createChinedStealthFuselage(): THREE.BufferGeometry {
  interface FStation {
    z: number;
    w: number;
    hTop: number;
    hBot: number;
    chineY: number;
    twinHump: number;
  }
  const stations: FStation[] = [
    { z: -10.4, w: 0.02, hTop: 0.02, hBot: 0.02, chineY: 0, twinHump: 0 },
    { z: -9.0, w: 0.44, hTop: 0.28, hBot: 0.22, chineY: -0.02, twinHump: 0 },
    { z: -7.2, w: 0.88, hTop: 0.56, hBot: 0.36, chineY: -0.04, twinHump: 0 },
    { z: -5.0, w: 1.35, hTop: 0.78, hBot: 0.48, chineY: -0.05, twinHump: 0 },
    { z: -2.5, w: 1.88, hTop: 0.94, hBot: 0.56, chineY: -0.06, twinHump: 0.06 },
    { z: 0.6, w: 2.24, hTop: 0.96, hBot: 0.58, chineY: -0.05, twinHump: 0.14 },
    { z: 3.8, w: 2.08, hTop: 0.88, hBot: 0.52, chineY: -0.02, twinHump: 0.22 },
    { z: 6.8, w: 1.72, hTop: 0.72, hBot: 0.44, chineY: 0.0, twinHump: 0.26 },
    { z: 8.6, w: 1.35, hTop: 0.52, hBot: 0.34, chineY: 0.02, twinHump: 0.2 },
  ];

  const segs = 24;
  const ring = segs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    const v = i / (stations.length - 1);
    for (let j = 0; j < ring; j++) {
      const a = (j / segs) * Math.PI * 2; // 0 = starboard chine, PI/2 = dorsal, PI = port chine, 3PI/2 = belly
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const x = ca * s.w;
      let y: number;
      if (sa >= 0) {
        // Faceted dorsal dome with subtle twin-engine spine ridges near aft
        const hump = s.twinHump * Math.sin(Math.abs(ca) * Math.PI) * sa;
        y = s.chineY + Math.pow(sa, 0.82) * s.hTop + hump;
      } else {
        // Flattened stealth belly weapons-bay underside
        y = s.chineY - Math.pow(-sa, 0.58) * s.hBot;
      }
      pos.push(x, y, s.z);
      uvs.push(j / segs, v);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + (j + 1);
      const d = i * ring + (j + 1);
      idx.push(a, b, c, a, c, d);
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
 * High-resolution 2048x1024 fuselage livery + cabin windows + doors + registration + airline tail emblem!
 * LatheGeometry + rotateX(PI/2) mapping:
 *   u = 0.0 / 1.0 -> belly (-Y)
 *   u = 0.25      -> port flank (-X)
 *   u = 0.50      -> dorsal crown (+Y)
 *   u = 0.75      -> starboard flank (+X)
 *   v = 0 (canvas bottom y=H) -> nose (-Z)
 *   v = 1 (canvas top y=0)    -> tail (+Z)
 */
function createLiveryTextures(
  theme: LiveryTheme,
  windowCount: number,
  windowHeightPx: number,
  isAirliner: boolean,
  maxAniso: number,
): LiveryTextureSet {
  const W = 2048;
  const H = 1024;

  const albedo = document.createElement('canvas');
  albedo.width = W;
  albedo.height = H;
  const ctx = albedo.getContext('2d')!;

  const emis = document.createElement('canvas');
  emis.width = W;
  emis.height = H;
  const ectx = emis.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = W;
  bump.height = H;
  const bctx = bump.getContext('2d')!;

  // Satin aerospace pearl-white base (high-altitude sun calibrated so livery & rivets read crisply)
  ctx.fillStyle = '#dde4ee';
  ctx.fillRect(0, 0, W, H);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, W, H);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, W, H);

  // Metallic lower belly fairing
  ctx.fillStyle = theme.belly;
  ctx.fillRect(0, 0, W * 0.205, H);
  ctx.fillRect(W * 0.795, 0, W * 0.205, H);

  // Smooth specular metallic belly blend
  const drawBellyGrad = (x0: number, x1: number) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, theme.belly);
    g.addColorStop(1, '#dde4ee');
    ctx.fillStyle = g;
    ctx.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), H);
  };
  drawBellyGrad(W * 0.195, W * 0.228);
  drawBellyGrad(W * 0.805, W * 0.772);

  // Crisp sweeping multi-band airline cheatlines along both flanks
  const drawStripe = (uCenter: number, sign: number) => {
    const xMain = (uCenter - sign * 0.044) * W;
    const xAccent = (uCenter - sign * 0.068) * W;
    const xThin = (uCenter - sign * 0.082) * W;
    ctx.fillStyle = theme.stripeMain;
    ctx.fillRect(xMain - 24, H * 0.04, 48, H * 0.87);
    ctx.fillStyle = theme.stripeAccent;
    ctx.fillRect(xAccent - 10, H * 0.06, 20, H * 0.83);
    ctx.fillStyle = theme.stripeMain;
    ctx.fillRect(xThin - 3.5, H * 0.12, 7, H * 0.74);
  };
  drawStripe(0.25, 1);
  drawStripe(0.75, -1);

  // Rear tail livery wrap with bold diagonal swoosh
  ctx.fillStyle = theme.stripeMain;
  ctx.fillRect(0, 0, W, H * 0.145);
  ctx.fillStyle = theme.stripeAccent;
  ctx.fillRect(0, H * 0.145, W, H * 0.02);

  // Nose weather-radar radome dark seam ring & subtle pitot/static sensor ports
  ctx.strokeStyle = 'rgba(54, 66, 82, 0.58)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, H * 0.915);
  ctx.lineTo(W, H * 0.915);
  ctx.stroke();

  // Aluminum skin panel grid (circumferential frames + longitudinal stringers + rivets)
  bctx.strokeStyle = '#5c5c5c';
  bctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(92, 108, 128, 0.15)';
  ctx.lineWidth = 1.2;
  for (let y = H * 0.17; y < H * 0.9; y += H * 0.042) {
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(W, y);
    bctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  for (let x = 0; x < W; x += W / 16) {
    bctx.beginPath();
    bctx.moveTo(x, H * 0.15);
    bctx.lineTo(x, H * 0.91);
    bctx.stroke();
  }

  // Forward airline wordmark band above cabin windows + aft registration marking
  const drawFlankText = (uPos: number, rotateDir: 1 | -1) => {
    const cx = uPos * W;
    // Airline title near forward cabin
    ctx.save();
    ctx.translate(cx, H * 0.67);
    ctx.rotate(rotateDir * Math.PI * 0.5);
    ctx.fillStyle = theme.stripeMain;
    ctx.font = `800 ${isAirliner ? 34 : 26}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(theme.name, 0, 0);
    ctx.restore();

    // Registration code near aft cabin
    ctx.save();
    ctx.translate(cx, H * 0.21);
    ctx.rotate(rotateDir * Math.PI * 0.5);
    ctx.fillStyle = '#334155';
    ctx.font = '700 18px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(theme.reg, 0, 0);
    ctx.restore();
  };
  drawFlankText(0.326, 1);
  drawFlankText(0.674, -1);

  // Passenger cabin windows & L1-L4 boarding doors along both flanks
  const yStart = H * 0.2;
  const yEnd = H * 0.8;
  const dy = (yEnd - yStart) / Math.max(windowCount, 1);
  const doorIndices = isAirliner
    ? new Set([1, Math.floor(windowCount * 0.34), Math.floor(windowCount * 0.68), windowCount - 2])
    : new Set([windowCount - 2]);

  for (const flankU of [0.276, 0.724]) {
    const cx = flankU * W;
    for (let i = 0; i < windowCount; i++) {
      const wy = yStart + i * dy;
      if (doorIndices.has(i)) {
        // Detailed passenger boarding door with frame, small oval door window & safety trim
        const dw = 46;
        const dh = Math.max(22, dy * 0.84);
        ctx.strokeStyle = 'rgba(48, 60, 76, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(cx - dw * 0.45, wy - dh * 0.5, dw, dh);
        bctx.strokeStyle = '#303030';
        bctx.lineWidth = 2.6;
        bctx.strokeRect(cx - dw * 0.45, wy - dh * 0.5, dw, dh);

        // Red emergency exit chevron stripe
        ctx.fillStyle = '#d93829';
        ctx.fillRect(cx - dw * 0.45, wy - dh * 0.5, 5, dh);
        // Door porthole window
        ctx.fillStyle = '#0a1220';
        ctx.beginPath();
        ctx.roundRect(cx + 2, wy - 4, 14, 8, 3);
        ctx.fill();
        continue;
      }

      const ww = isAirliner ? 32 : 42;
      const wh = Math.min(windowHeightPx * 1.15, dy * 0.64);

      // Dark glossy double-pane cabin window
      ctx.fillStyle = '#09111f';
      ctx.beginPath();
      ctx.roundRect(cx - ww * 0.5, wy - wh * 0.5, ww, wh, Math.min(8, wh * 0.45));
      ctx.fill();

      // Subtle sky reflection highlight on upper window pane
      ctx.fillStyle = 'rgba(175, 208, 240, 0.25)';
      ctx.beginPath();
      ctx.roundRect(cx - ww * 0.42, wy - wh * 0.42, ww * 0.42, wh * 0.84, 3);
      ctx.fill();

      // Crisp metallic outer bezel
      ctx.strokeStyle = 'rgba(205, 220, 238, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Warm cabin interior glow (emerges dramatically at dusk, night & inside storms!)
      if ((i * 11 + 5) % 6 !== 0) {
        ectx.fillStyle = '#ffdf9e';
        ectx.beginPath();
        ectx.roundRect(cx - ww * 0.4, wy - wh * 0.38, ww * 0.8, wh * 0.76, 4);
        ectx.fill();
      }
    }
  }

  // Lower belly cargo bay doors (starboard flank u=0.82)
  for (const cy of [H * 0.34, H * 0.66]) {
    ctx.strokeStyle = 'rgba(55, 68, 84, 0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(W * 0.82, cy - 22, 42, 44);
    bctx.strokeStyle = '#404040';
    bctx.strokeRect(W * 0.82, cy - 22, 42, 44);
  }

  // Dedicated 512x512 Vertical Tail Fin Livery Emblem Texture (u=0 LE..1 TE, v=0 root..1 tip)
  const TW = 512;
  const TH = 512;
  const tailCanvas = document.createElement('canvas');
  tailCanvas.width = TW;
  tailCanvas.height = TH;
  const tctx = tailCanvas.getContext('2d')!;

  tctx.fillStyle = theme.tailBase;
  tctx.fillRect(0, 0, TW, TH);

  // Sweeping aerodynamic geometric airline tail swoosh
  tctx.fillStyle = theme.tailAccent;
  tctx.beginPath();
  tctx.moveTo(0, TH * 0.85);
  tctx.quadraticCurveTo(TW * 0.45, TH * 0.42, TW, TH * 0.16);
  tctx.lineTo(TW, TH * 0.34);
  tctx.quadraticCurveTo(TW * 0.5, TH * 0.6, 0, TH);
  tctx.closePath();
  tctx.fill();

  // Secondary thin contrasting speed ribbon
  tctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  tctx.beginPath();
  tctx.moveTo(TW * 0.12, TH * 0.96);
  tctx.quadraticCurveTo(TW * 0.56, TH * 0.56, TW, TH * 0.4);
  tctx.lineTo(TW, TH * 0.46);
  tctx.quadraticCurveTo(TW * 0.58, TH * 0.64, TW * 0.24, TH);
  tctx.closePath();
  tctx.fill();

  // Metallic leading-edge anti-ice strip (u near 0)
  tctx.fillStyle = '#c8d2de';
  tctx.fillRect(0, 0, TW * 0.055, TH);

  // Rudder hinge control-surface seam line (u ≈ 0.68)
  tctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
  tctx.lineWidth = 4;
  tctx.beginPath();
  tctx.moveTo(TW * 0.68, 0);
  tctx.lineTo(TW * 0.68, TH);
  tctx.stroke();

  const fuselageMap = new THREE.CanvasTexture(albedo);
  fuselageMap.colorSpace = THREE.SRGBColorSpace;
  fuselageMap.anisotropy = maxAniso;

  const fuselageEmissive = new THREE.CanvasTexture(emis);
  fuselageEmissive.colorSpace = THREE.SRGBColorSpace;
  fuselageEmissive.anisotropy = maxAniso;

  const fuselageBump = new THREE.CanvasTexture(bump);
  fuselageBump.anisotropy = maxAniso;

  const tailMap = new THREE.CanvasTexture(tailCanvas);
  tailMap.colorSpace = THREE.SRGBColorSpace;
  tailMap.anisotropy = maxAniso;

  return { fuselageMap, fuselageEmissive, fuselageBump, tailMap };
}

function createWingTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bctx = bump.getContext('2d')!;

  // Satin aerospace silver-gray composite wing skin (u = span 0..1, v = chord 0..1 from LE to TE)
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#c6d0dc');   // polished metallic leading edge slats
  grad.addColorStop(0.14, '#d9e1eb');
  grad.addColorStop(0.68, '#cfd8e4'); // central fuel wingbox
  grad.addColorStop(1, '#bcc7d6');   // trailing-edge flaps & spoilers
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Polished metallic leading edge anti-ice strip (v in [0..0.11])
  ctx.fillStyle = '#dce4ee';
  ctx.fillRect(0, 0, size, size * 0.085);
  ctx.strokeStyle = 'rgba(60, 74, 92, 0.5)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.09);
  ctx.lineTo(size, size * 0.09);
  ctx.stroke();

  // Wing fuel-box ribs & panel seams
  ctx.strokeStyle = 'rgba(72, 86, 106, 0.3)';
  ctx.lineWidth = 2;
  bctx.strokeStyle = '#505050';
  bctx.lineWidth = 2.5;
  for (let i = 1; i < 12; i++) {
    const x = (i / 12) * size;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x, size);
    bctx.stroke();
  }

  // Distinct dark-gray spoiler & flap actuator panels along aft chord (v = 0.62..0.95)
  ctx.fillStyle = 'rgba(84, 98, 118, 0.16)';
  ctx.fillRect(size * 0.06, size * 0.64, size * 0.72, size * 0.16);
  ctx.strokeStyle = 'rgba(48, 60, 78, 0.52)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(size * 0.06, size * 0.64, size * 0.72, size * 0.16);

  // "NO STEP" dark red warning box markings on wingbox
  ctx.strokeStyle = 'rgba(180, 42, 42, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(size * 0.12, size * 0.25, size * 0.45, size * 0.34);

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createStealthTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bctx = bump.getContext('2d')!;

  // 5th-gen Have Glass metallic slate-titanium RAM coating
  ctx.fillStyle = '#5a6473';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  const panels = [
    { x: 0, y: 0, w: 420, h: 360, c: '#4b5564' },
    { x: 420, y: 120, w: 604, h: 340, c: '#687485' },
    { x: 70, y: 460, w: 480, h: 380, c: '#46505f' },
    { x: 560, y: 520, w: 464, h: 504, c: '#626e80' },
  ];
  for (const p of panels) {
    ctx.fillStyle = p.c;
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.strokeStyle = 'rgba(204, 218, 236, 0.24)';
    ctx.lineWidth = 3;
    ctx.strokeRect(p.x, p.y, p.w, p.h);
    bctx.strokeStyle = '#444444';
    bctx.lineWidth = 3;
    bctx.strokeRect(p.x, p.y, p.w, p.h);
  }

  // Iconic sawtooth RAM radar-absorbent access hatches
  ctx.strokeStyle = 'rgba(28, 34, 44, 0.55)';
  ctx.lineWidth = 2.5;
  for (const yBase of [size * 0.3, size * 0.68]) {
    ctx.beginPath();
    for (let x = 0; x <= size; x += 48) {
      ctx.lineTo(x, yBase + ((x / 48) % 2 === 0 ? -18 : 18));
    }
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

// Legacy rigid contrail texture removed — replaced by dynamic world-space GLSL volumetric contrail puffs in contrailSystem.ts!

function createLightHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface AircraftRig {
  root: THREE.Group;
  fuselageMat?: THREE.MeshPhysicalMaterial;
  tailMat?: THREE.MeshPhysicalMaterial;
  wingletMat?: THREE.MeshPhysicalMaterial;
  nacelleMat?: THREE.MeshPhysicalMaterial;
  fanDisks: THREE.Object3D[];
  strobeMats: THREE.SpriteMaterial[];
  beaconMats: THREE.SpriteMaterial[];
  landingMats: THREE.SpriteMaterial[];
  afterburnerMats: THREE.ShaderMaterial[];
}

/**
 * High-Precision 1:1 Human-Scale 3D PBR Aircraft Overlay Renderer.
 * Renders real-scale Widebody Airliners (63m), Business Jets (33.5m), and Stealth Fighters (20.6m)
 * cruising along independent world-space airways with authentic airfoil geometry, detailed liveries,
 * 20-blade spinning turbofans, aviation lights, long contrails, and synced atmospheric haze.
 */
export class AircraftOverlayRenderer {
  private canvas: HTMLCanvasElement;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private envRT: THREE.WebGLRenderTarget;
  private fog: THREE.Fog;

  // Sky-synced lights
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private flashLight: THREE.PointLight;

  // Shared materials & textures
  private airlinerLiveries: LiveryTextureSet[] = [];
  private bizjetLiveries: LiveryTextureSet[] = [];
  private contrailSim: ContrailSimulationState;
  private contrailRibbonGeo: THREE.BufferGeometry;
  private contrailRibbonMesh: THREE.Mesh;
  private contrailRibbonMat: THREE.ShaderMaterial;
  private contrailRibbonPosAttr: THREE.BufferAttribute;
  private contrailRibbonSideAttr: THREE.BufferAttribute;
  private contrailRibbonUvAttr: THREE.BufferAttribute;
  private contrailRibbonMetaAttr: THREE.BufferAttribute;
  private contrailRibbonIndexAttr: THREE.BufferAttribute;
  private contrailMesh: THREE.InstancedMesh;
  private contrailMat: THREE.ShaderMaterial;
  private contrailCenterAttr: THREE.InstancedBufferAttribute;
  private contrailMetaAttr: THREE.InstancedBufferAttribute;
  private contrailSeedAttr: THREE.InstancedBufferAttribute;
  private contrailUniforms: {
    uSunDirView: { value: THREE.Vector3 };
    uLitColor: { value: THREE.Color };
    uShadowColor: { value: THREE.Color };
    uTime: { value: number };
  };
  private haloTex: THREE.CanvasTexture;
  private wingMat: THREE.MeshPhysicalMaterial;
  private chromeMat: THREE.MeshStandardMaterial;
  private darkMetalMat: THREE.MeshStandardMaterial;
  private glassMat: THREE.MeshPhysicalMaterial;
  private cockpitGlowMat: THREE.MeshBasicMaterial;
  private goldCanopyMat: THREE.MeshPhysicalMaterial;
  private stealthMat: THREE.MeshStandardMaterial;

  // Pre-built high-precision 1:1 rigs
  private aircraftAnchor: THREE.Group;
  private rigs: Record<AircraftType, AircraftRig>;
  private activeRigType: AircraftType | null = null;
  private activeLiveryKey = '';
  // Colossal 16.8km Ancient Sky Kun + Everest White Serpent + Altitude GLB Wildlife + Terrain Depth Occlusion
  private kun: KunEntity;
  private serpents: SnowSerpentFleet;
  private wildlife: AltitudeWildlifeRenderer;
  private terrainDepthMask: TerrainDepthOcclusionMesh;

  // Disposables
  private textures: THREE.Texture[] = [];
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];

  // Independent world-space encounter state (starts in quiet sky!)
  private encounter: AircraftEncounterState;
  private elapsed = 0;
  private w = 0;
  private h = 0;

  constructor(canvas: HTMLCanvasElement, isSoftwareGl: boolean) {
    this.canvas = canvas;
    this.isSoftwareGl = isSoftwareGl;
    this.encounter = createInitialAircraftEncounter();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Linear tone mapping here so the unified WebGL2 FS_FINAL pass applies one consistent ACES grade to sky, clouds, aircraft, Kun & White Serpents
    this.renderer.toneMapping = THREE.LinearToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(0xbfd4ea, 850, 3200);
    this.scene.fog = this.fog;

    // Far plane 95,000m (near 4.0m for rock-solid Z precision) accommodates the 16.8km Sky Kun & alpine horizon
    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 4.0, 95000);
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();

    // Procedural Studio IBL Environment for crisp aerospace aluminum, chrome & cockpit glazing speculars
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.86;
    pmrem.dispose();

    // 3-point atmospheric lighting rig synced dynamically with sun, sunset, overcast, night & lightning
    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 2.25);
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0x9bc4f2, 0x454f5e, 1.15);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(0xffb472, 0.95);
    this.scene.add(this.rimLight);

    this.flashLight = new THREE.PointLight(0xc5deff, 0, 800);
    this.scene.add(this.flashLight);

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 4);

    // Pre-generate high-res procedural aerospace liveries & tail emblems
    for (const theme of AIRLINER_LIVERIES) {
      const set = createLiveryTextures(theme, 52, 12, true, maxAniso);
      this.airlinerLiveries.push(set);
      this.textures.push(set.fuselageMap, set.fuselageEmissive, set.fuselageBump, set.tailMap);
    }
    for (const theme of BIZJET_LIVERIES) {
      const set = createLiveryTextures(theme, 11, 28, false, maxAniso);
      this.bizjetLiveries.push(set);
      this.textures.push(set.fuselageMap, set.fuselageEmissive, set.fuselageBump, set.tailMap);
    }

    const wingTex = createWingTextures(maxAniso);
    const stealthTex = createStealthTextures(maxAniso);
    this.haloTex = createLightHaloTexture();
    this.textures.push(
      wingTex.map,
      wingTex.bumpMap,
      stealthTex.map,
      stealthTex.bumpMap,
      this.haloTex,
    );

    // Shared aerospace PBR materials
    this.wingMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: wingTex.map,
        bumpMap: wingTex.bumpMap,
        bumpScale: 0.045,
        roughness: 0.34,
        metalness: 0.28,
        clearcoat: 0.5,
        clearcoatRoughness: 0.2,
      }),
    );

    this.chromeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6edf6,
        roughness: 0.14,
        metalness: 0.94,
      }),
    );

    this.darkMetalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x242b36,
        roughness: 0.4,
        metalness: 0.8,
      }),
    );

    this.glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x071222,
        roughness: 0.05,
        metalness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        reflectivity: 1.0,
      }),
    );

    this.cockpitGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38f2a6,
        transparent: true,
        opacity: 0.65,
      }),
    );

    this.goldCanopyMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x332712,
        emissive: 0x452d0a,
        emissiveIntensity: 0.24,
        roughness: 0.06,
        metalness: 0.68,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        transparent: true,
        opacity: 0.88,
      }),
    );

    this.stealthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: stealthTex.map,
        bumpMap: stealthTex.bumpMap,
        bumpScale: 0.045,
        roughness: 0.36,
        metalness: 0.58,
      }),
    );

    // World-space volumetric billowing contrail & wingtip vortex puff system (replaces rigid stick ribbons!)
    this.contrailSim = createContrailSimulation();
    this.contrailUniforms = {
      uSunDirView: { value: new THREE.Vector3(0.4, 0.6, -0.6) },
      uLitColor: { value: new THREE.Color(0xffffff) },
      uShadowColor: { value: new THREE.Color(0x9ab4d4) },
      uTime: { value: 0 },
    };

    const puffGeo = this.trackGeo(new THREE.PlaneGeometry(2, 2));
    this.contrailCenterAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_CONTRAIL_PUFFS * 3),
      3,
    );
    this.contrailCenterAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailMetaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_CONTRAIL_PUFFS * 4),
      4,
    );
    this.contrailMetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailSeedAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_CONTRAIL_PUFFS),
      1,
    );
    this.contrailSeedAttr.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aCenter', this.contrailCenterAttr);
    puffGeo.setAttribute('aMeta', this.contrailMetaAttr);
    puffGeo.setAttribute('aSeed', this.contrailSeedAttr);

    this.contrailMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: this.contrailUniforms,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        premultipliedAlpha: true,
        vertexShader: `
          attribute vec3 aCenter;
          attribute vec4 aMeta; // x=radius, y=alpha, z=life01, w=spin
          attribute float aSeed;
          varying vec2 vUvLocal;
          varying vec3 vMeta; // x=alpha, y=life01, z=seed
          varying vec3 vViewPos;
          void main() {
            float rad = aMeta.x;
            float sp = aMeta.w;
            float cs = cos(sp);
            float sn = sin(sp);
            vec2 corner = position.xy;
            vec2 rot = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs);
            vec3 mvPos = aCenter + vec3(rot * rad, 0.0);
            vUvLocal = corner;
            vMeta = vec3(aMeta.y, aMeta.z, aSeed);
            vViewPos = mvPos;
            gl_Position = projectionMatrix * vec4(mvPos, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDirView;
          uniform vec3 uLitColor;
          uniform vec3 uShadowColor;
          uniform float uTime;
          varying vec2 vUvLocal;
          varying vec3 vMeta;
          varying vec3 vViewPos;

          float hash21(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.53);
            return fract(p.x * p.y);
          }

          float vnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float fbm(vec2 p) {
            float v = 0.0;
            float amp = 0.54;
            mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              v += amp * vnoise(p);
              p = m * p * 2.06 + vec2(1.7, 3.1);
              amp *= 0.5;
            }
            return v;
          }

          void main() {
            float alphaIn = vMeta.x;
            float life01 = vMeta.y;
            float seed = vMeta.z;
            if (alphaIn <= 0.002) discard;

            float r = length(vUvLocal);
            if (r >= 1.0) discard;

            // Domain-warped 4-octave cumulus/cirrus puff turbulence that billows & shreds into lacy ice wisps
            vec2 baseP = vUvLocal * (1.85 + life01 * 1.15) + vec2(seed * 17.3, seed * 29.1 + uTime * 0.03);
            float w = fbm(baseP);
            float n = fbm(baseP * 1.65 + vec2(w * 1.15 - uTime * 0.04, w * 0.85));
            float turb = mix(w, n, 0.55);

            // Soft irregular cloud silhouette (no hard circular edge!)
            float rWarped = r + (turb - 0.5) * mix(0.28, 0.52, life01);
            float radial = smoothstep(1.0, 0.06, rWarped);
            radial = pow(radial, 1.45 + life01 * 0.65);
            float erodeLow = mix(0.20, 0.46, life01);
            float puffMask = smoothstep(erodeLow, 0.88, turb * 0.72 + radial * 0.56) * radial;

            float finalAlpha = clamp(puffMask * alphaIn, 0.0, 0.86);
            if (finalAlpha <= 0.003) discard;

            // Volumetric 3D puff normal lighting: warm sunlit crown, sky-blue shadowed core & silver-lining forward scatter
            float nz = sqrt(max(1.0 - dot(vUvLocal, vUvLocal), 0.02));
            vec3 nrm = normalize(vec3(vUvLocal.x * 0.78 + (turb - 0.5) * 0.4, vUvLocal.y * 0.78 + (n - 0.5) * 0.4, nz));
            vec3 sunDir = normalize(uSunDirView);
            float ndl = dot(nrm, sunDir) * 0.5 + 0.5;
            vec3 viewDir = normalize(-vViewPos);
            float forwardScat = pow(max(dot(-viewDir, sunDir), 0.0), 4.0) * 0.34;
            float litFactor = clamp(ndl * 0.74 + turb * 0.24 + forwardScat, 0.0, 1.0);
            vec3 col = mix(uShadowColor, uLitColor, litFactor);

            // Premultiplied alpha output matching WebGLRenderer(premultipliedAlpha: true)
            gl_FragColor = vec4(col * finalAlpha, finalAlpha);
          }
        `,
      }),
    );

    // Primary Continuous World-Space Camera-Aligned Volumetric Contrail Ribbons
    // Curves dynamically behind turning aircraft, widens naturally, and shreds via domain-warped FBM!
    this.contrailRibbonGeo = this.trackGeo(new THREE.BufferGeometry());
    this.contrailRibbonPosAttr = new THREE.BufferAttribute(new Float32Array(MAX_RIBBON_VERTS * 3), 3);
    this.contrailRibbonPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailRibbonSideAttr = new THREE.BufferAttribute(new Float32Array(MAX_RIBBON_VERTS * 3), 3);
    this.contrailRibbonSideAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailRibbonUvAttr = new THREE.BufferAttribute(new Float32Array(MAX_RIBBON_VERTS * 2), 2);
    this.contrailRibbonUvAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailRibbonMetaAttr = new THREE.BufferAttribute(new Float32Array(MAX_RIBBON_VERTS * 4), 4);
    this.contrailRibbonMetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailRibbonIndexAttr = new THREE.BufferAttribute(new Uint16Array(MAX_RIBBON_INDICES), 1);
    this.contrailRibbonIndexAttr.setUsage(THREE.DynamicDrawUsage);
    this.contrailRibbonGeo.setAttribute('position', this.contrailRibbonPosAttr);
    this.contrailRibbonGeo.setAttribute('aSideView', this.contrailRibbonSideAttr);
    this.contrailRibbonGeo.setAttribute('aTrailUv', this.contrailRibbonUvAttr);
    this.contrailRibbonGeo.setAttribute('aMeta', this.contrailRibbonMetaAttr);
    this.contrailRibbonGeo.setIndex(this.contrailRibbonIndexAttr);
    this.contrailRibbonGeo.setDrawRange(0, 0);

    this.contrailRibbonMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: this.contrailUniforms,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        premultipliedAlpha: true,
        vertexShader: `
          attribute vec3 aSideView;
          attribute vec2 aTrailUv; // x=arcDistM (world-locked), y=cross (-1..+1)
          attribute vec4 aMeta;    // x=alpha, y=life01, z=seed, w=isWingtip
          varying vec2 vTrailUv;
          varying vec4 vMeta;
          varying vec3 vViewPos;
          varying vec3 vSideView;
          void main() {
            vTrailUv = aTrailUv;
            vMeta = aMeta;
            vViewPos = position;
            vSideView = aSideView;
            gl_Position = projectionMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDirView;
          uniform vec3 uLitColor;
          uniform vec3 uShadowColor;
          uniform float uTime;
          varying vec2 vTrailUv;
          varying vec4 vMeta;
          varying vec3 vViewPos;
          varying vec3 vSideView;

          float hash21(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.53);
            return fract(p.x * p.y);
          }

          float vnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float fbm(vec2 p) {
            float v = 0.0;
            float amp = 0.54;
            mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              v += amp * vnoise(p);
              p = m * p * 2.04 + vec2(1.7, 3.1);
              amp *= 0.5;
            }
            return v;
          }

          void main() {
            float alphaIn = vMeta.x;
            float life01 = vMeta.y;
            float seed = vMeta.z;
            float isWingtip = vMeta.w;
            if (alphaIn <= 0.002) discard;

            float arc = vTrailUv.x;
            float crossV = vTrailUv.y; // -1..+1 across ribbon

            // World-air-mass-locked FBM turbulence so billowing clouds stay anchored in the sky
            float freqAlong = mix(0.026, 0.012, life01) * mix(1.0, 1.75, isWingtip);
            vec2 flowUv = vec2(arc * freqAlong + seed * 37.0, crossV * (1.25 + life01 * 1.1) + seed * 19.0);
            float warpA = fbm(flowUv + vec2(0.0, uTime * 0.025));
            float warpB = fbm(flowUv * 2.2 + vec2(warpA * 1.55 - uTime * 0.05, warpA * 0.95));

            // Fine turbulent vortex filaments near nucleation onset
            float shearStreak = vnoise(vec2(arc * 0.085 + seed * 11.0, crossV * 3.4 + warpA * 1.8));
            float turb = mix(warpB, shearStreak, (1.0 - life01) * 0.30);

            // Strongly warped organic edge silhouette so the ribbon NEVER looks like a straight geometric line or bar!
            float edgeWarp = (warpA - 0.5) * mix(0.36, 1.05, life01);
            float distCross = abs(crossV + edgeWarp);
            float coreProfile = smoothstep(0.98, 0.04, distCross);
            coreProfile = pow(coreProfile, mix(1.75, 1.25, life01));

            // Feathery cirrus breakup intensifies naturally downstream
            float erodeFloor = mix(0.14, 0.48, life01);
            float wispMask = smoothstep(erodeFloor, 0.88, turb * 0.72 + coreProfile * 0.68);
            float density = coreProfile * mix(0.68 + 0.32 * turb, wispMask, smoothstep(0.02, 0.55, life01));

            // Wingtip vortices stay gossamer-thin and translucent
            density *= mix(1.0, 0.72 * pow(coreProfile, 0.6), isWingtip);

            float finalAlpha = clamp(density * alphaIn, 0.0, 0.82);
            if (finalAlpha <= 0.003) discard;

            // Cylindrical + turbulent 3D volumetric normal for sunlit crest vs sky-blue shadow core
            vec3 viewDir = normalize(-vViewPos);
            vec3 sideN = normalize(vSideView);
            float nz = sqrt(max(1.0 - clamp(crossV * crossV, 0.0, 1.0), 0.02));
            vec3 cylNrm = normalize(sideN * (crossV * 0.85) + viewDir * nz + sideN * (turb - 0.5) * 0.45);
            vec3 sunDir = normalize(uSunDirView);

            float ndl = dot(cylNrm, sunDir) * 0.5 + 0.5;
            float forwardScat = pow(max(dot(-viewDir, sunDir), 0.0), 4.0) * 0.34;
            float brightCore = (1.0 - life01) * coreProfile * 0.12;
            float litFactor = clamp(ndl * 0.70 + turb * 0.24 + forwardScat + brightCore, 0.0, 1.0);
            vec3 col = mix(uShadowColor, uLitColor, litFactor);

            // Premultiplied alpha output matching WebGLRenderer(premultipliedAlpha: true)
            gl_FragColor = vec4(col * finalAlpha, finalAlpha);
          }
        `,
      }),
    );

    this.contrailRibbonMesh = new THREE.Mesh(this.contrailRibbonGeo, this.contrailRibbonMat);
    this.contrailRibbonMesh.frustumCulled = false;
    this.contrailRibbonMesh.visible = false;
    this.contrailRibbonMesh.renderOrder = 2;
    this.scene.add(this.contrailRibbonMesh);

    this.contrailMesh = new THREE.InstancedMesh(puffGeo, this.contrailMat, MAX_CONTRAIL_PUFFS);
    this.contrailMesh.frustumCulled = false;
    this.contrailMesh.count = 0;
    this.contrailMesh.renderOrder = 2;
    this.scene.add(this.contrailMesh);

    this.aircraftAnchor = new THREE.Group();
    this.scene.add(this.aircraftAnchor);

    this.rigs = {
      airliner: this.buildAirlinerRig(),
      business_jet: this.buildBusinessJetRig(),
      fighter: this.buildFighterRig(),
    };

    for (const key of ['airliner', 'business_jet', 'fighter'] as AircraftType[]) {
      this.rigs[key].root.visible = false;
      this.aircraftAnchor.add(this.rigs[key].root);
    }

    this.kun = new KunEntity(maxAniso);
    this.scene.add(this.kun.root);

    this.terrainDepthMask = new TerrainDepthOcclusionMesh();
    this.scene.add(this.terrainDepthMask.mesh);

    this.serpents = new SnowSerpentFleet();
    this.scene.add(this.serpents.root);

    this.wildlife = new AltitudeWildlifeRenderer(maxAniso);
    this.scene.add(this.wildlife.root);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  /**
   * High-precision high-bypass turbofan engine pod (with chrome anti-ice intake lip,
   * 20 wide-chord twisted titanium fan blades, acoustic chevrons on exhaust cowling, and turbine core)
   */
  private createTurbofanPod(
    nacelleMat: THREE.Material,
    fanRadiusM: number,
    withChevrons: boolean,
  ): { group: THREE.Group; fanDisk: THREE.Group } {
    const group = new THREE.Group();
    const s = fanRadiusM; // unit engine has intake radius ~1.0 -> scaled to true real-world radius!

    // Smooth aerodynamic outer cowling (Lathe along Z: intake = -Z, exhaust = +Z)
    const cowlPts = [
      new THREE.Vector2(0.84, -1.78),
      new THREE.Vector2(1.02, -1.62),
      new THREE.Vector2(1.12, -1.1),
      new THREE.Vector2(1.14, -0.25),
      new THREE.Vector2(1.06, 0.72),
      new THREE.Vector2(0.92, 1.38),
      new THREE.Vector2(0.76, 1.72),
    ];
    const cowlGeo = this.trackGeo(new THREE.LatheGeometry(cowlPts, 36));
    cowlGeo.rotateX(Math.PI / 2);
    group.add(new THREE.Mesh(cowlGeo, nacelleMat));

    // Polished chrome anti-ice intake lip ring
    const lipGeo = this.trackGeo(new THREE.TorusGeometry(0.92, 0.115, 14, 36));
    const lip = new THREE.Mesh(lipGeo, this.chromeMat);
    lip.position.z = -1.7;
    group.add(lip);

    // Deep recessed acoustic-lined fan intake barrel
    const ductGeo = this.trackGeo(new THREE.CylinderGeometry(0.84, 0.8, 1.55, 28, 1, true));
    ductGeo.rotateX(Math.PI / 2);
    const duct = new THREE.Mesh(ductGeo, this.darkMetalMat);
    duct.position.z = -0.95;
    group.add(duct);

    // Dark rear fan backplate so light never leaks through the intake
    const backGeo = this.trackGeo(new THREE.CircleGeometry(0.82, 24));
    const back = new THREE.Mesh(backGeo, this.darkMetalMat);
    back.position.z = -0.45;
    back.rotation.y = Math.PI;
    group.add(back);

    // 20 wide-chord twisted titanium fan blades + central chrome spinner cone
    const fanDisk = new THREE.Group();
    fanDisk.position.z = -1.24;
    const spinnerGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.62, 18));
    spinnerGeo.rotateX(-Math.PI / 2);
    fanDisk.add(new THREE.Mesh(spinnerGeo, this.chromeMat));

    const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.115, 0.68, 0.028));
    const bladeCount = 20;
    for (let i = 0; i < bladeCount; i++) {
      const a = (i / bladeCount) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeo, this.darkMetalMat);
      blade.position.set(Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0);
      blade.rotation.z = a + Math.PI / 2;
      blade.rotation.x = 0.52;
      fanDisk.add(blade);
    }
    group.add(fanDisk);

    // Signature acoustic serrated chevrons around the rear bypass cowling lip (787 / GEnx detail!)
    if (withChevrons) {
      const chevGeo = this.trackGeo(new THREE.ConeGeometry(0.18, 0.46, 3));
      chevGeo.rotateX(Math.PI / 2);
      const chevCount = 12;
      for (let i = 0; i < chevCount; i++) {
        const a = (i / chevCount) * Math.PI * 2;
        const ch = new THREE.Mesh(chevGeo, nacelleMat);
        ch.position.set(Math.cos(a) * 0.78, Math.sin(a) * 0.78, 1.88);
        ch.rotation.z = a;
        group.add(ch);
      }
    }

    // Metallic turbine core nozzle & exhaust centerbody plug
    const exhaustGeo = this.trackGeo(new THREE.CylinderGeometry(0.48, 0.68, 1.05, 24));
    exhaustGeo.rotateX(Math.PI / 2);
    const exhaust = new THREE.Mesh(exhaustGeo, this.darkMetalMat);
    exhaust.position.z = 1.92;
    group.add(exhaust);

    const coreGeo = this.trackGeo(new THREE.ConeGeometry(0.32, 0.96, 18));
    coreGeo.rotateX(Math.PI / 2);
    const core = new THREE.Mesh(coreGeo, this.chromeMat);
    core.position.z = 2.65;
    group.add(core);

    group.scale.setScalar(s);
    return { group, fanDisk };
  }

  /** Creates a crisp aviation navigation / strobe / beacon light with soft additive optical flare sprite */
  private addAviationLight(
    parent: THREE.Object3D,
    pos: [number, number, number],
    color: number,
    spriteScale: number,
    baseOpacity = 0.95,
  ): THREE.SpriteMaterial {
    const mat = this.trackMat(
      new THREE.SpriteMaterial({
        map: this.haloTex,
        color,
        transparent: true,
        opacity: baseOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(pos[0], pos[1], pos[2]);
    sprite.scale.setScalar(spriteScale);
    sprite.renderOrder = 3;
    parent.add(sprite);
    return mat;
  }

  /**
   * 1. HIGH-PRECISION 1:1 WIDEBODY TWIN-JET AIRLINER (Boeing 787-9 / Airbus A350-900 scale)
   *    Length: 63.0m | Wingspan: 61.2m | Fuselage Diameter: 5.8m | Tail Height: 17.2m
   */
  private buildAirlinerRig(): AircraftRig {
    const root = new THREE.Group();
    const fanDisks: THREE.Object3D[] = [];
    const strobeMats: THREE.SpriteMaterial[] = [];
    const beaconMats: THREE.SpriteMaterial[] = [];
    const landingMats: THREE.SpriteMaterial[] = [];

    const livery0 = this.airlinerLiveries[0];
    const fuselageMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: livery0.fuselageMap,
        emissive: 0xffe4aa,
        emissiveMap: livery0.fuselageEmissive,
        emissiveIntensity: 0.08,
        bumpMap: livery0.fuselageBump,
        bumpScale: 0.035,
        roughness: 0.24,
        metalness: 0.14,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      }),
    );

    const tailMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: livery0.tailMap,
        roughness: 0.26,
        metalness: 0.18,
        clearcoat: 0.82,
        clearcoatRoughness: 0.15,
      }),
    );

    const wingletMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: AIRLINER_LIVERIES[0].wingletColor,
        roughness: 0.26,
        metalness: 0.2,
        clearcoat: 0.8,
        clearcoatRoughness: 0.15,
      }),
    );

    const nacelleMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: AIRLINER_LIVERIES[0].nacelleColor,
        roughness: 0.22,
        metalness: 0.24,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      }),
    );

    // 1:1 Sculpted Widebody Pressurized Fuselage (63.0m length: nose z=-31.0 to tailcone z=+32.0, diameter 5.8m)
    const fusePts = [
      new THREE.Vector2(0.02, -31.0), // radome nose tip
      new THREE.Vector2(0.75, -30.55),
      new THREE.Vector2(1.48, -29.45),
      new THREE.Vector2(2.12, -27.7), // flight deck windshield brow
      new THREE.Vector2(2.58, -25.4),
      new THREE.Vector2(2.86, -22.2), // full 5.72m widebody barrel
      new THREE.Vector2(2.88, -14.0),
      new THREE.Vector2(2.88, 12.2),
      new THREE.Vector2(2.72, 17.5),  // graceful aft taper
      new THREE.Vector2(2.26, 22.6),
      new THREE.Vector2(1.52, 27.2),
      new THREE.Vector2(0.76, 30.8),
      new THREE.Vector2(0.28, 32.0),  // APU tailcone exit
    ];
    const fuseGeo = this.trackGeo(new THREE.LatheGeometry(fusePts, 56));
    fuseGeo.rotateX(Math.PI / 2);
    fuseGeo.scale(1.0, 1.06, 1.0); // authentic oval widebody cross-section (~6.1m tall x 5.76m wide)
    root.add(new THREE.Mesh(fuseGeo, fuselageMat));

    // Metallic APU tailcone exhaust nozzle
    const apuGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.36, 1.3, 18));
    apuGeo.rotateX(Math.PI / 2);
    const apu = new THREE.Mesh(apuGeo, this.darkMetalMat);
    apu.position.set(0, 0.36, 32.1);
    root.add(apu);

    // 3D Multi-Pane Wraparound Flight-Deck Cockpit Windshield + Metallic Window Mullions + Avionics Glow
    const visorGeo = this.trackGeo(
      new THREE.CylinderGeometry(2.08, 2.52, 2.35, 28, 1, true, -Math.PI * 0.44, Math.PI * 0.88),
    );
    visorGeo.rotateX(Math.PI / 2);
    visorGeo.rotateZ(Math.PI);
    const visor = new THREE.Mesh(visorGeo, this.glassMat);
    visor.position.set(0, 0.82, -26.35);
    visor.scale.set(0.97, 0.88, 1.15);
    root.add(visor);

    // 5 crisp metallic cockpit windshield window pillars framing the 6 flight-deck panes
    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 1.38, 1.75));
    for (const ang of [-0.62, -0.31, 0, 0.31, 0.62]) {
      const p = new THREE.Mesh(pillarGeo, this.chromeMat);
      p.position.set(Math.sin(ang) * 2.24, 1.38 + Math.cos(ang) * 0.16, -26.48 + Math.abs(ang) * 0.85);
      p.rotation.y = -ang;
      p.rotation.x = 0.56;
      root.add(p);
    }

    // Subtle green-cyan avionics glareshield instrument reflection inside flight deck
    const hudBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.4, 0.22, 0.22)),
      this.cockpitGlowMat,
    );
    hudBar.position.set(0, 1.48, -26.55);
    root.add(hudBar);

    // Sculpted Aerodynamic Wing-to-Body Fairing Belly Canoe + Ram-Air Inlets
    const bellyGeo = this.trackGeo(new THREE.CapsuleGeometry(2.55, 16.5, 12, 24));
    bellyGeo.rotateX(Math.PI / 2);
    bellyGeo.scale(1.18, 0.58, 1.0);
    const belly = new THREE.Mesh(bellyGeo, this.wingMat);
    belly.position.set(0, -2.18, -1.4);
    root.add(belly);

    // Dorsal SATCOM Wi-Fi radome hump + 3 VHF blade antennas
    const satcomGeo = this.trackGeo(new THREE.SphereGeometry(0.88, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5));
    satcomGeo.scale(0.82, 0.55, 2.8);
    const satcom = new THREE.Mesh(satcomGeo, nacelleMat);
    satcom.position.set(0, 2.98, 4.8);
    root.add(satcom);

    const antGeo = this.trackGeo(new THREE.BoxGeometry(0.09, 0.88, 1.15));
    for (const zPos of [-14.2, -3.5, 12.8]) {
      const ant = new THREE.Mesh(antGeo, this.wingMat);
      ant.position.set(0, 3.32, zPos);
      ant.rotation.x = -0.35;
      root.add(ant);
    }

    // True Lofted Supercritical Main Wings (61.2m full span!) with flight-load aeroelastic upward flex
    // + Seamless Blended Curved Sharklet Winglets!
    const wingStations: AirfoilStation[] = [
      { x: 2.1, y: -1.15, zLead: -9.6, chord: 13.4, thickness: 1.55, twistRad: 0.03 },
      { x: 7.4, y: -0.62, zLead: -5.4, chord: 9.8, thickness: 1.05, twistRad: 0.015 },
      { x: 14.5, y: 0.25, zLead: -0.6, chord: 6.7, thickness: 0.68, twistRad: 0.0 },
      { x: 22.8, y: 1.52, zLead: 4.8, chord: 4.2, thickness: 0.4, twistRad: -0.02 },
      { x: 28.8, y: 2.68, zLead: 8.85, chord: 2.55, thickness: 0.24, twistRad: -0.035 },
      // Curved raked blended sharklet transition curving smoothly up and aft (+Z)!
      { x: 29.8, y: 3.18, zLead: 9.65, chord: 2.15, thickness: 0.2, twistRad: -0.03 },
      { x: 30.35, y: 4.35, zLead: 10.65, chord: 1.72, thickness: 0.16, twistRad: -0.02 },
      { x: 30.72, y: 6.15, zLead: 11.95, chord: 1.15, thickness: 0.11, twistRad: -0.01 },
    ];

    const canoeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 3.4, 8, 12));
    canoeGeo.rotateX(Math.PI / 2);

    // Sculpted swept aerodynamic engine pylon
    const pylonShape = new THREE.Shape();
    pylonShape.moveTo(0, 0);
    pylonShape.lineTo(5.6, 0.35);
    pylonShape.lineTo(6.4, 2.25);
    pylonShape.lineTo(1.2, 1.85);
    pylonShape.closePath();
    const pylonGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(pylonShape, {
        depth: 0.56,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.1,
        bevelSegments: 2,
      }),
    );
    pylonGeo.rotateY(-Math.PI / 2);
    pylonGeo.translate(0.28, 0, 0);

    for (const side of [-1, 1] as const) {
      const wingGeo = this.trackGeo(createLoftedAirfoilSurface(wingStations, side, 26));
      root.add(new THREE.Mesh(wingGeo, this.wingMat));

      // Painted branded outer sharklet tip cap accent
      const tipStations = wingStations.slice(4);
      const tipGeo = this.trackGeo(createLoftedAirfoilSurface(tipStations, side, 18));
      const tipMesh = new THREE.Mesh(tipGeo, wingletMat);
      tipMesh.scale.set(1.003, 1.003, 1.003);
      root.add(tipMesh);

      // 4 sculpted underwing aerodynamic flap-track fairing canoes per wing
      const canoeCoords: [number, number, number][] = [
        [7.6, -1.22, 2.1],
        [13.4, -0.42, 4.3],
        [19.2, 0.54, 6.9],
        [24.6, 1.62, 9.4],
      ];
      for (const [cx, cy, cz] of canoeCoords) {
        const canoe = new THREE.Mesh(canoeGeo, this.wingMat);
        canoe.position.set(side * cx, cy, cz);
        root.add(canoe);
      }

      // Swept Underwing Engine Pylon + Monumental 3.7m High-Bypass Chevron Turbofan!
      const pylon = new THREE.Mesh(pylonGeo, this.wingMat);
      pylon.position.set(side * 10.2, -2.18, -7.2);
      root.add(pylon);

      const { group: enginePod, fanDisk } = this.createTurbofanPod(nacelleMat, 1.88, true);
      enginePod.position.set(side * 10.2, -2.52, -7.6);
      root.add(enginePod);
      fanDisks.push(fanDisk);

      // Engine contrails & wingtip vortices are emitted dynamically in world space via contrailSystem.ts!

      // Aviation Wingtip Navigation Lights (Port Red / Starboard Green) + Double-Flash White Strobes + Wing-Root Landing Lights
      this.addAviationLight(
        root,
        [side * 29.8, 3.2, 9.5],
        side === -1 ? 0xff2b2b : 0x22ff66,
        3.2,
        0.95,
      );
      strobeMats.push(this.addAviationLight(root, [side * 30.8, 6.1, 12.6], 0xffffff, 5.4, 0.25));
      landingMats.push(this.addAviationLight(root, [side * 3.8, -1.25, -8.8], 0xfff2d6, 4.6, 0.35));
    }

    // True Lofted Airfoil Horizontal Tailplane Stabilizers
    const hStabStations: AirfoilStation[] = [
      { x: 0.9, y: 0.65, zLead: 22.8, chord: 5.8, thickness: 0.56 },
      { x: 5.8, y: 1.25, zLead: 25.8, chord: 3.9, thickness: 0.36 },
      { x: 11.4, y: 1.98, zLead: 29.4, chord: 2.05, thickness: 0.2 },
    ];
    for (const side of [-1, 1] as const) {
      const hGeo = this.trackGeo(createLoftedAirfoilSurface(hStabStations, side, 18));
      root.add(new THREE.Mesh(hGeo, this.wingMat));
    }

    // True Lofted Airfoil Tall Swept Vertical Tail Fin (11.8m tall, sweeps cleanly BACKWARD toward +Z!)
    const vFinStations: TailStation[] = [
      { y: 1.85, zLead: 18.2, chord: 10.8, thickness: 0.95 },
      { y: 5.8, zLead: 21.8, chord: 8.2, thickness: 0.7 },
      { y: 10.2, zLead: 25.6, chord: 5.6, thickness: 0.46 },
      { y: 13.8, zLead: 28.8, chord: 3.8, thickness: 0.3 },
    ];
    const vFinGeo = this.trackGeo(createLoftedTailFin(vFinStations, 22));
    root.add(new THREE.Mesh(vFinGeo, tailMat));

    // Dorsal & Ventral Rotating Red Anti-Collision Beacons + Tail White Strobe
    beaconMats.push(this.addAviationLight(root, [0, 3.3, -4.5], 0xff2222, 4.2, 0.8));
    beaconMats.push(this.addAviationLight(root, [0, -3.55, -1.6], 0xff2222, 4.2, 0.8));
    strobeMats.push(this.addAviationLight(root, [0, 0.42, 32.8], 0xffffff, 4.8, 0.25));

    return {
      root,
      fuselageMat,
      tailMat,
      wingletMat,
      nacelleMat,
      fanDisks,
      strobeMats,
      beaconMats,
      landingMats,
      afterburnerMats: [],
    };
  }

  /**
   * 2. HIGH-PRECISION 1:1 ULTRA-LONG-RANGE BUSINESS JET (Gulfstream G700 / Global 8000 scale)
   *    Length: 33.5m | Wingspan: 31.6m | Fuselage Diameter: 2.65m
   */
  private buildBusinessJetRig(): AircraftRig {
    const root = new THREE.Group();
    const fanDisks: THREE.Object3D[] = [];
    const strobeMats: THREE.SpriteMaterial[] = [];
    const beaconMats: THREE.SpriteMaterial[] = [];
    const landingMats: THREE.SpriteMaterial[] = [];

    const livery0 = this.bizjetLiveries[0];
    const fuselageMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: livery0.fuselageMap,
        emissive: 0xffe4aa,
        emissiveMap: livery0.fuselageEmissive,
        emissiveIntensity: 0.08,
        bumpMap: livery0.fuselageBump,
        bumpScale: 0.03,
        roughness: 0.2,
        metalness: 0.18,
        clearcoat: 0.92,
        clearcoatRoughness: 0.09,
      }),
    );

    const tailMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: livery0.tailMap,
        roughness: 0.22,
        metalness: 0.26,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      }),
    );

    const wingletMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: BIZJET_LIVERIES[0].wingletColor,
        roughness: 0.22,
        metalness: 0.34,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
      }),
    );

    const nacelleMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: BIZJET_LIVERIES[0].nacelleColor,
        roughness: 0.22,
        metalness: 0.28,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      }),
    );

    // 1:1 Sleek Pointed Executive Fuselage (33.5m length: z = -16.8 to +16.7, diameter 2.65m)
    const fusePts = [
      new THREE.Vector2(0.015, -16.8),
      new THREE.Vector2(0.45, -16.0),
      new THREE.Vector2(0.92, -14.3),
      new THREE.Vector2(1.24, -12.0),
      new THREE.Vector2(1.33, -9.2),
      new THREE.Vector2(1.34, 6.2),
      new THREE.Vector2(1.16, 10.6),
      new THREE.Vector2(0.72, 14.2),
      new THREE.Vector2(0.18, 16.7),
    ];
    const fuseGeo = this.trackGeo(new THREE.LatheGeometry(fusePts, 48));
    fuseGeo.rotateX(Math.PI / 2);
    root.add(new THREE.Mesh(fuseGeo, fuselageMat));

    // 3D Wraparound 4-Pane Gulfstream Executive Cockpit Windshield + Metallic Mullions
    const visorGeo = this.trackGeo(
      new THREE.CylinderGeometry(1.02, 1.24, 1.65, 22, 1, true, -Math.PI * 0.44, Math.PI * 0.88),
    );
    visorGeo.rotateX(Math.PI / 2);
    visorGeo.rotateZ(Math.PI);
    const visor = new THREE.Mesh(visorGeo, this.glassMat);
    visor.position.set(0, 0.36, -13.6);
    visor.scale.set(0.98, 0.86, 1.18);
    root.add(visor);

    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.88, 1.25));
    for (const ang of [-0.45, 0, 0.45]) {
      const p = new THREE.Mesh(pillarGeo, this.chromeMat);
      p.position.set(Math.sin(ang) * 1.12, 0.72 + Math.cos(ang) * 0.12, -13.7 + Math.abs(ang) * 0.55);
      p.rotation.y = -ang;
      p.rotation.x = 0.52;
      root.add(p);
    }

    // Ventral wing-to-body fairing canoe
    const bellyGeo = this.trackGeo(new THREE.CapsuleGeometry(1.15, 7.6, 10, 18));
    bellyGeo.rotateX(Math.PI / 2);
    bellyGeo.scale(1.12, 0.58, 1.0);
    const belly = new THREE.Mesh(bellyGeo, this.wingMat);
    belly.position.set(0, -1.04, -0.4);
    root.add(belly);

    // True Lofted Airfoil Swept Low Wings (31.6m full span) + Tall Blended Winglets
    const wingStations: AirfoilStation[] = [
      { x: 1.05, y: -0.62, zLead: -4.2, chord: 6.4, thickness: 0.72, twistRad: 0.02 },
      { x: 5.6, y: -0.32, zLead: -1.6, chord: 4.5, thickness: 0.48, twistRad: 0.008 },
      { x: 11.4, y: 0.22, zLead: 2.1, chord: 2.75, thickness: 0.28, twistRad: -0.015 },
      { x: 14.8, y: 0.62, zLead: 4.35, chord: 1.72, thickness: 0.17, twistRad: -0.025 },
      // Tall blended executive winglet sweeping up and BACKWARD (+Z)
      { x: 15.35, y: 1.08, zLead: 4.85, chord: 1.45, thickness: 0.14 },
      { x: 15.72, y: 2.38, zLead: 5.75, chord: 1.05, thickness: 0.1 },
      { x: 15.92, y: 3.45, zLead: 6.65, chord: 0.68, thickness: 0.07 },
    ];

    for (const side of [-1, 1] as const) {
      root.add(new THREE.Mesh(this.trackGeo(createLoftedAirfoilSurface(wingStations, side, 22)), this.wingMat));
      const wlMesh = new THREE.Mesh(
        this.trackGeo(createLoftedAirfoilSurface(wingStations.slice(3), side, 16)),
        wingletMat,
      );
      wlMesh.scale.set(1.004, 1.004, 1.004);
      root.add(wlMesh);

      // Rear Fuselage-Mounted Rolls-Royce Pearl Turbofan Pod on Aerodynamic Stub Pylon
      const stubGeo = this.trackGeo(new THREE.BoxGeometry(1.75, 0.24, 2.45));
      const stub = new THREE.Mesh(stubGeo, this.wingMat);
      stub.position.set(side * 1.72, 0.36, 9.2);
      root.add(stub);

      const { group: pod, fanDisk } = this.createTurbofanPod(nacelleMat, 0.92, false);
      pod.position.set(side * 2.48, 0.42, 9.05);
      root.add(pod);
      fanDisks.push(fanDisk);

      // Executive engine contrails & wingtip vortices emitted dynamically in world space via contrailSystem.ts!

      this.addAviationLight(root, [side * 15.35, 1.05, 4.8], side === -1 ? 0xff2b2b : 0x22ff66, 2.4, 0.95);
      strobeMats.push(this.addAviationLight(root, [side * 15.95, 3.45, 7.1], 0xffffff, 4.2, 0.25));
      landingMats.push(this.addAviationLight(root, [side * 2.1, -0.62, -3.9], 0xfff2d6, 3.4, 0.35));
    }

    // Swept Airfoil Vertical Fin (sweeping BACKWARD toward +Z) + High T-Tail Stabilizer
    const vFinStations: TailStation[] = [
      { y: 0.72, zLead: 9.8, chord: 5.9, thickness: 0.48 },
      { y: 3.4, zLead: 12.2, chord: 4.5, thickness: 0.36 },
      { y: 6.45, zLead: 14.9, chord: 3.25, thickness: 0.24 },
    ];
    root.add(new THREE.Mesh(this.trackGeo(createLoftedTailFin(vFinStations, 20)), tailMat));

    // Aerodynamic T-tail bullet fairing atop vertical fin
    const bulletGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 3.4, 8, 14));
    bulletGeo.rotateX(Math.PI / 2);
    const bullet = new THREE.Mesh(bulletGeo, tailMat);
    bullet.position.set(0, 6.52, 16.55);
    root.add(bullet);

    const tStabStations: AirfoilStation[] = [
      { x: 0.12, y: 6.52, zLead: 14.8, chord: 3.3, thickness: 0.3 },
      { x: 3.4, y: 6.4, zLead: 16.6, chord: 2.25, thickness: 0.2 },
      { x: 6.4, y: 6.26, zLead: 18.4, chord: 1.28, thickness: 0.12 },
    ];
    for (const side of [-1, 1] as const) {
      root.add(new THREE.Mesh(this.trackGeo(createLoftedAirfoilSurface(tStabStations, side, 16)), this.wingMat));
    }

    beaconMats.push(this.addAviationLight(root, [0, 1.56, -2.4], 0xff2222, 3.2, 0.8));
    strobeMats.push(this.addAviationLight(root, [0, 6.62, 18.6], 0xffffff, 3.8, 0.25));

    return {
      root,
      fuselageMat,
      tailMat,
      wingletMat,
      nacelleMat,
      fanDisks,
      strobeMats,
      beaconMats,
      landingMats,
      afterburnerMats: [],
    };
  }

  /**
   * 3. HIGH-PRECISION 1:1 5TH-GEN TWIN-TAIL STEALTH FIGHTER (F-22 / J-20 scale)
   *    Length: 20.6m | Wingspan: 14.4m | Chined Blended Body + Gold Canopy + Mach-Diamond Afterburners
   */
  private buildFighterRig(): AircraftRig {
    const root = new THREE.Group();
    const strobeMats: THREE.SpriteMaterial[] = [];
    const beaconMats: THREE.SpriteMaterial[] = [];
    const afterburnerMats: THREE.ShaderMaterial[] = [];

    // Custom chined 5th-gen blended stealth fuselage
    root.add(new THREE.Mesh(this.trackGeo(createChinedStealthFuselage()), this.stealthMat));

    // Sharp nose pitot boom
    const pitotGeo = this.trackGeo(new THREE.CylinderGeometry(0.02, 0.05, 1.15, 10));
    pitotGeo.rotateX(Math.PI / 2);
    const pitot = new THREE.Mesh(pitotGeo, this.chromeMat);
    pitot.position.set(0, 0, -10.85);
    root.add(pitot);

    // 3D Cockpit Interior (pilot ejection seat headrest + glowing green HUD combiner)
    const seat = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.56, 0.72, 0.42)),
      this.darkMetalMat,
    );
    seat.position.set(0, 0.84, -4.15);
    seat.rotation.x = -0.25;
    root.add(seat);

    const hudGlass = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.42, 0.34, 0.04)),
      this.cockpitGlowMat,
    );
    hudGlass.position.set(0, 0.94, -5.65);
    hudGlass.rotation.x = -0.45;
    root.add(hudGlass);

    // Frameless gold-iridescent teardrop stealth bubble canopy
    const canopyGeo = this.trackGeo(
      new THREE.SphereGeometry(0.86, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
    );
    canopyGeo.scale(0.84, 0.88, 3.25);
    const canopy = new THREE.Mesh(canopyGeo, this.goldCanopyMat);
    canopy.position.set(0, 0.56, -4.55);
    root.add(canopy);

    // True Lofted Thin Diamond-Airfoil Stealth Main Wings (14.4m span)
    const wingStations: AirfoilStation[] = [
      { x: 1.55, y: 0.0, zLead: -3.2, chord: 7.4, thickness: 0.42 },
      { x: 4.5, y: -0.02, zLead: 0.1, chord: 4.6, thickness: 0.26 },
      { x: 7.2, y: -0.05, zLead: 2.55, chord: 1.85, thickness: 0.12 },
    ];

    // Swept All-Moving Horizontal Stabilators
    const stabStations: AirfoilStation[] = [
      { x: 1.35, y: 0.02, zLead: 5.95, chord: 3.1, thickness: 0.18 },
      { x: 4.45, y: 0.02, zLead: 7.85, chord: 1.35, thickness: 0.1 },
    ];

    for (const side of [-1, 1] as const) {
      // Faceted DSI / Caret side air intake duct + dark intake aperture
      const intakeGeo = this.trackGeo(new THREE.BoxGeometry(1.18, 0.78, 6.2));
      const intake = new THREE.Mesh(intakeGeo, this.stealthMat);
      intake.position.set(side * 1.48, -0.08, -0.55);
      intake.rotation.y = side * 0.07;
      root.add(intake);

      const intakeDark = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.98, 0.62, 0.16)),
        this.darkMetalMat,
      );
      intakeDark.position.set(side * 1.42, -0.08, -3.68);
      root.add(intakeDark);

      root.add(new THREE.Mesh(this.trackGeo(createLoftedAirfoilSurface(wingStations, side, 20)), this.stealthMat));
      root.add(new THREE.Mesh(this.trackGeo(createLoftedAirfoilSurface(stabStations, side, 16)), this.stealthMat));

      // Outward-canted twin stealth vertical tails (sweep cleanly BACKWARD toward +Z!)
      const finStations: TailStation[] = [
        { y: 0.36, xOffset: side * 1.25, zLead: 4.6, chord: 3.3, thickness: 0.22 },
        { y: 1.75, xOffset: side * 1.92, zLead: 5.95, chord: 2.35, thickness: 0.15 },
        { y: 3.25, xOffset: side * 2.68, zLead: 7.45, chord: 1.45, thickness: 0.1 },
      ];
      root.add(new THREE.Mesh(this.trackGeo(createLoftedTailFin(finStations, 16)), this.stealthMat));

      // Rectangular 2D Thrust-Vectoring Exhaust Nozzle + Multi-Layered Blue-Amber Mach-Diamond Afterburner
      const nozOuter = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.08, 0.68, 1.55)),
        this.darkMetalMat,
      );
      nozOuter.position.set(side * 0.82, 0.02, 8.65);
      root.add(nozOuter);

      // Soft Volumetric Mach-Diamond Afterburner Plasma Plume (Fresnel-feathered, animated shock diamonds, zero rigid cone spike!)
      const abOuterMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.contrailUniforms.uTime,
            uOpacity: { value: 0.78 },
          },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide,
          vertexShader: `
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
              vUv = uv;
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vNormalView = normalize(normalMatrix * normal);
              vViewDir = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: `
            uniform float uTime;
            uniform float uOpacity;
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
              // vUv.y: 1.0 at nozzle exit -> 0.0 at aft tip
              float axial = clamp(1.0 - vUv.y, 0.0, 1.0);
              float fresnel = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.65);
              float flicker = 0.88 + 0.12 * sin(uTime * 54.0 + axial * 18.0);
              float shockWave = pow(max(0.0, sin(axial * 19.0 - uTime * 28.0)), 3.0) * (1.0 - axial * 0.75);
              float fadeTail = pow(1.0 - smoothstep(0.06, 1.0, axial), 1.65);
              float fadeNozzle = smoothstep(0.0, 0.08, axial);

              vec3 blueCore = vec3(0.55, 0.82, 1.0);
              vec3 amberFlame = vec3(1.0, 0.56, 0.22);
              vec3 col = mix(blueCore, amberFlame, smoothstep(0.12, 0.72, axial));
              col += vec3(0.85, 0.94, 1.0) * shockWave * 0.55;

              float alpha = fresnel * fadeTail * fadeNozzle * flicker * uOpacity * (0.68 + shockWave * 0.45);
              if (alpha <= 0.005) discard;
              gl_FragColor = vec4(col * alpha, alpha);
            }
          `,
        }),
      );
      const abOuterGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.40, 4.6, 18, 1, true));
      abOuterGeo.rotateX(Math.PI / 2);
      const abOuter = new THREE.Mesh(abOuterGeo, abOuterMat);
      abOuter.position.set(side * 0.82, 0.02, 11.7);
      root.add(abOuter);
      afterburnerMats.push(abOuterMat);

      // High-G wingtip condensation vortices & nozzle plumes emitted dynamically in world space via contrailSystem.ts!

      this.addAviationLight(root, [side * 7.2, 0.04, 3.0], side === -1 ? 0xff2b2b : 0x22ff66, 2.0, 0.9);
      strobeMats.push(this.addAviationLight(root, [side * 2.68, 3.28, 8.6], 0xffffff, 3.2, 0.22));
    }

    beaconMats.push(this.addAviationLight(root, [0, 0.96, 1.8], 0xff2222, 2.6, 0.78));

    return {
      root,
      fanDisks: [],
      strobeMats,
      beaconMats,
      landingMats: [],
      afterburnerMats,
    };
  }

  private applyActiveRig(enc: AircraftEncounterState) {
    if (this.activeRigType !== enc.type) {
      for (const k of ['airliner', 'business_jet', 'fighter'] as AircraftType[]) {
        this.rigs[k].root.visible = k === enc.type;
      }
      this.activeRigType = enc.type;
    }

    const liveryKey = `${enc.type}:${enc.liveryIndex}`;
    if (this.activeLiveryKey === liveryKey) return;
    this.activeLiveryKey = liveryKey;

    const rig = this.rigs[enc.type];
    if (enc.type === 'airliner') {
      const idx = enc.liveryIndex % AIRLINER_LIVERIES.length;
      const theme = AIRLINER_LIVERIES[idx];
      const tex = this.airlinerLiveries[idx];
      if (rig.fuselageMat) {
        rig.fuselageMat.map = tex.fuselageMap;
        rig.fuselageMat.emissiveMap = tex.fuselageEmissive;
        rig.fuselageMat.bumpMap = tex.fuselageBump;
        rig.fuselageMat.needsUpdate = true;
      }
      if (rig.tailMat) {
        rig.tailMat.map = tex.tailMap;
        rig.tailMat.needsUpdate = true;
      }
      rig.wingletMat?.color.setHex(theme.wingletColor);
      rig.nacelleMat?.color.setHex(theme.nacelleColor);
    } else if (enc.type === 'business_jet') {
      const idx = enc.liveryIndex % BIZJET_LIVERIES.length;
      const theme = BIZJET_LIVERIES[idx];
      const tex = this.bizjetLiveries[idx];
      if (rig.fuselageMat) {
        rig.fuselageMat.map = tex.fuselageMap;
        rig.fuselageMat.emissiveMap = tex.fuselageEmissive;
        rig.fuselageMat.bumpMap = tex.fuselageBump;
        rig.fuselageMat.needsUpdate = true;
      }
      if (rig.tailMat) {
        rig.tailMat.map = tex.tailMap;
        rig.tailMat.needsUpdate = true;
      }
      rig.wingletMat?.color.setHex(theme.wingletColor);
      rig.nacelleMat?.color.setHex(theme.nacelleColor);
    }
  }

  public getEncounter(): AircraftEncounterState {
    return this.encounter;
  }

  public getKunEncounter(): KunEncounterState {
    return this.kun.getEncounter();
  }

  public getWildlifeGroups(): WildlifeGroupState[] {
    return this.wildlife.getState().groups;
  }

  /** Immediately spawn an airspace-eligible independent-airway encounter approaching ahead of the user */
  public triggerRandomEncounter(
    flight: FlightState,
    basis: CameraBasis,
    localTerrainM = 0,
    inEverestNoFly = false,
  ): boolean {
    const prevId = this.encounter.encounterId;
    const prevType = this.encounter.type;
    const spawned = spawnRandomAircraftEncounter(
      flight,
      basis,
      prevId,
      Math.random,
      true,
      prevType,
      localTerrainM,
      inEverestNoFly,
    );
    if (!spawned.active) {
      return false;
    }
    this.encounter = spawned;
    return true;
  }

  /** Clear any active aircraft encounter immediately (e.g. when entering Mount Everest no-fly airspace) */
  public clearAircraft() {
    const prevId = this.encounter.encounterId;
    this.encounter = { ...createInitialAircraftEncounter(), encounterId: prevId };
    this.aircraftAnchor.visible = false;
  }

  /** Immediately summon the colossal 16.8km Ancient Sky Kun sailing high above the clouds & peaks */
  public triggerKunSighting(
    flight: FlightState,
    basis: CameraBasis,
    localTerrainM = 0,
    terrainHeightAt?: (x: number, z: number) => number,
  ) {
    this.kun.triggerImmediateSighting(flight, basis, localTerrainM, terrainHeightAt);
  }

  public render(
    dt: number,
    flight: FlightState,
    basis: CameraBasis,
    tan: [number, number],
    cel: CelestialState,
    peakFlash: number,
    belowDeck: number,
    width: number,
    height: number,
    aircraftEnabled: boolean,
    paused = false,
    chasingAircraft = false,
    kunEnabled = true,
    chasingKun = false,
    localTerrainM = 0,
    inEverestNoFly = false,
    cloudBaseM = 1350,
    serpentPoses: SerpentPose[] = [],
    heightfield: AlpineHeightfield | null = null,
    terrainEnabled = true,
    peakScale = 1.0,
  ): AircraftRenderResult {
    const emptyKun: KunRenderResult = {
      active: false,
      distanceM: 0,
      visible: false,
      screenX: 0.5,
      screenY: 0.5,
      edgeAngleDeg: 0,
    };
    const empty: AircraftRenderResult = {
      active: false,
      distanceM: 0,
      visible: false,
      label: '',
      callsign: '',
      screenX: 0.5,
      screenY: 0.5,
      edgeAngleDeg: 0,
      kun: emptyKun,
      serpentVisible: false,
      wildlifeVisible: false,
      nearestWildlife: null,
    };

    // Render 3D sky entities at exact 1:1 WebGL2 framebuffer resolution for seamless volumetric cloud occlusion & distance blur
    const targetW = Math.max(2, Math.round(width));
    const targetH = Math.max(2, Math.round(height));
    if (targetW !== this.w || targetH !== this.h) {
      this.w = targetW;
      this.h = targetH;
      this.renderer.setSize(targetW, targetH, false);
    }

    if (!aircraftEnabled && !kunEnabled) {
      this.aircraftAnchor.visible = false;
      this.contrailRibbonMesh.visible = false;
      this.contrailMesh.visible = false;
      this.contrailMesh.count = 0;
      this.kun.root.visible = false;
      this.serpents.root.visible = false;
      this.wildlife.root.visible = false;
      this.terrainDepthMask.mesh.visible = false;
      this.renderer.clear();
      return empty;
    }

    if (!paused) {
      this.elapsed += dt;
    }

    // 1. Step & prepare Colossal 1,680m Ancient Sky Kun (samples exact terrain under Kun so it NEVER clips mountains!)
    const terrainHeightAt =
      heightfield && terrainEnabled
        ? (wx: number, wz: number) => heightfield.heightAt(wx, wz, peakScale)
        : undefined;
    const kunRes = this.kun.update(
      dt,
      flight,
      basis,
      tan,
      cel,
      belowDeck,
      kunEnabled,
      paused,
      chasingKun,
      localTerrainM,
      cloudBaseM,
      terrainHeightAt,
    );

    // 1B. Update High-Altitude Snow-Mountain White Serpent (strictly respects kunEnabled / "隐藏生物" toggle)
    const serpentVisible =
      kunEnabled && terrainEnabled && serpentPoses.length > 0
        ? this.serpents.update(
            serpentPoses,
            flight.x,
            flight.alt,
            flight.z,
            basis,
            true,
            cel.night,
            this.elapsed,
          )
        : ((this.serpents.root.visible = false), false);

    // 1C. Update Altitude-Stratified High-Precision GLB Wildlife (Parrot, Stork, Flamingo flocks + Cloud Blue Whale)
    const wildlifeRes = this.wildlife.update(
      dt,
      flight,
      basis,
      tan,
      kunEnabled,
      paused,
      localTerrainM,
      terrainHeightAt,
    );

    // 2. Step & prepare 1:1 Independent-Airway Aircraft (strictly altitude & airspace regulated)
    let aircraftActive = false;
    let aircraftDistanceM = 0;
    let aircraftVisible = false;
    let aircraftLabel = '';
    let aircraftCallsign = '';
    let aircraftScreenX = 0.5;
    let aircraftScreenY = 0.5;
    let aircraftEdgeAngleDeg = 0;
    let activeRig: AircraftRig | null = null;
    let aircraftViewPos: [number, number, number] | null = null;

    if (aircraftEnabled) {
      this.encounter = stepAircraftEncounter(
        this.encounter,
        flight,
        basis,
        dt,
        Math.random,
        paused,
        chasingAircraft,
        localTerrainM,
        inEverestNoFly,
      );

      if (this.encounter.active && this.encounter.visibilityAlpha > 0.01) {
        const view = computeAircraftViewTransform(this.encounter, flight, basis, tan);
        const indicator = computeAircraftScreenIndicator(view.viewPos, tan);
        aircraftActive = true;
        aircraftDistanceM = view.distanceM;
        aircraftLabel = this.encounter.label;
        aircraftCallsign = this.encounter.callsign;
        aircraftScreenX = indicator.screenX;
        aircraftScreenY = indicator.screenY;
        aircraftEdgeAngleDeg = indicator.edgeAngleDeg;

        if (view.inView) {
          aircraftVisible = true;
          aircraftViewPos = view.viewPos;
          this.aircraftAnchor.visible = true;
          this.applyActiveRig(this.encounter);
          activeRig = this.rigs[this.encounter.type];

          this.aircraftAnchor.position.set(view.viewPos[0], view.viewPos[1], view.viewPos[2]);
          _basisZ.set(-view.viewFwd[0], -view.viewFwd[1], -view.viewFwd[2]).normalize();
          _basisY.set(view.viewUp[0], view.viewUp[1], view.viewUp[2]).normalize();
          _basisX.crossVectors(_basisY, _basisZ);
          if (_basisX.lengthSq() < 1e-6) {
            _basisX.set(1, 0, 0);
          } else {
            _basisX.normalize();
          }
          _basisY.crossVectors(_basisZ, _basisX).normalize();
          _m4.makeBasis(_basisX, _basisY, _basisZ);
          this.aircraftAnchor.quaternion.setFromRotationMatrix(_m4);
          this.aircraftAnchor.scale.setScalar(1.0);

          for (const fan of activeRig.fanDisks) {
            fan.rotation.z = this.encounter.propPhase;
          }

          const strobeCycle = this.elapsed % 1.25;
          const strobeOn =
            (strobeCycle > 0.04 && strobeCycle < 0.11) || (strobeCycle > 0.19 && strobeCycle < 0.26);
          for (const sm of activeRig.strobeMats) {
            sm.opacity = (strobeOn ? 1.0 : 0.14) * this.encounter.visibilityAlpha;
          }
          const beaconPulse = 0.18 + 0.82 * Math.pow(0.5 + 0.5 * Math.sin(this.elapsed * 4.2), 4);
          for (const bm of activeRig.beaconMats) {
            bm.opacity = beaconPulse * this.encounter.visibilityAlpha;
          }
          const landingBoost = clamp(0.25 + cel.night * 0.75 + belowDeck * 0.45, 0.25, 1.0);
          for (const lm of activeRig.landingMats) {
            lm.opacity = landingBoost * this.encounter.visibilityAlpha;
          }
          for (const ab of activeRig.afterburnerMats) {
            ab.uniforms.uOpacity.value =
              (0.68 + 0.24 * Math.sin(this.elapsed * 36.0)) * this.encounter.visibilityAlpha;
          }
        } else {
          this.aircraftAnchor.visible = false;
        }
      } else {
        this.aircraftAnchor.visible = false;
      }
    } else {
      this.aircraftAnchor.visible = false;
    }

    // 2A. Step & pack continuous world-space volumetric contrail ribbons + overlapping billowing wake puffs
    stepContrailSimulation(this.contrailSim, this.encounter, dt, aircraftEnabled, paused);
    const trailGlobalAlpha =
      (cel.night > 0.5 ? 0.36 : clamp(0.88 - belowDeck * 0.24, 0.38, 0.90)) *
      this.encounter.visibilityAlpha;
    let contrailRibbonIdxCount = 0;
    let contrailPuffCount = 0;
    if (aircraftEnabled && this.encounter.active && trailGlobalAlpha > 0.01) {
      const packed = packContrailRibbonGeometry(
        this.contrailSim,
        flight,
        basis,
        trailGlobalAlpha,
        this.contrailRibbonPosAttr.array as Float32Array,
        this.contrailRibbonSideAttr.array as Float32Array,
        this.contrailRibbonUvAttr.array as Float32Array,
        this.contrailRibbonMetaAttr.array as Float32Array,
        this.contrailRibbonIndexAttr.array as Uint16Array,
      );
      contrailRibbonIdxCount = packed.indexCount;
      if (contrailRibbonIdxCount > 0) {
        this.contrailRibbonPosAttr.needsUpdate = true;
        this.contrailRibbonSideAttr.needsUpdate = true;
        this.contrailRibbonUvAttr.needsUpdate = true;
        this.contrailRibbonMetaAttr.needsUpdate = true;
        this.contrailRibbonIndexAttr.needsUpdate = true;
        this.contrailRibbonGeo.setDrawRange(0, contrailRibbonIdxCount);
      }

      const cArr = this.contrailCenterAttr.array as Float32Array;
      const mArr = this.contrailMetaAttr.array as Float32Array;
      const sArr = this.contrailSeedAttr.array as Float32Array;
      const puffs = this.contrailSim.puffs;
      for (let i = 0; i < puffs.length; i++) {
        const vis = evaluateContrailPuffVisual(puffs[i], flight, basis, trailGlobalAlpha);
        if (!vis) continue;
        const c3 = contrailPuffCount * 3;
        const m4 = contrailPuffCount * 4;
        cArr[c3 + 0] = vis.viewPos[0];
        cArr[c3 + 1] = vis.viewPos[1];
        cArr[c3 + 2] = vis.viewPos[2];
        mArr[m4 + 0] = vis.radius;
        mArr[m4 + 1] = vis.alpha;
        mArr[m4 + 2] = vis.life01;
        mArr[m4 + 3] = vis.spin;
        sArr[contrailPuffCount] = vis.seed;
        contrailPuffCount++;
      }
      if (contrailPuffCount > 0) {
        this.contrailCenterAttr.needsUpdate = true;
        this.contrailMetaAttr.needsUpdate = true;
        this.contrailSeedAttr.needsUpdate = true;
      }
    }
    this.contrailRibbonMesh.visible = contrailRibbonIdxCount > 0;
    this.contrailMesh.count = contrailPuffCount;
    this.contrailMesh.visible = contrailPuffCount > 0;

    const anyContrailVisible = contrailRibbonIdxCount > 0 || contrailPuffCount > 0;
    if (!aircraftVisible && !anyContrailVisible && !kunRes.visible && !serpentVisible && !wildlifeRes.visible) {
      this.terrainDepthMask.mesh.visible = false;
      this.renderer.clear();
      return {
        active: aircraftActive,
        distanceM: aircraftDistanceM,
        visible: false,
        label: aircraftLabel,
        callsign: aircraftCallsign,
        screenX: aircraftScreenX,
        screenY: aircraftScreenY,
        edgeAngleDeg: aircraftEdgeAngleDeg,
        kun: kunRes,
        serpentVisible: false,
        wildlifeVisible: false,
        nearestWildlife: null,
      };
    }

    // 2B. Update Hardware Z-Buffer Terrain Depth-Occlusion Mesh (pixel-perfectly occludes rear White Serpent coils & hidden flyers behind peaks!)
    this.terrainDepthMask.update(
      heightfield,
      terrainEnabled,
      peakScale,
      flight.x,
      flight.alt,
      flight.z,
      basis,
    );

    // 3. Sync exact perspective FOV & aspect with the WebGL2 cloud ray-marcher!
    const fovDeg = (2 * Math.atan(tan[1]) * 180) / Math.PI;
    const aspect = tan[0] / Math.max(tan[1], 1e-4);
    if (Math.abs(this.camera.fov - fovDeg) > 0.02 || Math.abs(this.camera.aspect - aspect) > 0.002) {
      this.camera.fov = fovDeg;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    // 4. Sync real-time PBR solar, sunset, overcast, night, aerial fog & lightning illumination
    const sunView = worldVecToThreeView(cel.lightDir, basis);
    this.sunLight.position.set(sunView[0] * 1200, sunView[1] * 1200, sunView[2] * 1200);

    const sunHigh = smoothstep(-0.04, 0.34, cel.sunEl);
    const sunsetWarmth = (1 - sunHigh) * (1 - cel.night);
    const overcastAtten = 1 - belowDeck * 0.5;

    if (cel.night > 0.5) {
      _sunColor.setRGB(0.72, 0.84, 1.0);
      this.sunLight.intensity = 1.45;
      _skyColor.setRGB(0.24, 0.35, 0.56);
      _groundColor.setRGB(0.08, 0.11, 0.19);
      this.hemiLight.intensity = 0.92;
      _rimColor.setRGB(0.58, 0.76, 1.0);
      this.rimLight.intensity = 0.85;
      _trailColor.setRGB(0.56, 0.68, 0.88);
      _fogColor.setRGB(0.09, 0.13, 0.22);
      this.contrailUniforms.uShadowColor.value.setRGB(0.18, 0.24, 0.38);
    } else {
      _sunColor.setRGB(1.0, 0.72 + sunHigh * 0.26, 0.44 + sunHigh * 0.54);
      this.sunLight.intensity = (2.25 + sunsetWarmth * 0.95) * overcastAtten;
      _skyColor.setRGB(
        0.54 + sunsetWarmth * 0.4,
        0.72 - sunsetWarmth * 0.15,
        0.95 - sunsetWarmth * 0.32,
      );
      _groundColor.setRGB(
        0.48 + sunsetWarmth * 0.3,
        0.44 + sunsetWarmth * 0.08,
        0.46 - sunsetWarmth * 0.14,
      );
      this.hemiLight.intensity = 1.06 + (1 - overcastAtten) * 0.36;
      _rimColor.setRGB(1.0, 0.66 + sunHigh * 0.28, 0.38 + sunHigh * 0.42);
      this.rimLight.intensity = (0.95 + sunsetWarmth * 1.05) * overcastAtten;
      _trailColor.setRGB(1.0, 0.86 + sunHigh * 0.14, 0.74 + sunHigh * 0.26);
      _fogColor.setRGB(
        (0.68 + sunsetWarmth * 0.26) * (0.72 + 0.28 * overcastAtten),
        (0.75 - sunsetWarmth * 0.08) * (0.74 + 0.26 * overcastAtten),
        (0.86 - sunsetWarmth * 0.24) * (0.78 + 0.22 * overcastAtten),
      );
      this.contrailUniforms.uShadowColor.value.setRGB(
        (0.62 + sunsetWarmth * 0.16) * (0.8 + 0.2 * overcastAtten),
        (0.71 - sunsetWarmth * 0.04) * (0.8 + 0.2 * overcastAtten),
        (0.84 - sunsetWarmth * 0.16) * (0.82 + 0.18 * overcastAtten),
      );
    }

    this.sunLight.color.copy(_sunColor);
    this.hemiLight.color.copy(_skyColor);
    this.hemiLight.groundColor.copy(_groundColor);
    this.rimLight.color.copy(_rimColor);
    this.rimLight.position.set(-sunView[0] * 900, 480, 560);
    this.contrailUniforms.uLitColor.value.copy(_trailColor);
    this.contrailUniforms.uSunDirView.value.set(sunView[0], sunView[1], sunView[2]).normalize();
    this.contrailUniforms.uTime.value = this.elapsed;
    this.fog.color.copy(_fogColor);

    if (activeRig?.fuselageMat) {
      activeRig.fuselageMat.emissiveIntensity =
        0.08 + cel.night * 1.45 + sunsetWarmth * 0.48 + belowDeck * 0.38;
    }

    // Electric blue-white lightning flash bounce
    this.flashLight.intensity = peakFlash * 42.0;
    if (aircraftViewPos) {
      this.flashLight.position.set(aircraftViewPos[0] + 45, aircraftViewPos[1] + 55, aircraftViewPos[2] - 30);
    } else if (kunRes.visible) {
      this.flashLight.position.set(
        this.kun.root.position.x + 180,
        this.kun.root.position.y + 240,
        this.kun.root.position.z - 150,
      );
    }

    this.renderer.render(this.scene, this.camera);
    return {
      active: aircraftActive,
      distanceM: aircraftDistanceM,
      visible: aircraftVisible || anyContrailVisible,
      label: aircraftLabel,
      callsign: aircraftCallsign,
      screenX: aircraftScreenX,
      screenY: aircraftScreenY,
      edgeAngleDeg: aircraftEdgeAngleDeg,
      kun: kunRes,
      serpentVisible,
      wildlifeVisible: wildlifeRes.visible,
      nearestWildlife: wildlifeRes.nearestVisibleGroup,
    };
  }

  public dispose() {
    this.kun.dispose();
    this.serpents.dispose();
    this.wildlife.dispose();
    this.terrainDepthMask.dispose();
    this.envRT.dispose();
    this.textures.forEach((t) => t.dispose());
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
    this.renderer.dispose();
  }
}
