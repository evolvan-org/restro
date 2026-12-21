import type { Prisma } from '@rms/db';

import type { PrismaService } from '../common/database/prisma.service';
import { ProvisioningRepository } from './provisioning.repository';

/** A transaction stand-in: every `tx.<model>.<method>()` resolves `{ id }` and is recorded. */
function fakeTransaction() {
  const calls: Array<{ model: string; method: string; args: unknown }> = [];
  const tx = new Proxy(
    {},
    {
      get: (_target, model: string) =>
        new Proxy(
          {},
          {
            get: (_t, method: string) => (args: unknown) => {
              calls.push({ model, method, args });
              return Promise.resolve({ id: `${model}-id`, count: 1 });
            },
          },
        ),
    },
  ) as Prisma.TransactionClient;
  const prisma = {
    $transaction: (run: (client: Prisma.TransactionClient) => Promise<unknown>) => run(tx),
  } as unknown as PrismaService;
  return { prisma, calls };
}

function ownerCreate(calls: ReturnType<typeof fakeTransaction>['calls']) {
  const call = calls.find((c) => c.model === 'user' && c.method === 'create');
  return (call?.args as { data: Record<string, unknown> }).data;
}

describe('ProvisioningRepository.provisionOwner', () => {
  it("saves the sign-up phone as the owner's verified WhatsApp number", async () => {
    const { prisma, calls } = fakeTransaction();
    const verifiedAt = new Date('2026-12-10T08:00:00Z');

    await new ProvisioningRepository(prisma).provisionOwner({
      restaurantName: 'Spice Garden',
      owner: {
        name: 'Asha',
        email: 'asha@example.com',
        phone: '+919876543210',
        passwordHash: 'hash',
        waOptIn: true,
      },
      verifyPhone: () => Promise.resolve(verifiedAt),
    });

    expect(ownerCreate(calls)).toMatchObject({
      phone: '+919876543210',
      phoneVerifiedAt: verifiedAt,
      waPhone: '+919876543210',
      waPhoneVerifiedAt: verifiedAt,
      waOptIn: true,
    });
  });

  it('keeps WhatsApp updates off without consent', async () => {
    const { prisma, calls } = fakeTransaction();
    await new ProvisioningRepository(prisma).provisionOwner({
      restaurantName: 'Spice Garden',
      owner: {
        name: 'Asha',
        email: 'asha@example.com',
        phone: '+919876543210',
        passwordHash: 'hash',
        waOptIn: false,
      },
      verifyPhone: () => Promise.resolve(new Date()),
    });
    expect(ownerCreate(calls)).toMatchObject({ waOptIn: false });
  });

  it('starts a 14-day Diamond trial in the same transaction', async () => {
    const { prisma, calls } = fakeTransaction();
    const now = new Date('2026-12-21T06:00:00Z');
    jest.useFakeTimers({ now });
    try {
      await new ProvisioningRepository(prisma).provisionOwner({
        restaurantName: 'Spice Garden',
        owner: {
          name: 'Asha',
          email: 'asha@example.com',
          phone: '+919876543210',
          passwordHash: 'hash',
          waOptIn: false,
        },
        verifyPhone: () => Promise.resolve(now),
      });
    } finally {
      jest.useRealTimers();
    }

    const lookup = calls.find((c) => c.model === 'package' && c.method === 'findUniqueOrThrow');
    expect(lookup?.args).toMatchObject({ where: { key: 'diamond' } });
    const sub = calls.find((c) => c.model === 'restaurantSubscription' && c.method === 'create');
    expect((sub?.args as { data: unknown }).data).toEqual({
      restaurantId: 'restaurant-id',
      packageId: 'package-id',
      status: 'TRIALING',
      trialEndsAt: new Date('2027-01-04T06:00:00Z'),
    });
  });
});
