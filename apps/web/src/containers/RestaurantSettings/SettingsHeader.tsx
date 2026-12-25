'use client';

import { createContext, type ReactElement, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** The element in the Settings app header that a settings page's actions render into. */
export const SettingsHeaderActionsContext = createContext<HTMLElement | null>(null);

/**
 * Puts a settings page's actions (for example "Add table") in the Settings app header, next to the
 * title the layout renders. The layout owns the one PageHeader, so pages contribute through here.
 */
export function SettingsHeaderActions({ children }: { children: ReactNode }): ReactElement | null {
  const target = useContext(SettingsHeaderActionsContext);
  return target ? createPortal(children, target) : null;
}
