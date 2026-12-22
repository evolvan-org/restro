import type { AdminRestaurantDetail, AdminRestaurantRow } from '@rms/api-contract';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { type ApiCall, apiError, renderAsAdmin } from '@/test/admin';

import { Restaurants } from '.';

const GOLD = { id: '6f1f3d43-7f0e-4d0b-9a55-0d5c1f9a1a01', key: 'gold', name: 'Gold' };
const ROW: AdminRestaurantRow = {
  id: '0b0c8a52-9f3c-4f0e-8a43-9c7e3a5a1b01',
  name: 'Tandoor Junction',
  createdAt: '2026-10-08T06:00:00.000Z',
  owner: { name: 'Harpreet Gill', email: 'accounts@tandoor.example', phone: '+91 99150 30442' },
  package: GOLD,
  status: 'ACTIVE',
  state: 'ACTIVE',
  interval: 'MONTHLY',
  trialEndsAt: null,
  currentPeriodEnd: '2099-01-08T06:00:00.000Z',
  complimentary: false,
  staffCount: 22,
  lastActiveAt: null,
};
const DETAIL: AdminRestaurantDetail = {
  ...ROW,
  subscription: {
    isAllAccess: false,
    pricePaise: 149_900,
    startedAt: '2026-10-08T06:00:00.000Z',
    pendingPackage: null,
    pendingChangeAt: null,
  },
  entitlements: [
    { featureKey: 'waste', source: 'PACKAGE' },
    { featureKey: 'whatsapp', source: 'GRANT' },
  ],
  audit: [
    {
      id: '0b0c8a52-9f3c-4f0e-8a43-9c7e3a5a1b02',
      action: 'ENTITLEMENT_GRANTED',
      adminName: 'Rahul S.',
      reason: 'Festive pilot',
      before: { featureKey: 'whatsapp', source: null },
      after: { featureKey: 'whatsapp', source: 'GRANT' },
      createdAt: '2026-12-02T06:10:00.000Z',
    },
  ],
};

function list(rows: AdminRestaurantRow[], total = rows.length) {
  return {
    data: {
      data: rows,
      total,
      page: 1,
      pageSize: 20,
      counts: { all: total, trial: 0, active: total, lapsed: 0, complimentary: 0 },
    },
  };
}

function reply({ url }: ApiCall) {
  if (url === '/admin/packages') return { data: { data: [] } };
  return url === '/admin/restaurants' ? list([ROW], 45) : { data: DETAIL };
}

async function openDrawer() {
  await userEvent.setup().click(await screen.findByRole('button', { name: ROW.name }));
  const drawer = await screen.findByRole('dialog');
  await within(drawer).findByText('Subscription');
  return within(drawer);
}

const writes = (calls: ApiCall[]): ApiCall[] => calls.filter((call) => call.method !== 'GET');
const restaurantLists = (calls: ApiCall[]): ApiCall[] =>
  calls.filter((call) => call.url === '/admin/restaurants');

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Restaurants list', () => {
  it('filters and pages on the server, going back to page 1 for a new filter', async () => {
    const calls = renderAsAdmin(<Restaurants />, 'SUPPORT', reply);
    const user = userEvent.setup();

    await screen.findByText(ROW.name);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(restaurantLists(calls).at(-1)?.params).toMatchObject({ page: 2 }));
    await user.click(screen.getByRole('button', { name: /^Trial/ }));
    await waitFor(() =>
      expect(restaurantLists(calls).at(-1)?.params).toMatchObject({ page: 1, state: 'TRIAL' }),
    );
    await user.type(screen.getByLabelText('Search restaurants'), 'tandoor');
    await waitFor(() =>
      expect(restaurantLists(calls).at(-1)?.params).toMatchObject({
        search: 'tandoor',
        state: 'TRIAL',
      }),
    );
  });

  it('offers to clear the filters when nothing matches', async () => {
    renderAsAdmin(<Restaurants />, 'SUPPORT', (call) =>
      call.url === '/admin/restaurants' && !(call.params as { state?: string }).state
        ? list([ROW])
        : call.url === '/admin/restaurants'
          ? list([])
          : reply(call),
    );
    const user = userEvent.setup();

    await screen.findByText(ROW.name);
    await user.click(screen.getByRole('button', { name: /^Trial/ }));
    await user.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText(ROW.name)).toBeTruthy();
  });

  it('recovers from a failed load', async () => {
    let failing = true;
    renderAsAdmin(<Restaurants />, 'SUPPORT', (call) =>
      failing ? apiError(503, 'Unavailable') : reply(call),
    );

    expect((await screen.findByRole('alert')).textContent).toMatch(/503 · \/admin\/restaurants/);
    failing = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(ROW.name)).toBeTruthy();
  });
});

describe('restaurant drawer', () => {
  it('loads the details only once opened, and shows support staff no actions', async () => {
    const calls = renderAsAdmin(<Restaurants />, 'SUPPORT', reply);
    await screen.findByText(ROW.name);
    expect(calls.some((call) => call.url.endsWith(ROW.id))).toBe(false);

    const drawer = await openDrawer();
    expect(drawer.getByText('WhatsApp messaging · granted')).toBeTruthy();
    expect(drawer.getByText(/granted WhatsApp messaging/)).toBeTruthy();
    expect(drawer.getByText('₹1,499 / month + GST')).toBeTruthy();
    expect(drawer.queryByRole('button', { name: 'Change package' })).toBeNull();
    expect(drawer.queryByRole('button', { name: /Extend/ })).toBeNull();
    expect(drawer.queryByRole('button', { name: /Grant or revoke/ })).toBeNull();
  });

  it('needs a reason before extending', async () => {
    const calls = renderAsAdmin(<Restaurants />, 'SUPER_ADMIN', reply);
    const user = userEvent.setup();
    const drawer = await openDrawer();

    await user.click(drawer.getByRole('button', { name: 'Extend access' }));
    const confirm = await screen.findByRole('button', { name: 'Extend' });
    await user.type(screen.getByLabelText('Reason'), 'ab');
    expect(confirm.matches(':disabled')).toBe(true);
    await user.type(screen.getByLabelText('Reason'), 'c');
    await user.click(screen.getByRole('button', { name: 'One day more' }));
    await waitFor(() => expect(confirm.matches(':disabled')).toBe(false));
    await user.click(confirm);

    await waitFor(() =>
      expect(writes(calls)).toEqual([
        expect.objectContaining({
          method: 'PATCH',
          url: `/admin/restaurants/${ROW.id}/subscription`,
          body: { extendTrialDays: 8, reason: 'abc' },
        }),
      ]),
    );
  });

  it('retries only the module changes that were not saved', async () => {
    let detail = DETAIL;
    let refuse = true;
    const calls = renderAsAdmin(<Restaurants />, 'SUPER_ADMIN', (call) => {
      if (call.method !== 'POST') {
        return call.url.endsWith(ROW.id) ? { data: detail } : reply(call);
      }
      const { featureKey } = call.body as { featureKey: 'margins' | 'whatsapp' };
      if (featureKey === 'whatsapp' && refuse) return apiError(409, 'Try later');
      detail =
        featureKey === 'margins'
          ? {
              ...detail,
              entitlements: [...detail.entitlements, { featureKey, source: 'GRANT' }],
            }
          : {
              ...detail,
              entitlements: detail.entitlements.filter((row) => row.featureKey !== featureKey),
            };
      return { data: detail };
    });
    const user = userEvent.setup();
    const drawer = await openDrawer();

    await user.click(drawer.getByRole('button', { name: 'Grant or revoke a module' }));
    await user.click(await screen.findByRole('switch', { name: 'Margins' }));
    await user.click(screen.getByRole('switch', { name: 'WhatsApp messaging' }));
    await user.type(screen.getByLabelText('Reason'), 'Owner request');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/1 of 2 changes saved/);

    refuse = false;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
    expect(writes(calls).map((call) => call.body)).toEqual([
      { featureKey: 'margins', enabled: true, reason: 'Owner request' },
      { featureKey: 'whatsapp', enabled: false, reason: 'Owner request' },
      { featureKey: 'whatsapp', enabled: false, reason: 'Owner request' },
    ]);
  });
});
