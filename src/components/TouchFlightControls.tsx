import { useRef, useState } from 'react';
import {
  MAX_FIGHTER_SPEED_MS,
  MIL_POWER_SPEED_MS,
  clamp,
  sliderToSpeed,
  speedToSlider,
} from '../engine/presets';

import { UI_STRINGS, type AppLocale } from '../engine/i18n';

interface TouchFlightControlsProps {
  visible: boolean;
  locale: AppLocale;
  hideRightControls: boolean;
  isCompactLandscape: boolean;
  speedMs: number;
  onStickChange: (x: number, y: number, active: boolean) => void;
  onSpeedChange: (speedMs: number) => void;
}

export function TouchFlightControls({
  visible,
  locale,
  hideRightControls,
  isCompactLandscape,
  speedMs,
  onStickChange,
  onSpeedChange,
}: TouchFlightControlsProps) {
  const t = UI_STRINGS[locale];
  const stickRadius = isCompactLandscape ? 36 : 44;
  const throttleHeight = isCompactLandscape ? 88 : 116;

  const stickPtrId = useRef<number | null>(null);
  const stickCenter = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stickActive, setStickActive] = useState(false);

  const throttlePtrId = useRef<number | null>(null);
  const throttleTrackRef = useRef<HTMLDivElement | null>(null);
  const [throttleActive, setThrottleActive] = useState(false);
  const [dragThrottleNorm, setDragThrottleNorm] = useState<number | null>(null);

  if (!visible) return null;

  const handleStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (stickPtrId.current !== null) return;
    stickPtrId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    stickCenter.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    setStickActive(true);
    updateStick(e.clientX, e.clientY);
  };

  const updateStick = (clientX: number, clientY: number) => {
    let dx = clientX - stickCenter.current.x;
    let dy = clientY - stickCenter.current.y;
    const len = Math.hypot(dx, dy);
    if (len > stickRadius) {
      dx = (dx / len) * stickRadius;
      dy = (dy / len) * stickRadius;
    }
    setKnobOffset({ x: dx, y: dy });
    const shape = (v: number) => {
      const a = Math.max(0, Math.abs(v) - 0.08) / 0.92;
      return Math.sign(v) * a * a * (1.6 - 0.6 * a);
    };
    onStickChange(shape(dx / stickRadius), shape(dy / stickRadius), true);
  };

  const handleStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPtrId.current) return;
    e.stopPropagation();
    updateStick(e.clientX, e.clientY);
  };

  const handleStickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPtrId.current) return;
    stickPtrId.current = null;
    setStickActive(false);
    setKnobOffset({ x: 0, y: 0 });
    onStickChange(0, 0, false);
  };

  const updateThrottle = (clientY: number) => {
    const track = throttleTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const norm = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    setDragThrottleNorm(norm);
    onSpeedChange(sliderToSpeed(norm));
  };

  const handleThrottleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (throttlePtrId.current !== null) return;
    throttlePtrId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setThrottleActive(true);
    updateThrottle(e.clientY);
  };

  const handleThrottleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== throttlePtrId.current) return;
    e.stopPropagation();
    updateThrottle(e.clientY);
  };

  const handleThrottleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== throttlePtrId.current) return;
    throttlePtrId.current = null;
    setThrottleActive(false);
    setDragThrottleNorm(null);
  };

  const liveNorm = clamp(speedToSlider(speedMs), 0, 1);
  const knobNorm = dragThrottleNorm ?? liveNorm;
  const milDetentNorm = speedToSlider(MIL_POWER_SPEED_MS);
  const knobTopPx = (1 - knobNorm) * throttleHeight;
  const milDetentTopPx = (1 - milDetentNorm) * throttleHeight;
  const inAfterburner = speedMs > MIL_POWER_SPEED_MS || (dragThrottleNorm !== null && dragThrottleNorm > milDetentNorm);
  const maxKmh = Math.round(MAX_FIGHTER_SPEED_MS * 3.6);

  return (
    <>
      {/* Left Thumb: Sculpted Gimbal Attitude Joystick tucked cleanly in lower-left corner */}
      <div
        className={`fixed left-0 z-10 safe-left safe-bottom touch-none ${
          isCompactLandscape ? 'bottom-3 pl-3.5' : 'bottom-6 pl-4'
        }`}
      >
        <div
          role="application"
          aria-label={t.touchStickAria}
          onPointerDown={handleStickDown}
          onPointerMove={handleStickMove}
          onPointerUp={handleStickUp}
          onPointerCancel={handleStickUp}
          style={{ width: stickRadius * 2, height: stickRadius * 2 }}
          className={`relative rounded-full touch-none flex items-center justify-center transition-all duration-150 ${
            stickActive
              ? 'border border-sky-300/75 bg-[#0b1526]/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_0_24px_rgba(56,189,248,0.28)]'
              : 'border border-white/24 bg-[#0a1220]/38 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_8px_20px_rgba(2,6,16,0.32)]'
          }`}
        >
          <div className="pointer-events-none absolute inset-2.5 rounded-full border border-white/10" />
          <div className="pointer-events-none absolute top-1.5 w-0.5 h-1.5 rounded-full bg-white/45" />
          <div className="pointer-events-none absolute bottom-1.5 w-0.5 h-1.5 rounded-full bg-white/45" />
          <div className="pointer-events-none absolute left-1.5 w-1.5 h-0.5 rounded-full bg-white/45" />
          <div className="pointer-events-none absolute right-1.5 w-1.5 h-0.5 rounded-full bg-white/45" />

          <div
            style={{
              transform: `translate3d(${knobOffset.x}px, ${knobOffset.y}px, 0)`,
            }}
            className={`pointer-events-none w-9 h-9 rounded-full border transition-colors ${
              stickActive
                ? 'border-sky-200 bg-gradient-to-b from-sky-300/85 to-sky-500/75 shadow-[0_4px_14px_rgba(56,189,248,0.5)]'
                : 'border-white/75 bg-gradient-to-b from-white/35 to-white/12 shadow-[inset_0_1px_0_rgba(255,255,255,0.5),0_4px_12px_rgba(0,0,0,0.45)]'
            }`}
          />
        </div>
      </div>

      {/* Right Thumb: Fighter-Jet Quadrant Vertical Throttle (MIL power + AB Afterburner detent) */}
      {!hideRightControls && (
        <div
          className={`fixed right-0 z-10 safe-right safe-bottom flex flex-col items-center gap-1 touch-none ${
            isCompactLandscape ? 'bottom-3 pr-3.5' : 'bottom-6 pr-4'
          }`}
        >
          <span
            className={`font-mono-num text-[10px] font-semibold sky-text-shadow transition-colors ${
              inAfterburner
                ? 'text-amber-300'
                : throttleActive
                  ? 'text-sky-300'
                  : 'text-white/85'
            }`}
          >
            {Math.round(speedMs * 3.6)}
          </span>
          <div
            ref={throttleTrackRef}
            role="slider"
            aria-label={t.touchThrottleAria}
            aria-valuemin={0}
            aria-valuemax={maxKmh}
            aria-valuenow={Math.round(speedMs * 3.6)}
            tabIndex={0}
            onPointerDown={handleThrottleDown}
            onPointerMove={handleThrottleMove}
            onPointerUp={handleThrottleUp}
            onPointerCancel={handleThrottleUp}
            style={{ height: throttleHeight }}
            className="relative w-11 flex items-center justify-center touch-none cursor-ns-resize"
          >
            <div className="w-2 h-full rounded-full bg-[#091120]/60 border border-white/20 shadow-[inset_0_2px_6px_rgba(0,0,0,0.5)] overflow-hidden flex flex-col justify-end">
              <div
                style={{ height: `${liveNorm * 100}%` }}
                className={`w-full rounded-full transition-colors ${
                  inAfterburner
                    ? 'bg-gradient-to-t from-sky-400 via-amber-400 to-orange-400'
                    : 'bg-gradient-to-t from-sky-500 to-sky-300'
                }`}
              />
            </div>
            {/* Military Power / Afterburner detent tick */}
            <div
              style={{ top: milDetentTopPx }}
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-px bg-amber-300/70"
            />
            <div
              style={{ top: knobTopPx }}
              className={`pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-5 rounded-full border shadow-lg flex items-center justify-center transition-colors ${
                inAfterburner
                  ? 'border-amber-200 bg-gradient-to-b from-amber-500 to-orange-600 shadow-[0_0_12px_rgba(251,146,60,0.55)]'
                  : throttleActive
                    ? 'border-sky-200 bg-sky-500'
                    : 'border-white/85 bg-gradient-to-b from-[#1e2c46] to-[#0d1526]'
              }`}
            >
              <div className="w-3.5 h-0.5 bg-white/90 rounded-full" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
