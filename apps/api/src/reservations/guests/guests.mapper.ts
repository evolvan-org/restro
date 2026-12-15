import type { Guest } from '@rms/api-contract';

import type { GuestRecord } from './guests.repository';

export function toGuest(record: GuestRecord): Guest {
  const { phoneVerifiedAt, ...rest } = record;
  return {
    ...rest,
    phoneVerified: phoneVerifiedAt !== null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
