import { readStored } from './storage';

export const appearances = ['system', 'light', 'dark'] as const;
export type IOSAppearance = typeof appearances[number];
export const appearanceStorageKey = 'luma.appearance';
export const appearanceNames: Record<IOSAppearance, string> = { system: 'System', light: 'Light', dark: 'Dark' };

export function isIOSAppearance(value: unknown): value is IOSAppearance {
  return appearances.some(appearance => appearance === value);
}

export function readIOSAppearance(): IOSAppearance {
  const stored = readStored<unknown>(appearanceStorageKey, 'system');
  return isIOSAppearance(stored) ? stored : 'system';
}

export function applyIOSAppearance(appearance: IOSAppearance, system = window.matchMedia?.('(prefers-color-scheme: dark)')) {
  const dark = appearance === 'dark' || (appearance === 'system' && system?.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#fafafa');
}
