import { describe, expect, test } from 'vitest';
import { GEMINI, PART_BYTES, SETTINGS, agyArguments, agyInput, verdictFrom } from './agy.mjs';

const args = agyArguments({ schemaPath: '/scratch/verdict.schema.json' });
const messages = (input) =>
  input
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
const result = (fields) => JSON.stringify({ event: 'result', result: fields });

test('the second reviewer is gemini-4-neon-high', () => {
  expect(GEMINI).toBe('gemini-4-neon-high');
});

test('the arguments are the form that was tried', () => {
  expect(args).toEqual([
    '--model',
    'gemini-4-neon-high',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--json-schema',
    '/scratch/verdict.schema.json',
    '--print-timeout',
    '50m',
    '--sandbox',
    '--disable-slash-commands',
    '--settings',
    SETTINGS,
  ]);
});

test('no argument carries the pack, and permissions are never skipped', () => {
  expect(args).not.toContain('-p');
  expect(args).not.toContain('--print');
  expect(args).not.toContain('--dangerously-skip-permissions');
  expect(args).not.toContain('--add-dir');
});

test('the settings let no tool run: every action asks, and headless asking is a denial; writes and commands are denied outright', () => {
  expect(JSON.parse(SETTINGS)).toEqual({
    toolPermission: 'strict',
    allowNonWorkspaceAccess: false,
    enableTerminalSandbox: true,
    permissions: { deny: ['write_file(*)', 'command(*)', 'read_file(*)'] },
  });
});

describe('the input', () => {
  test('a small pack is one message, whole', () => {
    const { input, parts } = agyInput('# Review pack\n\nAll of it.\n', []);
    expect(parts).toBe(1);
    const [message] = messages(input);
    expect(message).toEqual({
      event: 'user',
      message: {
        content: [
          { type: 'text', text: 'The review pack, whole.\n\n# Review pack\n\nAll of it.\n' },
        ],
      },
    });
  });

  test('a large pack is split at line ends into parts under the limit, one message each, and nothing is lost', () => {
    const line = `${'x'.repeat(99)}\n`;
    const pack = line.repeat(4000); // 400,000 bytes
    const { input, parts } = agyInput(pack, []);
    const all = messages(input);
    expect(parts).toBe(all.length);
    expect(parts).toBeGreaterThanOrEqual(3);
    const texts = all.map((message) => message.message.content[0].text);
    const bodies = texts.map((text) => text.slice(text.indexOf('\n\n') + 2));
    expect(bodies.join('')).toBe(pack);
    for (const body of bodies) {
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(PART_BYTES);
      expect(body.endsWith('\n')).toBe(true);
    }
    expect(texts[0]).toMatch(/^Part 1 of \d+ of the review pack\. It continues/);
    expect(texts.at(-1)).toMatch(
      new RegExp(`^Part ${parts} of ${parts} of the review pack, the last\\.`),
    );
  });

  test('a line longer than a part is cut, and still nothing is lost', () => {
    const pack = `${'é'.repeat(PART_BYTES)}\n`; // two bytes a character
    const { input } = agyInput(pack, []);
    const bodies = messages(input).map(({ message }) => {
      const text = message.content[0].text;
      return text.slice(text.indexOf('\n\n') + 2);
    });
    expect(bodies.join('')).toBe(pack);
    for (const body of bodies) expect(Buffer.byteLength(body)).toBeLessThanOrEqual(PART_BYTES);
  });

  test('each image is named as not shown to this reviewer, with its text version standing beside it', () => {
    const { input } = agyInput('# Review pack\n', ['proof/1/a.png', 'proof/1/b.png']);
    const text = messages(input)[0].message.content[0].text;
    expect(text).toContain('## Images this reviewer was not shown');
    expect(text).toContain(
      '- proof/1/a.png: you were not shown this image. Its text version stands beside it in the proof.',
    );
    expect(text).toContain(
      '- proof/1/b.png: you were not shown this image. Its text version stands beside it in the proof.',
    );
  });

  test('no images, no note', () => {
    expect(agyInput('# Review pack\n', []).input).not.toContain('not shown');
  });
});

describe('the verdict', () => {
  const verdict = { verdict: 'pass', findings: [] };
  const done = (fields = {}) =>
    result({ status: 'SUCCESS', structured_output: verdict, num_turns: 2, ...fields });

  test('is the structured output of the last result, as JSON text', () => {
    const output = [
      '{"event":"init"}',
      result({ status: 'SUCCESS', response: 'received.\n' }),
      done(),
    ].join('\n');
    const { raw, result: last } = verdictFrom(output, 2);
    expect(JSON.parse(raw)).toEqual(verdict);
    expect(last.num_turns).toBe(2);
  });

  test.each([
    ['there is no result', '{"event":"init"}\n', 1, /no result/],
    ['it stopped before the last part', result({ status: 'SUCCESS' }), 2, /after 1 of 2/],
    [
      'it ended in an error',
      result({ status: 'ERROR', error: 'quota' }),
      1,
      /ended in an error: quota/,
    ],
    ['it timed out', done({ finished_reason: 'print_timeout' }), 1, /print_timeout/],
    [
      'its answer did not pass the schema',
      result({ status: 'SUCCESS', response: 'I am blocked.' }),
      1,
      /no answer that passes the verdict schema/,
    ],
    ['its answer is not an object', done({ structured_output: [] }), 1, /no answer that passes/],
  ])('throws when %s', (_name, output, parts, message) => {
    expect(() => verdictFrom(output, parts)).toThrow(message);
  });
});
