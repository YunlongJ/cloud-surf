import type { FamousPeakId } from './landmarks';
import type { QualityTier } from './types';

export type AppLocale = 'zh' | 'en';

export const LOCALE_STORAGE_KEY = 'cloud_surfing_locale_v1';

export interface UiStrings {
  docTitle: string;
  renderErrorTitle: string;
  renderInitErrorFallback: string;
  levelHorizonLabel: string;
  levelHorizonAria: string;
  showHudAria: string;
  aboveClouds: string;
  belowClouds: string;
  paused: string;
  resumeFlightAria: string;
  pauseFlightAria: string;
  resumeFlightTitle: string;
  pauseFlightTitle: string;
  muteSoundAria: string;
  enableSoundAria: string;
  openSettingsAria: string;
  settingsTitle: string;
  closeSettingsAria: string;
  languageLabel: string;
  renderQualityLabel: string;
  qualityLabels: Record<QualityTier, string>;
  hideCreaturesLabel: string;
  hideCreaturesOnDesc: string;
  hideCreaturesOffDesc: string;
  landmarkOrbiting: string;
  landmarkTracking: string;
  landmarkTrack: string;
  landmarkVisited: string;
  landmarkCheckin: string;
  landmarkStopTrackAria: (name: string) => string;
  landmarkStartTrackAria: (name: string) => string;
  landmarkCheckinAria: (name: string) => string;
  kunName: string;
  kunEscorting: string;
  kunApproaching: string;
  kunApproach: string;
  kunStopEscortAria: string;
  kunStartEscortAria: string;
  aircraftName: string;
  aircraftEscorting: string;
  aircraftChasing: string;
  aircraftChase: string;
  aircraftStopChaseAria: string;
  aircraftStartChaseAria: string;
  radarBearingAria: (targetName: string, distText: string) => string;
  touchStickAria: string;
  touchThrottleAria: string;
}

export const UI_STRINGS: Record<AppLocale, UiStrings> = {
  zh: {
    docTitle: '云海冲浪 · Cloud Surfing',
    renderErrorTitle: '云海冲浪 · 渲染提示',
    renderInitErrorFallback: '初始化 WebGL2 云海渲染失败',
    levelHorizonLabel: '回正视角',
    levelHorizonAria: '回正水平视角',
    showHudAria: '显示界面',
    aboveClouds: '云顶之上',
    belowClouds: '云层之下',
    paused: '已暂停',
    resumeFlightAria: '继续飞行',
    pauseFlightAria: '暂停画面',
    resumeFlightTitle: '继续飞行 (空格)',
    pauseFlightTitle: '暂停画面 (空格)',
    muteSoundAria: '关闭风雷声',
    enableSoundAria: '开启风雷声',
    openSettingsAria: '打开设置',
    settingsTitle: '设置',
    closeSettingsAria: '关闭设置',
    languageLabel: '语言',
    renderQualityLabel: '渲染画质',
    qualityLabels: {
      auto: '自动',
      high: '高',
      medium: '中',
      low: '低',
    },
    hideCreaturesLabel: '隐藏生物',
    hideCreaturesOnDesc: '已隐藏云海中的神秘生物',
    hideCreaturesOffDesc: '保留云海神秘生物自然偶遇',
    landmarkOrbiting: '环峰中',
    landmarkTracking: '追踪中',
    landmarkTrack: '追踪',
    landmarkVisited: '已打卡',
    landmarkCheckin: '打卡',
    landmarkStopTrackAria: (name) => `取消追踪${name}`,
    landmarkStartTrackAria: (name) => `自动追踪${name}`,
    landmarkCheckinAria: (name) => `打卡${name}`,
    kunName: '沧溟巨鲲',
    kunEscorting: '伴游中',
    kunApproaching: '飞近中',
    kunApproach: '飞近',
    kunStopEscortAria: '取消伴游巨鲲',
    kunStartEscortAria: '飞近沧溟巨鲲伴游',
    aircraftName: '飞机',
    aircraftEscorting: '伴飞中',
    aircraftChasing: '追击中',
    aircraftChase: '追击',
    aircraftStopChaseAria: '取消追击飞机',
    aircraftStartChaseAria: '追击并伴飞当前飞机',
    radarBearingAria: (targetName, distText) => `${targetName}方位 ${distText}`,
    touchStickAria: '飞行方向与俯仰摇杆',
    touchThrottleAria: '战机推力油门',
  },
  en: {
    docTitle: 'Cloud Surfing · Volumetric Sky',
    renderErrorTitle: 'Cloud Surfing · Render Notice',
    renderInitErrorFallback: 'Failed to initialize WebGL2 volumetric cloud renderer.',
    levelHorizonLabel: 'Level View',
    levelHorizonAria: 'Level horizon view',
    showHudAria: 'Show HUD',
    aboveClouds: 'Above Clouds',
    belowClouds: 'Below Clouds',
    paused: 'Paused',
    resumeFlightAria: 'Resume flight',
    pauseFlightAria: 'Pause flight',
    resumeFlightTitle: 'Resume flight (Space)',
    pauseFlightTitle: 'Pause flight (Space)',
    muteSoundAria: 'Mute ambience',
    enableSoundAria: 'Enable ambience',
    openSettingsAria: 'Open settings',
    settingsTitle: 'Settings',
    closeSettingsAria: 'Close settings',
    languageLabel: 'Language',
    renderQualityLabel: 'Render Quality',
    qualityLabels: {
      auto: 'Auto',
      high: 'High',
      medium: 'Med',
      low: 'Low',
    },
    hideCreaturesLabel: 'Hide Creatures',
    hideCreaturesOnDesc: 'Sky creatures hidden',
    hideCreaturesOffDesc: 'Show mythic sky creatures',
    landmarkOrbiting: 'Orbiting',
    landmarkTracking: 'Tracking',
    landmarkTrack: 'Track',
    landmarkVisited: 'Visited',
    landmarkCheckin: 'Check In',
    landmarkStopTrackAria: (name) => `Stop tracking ${name}`,
    landmarkStartTrackAria: (name) => `Track ${name}`,
    landmarkCheckinAria: (name) => `Check in at ${name}`,
    kunName: 'Sky Kun',
    kunEscorting: 'Escorting',
    kunApproaching: 'Approaching',
    kunApproach: 'Approach',
    kunStopEscortAria: 'Stop escorting Sky Kun',
    kunStartEscortAria: 'Approach and escort Sky Kun',
    aircraftName: 'Aircraft',
    aircraftEscorting: 'Escorting',
    aircraftChasing: 'Intercepting',
    aircraftChase: 'Intercept',
    aircraftStopChaseAria: 'Stop intercepting aircraft',
    aircraftStartChaseAria: 'Intercept and escort aircraft',
    radarBearingAria: (targetName, distText) => `${targetName} bearing ${distText}`,
    touchStickAria: 'Flight attitude joystick',
    touchThrottleAria: 'Flight throttle',
  },
};

const WEATHER_LABEL_EN: Record<string, string> = {
  晴空积云: 'Fair Cumulus',
  层积云海: 'Stratocumulus Sea',
  高积波云: 'Altocumulus Waves',
  晴空卷云: 'High Cirrus',
  阴云厚层: 'Overcast Deck',
  雷暴对流: 'Thunderstorm',
};

const LANDMARK_NAME_EN: Record<FamousPeakId, string> = {
  fuji: 'Mt. Fuji',
  matterhorn: 'Matterhorn',
  everest: 'Mt. Everest',
  huangshan: 'Huangshan',
  meili: 'Meili Snow Mtn',
};

const ENGINE_ERROR_EN: Record<string, string> = {
  '您的浏览器暂不支持 WebGL2 体积云渲染':
    'Your browser does not support WebGL2 volumetric cloud rendering.',
  'WebGL 渲染上下文已暂停，正在恢复…':
    'WebGL rendering context paused, recovering…',
};

export function translateWeatherLabel(rawLabel: string, locale: AppLocale): string {
  if (locale === 'zh') return rawLabel;
  return WEATHER_LABEL_EN[rawLabel] ?? rawLabel;
}

export function translateLandmarkName(
  id: string,
  fallbackZh: string,
  locale: AppLocale,
): string {
  if (locale === 'zh') return fallbackZh;
  return LANDMARK_NAME_EN[id as FamousPeakId] ?? fallbackZh;
}

export function translateEngineError(rawMsg: string, locale: AppLocale): string {
  if (locale === 'zh') return rawMsg;
  return ENGINE_ERROR_EN[rawMsg] ?? rawMsg;
}

export function normalizeLocale(input?: string | null): AppLocale | null {
  if (!input) return null;
  const lower = input.trim().toLowerCase().replace(/_/g, '-');
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'zh' || lower.startsWith('zh-')) return 'zh';
  return null;
}

/**
 * Automatically detects the best app locale ('zh' | 'en') from the browser's
 * language preference list (`navigator.languages` / `navigator.language`).
 * - Matches the highest-priority Chinese (`zh*`) or English (`en*`) tag.
 * - Non-Chinese browser locales (e.g. `fr-FR`, `ja-JP`, `de-DE`) automatically default to `'en'`.
 * - Returns `null` when no browser language info is available.
 */
export function detectBrowserLocale(
  browserLangs?: readonly string[] | string | null,
): AppLocale | null {
  if (!browserLangs) return null;
  const list = typeof browserLangs === 'string' ? [browserLangs] : browserLangs;
  let sawAnyValidTag = false;
  for (const raw of list) {
    if (!raw || !raw.trim()) continue;
    sawAnyValidTag = true;
    const matched = normalizeLocale(raw);
    if (matched) return matched;
  }
  return sawAnyValidTag ? 'en' : null;
}

export function resolveInitialLocale(
  queryLang?: string | null,
  storedLang?: string | null,
  browserLangs?: readonly string[] | string | null,
): AppLocale {
  return (
    normalizeLocale(queryLang) ??
    normalizeLocale(storedLang) ??
    detectBrowserLocale(browserLangs) ??
    'zh'
  );
}

export function getStoredLocale(): AppLocale | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function getBrowserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return navigator.language ? [navigator.language] : [];
}

export function loadLocale(): AppLocale {
  if (typeof window === 'undefined') return 'zh';
  let queryLang: string | null = null;
  try {
    queryLang = new URLSearchParams(window.location.search).get('lang');
  } catch {
    // Ignore URL parse errors
  }
  const storedLang = getStoredLocale();
  return resolveInitialLocale(queryLang, storedLang, getBrowserLanguages());
}

export function saveLocale(locale: AppLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage write errors in restricted iframes
  }
}
