import * as THREE from 'three';
import { clamp, WORLD_WRAP, type CameraBasis } from './presets';
import { worldVecToThreeView } from './aircraftKinematics';
import {
  SNOW_SERPENT_SPECS,
  type SerpentPose,
  type SnowSerpentSpec,
} from './serpentKinematics';
import type { AlpineHeightfield } from './terrainHeightfield';

const EARTH_RADIUS_M = 6360000;
const RADIAL_SEGS = 44;
const RINGS_PER_SERPENT_MAX = 224;
/** Scale tile counts calibrated so each individual scale measures ~8-12 m wide on a 48-76 m trunk! */
const SCALE_COLS_AROUND = 22;
const SCALE_ROWS_PER_TILE = 10;
const BODY_V_REPEAT = 28;

interface SerpentPbrMaps {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  headAlbedo: THREE.CanvasTexture;
  headBump: THREE.CanvasTexture;
  headRoughness: THREE.CanvasTexture;
  eyeIris: THREE.CanvasTexture;
}

function wrapDelta(a: number, b: number, wrap = WORLD_WRAP): number {
  let d = ((a - b) % wrap + wrap) % wrap;
  if (d > wrap * 0.5) d -= wrap;
  return d;
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Generates ultra-photorealistic 1024x1024 procedural White-Jade Ice-Rock Scale PBR maps
 * (Albedo, linear Bump/Height, linear Roughness) + 512x512 Frozen Glacial-Lake Mirror Eye Iris.
 *
 * Calibrated for colossal 8-12 m wide tilted white-jade scales with multi-meter deep shadowed crevices
 * so the White Serpent reads with breathtaking 3D architectural relief even against bright mountain snow!
 */
function buildSerpentPbrMaps(): SerpentPbrMaps {
  const W = 1024;
  const H = 1024;

  const albCanvas = document.createElement('canvas');
  albCanvas.width = W;
  albCanvas.height = H;
  const albCtx = albCanvas.getContext('2d')!;
  const albImg = albCtx.createImageData(W, H);

  const bmpCanvas = document.createElement('canvas');
  bmpCanvas.width = W;
  bmpCanvas.height = H;
  const bmpCtx = bmpCanvas.getContext('2d')!;
  const bmpImg = bmpCtx.createImageData(W, H);

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = W;
  rghCanvas.height = H;
  const rghCtx = rghCanvas.getContext('2d')!;
  const rghImg = rghCtx.createImageData(W, H);

  const albData = albImg.data;
  const bmpData = bmpImg.data;
  const rghData = rghImg.data;

  const COLS = SCALE_COLS_AROUND;
  const ROWS = SCALE_ROWS_PER_TILE;

  for (let py = 0; py < H; py++) {
    const v = py / H;
    for (let px = 0; px < W; px++) {
      const u = px / W;
      const idx = (py * W + px) * 4;

      // Distance from ventral midline (u = 0.5) vs dorsal spine walkway (u = 0 or 1)
      const distVentral = Math.abs(u - 0.5); // 0 at belly center, 0.5 at dorsal spine
      const dorsalMask = clamp((distVentral - 0.30) / 0.20, 0, 1);
      const bellyBlend = 1 - clamp((distVentral - 0.11) / 0.045, 0, 1);

      // ---- 1. Colossal 8-12m Tilted White-Jade Ice-Rock Diamond Scales ----
      const gy = v * ROWS;
      const rowIdx = Math.floor(gy);
      const fy = gy - rowIdx; // 0 (anterior tucked root) .. 1 (posterior overhanging ice-rock lip!)
      const rowShift = (rowIdx & 1) * 0.5;
      const gx = u * COLS + rowShift;
      const colIdx = Math.floor(gx);
      const fx = gx - colIdx - 0.5; // -0.5..+0.5 across single 10m scale width

      // Tightly interlocking hexagonal-diamond white-jade armor slabs (real reptile imbrication — crisp dark canyon seams, not wide gaps!)
      const widthAtY = 0.56 * (1 - 0.38 * Math.pow(fy, 1.65)) * (0.80 + 0.20 * Math.min(1, fy * 4.5));
      const nx = Math.abs(fx) / Math.max(widthAtY, 0.08);
      const ny = (fy - 0.48) * 1.02;
      const scaleDist = Math.hypot(nx * 0.86, ny * 0.94);

      // Tight, razor-sharp multi-meter shadowed canyon seam around tightly interlocking 10m white-jade slabs!
      const slabMask = 1 - clamp((scaleDist - 0.85) / 0.09, 0, 1);
      const deepCanyon = clamp((scaleDist - 0.86) / 0.11, 0, 1);
      const bevelRim = clamp(1 - Math.abs(scaleDist - 0.82) / 0.075, 0, 1);
      // Crisp drop-shadow cast directly beneath the overhanging posterior tip of the scale in front (fy < 0.22)
      const overhangShadow = clamp(1 - fy / 0.22, 0, 1) * 0.52;

      // Prominent sculpted central keel ridge down each 10m white-jade slab
      const keel =
        Math.exp(-Math.pow(fx / 0.085, 2)) *
        clamp((fy - 0.12) / 0.20, 0, 1) *
        clamp((0.93 - fy) / 0.16, 0, 1) *
        slabMask;

      // Subtle mineral jade veining & crystalline rock micro-texture inside each 10m platform
      const cellRand = hash2((colIdx % COLS) + 17, (rowIdx % ROWS) + 31);
      const rockFissure = Math.sin(fx * 22.0 + fy * 17.0 + cellRand * 12.0) * 0.5 + 0.5;
      const jadeVein = Math.pow(Math.max(0, 1 - Math.abs(rockFissure - 0.5) * 9.0), 2.2) * slabMask * 0.11;
      const microGrain = (hash2(px * 0.43, py * 0.43) - 0.5) * 0.055;

      // Subtle silver-glacial dorsal diamond banding so the 76m body reads vividly against white snow!
      const bandWave = 0.5 + 0.5 * Math.cos(v * Math.PI * 2.0 + Math.cos(distVentral * Math.PI * 3.0) * 0.9);
      const glacierBand = (0.25 + 0.75 * dorsalMask) * Math.pow(bandWave, 2.2) * 0.14;

      // Crisp wind-blown alpine snow accumulation resting on the tucked anterior shelf of dorsal scales
      const snowShelf =
        dorsalMask *
        clamp(1 - Math.abs(fy - 0.18) / 0.13, 0, 1) *
        slabMask *
        clamp(0.45 + hash2(Math.floor(px * 0.2), Math.floor(py * 0.2)) * 0.7, 0, 1) *
        0.34;

      // Dramatic height profile: deep canyon floor (0.04) rising sharply up tilted overhanging slab (0.96)
      const tiltedRamp = (0.30 + 0.50 * fy) * slabMask;
      const dome = Math.sqrt(Math.max(0, 1 - Math.min(1, scaleDist * scaleDist * 0.92))) * 0.20 * slabMask;
      const scaleHeight = clamp(
        0.04 + tiltedRamp + dome + keel * 0.24 - deepCanyon * 0.36,
        0,
        1,
      );

      // High-contrast White-Jade Ice-Rock Albedo with deep glacial slate-jade crevices so scales pop against snow:
      const jadeBase = 0.85 + cellRand * 0.06 - glacierBand * 1.15 + keel * 0.075 + bevelRim * 0.05 + microGrain;
      const creviceAO = (1 - deepCanyon * 0.86) * (1 - overhangShadow * 0.56);

      let rCol = (jadeBase * 0.89 - jadeVein * 0.30 - glacierBand * 0.22) * creviceAO + deepCanyon * 0.05;
      let gCol = (jadeBase * 0.94 - jadeVein * 0.10 - glacierBand * 0.09) * creviceAO + deepCanyon * 0.09;
      let bCol = (jadeBase * 0.99 + jadeVein * 0.14) * creviceAO + deepCanyon * 0.14;

      // Subtle alpine frost-snow sitting cleanly in dorsal ledges
      rCol = rCol * (1 - snowShelf) + 0.95 * snowShelf;
      gCol = gCol * (1 - snowShelf) + 0.97 * snowShelf;
      bCol = bCol * (1 - snowShelf) + 0.99 * snowShelf;

      // Roughness: polished white-jade ice facet (0.22) vs deep shadowed stone canyon (0.88) & powdery snow (0.76)
      let rough =
        0.21 +
        deepCanyon * 0.68 +
        overhangShadow * 0.24 -
        keel * 0.06 +
        snowShelf * 0.54 +
        (cellRand - 0.5) * 0.05;
      let heightVal = scaleHeight;

      // ---- 2. Broad Transverse Ventral Belly Scutes (Ancient Ivory Glacier Plates) ----
      if (bellyBlend > 0.001) {
        const scuteRows = ROWS * 1.6;
        const sv = v * scuteRows;
        const sfy = sv - Math.floor(sv);
        const scutePlate = clamp(sfy / 0.16, 0, 1) * clamp((1 - sfy) / 0.08, 0, 1);
        const scuteRand = hash2(Math.floor(sv) + 9, 41);
        const scuteH = clamp(0.10 + scutePlate * 0.66 + sfy * 0.18, 0, 1);
        const bAO = 0.34 + 0.66 * scutePlate;

        const bLum = (0.84 + scuteRand * 0.05) * bAO;
        const bR = bLum * 0.95;
        const bG = bLum * 0.92;
        const bB = bLum * 0.87;
        const bRough = 0.26 + (1 - scutePlate) * 0.54;

        rCol = rCol * (1 - bellyBlend) + bR * bellyBlend;
        gCol = gCol * (1 - bellyBlend) + bG * bellyBlend;
        bCol = bCol * (1 - bellyBlend) + bB * bellyBlend;
        heightVal = heightVal * (1 - bellyBlend) + scuteH * bellyBlend;
        rough = rough * (1 - bellyBlend) + bRough * bellyBlend;
      }

      albData[idx + 0] = Math.round(clamp(rCol, 0, 1) * 255);
      albData[idx + 1] = Math.round(clamp(gCol, 0, 1) * 255);
      albData[idx + 2] = Math.round(clamp(bCol, 0, 1) * 255);
      albData[idx + 3] = 255;

      const bByte = Math.round(clamp(heightVal, 0, 1) * 255);
      bmpData[idx + 0] = bByte;
      bmpData[idx + 1] = bByte;
      bmpData[idx + 2] = bByte;
      bmpData[idx + 3] = 255;

      const rByte = Math.round(clamp(rough, 0.14, 0.94) * 255);
      rghData[idx + 0] = rByte;
      rghData[idx + 1] = rByte;
      rghData[idx + 2] = rByte;
      rghData[idx + 3] = 255;
    }
  }

  albCtx.putImageData(albImg, 0, 0);
  bmpCtx.putImageData(bmpImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  const albedo = new THREE.CanvasTexture(albCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, BODY_V_REPEAT);
  albedo.anisotropy = 8;

  const bump = new THREE.CanvasTexture(bmpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(1, BODY_V_REPEAT);
  bump.anisotropy = 8;

  const roughness = new THREE.CanvasTexture(rghCanvas);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(1, BODY_V_REPEAT);
  roughness.anisotropy = 8;

  // Separate UV-repeat clones for the 148m skull so head shields scale proportionally (~6-9m cranial plates!)
  const headAlbedo = albedo.clone();
  headAlbedo.repeat.set(1, 1.35);
  headAlbedo.needsUpdate = true;

  const headBump = bump.clone();
  headBump.repeat.set(1, 1.35);
  headBump.needsUpdate = true;

  const headRoughness = roughness.clone();
  headRoughness.repeat.set(1, 1.35);
  headRoughness.needsUpdate = true;

  // ---- 3. 10-15m Frozen Glacial-Lake Mirror Vertical-Slit Eye Iris (512x512) ----
  const eyeCanvas = document.createElement('canvas');
  eyeCanvas.width = 512;
  eyeCanvas.height = 512;
  const ectx = eyeCanvas.getContext('2d')!;
  const cx = 256;
  const cy = 256;

  // Deep obsidian-charcoal scleral rim framing the giant ice-lake mirror
  ectx.fillStyle = '#070b10';
  ectx.fillRect(0, 0, 512, 512);

  // Luminous frozen glacial-lake cyan-silver + crystalline pale-amber mirror iris!
  const grad = ectx.createRadialGradient(cx, cy, 14, cx, cy, 240);
  grad.addColorStop(0.0, '#fff7d4');
  grad.addColorStop(0.24, '#bfefff');
  grad.addColorStop(0.52, '#6cc6e8');
  grad.addColorStop(0.76, '#2b6f96');
  grad.addColorStop(0.90, '#0e283c');
  grad.addColorStop(1.0, '#05090e');
  ectx.fillStyle = grad;
  ectx.beginPath();
  ectx.arc(cx, cy, 242, 0, Math.PI * 2);
  ectx.fill();

  // Frozen glacial-lake ice-crystal radial stroma & golden-cyan specular fibers
  for (let i = 0; i < 280; i++) {
    const a = (i / 280) * Math.PI * 2 + hash2(i, 3) * 0.035;
    const r0 = 26 + hash2(i, 7) * 48;
    const r1 = 178 + hash2(i, 11) * 58;
    ectx.strokeStyle =
      i % 4 === 0
        ? 'rgba(255, 248, 214, 0.46)'
        : i % 4 === 1
          ? 'rgba(182, 240, 255, 0.42)'
          : i % 4 === 2
            ? 'rgba(18, 52, 78, 0.44)'
            : 'rgba(255, 206, 108, 0.30)';
    ectx.lineWidth = 1.2 + hash2(i, 19) * 2.5;
    ectx.beginPath();
    ectx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ectx.lineTo(cx + Math.cos(a + 0.02) * r1, cy + Math.sin(a + 0.02) * r1);
    ectx.stroke();
  }

  // Subtle mirror horizon reflection sheen across upper half of the glacial eye
  const skyRefl = ectx.createLinearGradient(0, 30, 0, 256);
  skyRefl.addColorStop(0.0, 'rgba(235, 248, 255, 0.42)');
  skyRefl.addColorStop(0.55, 'rgba(195, 234, 255, 0.14)');
  skyRefl.addColorStop(1.0, 'rgba(195, 234, 255, 0)');
  ectx.fillStyle = skyRefl;
  ectx.beginPath();
  ectx.arc(cx, cy, 224, Math.PI, Math.PI * 2);
  ectx.fill();

  // Razor-sharp abyssal obsidian vertical viper slit pupil (dramatic dark ice-fissure across the 14m glacial mirror!)
  ectx.fillStyle = '#010205';
  ectx.beginPath();
  ectx.ellipse(cx, cy, 34, 206, 0, 0, Math.PI * 2);
  ectx.fill();

  // Subtle crystalline ice-blue inner rim framing the obsidian slit
  ectx.strokeStyle = 'rgba(205, 240, 255, 0.45)';
  ectx.lineWidth = 3;
  ectx.beginPath();
  ectx.ellipse(cx, cy, 36, 208, 0, 0, Math.PI * 2);
  ectx.stroke();

  // Crisp alpine sun catchlight glinting on the frozen lake mirror
  ectx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ectx.beginPath();
  ectx.ellipse(cx - 64, cy - 72, 26, 16, -0.45, 0, Math.PI * 2);
  ectx.fill();

  const eyeIris = new THREE.CanvasTexture(eyeCanvas);
  eyeIris.colorSpace = THREE.SRGBColorSpace;
  eyeIris.anisotropy = 4;

  return { albedo, bump, roughness, headAlbedo, headBump, headRoughness, eyeIris };
}

/**
 * Builds an anatomically sculpted, ultra-photorealistic colossal pit-viper / mythic snow-serpent
 * upper skull in normalized head units:
 *   X in [-0.5 .. +0.5] (scaled by headWidthM ~ 62-70 m)
 *   Y in [-0.36 .. +0.64] (scaled by headHeightM ~ 36-42 m)
 *   Z in [-0.16 .. +1.0] (scaled by headLengthM ~ 124-148 m, 0 = neck occiput, +1.0 = snout tip)
 *
 * Winding is strictly outward right-handed `(a, b, d, b, c, d)` so normals & clearcoat lighting are 100% solid!
 */
function buildSerpentSkullGeometry(): THREE.BufferGeometry {
  const stations = 30;
  const radSegs = 36;
  const positions = new Float32Array(stations * (radSegs + 1) * 3);
  const uvs = new Float32Array(stations * (radSegs + 1) * 2);
  const indices: number[] = [];

  for (let i = 0; i < stations; i++) {
    const t = i / (stations - 1); // 0 = neck base (-0.16) .. 1 = chiseled snout tip (+1.0)
    const z = -0.16 + t * 1.16;

    // Iconic monumental spade/lancehead viper proportions:
    // Broad flaring temporal jaw muscles at t~0.24 (full 70m width), long armored nasal bridge tapering to snout
    let halfW: number;
    let dorsalH: number;
    let ventralH: number;
    if (t < 0.25) {
      const k = t / 0.25;
      const ease = Math.sin(k * Math.PI * 0.5);
      halfW = 0.34 + 0.16 * ease; // Swells cleanly from muscular neck to full 0.50 (70 m wide!)
      dorsalH = 0.44 + 0.14 * ease;
      ventralH = 0.24 + 0.08 * ease;
    } else if (t < 0.78) {
      const k = (t - 0.25) / 0.53;
      halfW = 0.50 - 0.23 * Math.pow(k, 1.08); // Broad nasal bridge!
      dorsalH = 0.58 - 0.20 * Math.pow(k, 0.92);
      ventralH = 0.32 - 0.14 * k;
    } else {
      const k = (t - 0.78) / 0.22;
      const cap = Math.sqrt(Math.max(0.002, 1 - k * k * 0.97));
      halfW = 0.27 * cap;
      dorsalH = 0.38 * cap;
      ventralH = 0.18 * cap;
    }

    // Overhanging supraorbital brow ridge cliffs right above the 14m glacial-mirror eyes (t ~ 0.42..0.64)
    const browEnv = Math.exp(-Math.pow((t - 0.51) / 0.11, 2));
    // Median cranial valley between temporal muscles (t ~ 0.14..0.38)
    const crownValley = Math.exp(-Math.pow((t - 0.26) / 0.13, 2));
    // Sculpted canthus rostralis ridge running forward along the broad nasal bridge (t ~ 0.54..0.86)
    const nasalBridgeEnv = Math.exp(-Math.pow((t - 0.69) / 0.16, 2));
    // Recessed loreal heat-pit & nostril cleft near anterior snout (t ~ 0.76..0.86)
    const nostrilIndent = Math.exp(-Math.pow((t - 0.81) / 0.045, 2));

    for (let j = 0; j <= radSegs; j++) {
      const u = j / radSegs;
      const phi = u * Math.PI * 2; // 0 = dorsal crown, PI/2 = right cheek, PI = ventral upper palate
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const absSin = Math.abs(sinP);

      let x = sinP * halfW;
      let y = cosP >= 0 ? cosP * dorsalH : cosP * ventralH;

      // Broad, flat-arched armored nasal bridge & crown ("站在它的鼻梁上，甚至看不到它下颌的全貌")
      if (cosP > 0.72) {
        const flatTop = Math.pow((cosP - 0.72) / 0.28, 1.4);
        y -= flatTop * 0.065;
      }

      // Crisp angular canthus rostralis ridge edging the broad nasal bridge
      if (cosP > 0.35 && cosP < 0.82 && absSin > 0.48) {
        const canthus = Math.exp(-Math.pow((cosP - 0.62) / 0.15, 2));
        x += Math.sign(sinP) * nasalBridgeEnv * canthus * 0.048;
        y += nasalBridgeEnv * canthus * 0.042;
      }

      // Heavy overhanging supraorbital brow cliffs casting real shadow over the recessed eye sockets
      if (cosP > 0.22 && cosP < 0.82 && absSin > 0.52) {
        const browRidge = Math.exp(-Math.pow((cosP - 0.56) / 0.15, 2));
        x += Math.sign(sinP) * browEnv * browRidge * 0.088;
        y += browEnv * browRidge * 0.075;
      }

      // Deep recessed orbital socket tucked cleanly beneath the overhanging brow ridge
      if (cosP > -0.18 && cosP < 0.34 && absSin > 0.70) {
        const socket = Math.exp(-Math.pow((cosP - 0.08) / 0.18, 2)) * browEnv;
        x -= Math.sign(sinP) * socket * 0.085;
      }

      // Median dorsal sulcus between the two muscular temporal jaw lobes
      if (cosP > 0.68) {
        const centerFactor = Math.pow((cosP - 0.68) / 0.32, 1.6);
        y -= crownValley * centerFactor * 0.075;
      }

      // Recessed nostril & viper heat-pit clefts along the snout sides
      if (cosP > 0.04 && cosP < 0.48 && absSin > 0.55) {
        x -= Math.sign(sinP) * nostrilIndent * 0.042;
      }

      // Clean chiseled upper-lip jawline contour (tucks flush onto the lower mandible!)
      if (cosP < -0.10) {
        y = Math.max(y, -ventralH * 0.58);
      }

      const vIdx = i * (radSegs + 1) + j;
      positions[vIdx * 3 + 0] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;

      uvs[vIdx * 2 + 0] = u;
      uvs[vIdx * 2 + 1] = t;
    }
  }

  // Strictly outward right-handed triangle winding `(a, b, d, b, c, d)`!
  for (let i = 0; i < stations - 1; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * (radSegs + 1) + j;
      const b = (i + 1) * (radSegs + 1) + j;
      const c = (i + 1) * (radSegs + 1) + (j + 1);
      const d = i * (radSegs + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the tightly fitted muscular lower mandible sitting flush beneath the upper skull
 * (zero floating gap — forms a single monolithic predator head with a crisp shadowed mouth crease!).
 */
function buildSerpentJawGeometry(): THREE.BufferGeometry {
  const stations = 18;
  const radSegs = 22;
  const positions = new Float32Array(stations * (radSegs + 1) * 3);
  const uvs = new Float32Array(stations * (radSegs + 1) * 2);
  const indices: number[] = [];

  for (let i = 0; i < stations; i++) {
    const t = i / (stations - 1);
    const z = -0.12 + t * 1.04;
    const cap = t > 0.74 ? Math.sqrt(Math.max(0.004, 1 - Math.pow((t - 0.74) / 0.26, 2) * 0.96)) : 1;
    const halfW = (0.43 - 0.19 * t) * cap;
    const thickY = (0.24 - 0.08 * t) * cap;

    for (let j = 0; j <= radSegs; j++) {
      const u = j / radSegs;
      const phi = u * Math.PI * 2;
      const x = Math.sin(phi) * halfW;
      const cosP = Math.cos(phi);
      // Nestled tightly up against the upper palate (-0.14) with deep muscular throat underneath
      const y = (cosP >= 0 ? cosP * thickY * 0.28 : cosP * thickY) - 0.17;
      const vIdx = i * (radSegs + 1) + j;
      positions[vIdx * 3 + 0] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;
      uvs[vIdx * 2 + 0] = 0.5 + (u - 0.5) * 0.28; // Broad ivory chin/throat scutes
      uvs[vIdx * 2 + 1] = t * 0.9;
    }
  }

  // Strictly outward right-handed winding `(a, b, d, b, c, d)`!
  for (let i = 0; i < stations - 1; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * (radSegs + 1) + j;
      const b = (i + 1) * (radSegs + 1) + j;
      const c = (i + 1) * (radSegs + 1) + (j + 1);
      const d = i * (radSegs + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a gently curved hemispherical lens disc facing strictly +Z with exact planar radial UVs
 * (zero sphere-pole distortion so the 10-15m vertical viper slit pupil is razor-sharp & centered!).
 */
function buildEyeLensGeometry(radius: number, domeDepth: number, segs = 28): THREE.BufferGeometry {
  const rings = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Center apex vertex
  positions.push(0, 0, domeDepth);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    const z = domeDepth * Math.sqrt(Math.max(0, 1 - frac * frac * 0.92));
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const x = Math.cos(ang) * rad;
      const y = Math.sin(ang) * rad;
      positions.push(x, y, z);
      uvs.push(0.5 + (x / (radius * 2)), 0.5 + (y / (radius * 2)));
    }
  }

  // Inner fan
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + s, 1 + next);
  }
  // Outer rings
  for (let r = 1; r < rings; r++) {
    const baseA = 1 + (r - 1) * segs;
    const baseB = 1 + r * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(baseA + s, baseB + s, baseB + next);
      indices.push(baseA + s, baseB + next, baseA + next);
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
 * Creates a single monumental White Serpent head rig scaled to exact physical meters:
 * 124-148 m long x 62-70 m wide x 36-42 m tall, with recessed 11-14 m glacial-lake mirror vertical-slit eyes,
 * sculpted dark eyelid bezels, dark nostril/mouth clefts, overlapping occipital white-jade shields, and forked tongue.
 */
function buildSerpentHeadRig(
  skullGeo: THREE.BufferGeometry,
  jawGeo: THREE.BufferGeometry,
  headHideMat: THREE.MeshPhysicalMaterial,
  crownMat: THREE.MeshPhysicalMaterial,
  darkCleftMat: THREE.MeshStandardMaterial,
  eyeMat: THREE.MeshPhysicalMaterial,
  corneaMat: THREE.MeshPhysicalMaterial,
  tongueMat: THREE.MeshStandardMaterial,
  spec: SnowSerpentSpec,
): { group: THREE.Group; jaw: THREE.Mesh; tongue: THREE.Group; geometries: THREE.BufferGeometry[] } {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];

  const W = spec.headWidthM; // ~70 m
  const H = spec.headHeightM; // ~42 m
  const L = spec.headLengthM; // ~148 m
  const eyeR = spec.eyeDiameterM * 0.5; // ~7.0 m radius => 14 m glacial-mirror eye!

  const skull = new THREE.Mesh(skullGeo, headHideMat);
  skull.scale.set(W, H, L);
  group.add(skull);

  const jaw = new THREE.Mesh(jawGeo, headHideMat);
  jaw.scale.set(W, H, L);
  group.add(jaw);

  // Sleek tapered dark inner oral-cavity shadow tucked cleanly INSIDE the curved labial bite line (zero boxy overhang!)
  const mouthCleftGeo = new THREE.ConeGeometry(W * 0.34, L * 0.86, 16);
  mouthCleftGeo.rotateX(Math.PI * 0.5);
  mouthCleftGeo.scale(1.0, 0.14, 1.0);
  geometries.push(mouthCleftGeo);
  const mouthCleft = new THREE.Mesh(mouthCleftGeo, darkCleftMat);
  mouthCleft.position.set(0, -H * 0.135, L * 0.44);
  group.add(mouthCleft);

  // Recessed 10-15 m Glacial-Lake Mirror Vertical-Slit Eyes tucked cleanly under the overhanging brow cliffs!
  const irisGeo = buildEyeLensGeometry(eyeR, eyeR * 0.34, 28);
  const corneaGeo = buildEyeLensGeometry(eyeR * 1.03, eyeR * 0.46, 28);
  const bezelGeo = new THREE.TorusGeometry(eyeR * 1.04, eyeR * 0.18, 10, 28);
  const nostrilGeo = new THREE.SphereGeometry(W * 0.032, 10, 8);
  geometries.push(irisGeo, corneaGeo, bezelGeo, nostrilGeo);

  for (const side of [-1, 1] as const) {
    const eyeGroup = new THREE.Group();
    // Recessed cleanly inside the sculpted orbital socket beneath the overhanging brow cliff
    eyeGroup.position.set(side * W * 0.375, H * 0.085, L * 0.455);
    eyeGroup.rotation.y = side * (Math.PI * 0.43);
    eyeGroup.rotation.x = -0.05;

    // Dark sculpted obsidian-slate orbital eyelid bezel framing the 14m ice-lake mirror
    const bezel = new THREE.Mesh(bezelGeo, darkCleftMat);
    bezel.scale.set(1.06, 0.96, 0.7);
    eyeGroup.add(bezel);

    // 14m Frozen Glacial-Lake Mirror Iris (facing strictly +Z outward, zero distortion!)
    const iris = new THREE.Mesh(irisGeo, eyeMat);
    eyeGroup.add(iris);

    // High-gloss curved glacial-mirror cornea dome
    const cornea = new THREE.Mesh(corneaGeo, corneaMat);
    cornea.position.z = 0.25;
    eyeGroup.add(cornea);

    group.add(eyeGroup);

    // Dark recessed nostril clefts near anterior snout tip
    const nostril = new THREE.Mesh(nostrilGeo, darkCleftMat);
    nostril.position.set(side * W * 0.215, H * 0.065, L * 0.79);
    nostril.scale.set(0.55, 0.75, 1.65);
    group.add(nostril);

    // Pit-viper heat-sensing loreal pit tucked between eye and nostril
    const heatPit = new THREE.Mesh(nostrilGeo, darkCleftMat);
    heatPit.position.set(side * W * 0.285, -H * 0.015, L * 0.66);
    heatPit.scale.set(0.55, 0.8, 1.15);
    group.add(heatPit);
  }

  // Sweeping layered white-jade occipital & temporal armor shields merging the 70m skull into the 76m neck
  const shieldGeo = new THREE.ConeGeometry(W * 0.095, L * 0.145, 5);
  shieldGeo.scale(1.0, 1.0, 0.32);
  geometries.push(shieldGeo);

  for (let i = 0; i < 6; i++) {
    const k = i / 5;
    const plate = new THREE.Mesh(shieldGeo, crownMat);
    plate.position.set(0, H * (0.49 - k * 0.08), L * (0.15 - k * 0.09));
    plate.rotation.x = -1.24 - k * 0.10;
    const sc = 1.0 - k * 0.28;
    plate.scale.set(sc * 1.15, sc, sc);
    group.add(plate);
  }

  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 4; i++) {
      const k = i / 3;
      const cheekPlate = new THREE.Mesh(shieldGeo, crownMat);
      cheekPlate.position.set(
        side * W * (0.43 - k * 0.045),
        H * (0.28 - k * 0.07),
        L * (0.26 - k * 0.11),
      );
      cheekPlate.rotation.x = -1.26;
      cheekPlate.rotation.z = -side * (0.58 + k * 0.14);
      const sc = 0.92 - k * 0.18;
      cheekPlate.scale.set(sc * 0.76, sc * 0.95, sc * 0.65);
      group.add(cheekPlate);
    }
  }

  // Delicate animated forked crimson tongue emerging cleanly from the anterior rostral notch
  const tongue = new THREE.Group();
  tongue.position.set(0, -H * 0.11, L * 0.94);
  const stemGeo = new THREE.CylinderGeometry(W * 0.008, W * 0.014, L * 0.28, 8);
  stemGeo.rotateX(Math.PI * 0.5);
  const tineGeo = new THREE.ConeGeometry(W * 0.007, L * 0.14, 6);
  tineGeo.rotateX(Math.PI * 0.5);
  geometries.push(stemGeo, tineGeo);

  const stem = new THREE.Mesh(stemGeo, tongueMat);
  stem.position.z = L * 0.14;
  tongue.add(stem);

  for (const side of [-1, 1] as const) {
    const tine = new THREE.Mesh(tineGeo, tongueMat);
    tine.position.set(side * W * 0.045, -H * 0.01, L * 0.33);
    tine.rotation.y = side * 0.42;
    tongue.add(tine);
  }
  tongue.visible = false;
  group.add(tongue);

  return { group, jaw, tongue, geometries };
}

interface SerpentMeshInstance {
  spec: SnowSerpentSpec;
  root: THREE.Group;
  bodyGeo: THREE.BufferGeometry;
  bodyPos: Float32Array;
  bodyMesh: THREE.Mesh;
  headGroup: THREE.Group;
  jaw: THREE.Mesh;
  tongue: THREE.Group;
  extraGeos: THREE.BufferGeometry[];
}

/**
 * Manages all colossal Snow-Mountain White Serpents inside the shared Three.js overlay scene.
 * Zero per-frame allocations: deforms pre-allocated BufferGeometry vertex buffers directly in-place.
 */
export class SnowSerpentFleet {
  public readonly root = new THREE.Group();
  private readonly maps: SerpentPbrMaps;
  private readonly hideMat: THREE.MeshPhysicalMaterial;
  private readonly headHideMat: THREE.MeshPhysicalMaterial;
  private readonly crownMat: THREE.MeshPhysicalMaterial;
  private readonly darkCleftMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshPhysicalMaterial;
  private readonly corneaMat: THREE.MeshPhysicalMaterial;
  private readonly tongueMat: THREE.MeshStandardMaterial;
  private readonly skullGeo: THREE.BufferGeometry;
  private readonly jawGeo: THREE.BufferGeometry;
  private readonly instances: SerpentMeshInstance[] = [];

  // Reusable scratch math objects (zero GC per frame)
  private readonly _tan = new THREE.Vector3();
  private readonly _prevTan = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _headMat = new THREE.Matrix4();
  private readonly _headX = new THREE.Vector3();
  private readonly _headY = new THREE.Vector3();
  private readonly _headZ = new THREE.Vector3();

  constructor() {
    this.maps = buildSerpentPbrMaps();

    this.hideMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xf1f6fa),
      map: this.maps.albedo,
      bumpMap: this.maps.bump,
      bumpScale: 16.5,
      roughnessMap: this.maps.roughness,
      roughness: 0.92,
      metalness: 0.05,
      clearcoat: 0.52,
      clearcoatRoughness: 0.22,
      sheen: 0.36,
      sheenRoughness: 0.48,
      sheenColor: new THREE.Color(0xc8e7f8),
      iridescence: 0.16,
      iridescenceIOR: 1.4,
      envMapIntensity: 1.0,
      fog: false,
    });

    this.headHideMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xf1f6fa),
      map: this.maps.headAlbedo,
      bumpMap: this.maps.headBump,
      bumpScale: 13.5,
      roughnessMap: this.maps.headRoughness,
      roughness: 0.90,
      metalness: 0.05,
      clearcoat: 0.56,
      clearcoatRoughness: 0.20,
      sheen: 0.34,
      sheenRoughness: 0.48,
      sheenColor: new THREE.Color(0xcce9fa),
      iridescence: 0.18,
      iridescenceIOR: 1.4,
      envMapIntensity: 1.05,
      fog: false,
    });

    this.crownMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xe3edf4),
      roughness: 0.24,
      metalness: 0.08,
      clearcoat: 0.68,
      clearcoatRoughness: 0.16,
      iridescence: 0.24,
      envMapIntensity: 1.1,
      fog: false,
    });

    this.darkCleftMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x0c141d),
      roughness: 0.85,
      metalness: 0.04,
      fog: false,
    });

    // Glacial-lake mirror vertical-slit eye material
    this.eyeMat = new THREE.MeshPhysicalMaterial({
      map: this.maps.eyeIris,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      emissive: new THREE.Color(0x52b8de),
      emissiveMap: this.maps.eyeIris,
      emissiveIntensity: 0.32,
      envMapIntensity: 1.85,
      fog: false,
    });

    this.corneaMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xe6f8ff),
      roughness: 0.02,
      metalness: 0.06,
      transparent: true,
      opacity: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.01,
      depthWrite: false,
      envMapIntensity: 2.2,
      fog: false,
    });

    this.tongueMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x8c1b2a),
      roughness: 0.26,
      metalness: 0.02,
      fog: false,
    });

    this.skullGeo = buildSerpentSkullGeometry();
    this.jawGeo = buildSerpentJawGeometry();

    for (const spec of SNOW_SERPENT_SPECS) {
      const rings = Math.min(spec.spineSamples, RINGS_PER_SERPENT_MAX);
      const vertCount = rings * (RADIAL_SEGS + 1);
      const bodyPos = new Float32Array(vertCount * 3);
      const bodyUv = new Float32Array(vertCount * 2);
      const indices: number[] = [];

      for (let i = 0; i < rings; i++) {
        const v = i / (rings - 1);
        for (let j = 0; j <= RADIAL_SEGS; j++) {
          const u = j / RADIAL_SEGS;
          const vi = i * (RADIAL_SEGS + 1) + j;
          bodyUv[vi * 2 + 0] = u;
          bodyUv[vi * 2 + 1] = v;
        }
      }
      // Body vertices are transformed directly by worldVecToThreeView (det = -1), so (a, d, b) yields outward normals!
      for (let i = 0; i < rings - 1; i++) {
        for (let j = 0; j < RADIAL_SEGS; j++) {
          const a = i * (RADIAL_SEGS + 1) + j;
          const b = (i + 1) * (RADIAL_SEGS + 1) + j;
          const c = (i + 1) * (RADIAL_SEGS + 1) + (j + 1);
          const d = i * (RADIAL_SEGS + 1) + (j + 1);
          indices.push(a, d, b, b, d, c);
        }
      }

      const bodyGeo = new THREE.BufferGeometry();
      bodyGeo.setAttribute('position', new THREE.BufferAttribute(bodyPos, 3));
      bodyGeo.setAttribute('uv', new THREE.BufferAttribute(bodyUv, 2));
      bodyGeo.setIndex(indices);
      bodyGeo.computeVertexNormals();

      const bodyMesh = new THREE.Mesh(bodyGeo, this.hideMat);
      bodyMesh.frustumCulled = false;

      const headRig = buildSerpentHeadRig(
        this.skullGeo,
        this.jawGeo,
        this.headHideMat,
        this.crownMat,
        this.darkCleftMat,
        this.eyeMat,
        this.corneaMat,
        this.tongueMat,
        spec,
      );
      headRig.group.frustumCulled = false;

      const instRoot = new THREE.Group();
      instRoot.add(bodyMesh);
      instRoot.add(headRig.group);
      instRoot.visible = false;
      this.root.add(instRoot);

      this.instances.push({
        spec,
        root: instRoot,
        bodyGeo,
        bodyPos,
        bodyMesh,
        headGroup: headRig.group,
        jaw: headRig.jaw,
        tongue: headRig.tongue,
        extraGeos: headRig.geometries,
      });
    }
  }

  /**
   * Updates visible colossal Snow-Mountain White Serpents directly in Three.js view space
   * (matching worldVecToThreeView + Earth curvature drop used by VS_TERRAIN, Aircraft & Sky Kun).
   */
  public update(
    poses: SerpentPose[],
    camX: number,
    camAlt: number,
    camZ: number,
    basis: CameraBasis,
    creaturesEnabled: boolean,
    nightFactor: number,
    timeSec: number,
  ): boolean {
    if (!creaturesEnabled) {
      this.root.visible = false;
      return false;
    }

    this.root.visible = true;
    this.eyeMat.emissiveIntensity = 0.26 + nightFactor * 0.78;

    const rX = basis.right[0];
    const rY = basis.right[1];
    const rZ = basis.right[2];
    const uX = basis.up[0];
    const uY = basis.up[1];
    const uZ = basis.up[2];
    const fX = basis.fwd[0];
    const fY = basis.fwd[1];
    const fZ = basis.fwd[2];

    let anyVisible = false;

    for (let idx = 0; idx < this.instances.length; idx++) {
      const inst = this.instances[idx];
      const pose = poses[idx];
      if (!pose) {
        inst.root.visible = false;
        continue;
      }

      const relCx = wrapDelta(pose.center[0], camX);
      const relCy = pose.center[1] - camAlt;
      const relCz = wrapDelta(pose.center[2], camZ);
      const distSq = relCx * relCx + relCy * relCy + relCz * relCz;

      const viewCenterDepth = relCx * fX + relCy * fY + relCz * fZ;
      if (distSq > 58000 * 58000 || viewCenterDepth < -(pose.boundRadius + 1500)) {
        inst.root.visible = false;
        continue;
      }

      inst.root.visible = true;
      anyVisible = true;

      // Deform muscular 3-coil spine mesh with real 3D 10m scale-ledge relief & broad dorsal walkway spine
      const spine = pose.spine;
      const rings = Math.min(spine.length, RINGS_PER_SERPENT_MAX);
      const posArr = inst.bodyPos;

      for (let i = 0; i < rings; i++) {
        const cur = spine[i];
        const prev = spine[Math.max(0, i - 1)];
        const next = spine[Math.min(rings - 1, i + 1)];

        this._tan.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
        if (this._tan.lengthSq() < 1e-6) {
          this._tan.set(0, 0, 1);
        } else {
          this._tan.normalize();
        }

        this._right.crossVectors(this._worldUp, this._tan);
        if (this._right.lengthSq() < 1e-4) {
          this._right.crossVectors(this._prevTan, this._tan);
        }
        if (this._right.lengthSq() < 1e-4) {
          this._right.set(1, 0, 0);
        } else {
          this._right.normalize();
        }
        this._up.crossVectors(this._tan, this._right).normalize();
        this._prevTan.copy(this._tan);

        const rx = wrapDelta(cur.x, camX);
        const rz = wrapDelta(cur.z, camZ);
        const curveDrop = (rx * rx + rz * rz) / (2 * EARTH_RADIUS_M);
        const ry = cur.y - curveDrop - camAlt;
        const r = cur.radius;
        const vCoord = i / (rings - 1);
        const rowPhase = vCoord * BODY_V_REPEAT * SCALE_ROWS_PER_TILE;
        const rowSaw = rowPhase - Math.floor(rowPhase);
        const rowOdd = Math.floor(rowPhase) & 1;

        for (let j = 0; j <= RADIAL_SEGS; j++) {
          const uCoord = j / RADIAL_SEGS;
          const phi = uCoord * Math.PI * 2;
          const sinP = Math.sin(phi);
          const cosP = Math.cos(phi);

          // Broad monumental dorsal spine ("蛇背栈道"): slightly flattened central terrace flanked by twin white-jade ridge crests
          const dorsalCrest =
            cosP > 0.55
              ? Math.exp(-Math.pow((Math.abs(sinP) - 0.34) / 0.16, 2)) * 0.085 -
                Math.pow(Math.max(0, (cosP - 0.86) / 0.14), 1.6) * 0.045
              : 0;

          // Real 3D geometric 10m scale-platform bevel relief (gives crisp stepped silhouette against snow & sky!)
          const bellyAtten = clamp((Math.abs(uCoord - 0.5) - 0.12) / 0.10, 0, 1);
          const scaleWave =
            Math.cos((uCoord * SCALE_COLS_AROUND + rowOdd * 0.5) * Math.PI * 2) * 0.5 + 0.5;
          const scaleLedge = (scaleWave * (0.35 + 0.65 * rowSaw) - 0.42) * 0.048 * bellyAtten;

          const radialScale = 1 + scaleLedge;
          const localX = sinP * r * 1.16 * radialScale;
          const localY = (cosP >= 0 ? cosP * (0.94 + dorsalCrest) : cosP * 0.72) * r * radialScale;

          const wxRel = rx + this._right.x * localX + this._up.x * localY;
          const wyRel = ry + this._right.y * localX + this._up.y * localY;
          const wzRel = rz + this._right.z * localX + this._up.z * localY;

          // Exact worldVecToThreeView projection
          const vi = (i * (RADIAL_SEGS + 1) + j) * 3;
          posArr[vi + 0] = wxRel * rX + wyRel * rY + wzRel * rZ;
          posArr[vi + 1] = wxRel * uX + wyRel * uY + wzRel * uZ;
          posArr[vi + 2] = -(wxRel * fX + wyRel * fY + wzRel * fZ);
        }
      }

      const posAttr = inst.bodyGeo.getAttribute('position') as THREE.BufferAttribute;
      posAttr.needsUpdate = true;
      inst.bodyGeo.computeVertexNormals();

      // Place & orient colossal 124-148m summit-perched head in exact right-handed Three.js view space
      const hx = wrapDelta(pose.headPos[0], camX);
      const hz = wrapDelta(pose.headPos[2], camZ);
      const headCurveDrop = (hx * hx + hz * hz) / (2 * EARTH_RADIUS_M);
      const hy = pose.headPos[1] - headCurveDrop - camAlt;

      const viewHeadPos = worldVecToThreeView([hx, hy, hz], basis);
      const viewHeadFwd = worldVecToThreeView(pose.headFwd, basis);
      const viewHeadUp = worldVecToThreeView(pose.headUp, basis);

      this._headZ.set(viewHeadFwd[0], viewHeadFwd[1], viewHeadFwd[2]).normalize();
      this._headY.set(viewHeadUp[0], viewHeadUp[1], viewHeadUp[2]).normalize();
      this._headX.crossVectors(this._headY, this._headZ);
      if (this._headX.lengthSq() < 1e-6) {
        this._headX.set(1, 0, 0);
      } else {
        this._headX.normalize();
      }
      this._headY.crossVectors(this._headZ, this._headX).normalize();
      this._headMat.makeBasis(this._headX, this._headY, this._headZ);

      inst.headGroup.position.set(viewHeadPos[0], viewHeadPos[1], viewHeadPos[2]);
      inst.headGroup.quaternion.setFromRotationMatrix(this._headMat);

      // Lively breathing mandible motion + expressive forked crimson tongue flick
      const breathJaw = 0.014 + 0.022 * Math.sin(pose.breathPhase) + pose.tongueExtend01 * 0.052;
      inst.jaw.rotation.x = breathJaw;

      if (pose.tongueExtend01 > 0.02) {
        inst.tongue.visible = true;
        inst.tongue.scale.set(1, 1, pose.tongueExtend01);
        inst.tongue.rotation.x = Math.sin(timeSec * 34.0) * 0.22;
      } else {
        inst.tongue.visible = false;
      }
    }

    return anyVisible;
  }

  public dispose(): void {
    this.maps.albedo.dispose();
    this.maps.bump.dispose();
    this.maps.roughness.dispose();
    this.maps.headAlbedo.dispose();
    this.maps.headBump.dispose();
    this.maps.headRoughness.dispose();
    this.maps.eyeIris.dispose();
    this.hideMat.dispose();
    this.headHideMat.dispose();
    this.crownMat.dispose();
    this.darkCleftMat.dispose();
    this.eyeMat.dispose();
    this.corneaMat.dispose();
    this.tongueMat.dispose();
    this.skullGeo.dispose();
    this.jawGeo.dispose();
    for (const inst of this.instances) {
      inst.bodyGeo.dispose();
      for (const g of inst.extraGeos) g.dispose();
    }
  }
}

/**
 * Hardware Z-Buffer Terrain Depth-Occlusion Mesh inside the Three.js overlay scene.
 * Renders invisible (`colorWrite: false, depthWrite: true`) mountain geometry matching VS_TERRAIN's
 * exact heightfield + Earth curvature drop with a gentle -28m surface bias so opposing snow peaks
 * pixel-perfectly occlude rear coils behind mountains without ever clipping foreground coils!
 */
export class TerrainDepthOcclusionMesh {
  public readonly mesh: THREE.Mesh;
  private readonly gridN = 96;
  private readonly spanM = 34000;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly pos: Float32Array;

  constructor() {
    const N = this.gridN;
    const verts = N * N;
    this.pos = new Float32Array(verts * 3);
    const indices: number[] = [];

    for (let gz = 0; gz < N - 1; gz++) {
      for (let gx = 0; gx < N - 1; gx++) {
        const a = gz * N + gx;
        const b = a + 1;
        const c = (gz + 1) * N + gx;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setIndex(indices);

    this.mat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -20;
  }

  public update(
    heightfield: AlpineHeightfield | null,
    terrainEnabled: boolean,
    peakScale: number,
    camX: number,
    camAlt: number,
    camZ: number,
    basis: CameraBasis,
  ): void {
    if (!terrainEnabled || !heightfield) {
      this.mesh.visible = false;
      return;
    }

    this.mesh.visible = true;
    const N = this.gridN;
    const half = this.spanM * 0.5;
    const step = this.spanM / (N - 1);
    // Gently shift depth-occlusion patch +5.5 km forward along camera horizon so peaks up to ~19.5 km ahead occlude rear coils!
    const hLen = Math.hypot(basis.fwd[0], basis.fwd[2]) || 1;
    const fwdShiftX = (basis.fwd[0] / hLen) * 5500;
    const fwdShiftZ = (basis.fwd[2] / hLen) * 5500;
    const snapX = Math.round((camX + fwdShiftX) / step) * step;
    const snapZ = Math.round((camZ + fwdShiftZ) / step) * step;

    const rX = basis.right[0];
    const rY = basis.right[1];
    const rZ = basis.right[2];
    const uX = basis.up[0];
    const uY = basis.up[1];
    const uZ = basis.up[2];
    const fX = basis.fwd[0];
    const fY = basis.fwd[1];
    const fZ = basis.fwd[2];

    const pos = this.pos;
    let vi = 0;

    for (let gz = 0; gz < N; gz++) {
      const wz = snapZ - half + gz * step;
      const dz = wz - camZ;
      for (let gx = 0; gx < N; gx++) {
        const wx = snapX - half + gx * step;
        const dx = wx - camX;
        const h = heightfield.heightAt(wx, wz, peakScale);
        const curveDrop = (dx * dx + dz * dz) / (2 * EARTH_RADIUS_M);
        // -36 m bias prevents coarse depth-grid triangles from nibbling foreground serpent coils while hiding distant flyers/whales behind peaks
        const dy = h - 36.0 - curveDrop - camAlt;

        pos[vi + 0] = dx * rX + dy * rY + dz * rZ;
        pos[vi + 1] = dx * uX + dy * uY + dz * uZ;
        pos[vi + 2] = -(dx * fX + dy * fY + dz * fZ);
        vi += 3;
      }
    }

    const attr = this.geo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
