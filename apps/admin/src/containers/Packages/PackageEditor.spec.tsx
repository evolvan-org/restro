import type { AdminPackage } from '@rms/api-contract';
import { ALL_FEATURES, Feature } from '@rms/entitlements';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { apiError, renderAsAdmin } from '@/test/admin';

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

async function retype(label: string, value: string): Promise<void> {
  const user = userEvent.setup();
  const input = await screen.findByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
}

describe('PackageEditor', () => {
  it('blocks a negative price', async () => {
    const calls = renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', () => ({
      data: { data: [GOLD] },
    }));

    await retype('Monthly (₹)', '-5');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Enter a price/);
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('shows rupees and saves paise', async () => {
    const calls = renderAsAdmin(<EditPackage id={GOLD.id} />, 'SUPER_ADMIN', ({ method }) =>
      method === 'GET' ? { data: { data: [GOLD] } } : { data: GOLD },
    );

    expect(((await screen.findByLabelText('Monthly (₹)')) as HTMLInputElement).value).toBe('1499');
    await retype('Monthly (₹)', '1,599.50');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/packages'));
    expect(calls.find((call) => call.method === 'PATCH')).toMatchObject({
      url: `/admin/packages/${GOLD.id}`,
      body: { monthlyPricePaise: 159_950, annualPricePaise: 1_499_000, features: ['waste'] },
    });
  });

  it('leaves the module list out when saving an all-access package', async () => {
    const calls = renderAsAdmin(<EditPackage id={DIAMOND.id} />, 'SUPER_ADMIN', ({ method }) =>
      method === 'GET' ? { data: { data: [DIAMOND] } } : { data: DIAMOND },
    );

    await retype('Name', 'Diamond Plus');
    expect(screen.getByText(/includes everything/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    const body = calls.find((call) => call.method === 'PATCH')?.body;
    expect(body).toMatchObject({ name: 'Diamond Plus' });
    expect(body).not.toHaveProperty('features');
  });

  it('creates a package, with the annual price following the monthly one until typed', async () => {
    const calls = renderAsAdmin(<NewPackage />, 'SUPER_ADMIN', () => ({ data: GOLD }));

    await retype('Name', 'Gold Lite');
    await retype('Monthly (₹)', '999');
    const annual = screen.getByLabelText('Annual (₹)') as HTMLInputElement;
    expect(annual.value).toBe('9990');
    await retype('Annual (₹)', '9000');
    await retype('Monthly (₹)', '899');
    expect(annual.value).toBe('9000');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Create package' }));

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

    await retype('Name', 'Gold Max');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save changes' }));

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
