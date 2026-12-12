import { describe, expect, test } from 'vitest';
import { identityFrom, serverIdentity } from './identity';

const REQUEST = '00000000-0000-4000-a000-000000000001';
const BROWSER = '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d';
const SESSION = '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d';

describe('Identity, as spec 10.3', () => {
  test("the browser's ids are used when they have the right shape", () => {
    expect(identityFrom({ distinctId: BROWSER, sessionId: SESSION }, REQUEST)).toEqual({
      distinctId: BROWSER,
      hasBrowserId: true,
      sessionId: SESSION,
      isProof: false,
    });
  });

  test.each([
    ['missing', {}],
    ['empty', { distinctId: '' }],
    ['not a string', { distinctId: 42 }],
    ['not an id', { distinctId: 'robert"); drop table' }],
    ['a URL', { distinctId: 'https://news.example.com/a' }],
    ['too long', { distinctId: `${BROWSER}${BROWSER}` }],
  ])('a %s browser id: server:<request_id>, has_browser_id false', (_name, body) => {
    expect(identityFrom(body, REQUEST)).toEqual({
      distinctId: `server:${REQUEST}`,
      hasBrowserId: false,
      isProof: false,
    });
  });

  test('a malformed session id is left out; a good one is kept even without a browser id', () => {
    expect(
      identityFrom({ distinctId: BROWSER, sessionId: 'x' }, REQUEST).sessionId,
    ).toBeUndefined();
    expect(identityFrom({ sessionId: SESSION }, REQUEST)).toEqual({
      distinctId: `server:${REQUEST}`,
      hasBrowserId: false,
      sessionId: SESSION,
      isProof: false,
    });
  });

  test('isProof is the boolean true and nothing else (spec 18 item 9)', () => {
    expect(identityFrom({ isProof: true }, REQUEST).isProof).toBe(true);
    for (const isProof of ['true', 1, 'yes', null, false]) {
      expect(identityFrom({ isProof }, REQUEST).isProof).toBe(false);
    }
  });

  test('before a body is read, the identity is the server one', () => {
    expect(serverIdentity(REQUEST)).toEqual({
      distinctId: `server:${REQUEST}`,
      hasBrowserId: false,
      isProof: false,
    });
  });
});
