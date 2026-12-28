'use client';

import type { DispatchOrder } from '@rms/api-contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { assignColumns } from './mapper';

const SECTIONS_STORAGE_KEY = 'rms-dispatch-sections';

function readStoredSections(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(SECTIONS_STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    // Storage unavailable or unreadable: show every section.
    return [];
  }
}

/** The dining sections this device shows; none picked means all. Storage access is best-effort. */
export function useSectionFilter(sections: readonly { id: string }[]): {
  selected: string[];
  toggle: (id: string) => void;
  clear: () => void;
} {
  const [stored, setStored] = useState<string[]>([]);
  useEffect(() => setStored(readStoredSections()), []);

  // A deleted section must not leave the screen filtered to nothing.
  const selected = useMemo(
    () => stored.filter((id) => sections.some((section) => section.id === id)),
    [stored, sections],
  );
  const save = useCallback((ids: string[]) => {
    setStored(ids);
    try {
      window.localStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Not persisted; the filter still works for this session.
    }
  }, []);

  return {
    selected,
    toggle: (id) =>
      save(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]),
    clear: () => save([]),
  };
}

const COLUMN_WIDTH = 232;
const PHONE_COLUMN_WIDTH = 168;
const PHONE_QUERY = '(max-width: 720px)';
const COLUMN_GAP = 12;

/** How many slip columns fit; attach the returned ref to the element that holds them. */
export function useColumnCount(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(1);

  useEffect(() => {
    if (!node) return;
    const measure = (): void => {
      const width = window.matchMedia(PHONE_QUERY).matches ? PHONE_COLUMN_WIDTH : COLUMN_WIDTH;
      setCount(Math.max(1, Math.floor((node.clientWidth + COLUMN_GAP) / width)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  return [setNode, count];
}

/** The slips by column. Slips keep their column until the column count or section filter changes. */
export function useSlipColumns(
  orders: readonly DispatchOrder[],
  columnCount: number,
  filterKey: string,
): DispatchOrder[][] {
  const layoutKey = `${columnCount}|${filterKey}`;
  const layout = useRef<{ key: string; columns: ReadonlyMap<string, number> }>({
    key: layoutKey,
    columns: new Map(),
  });
  const columns = assignColumns(
    layout.current.key === layoutKey ? layout.current.columns : new Map<string, number>(),
    orders,
    columnCount,
  );
  useEffect(() => {
    layout.current = { key: layoutKey, columns };
  });
  return Array.from({ length: columnCount }, (_, index) =>
    orders.filter(({ orderId }) => columns.get(orderId) === index),
  );
}
