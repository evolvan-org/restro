import { INDIAN_STATES } from '@rms/shared';

import { gstStateMismatch, withState } from './address-value';

const value = {
  line1: '14 Linking Road',
  line2: '',
  stateCode: '27',
  district: 'Mumbai Suburban',
  pincode: '400050',
};

describe('withState', () => {
  it('clears the district when the state changes', () => {
    expect(withState(value, '29')).toEqual({ ...value, stateCode: '29', district: '' });
  });

  it('keeps the district when the state stays the same', () => {
    expect(withState(value, '27')).toEqual(value);
  });

  it('picks the district of a state that has only one', () => {
    const [code, state] =
      Object.entries(INDIAN_STATES).find(([, { districts }]) => districts.length === 1) ?? [];
    expect(state).toBeDefined();
    expect(withState(value, code ?? '').district).toBe(state?.districts[0]);
  });
});

describe('gstStateMismatch', () => {
  it('warns only when both states are known and differ', () => {
    expect(gstStateMismatch('27', '29')).toContain('registered in Maharashtra');
    expect(gstStateMismatch('27', '27')).toBeNull();
    expect(gstStateMismatch('97', '27')).toBeNull();
    expect(gstStateMismatch(undefined, '27')).toBeNull();
    expect(gstStateMismatch('27', '')).toBeNull();
  });
});
