'use client';

import { Moon, Sun } from 'lucide-react';
import { type ReactElement, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';

import { type StaffLocale, staffMessage } from './messages';

const preferenceEvent = 'restro:preferences';
const themeKey = 'restro-theme';

function subscribe(change: () => void): () => void {
  window.addEventListener('storage', change);
  window.addEventListener(preferenceEvent, change);
  return () => {
    window.removeEventListener('storage', change);
    window.removeEventListener(preferenceEvent, change);
  };
}

function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('dark');
}

function getLocale(): StaffLocale {
  const locale = document.documentElement.lang;
  return locale === 'es' || locale === 'fr' ? locale : 'en';
}

function saveThemePreference(theme: 'light' | 'dark'): void {
  try {
    window.localStorage.setItem(themeKey, theme);
  } catch {
    // Keep the preference for the current page when storage is unavailable.
  }
  window.dispatchEvent(new Event(preferenceEvent));
}

export function useStaffLanguage(): (message: string) => string {
  const locale = useSyncExternalStore(subscribe, getLocale, () => 'en' as const);
  return (message) => staffMessage(locale, message);
}

export default function StaffPreferences(): ReactElement {
  const isDark = useSyncExternalStore(subscribe, isDarkTheme, () => false);
  const t = useStaffLanguage();
  const ThemeIcon = isDark ? Moon : Sun;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      role="switch"
      aria-label={t('Dark mode')}
      aria-checked={isDark}
      // Icon only on phones (the switch keeps its aria-label), so the header has room for page tabs.
      className="cursor-pointer justify-start gap-1.5 border-slate-200 bg-white pr-1 pl-1 text-xs text-slate-900 shadow-xs hover:bg-slate-100 hover:text-slate-900 sm:min-w-[4.75rem] sm:pr-2 dark:hover:bg-slate-100"
      onClick={() => {
        const root = document.documentElement;
        const nextIsDark = !isDarkTheme();
        const theme = nextIsDark ? 'dark' : 'light';
        root.dataset.restroTheme = theme;
        root.classList.toggle('dark', nextIsDark);
        saveThemePreference(theme);
      }}
    >
      <span className="grid size-6 place-items-center rounded-md bg-slate-100">
        <ThemeIcon className="size-3.5" aria-hidden />
      </span>
      <span className="hidden sm:inline">{t(isDark ? 'Dark' : 'Light')}</span>
    </Button>
  );
}
