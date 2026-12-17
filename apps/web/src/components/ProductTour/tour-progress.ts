import type { TourSection } from './tour-stops';

/** Where a user left the tour, so they can pick it up again (per user, on this device). */
export type TourProgress = {
  /** The sections that tour covered; null = the full tour. */
  sections: TourSection[] | null;
  stopId: string;
  step: number;
  total: number;
};

const progressKey = (userId: string): string => `rms-tour-progress:${userId}`;
const laterKey = (userId: string): string => `rms-tour-later:${userId}`;

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode): resuming just isn't offered.
  }
}

const local = (): Storage => window.localStorage;
const session = (): Storage => window.sessionStorage;

export function readTourProgress(userId: string): TourProgress | null {
  const raw = read(local, progressKey(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TourProgress>;
    return typeof parsed.stopId === 'string' &&
      typeof parsed.step === 'number' &&
      typeof parsed.total === 'number'
      ? {
          sections: Array.isArray(parsed.sections) ? parsed.sections : null,
          stopId: parsed.stopId,
          step: parsed.step,
          total: parsed.total,
        }
      : null;
  } catch {
    return null;
  }
}

export function saveTourProgress(userId: string, progress: TourProgress): void {
  write(local, progressKey(userId), JSON.stringify(progress));
}

export function clearTourProgress(userId: string): void {
  write(local, progressKey(userId), null);
}

/** "Later" on the welcome screen holds it back for the rest of this browser session. */
export function isTourPostponed(userId: string): boolean {
  return read(session, laterKey(userId)) === '1';
}

export function postponeTour(userId: string): void {
  write(session, laterKey(userId), '1');
}
