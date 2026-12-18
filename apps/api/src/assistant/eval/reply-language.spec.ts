import { replyLanguage } from './reply-language';

describe('replyLanguage', () => {
  it.each([
    ['Net sales today are ₹12,400 across 18 bills, about the same as last Friday.', 'english'],
    ['Butter Naan was voided most last month, 2 of 4 voids.', 'english'],
    ['Ji, pichle mahine sabse zyada Butter Naan void hua.', 'hindi'],
    ['आज की बिक्री ₹12,400 है।', 'hindi'],
  ] as const)('%s → %s', (text, language) => {
    expect(replyLanguage(text)).toBe(language);
  });
});
