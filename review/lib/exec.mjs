// Runs a command and returns its standard output, as text or, with `bytes`, as a Buffer; throws
// when it fails. Standard input is one of three things, none of which can leave the child
// waiting: a file (`stdinFile`), which ends; text to send (`input`), after which the pipe is
// closed; or nothing at all, when it is closed. `cwd` runs that one command in another directory.

import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';

export function createExec(cwd) {
  return function exec(
    command,
    args,
    { input, stdinFile, show = false, quiet = false, bytes = false, cwd: directory = cwd } = {},
  ) {
    const file = stdinFile === undefined ? null : openSync(stdinFile, 'r');
    try {
      const result = spawnSync(command, args, {
        cwd: directory,
        encoding: bytes ? 'buffer' : 'utf8',
        input: file === null ? input : undefined,
        stdio: [
          file ?? (input === undefined ? 'ignore' : 'pipe'),
          show ? 'inherit' : 'pipe',
          quiet ? 'ignore' : 'inherit',
        ],
        maxBuffer: 256 * 1024 * 1024,
        timeout: 60 * 60_000,
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error(`${command} ${args[0]} exited with ${result.status ?? result.signal}.`);
      }
      return result.stdout ?? (bytes ? Buffer.alloc(0) : '');
    } finally {
      if (file !== null) closeSync(file);
    }
  };
}
