import { corsOrigin } from './cors-origin';

describe('corsOrigin', () => {
  it('joins the web and admin origins, split on commas and trimmed', () => {
    expect(corsOrigin('https://app.test', 'https://admin.test, https://admin2.test')).toEqual([
      'https://app.test',
      'https://admin.test',
      'https://admin2.test',
    ]);
  });

  it('allows any origin when neither is set', () => {
    expect(corsOrigin(undefined, '')).toBe(true);
  });
});
