import { describe, expect, test } from 'vitest';
import { createExec } from './exec.mjs';

const exec = createExec(process.cwd());
const node = process.execPath;
const echoInput =
  "let seen = ''; process.stdin.on('data', (chunk) => (seen += chunk)); process.stdin.on('end', () => console.log(`end of input after ${seen.length} characters`));";

describe('exec', () => {
  test('closes standard input when there is nothing to send, so a child that reads it ends at once', () => {
    expect(exec(node, ['-e', echoInput])).toBe('end of input after 0 characters\n');
  });

  test('gives the child /dev/null as its standard input, as `< /dev/null` does', () => {
    const whereFromStdin = "console.log(require('node:fs').readlinkSync('/proc/self/fd/0'))";
    expect(exec(node, ['-e', whereFromStdin])).toBe('/dev/null\n');
    expect(exec(node, ['-e', whereFromStdin], { input: 'x' })).not.toBe('/dev/null\n');
  });

  test('sends input when it is given', () => {
    expect(exec(node, ['-e', echoInput], { input: 'verdict' })).toBe(
      'end of input after 7 characters\n',
    );
  });

  test('returns standard output', () => {
    expect(exec(node, ['-e', "console.log('out')"])).toBe('out\n');
  });

  test('throws when the command exits with an error', () => {
    expect(() => exec(node, ['-e', 'process.exit(3)'])).toThrow(/exited with 3/);
  });

  test('throws when the command does not exist', () => {
    expect(() => exec('no-such-command-for-this-test', [])).toThrow();
  });

  test('runs in the directory it was created for', () => {
    expect(createExec('/').call(null, node, ['-e', 'console.log(process.cwd())'])).toBe('/\n');
  });
});
