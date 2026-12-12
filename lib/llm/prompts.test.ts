import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  FOLLOW_UP_SCHEMA,
  FOLLOW_UP_SCHEMA_TEXT,
  FOLLOW_UP_SYSTEM_INSTRUCTION,
  FOLLOW_UP_USER_MESSAGE,
  SUMMARY_SCHEMA,
  SUMMARY_SCHEMA_TEXT,
  SUMMARY_SYSTEM_INSTRUCTION,
  SUMMARY_USER_MESSAGE_NO_STEER,
  SUMMARY_USER_MESSAGE_WITH_STEER,
} from './prompts';

const spec = readFileSync(new URL('../../docs/spec.md', import.meta.url), 'utf8');

/** The fenced code blocks of the spec section that starts with `heading`, in order. */
function codeBlocks(heading: string): string[] {
  const start = spec.indexOf(`\n${heading}\n`);
  expect(start, `${heading} is in docs/spec.md`).toBeGreaterThan(-1);
  const end = spec.indexOf('\n### ', start + heading.length + 1);
  const section = spec.slice(start, end === -1 ? undefined : end);
  return [...section.matchAll(/^```\w*\n([\s\S]*?)\n```$/gm)].map((match) => match[1]);
}

describe('The prompts and the schema are Appendix A.1 to A.3, byte for byte', () => {
  test('A.1, the system instruction', () => {
    expect(codeBlocks('### A.1 Summary: system instruction')).toEqual([SUMMARY_SYSTEM_INSTRUCTION]);
  });

  test('A.2, the user message with a steer and with none', () => {
    expect(codeBlocks('### A.2 Summary: user message')).toEqual([
      SUMMARY_USER_MESSAGE_WITH_STEER,
      SUMMARY_USER_MESSAGE_NO_STEER,
    ]);
  });

  test('A.3, the schema, as text and as the object sent', () => {
    const [block] = codeBlocks('### A.3 Summary: schema');
    expect(block).toBe(SUMMARY_SCHEMA_TEXT);
    expect(SUMMARY_SCHEMA).toEqual(JSON.parse(block));
  });
});

describe('The follow-up prompt and schema are Appendix A.4 to A.6, byte for byte', () => {
  test('A.4, the system instruction', () => {
    expect(codeBlocks('### A.4 Follow-up: system instruction')).toEqual([
      FOLLOW_UP_SYSTEM_INSTRUCTION,
    ]);
  });

  test('A.5, the user message', () => {
    expect(codeBlocks('### A.5 Follow-up: user message')).toEqual([FOLLOW_UP_USER_MESSAGE]);
  });

  test('A.6, the schema, as text and as the object sent', () => {
    const [block] = codeBlocks('### A.6 Follow-up: schema');
    expect(block).toBe(FOLLOW_UP_SCHEMA_TEXT);
    expect(FOLLOW_UP_SCHEMA).toEqual(JSON.parse(block));
  });
});
