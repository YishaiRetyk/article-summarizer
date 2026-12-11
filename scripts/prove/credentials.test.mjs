import { describe, expect, test } from 'vitest';
import {
  chromeCookie,
  firefoxCookie,
  mayCarryCredentials,
  sameOrigin,
  storedCredentials,
} from './credentials.mjs';

const credential = { name: '_vercel_jwt', value: 'not-a-real-value' };

describe('a credential cookie (F10)', () => {
  test('is given to Chrome with the Secure attribute', () => {
    expect(chromeCookie(credential, 'preview.example.invalid')).toEqual({
      name: '_vercel_jwt',
      value: 'not-a-real-value',
      domain: 'preview.example.invalid',
      path: '/',
      secure: true,
    });
  });

  test('is given to Firefox with the Secure attribute', () => {
    expect(firefoxCookie(credential, 'preview.example.invalid')).toEqual({
      name: '_vercel_jwt',
      value: { type: 'string', value: 'not-a-real-value' },
      domain: 'preview.example.invalid',
      path: '/',
      secure: true,
    });
  });

  test('the capture stops when a browser stored it without Secure, or not at all', () => {
    const asked = [credential];
    expect(storedCredentials(asked, [{ name: '_vercel_jwt', secure: true }])).toEqual([
      { name: '_vercel_jwt', secure: true },
    ]);
    expect(() => storedCredentials(asked, [{ name: '_vercel_jwt', secure: false }])).toThrow(
      /as Secure/,
    );
    expect(() => storedCredentials(asked, [])).toThrow(/as Secure/);
  });
});

describe('where a credential may go', () => {
  test('only to an https URL, or to this machine', () => {
    expect(mayCarryCredentials('https://preview.example.invalid/')).toBe(true);
    expect(mayCarryCredentials('http://localhost:3000/')).toBe(true);
    expect(mayCarryCredentials('http://127.0.0.1:3000/')).toBe(true);
    expect(mayCarryCredentials('http://preview.example.invalid/')).toBe(false);
  });

  test('a header only to the origin it was given for', () => {
    const origin = 'https://preview.example.invalid';
    expect(sameOrigin('https://preview.example.invalid/_next/static/app.css', origin)).toBe(true);
    expect(sameOrigin('http://preview.example.invalid/', origin)).toBe(false);
    expect(sameOrigin('https://preview.example.invalid:8443/', origin)).toBe(false);
    expect(sameOrigin('https://other.example.invalid/pixel.png', origin)).toBe(false);
    expect(sameOrigin('data:text/plain,x', origin)).toBe(false);
  });
});
