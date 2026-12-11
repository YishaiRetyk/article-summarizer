import { expect, test } from 'vitest';
import { isSameOrigin } from './same-origin';

const HOST = 'summaries.example';

test('accepts the origin of the host itself', () => {
  expect(isSameOrigin(`https://${HOST}`, HOST)).toBe(true);
});

test('refuses the origin of another site', () => {
  expect(isSameOrigin('https://other.example', HOST)).toBe(false);
});

test('refuses plain http', () => {
  expect(isSameOrigin(`http://${HOST}`, HOST)).toBe(false);
});

test('refuses a request with no Origin header', () => {
  expect(isSameOrigin(null, HOST)).toBe(false);
});
