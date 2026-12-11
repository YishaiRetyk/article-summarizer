import { expect, test } from 'vitest';
import { REVIEWER, codexArguments } from './codex.mjs';

const args = codexArguments({
  schemaPath: '/scratch/verdict.schema.json',
  outputPath: '/scratch/verdict.json',
  directory: '/scratch/checkout',
  images: ['/scratch/checkout/proof/1/a.png', '/scratch/checkout/proof/1/b.png'],
});

test('the reviewer is gpt-6.2-sol', () => {
  expect(REVIEWER).toBe('gpt-6.2-sol');
});

test('the arguments are the form that was tried', () => {
  expect(args).toEqual([
    'exec',
    '-m',
    'gpt-6.2-sol',
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '-c',
    'model_reasoning_effort="high"',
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
    '-',
  ]);
});

test('it runs read-only, with the user configuration ignored and nothing kept', () => {
  expect(args[args.indexOf('-s') + 1]).toBe('read-only');
  expect(args).toContain('--ignore-user-config');
  expect(args).toContain('--ephemeral');
});

test('it runs at high reasoning effort', () => {
  expect(args[args.indexOf('model_reasoning_effort="high"') - 1]).toBe('-c');
});

test("the checkout's own AGENTS.md is not loaded as instructions", () => {
  expect(args[args.indexOf('project_doc_max_bytes=0') - 1]).toBe('-c');
});

test('the review pack is read from standard input: the last argument is -, and no argument carries it', () => {
  expect(args.at(-1)).toBe('-');
  expect(args.slice(-3)).toEqual(['-C', '/scratch/checkout', '-']);
});

test('a flag stands between the images and the end, so - is not taken for one more image', () => {
  const none = codexArguments({ schemaPath: 's', outputPath: 'o', directory: 'd', images: [] });
  expect(none).not.toContain('-i');
  expect(none.slice(-3)).toEqual(['-C', 'd', '-']);
});
