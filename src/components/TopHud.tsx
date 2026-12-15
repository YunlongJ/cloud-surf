import {
  Check,
  Crosshair,
  Eye,
  MapPin,
  Mountain,
  Navigation,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatHeadingCardinal, formatHour } from '../engine/presets';
import {
  UI_STRINGS,
  translateLandmarkName,
  translateWeatherLabel,
  type AppLocale,
} from '../engine/i18n';
import type { FamousPeakId, LandmarkCheckinRecord } from '../engine/landmarks';
import type { TelemetrySnapshot } from '../engine/types';

interface TopHudProps {
  telemetry: TelemetrySnapshot;
  locale: AppLocale;
  aircraftEnabled: boolean;
  kunEnabled: boolean;
  checkins: Record<string, LandmarkCheckinRecord>;
  paused: boolean;
  soundOn: boolean;
  zenMode: boolean;
  sheetOpen: boolean;
  isLandscape: boolean;
  isCompactLandscape: boolean;
  onTogglePause: () => void;
  onToggleChase: () => void;
  onToggleChaseKun: () => void;
  onToggleTrackLandmark: (id: FamousPeakId | null) => void;
  onCheckinLandmark: (id: FamousPeakId) => void;
  onToggleSound: () => void;
  onOpenSheet: () => void;
  onExitZen: () => void;
}

function formatDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`;
}

export function TopHud({
  telemetry,
  locale,
  aircraftEnabled,
  kunEnabled,
  checkins,
  paused,
  soundOn,
  zenMode,
  sheetOpen,
  isLandscape,
  isCompactLandscape,
  onTogglePause,
  onToggleChase,
  onToggleChaseKun,
  onToggleTrackLandmark,
  onCheckinLandmark,
  onToggleSound,
  onOpenSheet,
  onExitZen,
}: TopHudProps) {
  const t = UI_STRINGS[locale];
  // Generous 44px touch targets on portrait/desktop, 40px on tight landscape
  const orbSize = isCompactLandscape ? 'h-10 w-10' : 'h-11 w-11';
  const hideRightOrbs = false;

  if (zenMode) {
    return (
      <div className="fixed top-0 right-0 z-30 safe-top safe-right p-3 pointer-events-none">
        <button
          type="button"
          onClick={onExitZen}
          aria-label={t.showHudAria}
          className="pointer-events-auto sky-orb h-11 w-11 rounded-full flex items-center justify-center text-white focus-visible:outline-2 focus-visible:outline-sky-300"
        >
          <Eye className="w-5 h-5" />
        </button>
      </div>
    );
  }

  const headingCardinal = formatHeadingCardinal(telemetry.headingDeg);
  const weatherLabelText = translateWeatherLabel(telemetry.weatherLabel, locale);
  const deckSuffix =
    telemetry.weatherMode !== 'clear'
      ? telemetry.aboveCloudDeck
        ? t.aboveClouds
        : t.belowClouds
      : null;

  // Pick a single clean contextual sky/landmark target (never stack two capsules!)
  const kunReady = kunEnabled && telemetry.kunActive;
  const planeReady = aircraftEnabled && telemetry.aircraftActive;
  const landmarkReady = Boolean(telemetry.landmarkId && telemetry.landmarkName);
  const landmarkId = telemetry.landmarkId as FamousPeakId;
  const landmarkDisplayName = landmarkReady
    ? translateLandmarkName(telemetry.landmarkId ?? '', telemetry.landmarkName, locale)
    : '';
  const landmarkChecked = landmarkReady && Boolean(checkins[landmarkId]);

  const focusTarget: 'landmark' | 'kun' | 'aircraft' | null = sheetOpen
    ? null
    : landmarkReady && telemetry.landmarkTracking
      ? 'landmark'
      : kunReady && telemetry.kunChasing
        ? 'kun'
        : planeReady && telemetry.aircraftChasing
          ? 'aircraft'
          : landmarkReady && telemetry.landmarkCanCheckin && !landmarkChecked
            ? 'landmark'
            : kunReady
              ? 'kun'
              : planeReady
                ? 'aircraft'
                : landmarkReady
                  ? 'landmark'
                  : null;

  const isLandmarkTarget = focusTarget === 'landmark';
  const isKunTarget = focusTarget === 'kun';

  const targetDistText = isLandmarkTarget
    ? formatDist(telemetry.landmarkDistanceM)
    : isKunTarget
      ? formatDist(telemetry.kunDistanceM)
      : formatDist(telemetry.aircraftDistanceM);

  const targetVisible = isLandmarkTarget
    ? telemetry.landmarkVisible
    : isKunTarget
      ? telemetry.kunVisible
      : telemetry.aircraftVisible;
  const targetScreenX = isLandmarkTarget
    ? telemetry.landmarkScreenX
    : isKunTarget
      ? telemetry.kunScreenX
      : telemetry.aircraftScreenX;
  const targetScreenY = isLandmarkTarget
    ? telemetry.landmarkScreenY
    : isKunTarget
      ? telemetry.kunScreenY
      : telemetry.aircraftScreenY;
  const targetEdgeAngleDeg = isLandmarkTarget
    ? telemetry.landmarkEdgeAngleDeg
    : isKunTarget
      ? telemetry.kunEdgeAngleDeg
      : telemetry.aircraftEdgeAngleDeg;

  const targetChasing = isLandmarkTarget
    ? telemetry.landmarkTracking
    : isKunTarget
      ? telemetry.kunChasing
      : telemetry.aircraftChasing;
  const targetCaughtUp = isLandmarkTarget
    ? telemetry.landmarkArrived
    : isKunTarget
      ? telemetry.kunCaughtUp
      : telemetry.aircraftCaughtUp;

  const onToggleTarget = isLandmarkTarget
    ? () => onToggleTrackLandmark(landmarkId)
    : isKunTarget
      ? onToggleChaseKun
      : onToggleChase;

  const showOffscreenRadar =
    focusTarget !== null && !targetVisible && (!isLandmarkTarget || telemetry.landmarkTracking);

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-20 safe-top safe-left safe-right flex items-start justify-between gap-3 pointer-events-none ${
          isCompactLandscape ? 'px-3.5 py-2' : 'px-4 py-3'
        }`}
      >
        {/* Left: Feather-light 2-line unboxed flight & natural sky readout */}
        <div className="min-w-0 flex flex-col gap-0.5 sky-text-shadow">
          <div className="flex items-baseline gap-1.5 text-white whitespace-nowrap">
            <span
              className={`font-mono-num font-semibold tracking-tight ${
                isCompactLandscape ? 'text-[15px]' : 'text-[17px] leading-tight'
              }`}
            >
              {Math.round(telemetry.alt).toLocaleString()}
              <span className="text-[11px] font-medium text-white/75 ml-0.5">m</span>
            </span>
            <span aria-hidden="true" className="text-white/40 text-xs">
              ·
            </span>
            <span className="font-mono-num text-xs font-medium text-amber-200/95">
              {formatHour(telemetry.hour)}
            </span>
            <span aria-hidden="true" className="text-white/40 text-xs">
              ·
            </span>
            <span className="font-mono-num text-[11px] font-medium text-white/85">
              {String(Math.round(telemetry.headingDeg)).padStart(3, '0')}°{headingCardinal}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/80 whitespace-nowrap truncate">
            <span>{weatherLabelText}</span>
            {deckSuffix && (
              <>
                <span aria-hidden="true" className="text-white/35">
                  ·
                </span>
                <span className="text-sky-100/85">{deckSuffix}</span>
              </>
            )}
            {paused && (
              <>
                <span aria-hidden="true" className="text-white/35">
                  ·
                </span>
                <span className="text-amber-300 font-semibold">{t.paused}</span>
              </>
            )}
          </div>
        </div>

        {/* Right: Minimal 3-orb action cluster (Pause + Sound + Flight/Settings) */}
        {!hideRightOrbs && (
          <div className="flex items-center gap-2 shrink-0 pointer-events-auto">
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={paused ? t.resumeFlightAria : t.pauseFlightAria}
              title={paused ? t.resumeFlightTitle : t.pauseFlightTitle}
              aria-pressed={paused}
              className={`${orbSize} rounded-full flex items-center justify-center focus-visible:outline-2 focus-visible:outline-sky-300 transition-colors ${
                paused
                  ? 'sky-orb border-amber-300/60 bg-amber-500/30 text-amber-100'
                  : 'sky-orb text-slate-100'
              }`}
            >
              {paused ? (
                <Play className="w-[18px] h-[18px] translate-x-[1px]" />
              ) : (
                <Pause className="w-[18px] h-[18px]" />
              )}
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              aria-label={soundOn ? t.muteSoundAria : t.enableSoundAria}
              aria-pressed={soundOn}
              className={`${orbSize} rounded-full flex items-center justify-center focus-visible:outline-2 focus-visible:outline-sky-300 ${
                soundOn ? 'sky-orb sky-orb-active text-white' : 'sky-orb text-slate-100'
              }`}
            >
              {soundOn ? <Volume2 className="w-[18px] h-[18px]" /> : <VolumeX className="w-[18px] h-[18px]" />}
            </button>

            <button
              type="button"
              onClick={onOpenSheet}
              aria-label={t.openSettingsAria}
              aria-expanded={sheetOpen}
              className={`${orbSize} rounded-full flex items-center justify-center focus-visible:outline-2 focus-visible:outline-sky-300 ${
                sheetOpen ? 'sky-orb sky-orb-active text-white' : 'sky-orb text-slate-100'
              }`}
            >
              <SlidersHorizontal className="w-[18px] h-[18px]" />
            </button>
          </div>
        )}
      </header>

      {/* Single Contextual Center Capsule: Famous Cloud-Sea Peak (Track + Check-In) OR Sky Kun OR Aircraft */}
      {focusTarget === 'landmark' ? (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-20 safe-top h-10 pl-3.5 pr-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
            isLandscape ? (isCompactLandscape ? 'top-2' : 'top-3') : 'top-[68px]'
          } sky-capsule text-white`}
        >
          <Mountain className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span className="text-amber-50">{landmarkDisplayName}</span>
          <span aria-hidden="true" className="text-white/40">
            ·
          </span>
          <span className="font-mono-num text-[11px] text-white/90">{targetDistText}</span>

          <button
            type="button"
            onClick={onToggleTarget}
            aria-pressed={telemetry.landmarkTracking}
            aria-label={
              telemetry.landmarkTracking
                ? t.landmarkStopTrackAria(landmarkDisplayName)
                : t.landmarkStartTrackAria(landmarkDisplayName)
            }
            className={`ml-1 h-7 px-2.5 rounded-full text-[11px] font-semibold transition-colors active:scale-95 focus-visible:outline-2 focus-visible:outline-sky-300 ${
              telemetry.landmarkTracking
                ? 'bg-sky-500/80 text-white'
                : 'bg-white/12 hover:bg-white/20 text-sky-100'
            }`}
          >
            {telemetry.landmarkTracking
              ? telemetry.landmarkArrived
                ? t.landmarkOrbiting
                : t.landmarkTracking
              : t.landmarkTrack}
          </button>

          {telemetry.landmarkCanCheckin &&
            (landmarkChecked ? (
              <span
                data-testid="landmark-checked-badge"
                className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-emerald-500/25 text-emerald-200 flex items-center gap-1"
              >
                <Check className="w-3 h-3 shrink-0" />
                <span>{t.landmarkVisited}</span>
              </span>
            ) : (
              <button
                type="button"
                data-testid="landmark-checkin-btn"
                onClick={() => onCheckinLandmark(landmarkId)}
                aria-label={t.landmarkCheckinAria(landmarkDisplayName)}
                className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-amber-400 text-slate-950 hover:bg-amber-300 flex items-center gap-1 active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-amber-200"
              >
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{t.landmarkCheckin}</span>
              </button>
            ))}
        </div>
      ) : (
        focusTarget && (
          <button
            type="button"
            onClick={onToggleTarget}
            aria-pressed={targetChasing}
            aria-label={
              isKunTarget
                ? targetChasing
                  ? t.kunStopEscortAria
                  : t.kunStartEscortAria
                : targetChasing
                  ? t.aircraftStopChaseAria
                  : t.aircraftStartChaseAria
            }
            className={`fixed left-1/2 -translate-x-1/2 z-20 safe-top h-10 px-4 rounded-full text-xs font-semibold flex items-center gap-2 whitespace-nowrap active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-sky-300 ${
              isLandscape ? (isCompactLandscape ? 'top-2' : 'top-3') : 'top-[68px]'
            } ${
              targetChasing
                ? 'sky-cta-btn text-white shadow-lg shadow-sky-500/25'
                : 'sky-capsule text-white'
            }`}
          >
            {isKunTarget ? (
              <Sparkles
                className={`w-3.5 h-3.5 shrink-0 ${targetChasing ? 'text-white' : 'text-cyan-300'}`}
              />
            ) : (
              <Crosshair
                className={`w-3.5 h-3.5 shrink-0 ${targetChasing ? 'text-white' : 'text-sky-300'}`}
              />
            )}
            <span className={isKunTarget ? 'text-cyan-100' : 'font-mono-num text-sky-100'}>
              {isKunTarget ? t.kunName : telemetry.aircraftCallsign}
            </span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span className="font-mono-num text-[11px] text-white/90">{targetDistText}</span>
            <span
              className={`ml-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                targetChasing
                  ? 'bg-white/20 text-white'
                  : isKunTarget
                    ? 'bg-cyan-400/25 text-cyan-100'
                    : 'bg-sky-400/25 text-sky-100'
              }`}
            >
              {isKunTarget
                ? targetChasing
                  ? targetCaughtUp
                    ? t.kunEscorting
                    : t.kunApproaching
                  : t.kunApproach
                : targetChasing
                  ? targetCaughtUp
                    ? t.aircraftEscorting
                    : t.aircraftChasing
                  : t.aircraftChase}
            </span>
          </button>
        )
      )}

      {/* Off-Screen Directional Radar Pointer (tap to auto-turn toward tracked Peak, Sky Kun, or Aircraft) */}
      {showOffscreenRadar && (
        <button
          type="button"
          onClick={onToggleTarget}
          aria-label={t.radarBearingAria(
            isLandmarkTarget ? landmarkDisplayName : isKunTarget ? t.kunName : t.aircraftName,
            targetDistText,
          )}
          style={{
            left: `${(targetScreenX * 100).toFixed(1)}%`,
            top: `${(targetScreenY * 100).toFixed(1)}%`,
          }}
          className="fixed -translate-x-1/2 -translate-y-1/2 z-20 sky-capsule h-9 px-3 rounded-full flex items-center gap-1.5 text-[11px] font-semibold text-sky-100 active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-sky-300"
        >
          <Navigation
            className={`w-3.5 h-3.5 shrink-0 ${
              isLandmarkTarget
                ? 'text-amber-300'
                : isKunTarget
                  ? 'text-cyan-300'
                  : 'text-sky-300'
            }`}
            style={{ transform: `rotate(${Math.round(targetEdgeAngleDeg + 45)}deg)` }}
          />
          <span className="font-mono-num">{targetDistText}</span>
        </button>
      )}
    </>
  );
}
