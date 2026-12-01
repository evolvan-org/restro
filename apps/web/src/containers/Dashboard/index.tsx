'use client';

import { Permission } from '@rms/permissions';
import { useSearchParams } from 'next/navigation';
import { type ReactElement, Suspense } from 'react';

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
import DashboardAttention from './DashboardAttention';
import ReportingPane from './ReportingPane';
import Reports from './Reports';
import SetupPrompts from './SetupPrompts';
import TodaySummary from './TodaySummary';

type DashboardView = 'live' | 'reporting';

const VIEW_STORAGE_KEY = 'rms-dashboard-view';
const VIEW_ID_BASE = 'dashboard-view';
const VIEWS: readonly SegmentedOption<DashboardView>[] = [
  { value: 'live', label: 'Live Floor View' },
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
    <div className="flex min-h-[calc(100svh-3.5rem)] flex-col bg-muted/35">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pt-5 pb-4 sm:px-6 sm:pt-6 xl:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[32px]">{t('Dashboard')}</h1>
          <p className="text-sm text-muted-foreground">
            {t('Real-time overview of today’s service')}
          </p>
        </div>
        {canReport && (
          <SegmentedControl
            idBase={VIEW_ID_BASE}
            aria-label={t('Dashboard view')}
            options={VIEWS.map((item) => ({ ...item, label: t(item.label) }))}
            value={view}
            onChange={setView}
            className="w-full rounded-xl border sm:w-fit [&>button]:flex-1 [&>button]:justify-center sm:[&>button]:flex-none"
          />
        )}
      </header>
      <SetupPrompts />

      <div
        role="tabpanel"
        id={segmentedPanelId(VIEW_ID_BASE, 'live')}
        aria-labelledby={segmentedTabId(VIEW_ID_BASE, 'live')}
        className="flex-1 border-t bg-background"
        hidden={!isLive}
      >
        {isViewRestored && isLive && <FloorBoard />}
      </div>
      <div
        role="tabpanel"
        id={segmentedPanelId(VIEW_ID_BASE, 'reporting')}
        aria-labelledby={segmentedTabId(VIEW_ID_BASE, 'reporting')}
        className="flex-1 px-4 pt-2 pb-6 sm:px-6 xl:px-8"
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
  // their own scoped view; every other role keeps the dashboard below unchanged.
  if (can(Permission.TABLE_BE_CAPTAIN)) {
    return (
      <Suspense fallback={null}>
        <CaptainDashboard />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={null}>
      <DashboardContent key={profile.email} storageKey={`${VIEW_STORAGE_KEY}:${profile.email}`} />
    </Suspense>
  );
}
