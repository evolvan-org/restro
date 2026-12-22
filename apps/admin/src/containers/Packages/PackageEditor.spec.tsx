import type { AdminPackage } from '@rms/api-contract';
import { ALL_FEATURES, Feature } from '@rms/entitlements';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen, waitFor } from '@testing-library/react';

import { AdminQueryKey } from '@/services/query-keys';
import { apiError, fill, renderAsAdmin, setupUser } from '@/test/admin';

import { EditPackage, NewPackage } from './PackageEditor';

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const GOLD: AdminPackage = {
  id: '6f1f3d43-7f0e-4d0b-9a55-0d5c1f9a1a01',
  key: 'gold',
  name: 'Gold',
  description: 'Adds stock and waste.',
  sortOrder: 2,
  monthlyPricePaise: 149_900,
  annualPricePaise: 1_499_000,
  isAllAccess: false,
  isActive: true,
  features: [Feature.WASTE],
  restaurantCount: 2,
};
const DIAMOND: AdminPackage = {
  ...GOLD,
  key: 'diamond',
  name: 'Diamond',
  isAllAccess: true,
  features: [...ALL_FEATURES],
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  push.mockClear();
});

describe('PackageEditor', () => {
  it('blocks a negative price', async () => {
    const calls = renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', () => ({
      data: { data: [GOLD] },
    }));

    await fill('Monthly (₹)', '-5');
    await setupUser().click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Enter a price/);
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('shows rupees and saves paise', async () => {
    const calls = renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', ({ method }) =>
      method === 'GET' ? { data: { data: [GOLD] } } : { data: GOLD },
    );

    expect(((await screen.findByLabelText('Monthly (₹)')) as HTMLInputElement).value).toBe('1499');
    await fill('Monthly (₹)', '1,599.50');
    await setupUser().click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/packages'));
    expect(calls.find((call) => call.method === 'PATCH')).toMatchObject({
      url: `/admin/packages/${GOLD.id}`,
      body: { monthlyPricePaise: 159_950 },
    });
  });

  it("keeps another admin's changes when the cached package is out of date", async () => {
    const current: AdminPackage = {
      ...GOLD,
      monthlyPricePaise: 179_900,
      features: [Feature.WASTE, Feature.MARGINS],
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    client.setQueryData([AdminQueryKey.Packages], { data: [GOLD] });
    const calls = renderAsAdmin(
      <EditPackage id={GOLD.id} />,
      'SUPER_ADMIN',
      ({ method }) => (method === 'GET' ? { data: { data: [current] } } : { data: current }),
      client,
    );

    expect(((await screen.findByLabelText('Monthly (₹)')) as HTMLInputElement).value).toBe('1799');
    await fill('Description', 'New words');
    await setupUser().click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/packages'));
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      description: 'New words',
    });
  });

  it('sends nothing when nothing was changed', async () => {
    const calls = renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', () => ({
      data: { data: [GOLD] },
    }));

    await setupUser().click(await screen.findByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/packages'));
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('leaves the module list out when saving an all-access package', async () => {
    const calls = renderAsAdmin(<EditPackage id={DIAMOND.id} />, 'SUPER_ADMIN', ({ method }) =>
      method === 'GET' ? { data: { data: [DIAMOND] } } : { data: DIAMOND },
    );

    await fill('Name', 'Diamond Plus');
    expect(screen.getByText(/includes everything/)).toBeTruthy();
    await setupUser().click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({ name: 'Diamond Plus' });
  });

  it('creates a package, with the annual price following the monthly one until typed', async () => {
    const calls = renderAsAdmin(<NewPackage />, 'SUPER_ADMIN', () => ({ data: GOLD }));

    await fill('Name', 'Gold Lite');
    await fill('Monthly (₹)', '999');
    const annual = screen.getByLabelText('Annual (₹)') as HTMLInputElement;
    expect(annual.value).toBe('9990');
    await fill('Annual (₹)', '9000');
    await fill('Monthly (₹)', '899');
    expect(annual.value).toBe('9000');
    await setupUser().click(screen.getByRole('button', { name: 'Create package' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/packages'));
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        body: {
          name: 'Gold Lite',
          description: '',
          monthlyPricePaise: 89_900,
          annualPricePaise: 900_000,
          features: [],
          isActive: false,
        },
      }),
    ]);
  });

  it('keeps the edits and shows why when the save is refused', async () => {
    renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', ({ method }) =>
      method === 'GET' ? { data: { data: [GOLD] } } : apiError(409, 'Someone else changed it'),
    );

    await fill('Name', 'Gold Max');
    await setupUser().click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Someone else changed it/);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Gold Max');
    expect(push).not.toHaveBeenCalled();
  });

  it('has no form for support staff', async () => {
    renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPPORT', () => ({ data: { data: [GOLD] } }));

    expect(await screen.findByText(/read-only/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
