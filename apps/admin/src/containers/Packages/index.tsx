'use client';

import type { AdminPackage } from '@rms/api-contract';
import { formatRupees, paiseToRupees } from '@rms/shared';
import { Badge } from '@rms/ui/badge';
import { buttonVariants } from '@rms/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@rms/ui/table';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { LoadError } from '@/components/LoadError';
import { Notice } from '@/components/Notice';
import { PageHeader } from '@/components/PageHeader';
import { useAdminSession } from '@/lib/auth';
import { MODULE_TOTAL, moduleCount } from '@/lib/modules';
import { useAdminPackages } from '@/services/packages';

/** Dots from the design for the seeded packages; packages made here share a neutral one. */
const DOTS: Record<string, string> = {
  silver: 'bg-[#a8a29e]',
  gold: 'bg-[#f59e0b]',
  platinum: 'bg-[#78716c]',
  diamond: 'bg-[#b45309]',
};

const HEAD = 'px-3.5 text-xs font-semibold text-muted-foreground';
const CELL = 'px-3.5 py-3';
const SKELETON_ROWS = 4;

export function Packages(): ReactElement {
  const packages = useAdminPackages();
  const { admin } = useAdminSession();
  const canEdit = admin?.role === 'SUPER_ADMIN';
  const rows = packages.data?.data;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Packages"
        subtitle="The plans restaurants can buy. Prices are per restaurant, ex-GST."
        action={
          canEdit && (
            <Link href="/packages/new" className={buttonVariants()}>
              <Plus aria-hidden="true" />
              New package
            </Link>
          )
        }
      />
      <Notice>
        Edits change the package for <b>new subscribers only</b>. Restaurants already on a package
        keep the features and price they bought until they change plan.
      </Notice>
      {!rows && packages.isError ? (
        <LoadError
          title="Couldn't load packages"
          path="/admin/packages"
          error={packages.error}
          failedAt={packages.errorUpdatedAt}
          onRetry={() => void packages.refetch()}
        />
      ) : rows?.length === 0 ? (
        <div className="rounded-[10px] border bg-card px-6 py-14 text-center">
          <h2 className="text-base font-semibold">No packages yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Restaurants can&apos;t buy a plan until there is an active package.
          </p>
        </div>
      ) : (
        <div aria-busy={!rows} className="overflow-hidden rounded-[10px] border bg-card">
          <Table className="text-[13.5px]">
            <TableHeader className="bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead className={HEAD}>Package</TableHead>
                <TableHead className={HEAD}>Description</TableHead>
                <TableHead className={HEAD}>Monthly</TableHead>
                <TableHead className={HEAD}>Annual</TableHead>
                <TableHead className={HEAD}>Modules</TableHead>
                <TableHead className={HEAD}>On it now</TableHead>
                {canEdit && (
                  <TableHead className={HEAD}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows
                ? rows.map((pkg) => <PackageRow key={pkg.id} pkg={pkg} canEdit={canEdit} />)
                : Array.from({ length: SKELETON_ROWS }, (_, index) => (
                    <TableRow key={index} className="hover:bg-transparent">
                      <TableCell colSpan={canEdit ? 7 : 6} className={`${CELL} h-14`}>
                        <div className="h-3.5 animate-pulse rounded bg-muted" />
                      </TableCell>
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-[12.5px] text-muted-foreground">
        Inactive packages are hidden from the Plans page. Restaurants already on one keep it until
        they change plan.
      </p>
    </div>
  );
}

function PackageRow({ pkg, canEdit }: { pkg: AdminPackage; canEdit: boolean }): ReactElement {
  return (
    <TableRow>
      <TableCell className={CELL}>
        <div className="flex items-center gap-2 font-semibold">
          <span
            aria-hidden="true"
            className={`size-2.5 rounded-[3px] ${DOTS[pkg.key] ?? 'bg-[#d6cdc2]'}`}
          />
          {pkg.name}
          {!pkg.isActive && <Badge className="bg-[#efe7dc] text-[#4a3f38]">Inactive</Badge>}
        </div>
      </TableCell>
      <TableCell className={`${CELL} min-w-60 whitespace-normal`}>
        {pkg.description ?? <span className="text-muted-foreground">No description yet.</span>}
      </TableCell>
      <TableCell className={`${CELL} tabular-nums`}>
        {formatRupees(paiseToRupees(pkg.monthlyPricePaise))}
      </TableCell>
      <TableCell className={`${CELL} tabular-nums`}>
        {formatRupees(paiseToRupees(pkg.annualPricePaise))}
      </TableCell>
      <TableCell className={CELL}>
        {pkg.isAllAccess
          ? 'All, incl. future'
          : `${moduleCount(pkg.features.length)} of ${MODULE_TOTAL}`}
      </TableCell>
      <TableCell className={`${CELL} tabular-nums`}>{pkg.restaurantCount}</TableCell>
      {canEdit && (
        <TableCell className={`${CELL} text-right`}>
          <Link
            href={`/packages/${pkg.id}`}
            aria-label={`Edit ${pkg.name}`}
            className={buttonVariants({
              variant: 'outline',
              size: 'sm',
              className: 'border-border!',
            })}
          >
            Edit
          </Link>
        </TableCell>
      )}
    </TableRow>
  );
}
