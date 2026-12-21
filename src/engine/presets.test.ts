import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_SPECIES_LIST,
  EARTH_LANDMARKS,
  INITIAL_FLIGHT,
  MAX_FIGHTER_SPEED_MS,
  MIL_POWER_SPEED_MS,
  computeCameraBasis,
  computeCelestial,
  computeCloudDeckTopM,
  computeCompassHeadingDeg,
  computeDragSteeringDelta,
  computeSunYaw,
  computeViewportTan,
  createEmptyBolt,
  evaluateLightningEnvelope,
  formatHeadingCardinal,
  formatHour,
  formatLat,
  formatLon,
  getSpeciesMeta,
  getWeatherAtmosphere,
  sliderToSpeed,
  spawnLightningBolt,
  speedToSlider,
  stepEarthCoordinates,
  stepFighterPropulsion,
  stepFlightState,
  stepLightningBolts,
} from './presets';
import {
  AIRCRAFT_CATALOG,
  computeAircraftScreenIndicator,
  computeAircraftViewTransform,
  computeChaseAutopilot,
  createInitialAircraftEncounter,
  getAircraftAirspaceEligibility,
  spawnRandomAircraftEncounter,
  stepAircraftEncounter,
  worldVecToThreeView,
} from './aircraftKinematics';
import {
  KUN_LENGTH_M,
  KUN_RENDER_SCALE,
  KUN_WINGSPAN_M,
  computeKunEscortAutopilot,
  computeKunViewTransform,
  evaluateWhaleBreachKinematics,
  spawnKunEncounter,
  stepKunEncounter,
} from './kunKinematics';
import {
  WILDLIFE_SPECIES,
  createAltitudeWildlifeState,
  getEligibleWildlifeSpecies,
  spawnWildlifeGroup,
  stepAltitudeWildlife,
} from './altitudeWildlife';
import {
  MAX_RIBBON_INDICES,
  MAX_RIBBON_VERTS,
  createContrailSimulation,
  evaluateContrailPuffVisual,
  packContrailRibbonGeometry,
  stepContrailSimulation,
} from './contrailSystem';
import {
  FRONT_END_DIST_M,
  FRONT_START_DIST_M,
  NATURAL_WEATHER_REGIMES,
  createNaturalWeatherState,
  pickInitialNaturalRegime,
  stepNaturalWeather,
} from './naturalWeather';
import {
  DEFAULT_TERRAIN_CONFIG,
  TERRAIN_PRESETS,
  TERRAIN_SPAN_M,
  computeSafeGroundFloorM,
  computeTreeCanopyDispatch,
  generateAlpineHeightfield,
  generateTerrainDisplacementMap,
  sanitizeTerrainConfig,
} from './terrainHeightfield';
import {
  MAX_WAKE_CAPSULES,
  computeEntityOcclusionSegments,
  createCloudWakeState,
  packWakeUniforms,
  stepCloudWakeState,
} from './cloudWake';
import {
  FAMOUS_PEAK_LANDMARKS,
  computeLandmarkAutopilot,
  computeLandmarkJumpFlight,
  computeLandmarkScreenIndicator,
  computeTargetCloudBaseM,
  findNearestLandmark,
  getLandmarkById,
  isInEverestNoFlyZone,
  wrapTerrainDelta,
} from './landmarks';
import {
  LOCKED_SERPENT_PEAK_ID,
  SNOW_SERPENT_SPECS,
  computeNearestSerpentView,
  evaluateAllSerpents,
} from './serpentKinematics';
import {
  PLAYER_SERPENT_BUFFER_M,
  PLAYER_WATER_CLEARANCE_M,
  resolveAllSolidCollisions,
  resolveKunSolidCollision,
  resolveWildlifeSolidCollision,
} from './collision';
import {
  UI_STRINGS,
  detectBrowserLocale,
  normalizeLocale,
  resolveInitialLocale,
  translateEngineError,
  translateLandmarkName,
  translateWeatherLabel,
} from './i18n';

test('all natural cloud species have distinct meteorological defaults', () => {
  assert.ok(CLOUD_SPECIES_LIST.length >= 7);
  const cb = getSpeciesMeta('cumulonimbus');
  const st = getSpeciesMeta('stratus');
  const len = getSpeciesMeta('lenticularis');
  const ci = getSpeciesMeta('cirrus');

  assert.ok(cb.defaultShape.towerHeight > st.defaultShape.towerHeight);
  assert.ok(cb.defaultShape.anvilSpread > 0.7);
  assert.ok(len.defaultShape.waveBanding > 0.85);
  assert.ok(len.defaultShape.erosion < 0.25);
  assert.ok(ci.defaultShape.cirrusAmount > 0.9);
});

test('overcast and thunderstorm attenuate radiance below clouds and restore full sun above cloud tops', () => {
  const stratus = getSpeciesMeta('stratus').defaultShape;
  const clear = computeCelestial(13, getWeatherAtmosphere('clear'), 1200, stratus);
  const overcastBelow = computeCelestial(13, getWeatherAtmosphere('overcast'), 1100, stratus);
  const overcastAbove = computeCelestial(13, getWeatherAtmosphere('overcast'), 5200, stratus);
  const stormBelow = computeCelestial(13, getWeatherAtmosphere('thunderstorm'), 1100, stratus);

  assert.equal(clear.useSun, true);
  assert.ok(overcastBelow.lightIntensity[0] < clear.lightIntensity[0], 'below thick overcast deck is dimmer');
  assert.ok(stormBelow.lightIntensity[0] < overcastBelow.lightIntensity[0], 'below storm deck is darker');
  assert.ok(
    Math.abs(overcastAbove.lightIntensity[0] - clear.lightIntensity[0]) < 1e-3,
    'climbing above the overcast cloud deck restores full bright sunlight',
  );
  // Storm shifts spectral balance cooler below cloud deck (B > R)
  assert.ok(stormBelow.lightIntensity[2] > stormBelow.lightIntensity[0]);
});

test('computeViewportTan handles both portrait and landscape orientations safely', () => {
  const land = computeViewportTan(844, 390);
  const port = computeViewportTan(390, 844);

  assert.ok(land[0] > land[1], 'landscape tanX should exceed tanY');
  assert.ok(land[1] > 0.36 && land[1] < 0.48, 'landscape vertical FOV uses natural ~45 deg cinematic lens');
  assert.ok(port[1] > port[0], 'portrait tanY should exceed tanX');
  assert.ok(port[0] > 0.32 && port[1] <= 1.20, 'portrait FOV remains balanced and unclipped');
});

test('camera basis vectors remain orthonormal', () => {
  const b = computeCameraBasis(0.7, -0.25, 0.18);
  const len = (v: [number, number, number]) => Math.hypot(v[0], v[1], v[2]);
  const dot = (a: [number, number, number], c: [number, number, number]) =>
    a[0] * c[0] + a[1] * c[1] + a[2] * c[2];

  assert.ok(Math.abs(len(b.fwd) - 1) < 1e-6);
  assert.ok(Math.abs(len(b.right) - 1) < 1e-6);
  assert.ok(Math.abs(len(b.up) - 1) < 1e-6);
  assert.ok(Math.abs(dot(b.fwd, b.right)) < 1e-6);
  assert.ok(Math.abs(dot(b.fwd, b.up)) < 1e-6);
});

test('flight physics advances position when active and holds when paused', () => {
  const res = stepFlightState(INITIAL_FLIGHT, { yawRate: 0.4, pitchRate: 0.1, idleSeconds: 0, time: 1 }, 0.1);
  assert.notEqual(res.next.x, INITIAL_FLIGHT.x);
  assert.ok(res.next.roll < 0, 'turning right banks smoothly');

  const paused = stepFlightState(
    { ...INITIAL_FLIGHT, paused: true },
    { yawRate: 0, pitchRate: 0, idleSeconds: 0, time: 1 },
    0.1,
  );
  assert.equal(paused.next.x, INITIAL_FLIGHT.x);
  assert.equal(paused.next.z, INITIAL_FLIGHT.z);
});

test('lightning envelope rises sharply, restrikes, and expires cleanly', () => {
  const early = evaluateLightningEnvelope(0.02, 0.6, 7);
  const late = evaluateLightningEnvelope(0.58, 0.6, 7);
  const expired = evaluateLightningEnvelope(0.65, 0.6, 7);

  assert.ok(early > 0.35);
  assert.ok(late < early);
  assert.equal(expired, 0);

  const bolts = [createEmptyBolt(), createEmptyBolt(), createEmptyBolt()];
  const timer = { value: 0.05 };
  const counter = { value: 0 };
  const out = stepLightningBolts(bolts, 0.1, 1.0, 1.0, INITIAL_FLIGHT, 0, timer, counter, () => 0.4);
  assert.ok(out.triggeredBolt !== null);
  assert.equal(bolts[0].active, true);

  const forced = spawnLightningBolt(INITIAL_FLIGHT, 0, 2, () => 0.5, true);
  assert.equal(forced.hasBolt, 1);
  assert.ok(forced.distance >= 3800 && forced.distance <= 8000);
});

test('speed slider conversion and hour formatting round-trip accurately', () => {
  const s = sliderToSpeed(0.5);
  assert.ok(Math.abs(speedToSlider(s) - 0.5) < 1e-5);
  assert.equal(formatHour(18.5), '18:30');
  assert.equal(formatHour(24.25), '00:15');
});

test('camera drag steering stays identical across portrait and landscape and clamps extreme bank roll', () => {
  const portrait = computeDragSteeringDelta(80, -40, Math.min(390, 844));
  const landscape = computeDragSteeringDelta(80, -40, Math.min(844, 390));
  assert.equal(portrait.yawDelta, landscape.yawDelta);
  assert.equal(portrait.pitchDelta, landscape.pitchDelta);

  // Even under extreme angular input, bank roll never flips or exceeds +-0.42 rad
  let state = { ...INITIAL_FLIGHT };
  for (let i = 0; i < 30; i++) {
    state = stepFlightState(state, { yawRate: 12, pitchRate: 0, idleSeconds: 0, time: i * 0.05 }, 0.05).next;
  }
  assert.ok(Math.abs(state.roll) <= 0.4201, `roll ${state.roll} should remain safely clamped`);
});

test('spherical Earth coordinates advance accurately with flight velocity and wrap longitude', () => {
  assert.ok(EARTH_LANDMARKS.length >= 6);
  // 111.195 km North should add ~1 degree of latitude
  const north = stepEarthCoordinates(35, 138, 0, 111195);
  assert.ok(Math.abs(north.lat - 36) < 0.02);
  assert.ok(Math.abs(north.lon - 138) < 1e-6);

  // Crossing antimeridian eastward wraps cleanly from +179.9 to negative West longitude
  const wrapped = stepEarthCoordinates(0, 179.8, 60000, 0);
  assert.ok(wrapped.lon < -179 && wrapped.lon > -180);

  // Formatting & compass heading
  assert.equal(formatLat(-22.5), '22.50°S');
  assert.equal(formatLon(-156.25), '156.25°W');
  assert.equal(computeCompassHeadingDeg(0), 0);
  assert.equal(formatHeadingCardinal(90), 'E');
  assert.equal(formatHeadingCardinal(270), 'W');

  // Flight state updates lat/lon geodesically when moving
  const moved = stepFlightState(INITIAL_FLIGHT, { yawRate: 0, pitchRate: 0, idleSeconds: 0, time: 0 }, 1.0).next;
  assert.notEqual(moved.lon, INITIAL_FLIGHT.lon);
});

test('moving sun descends through sunset and varies with Earth latitude', () => {
  const clear = getWeatherAtmosphere('clear');
  const afternoon = computeCelestial(16.0, clear, 3950, undefined, 35.36);
  const sunset = computeCelestial(18.5, clear, 3950, undefined, 35.36);
  const night = computeCelestial(21.0, clear, 3950, undefined, 35.36);

  assert.ok(afternoon.sunEl > sunset.sunEl, 'sun descends toward horizon during sunset');
  assert.ok(sunset.sunEl > night.sunEl, 'sun drops below horizon into night');
  assert.ok(night.night > 0.9, 'night factor rises after sunset');

  // High latitude (64°N Iceland) vs tropical latitude (18°N) at solar noon differ significantly in sun elevation
  const noonTropic = computeCelestial(12.0, clear, 3950, undefined, 18.0);
  const noonIceland = computeCelestial(12.0, clear, 3950, undefined, 64.1);
  assert.ok(noonTropic.sunEl > noonIceland.sunEl + 0.35);

  const yaw = computeSunYaw(17.65, 35.36);
  assert.ok(Number.isFinite(yaw));
});

test('1:1 human-scale aircraft fly on independent non-following world airways with random quiet intervals', () => {
  const basis = computeCameraBasis(INITIAL_FLIGHT.yaw, INITIAL_FLIGHT.pitch, 0);
  const flippedBasis = computeCameraBasis(INITIAL_FLIGHT.yaw + Math.PI, INITIAL_FLIGHT.pitch, 0);
  const tanPort = computeViewportTan(375, 812);
  const tanLand = computeViewportTan(667, 375);

  // World-to-Three view basis maps +fwd -> -Z, +right -> +X, +up -> +Y
  const fwdView = worldVecToThreeView(basis.fwd, basis);
  assert.ok(Math.abs(fwdView[0]) < 1e-6 && Math.abs(fwdView[1]) < 1e-6 && Math.abs(fwdView[2] + 1) < 1e-6);

  // Authentic 1:1 real-world meter dimensions relative to human eye
  assert.ok(AIRCRAFT_CATALOG.airliner.lengthM >= 60 && AIRCRAFT_CATALOG.airliner.wingspanM >= 60);
  assert.ok(AIRCRAFT_CATALOG.business_jet.lengthM >= 30 && AIRCRAFT_CATALOG.fighter.lengthM >= 19);

  // Initial state starts in quiet open sky (aircraft is NOT permanently glued to the viewport!)
  const initial = createInitialAircraftEncounter(() => 0.4);
  assert.equal(initial.active, false);
  assert.ok(initial.cooldown >= 5 && initial.cooldown <= 10);

  // Deterministic RNG covering all 3 aircraft archetypes
  const seq = (vals: number[]) => {
    let i = 0;
    return () => vals[i++ % vals.length];
  };
  const airliner = spawnRandomAircraftEncounter(INITIAL_FLIGHT, basis, 0, seq([0.1, 0.2, 0.3, 0.4, 0.5]), true);
  const bizjet = spawnRandomAircraftEncounter(INITIAL_FLIGHT, basis, 1, seq([0.6, 0.2, 0.3, 0.4, 0.5]), true);
  const fighter = spawnRandomAircraftEncounter(INITIAL_FLIGHT, basis, 2, seq([0.9, 0.2, 0.3, 0.4, 0.5]), true);

  assert.equal(airliner.type, 'airliner');
  assert.equal(bizjet.type, 'business_jet');
  assert.equal(fighter.type, 'fighter');
  assert.ok(AIRCRAFT_CATALOG[airliner.type].callsigns.includes(airliner.callsign));

  // NON-FOLLOWING PROOF: rotating camera 180 deg does NOT alter aircraft world position or heading!
  const stepStraight = stepAircraftEncounter(airliner, INITIAL_FLIGHT, basis, 0.1, () => 0.5);
  const stepTurned = stepAircraftEncounter(airliner, INITIAL_FLIGHT, flippedBasis, 0.1, () => 0.5);
  assert.equal(stepStraight.wx, stepTurned.wx, 'aircraft world X is 100% independent of camera look direction');
  assert.equal(stepStraight.wy, stepTurned.wy, 'aircraft world Y is 100% independent of camera look direction');
  assert.equal(stepStraight.wz, stepTurned.wz, 'aircraft world Z is 100% independent of camera look direction');
  assert.equal(stepStraight.yaw, stepTurned.yaw, 'aircraft heading never tracks camera yaw');

  // Looking 180 deg away puts the aircraft out of view (proving it does not follow the viewport!)
  const viewAtCpaFlight = {
    ...INITIAL_FLIGHT,
    x: INITIAL_FLIGHT.x + basis.fwd[0] * INITIAL_FLIGHT.speed * airliner.cpaTime,
    z: INITIAL_FLIGHT.z + basis.fwd[2] * INITIAL_FLIGHT.speed * airliner.cpaTime,
    alt: INITIAL_FLIGHT.alt + basis.fwd[1] * INITIAL_FLIGHT.speed * airliner.cpaTime,
  };
  let atCpa = airliner;
  for (let i = 0; i < Math.round(airliner.cpaTime / 0.05); i++) {
    atCpa = stepAircraftEncounter(atCpa, viewAtCpaFlight, basis, 0.05, () => 0.5);
  }
  const frontViewPort = computeAircraftViewTransform(atCpa, viewAtCpaFlight, basis, tanPort);
  const frontViewLand = computeAircraftViewTransform(atCpa, viewAtCpaFlight, basis, tanLand);
  const rearView = computeAircraftViewTransform(atCpa, viewAtCpaFlight, flippedBasis, tanLand);
  assert.equal(frontViewPort.inView, true, 'passing airliner is framed in portrait near CPA');
  assert.equal(frontViewLand.inView, true, 'passing airliner is framed in landscape near CPA');
  assert.equal(rearView.inView, false, 'turning camera away removes independent aircraft from view');
  assert.ok(frontViewLand.distanceM >= 45 && frontViewLand.distanceM <= 260, 'passes dramatically close at human scale without collision');

  // Step through full airway flyby + quiet random cooldown -> automatically spawns a new random airway encounter!
  let enc = airliner;
  let fl = { ...INITIAL_FLIGHT };
  const startId = enc.encounterId;
  let sawCooldown = false;
  for (let i = 0; i < 650; i++) {
    fl = stepFlightState(fl, { yawRate: 0, pitchRate: 0, idleSeconds: 0, time: i * 0.08 }, 0.08).next;
    enc = stepAircraftEncounter(enc, fl, basis, 0.08, seq([0.75, 0.3, 0.2, 0.4]));
    if (!enc.active) sawCooldown = true;
    if (sawCooldown && enc.active && enc.encounterId > startId) break;
  }
  assert.equal(sawCooldown, true, 'completed airway pass enters random quiet cooldown');
  assert.ok(enc.active && enc.encounterId > startId, 'next random aircraft spawns after quiet interval');
});

test('pausing simulation cleanly freezes active aircraft kinematics', () => {
  const flight = { ...INITIAL_FLIGHT, alt: 4000, speed: 95, paused: true };
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  const enc = spawnRandomAircraftEncounter(flight, basis, 0, () => 0.25, true);
  const frozen = stepAircraftEncounter(enc, flight, basis, 0.05, () => 0.5, true, false);
  assert.equal(frozen.wx, enc.wx);
  assert.equal(frozen.wy, enc.wy);
  assert.equal(frozen.wz, enc.wz);
  assert.equal(frozen.age, enc.age);
});

test('chase autopilot accelerates player to intercept moving airliner without altering its independent airway', () => {
  const flight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 3800, yaw: 0, pitch: 0, roll: 0, speed: 120 };
  let basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  // Spawn airliner flying independently ~650m ahead and across
  let enc = spawnRandomAircraftEncounter(flight, basis, 0, () => 0.1, true);
  const initVx = enc.vx;
  const initVz = enc.vz;
  enc = { ...enc, turnRate: 0, wx: flight.x + 320, wy: flight.alt + 140, wz: flight.z + 640 };

  let everCaughtUp = false;
  let minDist = Infinity;

  // Simulate 14 seconds of physical pursuit at 30Hz
  const dt = 1 / 30;
  for (let i = 0; i < 420; i++) {
    const ap = computeChaseAutopilot(flight, enc);
    flight.yaw += ap.yawRate * dt;
    flight.pitch = Math.max(-1.1, Math.min(1.1, flight.pitch + ap.pitchRate * dt));
    flight.speed += (ap.targetSpeed - flight.speed) * Math.min(1, dt * 3.2);
    basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
    flight.x += basis.fwd[0] * flight.speed * dt;
    flight.alt += basis.fwd[1] * flight.speed * dt;
    flight.z += basis.fwd[2] * flight.speed * dt;

    enc = stepAircraftEncounter(enc, flight, basis, dt, () => 0.5, false, true);
    assert.equal(enc.active, true, 'aircraft must never despawn while being chased');
    const dist = Math.hypot(enc.wx - flight.x, enc.wy - flight.alt, enc.wz - flight.z);
    minDist = Math.min(minDist, dist);
    if (ap.caughtUp) everCaughtUp = true;
  }

  // Verify the aircraft stayed 100% on its original independent velocity vector!
  assert.ok(Math.abs(enc.vx - initVx) < 1e-6 && Math.abs(enc.vz - initVz) < 1e-6);
  assert.ok(minDist < 150, `expected chase to close within 150m, got ${minDist.toFixed(1)}m`);
  assert.equal(everCaughtUp, true, 'chase autopilot should lock into close wingman escort formation');
});

test('off-screen aircraft radar indicator clamps cleanly inside viewport margins and points accurately', () => {
  const tan: [number, number] = [0.6, 0.9];
  // Far to the right (+X) and in front (-Z)
  const rightInd = computeAircraftScreenIndicator([400, 0, -200], tan);
  assert.equal(rightInd.offscreen, true);
  assert.ok(rightInd.screenX > 0.85 && rightInd.screenX <= 0.92);
  assert.ok(Math.abs(rightInd.edgeAngleDeg) < 15, `expected ~0 deg pointing right, got ${rightInd.edgeAngleDeg}`);

  // Directly behind (+Z) and to the left (-X)
  const behindLeft = computeAircraftScreenIndicator([-120, 20, 300], tan);
  assert.equal(behindLeft.offscreen, true);
  assert.ok(behindLeft.screenX >= 0.08 && behindLeft.screenX < 0.2);

  // Centered right in front (-Z)
  const centered = computeAircraftScreenIndicator([0, 0, -300], tan);
  assert.equal(centered.offscreen, false);
});

test('natural weather initial climate probabilities reflect realistic Earth sky distribution', () => {
  let s = 1234567;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const counts = { clear: 0, overcast: 0, thunderstorm: 0 };
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const id = pickInitialNaturalRegime(rng);
    const mode = NATURAL_WEATHER_REGIMES[id].weatherMode;
    counts[mode]++;
  }
  const clearFrac = counts.clear / N;
  const overcastFrac = counts.overcast / N;
  const stormFrac = counts.thunderstorm / N;

  assert.ok(clearFrac > 0.72 && clearFrac < 0.9, `expected ~82% clear/fair skies, got ${clearFrac}`);
  assert.ok(overcastFrac > 0.07 && overcastFrac < 0.2, `expected ~12% overcast, got ${overcastFrac}`);
  assert.ok(stormFrac > 0.02 && stormFrac < 0.12, `expected ~6% thunderstorm, got ${stormFrac}`);
});

test('natural weather evolves smoothly across Markov fronts without abrupt jumps and freezes on pause', () => {
  let s = 9876543;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  let weather = createNaturalWeatherState(rng, 'thunderstorm_cell');
  const frozen = stepNaturalWeather(weather, 0.1, 210, true, rng);
  assert.equal(frozen.phaseElapsed, weather.phaseElapsed);
  assert.equal(frozen.breathClock, weather.breathClock);

  let maxCoverageStep = 0;
  let maxOvercastStep = 0;
  let sawTransition = false;
  let leftStorm = false;

  // Simulate 5 minutes of cruising flight in 0.2s steps
  for (let i = 0; i < 1500; i++) {
    const prev = weather;
    weather = stepNaturalWeather(weather, 0.2, 260, false, rng);
    if (weather.transitioning) sawTransition = true;
    if (weather.currentId !== 'thunderstorm_cell') leftStorm = true;
    maxCoverageStep = Math.max(maxCoverageStep, Math.abs(weather.shape.coverage - prev.shape.coverage));
    maxOvercastStep = Math.max(maxOvercastStep, Math.abs(weather.atmosphere.overcast - prev.atmosphere.overcast));
    assert.ok(weather.atmosphere.overcast >= 0 && weather.atmosphere.overcast <= 1);
    assert.ok(weather.atmosphere.storm >= 0 && weather.atmosphere.storm <= 1);
  }

  assert.equal(sawTransition, true, 'weather should organically enter front transitions over time');
  assert.equal(leftStorm, true, 'thunderstorm should naturally dissipate back into clearing/overcast skies');
  assert.ok(maxCoverageStep < 0.04, `expected gradual coverage evolution, got step ${maxCoverageStep}`);
  assert.ok(maxOvercastStep < 0.04, `expected gradual overcast evolution, got step ${maxOvercastStep}`);
});

test('fighter-jet propulsion caps strictly at 460 m/s with afterburner thrust punch and airbrake bite', () => {
  // Slider max matches fighter-jet ceiling strictly
  assert.equal(sliderToSpeed(1), MAX_FIGHTER_SPEED_MS);
  assert.equal(sliderToSpeed(0), 0);

  // Full afterburner slam from cruise (210 m/s -> 600 m/s requested) clamps to 460 m/s and delivers punchy positive kick
  let speed = 210;
  let peakKick = 0;
  let sawAfterburner = false;
  for (let i = 0; i < 90; i++) {
    const out = stepFighterPropulsion(speed, 600, 0, 0.05, false);
    speed = out.speed;
    peakKick = Math.max(peakKick, out.thrustKick);
    if (out.afterburner > 0.5) sawAfterburner = true;
    assert.ok(speed <= MAX_FIGHTER_SPEED_MS + 1e-6, `speed ${speed} exceeded fighter cap`);
  }
  assert.ok(peakKick > 0.65, `expected strong afterburner thrust kick, got ${peakKick}`);
  assert.equal(sawAfterburner, true);
  assert.ok(speed > MAX_FIGHTER_SPEED_MS - 2, 'should reach max fighter velocity under sustained AB');

  // Afterburner acceleration exceeds military-power acceleration at same delta
  const milStep = stepFighterPropulsion(120, MIL_POWER_SPEED_MS - 10, 0, 0.05, false);
  const abStep = stepFighterPropulsion(120, MAX_FIGHTER_SPEED_MS, 0, 0.05, false);
  assert.ok(abStep.accelMs2 > milStep.accelMs2, 'afterburner engages higher thrust than military power');

  // Airbrake from max speed produces crisp negative thrust kick and rapid high-speed drag bite
  const brake = stepFighterPropulsion(MAX_FIGHTER_SPEED_MS, 80, 0, 0.05, false);
  assert.ok(brake.accelMs2 < -100, `expected crisp fighter airbrake deceleration, got ${brake.accelMs2}`);
  assert.ok(brake.thrustKick < -0.5);

  // Pause freezes speed & zeroes thrust kick
  const paused = stepFighterPropulsion(250, MAX_FIGHTER_SPEED_MS, 0, 0.05, true);
  assert.equal(paused.speed, 250);
  assert.equal(paused.thrustKick, 0);
});

test('spatial weather fronts materialize 34km ahead on the horizon and sweep smoothly far-to-near', () => {
  let s = 424242;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  let weather = createNaturalWeatherState(rng, 'clear_cumulus');
  // Fast-forward dwell to trigger an incoming front
  weather = { ...weather, phaseElapsed: weather.dwellDuration + 1 };
  weather = stepNaturalWeather(weather, 0.1, 210, false, rng, 0, 1);

  assert.equal(weather.transitioning, true, 'should initiate spatial horizon front');
  assert.equal(weather.frontDistM, FRONT_START_DIST_M, 'front begins 34km ahead on the distant horizon');

  // While the front is still far away (> 20km), local camera airmass remains unchanged (zero sudden near pop-in)
  const localCovAtStart = weather.fromShape.coverage;
  const wFar = stepNaturalWeather(weather, 0.5, 220, false, rng, 0, 1);
  assert.ok(wFar.frontDistM < FRONT_START_DIST_M && wFar.frontDistM > 25000);
  assert.ok(
    Math.abs(wFar.shape.coverage - localCovAtStart) < 0.05,
    'distant front should not abruptly alter near-camera clouds',
  );

  // Sweep front all the way from +34km through 0m to -24km completion
  let cur = wFar;
  let passedOverhead = false;
  let completed = false;
  for (let i = 0; i < 600; i++) {
    const prevDist = cur.frontDistM;
    cur = stepNaturalWeather(cur, 0.5, 280, false, rng, 0, 1);
    if (cur.transitioning) {
      assert.ok(cur.frontDistM < prevDist, 'front must monotonically approach from far to near');
      if (cur.frontDistM <= 0) passedOverhead = true;
      assert.ok(cur.frontDistM >= FRONT_END_DIST_M - 500);
    } else {
      completed = true;
      break;
    }
  }
  assert.equal(passedOverhead, true, 'approaching front should sweep across observer overhead');
  assert.equal(completed, true, 'front should cleanly complete after sweeping behind camera');
});

test('colossal 16.8km Sky Kun (2x expanded) performs whale breaching arcs, freezes on pause, and escort autopilot respects fighter speed cap', () => {
  assert.ok(KUN_LENGTH_M >= 16000 && KUN_WINGSPAN_M >= 12000);
  const flight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 4400, yaw: 0, pitch: 0, roll: 0, speed: 180 };
  let basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  const tan = computeViewportTan(375, 812);

  let kun = spawnKunEncounter(flight, basis, 0, () => 0.4, true);
  assert.equal(kun.active, true);
  const initView = computeKunViewTransform(kun, flight, basis, tan);
  assert.ok(initView.distanceM > 7000 && initView.distanceM < 24000, `initial Kun distance ${initView.distanceM}m`);
  assert.ok(kun.wy >= 11200, `colossal Sky Kun must cruise strictly at high altitude (>=11,200m), got ${kun.wy.toFixed(0)}m`);

  // Pause cleanly freezes Kun coordinates and whale swimming clock
  const frozen = stepKunEncounter(kun, flight, basis, 0.1, () => 0.5, true, false);
  assert.equal(frozen.wx, kun.wx);
  assert.equal(frozen.wy, kun.wy);
  assert.equal(frozen.wz, kun.wz);
  assert.equal(frozen.swimPhase, kun.swimPhase);

  // Escort autopilot closes to dramatic 3/4 megalophobia vantage without ever exceeding MAX_FIGHTER_SPEED_MS
  let minDist = Infinity;
  let everCaught = false;
  const dt = 0.05;
  for (let i = 0; i < 850; i++) {
    const ap = computeKunEscortAutopilot(flight, kun);
    assert.ok(ap.targetSpeed <= MAX_FIGHTER_SPEED_MS, `Kun escort speed ${ap.targetSpeed} exceeded fighter cap`);
    const prop = stepFighterPropulsion(flight.speed, ap.targetSpeed, flight.pitch, dt, false);
    flight.speed = prop.speed;
    flight.yaw += ap.yawRate * dt;
    flight.pitch = Math.max(-1.0, Math.min(1.0, flight.pitch + ap.pitchRate * dt));
    basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
    flight.x += basis.fwd[0] * flight.speed * dt;
    flight.alt += basis.fwd[1] * flight.speed * dt;
    flight.z += basis.fwd[2] * flight.speed * dt;

    kun = stepKunEncounter(kun, flight, basis, dt, () => 0.5, false, true);
    assert.equal(kun.active, true, 'Sky Kun never despawns while escort autopilot is active');
    const dist = Math.hypot(kun.wx - flight.x, kun.wy - flight.alt, kun.wz - flight.z);
    minDist = Math.min(minDist, dist);
    if (ap.caughtUp) everCaught = true;
  }
  assert.ok(minDist < 9600, `expected escort to close within 9600m of 16.8km Sky Kun, got ${minDist.toFixed(0)}m`);
  assert.equal(everCaught, true, 'escort autopilot should achieve scenic megalophobia formation');
});

test('alpine heightfield generates central glacial lake basin, towering 2.2km+ massifs, and seamless periodic tiling', () => {
  const hf = generateAlpineHeightfield(128, TERRAIN_SPAN_M);
  assert.equal(hf.data.length, 128 * 128);

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < hf.data.length; i++) {
    if (hf.data[i] < minH) minH = hf.data[i];
    if (hf.data[i] > maxH) maxH = hf.data[i];
  }

  // Central glacial lake basin sits below 0m while flanking alpine massifs soar above 2,200m
  const lakeCenterH = hf.heightAt(0, 0, 1.0);
  assert.ok(lakeCenterH < 0, `expected central alpine lake basin < 0m, got ${lakeCenterH.toFixed(1)}m`);
  assert.ok(minH < -50, `expected deep lake floor < -50m, got ${minH.toFixed(1)}m`);
  assert.ok(maxH > 2200, `expected soaring alpine peaks > 2200m, got ${maxH.toFixed(1)}m`);

  // Exact periodic seamlessness across TERRAIN_SPAN_M wrap boundaries
  assert.ok(Math.abs(hf.heightAt(1234, -5678, 1.0) - hf.heightAt(1234 + TERRAIN_SPAN_M, -5678, 1.0)) < 1e-4);
  assert.ok(Math.abs(hf.heightAt(-4321, 9876, 1.2) - hf.heightAt(-4321, 9876 - TERRAIN_SPAN_M, 1.2)) < 1e-4);

  // Peak scaling scales elevation linearly
  const h1 = hf.heightAt(5800, 10800, 1.0);
  const h15 = hf.heightAt(5800, 10800, 1.5);
  assert.ok(Math.abs(h15 - h1 * 1.5) < 1e-3);

  // Displacement map populates full RGBA8 tile
  const disp = generateTerrainDisplacementMap(64);
  assert.equal(disp.length, 64 * 64 * 4);
  let nonZero = 0;
  for (let i = 0; i < disp.length; i++) {
    if (disp[i] > 0) nonZero++;
  }
  assert.ok(nonZero > disp.length * 0.9);
});

test('terrain presets, config sanitization, and safe ground floor enforce valid physical bounds', () => {
  assert.equal(TERRAIN_PRESETS.length, 4);
  const archipelago = TERRAIN_PRESETS.find((p) => p.id === 'archipelago')!;
  const highPeaks = TERRAIN_PRESETS.find((p) => p.id === 'high_peaks')!;
  const emerald = TERRAIN_PRESETS.find((p) => p.id === 'emerald_valley')!;

  assert.ok(archipelago.config.waterLevelM > DEFAULT_TERRAIN_CONFIG.waterLevelM + 500);
  assert.ok(highPeaks.config.peakScale > DEFAULT_TERRAIN_CONFIG.peakScale);
  assert.ok(emerald.config.vegetationDensity > DEFAULT_TERRAIN_CONFIG.vegetationDensity);

  const clamped = sanitizeTerrainConfig({
    peakScale: 99,
    snowlineM: 100,
    vegetationDensity: -5,
    waterLevelM: 5000,
    waterWave: 4,
    waterReflect: -1,
  });
  assert.equal(clamped.peakScale, 1.6);
  assert.equal(clamped.snowlineM, 950);
  assert.equal(clamped.vegetationDensity, 0);
  assert.equal(clamped.waterLevelM, 1250);
  assert.equal(clamped.waterWave, 1);
  assert.equal(clamped.waterReflect, 0);

  // Safe ground floor keeps low-flying camera safely above both mountain peaks and raised water level
  assert.ok(computeSafeGroundFloorM(1400, DEFAULT_TERRAIN_CONFIG) >= 1475);
  assert.ok(computeSafeGroundFloorM(-80, archipelago.config) >= archipelago.config.waterLevelM + 75);
  assert.equal(computeSafeGroundFloorM(2200, { ...DEFAULT_TERRAIN_CONFIG, enabled: false }), 180);

  // Optimized procedural tree canopy dispatch skips completely at high altitude / steep sky pitch and trims GPU grid budget
  const highAltTrees = computeTreeCanopyDispatch(8560, 1680, 1.0, 0.0, 'high', false);
  assert.equal(highAltTrees.enabled, false, 'trees must skip draw call over Mount Everest (8,560m)');
  assert.equal(highAltTrees.vertexCount, 0);

  const skyLookTrees = computeTreeCanopyDispatch(2800, 1680, 1.0, 0.62, 'high', false);
  assert.equal(skyLookTrees.enabled, false, 'trees must skip draw call when looking steeply upward above treeline');

  const valleyHigh = computeTreeCanopyDispatch(1200, 1680, 1.0, -0.1, 'high', false);
  const valleyAuto = computeTreeCanopyDispatch(1200, 1680, 1.0, -0.1, 'auto', false);
  const valleyLow = computeTreeCanopyDispatch(1200, 1680, 1.0, -0.1, 'low', false);
  assert.equal(valleyHigh.enabled, true);
  assert.ok(valleyHigh.vertexCount <= 108 * 108 * 3 && valleyHigh.vertexCount > 0);
  assert.ok(valleyAuto.vertexCount < valleyHigh.vertexCount);
  assert.ok(valleyLow.vertexCount < valleyAuto.vertexCount);
});

test('3D cloud-cleaving wake parts clouds cleanly while vortex collar and mist are strictly transient', () => {
  const shape = getSpeciesMeta('stratocumulus').defaultShape;
  const inCloudFlight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 2200, speed: 320, roll: 0, paused: false };
  const basis = computeCameraBasis(inCloudFlight.yaw, inCloudFlight.pitch, inCloudFlight.roll);

  // 1. Steady clear air (occupancy = 0) produces zero cloud-pierce mist and near-zero vortex
  let wake = createCloudWakeState();
  for (let i = 0; i < 20; i++) {
    wake = stepCloudWakeState(wake, inCloudFlight, basis.fwd, shape, 0.05, false, 1350, 0);
  }
  assert.ok(wake.playerCloudPierce < 0.01, `expected 0 pierce in clear air, got ${wake.playerCloudPierce}`);
  assert.ok(wake.playerNodes[0].vortexFactor < 0.02, 'no vortex collar in clear air');

  // 2. Crossing into a dense cloud wall (0 -> 0.95) spikes transient pierce impulse & vortex briefly
  wake = stepCloudWakeState(wake, inCloudFlight, basis.fwd, shape, 0.05, false, 1350, 0.95);
  wake = stepCloudWakeState(wake, inCloudFlight, basis.fwd, shape, 0.05, false, 1350, 0.95);
  const peakPierce = wake.playerCloudPierce;
  const peakVortex = wake.playerNodes[0].vortexFactor;
  assert.ok(peakPierce > 0.25, `expected transient pierce spike on cloud entry, got ${peakPierce}`);
  assert.ok(peakVortex > 0.25, `expected transient vortex spike on cloud entry, got ${peakVortex}`);
  assert.ok(wake.playerNodes.length >= 2, 'should emit cloud-parting wake trail segments');

  // 3. Continuing steady moderate flight inside clouds lets the transient vortex & mist decay away (NOT permanent!)
  const steadyFlight = { ...inCloudFlight, speed: 200, roll: 0 };
  for (let i = 0; i < 80; i++) {
    steadyFlight.x += basis.fwd[0] * steadyFlight.speed * 0.05;
    steadyFlight.z += basis.fwd[2] * steadyFlight.speed * 0.05;
    wake = stepCloudWakeState(wake, steadyFlight, basis.fwd, shape, 0.05, false, 1350, 0.95);
  }
  assert.ok(
    wake.playerCloudPierce < 0.05,
    `expected transient pierce to decay during steady cruise, still ${wake.playerCloudPierce}`,
  );
  assert.ok(
    wake.playerNodes[0].vortexFactor < 0.05,
    `expected vortex collar to dissipate during steady straight flight, still ${wake.playerNodes[0].vortexFactor}`,
  );

  // Pause freezes wake trail cleanly without decay or drift
  const frozen = stepCloudWakeState(wake, steadyFlight, basis.fwd, shape, 0.5, true);
  assert.equal(frozen, wake);

  // Pack player + aircraft + 1,050m Sky Kun wakes into pre-allocated uniform buffers including wakeVortex
  const airFlight = { ...steadyFlight, alt: 4500 };
  const air = spawnRandomAircraftEncounter(airFlight, basis, 0, () => 0.4, true, undefined, 0, false);
  const kun = spawnKunEncounter(airFlight, basis, 0, () => 0.4, true, 0);
  const wakeA = new Float32Array(MAX_WAKE_CAPSULES * 4);
  const wakeB = new Float32Array(MAX_WAKE_CAPSULES * 4);
  const wakeVortex = new Float32Array(MAX_WAKE_CAPSULES);
  const packed = packWakeUniforms(wake, airFlight, air, true, kun, true, wakeA, wakeB, wakeVortex);
  assert.ok(packed.activeCount >= 4 && packed.activeCount <= MAX_WAKE_CAPSULES, `packed ${packed.activeCount} wake capsules`);
  assert.equal(packed.wakeVortex.length, MAX_WAKE_CAPSULES);

  // Entity occlusion segments resolve active camera-relative bounding segments for Aircraft and Sky Kun
  const segs = computeEntityOcclusionSegments(airFlight, air, kun);
  assert.equal(segs.airEnd[3], 1);
  assert.equal(segs.kunEnd[3], 1);
  assert.ok(segs.kunStart[3] > segs.airStart[3], '1,050m Sky Kun has larger occlusion radius than aircraft');
});

test('famous cloud-sea peaks match authentic 1:1 real-world elevations and pierce above their local cloud seas', () => {
  assert.equal(FAMOUS_PEAK_LANDMARKS.length, 5);
  const hf = generateAlpineHeightfield(256, TERRAIN_SPAN_M);

  const fuji = getLandmarkById('fuji')!;
  const matterhorn = getLandmarkById('matterhorn')!;
  const everest = getLandmarkById('everest')!;
  const huangshan = getLandmarkById('huangshan')!;
  const meili = getLandmarkById('meili')!;

  const hEverest = hf.heightAt(everest.worldX, everest.worldZ, 1.0);
  const hMeili = hf.heightAt(meili.worldX, meili.worldZ, 1.0);
  const hMatterhorn = hf.heightAt(matterhorn.worldX, matterhorn.worldZ, 1.0);
  const hFuji = hf.heightAt(fuji.worldX, fuji.worldZ, 1.0);
  const hHuangshan = hf.heightAt(huangshan.worldX, huangshan.worldZ, 1.0);

  // Authentic real-world elevation verification (allowing small 256-grid sampling tolerance)
  assert.ok(hEverest > 8200 && hEverest < 9250, `Everest authentic elevation expected ~8848m, got ${hEverest.toFixed(0)}m`);
  assert.ok(hMeili > 6100 && hMeili < 7150, `Meili authentic elevation expected ~6740m, got ${hMeili.toFixed(0)}m`);
  assert.ok(hMatterhorn > 4000 && hMatterhorn < 4850, `Matterhorn authentic elevation expected ~4478m, got ${hMatterhorn.toFixed(0)}m`);
  assert.ok(hFuji > 3400 && hFuji < 4100, `Mount Fuji authentic elevation expected ~3776m, got ${hFuji.toFixed(0)}m`);
  assert.ok(hHuangshan > 1600 && hHuangshan < 2200, `Huangshan authentic elevation expected ~1860m, got ${hHuangshan.toFixed(0)}m`);

  // Every famous peak rises authentically ABOVE its local stratocumulus cloud sea!
  const seaShape = getSpeciesMeta('stratocumulus').defaultShape;
  for (const lm of FAMOUS_PEAK_LANDMARKS) {
    assert.equal(lm.simSummitM, lm.realElevationM, `${lm.id} simSummitM should match realElevationM 1:1`);
    const localBase = computeTargetCloudBaseM({ x: lm.worldX, z: lm.worldZ }, true);
    assert.ok(Math.abs(localBase - lm.cloudBaseM) < 80, `${lm.id} local cloud base ${localBase} vs ${lm.cloudBaseM}`);
    const localSeaTop = computeCloudDeckTopM(seaShape, lm.cloudBaseM);
    assert.ok(
      lm.realElevationM > localSeaTop,
      `${lm.id} (${lm.realElevationM}m) should rise above local cloud sea top (${localSeaTop.toFixed(0)}m)`,
    );
  }

  // Shortest periodic torus delta wraps cleanly across 56km boundary
  assert.ok(Math.abs(wrapTerrainDelta(-27000, 27000) - 2000) < 1e-6);

  // Jump flight frames Everest directly ahead on screen at authentic ~8,600m altitude
  const jumpPatch = computeLandmarkJumpFlight(everest, 1.0);
  const flight = { ...INITIAL_FLIGHT, ...jumpPatch };
  assert.ok(flight.alt > 8000 && flight.alt < 9200, `Everest approach altitude expected ~8620m, got ${flight.alt}`);
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  const tan = computeViewportTan(1440, 900);
  const ind = computeLandmarkScreenIndicator(flight, basis, tan, everest, 1.0);
  assert.equal(ind.visible, true, 'jumping to Everest should frame the summit on screen');
  assert.equal(findNearestLandmark(flight, 1.0).landmark.id, 'everest');

  // Landmark tracking autopilot smoothly flies into check-in arrival orbit without exceeding fighter speed cap
  let arrived = false;
  const dt = 0.25;
  for (let i = 0; i < 160; i++) {
    const nav = computeLandmarkAutopilot(flight, everest, 1.0);
    assert.ok(nav.targetSpeed <= MAX_FIGHTER_SPEED_MS);
    flight.yaw += nav.yawRate * dt;
    flight.pitch = Math.max(-0.8, Math.min(0.8, flight.pitch + nav.pitchRate * dt));
    flight.speed = nav.targetSpeed;
    const b = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
    flight.x += b.fwd[0] * flight.speed * dt;
    flight.alt += b.fwd[1] * flight.speed * dt;
    flight.z += b.fwd[2] * flight.speed * dt;
    if (nav.arrived) {
      arrived = true;
      break;
    }
  }
  assert.equal(arrived, true, 'landmark autopilot should reach summit check-in orbit');
});

test('aircraft strictly obey altitude envelopes & Mount Everest no-fly zone while Sky Kun spawns at all altitudes', () => {
  const everest = getLandmarkById('everest')!;
  const huangshan = getLandmarkById('huangshan')!;

  // 1. Mount Everest Himalayan airspace is strictly NO-FLY for aircraft (while central-lake spawn & Huangshan remain open)
  assert.equal(isInEverestNoFlyZone(everest.worldX, everest.worldZ), true);
  assert.equal(
    isInEverestNoFlyZone(everest.worldX + everest.approachOffsetX, everest.worldZ + everest.approachOffsetZ),
    true,
  );
  assert.equal(isInEverestNoFlyZone(INITIAL_FLIGHT.x, INITIAL_FLIGHT.z), false);
  assert.equal(isInEverestNoFlyZone(huangshan.worldX, huangshan.worldZ), false);
  const everestElig = getAircraftAirspaceEligibility(8620, 8200, true);
  assert.deepEqual(everestElig.eligibleTypes, []);
  assert.ok(everestElig.reason.includes('珠峰'), `expected Everest no-fly reason, got ${everestElig.reason}`);

  const everestFlight = {
    ...INITIAL_FLIGHT,
    x: everest.worldX,
    z: everest.worldZ + 3200,
    alt: 8620,
    yaw: Math.PI,
    pitch: 0,
    roll: 0,
  };
  const everestBasis = computeCameraBasis(everestFlight.yaw, everestFlight.pitch, everestFlight.roll);
  const everestAir = spawnRandomAircraftEncounter(everestFlight, everestBasis, 0, () => 0.3, true, undefined, 7200, true);
  assert.equal(everestAir.active, false, 'NO aircraft may spawn inside Mount Everest no-fly airspace');

  // 2. Regulated aircraft altitude bands over open terrain
  assert.deepEqual(getAircraftAirspaceEligibility(900, 100, false).eligibleTypes, [], 'no aircraft below 1,200m');
  assert.deepEqual(getAircraftAirspaceEligibility(18200, 100, false).eligibleTypes, [], 'no aircraft above 17,500m');
  assert.deepEqual(getAircraftAirspaceEligibility(1800, 200, false).eligibleTypes, ['fighter'], 'only fighters at 1,800m');
  assert.deepEqual(
    getAircraftAirspaceEligibility(6500, 500, false).eligibleTypes,
    ['airliner', 'business_jet', 'fighter'],
    'all aircraft types eligible at 6,500m over low terrain',
  );
  assert.deepEqual(
    getAircraftAirspaceEligibility(13500, 500, false).eligibleTypes,
    ['business_jet', 'fighter'],
    'airliners capped at 12,200m ceiling',
  );
  assert.deepEqual(
    getAircraftAirspaceEligibility(16000, 500, false).eligibleTypes,
    ['fighter'],
    'only supersonic fighters at 16,000m',
  );

  // Spawned aircraft strictly respects its archetype min/max altitude envelope
  const midFlight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 16000, yaw: 0, pitch: 0, roll: 0 };
  const midBasis = computeCameraBasis(midFlight.yaw, midFlight.pitch, midFlight.roll);
  const highFighter = spawnRandomAircraftEncounter(midFlight, midBasis, 0, () => 0.1, true, undefined, 0, false);
  assert.equal(highFighter.active, true);
  assert.equal(highFighter.type, 'fighter');
  assert.ok(
    highFighter.wy >= AIRCRAFT_CATALOG.fighter.minAltM && highFighter.wy <= AIRCRAFT_CATALOG.fighter.maxAltM,
    `fighter alt ${highFighter.wy} out of bounds`,
  );

  // 3. Ancient Sky Kun can be encountered from ANY player altitude, while strictly cruising in high-altitude airspace
  // (>= 11,200m and >= terrain + 5,200m) so its 16.8km pitched body & rolled wingtips NEVER clip ground or peaks!
  for (const scenario of [
    { name: 'Huangshan', alt: 1950, terrain: 1450 },
    { name: 'Everest', alt: 8620, terrain: 7600 },
    { name: 'Stratosphere', alt: 16500, terrain: 0 },
  ]) {
    const f = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: scenario.alt, yaw: 0, pitch: 0, roll: 0 };
    const b = computeCameraBasis(f.yaw, f.pitch, f.roll);
    const kun = spawnKunEncounter(f, b, 0, () => 0.5, true, scenario.terrain);
    assert.equal(kun.active, true, `Sky Kun should appear at ${scenario.name} (${scenario.alt}m)`);
    const minHighAlt = Math.max(11200, scenario.terrain + 5200);
    assert.ok(
      kun.wy >= minHighAlt,
      `Sky Kun at ${scenario.name} (${kun.wy.toFixed(0)}m) must stay at high altitude >= ${minHighAlt}m`,
    );
  }
});

test('colossal 5x Snow-Mountain White Serpent is locked strictly to a single snow peak (Mount Everest), actively slithers, and never clips terrain', () => {
  assert.equal(LOCKED_SERPENT_PEAK_ID, 'everest', 'White Serpent must be locked to a single designated snow peak');
  assert.equal(SNOW_SERPENT_SPECS.length, 1, 'ONLY ONE mountain peak may host a White Serpent at any time');
  assert.equal(SNOW_SERPENT_SPECS[0].landmarkId, LOCKED_SERPENT_PEAK_ID);
  const hf = generateAlpineHeightfield(256, TERRAIN_SPAN_M);
  const posesT0 = evaluateAllSerpents(hf, 1.0, 0.0);
  const posesT4 = evaluateAllSerpents(hf, 1.0, 4.0);
  assert.equal(posesT0.length, 1);

  const everestT0 = posesT0[0];
  const everestT4 = posesT4[0];
  assert.equal(everestT0.spec.landmarkId, 'everest', 'Mount Everest should host the single locked colossal White Serpent');
  assert.ok(
    everestT0.actualLengthM >= 18000 && everestT0.actualLengthM <= 36000,
    `Everest serpent actual 3D length expected ~23km+, got ${everestT0.actualLengthM.toFixed(0)}m`,
  );
  assert.ok(everestT0.collisionSegments.length >= 50, 'serpent should expose dense 3-coil solid collision capsules');

  // Verify active living movement between t=0s and t=4s: head patrol, mid-spine muscular slither, and gaze swing!
  const headMoveM = Math.hypot(
    everestT4.headPos[0] - everestT0.headPos[0],
    everestT4.headPos[1] - everestT0.headPos[1],
    everestT4.headPos[2] - everestT0.headPos[2],
  );
  const midIdx = Math.floor(everestT0.spine.length * 0.45);
  const midMoveM = Math.hypot(
    everestT4.spine[midIdx].x - everestT0.spine[midIdx].x,
    everestT4.spine[midIdx].y - everestT0.spine[midIdx].y,
    everestT4.spine[midIdx].z - everestT0.spine[midIdx].z,
  );
  const gazeDot =
    everestT0.headFwd[0] * everestT4.headFwd[0] +
    everestT0.headFwd[1] * everestT4.headFwd[1] +
    everestT0.headFwd[2] * everestT4.headFwd[2];
  assert.ok(headMoveM > 40, `White Serpent head should actively patrol/move over 4s, moved ${headMoveM.toFixed(1)}m`);
  assert.ok(midMoveM > 80, `White Serpent mid-body should actively slither/crawl over 4s, moved ${midMoveM.toFixed(1)}m`);
  assert.ok(gazeDot < 0.995, `White Serpent head gaze should turn/scan over 4s, dot=${gazeDot.toFixed(4)}`);

  // Verify every 5x Snow-Mountain White Serpent matches monumental proportions AND never sinks into terrain at t=0 or t=4!
  for (const poses of [posesT0, posesT4]) {
    for (const pose of poses) {
      const { spec } = pose;
      const trunkDiam = spec.maxRadiusM * 2;
      assert.ok(spec.lengthM >= 17000 && spec.lengthM <= 25000, `${spec.name} length ${spec.lengthM}m out of 5x range`);
      assert.ok(trunkDiam >= 220 && trunkDiam <= 400, `${spec.name} trunk diameter ${trunkDiam}m out of 5x range`);
      assert.ok(spec.headLengthM >= 600 && spec.headLengthM <= 760, `${spec.name} head length ${spec.headLengthM}m out of 5x range`);
      assert.ok(spec.headWidthM >= 300 && spec.headWidthM <= 360, `${spec.name} head width ${spec.headWidthM}m out of 5x range`);
      assert.ok(spec.eyeDiameterM >= 52 && spec.eyeDiameterM <= 72, `${spec.name} eye diameter ${spec.eyeDiameterM}m out of 5x range`);
      assert.ok(spec.scaleWidthM >= 40 && spec.scaleWidthM <= 58, `${spec.name} scale width ${spec.scaleWidthM}m out of 5x range`);
      assert.ok(spec.coilArcRad >= Math.PI * 5.8, `${spec.name} should coil 3 full turns around the mountain`);

      for (const node of pose.spine) {
        const exactGround = hf.heightAt(node.x, node.z, 1.0);
        assert.ok(
          node.y >= exactGround + node.radius * 0.72,
          `${spec.name} node s=${node.s.toFixed(2)} clipped terrain (${node.y.toFixed(1)}m vs ground ${exactGround.toFixed(1)}m + r=${node.radius.toFixed(1)}m)`,
        );
      }
      assert.ok(pose.headPos[1] > 2600, `${spec.name} head expected perched on high snow summit, got ${pose.headPos[1].toFixed(0)}m`);
    }
  }

  // Framing view & occlusion segment resolve Everest White Serpent cleanly when near Everest
  const everest = getLandmarkById('everest')!;
  const nearEverest = { ...INITIAL_FLIGHT, ...computeLandmarkJumpFlight(everest, 1.0) };
  const view = computeNearestSerpentView(posesT4, nearEverest, 16 / 9);
  assert.equal(view.active, true);
  assert.equal(view.spec?.id, everestT4.spec.id);
  const segs = computeEntityOcclusionSegments(nearEverest, null, null, posesT4, true);
  assert.equal(segs.serpEnd[3], 1, 'occlusion segment should activate for nearby 5x White Serpent');
});

test('upgraded 2x (16,800m) Sky Kun performs whale breaching arcs and clears Mount Everest terrain without clipping', () => {
  assert.equal(KUN_RENDER_SCALE, 16.0, `expected KUN_RENDER_SCALE === 16.0, got ${KUN_RENDER_SCALE}`);
  assert.equal(KUN_LENGTH_M, 16800, `expected KUN_LENGTH_M === 16800m, got ${KUN_LENGTH_M}`);
  assert.equal(KUN_WINGSPAN_M, 12600, `expected KUN_WINGSPAN_M === 12600m, got ${KUN_WINGSPAN_M}`);

  // Verify authentic whale breaching trajectory: steep nose-up surge -> lofted sunlit crest with apex roll -> nose-down plunge
  const rise = evaluateWhaleBreachKinematics(0.05, 950, 150, 1);
  const crest = evaluateWhaleBreachKinematics(Math.PI * 0.52, 950, 150, 1);
  const plunge = evaluateWhaleBreachKinematics(Math.PI * 1.02, 950, 150, 1);
  assert.ok(rise.pitch > 0.25, `whale breach ascent should pitch strongly nose-up, got ${rise.pitch}`);
  assert.ok(crest.offsetY > 750, `whale crest should soar well above base altitude, got ${crest.offsetY}`);
  assert.ok(crest.apexRoll > 0.25, `whale breach apex should exhibit humpback barrel-bank, got ${crest.apexRoll}`);
  assert.ok(plunge.pitch < -0.22, `whale dive should pitch nose-down back into clouds, got ${plunge.pitch}`);

  const hf = generateAlpineHeightfield(256, TERRAIN_SPAN_M);
  const everest = getLandmarkById('everest')!;
  const everestPeakH = hf.heightAt(everest.worldX, everest.worldZ, 1.0);
  const flight = {
    ...INITIAL_FLIGHT,
    x: everest.worldX - 9800,
    z: everest.worldZ,
    alt: everestPeakH + 1200,
    yaw: Math.PI / 2,
    pitch: 0,
    roll: 0,
  };
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  let kun = spawnKunEncounter(flight, basis, 0, () => 0.4, true, everestPeakH);
  // Place Kun intentionally low directly over Everest summit and verify terrain avoidance lifts it safely!
  kun = { ...kun, wx: everest.worldX, wz: everest.worldZ, wy: everestPeakH - 100, baseAlt: everestPeakH - 100 };
  for (let i = 0; i < 65; i++) {
    kun = stepKunEncounter(
      kun,
      flight,
      basis,
      0.1,
      () => 0.5,
      false,
      true,
      everestPeakH,
      (x, z) => hf.heightAt(x, z, 1.0),
    );
  }
  const terrainUnderKun = hf.heightAt(kun.wx, kun.wz, 1.0);
  assert.ok(
    kun.wy >= terrainUnderKun + 1700,
    `16,800m Sky Kun must clear Everest terrain (${kun.wy.toFixed(0)}m vs ${terrainUnderKun.toFixed(0)}m)`,
  );
});

test('solid-body anti-clipping collision solver blocks piercing terrain, water, White Serpents, Sky Kun, and aircraft', () => {
  const hf = generateAlpineHeightfield(256, TERRAIN_SPAN_M);
  const everest = getLandmarkById('everest')!;
  const serpents = evaluateAllSerpents(hf, 1.0, 1.0);
  const evSerp = serpents.find((p) => p.spec.landmarkId === 'everest')!;

  // 1. Terrain cliff face collision: diving straight into Mount Everest's flank pushes player cleanly outward
  const flankX = everest.worldX - 420;
  const flankZ = everest.worldZ - 260;
  const flankGround = hf.heightAt(flankX, flankZ, 1.0);
  const insideCliff = {
    ...INITIAL_FLIGHT,
    x: flankX,
    z: flankZ,
    alt: flankGround - 40,
    yaw: 0.7,
    pitch: -0.25,
  };
  const terrainHit = resolveAllSolidCollisions(
    insideCliff,
    hf,
    DEFAULT_TERRAIN_CONFIG,
    [],
    null,
    false,
    null,
    false,
  );
  assert.equal(terrainHit.collided, true, 'entering mountain rock must trigger solid pushback');
  assert.equal(terrainHit.collider, 'terrain');
  assert.ok(
    terrainHit.alt >= hf.heightAt(terrainHit.x, terrainHit.z, 1.0) + 32,
    'resolved position must stay cleanly outside terrain surface',
  );

  // 2. Water surface collision: trying to dive under lake surface enforces water clearance
  const underwater = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: DEFAULT_TERRAIN_CONFIG.waterLevelM - 15, pitch: -0.4 };
  const waterHit = resolveAllSolidCollisions(
    underwater,
    hf,
    DEFAULT_TERRAIN_CONFIG,
    [],
    null,
    false,
    null,
    false,
  );
  assert.equal(waterHit.collided, true);
  assert.equal(waterHit.collider, 'water');
  assert.ok(waterHit.alt >= DEFAULT_TERRAIN_CONFIG.waterLevelM + PLAYER_WATER_CLEARANCE_M - 1);

  // 3. Snow-Mountain White Serpent solid collision: flying straight into Everest White Serpent's reared head pushes camera outside!
  const intoHead = {
    ...INITIAL_FLIGHT,
    x: evSerp.headPos[0] + 4,
    alt: evSerp.headPos[1] + 2,
    z: evSerp.headPos[2] + 4,
  };
  const serpHit = resolveAllSolidCollisions(
    intoHead,
    hf,
    DEFAULT_TERRAIN_CONFIG,
    serpents,
    null,
    true,
    null,
    false,
  );
  assert.equal(serpHit.collided, true, 'flying into White Serpent head must be blocked');
  assert.equal(serpHit.collider, 'serpent');
  const distToHead = Math.hypot(
    serpHit.x - evSerp.headPos[0],
    serpHit.alt - evSerp.headPos[1],
    serpHit.z - evSerp.headPos[2],
  );
  assert.ok(
    distToHead >= evSerp.collisionSegments[0].radius + PLAYER_SERPENT_BUFFER_M - 6,
    `resolved distance to serpent head (${distToHead.toFixed(1)}m) must clear solid body`,
  );

  // 4. 16,800m (10x) Sky Kun solid collision: flying into Kun's colossal torso OR swept pectoral wing pushes camera cleanly outside!
  const skyFlight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 5500, yaw: 0, pitch: 0, roll: 0 };
  const skyBasis = computeCameraBasis(0, 0, 0);
  const kun = {
    ...spawnKunEncounter(skyFlight, skyBasis, 0, () => 0.4, true, 0),
    wx: 0,
    wy: 5500,
    wz: 0,
    vx: 0,
    vy: 0,
    vz: 140,
    yaw: 0,
    pitch: 0,
    bank: 0,
    swimPhase: 0,
  };
  const intoKunTorso = { ...skyFlight, x: 180, alt: 5600, z: 240 };
  const kunTorsoHit = resolveAllSolidCollisions(
    intoKunTorso,
    hf,
    { ...DEFAULT_TERRAIN_CONFIG, enabled: false },
    [],
    kun,
    true,
    null,
    false,
  );
  assert.equal(kunTorsoHit.collided, true, 'flying into 16,800m Sky Kun torso must be blocked');
  assert.equal(kunTorsoHit.collider, 'kun');
  assert.ok(Math.hypot(kunTorsoHit.x, kunTorsoHit.alt - 5500) >= 1300, 'player pushed outside 16.8km Sky Kun hull radius');

  // Swept mid-wing check (+3,500m lateral, -160m longitudinal along the swept pectoral fin)
  const intoKunWing = { ...skyFlight, x: 3500, alt: 5400, z: -160 };
  const kunWingHit = resolveAllSolidCollisions(
    intoKunWing,
    hf,
    { ...DEFAULT_TERRAIN_CONFIG, enabled: false },
    [],
    kun,
    true,
    null,
    false,
  );
  assert.equal(kunWingHit.collided, true, 'flying into 16,800m Sky Kun swept wing must be blocked');
  assert.equal(kunWingHit.collider, 'kun');

  // 5. Aircraft solid collision: flying straight into active airliner pushes camera outside fuselage capsule
  const air = {
    ...spawnRandomAircraftEncounter(skyFlight, skyBasis, 0, () => 0.1, true, undefined, 0, false),
    wx: 0,
    wy: 5500,
    wz: 0,
    yaw: 0,
  };
  const intoAir = { ...skyFlight, x: 3, alt: 5502, z: 4 };
  const airHit = resolveAllSolidCollisions(
    intoAir,
    hf,
    { ...DEFAULT_TERRAIN_CONFIG, enabled: false },
    [],
    null,
    false,
    air,
    true,
  );
  assert.equal(airHit.collided, true, 'flying into active aircraft must be blocked');
  assert.equal(airHit.collider, 'aircraft');
});

test('bilingual zh/en i18n resolves preferences and translates HUD, settings, weather, and landmarks', () => {
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('zh-CN'), 'zh');
  assert.equal(normalizeLocale('zh_TW'), 'zh');
  assert.equal(normalizeLocale('fr'), null);

  // Automatic browser language detection (navigator.languages / navigator.language)
  assert.equal(detectBrowserLocale(['en-US', 'en']), 'en');
  assert.equal(detectBrowserLocale(['zh-CN', 'en-US']), 'zh');
  assert.equal(detectBrowserLocale(['zh-Hant-TW']), 'zh');
  assert.equal(detectBrowserLocale(['fr-FR', 'zh-CN']), 'zh', 'picks first supported zh/en tag in priority order');
  assert.equal(detectBrowserLocale(['ja-JP', 'de-DE']), 'en', 'non-Chinese browsers fall back cleanly to English');
  assert.equal(detectBrowserLocale([]), null);

  // Resolution precedence: URL query > stored user override > browser locale > fallback
  assert.equal(resolveInitialLocale('en', 'zh', ['zh-CN']), 'en', 'URL query param takes priority');
  assert.equal(resolveInitialLocale(null, 'en', ['zh-CN']), 'en', 'stored preference persists across reloads');
  assert.equal(resolveInitialLocale(null, null, ['en-GB']), 'en', 'auto-adapts to English browser locale');
  assert.equal(resolveInitialLocale(null, null, ['zh-CN']), 'zh', 'auto-adapts to Chinese browser locale');
  assert.equal(resolveInitialLocale(null, null, ['fr-FR']), 'en', 'non-Chinese browser adapts to English');
  assert.equal(resolveInitialLocale(null, null), 'zh', 'defaults cleanly when no browser language info exists');

  assert.equal(UI_STRINGS.zh.settingsTitle, '设置');
  assert.equal(UI_STRINGS.en.settingsTitle, 'Settings');
  assert.equal(UI_STRINGS.en.qualityLabels.high, 'High');
  assert.equal(UI_STRINGS.en.kunName, 'Sky Kun');

  assert.equal(translateWeatherLabel('层积云海', 'en'), 'Stratocumulus Sea');
  assert.equal(translateWeatherLabel('层积云海', 'zh'), '层积云海');
  assert.equal(translateLandmarkName('everest', '珠穆朗玛峰', 'en'), 'Mt. Everest');
  assert.equal(translateLandmarkName('fuji', '富士山', 'en'), 'Mt. Fuji');
  assert.ok(
    translateEngineError('您的浏览器暂不支持 WebGL2 体积云渲染', 'en').includes('WebGL2'),
    'translates WebGL2 fallback error into English',
  );
});

test('altitude-stratified 3D GLB wildlife populates distinct altitude bands, pauses cleanly, and clears alpine mountains', () => {
  assert.equal(WILDLIFE_SPECIES.length, 4);
  assert.ok(WILDLIFE_SPECIES.every((s) => s.modelPath.startsWith('./models/') && s.modelPath.endsWith('.glb')));

  // Verify ecological altitude stratification across valleys, cloud rim, snow peaks, and high sky
  const lowIds = getEligibleWildlifeSpecies(1000).map((s) => s.id);
  assert.deepEqual(lowIds, ['valley_macaws']);

  const cloudRimIds = getEligibleWildlifeSpecies(2800).map((s) => s.id);
  assert.ok(cloudRimIds.includes('valley_macaws') && cloudRimIds.includes('cloud_storks'));
  assert.ok(!cloudRimIds.includes('cloud_whale'), 'Cloud Blue Whale must NOT spawn down at 2,800m among low mountains');

  const alpineIds = getEligibleWildlifeSpecies(5000).map((s) => s.id);
  assert.ok(alpineIds.includes('cloud_storks') && alpineIds.includes('highland_flamingos'));
  assert.ok(!alpineIds.includes('valley_macaws'), 'valley parrots should stay below 3,000m');
  assert.ok(!alpineIds.includes('cloud_whale'), 'Cloud Blue Whale stays strictly in high sky >= 5,800m');

  const upperAlpineIds = getEligibleWildlifeSpecies(6500).map((s) => s.id);
  assert.ok(upperAlpineIds.includes('highland_flamingos') && upperAlpineIds.includes('cloud_whale'));

  const highCloudIds = getEligibleWildlifeSpecies(10000).map((s) => s.id);
  assert.deepEqual(highCloudIds, ['cloud_whale']);

  // Verify Cloud Blue Whale scale is proportional (~54m long, never a 246m ground-clipping kaiju)
  const whaleSpec = WILDLIFE_SPECIES.find((s) => s.id === 'cloud_whale')!;
  assert.ok(
    whaleSpec.modelScale >= 8 && whaleSpec.modelScale <= 14,
    `Cloud Blue Whale scale should be proportional (~54m), got ${whaleSpec.modelScale}`,
  );

  // Verify live stepping spawns groups, freezes on pause, clears Everest terrain, and clears when creatures hidden
  const hf = generateAlpineHeightfield(256, TERRAIN_SPAN_M);
  const everest = getLandmarkById('everest')!;
  const flight = { ...INITIAL_FLIGHT, x: everest.worldX - 1800, z: everest.worldZ, alt: 4600, yaw: Math.PI / 2 };
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);

  let state = createAltitudeWildlifeState();
  for (let i = 0; i < 40; i++) {
    state = stepAltitudeWildlife(
      state,
      flight,
      basis,
      0.1,
      true,
      false,
      () => (i * 0.37) % 1,
      3000,
      (x, z) => hf.heightAt(x, z, 1.0),
    );
  }
  assert.ok(state.groups.length >= 2, `expected multiple altitude-band wildlife groups, got ${state.groups.length}`);

  // Pause must freeze every group's position & phase
  const snap = state.groups[0];
  const pausedState = stepAltitudeWildlife(state, flight, basis, 0.1, true, true, () => 0.5, 3000);
  assert.equal(pausedState.groups[0].wx, snap.wx);
  assert.equal(pausedState.groups[0].wy, snap.wy);
  assert.equal(pausedState.groups[0].phase, snap.phase);

  // Terrain anti-clipping guarantee on Cloud Blue Whale over Everest
  const lowWhale = spawnWildlifeGroup(
    'cloud_whale',
    flight,
    basis,
    99,
    () => 0.5,
    3000,
    (x, z) => hf.heightAt(x, z, 1.0),
  );
  const groundAtWhale = hf.heightAt(lowWhale.wx, lowWhale.wz, 1.0);
  assert.ok(
    lowWhale.wy >= Math.max(5800, groundAtWhale + 1600),
    `Cloud Blue Whale must spawn strictly at high altitude above terrain (${lowWhale.wy.toFixed(0)}m vs ${groundAtWhale.toFixed(0)}m)`,
  );

  // Disabling creatures clears all wildlife groups immediately
  const hidden = stepAltitudeWildlife(state, flight, basis, 0.1, false, false, () => 0.5, 0);
  assert.equal(hidden.groups.length, 0);
});

test('world-space aircraft contrails emit expanding turbulent puffs, freeze on pause, and clear cleanly', () => {
  const flight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 9200, yaw: 0, pitch: 0, roll: 0 };
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);
  let enc = spawnRandomAircraftEncounter(flight, basis, 0, () => 0.1, true, 'airliner', 0, false);
  enc = { ...enc, wx: 0, wy: 9200, wz: 900, yaw: Math.PI * 0.42, turnRate: 0.08 };

  const sim = createContrailSimulation();
  const count0 = stepContrailSimulation(sim, enc, 0.05, true, false);
  assert.ok(count0 >= 30, `expected prewarmed multi-emitter contrail nodes/puffs, got ${count0}`);

  // Step forward across several frames so new ribbon nodes are spliced cleanly aft of live head (never coincident!)
  for (let s = 0; s < 8; s++) {
    enc = { ...enc, wx: enc.wx + enc.vx * 0.05, wz: enc.wz + enc.vz * 0.05 };
    stepContrailSimulation(sim, enc, 0.05, true, false);
  }
  const headDist = Math.hypot(
    sim.ribbons[0][0].wx - sim.ribbons[0][1].wx,
    sim.ribbons[0][0].wy - sim.ribbons[0][1].wy,
    sim.ribbons[0][0].wz - sim.ribbons[0][1].wz,
  );
  assert.ok(
    headDist > 0.5,
    `contrail spine[0] and spine[1] must never coincide (prevents 90-deg cross twist), got ${headDist.toFixed(2)}m`,
  );

  // Continuous world-space camera-aligned ribbon packs non-empty triangle strip geometry
  const posBuf = new Float32Array(MAX_RIBBON_VERTS * 3);
  const sideBuf = new Float32Array(MAX_RIBBON_VERTS * 3);
  const uvBuf = new Float32Array(MAX_RIBBON_VERTS * 2);
  const metaBuf = new Float32Array(MAX_RIBBON_VERTS * 4);
  const idxBuf = new Uint16Array(MAX_RIBBON_INDICES);
  const packed = packContrailRibbonGeometry(sim, flight, basis, 1.0, posBuf, sideBuf, uvBuf, metaBuf, idxBuf);
  assert.ok(packed.vertexCount >= 40 && packed.indexCount >= 60, `expected continuous contrail ribbon geometry, got v=${packed.vertexCount} i=${packed.indexCount}`);

  // Older puffs must be wider (dispersed billowing wake) than younger puffs
  const activePuffs = sim.puffs.filter((p) => p.active && p.age / p.lifetime > 0.08 && p.age / p.lifetime < 0.92);
  const youngest = activePuffs.reduce((a, b) => (a.age < b.age ? a : b));
  const oldest = activePuffs.reduce((a, b) => (a.age > b.age ? a : b));
  const youngVis = evaluateContrailPuffVisual(youngest, flight, basis, 1.0);
  const oldVis = evaluateContrailPuffVisual(oldest, flight, basis, 1.0);
  assert.ok(youngVis && oldVis, 'both mid and aged contrail puffs should evaluate cleanly');
  assert.ok(oldVis.radius > youngVis.radius, `aged contrail puff (${oldVis.radius.toFixed(1)}m) must expand wider than younger puff (${youngVis.radius.toFixed(1)}m)`);

  // Pause must freeze ribbon & puff age and coordinates identically
  const snapAge = youngest.age;
  const snapX = youngest.wx;
  const snapNodeX = sim.ribbons[0][1].wx;
  stepContrailSimulation(sim, enc, 0.1, true, true);
  assert.equal(youngest.age, snapAge);
  assert.equal(youngest.wx, snapX);
  assert.equal(sim.ribbons[0][1].wx, snapNodeX);

  // Disabling aircraft clears all contrail ribbons & puffs immediately
  const cleared = stepContrailSimulation(sim, enc, 0.05, false, false);
  assert.equal(cleared, 0);
});

test('banked 16.8km Sky Kun wings and Cloud Blue Whale block camera clipping from all angles', () => {
  const flight = { ...INITIAL_FLIGHT, x: 0, z: 0, alt: 5200, yaw: 0, pitch: 0, roll: 0 };
  const basis = computeCameraBasis(flight.yaw, flight.pitch, flight.roll);

  // 1. Banked Sky Kun barrel-roll wing must deflect camera strictly outside the rolled wing
  const kun = {
    ...spawnKunEncounter(flight, basis, 0, () => 0.5, true, 0),
    wx: 0,
    wy: 5200,
    wz: 0,
    yaw: 0,
    pitch: 0,
    bank: 0.42, // strong whale barrel-roll lifts right wingtip ~+2,500m!
    visibilityAlpha: 1.0,
  };
  const cb = Math.cos(kun.bank);
  const sb = Math.sin(kun.bank);
  // Point directly inside right banked pectoral wing halfway along span
  const probeLat = 3200;
  const px = probeLat * cb;
  const py = 5200 + probeLat * sb - 180;
  const pz = -200;
  const kunHit = resolveKunSolidCollision(px, py, pz, 0, 0, kun, true);
  assert.equal(kunHit.collided, true, 'camera inside banked 16.8km Sky Kun wing must be pushed out');
  assert.equal(kunHit.collider, 'kun');

  // 2. Cloud Blue Whale (blue-whale.glb) must block camera penetration completely
  const whale = {
    ...spawnWildlifeGroup('cloud_whale', flight, basis, 1, () => 0.5, 0),
    wx: 0,
    wy: 5200,
    wz: 0,
    visibilityAlpha: 1.0,
  };
  const whaleHit = resolveWildlifeSolidCollision(10, 5200, 15, 0, 0, [whale], true);
  assert.equal(whaleHit.collided, true, 'camera inside Cloud Blue Whale must be pushed outside solid hull');
  assert.equal(whaleHit.collider, 'wildlife');
  const postDist = Math.hypot(whaleHit.x, whaleHit.alt - 5200, whaleHit.z);
  assert.ok(postDist >= 65, `expected pushback cleanly outside 54m whale hull + buffer, got ${postDist.toFixed(1)}m`);
});









