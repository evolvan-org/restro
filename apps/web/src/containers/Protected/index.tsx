'use client';

import { cn } from 'cn';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, Suspense, useEffect, useState } from 'react';

import AppHeader from '@/components/AppHeader';
import AppSidebar from '@/components/AppSidebar';
import ChotuProvider from '@/components/Chotu/ChotuProvider';
import EmailVerificationBanner from '@/components/EmailVerificationBanner';
import FeatureHints from '@/components/FeatureHints';
import MobileBottomNavigation from '@/components/MobileBottomNavigation';
import navigationStyles from '@/components/MobileBottomNavigation/navigation.module.css';
import OnboardingChecklist from '@/components/OnboardingChecklist';
import ProductTourProvider from '@/components/ProductTour';
import QrOrdersWatcher from '@/components/QrOrdersWatcher';
import useAccessibleHome from '@/hooks/auth/useAccessibleHome';
import usePermissions from '@/hooks/auth/usePermissions';
import useAppLayout from '@/hooks/useAppLayout';
import { getRoutePermissions } from '@/lib/route-access';
import { useProfile } from '@/services/api/requests/profile';
import { useAccessToken } from '@/store/hooks/auth';

/**
 * Shell for every signed-in route (`app/(protected)/`). Without an access token the page is not
 * rendered and the user is sent to the login page — this covers logout, a 401 from the API
 * (the axios interceptor clears the token) and a refresh after logout, since the persisted
 * auth state is restored before rendering.
 *
 * `useAppLayout` selects the regular shell, station display chrome, or a bare account flow.
 */
export default function ProtectedLayout({
  children,
}: {
  children: ReactNode;
}): ReactElement | null {
  const router = useRouter();
  const pathname = usePathname();
  const accessToken = useAccessToken();
  const { variant } = useAppLayout();
  const profile = useProfile();
  const { canAny } = usePermissions();
  const home = useAccessibleHome();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!accessToken) {
      router.replace('/auth/login');
    }
  }, [accessToken, router]);

  // An account that isn't fully set up can only be on its setup routes: a one-time password must
  // be replaced first, and an owner whose restaurant isn't finished goes through onboarding.
  const setupRedirect = ((): string | null => {
    if (!profile.data) return null;
    if (profile.data.mustChangePassword) {
      return pathname === '/change-password' ? null : '/change-password';
    }
    if (profile.data.onboarding === 'PENDING' && !pathname.startsWith('/onboarding')) {
      return '/onboarding';
    }
    return null;
  })();
  useEffect(() => {
    if (accessToken && setupRedirect) router.replace(setupRedirect);
  }, [accessToken, setupRedirect, router]);

  // A signed-in user opening a route their role cannot access (typed URL, bookmark, stale link) is
  // sent to the dashboard instead of seeing the page; routes without a rule are open to everyone.
  const requiredPermissions = getRoutePermissions(pathname);
  const accessDenied =
    !!profile.data && !setupRedirect && !!requiredPermissions && !canAny(requiredPermissions);
  useEffect(() => {
    if (accessToken && accessDenied && pathname !== home) router.replace(home);
  }, [accessToken, accessDenied, pathname, home, router]);

  // Close the mobile drawer on any route change, including back-navigation that bypasses link clicks.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  if (!accessToken) {
    return null;
  }

  if (variant === 'bare') {
    return setupRedirect || accessDenied ? null : <>{children}</>;
  }

  // Wait for the profile so a pending owner never sees the app shell (or its 403 toasts) first.
  if (setupRedirect || accessDenied || (profile.isPending && !profile.isError)) {
    return null;
  }

  const tableOrder = /^\/orders\/tables\/[^/]+$/.test(pathname);

  return (
    <div className={cn('flex', tableOrder ? 'h-dvh' : 'min-h-svh', navigationStyles.shell)}>
      {variant === 'station' ? (
        <div className={cn('min-w-0 flex-1', navigationStyles.contentWithBottomBar)}>
          {children}
        </div>
      ) : (
        <ChotuProvider>
          <ProductTourProvider>
            <AppSidebar mobileOpen={mobileNavOpen} onMobileOpenChange={setMobileNavOpen} />
            <div className="flex min-w-0 flex-1 flex-col">
              <AppHeader onMenuClick={() => setMobileNavOpen(true)} />
              <EmailVerificationBanner />
              <QrOrdersWatcher />
              <OnboardingChecklist />
              <FeatureHints />
              <main
                className={cn(
                  'flex-1',
                  tableOrder &&
                    'min-h-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
                  navigationStyles.contentWithBottomBar,
                )}
              >
                {children}
              </main>
            </div>
          </ProductTourProvider>
        </ChotuProvider>
      )}
      <Suspense fallback={null}>
        <MobileBottomNavigation />
      </Suspense>
    </div>
  );
}
