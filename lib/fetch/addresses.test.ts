import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isPublicAddress } from './addresses';
import { PUBLIC_ADDRESSES, SPECIAL_PURPOSE } from './testing/special-purpose';

describe('every special-purpose range is refused', () => {
  test.each(SPECIAL_PURPOSE)('$range', ({ addresses }) => {
    for (const address of addresses) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });
});

describe('alternate spellings of one address are refused alike', () => {
  const spellings = [
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::FFFF:7F00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    'FE80::1',
    'fe80:0:0:0:0:0:0:1',
  ];
  test.each(spellings)('%s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('what is not an address is refused', () => {
  test.each([
    '',
    'example.com',
    '127.0.0.1.',
    '1.2.3',
    '0x7f.1',
    '[::1]',
    'fe80::1%eth0',
    '2606:4700:4700::1111%eth0',
  ])('%j', (text) => {
    expect(isPublicAddress(text)).toBe(false);
  });
});

describe('public addresses are let through', () => {
  test.each(PUBLIC_ADDRESSES)('%s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});
