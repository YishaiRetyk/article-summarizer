import { describe, expect, test } from 'vitest';
import { REFUSED_COUNTRIES, countryOf, isRefusedRegion } from './region';

describe('The refused regions of spec 6.9', () => {
  test('the list is exactly the four lines of the spec', () => {
    const lines = [
      'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE',
      'IS LI NO',
      'CH GB',
      'AX GF GP MQ RE YT MF',
    ];
    expect([...REFUSED_COUNTRIES].sort()).toEqual(lines.join(' ').split(' ').sort());
  });

  test('a refused code is refused, in any case and with spaces around it', () => {
    for (const code of ['DE', 'de', ' GB ', 'NO', 'CH', 'MF', 'AX']) {
      expect(isRefusedRegion(new Headers({ 'x-vercel-ip-country': code })), code).toBe(true);
    }
  });

  test('a code outside the list is served', () => {
    for (const code of ['US', 'IL', 'JP', 'TR', 'UA', 'RS']) {
      expect(isRefusedRegion(new Headers({ 'x-vercel-ip-country': code })), code).toBe(false);
    }
  });

  test('no country reported is served (local runs, some tests)', () => {
    expect(isRefusedRegion(new Headers())).toBe(false);
    expect(isRefusedRegion(new Headers({ 'x-vercel-ip-country': '' }))).toBe(false);
  });

  test('the country is read from x-vercel-ip-country only', () => {
    expect(countryOf(new Headers({ 'x-vercel-ip-country': 'fr' }))).toBe('FR');
    expect(isRefusedRegion(new Headers({ 'cf-ipcountry': 'FR', 'x-country': 'FR' }))).toBe(false);
  });
});
