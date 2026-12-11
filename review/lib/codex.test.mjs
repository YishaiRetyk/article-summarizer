import { expect, test } from 'vitest';
import { REVIEWER, codexArguments } from './codex.mjs';

test('the reviewer is gpt-6.2-sol', () => {
  expect(REVIEWER).toBe('gpt-6.2-sol');
});

test('the arguments are the form that was tried: read-only, ephemeral, user configuration ignored', () => {
  const args = codexArguments({
    schemaPath: '/scratch/verdict.schema.json',
    outputPath: '/scratch/verdict.json',
    directory: '/scratch/checkout',
    images: ['/scratch/checkout/proof/1/a.png', '/scratch/checkout/proof/1/b.png'],
    prompt: '# Review pack',
  });
  expect(args).toEqual([
    'exec',
    '-m',
    'gpt-6.2-sol',
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '-c',
    'project_doc_max_bytes=0',
    '--output-schema',
    '/scratch/verdict.schema.json',
    '-o',
    '/scratch/verdict.json',
    '-i',
    '/scratch/checkout/proof/1/a.png',
    '-i',
    '/scratch/checkout/proof/1/b.png',
    '-C',
    '/scratch/checkout',
    '# Review pack',
  ]);
});

test("the checkout's own AGENTS.md is not loaded as instructions", () => {
  const args = codexArguments({
    schemaPath: 's',
    outputPath: 'o',
    directory: 'd',
    images: [],
    prompt: 'p',
  });
  expect(args[args.indexOf('project_doc_max_bytes=0') - 1]).toBe('-c');
});

test('the prompt is the last argument, and a flag stands between it and any image', () => {
  const args = codexArguments({
    schemaPath: 's',
    outputPath: 'o',
    directory: 'd',
    images: [],
    prompt: 'p',
  });
  expect(args.at(-1)).toBe('p');
  expect(args.slice(-3)).toEqual(['-C', 'd', 'p']);
  expect(args).not.toContain('-i');
});
