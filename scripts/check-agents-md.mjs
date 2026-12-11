#!/usr/bin/env node
// Exits non-zero unless AGENTS.md is a byte copy of CLAUDE.md.
// CI and the pre-commit hook both run it. Usage: node scripts/check-agents-md.mjs [directory]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function checkAgentsMd(directory) {
  let claude;
  let agents;
  try {
    claude = readFileSync(join(directory, 'CLAUDE.md'));
    agents = readFileSync(join(directory, 'AGENTS.md'));
  } catch (error) {
    return { ok: false, message: `Cannot read ${error.path}.` };
  }
  if (!claude.equals(agents)) {
    return { ok: false, message: 'AGENTS.md differs from CLAUDE.md. Run: cp CLAUDE.md AGENTS.md' };
  }
  return { ok: true, message: 'AGENTS.md is a byte copy of CLAUDE.md.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = checkAgentsMd(process.argv[2] ?? process.cwd());
  (result.ok ? console.log : console.error)(result.message);
  process.exit(result.ok ? 0 : 1);
}
