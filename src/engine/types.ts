export type WeatherMode = 'clear' | 'overcast' | 'thunderstorm';

export type CloudSpecies =
  | 'natural_mix'
  | 'cumulus'
  | 'cumulonimbus'
  | 'stratocumulus'
  | 'altocumulus'
  | 'cirrus'
  | 'lenticularis'
  | 'stratus';

export type QualityTier = 'auto' | 'high' | 'medium' | 'low';

export type AircraftType = 'airliner' | 'business_jet' | 'fighter';

export interface CloudShapeParams {
  /** Global cloud coverage 0.08..0.95 */
  coverage: number;
  /** Vertical tower growth factor 0.1..1.4 (controls TW_E & tower scale) */
  towerHeight: number;
  /** Upper anvil spread & dome flatness 0.0..1.0 */
  anvilSpread: number;
  /** Macro billow lobe scale 0.45..1.8 (inverse of shape spatial frequency) */
  billowScale: number;
  /** Cauliflower detail erosion strength 0.1..0.95 */
  erosion: number;
  /** Optical density / extinction multiplier 0.35..1.85 */
  density: number;
  /** Horizontal stagger / wind shear lean 0.0..1.0 */
  windShear: number;
  /** High-altitude wispy cirrus presence 0.0..1.0 */
  cirrusAmount: number;
  /** Dynamic 4D morph/boiling speed 0.0..2.0 */
  evolutionSpeed: number;
  /** Base deck vs tower dominance (-1 = flat sheet/deck, 0 = balanced, +1 = tall towers) */
  deckBias: number;
  /** Lenticular / wave banding intensity 0.0..1.0 */
  waveBanding: number;
}

export interface WeatherAtmosphere {
  /** 0 = bright clear sun, 1 = full heavy overcast */
  overcast: number;
  /** 0 = calm, 1 = violent electrical thunderstorm */
  storm: number;
  /** Rain shaft / virga visibility under storm clouds 0..1 */
  rainShafts: number;
  /** Lightning frequency multiplier 0..2 */
  lightningRate: number;
}

export interface FlightState {
  x: number;
  z: number;
  alt: number;
  /** Earth latitude in degrees (-84.9..+84.9, +N / -S) */
  lat: number;
  /** Earth longitude in degrees (-180..+180, +E / -W) */
  lon: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number; // m/s
  paused: boolean;
  autoCruise: boolean;
}

export type TerrainPresetId = 'alpine_lake' | 'high_peaks' | 'archipelago' | 'emerald_valley';

export interface TerrainConfig {
  /** Whether the alpine mountain landscape & lake plane are enabled */
  enabled: boolean;
  /** Active preset tag (or custom when manually adjusted) */
  presetId: TerrainPresetId | 'custom';
  /** Mountain massif vertical height scale (0.3..1.6, default 1.0) */
  peakScale: number;
  /** Alpine snowline base elevation in meters (950..5800, default 1680) */
  snowlineM: number;
  /** Ground vegetation & 3D evergreen spruce forest density (0..1.5, default 1.0) */
  vegetationDensity: number;
  /** Water surface elevation in meters (-240..1250, default 0) */
  waterLevelM: number;
  /** Water wave choppiness & ripple amplitude (0..1, default 0.34) */
  waterWave: number;
  /** Planar mirror reflection strength on water surface (0..1, default 0.88) */
  waterReflect: number;
}

export interface SkyState {
  hour: number; // 0..24 local solar time
  timeFlow: boolean;
  /** Solar progression speed in hours per real second (0 = paused, 0.08 = sunset drift, 0.25 = sunset timelapse, 0.65 = fast cycle) */
  timeSpeed: number;
  weatherMode: WeatherMode;
  cloudSpecies: CloudSpecies;
  shape: CloudShapeParams;
  atmosphere: WeatherAtmosphere;
  seed: number;
  quality: QualityTier;
  /** Whether random high-precision 3D aircraft encounters are shown */
  aircraftEnabled: boolean;
  /** Whether the colossal ancient mythical Sky Kun (沧溟巨鲲) is enabled */
  kunEnabled: boolean;
  /** Alpine mountain peaks, ground vegetation & water surface controls */
  terrain: TerrainConfig;
}

export interface EarthLandmark {
  id: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
  alt: number;
  recommendedHour?: number;
}

export interface LightningBolt {
  active: boolean;
  /** World XZ relative to cloud wrap & altitude (m) */
  x: number;
  y: number;
  z: number;
  /** End point for visible bolt channel */
  endX: number;
  endY: number;
  endZ: number;
  /** Current normalized flash intensity 0..1 */
  intensity: number;
  /** Elapsed time since strike start (s) */
  age: number;
  /** Total duration of flash + restrikes (s) */
  duration: number;
  /** Random seed for jagged bolt path */
  boltSeed: number;
  /** 0 = intra-cloud sheet lightning, 1 = cloud-to-ground / cloud-to-cloud visible bolt */
  hasBolt: number;
  /** Distance from camera in meters (for thunder delay) */
  distance: number;
}

export interface ScenePreset {
  id: string;
  name: string;
  subtitle: string;
  weatherMode: WeatherMode;
  cloudSpecies: CloudSpecies;
  hour: number;
  timeFlow?: boolean;
  timeSpeed?: number;
  flight: Partial<FlightState>;
  shapeOverrides?: Partial<CloudShapeParams>;
}

export interface CloudSpeciesMeta {
  id: CloudSpecies;
  name: string;
  latin: string;
  description: string;
  defaultShape: CloudShapeParams;
  recommendedAlt: number;
}

export interface TelemetrySnapshot {
  alt: number;
  lat: number;
  lon: number;
  headingDeg: number;
  sunElevationDeg: number;
  speedKmh: number;
  hour: number;
  fps: number;
  activeFlash: number;
  lightningCount: number;
  pitch: number;
  aircraftActive: boolean;
  aircraftDistanceM: number;
  aircraftVisible: boolean;
  aircraftLabel: string;
  aircraftCallsign: string;
  aircraftChasing: boolean;
  aircraftCaughtUp: boolean;
  /** Normalized screen-space indicator when an aircraft is active in the sector (for edge radar pointer) */
  aircraftScreenX: number; // 0..1
  aircraftScreenY: number; // 0..1
  aircraftEdgeAngleDeg: number;
  /** Non-empty airspace restriction note when aircraft cannot spawn at current altitude/zone (e.g. Everest no-fly zone) */
  aircraftAirspaceNote: string;
  /** Colossal ancient Sky Kun (沧溟巨鲲) live presence & escort telemetry */
  kunActive: boolean;
  kunDistanceM: number;
  kunVisible: boolean;
  kunChasing: boolean;
  kunCaughtUp: boolean;
  kunScreenX: number;
  kunScreenY: number;
  kunEdgeAngleDeg: number;
  /** Autonomous natural weather readout (no manual override) */
  weatherMode: WeatherMode;
  weatherLabel: string;
  cloudSpecies: CloudSpecies;
  aboveCloudDeck: boolean;
  overcastLevel: number;
  stormLevel: number;
  /** Physical cloud-cleaving pierce intensity 0..1 when flying through clouds */
  cloudPierce: number;
  /** Nearest or actively tracked famous cloud-sea mountain landmark telemetry */
  landmarkId: string | null;
  landmarkName: string;
  landmarkRegion: string;
  landmarkElevationM: number;
  landmarkDistanceM: number;
  landmarkTracking: boolean;
  landmarkArrived: boolean;
  landmarkCanCheckin: boolean;
  landmarkVisible: boolean;
  landmarkScreenX: number;
  landmarkScreenY: number;
  landmarkEdgeAngleDeg: number;
  /** High-altitude Snow-Mountain White Serpent telemetry */
  serpentActive: boolean;
  serpentName: string;
  serpentDistanceM: number;
  serpentVisible: boolean;
  /** Most recent solid-body collision contact (anti-clipping feedback) */
  lastCollider: 'none' | 'terrain' | 'water' | 'serpent' | 'kun' | 'wildlife' | 'aircraft';
}
