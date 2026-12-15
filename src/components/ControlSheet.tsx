import { useRef } from 'react';
import { EyeOff, Globe, Sparkles, X } from 'lucide-react';
import { UI_STRINGS, type AppLocale } from '../engine/i18n';
import type { QualityTier } from '../engine/types';

interface ControlSheetProps {
  open: boolean;
  isLandscape: boolean;
  locale: AppLocale;
  quality: QualityTier;
  hideCreatures: boolean;
  onClose: () => void;
  onLocaleChange: (locale: AppLocale) => void;
  onQualityChange: (q: QualityTier) => void;
  onToggleHideCreatures: () => void;
}

const QUALITY_IDS: QualityTier[] = ['auto', 'high', 'medium', 'low'];

const LOCALE_OPTIONS: { id: AppLocale; label: string }[] = [
  { id: 'zh', label: '中文' },
  { id: 'en', label: 'English' },
];

export function ControlSheet({
  open,
  isLandscape,
  locale,
  quality,
  hideCreatures,
  onClose,
  onLocaleChange,
  onQualityChange,
  onToggleHideCreatures,
}: ControlSheetProps) {
  const dragStartY = useRef<number | null>(null);

  if (!open) return null;

  const t = UI_STRINGS[locale];
  const containerClass = isLandscape
    ? 'fixed top-16 right-4 z-30 w-[300px] max-w-[calc(100vw-32px)] rounded-[24px] sky-sheet flex flex-col overflow-hidden safe-top safe-right'
    : 'fixed left-0 right-0 bottom-0 z-30 rounded-t-[28px] sky-sheet flex flex-col overflow-hidden safe-bottom';

  return (
    <aside className={containerClass} role="dialog" aria-label={t.settingsTitle}>
      {!isLandscape && (
        <div
          className="pt-2.5 pb-1 flex justify-center cursor-grab touch-none shrink-0"
          onPointerDown={(e) => {
            dragStartY.current = e.clientY;
          }}
          onPointerUp={(e) => {
            if (dragStartY.current !== null && e.clientY - dragStartY.current > 44) {
              onClose();
            }
            dragStartY.current = null;
          }}
        >
          <div className="w-10 h-1 rounded-full bg-white/25" />
        </div>
      )}

      {/* Minimal Header */}
      <div className="px-4 pt-3 pb-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-sm font-semibold text-white tracking-tight">{t.settingsTitle}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.closeSettingsAria}
          className="h-9 w-9 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 active:scale-95 transition-all shrink-0 focus-visible:outline-2 focus-visible:outline-sky-300"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Minimal Settings Body: Render Quality + Language + Hide Creatures */}
      <div className="px-4 py-4 space-y-4 text-white">
        {/* Render Quality */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">{t.renderQualityLabel}</span>
            <span className="text-[11px] text-slate-400">{t.qualityLabels[quality]}</span>
          </div>
          <div className="grid grid-cols-4 gap-2" role="group" aria-label={t.renderQualityLabel}>
            {QUALITY_IDS.map((qId) => {
              const active = quality === qId;
              return (
                <button
                  key={qId}
                  type="button"
                  onClick={() => onQualityChange(qId)}
                  aria-pressed={active}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap transition-all active:scale-95 focus-visible:outline-2 focus-visible:outline-sky-300 ${
                    active ? 'sky-cta-btn text-white' : 'sky-card-btn text-slate-300'
                  }`}
                >
                  {t.qualityLabels[qId]}
                </button>
              );
            })}
          </div>
        </section>

        {/* Language Switcher */}
        <section className="pt-3.5 border-t border-white/10 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-sky-300/85" />
              <span>{t.languageLabel}</span>
            </span>
            <span className="text-[11px] text-slate-400">
              {locale === 'en' ? 'English' : '简体中文'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label={t.languageLabel}>
            {LOCALE_OPTIONS.map((opt) => {
              const active = locale === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`lang-btn-${opt.id}`}
                  onClick={() => onLocaleChange(opt.id)}
                  aria-pressed={active}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap transition-all active:scale-95 focus-visible:outline-2 focus-visible:outline-sky-300 ${
                    active ? 'sky-cta-btn text-white' : 'sky-card-btn text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Hide Creatures Switch */}
        <section className="pt-3.5 border-t border-white/10">
          <button
            type="button"
            role="switch"
            aria-checked={hideCreatures}
            onClick={onToggleHideCreatures}
            className="w-full min-h-[52px] px-3 py-2 rounded-2xl sky-card-btn flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-sky-300"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                  hideCreatures
                    ? 'bg-white/10 text-slate-400'
                    : 'bg-cyan-400/15 text-cyan-300'
                }`}
              >
                {hideCreatures ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">{t.hideCreaturesLabel}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {hideCreatures ? t.hideCreaturesOnDesc : t.hideCreaturesOffDesc}
                </div>
              </div>
            </div>

            <span
              aria-hidden="true"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                hideCreatures ? 'bg-sky-500' : 'bg-white/20'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                  hideCreatures ? 'translate-x-[22px]' : 'translate-x-[3px]'
                }`}
              />
            </span>
          </button>
        </section>
      </div>
    </aside>
  );
}
