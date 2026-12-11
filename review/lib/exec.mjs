// Runs a command and returns its standard output; throws when it fails. Standard input is closed
// unless there is input to send, so the reviewer, which is never sent any, cannot wait on it.

import { spawnSync } from 'node:child_process';

export function createExec(cwd) {
  return function exec(command, args, { input, show = false, quiet = false } = {}) {
    const result = spawnSync(command, args, {
      cwd,
      encoding: 'utf8',
      input,
      stdio: [
        input === undefined ? 'ignore' : 'pipe',
        show ? 'inherit' : 'pipe',
        quiet ? 'ignore' : 'inherit',
      ],
      maxBuffer: 256 * 1024 * 1024,
      timeout: 30 * 60_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`${command} ${args[0]} exited with ${result.status ?? result.signal}.`);
    }
    return result.stdout ?? '';
  };
}
