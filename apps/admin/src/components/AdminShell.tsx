'use client';

import type { AdminProfile } from '@rms/api-contract';
import { Button } from '@rms/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@rms/ui/sheet';
import { Building2, LogOut, Menu, Package, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactElement, type ReactNode, useState } from 'react';

const NAV_ITEMS = [
  { href: '/restaurants', label: 'Restaurants', icon: Building2 },
  { href: '/packages', label: 'Packages', icon: Package },
  { href: '/refunds', label: 'Refunds', icon: Undo2 },
];

const ROLE_LABELS: Record<AdminProfile['role'], string> = {
  SUPER_ADMIN: 'Platform admin',
  SUPPORT: 'Support',
};

function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return [words[0], words.length > 1 ? words[words.length - 1] : undefined]
    .map((word) => word?.charAt(0) ?? '')
    .join('')
    .toUpperCase();
}

type SidebarProps = { admin: AdminProfile; onSignOut: () => void; onNavigate?: () => void };

function Sidebar({ admin, onSignOut, onNavigate }: SidebarProps): ReactElement {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col gap-1 bg-sidebar px-3.5 py-5 text-sidebar-foreground">
      <div className="flex items-center gap-2.5 px-2 pb-5">
        <div
          aria-hidden="true"
          className="flex size-7.5 items-center justify-center rounded-lg bg-(--amber) text-sm font-bold text-(--espresso)"
        >
          R
        </div>
        <div className="flex flex-col">
          <span className="text-[15px] font-bold">Restro</span>
          <span className="text-[11px] text-sidebar-foreground/75">Master Admin</span>
        </div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className="flex h-9.5 items-center gap-2.5 rounded-md px-3 text-sm text-sidebar-foreground/90 outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=page]:bg-sidebar-primary aria-[current=page]:text-sidebar-primary-foreground"
            >
              <Icon aria-hidden="true" className="size-4.5" />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto flex items-center gap-2.5 border-t border-sidebar-border px-2 pt-3.5">
        <div
          aria-hidden="true"
          className="flex size-7.5 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-xs font-semibold"
        >
          {initials(admin.name)}
        </div>
        <div className="flex min-w-0 grow flex-col">
          <span className="truncate text-[13px] font-semibold">{admin.name}</span>
          <span className="text-[11px] text-sidebar-foreground/75">{ROLE_LABELS[admin.role]}</span>
        </div>
        <button
          type="button"
          aria-label="Sign out"
          onClick={onSignOut}
          className="flex size-9 shrink-0 items-center justify-center rounded-md outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <LogOut aria-hidden="true" className="size-4.5" />
        </button>
      </div>
    </div>
  );
}

/** Fixed sidebar on desktop; from tablet width down it moves behind a menu button. */
export function AdminShell({
  admin,
  onSignOut,
  children,
}: {
  admin: AdminProfile;
  onSignOut: () => void;
  children: ReactNode;
}): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 lg:block">
        <Sidebar admin={admin} onSignOut={onSignOut} />
      </aside>
      <header className="flex h-14 items-center gap-2 border-b px-4 lg:hidden">
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger render={<Button variant="ghost" size="icon" aria-label="Open menu" />}>
            <Menu aria-hidden="true" />
          </SheetTrigger>
          <SheetContent side="left" showCloseButton={false} className="gap-0 data-[side=left]:w-60">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <Sidebar admin={admin} onSignOut={onSignOut} onNavigate={() => setMenuOpen(false)} />
          </SheetContent>
        </Sheet>
        <span className="font-bold">Restro</span>
        <span className="text-xs text-muted-foreground">Master Admin</span>
      </header>
      <main className="min-w-0 flex-1 px-5 pt-7 pb-10 lg:px-8">{children}</main>
    </div>
  );
}
