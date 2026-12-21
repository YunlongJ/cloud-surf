import {
  FS_CLOUD,
  FS_COMPOSITE,
  FS_DOWN,
  FS_FINAL,
  FS_MS,
  FS_SHAPE,
  FS_SKY,
  FS_TEMPORAL,
  FS_TERRAIN,
  FS_TRANS,
  FS_UP,
  FS_WEATHER,
  VS_FULLSCREEN,
  VS_TERRAIN,
} from './shaders';
import {
  DEG,
  INITIAL_FLIGHT,
  MAX_FIGHTER_SPEED_MS,
  WORLD_WRAP,
  clamp,
  computeAboveCloudFactor,
  computeCameraBasis,
  computeCelestial,
  computeCloudShellTopM,
  computeCompassHeadingDeg,
  computeDragSteeringDelta,
  computeViewportTan,
  createEmptyBolt,
  lerpShape,
  modPos,
  smoothstep,
  stepFighterPropulsion,
  stepFlightState,
  stepLightningBolts,
} from './presets';
import { computeChaseAutopilot, getAircraftAirspaceEligibility } from './aircraftKinematics';
import { computeKunEscortAutopilot } from './kunKinematics';
import { AircraftOverlayRenderer } from './aircraftScene';
import {
  NATURAL_WEATHER_REGIMES,
  createNaturalWeatherState,
  stepNaturalWeather,
  type NaturalWeatherState,
} from './naturalWeather';
import {
  TERRAIN_SPAN_M,
  computeTreeCanopyDispatch,
  generateAlpineHeightfield,
  generateTerrainDisplacementMap,
  sanitizeTerrainConfig,
  type AlpineHeightfield,
} from './terrainHeightfield';
import {
  MAX_WAKE_CAPSULES,
  computeEntityOcclusionSegments,
  createCloudWakeState,
  packWakeUniforms,
  stepCloudWakeState,
  type CloudWakeState,
} from './cloudWake';
import {
  DEFAULT_CLOUD_BASE_M,
  computeLandmarkAutopilot,
  computeLandmarkJumpFlight,
  computeLandmarkScreenIndicator,
  computeTargetCloudBaseM,
  findNearestLandmark,
  getLandmarkById,
  isInEverestNoFlyZone,
  type FamousPeakId,
} from './landmarks';
import {
  computeNearestSerpentView,
  evaluateAllSerpents,
  type SerpentPose,
} from './serpentKinematics';
import { resolveAllSolidCollisions, type ColliderKind } from './collision';
import type {
  CloudShapeParams,
  CloudSpecies,
  FlightState,
  LightningBolt,
  QualityTier,
  SkyState,
  TelemetrySnapshot,
  WeatherAtmosphere,
} from './types';

interface GLProg {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface BloomLevel {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

export interface RendererCallbacks {
  onTelemetry?: (snap: TelemetrySnapshot) => void;
  onLightningStrike?: (distanceM: number, intensity: number) => void;
  onReady?: () => void;
  onError?: (msg: string) => void;
}

const SPECIES_INDEX: Record<CloudSpecies, number> = {
  natural_mix: 0,
  cumulus: 1,
  cumulonimbus: 2,
  stratocumulus: 3,
  altocumulus: 4,
  lenticularis: 5,
  cirrus: 6,
  stratus: 7,
};

export class CloudSurfingRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private isSoftwareGl = false;
  private useHalfFloat = true;
  private callbacks: RendererCallbacks;

  private vao: WebGLVertexArrayObject | null = null;
  private texUnit = 0;

  // Programs
  private pWeather!: GLProg;
  private pSky!: GLProg;
  private pCloud!: GLProg;
  private pTemp!: GLProg;
  private pTerrain!: GLProg;
  private pComp!: GLProg;
  private pDown!: GLProg;
  private pUp!: GLProg;
  private pFinal!: GLProg;

  // Static / baked textures & GeoClipmap alpine terrain resources
  private tShape!: WebGLTexture;
  private tDetail!: WebGLTexture;
  private tWeather!: WebGLTexture;
  private fWeather!: WebGLFramebuffer;
  private tTrans!: WebGLTexture;
  private tMS!: WebGLTexture;
  private tSky!: WebGLTexture;
  private fSky!: WebGLFramebuffer;
  private heightfield!: AlpineHeightfield;
  private tHeight!: WebGLTexture;
  private tDisp!: WebGLTexture;
  private terrainVao: WebGLVertexArrayObject | null = null;
  private terrainVbo: WebGLBuffer | null = null;
  private terrainIbo: WebGLBuffer | null = null;
  private terrainIndexCount = 0;

  // Dynamic viewport targets
  private w = 0;
  private h = 0;
  private cw = 0;
  private ch = 0;
  private mw = 0;
  private mh = 0;
  private tCur: WebGLTexture | null = null;
  private tDep: WebGLTexture | null = null;
  private fCur: WebGLFramebuffer | null = null;
  private tHist: (WebGLTexture | null)[] = [null, null];
  private fHist: (WebGLFramebuffer | null)[] = [null, null];
  private hi = 0;
  private tTerrain: WebGLTexture | null = null;
  private rTerrainDepth: WebGLRenderbuffer | null = null;
  private fTerrain: WebGLFramebuffer | null = null;
  private tMirror: WebGLTexture | null = null;
  private rMirrorDepth: WebGLRenderbuffer | null = null;
  private fMirror: WebGLFramebuffer | null = null;
  private tHdr: WebGLTexture | null = null;
  private fHdr: WebGLFramebuffer | null = null;
  private bloom: BloomLevel[] = [];

  // Simulation state
  private flight: FlightState = { ...INITIAL_FLIGHT };
  private targetSpeed = INITIAL_FLIGHT.speed;
  private thrustKickSmooth = 0;
  private afterburnerSmooth = 0;
  private fovKickDeg = 0;
  private sky: SkyState;
  private naturalWeather: NaturalWeatherState;
  private smoothShape: CloudShapeParams;
  private smoothFromShape: CloudShapeParams;
  private smoothTargetShape: CloudShapeParams;
  private smoothAtmo: WeatherAtmosphere;
  private bakedSeed = -1;

  private yawV = 0;
  private pitchV = 0;
  private levelingHorizon = false;
  private stickInput = { x: 0, y: 0, active: false };
  private keys: Record<string, boolean> = {};
  private lastInputTime = 0;
  private wind = 0;
  private evolutionPhase = 0;
  private serpentTime = 0;
  private time = 0;
  private frame = 0;
  private accN = 0;
  private resetHistory = 1;
  private prevCam: {
    right: [number, number, number];
    up: [number, number, number];
    fwd: [number, number, number];
    x: number;
    z: number;
    alt: number;
  } | null = null;

  // Lightning system
  private bolts: LightningBolt[] = [createEmptyBolt(), createEmptyBolt(), createEmptyBolt()];
  private lightningTimer = { value: 1.4 };
  private lightningCounter = { value: 0 };

  // Pre-allocated uniform arrays (zero GC in render loop)
  private flashPosBuf = new Float32Array(9);
  private flashPowBuf = new Float32Array(3);
  private boltStartBuf = new Float32Array(9);
  private boltEndBuf = new Float32Array(9);
  private boltMetaBuf = new Float32Array(9);

  // Loop & perf state
  private frameId = 0;
  private isTimeoutId = false;
  private disposed = false;
  private lastNow = performance.now();
  private fpsSmooth = 60;
  private autoScale = 0.55;
  private lastTelemetryTime = 0;
  private lastExternalHour = 0;
  private lastSunElevationDeg = 12;

  // Synchronized high-precision 3D random aircraft overlay (composited inside WebGL2 with volumetric cloud occlusion & blur)
  private aircraftCanvas: HTMLCanvasElement | null = null;
  private aircraftOverlay: AircraftOverlayRenderer | null = null;
  private tOverlay: WebGLTexture | null = null;
  private aircraftActive = false;
  private aircraftDistanceM = 0;
  private aircraftVisible = false;
  private aircraftLabel = '';
  private aircraftCallsign = '';
  private chasingAircraft = false;
  private aircraftCaughtUp = false;
  private aircraftScreenX = 0.5;
  private aircraftScreenY = 0.5;
  private aircraftEdgeAngleDeg = 0;

  // Colossal 1,680m Ancient Sky Kun live presence & escort state
  private kunActive = false;
  private kunDistanceM = 0;
  private kunVisible = false;
  private chasingKun = false;
  private kunCaughtUp = false;
  private kunScreenX = 0.5;
  private kunScreenY = 0.5;
  private kunEdgeAngleDeg = 0;

  // High-altitude Snow-Mountain White Serpent poses & solid-body anti-clipping collision state
  private serpentPoses: SerpentPose[] = [];
  private serpentVisible = false;
  private lastCollider: ColliderKind = 'none';
  private lastCollisionTime = 0;

  // 3D physical cloud-cleaving wake state & pre-allocated uniform buffers
  private wakeState: CloudWakeState = createCloudWakeState();
  private wakeABuf = new Float32Array(MAX_WAKE_CAPSULES * 4);
  private wakeBBuf = new Float32Array(MAX_WAKE_CAPSULES * 4);
  private wakeVortexBuf = new Float32Array(MAX_WAKE_CAPSULES);
  private wakeActiveCount = 0;

  // Dynamic local cloud-sea base altitude (smoothly shifts from 760m Huangshan valley sea to 4,200m Everest cloud sea)
  private smoothCloudBase = DEFAULT_CLOUD_BASE_M;

  // Famous cloud-sea mountain landmark tracking & arrival check-in state
  private trackingLandmarkId: FamousPeakId | null = null;
  private landmarkArrived = false;

  constructor(
    canvas: HTMLCanvasElement,
    initialSky: SkyState,
    callbacks: RendererCallbacks = {},
    aircraftCanvas?: HTMLCanvasElement,
  ) {
    this.canvas = canvas;
    this.aircraftCanvas = aircraftCanvas ?? null;
    this.callbacks = callbacks;
    this.sky = {
      ...initialSky,
      shape: { ...initialSky.shape },
      atmosphere: { ...initialSky.atmosphere },
      terrain: sanitizeTerrainConfig(initialSky.terrain),
    };
    this.naturalWeather = createNaturalWeatherState();
    this.smoothShape = { ...this.naturalWeather.shape };
    this.smoothFromShape = { ...this.naturalWeather.fromShape };
    this.smoothTargetShape = { ...this.naturalWeather.targetShape };
    this.smoothAtmo = { ...this.naturalWeather.atmosphere };
    this.lastExternalHour = initialSky.hour;
    // Start overlooking the scenic central alpine glacial lake & flanking 3 km snow massifs along flight path
    const seedPhase = ((initialSky.seed * 2654435761) % 10000) / 10000;
    const seedPhase2 = (seedPhase * 1.6180339) % 1;
    this.flight = {
      ...INITIAL_FLIGHT,
      x: 3400 + (seedPhase - 0.5) * 1400,
      z: 1800 + (seedPhase2 - 0.5) * 1400,
    };
    this.targetSpeed = clamp(this.flight.speed, 0, MAX_FIGHTER_SPEED_MS);

    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('您的浏览器暂不支持 WebGL2 体积云渲染');
    }
    this.gl = gl;

    // Detect software WebGL (SwiftShader / llvmpipe / WARP) via renderer string
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    this.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuName);

    const hasFloatBuf =
      !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    this.useHalfFloat = hasFloatBuf;

    if (this.sky.aircraftEnabled || this.sky.kunEnabled) {
      this.ensureAircraftOverlay();
    }

    this.initPipeline();
    this.bindContextEvents();
    this.resize(true);
    this.lastNow = performance.now();
    this.lastInputTime = this.lastNow;
    this.callbacks.onReady?.();
    this.scheduleNextFrame();
  }

  private bindContextEvents() {
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.cancelScheduledFrame();
    this.callbacks.onError?.('WebGL 渲染上下文已暂停，正在恢复…');
  };

  private handleContextRestored = () => {
    if (this.disposed) return;
    this.initPipeline();
    this.resize(true);
    this.scheduleNextFrame();
  };

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const s = gl.createShader(type);
    if (!s) throw new Error('Failed to create shader');
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) || 'Unknown shader compile error';
      gl.deleteShader(s);
      throw new Error(`Shader error: ${log}`);
    }
    return s;
  }

  private createProgram(fsSrc: string, vsSrc: string = VS_FULLSCREEN): GLProg {
    const gl = this.gl;
    const p = gl.createProgram();
    if (!p) throw new Error('Failed to create WebGL program');
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p) || 'Link error';
      throw new Error(`Link error: ${log}`);
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p, i);
      if (!info) continue;
      const cleanName = info.name.replace('[0]', '');
      u[cleanName] = gl.getUniformLocation(p, cleanName);
    }
    return { p, u };
  }

  private createTex2D(
    w: number,
    h: number,
    filter: number = this.gl.LINEAR,
    wrapS: number = this.gl.CLAMP_TO_EDGE,
    wrapT: number = this.gl.CLAMP_TO_EDGE,
  ): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (this.useHalfFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
    return t;
  }

  private createFBO(...texs: WebGLTexture[]): WebGLFramebuffer {
    const gl = this.gl;
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const bufs: number[] = [];
    texs.forEach((t, idx) => {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + idx, gl.TEXTURE_2D, t, 0);
      bufs.push(gl.COLOR_ATTACHMENT0 + idx);
    });
    gl.drawBuffers(bufs);
    return f;
  }

  private use(prog: GLProg) {
    this.gl.useProgram(prog.p);
    this.texUnit = 0;
  }

  private bindTex(prog: GLProg, name: string, tex: WebGLTexture, target: number = this.gl.TEXTURE_2D) {
    const loc = prog.u[name];
    if (loc == null) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + this.texUnit);
    gl.bindTexture(target, tex);
    gl.uniform1i(loc, this.texUnit++);
  }

  private drawPass(target: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private bake3D(size: number, mode: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, t);
    const levels = Math.floor(Math.log2(size)) + 1;
    gl.texStorage3D(gl.TEXTURE_3D, levels, gl.RGBA8, size, size, size);

    const f = gl.createFramebuffer()!;
    const prog = this.createProgram(FS_SHAPE);
    this.use(prog);
    if (prog.u.uMode) gl.uniform1f(prog.u.uMode, mode);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, size, size);

    for (let z = 0; z < size; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z);
      if (prog.u.uZ) gl.uniform1f(prog.u.uZ, (z + 0.5) / size);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    gl.deleteFramebuffer(f);
    gl.deleteProgram(prog.p);
    return t;
  }

  private initPipeline() {
    const gl = this.gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // Bake 3D cloud volumes (64^3 shape + 32^3 detail: fast load on mobile & SwiftShader, crisp trilinear relief)
    this.tShape = this.bake3D(64, 0);
    this.tDetail = this.bake3D(32, 1);

    // Weather map target (512x512, re-baked live on seed changes)
    this.tWeather = this.createTex2D(512, 512, gl.LINEAR, gl.REPEAT, gl.REPEAT);
    this.fWeather = this.createFBO(this.tWeather);
    this.pWeather = this.createProgram(FS_WEATHER);
    this.bakeWeather(this.sky.seed);

    // Atmosphere LUTs
    this.tTrans = this.createTex2D(256, 64);
    const pTrans = this.createProgram(FS_TRANS);
    const fTrans = this.createFBO(this.tTrans);
    this.use(pTrans);
    this.drawPass(fTrans, 256, 64);
    gl.deleteFramebuffer(fTrans);
    gl.deleteProgram(pTrans.p);

    this.tMS = this.createTex2D(32, 32);
    const pMS = this.createProgram(FS_MS);
    const fMS = this.createFBO(this.tMS);
    this.use(pMS);
    this.bindTex(pMS, 'uTrans', this.tTrans);
    this.drawPass(fMS, 32, 32);
    gl.deleteFramebuffer(fMS);
    gl.deleteProgram(pMS.p);

    this.tSky = this.createTex2D(192, 128, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
    this.fSky = this.createFBO(this.tSky);

    // Runtime shader programs
    this.pSky = this.createProgram(FS_SKY);
    this.pCloud = this.createProgram(FS_CLOUD);
    this.pTemp = this.createProgram(FS_TEMPORAL);
    this.pTerrain = this.createProgram(FS_TERRAIN, VS_TERRAIN);
    this.pComp = this.createProgram(FS_COMPOSITE);
    this.pDown = this.createProgram(FS_DOWN);
    this.pUp = this.createProgram(FS_UP);
    this.pFinal = this.createProgram(FS_FINAL);

    // Bake periodic alpine massif heightfield (R32F) + tileable 4-ch rock/water displacement map + 6-ring GeoClipmap mesh
    this.initAlpineTerrain();

    // Offscreen 3D sky entity upload texture (Aircraft + 1,050m Sky Kun composited inside FS_COMPOSITE with cloud occlusion & distance blur)
    this.tOverlay = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tOverlay);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private initAlpineTerrain() {
    const gl = this.gl;
    const heightSize = this.isSoftwareGl ? 512 : 1024;
    this.heightfield = generateAlpineHeightfield(heightSize, TERRAIN_SPAN_M);

    this.tHeight = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tHeight);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R32F,
      heightSize,
      heightSize,
      0,
      gl.RED,
      gl.FLOAT,
      this.heightfield.data,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    const dispSize = this.isSoftwareGl ? 256 : 512;
    const dispPixels = generateTerrainDisplacementMap(dispSize);
    this.tDisp = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tDisp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, dispSize, dispSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, dispPixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    this.buildGeoClipmapMesh();
  }

  private buildGeoClipmapMesh() {
    const gl = this.gl;
    // 6 nested concentric rings reaching ~126 km radius with watertight 2-cell overlap
    const extent = this.isSoftwareGl ? 36 : 72;
    const innerCut = extent / 2 - 2;
    const rings = 6;
    const gridN = extent * 2 + 1;

    const verts: number[] = [];
    const indices: number[] = [];

    for (let r = 0; r < rings; r++) {
      const stride = 1 << r;
      const baseVertex = verts.length / 4;
      for (let iy = -extent; iy <= extent; iy++) {
        for (let ix = -extent; ix <= extent; ix++) {
          verts.push(ix, iy, stride, extent);
        }
      }
      for (let iy = 0; iy < gridN - 1; iy++) {
        const cy = iy - extent;
        for (let ix = 0; ix < gridN - 1; ix++) {
          const cx = ix - extent;
          // Carve inner cutout on outer rings so fine inner ring fills center cleanly
          if (r > 0 && cx >= -innerCut && cx < innerCut && cy >= -innerCut && cy < innerCut) {
            continue;
          }
          const v00 = baseVertex + iy * gridN + ix;
          const v10 = v00 + 1;
          const v01 = v00 + gridN;
          const v11 = v01 + 1;
          indices.push(v00, v10, v11, v00, v11, v01);
        }
      }
    }

    this.terrainVao = gl.createVertexArray();
    gl.bindVertexArray(this.terrainVao);

    this.terrainVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

    this.terrainIbo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.terrainIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
    this.terrainIndexCount = indices.length;

    gl.bindVertexArray(this.vao);
  }

  private bakeWeather(seed: number) {
    const gl = this.gl;
    this.use(this.pWeather);
    const sx = ((seed * 1.6180339) % 100) + 0.17;
    const sy = ((seed * 2.7182818) % 100) + 0.43;
    if (this.pWeather.u.uSeed) gl.uniform2f(this.pWeather.u.uSeed, sx, sy);
    this.drawPass(this.fWeather, 512, 512);
    this.bakedSeed = seed;
    this.resetHistory = 1;
  }

  private destroyViewportTargets() {
    const gl = this.gl;
    [
      this.tCur,
      this.tDep,
      this.tTerrain,
      this.tMirror,
      this.tHdr,
      ...this.tHist,
      ...this.bloom.map((b) => b.tex),
    ].forEach((t) => t && gl.deleteTexture(t));
    [this.rTerrainDepth, this.rMirrorDepth].forEach((r) => r && gl.deleteRenderbuffer(r));
    [
      this.fCur,
      this.fTerrain,
      this.fMirror,
      this.fHdr,
      ...this.fHist,
      ...this.bloom.map((b) => b.fbo),
    ].forEach((f) => f && gl.deleteFramebuffer(f));
    this.tCur = null;
    this.tDep = null;
    this.tTerrain = null;
    this.rTerrainDepth = null;
    this.fTerrain = null;
    this.tMirror = null;
    this.rMirrorDepth = null;
    this.fMirror = null;
    this.tHdr = null;
    this.fCur = null;
    this.fHdr = null;
    this.tHist = [null, null];
    this.fHist = [null, null];
    this.bloom = [];
  }

  private getTargetCloudScale(): number {
    if (this.isSoftwareGl) return 0.36;
    switch (this.sky.quality) {
      case 'high':
        return 0.68;
      case 'medium':
        return 0.52;
      case 'low':
        return 0.38;
      case 'auto':
      default:
        return this.autoScale;
    }
  }

  private getTierParams(): [number, number, number] {
    if (this.isSoftwareGl) return [72, 2.0, 3];
    switch (this.sky.quality) {
      case 'high':
        return [116, 1.35, 5];
      case 'medium':
        return [96, 1.6, 4];
      case 'low':
        return [78, 1.85, 3];
      case 'auto':
      default:
        return this.autoScale >= 0.58 ? [108, 1.45, 5] : this.autoScale >= 0.44 ? [90, 1.7, 4] : [74, 1.95, 3];
    }
  }

  public resize(force = false) {
    const gl = this.gl;
    const cw0 = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const ch0 = Math.max(1, this.canvas.clientHeight || window.innerHeight);

    let dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const maxPixels = this.isSoftwareGl ? 640 * 400 : 1850000;
    if (cw0 * ch0 * dpr * dpr > maxPixels) {
      dpr = Math.sqrt(maxPixels / Math.max(cw0 * ch0, 1));
    }

    const w = Math.max(2, Math.round(cw0 * dpr));
    const h = Math.max(2, Math.round(ch0 * dpr));
    const scale = this.getTargetCloudScale();
    const cw = Math.max(2, Math.round(w * scale));
    const ch = Math.max(2, Math.round(h * scale));

    if (!force && w === this.w && h === this.h && cw === this.cw && ch === this.ch) {
      return;
    }

    this.destroyViewportTargets();
    this.w = w;
    this.h = h;
    this.cw = cw;
    this.ch = ch;
    this.canvas.width = w;
    this.canvas.height = h;

    this.tCur = this.createTex2D(cw, ch);
    this.tDep = this.createTex2D(cw, ch, gl.NEAREST);
    this.fCur = this.createFBO(this.tCur, this.tDep);

    this.tHist = [this.createTex2D(cw, ch), this.createTex2D(cw, ch)];
    this.fHist = [this.createFBO(this.tHist[0]!), this.createFBO(this.tHist[1]!)];

    // Full-res hardware-Z-buffered alpine terrain & 3D spruce canopy target
    this.tTerrain = this.createTex2D(w, h, gl.NEAREST);
    this.rTerrainDepth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.rTerrainDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    this.fTerrain = this.createFBO(this.tTerrain);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.rTerrainDepth);

    // Half-res planar mirror reflection target for alpine lake / fjord water surface (linear-filtered premultiplied alpha)
    this.mw = Math.max(2, w >> 1);
    this.mh = Math.max(2, h >> 1);
    this.tMirror = this.createTex2D(this.mw, this.mh, gl.LINEAR);
    this.rMirrorDepth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.rMirrorDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.mw, this.mh);
    this.fMirror = this.createFBO(this.tMirror);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.rMirrorDepth);

    this.tHdr = this.createTex2D(w, h);
    this.fHdr = this.createFBO(this.tHdr);

    let bw = w;
    let bh = h;
    for (let i = 0; i < 4; i++) {
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
      const tex = this.createTex2D(bw, bh);
      this.bloom.push({ tex, fbo: this.createFBO(tex), w: bw, h: bh });
    }
    this.resetHistory = 1;
  }

  // ---- External Controls ----

  public updateSky(next: SkyState) {
    const qualityChanged = next.quality !== this.sky.quality;
    const seedChanged = next.seed !== this.bakedSeed;
    const hourExplicitlyChanged = Math.abs(next.hour - this.lastExternalHour) > 1e-4;
    if (hourExplicitlyChanged) {
      this.lastExternalHour = next.hour;
    }
    const preservedHour = hourExplicitlyChanged ? next.hour : this.sky.hour;
    this.sky = {
      ...next,
      hour: preservedHour,
      shape: { ...next.shape },
      atmosphere: { ...next.atmosphere },
      terrain: sanitizeTerrainConfig(next.terrain),
    };
    if (!next.aircraftEnabled) {
      this.chasingAircraft = false;
      this.aircraftCaughtUp = false;
    }
    if (!next.kunEnabled) {
      this.chasingKun = false;
      this.kunCaughtUp = false;
    }
    if (seedChanged) {
      this.bakeWeather(next.seed);
    }
    if (qualityChanged) {
      this.resize(true);
    }
  }

  public updateFlight(partial: Partial<FlightState>) {
    const teleported =
      partial.alt !== undefined || partial.yaw !== undefined || partial.pitch !== undefined || partial.x !== undefined;
    const { speed: reqSpeed, ...rest } = partial;
    this.flight = { ...this.flight, ...rest };
    if (reqSpeed !== undefined) {
      this.targetSpeed = clamp(reqSpeed, 0, MAX_FIGHTER_SPEED_MS);
      // On landmark/preset teleport, snap speed directly; on live throttle changes, let fighter propulsion punch in!
      if (teleported) {
        this.flight.speed = this.targetSpeed;
      }
    }
    if (teleported) {
      this.chasingAircraft = false;
      this.aircraftCaughtUp = false;
      this.chasingKun = false;
      this.kunCaughtUp = false;
      this.trackingLandmarkId = null;
      this.landmarkArrived = false;
      this.resetHistory = 1;
    }
    this.markInput();
  }

  public getFlight(): FlightState {
    return { ...this.flight };
  }

  public dragSteer(dx: number, dy: number) {
    this.levelingHorizon = false;
    this.chasingAircraft = false;
    this.chasingKun = false;
    this.trackingLandmarkId = null;
    this.landmarkArrived = false;
    const minDim = Math.min(window.innerWidth || 390, window.innerHeight || 390);
    const res = computeDragSteeringDelta(dx, dy, minDim);
    // Direct responsive angle response + gentle clamped glide inertia
    this.flight.yaw += res.yawDelta;
    this.flight.pitch = clamp(this.flight.pitch + res.pitchDelta, -1.22, 1.22);
    this.yawV = clamp(this.yawV * 0.55 + res.yawImpulse, -1.45, 1.45);
    this.pitchV = clamp(this.pitchV * 0.55 + res.pitchImpulse, -1.05, 1.05);
    this.markInput();
  }

  public levelHorizon() {
    this.levelingHorizon = true;
    this.chasingAircraft = false;
    this.chasingKun = false;
    this.trackingLandmarkId = null;
    this.landmarkArrived = false;
    this.yawV *= 0.2;
    this.pitchV = 0;
    this.markInput();
  }

  public adjustSpeedFactor(factor: number) {
    this.targetSpeed = clamp((this.targetSpeed + 18) * factor - 18, 0, MAX_FIGHTER_SPEED_MS);
    this.markInput();
  }

  public setStickInput(x: number, y: number, active: boolean) {
    this.stickInput.x = x;
    this.stickInput.y = y;
    this.stickInput.active = active;
    if (active) {
      this.levelingHorizon = false;
      this.chasingAircraft = false;
      this.chasingKun = false;
      this.trackingLandmarkId = null;
      this.landmarkArrived = false;
      this.markInput();
    }
  }

  public setKey(code: string, pressed: boolean) {
    this.keys[code] = pressed;
    if (pressed) {
      this.levelingHorizon = false;
      if (
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'KeyA' ||
        code === 'KeyD'
      ) {
        this.chasingAircraft = false;
        this.chasingKun = false;
        this.trackingLandmarkId = null;
        this.landmarkArrived = false;
      }
      this.markInput();
    }
  }

  private ensureAircraftOverlay(): AircraftOverlayRenderer | null {
    if (!this.aircraftOverlay && this.aircraftCanvas) {
      try {
        this.aircraftOverlay = new AircraftOverlayRenderer(this.aircraftCanvas, this.isSoftwareGl);
      } catch {
        this.aircraftOverlay = null;
      }
    }
    return this.aircraftOverlay;
  }

  private getLocalAirspaceContext(): { localTerrainM: number; inEverestNoFly: boolean } {
    const localTerrainM =
      this.sky.terrain.enabled && this.heightfield
        ? this.heightfield.heightAt(this.flight.x, this.flight.z, this.sky.terrain.peakScale)
        : 0;
    const inEverestNoFly =
      this.sky.terrain.enabled && isInEverestNoFlyZone(this.flight.x, this.flight.z);
    return { localTerrainM, inEverestNoFly };
  }

  public spawnRandomAircraft() {
    if (!this.sky.aircraftEnabled) return;
    const overlay = this.ensureAircraftOverlay();
    if (!overlay) return;
    const basis = computeCameraBasis(this.flight.yaw, this.flight.pitch, this.flight.roll);
    const { localTerrainM, inEverestNoFly } = this.getLocalAirspaceContext();
    overlay.triggerRandomEncounter(this.flight, basis, localTerrainM, inEverestNoFly);
    this.aircraftCaughtUp = false;
    this.markInput();
  }

  public setChaseAircraft(enabled: boolean) {
    if (!enabled) {
      this.chasingAircraft = false;
      this.aircraftCaughtUp = false;
      return;
    }
    this.sky.aircraftEnabled = true;
    const overlay = this.ensureAircraftOverlay();
    if (!overlay) return;
    if (this.flight.paused) {
      this.flight.paused = false;
    }
    const enc = overlay.getEncounter();
    if (!enc.active) {
      const basis = computeCameraBasis(this.flight.yaw, this.flight.pitch, this.flight.roll);
      const { localTerrainM, inEverestNoFly } = this.getLocalAirspaceContext();
      const spawned = overlay.triggerRandomEncounter(
        this.flight,
        basis,
        localTerrainM,
        inEverestNoFly,
      );
      if (!spawned) {
        this.chasingAircraft = false;
        this.aircraftCaughtUp = false;
        return;
      }
    }
    this.levelingHorizon = false;
    this.chasingKun = false;
    this.kunCaughtUp = false;
    this.trackingLandmarkId = null;
    this.landmarkArrived = false;
    this.chasingAircraft = true;
    this.markInput();
  }

  public isChasingAircraft(): boolean {
    return this.chasingAircraft;
  }

  public spawnKunNow() {
    if (!this.sky.kunEnabled) return;
    const overlay = this.ensureAircraftOverlay();
    if (!overlay) return;
    const basis = computeCameraBasis(this.flight.yaw, this.flight.pitch, this.flight.roll);
    const { localTerrainM } = this.getLocalAirspaceContext();
    const terrainHeightAt =
      this.heightfield && this.sky.terrain.enabled
        ? (wx: number, wz: number) => this.heightfield!.heightAt(wx, wz, this.sky.terrain.peakScale)
        : undefined;
    overlay.triggerKunSighting(this.flight, basis, localTerrainM, terrainHeightAt);
    this.kunCaughtUp = false;
    this.markInput();
  }

  public setChaseKun(enabled: boolean) {
    if (!enabled) {
      this.chasingKun = false;
      this.kunCaughtUp = false;
      return;
    }
    this.sky.kunEnabled = true;
    const overlay = this.ensureAircraftOverlay();
    if (!overlay) return;
    if (this.flight.paused) {
      this.flight.paused = false;
    }
    const kunEnc = overlay.getKunEncounter();
    if (!kunEnc.active) {
      const basis = computeCameraBasis(this.flight.yaw, this.flight.pitch, this.flight.roll);
      const { localTerrainM } = this.getLocalAirspaceContext();
      const terrainHeightAt =
        this.heightfield && this.sky.terrain.enabled
          ? (wx: number, wz: number) => this.heightfield!.heightAt(wx, wz, this.sky.terrain.peakScale)
          : undefined;
      overlay.triggerKunSighting(this.flight, basis, localTerrainM, terrainHeightAt);
    }
    this.levelingHorizon = false;
    this.chasingAircraft = false;
    this.aircraftCaughtUp = false;
    this.trackingLandmarkId = null;
    this.landmarkArrived = false;
    this.chasingKun = true;
    this.markInput();
  }

  public isChasingKun(): boolean {
    return this.chasingKun;
  }

  /** Jump straight to a scenic cloud-sea approach facing a world-famous sculpted mountain landmark */
  public jumpToLandmark(id: FamousPeakId) {
    const lm = getLandmarkById(id);
    if (!lm) return;
    const nextTerrain = sanitizeTerrainConfig(lm.terrainPatch, this.sky.terrain);
    this.sky.terrain = nextTerrain;
    this.sky.hour = lm.recommendedHour;
    this.lastExternalHour = lm.recommendedHour;

    const patch = computeLandmarkJumpFlight(lm, nextTerrain.peakScale);
    this.flight = { ...this.flight, ...patch };
    this.targetSpeed = clamp(this.flight.speed || 210, 120, MAX_FIGHTER_SPEED_MS);
    this.flight.speed = this.targetSpeed;
    this.yawV = 0;
    this.pitchV = 0;
    this.levelingHorizon = false;
    this.chasingAircraft = false;
    this.aircraftCaughtUp = false;
    this.chasingKun = false;
    this.kunCaughtUp = false;
    this.trackingLandmarkId = id;
    this.landmarkArrived = false;
    this.smoothCloudBase = lm.cloudBaseM;

    // Immediately clear any lingering aircraft when entering Mount Everest Himalayan no-fly zone
    if (id === 'everest' || isInEverestNoFlyZone(this.flight.x, this.flight.z)) {
      this.aircraftOverlay?.clearAircraft();
      this.aircraftActive = false;
      this.aircraftVisible = false;
      this.aircraftLabel = '';
      this.aircraftCallsign = '';
    }

    // Showcase the famous peak's signature sea of clouds wrapping its flanks
    const regimeId = lm.cloudSpecies === 'stratocumulus' ? 'sea_of_clouds' : 'clear_cumulus';
    this.naturalWeather = createNaturalWeatherState(Math.random, regimeId);
    this.smoothShape = { ...this.naturalWeather.shape };
    this.smoothFromShape = { ...this.naturalWeather.fromShape };
    this.smoothTargetShape = { ...this.naturalWeather.targetShape };
    this.smoothAtmo = { ...this.naturalWeather.atmosphere };
    this.wakeState = createCloudWakeState();
    this.resetHistory = 1;
    this.markInput();
  }

  /** Engage or cancel autopilot tracking toward a famous cloud-sea peak */
  public setTrackLandmark(id: FamousPeakId | null) {
    if (!id) {
      this.trackingLandmarkId = null;
      this.landmarkArrived = false;
      return;
    }
    const lm = getLandmarkById(id);
    if (!lm) return;
    if (this.flight.paused) {
      this.flight.paused = false;
    }
    this.sky.terrain = { ...this.sky.terrain, enabled: true };
    this.levelingHorizon = false;
    this.chasingAircraft = false;
    this.aircraftCaughtUp = false;
    this.chasingKun = false;
    this.kunCaughtUp = false;
    this.trackingLandmarkId = id;
    this.landmarkArrived = false;
    this.markInput();
  }

  public getTrackingLandmarkId(): FamousPeakId | null {
    return this.trackingLandmarkId;
  }

  public markInput() {
    this.lastInputTime = performance.now();
  }

  // ---- Frame Loop ----

  private cancelScheduledFrame() {
    if (this.isTimeoutId) {
      window.clearTimeout(this.frameId);
    } else {
      cancelAnimationFrame(this.frameId);
    }
    this.frameId = 0;
  }

  private afterDraw(cb: () => void) {
    const gl = this.gl;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.isTimeoutId = true;
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.isTimeoutId = true;
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.isTimeoutId = true;
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.isTimeoutId = false;
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private tick = () => {
    if (this.disposed) return;
    if (document.hidden) {
      this.isTimeoutId = true;
      this.frameId = window.setTimeout(this.tick, 250);
      return;
    }

    const now = performance.now();
    const dt = clamp((now - this.lastNow) / 1000, 0.001, 0.1);
    this.lastNow = now;
    this.time += dt;
    this.frame++;
    this.fpsSmooth = this.fpsSmooth * 0.92 + 0.08 * (1 / Math.max(dt, 0.001));

    // Adaptive resolution on real GPUs when in Auto quality mode
    if (!this.isSoftwareGl && this.sky.quality === 'auto' && this.frame % 45 === 0) {
      if (this.fpsSmooth < 26 && this.autoScale > 0.36) {
        this.autoScale = Math.max(0.36, this.autoScale - 0.06);
        this.resize(false);
      } else if (this.fpsSmooth > 52 && this.autoScale < 0.68) {
        this.autoScale = Math.min(0.68, this.autoScale + 0.04);
        this.resize(false);
      }
    }

    // Keyboard & touch joystick input (pure angular rates in rad/s, independent of portrait/landscape height)
    const kx = (this.keys.ArrowRight || this.keys.KeyD ? 1 : 0) - (this.keys.ArrowLeft || this.keys.KeyA ? 1 : 0);
    const ky = (this.keys.ArrowUp ? 1 : 0) - (this.keys.ArrowDown ? 1 : 0);
    if (kx !== 0) this.yawV = clamp(this.yawV + kx * dt * 2.8, -1.45, 1.45);
    if (ky !== 0) this.pitchV = clamp(this.pitchV + ky * dt * 2.0, -1.05, 1.05);

    if (this.stickInput.active) {
      // Stick X = smooth turn rate (rad/s); Stick Y = smooth climb/dive (up = climb, down = dive)
      const targetYawRate = this.stickInput.x * 1.15;
      const targetPitchRate = -this.stickInput.y * 0.85;
      const stickBlend = 1 - Math.exp(-dt * 10);
      this.yawV += (targetYawRate - this.yawV) * stickBlend;
      this.pitchV += (targetPitchRate - this.pitchV) * stickBlend;
      this.markInput();
    }

    if (this.levelingHorizon) {
      const targetPitch = -0.04;
      const diff = targetPitch - this.flight.pitch;
      this.flight.pitch += diff * Math.min(1, dt * 6.5);
      this.flight.roll *= Math.exp(-dt * 7.5);
      if (Math.abs(diff) < 0.008 && Math.abs(this.flight.roll) < 0.008) {
        this.flight.pitch = targetPitch;
        this.flight.roll = 0;
        this.levelingHorizon = false;
      }
    }

    if (this.keys.KeyW) {
      this.targetSpeed = clamp(this.targetSpeed + dt * 215, 0, MAX_FIGHTER_SPEED_MS);
      this.markInput();
    }
    if (this.keys.KeyS) {
      this.targetSpeed = clamp(this.targetSpeed - dt * 245, 0, MAX_FIGHTER_SPEED_MS);
      this.markInput();
    }

    // Physical Lead-Pursuit Intercept, Escort & Famous Landmark Tracking Autopilot
    if (!this.flight.paused && this.chasingKun && this.sky.kunEnabled && this.aircraftOverlay) {
      const kunEnc = this.aircraftOverlay.getKunEncounter();
      if (kunEnc.active) {
        const escort = computeKunEscortAutopilot(this.flight, kunEnc);
        const steerBlend = 1 - Math.exp(-dt * 6.5);
        this.yawV += (escort.yawRate - this.yawV) * steerBlend;
        this.pitchV += (escort.pitchRate - this.pitchV) * steerBlend;
        this.targetSpeed = clamp(escort.targetSpeed, 0, MAX_FIGHTER_SPEED_MS);
        this.kunCaughtUp = escort.caughtUp;
        this.markInput();
      } else {
        this.chasingKun = false;
        this.kunCaughtUp = false;
      }
      this.aircraftCaughtUp = false;
      this.landmarkArrived = false;
    } else if (!this.flight.paused && this.chasingAircraft && this.sky.aircraftEnabled && this.aircraftOverlay) {
      const enc = this.aircraftOverlay.getEncounter();
      if (enc.active) {
        const chase = computeChaseAutopilot(this.flight, enc);
        const steerBlend = 1 - Math.exp(-dt * 8.5);
        this.yawV += (chase.yawRate - this.yawV) * steerBlend;
        this.pitchV += (chase.pitchRate - this.pitchV) * steerBlend;
        this.targetSpeed = clamp(chase.targetSpeed, 0, MAX_FIGHTER_SPEED_MS);
        this.aircraftCaughtUp = chase.caughtUp;
        this.markInput();
      } else {
        this.chasingAircraft = false;
        this.aircraftCaughtUp = false;
      }
      this.kunCaughtUp = false;
      this.landmarkArrived = false;
    } else if (!this.flight.paused && this.trackingLandmarkId) {
      const lm = getLandmarkById(this.trackingLandmarkId);
      if (lm) {
        const nav = computeLandmarkAutopilot(this.flight, lm, this.sky.terrain.peakScale);
        const steerBlend = 1 - Math.exp(-dt * 5.2);
        this.yawV += (nav.yawRate - this.yawV) * steerBlend;
        this.pitchV += (nav.pitchRate - this.pitchV) * steerBlend;
        this.targetSpeed = clamp(nav.targetSpeed, 0, MAX_FIGHTER_SPEED_MS);
        this.landmarkArrived = nav.arrived;
        this.markInput();
      } else {
        this.trackingLandmarkId = null;
        this.landmarkArrived = false;
      }
      this.aircraftCaughtUp = false;
      this.kunCaughtUp = false;
    } else {
      this.aircraftCaughtUp = false;
      this.kunCaughtUp = false;
      this.landmarkArrived = false;
    }

    // Authentic fighter-jet propulsion & aerodynamic braking (strict 460 m/s Mach 1.48 ceiling + visceral thrust kick)
    const prop = stepFighterPropulsion(
      this.flight.speed,
      this.targetSpeed,
      this.flight.pitch,
      dt,
      this.flight.paused,
    );
    this.flight.speed = prop.speed;
    const kickRate = prop.thrustKick > this.thrustKickSmooth ? 9.5 : 4.2;
    this.thrustKickSmooth += (prop.thrustKick - this.thrustKickSmooth) * (1 - Math.exp(-dt * kickRate));
    this.afterburnerSmooth += (prop.afterburner - this.afterburnerSmooth) * (1 - Math.exp(-dt * 4.8));
    const desiredFovKick = this.flight.paused
      ? 0
      : clamp(this.thrustKickSmooth * 8.2 + this.afterburnerSmooth * 3.4, -3.2, 11.4);
    this.fovKickDeg += (desiredFovKick - this.fovKickDeg) * (1 - Math.exp(-dt * 6.2));

    const idleSeconds = (now - this.lastInputTime) / 1000;
    const stepped = stepFlightState(
      this.flight,
      { yawRate: this.yawV, pitchRate: this.pitchV, idleSeconds, time: this.time },
      dt,
    );
    this.flight = stepped.next;
    this.yawV = stepped.yawVel;
    this.pitchV = stepped.pitchVel;

    // Advance living Snow-Mountain White Serpent slither clock ONLY when not paused!
    if (!this.flight.paused) {
      this.serpentTime += dt;
    }

    // Evaluate moving high-altitude Snow-Mountain White Serpents before collision resolution so their solid coils never allow clipping!
    const activeSerpents =
      this.heightfield && this.sky.terrain.enabled && this.sky.kunEnabled
        ? evaluateAllSerpents(this.heightfield, this.sky.terrain.peakScale, this.serpentTime)
        : [];
    this.serpentPoses = activeSerpents;

    // Full 3D solid-body anti-clipping collision solver (mountains/cliffs, water, White Serpent, 16.8km Sky Kun, Cloud Blue Whale/wildlife, and aircraft)
    if (this.heightfield) {
      const liveKunEnc = this.aircraftOverlay ? this.aircraftOverlay.getKunEncounter() : null;
      const liveAirEnc = this.aircraftOverlay ? this.aircraftOverlay.getEncounter() : null;
      const liveWildlife = this.aircraftOverlay ? this.aircraftOverlay.getWildlifeGroups() : [];
      const colRes = resolveAllSolidCollisions(
        this.flight,
        this.heightfield,
        this.sky.terrain,
        activeSerpents,
        liveKunEnc,
        this.sky.kunEnabled,
        liveAirEnc,
        this.sky.aircraftEnabled,
        liveWildlife,
      );
      if (colRes.collided) {
        this.flight.x = colRes.x;
        this.flight.alt = colRes.alt;
        this.flight.z = colRes.z;
        this.flight.yaw = colRes.yaw;
        this.flight.pitch = colRes.pitch;
        this.lastCollider = colRes.collider;
        this.lastCollisionTime = now;
        // Damp angular velocity gently when deflecting off a solid surface
        this.yawV *= 0.65;
        this.pitchV *= 0.65;
      } else if (now - this.lastCollisionTime > 650) {
        this.lastCollider = 'none';
      }
    }

    // Autonomous natural probability spatial weather & far-to-near horizon fronts (freezes cleanly when paused!)
    const prevTransitioning = this.naturalWeather.transitioning;
    const fwdBasis = computeCameraBasis(this.flight.yaw, this.flight.pitch, this.flight.roll);
    this.naturalWeather = stepNaturalWeather(
      this.naturalWeather,
      dt,
      this.flight.speed,
      this.flight.paused,
      Math.random,
      fwdBasis.fwd[0],
      fwdBasis.fwd[2],
    );

    // Seamless handoff when an approaching spatial front finishes passing behind the observer
    if (prevTransitioning && !this.naturalWeather.transitioning) {
      this.smoothFromShape = { ...this.smoothTargetShape };
    }

    // Smooth atmospheric settling so weather front transitions feel organic & seamless
    const blendK = 1 - Math.exp(-dt * 1.15);
    this.smoothShape = lerpShape(this.smoothShape, this.naturalWeather.shape, blendK);
    this.smoothFromShape = lerpShape(this.smoothFromShape, this.naturalWeather.fromShape, blendK);
    this.smoothTargetShape = lerpShape(this.smoothTargetShape, this.naturalWeather.targetShape, blendK);
    this.smoothAtmo.overcast += (this.naturalWeather.atmosphere.overcast - this.smoothAtmo.overcast) * blendK;
    this.smoothAtmo.storm += (this.naturalWeather.atmosphere.storm - this.smoothAtmo.storm) * blendK;
    this.smoothAtmo.rainShafts += (this.naturalWeather.atmosphere.rainShafts - this.smoothAtmo.rainShafts) * blendK;
    this.smoothAtmo.lightningRate += (this.naturalWeather.atmosphere.lightningRate - this.smoothAtmo.lightningRate) * blendK;

    // Freeze wind drift, cloud 4D boiling, solar progression, and natural lightning when paused!
    if (!this.flight.paused) {
      this.wind += dt * (9 + this.smoothAtmo.storm * 14);
      this.evolutionPhase += dt * this.smoothShape.evolutionSpeed * (1 + this.smoothAtmo.storm * 0.45);
      if (this.sky.timeFlow && this.sky.timeSpeed > 0) {
        this.sky.hour = (this.sky.hour + dt * this.sky.timeSpeed) % 24;
      }

      const lOut = stepLightningBolts(
        this.bolts,
        dt,
        this.smoothAtmo.storm,
        this.smoothAtmo.lightningRate,
        this.flight,
        this.wind,
        this.lightningTimer,
        this.lightningCounter,
      );
      if (lOut.triggeredBolt) {
        this.callbacks.onLightningStrike?.(lOut.triggeredBolt.distance, 1.0);
      }
    }

    // Smoothly adapt local cloud-sea base altitude to nearby mountain range (760m Huangshan -> 4,200m Everest)
    const targetCloudBase = computeTargetCloudBaseM(this.flight, this.sky.terrain.enabled);
    if (!this.flight.paused) {
      this.smoothCloudBase += (targetCloudBase - this.smoothCloudBase) * (1 - Math.exp(-dt * 1.4));
    }

    // Step physical 3D cloud-cleaving wake trail & transient cloud-wall penetration dynamics
    this.wakeState = stepCloudWakeState(
      this.wakeState,
      this.flight,
      fwdBasis.fwd,
      this.smoothShape,
      dt,
      this.flight.paused,
      this.smoothCloudBase,
    );

    this.renderFrame(dt);

    // Throttle React telemetry updates to <= 8 Hz
    if (now - this.lastTelemetryTime > 125) {
      this.lastTelemetryTime = now;
      const peakFlash = Math.max(this.bolts[0].intensity, this.bolts[1].intensity, this.bolts[2].intensity);
      const aboveCloudDeck =
        computeAboveCloudFactor(this.flight.alt, this.smoothShape, this.smoothCloudBase) > 0.5;
      const { localTerrainM, inEverestNoFly } = this.getLocalAirspaceContext();
      const airspace = getAircraftAirspaceEligibility(this.flight.alt, localTerrainM, inEverestNoFly);

      // Resolve active tracked landmark or nearby famous cloud-sea peak within 12 km
      const tanNow = computeViewportTan(Math.max(2, this.w), Math.max(2, this.h), this.fovKickDeg);
      const trackedLm = this.trackingLandmarkId ? getLandmarkById(this.trackingLandmarkId) : undefined;
      const nearest = findNearestLandmark(this.flight, this.sky.terrain.peakScale);
      const activeLm = trackedLm ?? (nearest.horizDistM <= 12000 ? nearest.landmark : undefined);
      let landmarkId = '';
      let landmarkName = '';
      let landmarkRegion = '';
      let landmarkElevationM = 0;
      let landmarkDistanceM = 0;
      let landmarkTracking = false;
      let landmarkArrived = false;
      let landmarkCanCheckin = false;
      let landmarkVisible = false;
      let landmarkScreenX = 0.5;
      let landmarkScreenY = 0.5;
      let landmarkEdgeAngleDeg = 0;

      if (activeLm && this.sky.terrain.enabled) {
        const ind = computeLandmarkScreenIndicator(
          this.flight,
          fwdBasis,
          tanNow,
          activeLm,
          this.sky.terrain.peakScale,
        );
        landmarkId = activeLm.id;
        landmarkName = activeLm.name;
        landmarkRegion = activeLm.region;
        landmarkElevationM = activeLm.realElevationM;
        landmarkDistanceM = ind.distanceM;
        landmarkTracking = this.trackingLandmarkId === activeLm.id;
        landmarkCanCheckin = ind.distanceM <= activeLm.checkinRadiusM;
        landmarkArrived = landmarkTracking ? this.landmarkArrived || landmarkCanCheckin : landmarkCanCheckin;
        landmarkVisible = ind.visible;
        landmarkScreenX = ind.screenX;
        landmarkScreenY = ind.screenY;
        landmarkEdgeAngleDeg = ind.edgeAngleDeg;
      }

      const liveFovDeg = (2 * Math.atan(tanNow[1]) * 180) / Math.PI;
      const serpView = computeNearestSerpentView(
        this.serpentPoses,
        this.flight,
        Math.max(2, this.w) / Math.max(2, this.h),
        liveFovDeg,
      );

      this.callbacks.onTelemetry?.({
        alt: this.flight.alt,
        speedKmh: this.flight.paused ? 0 : this.flight.speed * 3.6,
        hour: this.sky.hour,
        fps: Math.round(this.fpsSmooth),
        activeFlash: peakFlash,
        lightningCount: this.lightningCounter.value,
        pitch: this.flight.pitch,
        lat: this.flight.lat,
        lon: this.flight.lon,
        headingDeg: computeCompassHeadingDeg(this.flight.yaw),
        sunElevationDeg: this.lastSunElevationDeg,
        aircraftActive: this.sky.aircraftEnabled && this.aircraftActive,
        aircraftDistanceM: this.sky.aircraftEnabled ? this.aircraftDistanceM : 0,
        aircraftVisible: this.sky.aircraftEnabled && this.aircraftVisible,
        aircraftLabel: this.sky.aircraftEnabled ? this.aircraftLabel : '',
        aircraftCallsign: this.sky.aircraftEnabled ? this.aircraftCallsign : '',
        aircraftChasing: this.sky.aircraftEnabled && this.chasingAircraft,
        aircraftCaughtUp: this.sky.aircraftEnabled && this.chasingAircraft && this.aircraftCaughtUp,
        aircraftScreenX: this.aircraftScreenX,
        aircraftScreenY: this.aircraftScreenY,
        aircraftEdgeAngleDeg: this.aircraftEdgeAngleDeg,
        aircraftAirspaceNote: airspace.reason,
        kunActive: this.sky.kunEnabled && this.kunActive,
        kunDistanceM: this.sky.kunEnabled ? this.kunDistanceM : 0,
        kunVisible: this.sky.kunEnabled && this.kunVisible,
        kunChasing: this.sky.kunEnabled && this.chasingKun,
        kunCaughtUp: this.sky.kunEnabled && this.chasingKun && this.kunCaughtUp,
        kunScreenX: this.kunScreenX,
        kunScreenY: this.kunScreenY,
        kunEdgeAngleDeg: this.kunEdgeAngleDeg,
        weatherMode: this.naturalWeather.weatherMode,
        weatherLabel: this.naturalWeather.label,
        cloudSpecies: this.naturalWeather.cloudSpecies,
        aboveCloudDeck,
        overcastLevel: this.smoothAtmo.overcast,
        stormLevel: this.smoothAtmo.storm,
        cloudPierce: this.flight.paused ? 0 : this.wakeState.playerCloudPierce,
        landmarkId,
        landmarkName,
        landmarkRegion,
        landmarkElevationM,
        landmarkDistanceM,
        landmarkTracking,
        landmarkArrived,
        landmarkCanCheckin,
        landmarkVisible,
        landmarkScreenX,
        landmarkScreenY,
        landmarkEdgeAngleDeg,
        serpentActive: this.sky.kunEnabled && serpView.active,
        serpentName: this.sky.kunEnabled && serpView.spec ? serpView.spec.name : '',
        serpentDistanceM: this.sky.kunEnabled ? serpView.distanceM : 0,
        serpentVisible: this.sky.kunEnabled && (this.serpentVisible || serpView.visible),
        lastCollider: this.lastCollider,
      });
    }

    this.scheduleNextFrame();
  };

  private renderFrame(dt: number) {
    const gl = this.gl;
    this.resize(false);
    if (!this.fCur || !this.fHdr || !this.tCur || !this.tDep || !this.tHdr) return;

    const cel = computeCelestial(
      this.sky.hour,
      this.smoothAtmo,
      this.flight.alt,
      this.smoothShape,
      this.flight.lat,
      this.smoothCloudBase,
    );
    this.lastSunElevationDeg = Math.asin(clamp(cel.sunEl, -1, 1)) / DEG;
    const aboveDeck = computeAboveCloudFactor(
      this.flight.alt,
      this.smoothShape,
      this.smoothCloudBase,
    );
    const belowDeck = 1 - aboveDeck;
    // Subtle fighter airframe micro-buffet during hard thrust surge OR physically cleaving through dense clouds
    const buffetAmt = this.flight.paused
      ? 0
      : clamp(
          Math.abs(this.thrustKickSmooth) * 0.72 +
            this.afterburnerSmooth * 0.35 +
            this.wakeState.turbulenceBuffet * 0.78 -
            0.18,
          0,
          1,
        );
    const buffetPitch = buffetAmt > 0 ? Math.sin(this.time * 43.0) * 0.0016 * buffetAmt : 0;
    const buffetRoll = buffetAmt > 0 ? Math.cos(this.time * 37.0 + 1.1) * 0.0025 * buffetAmt : 0;
    const basis = computeCameraBasis(
      this.flight.yaw,
      clamp(this.flight.pitch + buffetPitch, -1.26, 1.26),
      this.flight.roll + buffetRoll,
    );
    const tan = computeViewportTan(this.w, this.h, this.fovKickDeg);

    const cx = modPos(this.flight.x + this.wind, WORLD_WRAP);
    const cz = modPos(this.flight.z + this.wind * 0.35, WORLD_WRAP);
    // Centered periodic terrain coordinates in [-28km, +28km] so (0, 0) stays aligned with the central alpine lake basin
    const gx = modPos(this.flight.x + TERRAIN_SPAN_M * 0.5, TERRAIN_SPAN_M) - TERRAIN_SPAN_M * 0.5;
    const gz = modPos(this.flight.z + TERRAIN_SPAN_M * 0.5, TERRAIN_SPAN_M) - TERRAIN_SPAN_M * 0.5;

    // Pack lightning uniforms in wrapped cloud coordinates & camera-relative coordinates
    let peakFlash = 0;
    for (let i = 0; i < 3; i++) {
      const b = this.bolts[i];
      const pwr = b.active ? b.intensity : 0;
      peakFlash = Math.max(peakFlash, pwr);
      const bx = modPos(b.x, WORLD_WRAP);
      const bz = modPos(b.z, WORLD_WRAP);

      // Handle shortest signed delta across WORLD_WRAP
      let dx = bx - cx;
      if (dx > WORLD_WRAP * 0.5) dx -= WORLD_WRAP;
      if (dx < -WORLD_WRAP * 0.5) dx += WORLD_WRAP;
      let dz = bz - cz;
      if (dz > WORLD_WRAP * 0.5) dz -= WORLD_WRAP;
      if (dz < -WORLD_WRAP * 0.5) dz += WORLD_WRAP;

      this.flashPosBuf[i * 3 + 0] = cx + dx;
      this.flashPosBuf[i * 3 + 1] = b.y;
      this.flashPosBuf[i * 3 + 2] = cz + dz;
      this.flashPowBuf[i] = pwr;

      this.boltStartBuf[i * 3 + 0] = dx;
      this.boltStartBuf[i * 3 + 1] = b.y - this.flight.alt;
      this.boltStartBuf[i * 3 + 2] = dz;

      const ex = b.endX - b.x;
      const ez = b.endZ - b.z;
      this.boltEndBuf[i * 3 + 0] = dx + ex;
      this.boltEndBuf[i * 3 + 1] = b.endY - this.flight.alt;
      this.boltEndBuf[i * 3 + 2] = dz + ez;

      this.boltMetaBuf[i * 3 + 0] = pwr * b.hasBolt;
      this.boltMetaBuf[i * 3 + 1] = b.boltSeed;
      this.boltMetaBuf[i * 3 + 2] = 0;
    }

    // 1. Sky LUT Pass
    this.use(this.pSky);
    this.bindTex(this.pSky, 'uTrans', this.tTrans);
    this.bindTex(this.pSky, 'uMS', this.tMS);
    if (this.pSky.u.uAltKm) gl.uniform1f(this.pSky.u.uAltKm, this.flight.alt * 1e-3);
    if (this.pSky.u.uSunCz) gl.uniform1f(this.pSky.u.uSunCz, cel.lightDir[1]);
    if (this.pSky.u.uBelowDeck) gl.uniform1f(this.pSky.u.uBelowDeck, belowDeck);
    if (this.pSky.u.uWeatherAtmo) {
      gl.uniform3f(
        this.pSky.u.uWeatherAtmo,
        this.smoothAtmo.overcast,
        this.smoothAtmo.storm,
        this.smoothAtmo.rainShafts,
      );
    }
    this.drawPass(this.fSky, 192, 128);

    const bindCommon = (P: GLProg) => {
      if (P.u.uRight) gl.uniform3fv(P.u.uRight, basis.right);
      if (P.u.uUp) gl.uniform3fv(P.u.uUp, basis.up);
      if (P.u.uFwd) gl.uniform3fv(P.u.uFwd, basis.fwd);
      if (P.u.uTan) gl.uniform2fv(P.u.uTan, tan);
      if (P.u.uAlt) gl.uniform1f(P.u.uAlt, this.flight.alt);
      if (P.u.uCloudXZ) gl.uniform2f(P.u.uCloudXZ, cx, cz);
      if (P.u.uGroundXZ) gl.uniform2f(P.u.uGroundXZ, gx, gz);
      if (P.u.uSun) gl.uniform3fv(P.u.uSun, cel.lightDir);
      if (P.u.uLightI) gl.uniform3fv(P.u.uLightI, cel.lightIntensity);
      if (P.u.uTopLightI) gl.uniform3fv(P.u.uTopLightI, cel.topLightIntensity);
      if (P.u.uBelowDeck) gl.uniform1f(P.u.uBelowDeck, belowDeck);
      if (P.u.uTime) gl.uniform1f(P.u.uTime, this.time);
      const frontActive = this.naturalWeather.transitioning ? 1 : 0;
      const baseCloudShape = frontActive ? this.smoothFromShape : this.smoothShape;
      const curSpeciesIdx = frontActive
        ? (SPECIES_INDEX[NATURAL_WEATHER_REGIMES[this.naturalWeather.currentId].cloudSpecies] ?? 0)
        : (SPECIES_INDEX[this.naturalWeather.cloudSpecies] ?? 0);
      const targetSpeciesIdx =
        SPECIES_INDEX[NATURAL_WEATHER_REGIMES[this.naturalWeather.targetId].cloudSpecies] ?? 0;

      if (P.u.uCov) gl.uniform1f(P.u.uCov, baseCloudShape.coverage);

      if (P.u.uShapeA) {
        gl.uniform4f(
          P.u.uShapeA,
          baseCloudShape.towerHeight,
          baseCloudShape.anvilSpread,
          baseCloudShape.billowScale,
          baseCloudShape.erosion,
        );
      }
      if (P.u.uShapeB) {
        gl.uniform4f(
          P.u.uShapeB,
          baseCloudShape.density,
          baseCloudShape.windShear,
          baseCloudShape.cirrusAmount,
          baseCloudShape.deckBias,
        );
      }
      if (P.u.uShapeC) {
        gl.uniform4f(
          P.u.uShapeC,
          baseCloudShape.waveBanding,
          this.evolutionPhase,
          curSpeciesIdx,
          0,
        );
      }
      if (P.u.uFrontPlane) {
        gl.uniform4f(
          P.u.uFrontPlane,
          this.naturalWeather.frontDirX,
          this.naturalWeather.frontDirZ,
          this.naturalWeather.frontDistM,
          frontActive,
        );
      }
      if (P.u.uFrontShapeA) {
        gl.uniform4f(
          P.u.uFrontShapeA,
          this.smoothTargetShape.coverage,
          this.smoothTargetShape.towerHeight,
          this.smoothTargetShape.anvilSpread,
          this.smoothTargetShape.deckBias,
        );
      }
      if (P.u.uFrontShapeB) {
        gl.uniform4f(
          P.u.uFrontShapeB,
          this.smoothTargetShape.density,
          this.smoothTargetShape.waveBanding,
          this.smoothTargetShape.cirrusAmount,
          targetSpeciesIdx,
        );
      }
      if (P.u.uWeatherAtmo) {
        gl.uniform3f(
          P.u.uWeatherAtmo,
          this.smoothAtmo.overcast,
          this.smoothAtmo.storm,
          this.smoothAtmo.rainShafts,
        );
      }
      if (P.u.uFlashPos) gl.uniform3fv(P.u.uFlashPos, this.flashPosBuf);
      if (P.u.uFlashPow) gl.uniform1fv(P.u.uFlashPow, this.flashPowBuf);
      if (P.u.uWakeA) gl.uniform4fv(P.u.uWakeA, this.wakeABuf);
      if (P.u.uWakeB) gl.uniform4fv(P.u.uWakeB, this.wakeBBuf);
      if (P.u.uWakeVortex) gl.uniform1fv(P.u.uWakeVortex, this.wakeVortexBuf);
      if (P.u.uWakeCount) gl.uniform1i(P.u.uWakeCount, this.wakeActiveCount);
      if (P.u.uCloudBase) gl.uniform1f(P.u.uCloudBase, this.smoothCloudBase);
      if (P.u.uCloudTop) gl.uniform1f(P.u.uCloudTop, computeCloudShellTopM(this.smoothCloudBase));

      this.bindTex(P, 'uShape', this.tShape, gl.TEXTURE_3D);
      this.bindTex(P, 'uDetail', this.tDetail, gl.TEXTURE_3D);
      this.bindTex(P, 'uWeather', this.tWeather);
      this.bindTex(P, 'uTrans', this.tTrans);
      this.bindTex(P, 'uSky', this.tSky);
    };

    // 2. Step & render offscreen 1:1 3D Sky Entities (Aircraft + 1,050m Sky Kun) FIRST so both:
    //    (a) their 3D cloud-cleaving wakes carve real paths in Pass 4 (pCloud), and
    //    (b) their canvas uploads into tOverlay for unified volumetric cloud occlusion & distance blur in Pass 6 (pComp)!
    const { localTerrainM, inEverestNoFly } = this.getLocalAirspaceContext();
    let overlayVisible = false;
    let nearestWildlife: import('./altitudeWildlife').WildlifeGroupState | null = null;
    if (this.sky.aircraftEnabled || this.sky.kunEnabled) {
      const overlay = this.ensureAircraftOverlay();
      if (overlay) {
        const ar = overlay.render(
          dt,
          this.flight,
          basis,
          tan,
          cel,
          peakFlash,
          belowDeck,
          this.w,
          this.h,
          this.sky.aircraftEnabled,
          this.flight.paused,
          this.chasingAircraft,
          this.sky.kunEnabled,
          this.chasingKun,
          localTerrainM,
          inEverestNoFly,
          this.smoothCloudBase,
          this.serpentPoses,
          this.heightfield,
          this.sky.terrain.enabled,
          this.sky.terrain.peakScale,
        );
        this.aircraftActive = this.sky.aircraftEnabled && ar.active;
        this.aircraftDistanceM = this.sky.aircraftEnabled ? ar.distanceM : 0;
        this.aircraftVisible = this.sky.aircraftEnabled && ar.visible;
        this.aircraftLabel = this.sky.aircraftEnabled ? ar.label : '';
        this.aircraftCallsign = this.sky.aircraftEnabled ? ar.callsign : '';
        this.aircraftScreenX = ar.screenX;
        this.aircraftScreenY = ar.screenY;
        this.aircraftEdgeAngleDeg = ar.edgeAngleDeg;

        this.kunActive = this.sky.kunEnabled && ar.kun.active;
        this.kunDistanceM = this.sky.kunEnabled ? ar.kun.distanceM : 0;
        this.kunVisible = this.sky.kunEnabled && ar.kun.visible;
        this.kunScreenX = ar.kun.screenX;
        this.kunScreenY = ar.kun.screenY;
        this.kunEdgeAngleDeg = ar.kun.edgeAngleDeg;
        this.serpentVisible = this.sky.kunEnabled && ar.serpentVisible;
        const wildlifeVisible = this.sky.kunEnabled && ar.wildlifeVisible;
        nearestWildlife = wildlifeVisible ? ar.nearestWildlife : null;

        overlayVisible = this.aircraftVisible || this.kunVisible || this.serpentVisible || wildlifeVisible;
        if (overlayVisible && this.tOverlay && this.aircraftCanvas) {
          gl.bindTexture(gl.TEXTURE_2D, this.tOverlay);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.aircraftCanvas);
        }
      }
    } else {
      if (this.aircraftOverlay) {
        this.aircraftOverlay.render(
          dt,
          this.flight,
          basis,
          tan,
          cel,
          peakFlash,
          belowDeck,
          this.w,
          this.h,
          false,
          this.flight.paused,
          false,
          false,
          false,
          localTerrainM,
          inEverestNoFly,
          this.smoothCloudBase,
          [],
          this.heightfield,
          this.sky.terrain.enabled,
          this.sky.terrain.peakScale,
        );
      }
      this.aircraftActive = false;
      this.aircraftDistanceM = 0;
      this.aircraftVisible = false;
      this.aircraftLabel = '';
      this.aircraftCallsign = '';
      this.chasingAircraft = false;
      this.aircraftCaughtUp = false;
      this.kunActive = false;
      this.kunDistanceM = 0;
      this.kunVisible = false;
      this.chasingKun = false;
      this.kunCaughtUp = false;
      this.serpentVisible = false;
    }

    // Pack camera-relative 3D cloud-cleaving wake capsules (player flight path + aircraft wake + 1km Sky Kun canyon)
    const liveAirEnc = this.sky.aircraftEnabled && this.aircraftOverlay ? this.aircraftOverlay.getEncounter() : null;
    const liveKunEnc = this.sky.kunEnabled && this.aircraftOverlay ? this.aircraftOverlay.getKunEncounter() : null;
    const packedWake = packWakeUniforms(
      this.wakeState,
      this.flight,
      liveAirEnc,
      this.sky.aircraftEnabled,
      liveKunEnc,
      this.sky.kunEnabled,
      this.wakeABuf,
      this.wakeBBuf,
      this.wakeVortexBuf,
    );
    this.wakeActiveCount = packedWake.activeCount;

    // 3. Hardware-Z-Buffered Alpine GeoClipmap Mountains + 3D Spruce Canopy + Planar Mirror Pass
    //    Runs BEFORE FS_CLOUD so towering peaks (4.0–6.2 km) clip cloud rays cleanly & pierce above the sea of clouds!
    const terrainCfg = this.sky.terrain;
    const mirrorActive =
      terrainCfg.enabled &&
      terrainCfg.waterReflect > 0.02 &&
      this.flight.alt > terrainCfg.waterLevelM + 8 &&
      !!this.fMirror &&
      !!this.tMirror;

    const renderTerrainPass = (
      fbo: WebGLFramebuffer,
      pw: number,
      ph: number,
      camRight: [number, number, number],
      camUp: [number, number, number],
      camFwd: [number, number, number],
      eyeAlt: number,
      isMirror: boolean,
      drawCanopy: boolean,
    ) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1.0);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      this.use(this.pTerrain);
      bindCommon(this.pTerrain);
      if (this.pTerrain.u.uRight) gl.uniform3fv(this.pTerrain.u.uRight, camRight);
      if (this.pTerrain.u.uUp) gl.uniform3fv(this.pTerrain.u.uUp, camUp);
      if (this.pTerrain.u.uFwd) gl.uniform3fv(this.pTerrain.u.uFwd, camFwd);
      if (this.pTerrain.u.uEye) gl.uniform3f(this.pTerrain.u.uEye, gx, eyeAlt, gz);
      if (this.pTerrain.u.uTerrainSpan) gl.uniform1f(this.pTerrain.u.uTerrainSpan, TERRAIN_SPAN_M);
      if (this.pTerrain.u.uHeightRes) gl.uniform1f(this.pTerrain.u.uHeightRes, this.heightfield.size);
      if (this.pTerrain.u.uPeakScale) gl.uniform1f(this.pTerrain.u.uPeakScale, terrainCfg.peakScale);
      if (this.pTerrain.u.uSnowline) gl.uniform1f(this.pTerrain.u.uSnowline, terrainCfg.snowlineM);
      if (this.pTerrain.u.uVegDensity) gl.uniform1f(this.pTerrain.u.uVegDensity, terrainCfg.vegetationDensity);
      if (this.pTerrain.u.uWaterLevel) gl.uniform1f(this.pTerrain.u.uWaterLevel, terrainCfg.waterLevelM);
      if (this.pTerrain.u.uMirrorPass) gl.uniform1f(this.pTerrain.u.uMirrorPass, isMirror ? 1 : 0);
      if (this.pTerrain.u.uNight) gl.uniform1f(this.pTerrain.u.uNight, cel.night);
      this.bindTex(this.pTerrain, 'uHeights', this.tHeight);
      this.bindTex(this.pTerrain, 'uDisp', this.tDisp);

      // Pass A: 6-ring GeoClipmap alpine mountains
      if (this.pTerrain.u.uCanopy) gl.uniform1i(this.pTerrain.u.uCanopy, 0);
      gl.bindVertexArray(this.terrainVao);
      gl.drawElements(gl.TRIANGLES, this.terrainIndexCount, gl.UNSIGNED_INT, 0);

      // Pass B: Optimized Procedural 3D evergreen spruce pine canopy (altitude/pitch skipped + reduced frustum-culled grid)
      if (drawCanopy) {
        const treeDispatch = computeTreeCanopyDispatch(
          eyeAlt,
          terrainCfg.snowlineM,
          terrainCfg.vegetationDensity,
          camFwd[1],
          this.sky.quality,
          this.isSoftwareGl,
        );
        if (treeDispatch.enabled) {
          if (this.pTerrain.u.uCanopy) gl.uniform1i(this.pTerrain.u.uCanopy, 1);
          if (this.pTerrain.u.uTreeGrid) gl.uniform1f(this.pTerrain.u.uTreeGrid, treeDispatch.grid);
          if (this.pTerrain.u.uTreeSpacing) gl.uniform1f(this.pTerrain.u.uTreeSpacing, treeDispatch.spacingM);
          gl.bindVertexArray(this.vao);
          gl.drawArrays(gl.TRIANGLES, 0, treeDispatch.vertexCount);
        }
      }

      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.vao);
    };

    if (terrainCfg.enabled && this.fTerrain && this.tTerrain) {
      renderTerrainPass(
        this.fTerrain,
        this.w,
        this.h,
        basis.right,
        basis.up,
        basis.fwd,
        this.flight.alt,
        false,
        true,
      );
      if (mirrorActive && this.fMirror) {
        const mirrorRight: [number, number, number] = [basis.right[0], -basis.right[1], basis.right[2]];
        const mirrorUp: [number, number, number] = [basis.up[0], -basis.up[1], basis.up[2]];
        const mirrorFwd: [number, number, number] = [basis.fwd[0], -basis.fwd[1], basis.fwd[2]];
        const mirrorAlt = 2 * terrainCfg.waterLevelM - this.flight.alt;
        renderTerrainPass(
          this.fMirror,
          this.mw,
          this.mh,
          mirrorRight,
          mirrorUp,
          mirrorFwd,
          mirrorAlt,
          true,
          false,
        );
      }
    }

    // 4. Volumetric Cloud Ray-March Pass (clips cleanly against mountain peaks & carves 3D physical wakes!)
    this.use(this.pCloud);
    bindCommon(this.pCloud);
    if (this.tTerrain) this.bindTex(this.pCloud, 'uTerrain', this.tTerrain);
    if (this.pCloud.u.uTerrainEnabled) gl.uniform1f(this.pCloud.u.uTerrainEnabled, terrainCfg.enabled ? 1 : 0);
    const tier = this.getTierParams();
    if (this.pCloud.u.uJit) gl.uniform2f(this.pCloud.u.uJit, 0, this.frame % 64);
    if (this.pCloud.u.uPxA) gl.uniform1f(this.pCloud.u.uPxA, (2 * tan[1]) / this.ch);
    if (this.pCloud.u.uTier) gl.uniform3f(this.pCloud.u.uTier, tier[0], tier[1], tier[2]);
    this.drawPass(this.fCur, this.cw, this.ch);

    // 5. Temporal Reprojection & Edge-Aware Denoise Pass
    const curCam = {
      right: basis.right,
      up: basis.up,
      fwd: basis.fwd,
      x: this.flight.x,
      z: this.flight.z,
      alt: this.flight.alt,
    };
    const prev = this.prevCam ?? curCam;
    if (this.resetHistory) this.accN = 0;
    this.accN++;
    // Raise blend rate during bright lightning flashes & rapid camera turns so newly exposed clouds look solid immediately
    const turnSpeed = Math.abs(this.yawV) + Math.abs(this.pitchV);
    const minBlend = turnSpeed > 0.12 ? clamp(0.24 + turnSpeed * 0.22, 0.24, 0.48) : 0.16;
    const blend = peakFlash > 0.15 ? 0.65 : Math.max(minBlend, 1 / this.accN);

    this.use(this.pTemp);
    this.bindTex(this.pTemp, 'uCur', this.tCur);
    this.bindTex(this.pTemp, 'uDep', this.tDep);
    this.bindTex(this.pTemp, 'uHist', this.tHist[this.hi]!);
    if (this.pTemp.u.uPx) gl.uniform2f(this.pTemp.u.uPx, 1 / this.cw, 1 / this.ch);
    if (this.pTemp.u.uTan) gl.uniform2fv(this.pTemp.u.uTan, tan);
    if (this.pTemp.u.uRight) gl.uniform3fv(this.pTemp.u.uRight, basis.right);
    if (this.pTemp.u.uUp) gl.uniform3fv(this.pTemp.u.uUp, basis.up);
    if (this.pTemp.u.uFwd) gl.uniform3fv(this.pTemp.u.uFwd, basis.fwd);
    if (this.pTemp.u.uPRight) gl.uniform3fv(this.pTemp.u.uPRight, prev.right);
    if (this.pTemp.u.uPUp) gl.uniform3fv(this.pTemp.u.uPUp, prev.up);
    if (this.pTemp.u.uPFwd) gl.uniform3fv(this.pTemp.u.uPFwd, prev.fwd);
    if (this.pTemp.u.uDelta) {
      gl.uniform3f(
        this.pTemp.u.uDelta,
        curCam.x - prev.x,
        curCam.alt - prev.alt,
        curCam.z - prev.z,
      );
    }
    if (this.pTemp.u.uReset) gl.uniform1f(this.pTemp.u.uReset, this.resetHistory);
    if (this.pTemp.u.uBlend) gl.uniform1f(this.pTemp.u.uBlend, blend);
    this.hi ^= 1;
    this.drawPass(this.fHist[this.hi]!, this.cw, this.ch);
    this.resetHistory = 0;
    this.prevCam = curCam;

    // Physically calibrated exposure shared by unified HDR entity compositing (pComp) & ACES grading (pFinal)
    const sunHigh = smoothstep(-0.08, 0.35, cel.sunEl);
    const dayExp = 0.42 + (1 - sunHigh) * 0.44;
    const pureOvercastBelow = this.smoothAtmo.overcast * (1 - this.smoothAtmo.storm) * belowDeck;
    const stormBelow = this.smoothAtmo.storm * belowDeck;
    const weatherExposure = 1 + pureOvercastBelow * 0.32 - stormBelow * 0.28;
    const nightExp = 16.0 + (1 - stormBelow) * 5.0;
    const exposure = dayExp * Math.max(0.52, weatherExposure) * (1 - cel.night) + nightExp * cel.night;

    // 6. Unified HDR Composite Pass (Sky, Cloud-Piercing Peaks, Planar-Mirrored Water, Bilateral Clouds, Cloud-Occluded Aircraft/Kun/White Serpents, 3D Lightning)
    const entSegs = computeEntityOcclusionSegments(
      this.flight,
      this.aircraftVisible ? liveAirEnc : null,
      this.kunVisible ? liveKunEnc : null,
      this.serpentVisible ? this.serpentPoses : undefined,
      this.sky.kunEnabled,
      nearestWildlife,
    );

    this.use(this.pComp);
    bindCommon(this.pComp);
    this.bindTex(this.pComp, 'uCloud', this.tHist[this.hi]!);
    this.bindTex(this.pComp, 'uDep', this.tDep);
    if (this.tTerrain) this.bindTex(this.pComp, 'uTerrain', this.tTerrain);
    if (this.tMirror) this.bindTex(this.pComp, 'uMirror', this.tMirror);
    if (this.tOverlay) this.bindTex(this.pComp, 'uOverlay', this.tOverlay);
    this.bindTex(this.pComp, 'uHeights', this.tHeight);
    this.bindTex(this.pComp, 'uDisp', this.tDisp);
    if (this.pComp.u.uCloudPx) gl.uniform2f(this.pComp.u.uCloudPx, 1 / this.cw, 1 / this.ch);
    if (this.pComp.u.uFullPx) gl.uniform2f(this.pComp.u.uFullPx, 1 / this.w, 1 / this.h);
    if (this.pComp.u.uOverlayActive) gl.uniform1f(this.pComp.u.uOverlayActive, overlayVisible ? 1 : 0);
    if (this.pComp.u.uExposure) gl.uniform1f(this.pComp.u.uExposure, exposure);
    if (this.pComp.u.uAirStart) gl.uniform4fv(this.pComp.u.uAirStart, entSegs.airStart);
    if (this.pComp.u.uAirEnd) gl.uniform4fv(this.pComp.u.uAirEnd, entSegs.airEnd);
    if (this.pComp.u.uKunStart) gl.uniform4fv(this.pComp.u.uKunStart, entSegs.kunStart);
    if (this.pComp.u.uKunEnd) gl.uniform4fv(this.pComp.u.uKunEnd, entSegs.kunEnd);
    if (this.pComp.u.uSerpStart) gl.uniform4fv(this.pComp.u.uSerpStart, entSegs.serpStart);
    if (this.pComp.u.uSerpEnd) gl.uniform4fv(this.pComp.u.uSerpEnd, entSegs.serpEnd);
    if (this.pComp.u.uWildStart) gl.uniform4fv(this.pComp.u.uWildStart, entSegs.wildStart);
    if (this.pComp.u.uWildEnd) gl.uniform4fv(this.pComp.u.uWildEnd, entSegs.wildEnd);
    if (this.pComp.u.uTerrainEnabled) gl.uniform1f(this.pComp.u.uTerrainEnabled, terrainCfg.enabled ? 1 : 0);
    if (this.pComp.u.uTerrainSpan) gl.uniform1f(this.pComp.u.uTerrainSpan, TERRAIN_SPAN_M);
    if (this.pComp.u.uHeightRes) gl.uniform1f(this.pComp.u.uHeightRes, this.heightfield.size);
    if (this.pComp.u.uPeakScale) gl.uniform1f(this.pComp.u.uPeakScale, terrainCfg.peakScale);
    if (this.pComp.u.uWaterLevel) gl.uniform1f(this.pComp.u.uWaterLevel, terrainCfg.waterLevelM);
    if (this.pComp.u.uWaterWave) gl.uniform1f(this.pComp.u.uWaterWave, terrainCfg.waterWave);
    if (this.pComp.u.uWaterReflect) gl.uniform1f(this.pComp.u.uWaterReflect, terrainCfg.waterReflect);
    if (this.pComp.u.uMirrorActive) gl.uniform1f(this.pComp.u.uMirrorActive, mirrorActive ? 1 : 0);
    if (this.pComp.u.uSunDir) gl.uniform3fv(this.pComp.u.uSunDir, cel.sun);
    if (this.pComp.u.uMoonDir) gl.uniform3fv(this.pComp.u.uMoonDir, cel.moon);
    if (this.pComp.u.uNight) gl.uniform1f(this.pComp.u.uNight, cel.night);
    if (this.pComp.u.uSunI) gl.uniform3f(this.pComp.u.uSunI, 22, 22, 22);
    if (this.pComp.u.uBoltStart) gl.uniform3fv(this.pComp.u.uBoltStart, this.boltStartBuf);
    if (this.pComp.u.uBoltEnd) gl.uniform3fv(this.pComp.u.uBoltEnd, this.boltEndBuf);
    if (this.pComp.u.uBoltMeta) gl.uniform3fv(this.pComp.u.uBoltMeta, this.boltMetaBuf);
    this.drawPass(this.fHdr, this.w, this.h);

    // 7. Multi-Level Bloom Pyramid
    this.use(this.pDown);
    let srcTex = this.tHdr;
    let sw = this.w;
    let sh = this.h;
    for (let i = 0; i < this.bloom.length; i++) {
      this.texUnit = 0;
      this.bindTex(this.pDown, 'uTex', srcTex);
      if (this.pDown.u.uPx) gl.uniform2f(this.pDown.u.uPx, 1 / sw, 1 / sh);
      if (this.pDown.u.uFirst) gl.uniform1f(this.pDown.u.uFirst, i === 0 ? 1 : 0);
      this.drawPass(this.bloom[i].fbo, this.bloom[i].w, this.bloom[i].h);
      srcTex = this.bloom[i].tex;
      sw = this.bloom[i].w;
      sh = this.bloom[i].h;
    }

    this.use(this.pUp);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      this.texUnit = 0;
      this.bindTex(this.pUp, 'uTex', this.bloom[i].tex);
      if (this.pUp.u.uPx) gl.uniform2f(this.pUp.u.uPx, 1 / this.bloom[i].w, 1 / this.bloom[i].h);
      this.drawPass(this.bloom[i - 1].fbo, this.bloom[i - 1].w, this.bloom[i - 1].h);
    }
    gl.disable(gl.BLEND);

    // 8. Final Tone Mapping, ACES Grading & Near-Cloud-Gated Fleeting Canopy Mist Pass
    this.use(this.pFinal);
    this.bindTex(this.pFinal, 'uHdr', this.tHdr);
    this.bindTex(this.pFinal, 'uBloom', this.bloom[0].tex);
    this.bindTex(this.pFinal, 'uCloud', this.tHist[this.hi]!);
    this.bindTex(this.pFinal, 'uDep', this.tDep);
    if (this.pFinal.u.uTime) gl.uniform1f(this.pFinal.u.uTime, this.time);
    if (this.pFinal.u.uNight) gl.uniform1f(this.pFinal.u.uNight, cel.night);
    if (this.pFinal.u.uExposure) gl.uniform1f(this.pFinal.u.uExposure, exposure);
    if (this.pFinal.u.uFlashAmb) gl.uniform1f(this.pFinal.u.uFlashAmb, peakFlash);
    if (this.pFinal.u.uBelowDeck) gl.uniform1f(this.pFinal.u.uBelowDeck, belowDeck);
    if (this.pFinal.u.uCloudPierce) {
      gl.uniform1f(this.pFinal.u.uCloudPierce, this.flight.paused ? 0 : this.wakeState.playerCloudPierce);
    }
    if (this.pFinal.u.uThrustKick) {
      const visualKick = this.flight.paused
        ? 0
        : clamp(Math.max(0, this.thrustKickSmooth) * 0.78 + this.afterburnerSmooth * 0.28, 0, 1);
      gl.uniform1f(this.pFinal.u.uThrustKick, visualKick);
    }
    if (this.pFinal.u.uWeatherAtmo) {
      gl.uniform3f(
        this.pFinal.u.uWeatherAtmo,
        this.smoothAtmo.overcast,
        this.smoothAtmo.storm,
        this.smoothAtmo.rainShafts,
      );
    }
    this.drawPass(null, this.w, this.h);
  }

  public dispose() {
    this.disposed = true;
    this.cancelScheduledFrame();
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.aircraftOverlay?.dispose();
    this.aircraftOverlay = null;
    this.aircraftCanvas = null;

    const gl = this.gl;
    this.destroyViewportTargets();
    [
      this.tShape,
      this.tDetail,
      this.tWeather,
      this.tTrans,
      this.tMS,
      this.tSky,
      this.tHeight,
      this.tDisp,
      this.tOverlay,
    ].forEach((t) => t && gl.deleteTexture(t));
    [this.fWeather, this.fSky].forEach((f) => f && gl.deleteFramebuffer(f));
    [
      this.pWeather,
      this.pSky,
      this.pCloud,
      this.pTemp,
      this.pTerrain,
      this.pComp,
      this.pDown,
      this.pUp,
      this.pFinal,
    ].forEach((p) => p && gl.deleteProgram(p.p));
    if (this.terrainVbo) gl.deleteBuffer(this.terrainVbo);
    if (this.terrainIbo) gl.deleteBuffer(this.terrainIbo);
    if (this.terrainVao) gl.deleteVertexArray(this.terrainVao);
    if (this.vao) gl.deleteVertexArray(this.vao);
  }
}

