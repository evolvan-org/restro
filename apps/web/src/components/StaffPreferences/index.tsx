'use client';

import { useSyncExternalStore } from 'react';

import { type StaffLocale, staffMessage } from './messages';

const preferenceEvent = 'restro:preferences';

function subscribe(change: () => void): () => void {
  window.addEventListener('storage', change);
  window.addEventListener(preferenceEvent, change);
  return () => {
    window.removeEventListener('storage', change);
    window.removeEventListener(preferenceEvent, change);
  };
}

function getLocale(): StaffLocale {
  const locale = document.documentElement.lang;
  return locale === 'es' || locale === 'fr' ? locale : 'en';
}

export function useStaffLanguage(): (message: string) => string {
  const locale = useSyncExternalStore(subscribe, getLocale, () => 'en' as const);
  return (message) => staffMessage(locale, message);
}
