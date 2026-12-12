// The three self-hosted faces (spec 11.1), weight 400, with their OFL licence texts beside them in
// fonts/. Each keeps the family name the prototype gives it and its unicode-range, so a browser
// fetches a face only for the letters it covers: Hebrew from the two Hebrew faces, Latin titles
// from the Latin subset. next/font/local preloads all three and writes the @font-face rules.
// There is no metric-adjusted fallback face: one with no unicode-range would take every letter
// before the next face in the stack was tried, and Hebrew would never reach its own face.
// next/font reads these options at build time, so every value is written out in its call.
import localFont from 'next/font/local';

/** Titles in Latin script. */
export const titleLatin = localFont({
  src: './fonts/frank-ruhl-libre-latin-400-normal.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  adjustFontFallback: false,
  declarations: [
    { prop: 'font-family', value: 'Frank Ruhl Libre Latin' },
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
    },
  ],
});

/** Titles in Hebrew. */
export const titleHebrew = localFont({
  src: './fonts/frank-ruhl-libre-hebrew-400-normal.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  adjustFontFallback: false,
  declarations: [
    { prop: 'font-family', value: 'Frank Ruhl Libre' },
    {
      prop: 'unicode-range',
      value: 'U+0307-0308, U+0590-05FF, U+200C-2010, U+20AA, U+25CC, U+FB1D-FB4F',
    },
  ],
});

/** Hebrew text. */
export const textHebrew = localFont({
  src: './fonts/heebo-hebrew-400-normal.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  adjustFontFallback: false,
  declarations: [
    { prop: 'font-family', value: 'Heebo' },
    {
      prop: 'unicode-range',
      value: 'U+0307-0308, U+0590-05FF, U+200C-2010, U+20AA, U+25CC, U+FB1D-FB4F',
    },
  ],
});
