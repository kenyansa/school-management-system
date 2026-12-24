// Code 39: every ordinary barcode scanner reads it, and it covers everything a copy number can contain.
// Nine stripes a character, bar first. "w" is wide.
const STRIPES: Record<string, string> = {
  0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '*': 'nwnnwnwnn',
};
const WIDE = 2.5;

/** Stripe widths, starting with a bar and then alternating. One unit is the narrowest stripe. */
export function code39(text: string): number[] {
  return [...`*${text}*`].flatMap((c, i, all) => {
    const stripes = STRIPES[c];
    if (!stripes) throw new Error(`Code 39 cannot hold "${c}"`);
    const widths = [...stripes].map((s) => (s === 'w' ? WIDE : 1));
    return i < all.length - 1 ? [...widths, 1] : widths;
  });
}
