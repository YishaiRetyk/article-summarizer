// How the reviewer is run (spec 13.1 and 13.4): `codex exec`, read-only, in a checkout of the
// pull request's head, with the user's own Codex configuration ignored and nothing kept on disk.
// The caller runs it with standard input closed.

export const REVIEWER = 'gpt-6.2-sol';

export function codexArguments({ schemaPath, outputPath, directory, images, prompt }) {
  return [
    'exec',
    '-m',
    REVIEWER,
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '--output-schema',
    schemaPath,
    '-o',
    outputPath,
    // Each image gets its own -i, and -C follows: -i takes every value up to the next flag.
    ...images.flatMap((image) => ['-i', image]),
    '-C',
    directory,
    prompt,
  ];
}
