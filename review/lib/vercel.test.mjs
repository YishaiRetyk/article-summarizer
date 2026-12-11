import { describe, expect, test } from 'vitest';
import { recorded, text } from './fixtures.mjs';
import { readDeployment } from './vercel.mjs';

function answering(output) {
  const calls = [];
  const exec = (command, args) => {
    calls.push([command, ...args]);
    return output;
  };
  return { exec, calls };
}

describe('readDeployment', () => {
  test('asks the vercel CLI for the deployment by its id, in the team of the project, as JSON', () => {
    const { exec, calls } = answering(text.inspectPreview);
    const deployment = readDeployment(exec, 'TRoevtMFRGBBqdu7H7ix9Xo9sT7P');
    expect(calls).toEqual([
      ['vercel', 'inspect', 'dpl_TRoevtMFRGBBqdu7H7ix9Xo9sT7P', '--scope', 'retyk', '--json'],
    ]);
    expect(deployment).toEqual(recorded.inspectPreview());
    expect(deployment.target).toBe('preview');
  });

  test('the recorded production deployment says production', () => {
    const { exec } = answering(text.inspectProduction);
    expect(readDeployment(exec, 'B5eLLtb6RAUdr94zh1HvGu6rjQcz')).toMatchObject({
      id: 'dpl_B5eLLtb6RAUdr94zh1HvGu6rjQcz',
      name: 'article-summarizer',
      target: 'production',
    });
  });

  test('throws when the answer is not JSON', () => {
    const { exec } = answering('Error: not logged in');
    expect(() => readDeployment(exec, 'TRoevtMFRGBBqdu7H7ix9Xo9sT7P')).toThrow();
  });

  test('never passes anything but a deployment id to the CLI', () => {
    const { exec, calls } = answering('{}');
    expect(() => readDeployment(exec, '--token=x')).toThrow(/Not a deployment id/);
    expect(() => readDeployment(exec, 'a b')).toThrow(/Not a deployment id/);
    expect(calls).toEqual([]);
  });
});
