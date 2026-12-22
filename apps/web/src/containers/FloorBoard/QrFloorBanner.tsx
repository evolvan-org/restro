'use client';

import type { QrFloorResponse } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { UserX } from 'lucide-react';
import { type ReactElement, useMemo } from 'react';

import type { QrTileMarker } from '@/components/FloorTile/qr';
import useFeatures from '@/hooks/auth/useFeatures';
import { useQrFloor } from '@/services/api/requests/qr-orders';

/**
 * QR markers for the floor tiles, keyed by table id; empty while QR ordering is off or outside the
 * restaurant's package (the floor query isn't sent then).
 */
export function useQrTileMarkers(enabled: boolean): {
  markers: ReadonlyMap<string, QrTileMarker>;
  data: QrFloorResponse | undefined;
} {
  const { has } = useFeatures();
  const floor = useQrFloor(enabled && has(Feature.QR_ORDERING));
  const markers = useMemo(() => {
    const map = new Map<string, QrTileMarker>();
    if (!floor.data?.enabled) return map;
    for (const table of floor.data.tables) map.set(table.tableId, table);
    return map;
  }, [floor.data]);
  return { markers, data: floor.data };
}

/** Id of the banner message, so the header's Assign button can reference it. */
export const QR_NO_CAPTAIN_MESSAGE_ID = 'qr-no-captain-message';

/** QR tables on the board that have no captain (empty while QR ordering is off). */
export function getQrTablesWithoutCaptain(
  data: QrFloorResponse | undefined,
  tableNumbers: ReadonlyMap<string, string>,
): QrFloorResponse['tables'] {
  if (!data?.enabled) return [];
  return data.tables.filter((table) => table.noCaptain && tableNumbers.has(table.tableId));
}

/**
 * Floor board banner (C5a): one slim line saying tables with no captain can't take QR orders, with
 * an inline "Assign captain" action for staff who can assign. The tile legend lives in `FloorMeta`.
 */
export default function QrFloorBanner({
  data,
  tableNumbers,
  onAssign,
}: {
  data: QrFloorResponse | undefined;
  tableNumbers: ReadonlyMap<string, string>;
  /** Enters assign-captains mode; omitted when the caller can't assign (or is already assigning). */
  onAssign?: () => void;
}): ReactElement | null {
  if (!data?.enabled) return null;
  const missing = getQrTablesWithoutCaptain(data, tableNumbers);
  const first = missing[0];
  if (!first) return null;
  return (
    <div
      className="mb-2 flex min-h-[38px] items-center gap-2.5 rounded-[9px] px-3 py-2 text-[13px] font-semibold"
      style={{
        background: 'var(--qs-rj-b)',
        color: 'var(--qs-rj-f)',
        boxShadow: 'inset 0 0 0 1px var(--qs-rj)',
      }}
      role="status"
    >
      <UserX className="size-4 shrink-0" aria-hidden />
      <span id={QR_NO_CAPTAIN_MESSAGE_ID} className="min-w-0">
        {missing.length === 1
          ? `Table ${tableNumbers.get(first.tableId)} has no captain, so guests who scan it can’t order.`
          : `${missing.length} tables have no captain, so guests who scan them can’t order.`}
      </span>
      {onAssign && (
        <button
          type="button"
          onClick={onAssign}
          className="ml-auto shrink-0 font-bold whitespace-nowrap underline underline-offset-[3px]"
        >
          Assign captain
        </button>
      )}
    </div>
  );
}
