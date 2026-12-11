import { updateFloorBoardSettingsRequestSchema } from '@rms/api-contract';
import {
  DEFAULT_FLOOR_BOARD_THRESHOLDS,
  MAX_ARRIVING_SOON_MINUTES,
  MAX_CLEANING_TARGET_MINUTES,
  MAX_TURN_TARGET_MINUTES,
  MIN_ARRIVING_SOON_MINUTES,
  MIN_CLEANING_TARGET_MINUTES,
  MIN_TURN_TARGET_MINUTES,
  RESERVATION_HOLD_LEAD_MINUTES,
} from '@rms/shared';

// REST-150: the floor board thresholds contract shared by the API and the settings page.
const valid = {
  turnTargetMinutes: 90,
  cleaningTargetMinutes: 10,
  arrivingSoonMinutes: 15,
  reservationGraceMinutes: 15,
};

function messageFor(input: unknown): string | undefined {
  const result = updateFloorBoardSettingsRequestSchema.safeParse(input);
  return result.success ? undefined : result.error.issues[0]?.message;
}

describe('floor board thresholds contract (REST-150)', () => {
  it('defaults to the values the floor board used before they were configurable', () => {
    expect(DEFAULT_FLOOR_BOARD_THRESHOLDS).toEqual({
      turnTargetMinutes: 90,
      cleaningTargetMinutes: 10,
      arrivingSoonMinutes: 15,
    });
  });

  it('caps the arriving-soon window at the reservation hold lead', () => {
    expect(MAX_ARRIVING_SOON_MINUTES).toBe(RESERVATION_HOLD_LEAD_MINUTES);
  });

  it('accepts the defaults and the bounds', () => {
    expect(updateFloorBoardSettingsRequestSchema.safeParse(valid).success).toBe(true);
    for (const [turn, cleaning, arriving] of [
      [MIN_TURN_TARGET_MINUTES, MIN_CLEANING_TARGET_MINUTES, MIN_ARRIVING_SOON_MINUTES],
      [MAX_TURN_TARGET_MINUTES, MAX_CLEANING_TARGET_MINUTES, MAX_ARRIVING_SOON_MINUTES],
    ]) {
      const input = {
        ...valid,
        turnTargetMinutes: turn,
        cleaningTargetMinutes: cleaning,
        arrivingSoonMinutes: arriving,
      };
      expect(updateFloorBoardSettingsRequestSchema.safeParse(input).success).toBe(true);
    }
  });

  it.each([
    ['turnTargetMinutes', MIN_TURN_TARGET_MINUTES - 1, 'Turn target'],
    ['turnTargetMinutes', MAX_TURN_TARGET_MINUTES + 1, 'Turn target'],
    ['cleaningTargetMinutes', 0, 'Cleaning target'],
    ['cleaningTargetMinutes', 2.5, 'Cleaning target'],
    ['arrivingSoonMinutes', MAX_ARRIVING_SOON_MINUTES + 1, 'Arriving-soon window'],
    ['arrivingSoonMinutes', Number.NaN, 'Arriving-soon window'],
    ['reservationGraceMinutes', 61, 'Late arrival grace'],
  ])('rejects %s = %p with a clear message', (field, value, label) => {
    expect(messageFor({ ...valid, [field]: value })).toMatch(
      new RegExp(`^${label} must be a whole number of minutes between \\d+ and \\d+$`),
    );
  });

  it('requires every threshold and rejects unknown fields', () => {
    expect(messageFor({ ...valid, cleaningTargetMinutes: undefined })).toMatch(
      /^Cleaning target must be/,
    );
    expect(updateFloorBoardSettingsRequestSchema.safeParse({ ...valid, extra: 1 }).success).toBe(
      false,
    );
  });
});
