/**
 * The regions of spec 6.9. Gemini's terms allow only paid services for users in the European
 * Economic Area, Switzerland and the United Kingdom, so every path that would cause an LLM call is
 * refused there, and the page does not load the browser analytics there (spec 10.5). Reads no
 * environment, so both the routes and the page's server render use it.
 */

/** The EU; the rest of the EEA; Switzerland and the UK; the parts of the EU with their own code. */
export const REFUSED_COUNTRIES: ReadonlySet<string> = new Set(
  [
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE',
    'IS LI NO',
    'CH GB',
    'AX GF GP MQ RE YT MF',
  ]
    .join(' ')
    .split(' '),
);

/** The two-letter code Vercel reports in `x-vercel-ip-country`, upper-cased; null when none. */
export function countryOf(headers: Headers): string | null {
  const code = headers.get('x-vercel-ip-country')?.trim().toUpperCase();
  return code ? code : null;
}

/** True for a refused region. A request with no country reported is allowed. */
export function isRefusedRegion(headers: Headers): boolean {
  const code = countryOf(headers);
  return code !== null && REFUSED_COUNTRIES.has(code);
}
