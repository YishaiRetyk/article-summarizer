// Gate files define the gate itself (spec 13.4): the CI workflow with the scripts it runs, the
// review script with the reviewer's instructions and the verdict schema, and the ruleset
// definition. A pull request that changes one is merged by the human, never automatically.

export const GATE_DIRECTORIES = [
  '.github/workflows/',
  'scripts/ci/',
  'review/',
  '.github/rulesets/',
];

export function isGateFile(path) {
  const clean = String(path).replace(/^(\.\/)+/, '');
  return GATE_DIRECTORIES.some((directory) => clean.startsWith(directory));
}

export function gateFilesIn(paths) {
  return [...new Set(paths.filter(isGateFile))].sort();
}
