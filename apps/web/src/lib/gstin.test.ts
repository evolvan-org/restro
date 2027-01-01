import { addressStateFromGstin, checkGstin } from './gstin';

describe('checkGstin', () => {
  it('names the state of a valid GSTIN', () => {
    expect(checkGstin(' 27aabcj4821k1z6 ')).toEqual({
      status: 'valid',
      stateCode: '27',
      state: 'Maharashtra',
    });
  });

  it('accepts 97 (Other Territory)', () => {
    expect(checkGstin('97AABCJ4821K1Z6')).toEqual({
      status: 'valid',
      stateCode: '97',
      state: 'Other Territory',
    });
  });

  it('rejects a wrong length, a wrong format and an unknown state code', () => {
    expect(checkGstin('')).toEqual({ status: 'empty' });
    expect(checkGstin('27AAB')).toMatchObject({ status: 'invalid' });
    expect(checkGstin('27AABCJ4821K1X6')).toMatchObject({ status: 'invalid' });
    expect(checkGstin('99AABCJ4821K1Z6')).toMatchObject({ status: 'invalid' });
  });
});

describe('addressStateFromGstin', () => {
  it('gives a state only when an address can be in it', () => {
    expect(addressStateFromGstin('27AABCJ4821K1Z6')).toBe('27');
    expect(addressStateFromGstin('97AABCJ4821K1Z6')).toBeUndefined();
    expect(addressStateFromGstin('27AAB')).toBeUndefined();
  });
});
