/** Common Hinglish words that don't occur as English words. */
const HINGLISH_WORDS = new Set([
  'hai',
  'hain',
  'hua',
  'hui',
  'hue',
  'kya',
  'aaj',
  'kal',
  'mahine',
  'mahina',
  'sabse',
  'zyada',
  'kitna',
  'kitne',
  'kaunsa',
  'kaunsi',
  'mein',
  'nahi',
  'nahin',
  'aur',
  'ji',
  'ka',
  'ki',
  'ke',
  'se',
  'ko',
]);

/**
 * Rough reply-language check for the live eval: Devanagari, or at least two Hinglish words.
 * One word alone isn't enough (a dish name like "Kadhai Paneer Ki Sabzi" can include one).
 */
export function replyLanguage(text: string): 'english' | 'hindi' {
  if (/[ऀ-ॿ]/.test(text)) return 'hindi';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((word) => HINGLISH_WORDS.has(word)).length;
  return hits >= 2 ? 'hindi' : 'english';
}
