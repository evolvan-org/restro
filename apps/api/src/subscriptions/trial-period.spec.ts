import { parseTrialPeriod } from './trial-period';

it.each([
  ['1s', 1000],
  ['2m', 120_000],
  ['1h', 3_600_000],
  [' 14d ', 1_209_600_000],
])('reads %s', (value, ms) => {
  expect(parseTrialPeriod(value)).toBe(ms);
});

it.each(['14', '0d', '-1h', '1.5h', '1w', '2 m', 'soon'])('refuses %s', (value) => {
  expect(parseTrialPeriod(value)).toBeNull();
});
