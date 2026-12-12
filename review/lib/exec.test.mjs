import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createExec } from './exec.mjs';

const exec = createExec(process.cwd());
const node = process.execPath;
const echoInput =
  "let seen = ''; process.stdin.on('data', (chunk) => (seen += chunk)); process.stdin.on('end', () => console.log(`end of input after ${seen.length} characters`));";
const whereFromStdin =
  "const fs = require('node:fs'); console.log(fs.readlinkSync('/proc/self/fd/0'), fs.fstatSync(0).isFile());";

const directory = mkdtempSync(join(tmpdir(), 'exec-test-'));
const pack = join(directory, 'review-pack.md');
const content = '# Review pack\n\nEverything the reviewer sees.\n';
writeFileSync(pack, content);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe('exec', () => {
  test('feeds a file as standard input: the child reads all of it, and then it ends', () => {
    expect(exec(node, ['-e', echoInput], { stdinFile: pack })).toBe(
      `end of input after ${content.length} characters\n`,
    );
  });

  test('that standard input is the file itself, not a pipe that someone must close', () => {
    expect(exec(node, ['-e', whereFromStdin], { stdinFile: pack })).toBe(`${pack} true\n`);
  });

  test('closes standard input when there is nothing to send, so a child that reads it ends at once', () => {
    expect(exec(node, ['-e', echoInput])).toBe('end of input after 0 characters\n');
    expect(exec(node, ['-e', whereFromStdin])).toBe('/dev/null false\n');
  });

  test('sends input when it is given', () => {
    expect(exec(node, ['-e', echoInput], { input: 'verdict' })).toBe(
      'end of input after 7 characters\n',
    );
  });

  test('throws when the file to feed does not exist, before the command runs', () => {
    expect(() =>
      exec(node, ['-e', echoInput], { stdinFile: join(directory, 'missing') }),
    ).toThrow();
  });

  test('returns standard output', () => {
    expect(exec(node, ['-e', "console.log('out')"])).toBe('out\n');
  });

  test('returns it byte for byte when asked for bytes', () => {
    const output = exec(node, ['-e', 'process.stdout.write(Buffer.from([0x89, 0x00, 0xff]))'], {
      bytes: true,
    });
    expect(Buffer.isBuffer(output)).toBe(true);
    expect([...output]).toEqual([0x89, 0x00, 0xff]);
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

  test('runs in another directory when one is given for that command', () => {
    const run = createExec('/');
    expect(run(node, ['-e', 'console.log(process.cwd())'], { cwd: directory })).toBe(
      `${directory}\n`,
    );
    expect(run(node, ['-e', 'console.log(process.cwd())'])).toBe('/\n');
  });
});
