import { useCallback, useEffect, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import { CloudSurfingRenderer } from './engine/cloudRenderer';
import { CloudSoundEngine } from './engine/soundEngine';
import {
  INITIAL_FLIGHT,
  computeCompassHeadingDeg,
  getSpeciesMeta,
  getWeatherAtmosphere,
} from './engine/presets';
import { DEFAULT_TERRAIN_CONFIG } from './engine/terrainHeightfield';
import {
  getLandmarkById,
  loadLandmarkCheckins,
  saveLandmarkCheckins,
  type FamousPeakId,
  type LandmarkCheckinRecord,
} from './engine/landmarks';
import type {
  FlightState,
  QualityTier,
  SkyState,
  TelemetrySnapshot,
} from './engine/types';
import { TopHud } from './components/TopHud';
import { TouchFlightControls } from './components/TouchFlightControls';
import { ControlSheet } from './components/ControlSheet';
import {
  UI_STRINGS,
  getStoredLocale,
  loadLocale,
  saveLocale,
  translateEngineError,
  type AppLocale,
} from './engine/i18n';

function createInitialSkyState(): SkyState {
  const baseSpecies = getSpeciesMeta('natural_mix');
  return {
    // Scenic late-afternoon golden sun that naturally drifts forward through sunset & twilight
    hour: 17.58,
    timeFlow: true,
    timeSpeed: 0.025,
    weatherMode: 'clear',
    cloudSpecies: 'natural_mix',
    shape: { ...baseSpecies.defaultShape },
    atmosphere: getWeatherAtmosphere('clear'),
    terrain: { ...DEFAULT_TERRAIN_CONFIG },
    seed: Math.floor(Math.random() * 9000) + 1000,
    quality: 'auto',
    aircraftEnabled: true,
    kunEnabled: true,
  };
}

function isMobileViewport(w: number, h: number): boolean {
  return (
    Math.min(w, h) <= 640 ||
    (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
  );
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<CloudSurfingRenderer | null>(null);
  const soundRef = useRef<CloudSoundEngine | null>(null);

  const [sky, setSky] = useState<SkyState>(() => createInitialSkyState());
  const [flightUi, setFlightUi] = useState<FlightState>(() => ({ ...INITIAL_FLIGHT }));
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    alt: INITIAL_FLIGHT.alt,
    speedKmh: INITIAL_FLIGHT.speed * 3.6,
    hour: 17.58,
    fps: 60,
    activeFlash: 0,
    lightningCount: 0,
    pitch: INITIAL_FLIGHT.pitch,
    lat: INITIAL_FLIGHT.lat,
    lon: INITIAL_FLIGHT.lon,
    headingDeg: computeCompassHeadingDeg(INITIAL_FLIGHT.yaw),
    sunElevationDeg: 13.5,
    aircraftDistanceM: 0,
    aircraftVisible: false,
    aircraftActive: false,
    aircraftLabel: '',
    aircraftCallsign: '',
    aircraftChasing: false,
    aircraftCaughtUp: false,
    aircraftScreenX: 0.5,
    aircraftScreenY: 0.5,
    aircraftEdgeAngleDeg: 0,
    aircraftAirspaceNote: '',
    kunActive: false,
    kunDistanceM: 0,
    kunVisible: false,
    kunChasing: false,
    kunCaughtUp: false,
    kunScreenX: 0.5,
    kunScreenY: 0.5,
    kunEdgeAngleDeg: 0,
    weatherMode: 'clear',
    weatherLabel: '晴空积云',
    cloudSpecies: 'natural_mix',
    aboveCloudDeck: true,
    overcastLevel: 0,
    stormLevel: 0,
    cloudPierce: 0,
    landmarkId: '',
    landmarkName: '',
    landmarkRegion: '',
    landmarkElevationM: 0,
    landmarkDistanceM: 0,
    landmarkTracking: false,
    landmarkArrived: false,
    landmarkCanCheckin: false,
    landmarkVisible: false,
    landmarkScreenX: 0.5,
    landmarkScreenY: 0.5,
    landmarkEdgeAngleDeg: 0,
    serpentActive: false,
    serpentName: '',
    serpentDistanceM: 0,
    serpentVisible: false,
    lastCollider: 'none',
  });

  const [checkins, setCheckins] = useState<Record<string, LandmarkCheckinRecord>>(() =>
    loadLandmarkCheckins(),
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [locale, setLocale] = useState<AppLocale>(() => loadLocale());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const t = UI_STRINGS[locale];

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const isLandscape = viewport.w > viewport.h;
  const isCompactLandscape = isLandscape && viewport.h <= 520;
  const showTouchControls = isMobileViewport(viewport.w, viewport.h);

  const skyRef = useRef(sky);
  skyRef.current = sky;

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      rendererRef.current?.resize(false);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Mount WebGL2 renderer ONCE in an isolated container
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full h-full touch-none cursor-grab active:cursor-grabbing';
    canvas.setAttribute('data-testid', 'cloud-canvas');

    const aircraftCanvas = document.createElement('canvas');
    // Offscreen 3D sky entity canvas uploaded into WebGL2 tOverlay for true volumetric cloud occlusion & far-to-near blur
    aircraftCanvas.className = 'hidden';
    aircraftCanvas.setAttribute('data-testid', 'aircraft-canvas');

    mount.innerHTML = '';
    mount.appendChild(canvas);
    mount.appendChild(aircraftCanvas);

    const sound = new CloudSoundEngine();
    soundRef.current = sound;

    let renderer: CloudSurfingRenderer | null = null;
    try {
      renderer = new CloudSurfingRenderer(
        canvas,
        skyRef.current,
        {
          onTelemetry: (snap) => {
            setTelemetry(snap);
            setFlightUi((prev) => {
              const nextSpeed = prev.paused ? prev.speed : snap.speedKmh / 3.6;
              if (
                Math.abs(prev.alt - snap.alt) > 4 ||
                (!prev.paused && Math.abs(prev.speed * 3.6 - snap.speedKmh) > 2) ||
                Math.abs(prev.lat - snap.lat) > 0.01 ||
                Math.abs(prev.lon - snap.lon) > 0.01
              ) {
                return {
                  ...prev,
                  alt: snap.alt,
                  speed: nextSpeed,
                  lat: snap.lat,
                  lon: snap.lon,
                };
              }
              return prev;
            });
            sound.updateAmbience(
              snap.speedKmh,
              snap.alt,
              snap.stormLevel,
              snap.overcastLevel,
              snap.cloudPierce,
            );
          },
          onLightningStrike: (distanceM, intensity) => {
            sound.triggerThunder(distanceM, intensity);
          },
          onError: (msg) => setErrorMsg(msg),
        },
        aircraftCanvas,
      );
      rendererRef.current = renderer;
      const peakParam = new URLSearchParams(window.location.search).get('peak') as FamousPeakId | null;
      if (peakParam && getLandmarkById(peakParam)) {
        renderer.jumpToLandmark(peakParam);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : UI_STRINGS[loadLocale()].renderInitErrorFallback);
    }

    // Touch & pointer gestures directly on canvas (1-finger steer, double-tap level horizon, 2-finger pinch throttle)
    const activePtrs = new Map<number, { x: number; y: number }>();
    let lastPinchDist = 0;
    let lastTapTime = 0;
    let pointerDownPos: { x: number; y: number } | null = null;
    let dragged = false;

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePtrs.size === 1) {
        pointerDownPos = { x: e.clientX, y: e.clientY };
        dragged = false;
      } else if (activePtrs.size === 2) {
        const pts = Array.from(activePtrs.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        dragged = true;
      }
      renderer?.markInput();
    };

    const onPointerMove = (e: PointerEvent) => {
      const prev = activePtrs.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePtrs.size === 1) {
        if (pointerDownPos && Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 8) {
          dragged = true;
        }
        renderer?.dragSteer(dx, dy);
      } else if (activePtrs.size === 2) {
        const pts = Array.from(activePtrs.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (lastPinchDist > 10) {
          const ratio = dist / lastPinchDist;
          if (Math.abs(ratio - 1) > 0.004) {
            renderer?.adjustSpeedFactor(Math.pow(ratio, 1.4));
          }
        }
        lastPinchDist = dist;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      activePtrs.delete(e.pointerId);
      if (activePtrs.size < 2) lastPinchDist = 0;
      if (activePtrs.size === 0 && !dragged) {
        const now = performance.now();
        if (now - lastTapTime < 300) {
          renderer?.levelHorizon();
          lastTapTime = 0;
        } else {
          lastTapTime = now;
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      renderer?.adjustSpeedFactor(Math.exp(-e.deltaY * 0.0011));
    };

    const onGlobalTouchMove = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.closest('[data-scrollable="true"]')) {
        e.preventDefault();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      renderer?.setKey(e.code, true);
      if (e.code === 'Space') {
        e.preventDefault();
        const cur = renderer?.getFlight();
        if (cur) {
          const paused = !cur.paused;
          renderer?.updateFlight({ paused });
          setFlightUi((f) => ({ ...f, paused }));
        }
      } else if (e.code === 'KeyH') {
        setZenMode((z) => !z);
      } else if (e.code === 'KeyP' && skyRef.current.aircraftEnabled) {
        renderer?.spawnRandomAircraft();
      } else if (e.code === 'KeyK' && skyRef.current.kunEnabled) {
        renderer?.spawnKunNow();
      } else if (e.code === 'KeyC' && skyRef.current.aircraftEnabled) {
        const nextChase = !renderer?.isChasingAircraft();
        renderer?.setChaseAircraft(nextChase);
        if (nextChase) {
          setFlightUi((f) => (f.paused ? { ...f, paused: false } : f));
        }
      } else if (e.code === 'KeyR') {
        renderer?.levelHorizon();
      } else if (e.code === 'Escape') {
        setSheetOpen(false);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      renderer?.setKey(e.code, false);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('touchmove', onGlobalTouchMove, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      document.removeEventListener('touchmove', onGlobalTouchMove);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer?.dispose();
      rendererRef.current = null;
      sound.dispose();
      soundRef.current = null;
    };
  }, []);

  useEffect(() => {
    rendererRef.current?.updateSky(sky);
  }, [sky]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN';
      document.title = UI_STRINGS[locale].docTitle;
    }
  }, [locale]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onLanguageChange = () => {
      if (!getStoredLocale()) {
        setLocale(loadLocale());
      }
    };
    window.addEventListener('languagechange', onLanguageChange);
    return () => window.removeEventListener('languagechange', onLanguageChange);
  }, []);

  const handleLocaleChange = useCallback((nextLocale: AppLocale) => {
    saveLocale(nextLocale);
    setLocale(nextLocale);
  }, []);

  const handleFlightChange = useCallback((patch: Partial<FlightState>) => {
    rendererRef.current?.updateFlight(patch);
    setFlightUi((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleTrackLandmark = useCallback((id: FamousPeakId | null) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const nextId = id && renderer.getTrackingLandmarkId() === id ? null : id;
    if (nextId) {
      setSky((prev) =>
        prev.terrain.enabled ? prev : { ...prev, terrain: { ...prev.terrain, enabled: true } },
      );
      setFlightUi((prev) => (prev.paused ? { ...prev, paused: false } : prev));
    }
    renderer.setTrackLandmark(nextId);
  }, []);

  const handleCheckinLandmark = useCallback(
    (id: FamousPeakId) => {
      setCheckins((prev) => {
        if (prev[id]) return prev;
        const next: Record<string, LandmarkCheckinRecord> = {
          ...prev,
          [id]: {
            id,
            checkedAtIso: new Date().toISOString(),
            altitudeM: Math.round(telemetry.alt),
          },
        };
        saveLandmarkCheckins(next);
        return next;
      });
    },
    [telemetry.alt],
  );

  const handleTogglePause = useCallback(() => {
    const cur = rendererRef.current?.getFlight();
    const nextPaused = cur ? !cur.paused : !flightUi.paused;
    rendererRef.current?.updateFlight({ paused: nextPaused });
    setFlightUi((prev) => ({ ...prev, paused: nextPaused }));
  }, [flightUi.paused]);

  const handleToggleChase = useCallback(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const nextChase = !renderer.isChasingAircraft();
    if (nextChase && !skyRef.current.aircraftEnabled) {
      setSky((prev) => ({ ...prev, aircraftEnabled: true }));
    }
    renderer.setChaseAircraft(nextChase);
    if (nextChase) {
      setFlightUi((prev) => (prev.paused ? { ...prev, paused: false } : prev));
    }
  }, []);

  const handleToggleKun = useCallback(() => {
    setSky((prev) => ({ ...prev, kunEnabled: !prev.kunEnabled }));
  }, []);

  const handleToggleChaseKun = useCallback(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const nextChase = !renderer.isChasingKun();
    if (nextChase && !skyRef.current.kunEnabled) {
      setSky((prev) => ({ ...prev, kunEnabled: true }));
    }
    renderer.setChaseKun(nextChase);
    if (nextChase) {
      setFlightUi((prev) => (prev.paused ? { ...prev, paused: false } : prev));
    }
  }, []);

  const handleToggleSound = useCallback(async () => {
    const engine = soundRef.current;
    if (!engine) return;
    const next = !engine.isEnabled();
    const ok = await engine.setEnabled(next);
    setSoundOn(ok);
  }, []);

  return (
    <main
      className="relative w-full h-full overflow-hidden bg-[#080d16]"
      data-weather={telemetry.weatherMode}
      data-cloud-type={telemetry.cloudSpecies}
      data-weather-label={telemetry.weatherLabel}
      data-seed={sky.seed}
      data-quality={sky.quality}
      data-lightning-count={telemetry.lightningCount}
      data-orientation={isLandscape ? 'landscape' : 'portrait'}
      data-above-deck={telemetry.aboveCloudDeck ? 'true' : 'false'}
      data-lat={telemetry.lat.toFixed(3)}
      data-lon={telemetry.lon.toFixed(3)}
      data-hour={telemetry.hour.toFixed(3)}
      data-paused={flightUi.paused ? 'true' : 'false'}
      data-chasing={
        telemetry.aircraftChasing ? (telemetry.aircraftCaughtUp ? 'escort' : 'true') : 'false'
      }
      data-aircraft={
        sky.aircraftEnabled
          ? telemetry.aircraftActive
            ? telemetry.aircraftCallsign || 'active'
            : telemetry.aircraftAirspaceNote
              ? 'restricted'
              : 'standby'
          : 'off'
      }
      data-aircraft-airspace={telemetry.aircraftAirspaceNote}
      data-kun={
        sky.kunEnabled
          ? telemetry.kunActive
            ? telemetry.kunVisible
              ? 'visible'
              : 'offscreen'
            : 'standby'
          : 'off'
      }
      data-kun-distance={telemetry.kunActive ? Math.round(telemetry.kunDistanceM) : 0}
      data-terrain-enabled={sky.terrain.enabled ? 'true' : 'false'}
      data-terrain-preset={sky.terrain.presetId}
      data-water-level={Math.round(sky.terrain.waterLevelM)}
      data-vegetation={Math.round(sky.terrain.vegetationDensity * 100)}
      data-cloud-pierce={telemetry.cloudPierce.toFixed(2)}
      data-landmark-id={telemetry.landmarkId}
      data-landmark-tracking={telemetry.landmarkTracking ? 'true' : 'false'}
      data-landmark-arrived={telemetry.landmarkArrived ? 'true' : 'false'}
      data-landmark-checkin-count={Object.keys(checkins).length}
      data-serpent={
        sky.kunEnabled
          ? telemetry.serpentActive
            ? telemetry.serpentVisible
              ? 'visible'
              : 'nearby'
            : 'standby'
          : 'off'
      }
      data-serpent-distance={telemetry.serpentActive ? Math.round(telemetry.serpentDistanceM) : 0}
      data-collider={telemetry.lastCollider}
      data-locale={locale}
    >
      {/* Isolated WebGL2 Volumetric Cloud + 3D Alpine Terrain + Unified 3D Sky Entities Canvas Container */}
      <div ref={canvasMountRef} className="fixed inset-0 w-full h-full z-0" />

      {/* Graceful WebGL Fallback Notice */}
      {errorMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-[#080d16]/90">
          <div className="max-w-sm w-full rounded-3xl sky-sheet border border-white/15 p-6 text-center space-y-2">
            <h1 className="text-base font-semibold text-white">{t.renderErrorTitle}</h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              {translateEngineError(errorMsg, locale)}
            </p>
          </div>
        </div>
      )}

      {/* Ultra-Minimal Sky-First Top HUD (2-line readout + 3 orbs + single contextual sky/landmark capsule) */}
      <TopHud
        telemetry={telemetry}
        locale={locale}
        aircraftEnabled={sky.aircraftEnabled}
        kunEnabled={sky.kunEnabled}
        checkins={checkins}
        paused={flightUi.paused}
        soundOn={soundOn}
        zenMode={zenMode}
        sheetOpen={sheetOpen}
        isLandscape={isLandscape}
        isCompactLandscape={isCompactLandscape}
        onTogglePause={handleTogglePause}
        onToggleChase={handleToggleChase}
        onToggleChaseKun={handleToggleChaseKun}
        onToggleTrackLandmark={handleTrackLandmark}
        onCheckinLandmark={handleCheckinLandmark}
        onToggleSound={handleToggleSound}
        onOpenSheet={() => setSheetOpen((open) => !open)}
        onExitZen={() => setZenMode(false)}
      />

      {/* Mobile Touch Flight Controls (Gimbal Thumbstick + Vertical Throttle ONLY) */}
      <TouchFlightControls
        visible={showTouchControls && !zenMode && (isLandscape || !sheetOpen)}
        locale={locale}
        hideRightControls={isLandscape && sheetOpen}
        isCompactLandscape={isCompactLandscape}
        speedMs={flightUi.speed}
        onStickChange={(x, y, active) => rendererRef.current?.setStickInput(x, y, active)}
        onSpeedChange={(speed) => handleFlightChange({ speed })}
      />

      {/* Contextual Horizon Leveling Button (only appears when looking steeply up or down) */}
      {!zenMode && !sheetOpen && Math.abs(telemetry.pitch) > 0.35 && (
        <button
          type="button"
          onClick={() => rendererRef.current?.levelHorizon()}
          aria-label={t.levelHorizonAria}
          className={`fixed left-1/2 -translate-x-1/2 z-20 safe-bottom sky-capsule h-10 px-4 rounded-full text-xs font-semibold text-white flex items-center gap-1.5 active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-sky-300 ${
            isCompactLandscape ? 'bottom-4' : 'bottom-7'
          }`}
        >
          <Compass className="w-3.5 h-3.5 text-sky-300" />
          <span>{t.levelHorizonLabel}</span>
        </button>
      )}

      {/* Minimal Settings Popover: Render Quality + Language + Hide Creatures */}
      <ControlSheet
        open={sheetOpen && !zenMode}
        isLandscape={isLandscape}
        locale={locale}
        quality={sky.quality}
        hideCreatures={!sky.kunEnabled}
        onClose={() => setSheetOpen(false)}
        onLocaleChange={handleLocaleChange}
        onQualityChange={(q: QualityTier) => setSky((prev) => ({ ...prev, quality: q }))}
        onToggleHideCreatures={handleToggleKun}
      />
    </main>
  );
}
