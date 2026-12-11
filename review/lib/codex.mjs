// How the reviewer is run (spec 13.1 and 13.4): `codex exec`, read-only, in a checkout of the
// pull request's head, at high reasoning effort, with the user's own Codex configuration ignored
// and nothing kept on disk. The last argument, `-`, makes it read the review pack from standard
// input; the caller gives it a file there.
//
// Codex would also load the checkout's own AGENTS.md as instructions, and that file comes from
// the pull request under review. So project documents are turned off here, and the review pack
// carries AGENTS.md as it is on main.

export const REVIEWER = 'gpt-6.2-sol';

export function codexArguments({ schemaPath, outputPath, directory, images }) {
  return [
    'exec',
    '-m',
    REVIEWER,
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '-c',
    'model_reasoning_effort="high"',
    '-c',
    'project_doc_max_bytes=0',
    '--output-schema',
    schemaPath,
    '-o',
    outputPath,
    // Each image gets its own -i, and -C follows: -i takes every value up to the next flag.
    ...images.flatMap((image) => ['-i', image]),
    '-C',
    directory,
    '-',
  ];
}
