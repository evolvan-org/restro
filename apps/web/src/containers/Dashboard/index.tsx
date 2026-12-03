'use client';

import { Permission } from '@rms/permissions';
import { useSearchParams } from 'next/navigation';
import { type ReactElement, Suspense } from 'react';

import { AppHeaderSlot } from '@/components/AppHeader';
import { useStaffLanguage } from '@/components/StaffPreferences';
import {
  SegmentedControl,
  type SegmentedOption,
  segmentedPanelId,
  segmentedTabId,
} from '@/components/ui/segmented-control';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import usePersistedState from '@/hooks/usePersistedState';
import { getCaptainDashboardTab } from '@/lib/captain-navigation';
import { useProfile } from '@/services/api/requests/profile';

import CaptainDashboard from '../CaptainDashboard';
import FloorBoard from '../FloorBoard';
import StationDashboard from '../StationDashboard';
import DashboardAttention from './DashboardAttention';
import ReportingPane from './ReportingPane';
import Reports from './Reports';
import SetupPrompts from './SetupPrompts';
import TodaySummary from './TodaySummary';

type DashboardView = 'live' | 'reporting';

const VIEW_STORAGE_KEY = 'rms-dashboard-view';
const VIEW_ID_BASE = 'dashboard-view';
const VIEWS: readonly SegmentedOption<DashboardView>[] = [
  { value: 'live', label: 'Live floor' },
  { value: 'reporting', label: 'Reporting' },
];
const VIEW_VALUES: readonly DashboardView[] = VIEWS.map((view) => view.value);

function DashboardContent({ storageKey }: { storageKey: string }): ReactElement {
  const [storedView, setView, isViewRestored] = usePersistedState(storageKey, 'live', VIEW_VALUES);
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const searchParams = useSearchParams();
  const canReport = can(Permission.REPORT_READ);
  // Roles without report access only ever see the live floor, whatever view was stored.
  const view: DashboardView = canReport ? storedView : 'live';
  const isLive = view === 'live';

  if (
    can(Permission.FLOOR_READ) &&
    getCaptainDashboardTab(searchParams.get('tab')) === 'attention'
  ) {
    return <DashboardAttention />;
  }

  return (
    <div className="flex min-h-[calc(100svh-3.5rem)] flex-col">
      {/* The page title lives in the sticky app header: the view toggle, or a plain title. */}
      <AppHeaderSlot>
        {canReport ? (
          <SegmentedControl
            idBase={VIEW_ID_BASE}
            aria-label={t('Dashboard view')}
            options={VIEWS.map((item) => ({ ...item, label: t(item.label) }))}
            value={view}
            onChange={setView}
            className="shrink-0 rounded-[10px] [&>button]:px-1.5 sm:[&>button]:px-3"
          />
        ) : (
          <h1 className="truncate text-[15px] font-semibold">{t('Live floor')}</h1>
        )}
      </AppHeaderSlot>
      <SetupPrompts />

      <div
        role="tabpanel"
        id={segmentedPanelId(VIEW_ID_BASE, 'live')}
        aria-labelledby={segmentedTabId(VIEW_ID_BASE, 'live')}
        className="flex-1 bg-background"
        hidden={!isLive}
      >
        {isViewRestored && isLive && <FloorBoard />}
      </div>
      <div
        role="tabpanel"
        id={segmentedPanelId(VIEW_ID_BASE, 'reporting')}
        aria-labelledby={segmentedTabId(VIEW_ID_BASE, 'reporting')}
        className="flex-1 px-4 pt-5 pb-6 sm:px-6 xl:px-8"
        hidden={isLive}
      >
        {isViewRestored && canReport && !isLive && (
          <ReportingPane>
            <TodaySummary />
            <Reports />
          </ReportingPane>
        )}
      </div>
    </div>
  );
}

export default function Dashboard(): ReactElement | null {
  const isAllowed = usePermissionGuard([Permission.DASHBOARD_READ]);
  const { data: profile } = useProfile();
  const { can } = usePermissions();

  if (!isAllowed || !profile) return null;

  // Captains (the `table:be-captain` eligibility marker, never granted by the Owner bypass) get
  // their own scoped view; every other role keeps the dashboard below.
  // CaptainDashboard reads the tab from useSearchParams, which needs a Suspense boundary.
  if (can(Permission.TABLE_BE_CAPTAIN)) {
    return (
      <Suspense fallback={null}>
        <CaptainDashboard />
      </Suspense>
    );
  }
  // Station staff (tickets but no floor board) land on their stations' summary instead.
  if (!can(Permission.FLOOR_READ) && can(Permission.KOT_READ)) return <StationDashboard />;

  return (
    <Suspense fallback={null}>
      <DashboardContent key={profile.email} storageKey={`${VIEW_STORAGE_KEY}:${profile.email}`} />
    </Suspense>
  );
}
