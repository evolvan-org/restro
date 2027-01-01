'use client';

import { cn } from 'cn';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, Suspense, useEffect, useState } from 'react';

import AppHeader from '@/components/AppHeader';
import AppSidebar from '@/components/AppSidebar';
import ChotuProvider from '@/components/Chotu/ChotuProvider';
import EmailVerificationBanner from '@/components/EmailVerificationBanner';
import FeatureHints from '@/components/FeatureHints';
import LapseBanner from '@/components/LapseBanner';
import LockScreen from '@/components/LockScreen';
import MobileBottomNavigation from '@/components/MobileBottomNavigation';
import navigationStyles from '@/components/MobileBottomNavigation/navigation.module.css';
import OnboardingChecklist from '@/components/OnboardingChecklist';
import PaywallDialog from '@/components/PaywallDialog';
import ProductTourProvider from '@/components/ProductTour';
import QrOrdersWatcher from '@/components/QrOrdersWatcher';
import TrialBanner from '@/components/TrialBanner';
import UpgradePrompt from '@/components/UpgradePrompt';
import useAccessibleHome from '@/hooks/auth/useAccessibleHome';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import useAppLayout from '@/hooks/useAppLayout';
import { getRouteFeature, getRoutePermissions } from '@/lib/route-access';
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
  const { has } = useFeatures();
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

  // A route the role may open but the restaurant's package doesn't include shows an upgrade prompt
  // in place of the page (no redirect: the user is allowed, the plan isn't). The role check wins.
  const requiredFeature = getRouteFeature(pathname);
  const planBlocked =
    !!profile.data && !setupRedirect && !!requiredFeature && !has(requiredFeature);
  const content =
    planBlocked && requiredFeature ? <UpgradePrompt feature={requiredFeature} /> : children;

  // Close the mobile drawer on any route change, including back-navigation that bypasses link clicks.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  if (!accessToken) {
    return null;
  }

  // Ended plan: nothing of the app is rendered, so no page can ask the API for data it refuses.
  const plan = profile.data?.subscription;
  if (plan?.lock === 'FULL' && profile.data?.onboarding === 'COMPLETED' && !setupRedirect) {
    return pathname === '/change-password' ? <>{children}</> : <LockScreen subscription={plan} />;
  }

  if (variant === 'bare') {
    return setupRedirect || accessDenied ? null : <>{content}</>;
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
          <LapseBanner />
          {content}
        </div>
      ) : (
        <ChotuProvider>
          <ProductTourProvider>
            <AppSidebar mobileOpen={mobileNavOpen} onMobileOpenChange={setMobileNavOpen} />
            <div className="flex min-w-0 flex-1 flex-col">
              <AppHeader onMenuClick={() => setMobileNavOpen(true)} />
              <TrialBanner />
              <LapseBanner />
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
                {content}
              </main>
            </div>
          </ProductTourProvider>
        </ChotuProvider>
      )}
      <PaywallDialog />
      <Suspense fallback={null}>
        <MobileBottomNavigation />
      </Suspense>
    </div>
  );
}
