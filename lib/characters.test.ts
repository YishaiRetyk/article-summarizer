import { expect, test } from 'vitest';
import { countCharacters, firstCharacters } from './characters';

test('characters are code points: a Hebrew letter is one, an emoji is one', () => {
  expect(countCharacters('')).toBe(0);
  expect(countCharacters('abc')).toBe(3);
  expect(countCharacters('שלום')).toBe(4);
  expect(countCharacters('a😀b')).toBe(3);
  expect('a😀b'.length).toBe(4);
});

test('a cut never splits an emoji', () => {
  expect(firstCharacters('a😀b', 2)).toBe('a😀');
  expect(firstCharacters('a😀b', 1)).toBe('a');
  expect(firstCharacters('abc', 5)).toBe('abc');
  expect(firstCharacters('abc', 0)).toBe('');
});
