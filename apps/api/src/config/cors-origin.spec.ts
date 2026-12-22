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

  it('does not block the web app when only the admin origin is set', () => {
    expect(corsOrigin(undefined, 'http://localhost:3002')).toBe(true);
  });

  it('allows only the web origin when there is no admin origin', () => {
    expect(corsOrigin('https://app.test', '')).toEqual(['https://app.test']);
  });
});
