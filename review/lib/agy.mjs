// The second reviewer (issue 25): `gemini-4-neon-high` through the Antigravity CLI, `agy`, chosen
// per run with `--reviewer gemini`. It gets the same review pack as the first reviewer, and its
// verdict is judged by the same code.
//
// What was learned of agy 1.5.30 by trying it:
// - Print mode takes its prompt only as an argument, and a plain-text standard input is ignored.
//   With `--input-format stream-json` it reads one NDJSON message per line from standard input
//   and runs one turn for each. So the pack goes there, from a file.
// - One message is cut after about 200 KB (the model sees "<truncated … bytes>"), and several text
//   blocks in one message are cut the same way. So the pack is split at line ends into parts of
//   at most PART_BYTES, one message, and one turn, each. All parts stay in the conversation.
// - A message takes text blocks only, so the pack's images cannot be handed over. The pack says
//   so for each image.
// - With `--json-schema`, the answer of the last turn is in the last `result` event, as
//   `structured_output`. An answer that does not pass the schema comes back without it, and a
//   `--print-timeout` comes back with `finished_reason: "print_timeout"`. Both exit 0, so both are
//   checked here.
// - In print mode a tool that needs permission is denied, since no one can be asked. Under
//   `toolPermission: "strict"` every tool action needs it, reads included; deny rules apply in
//   every mode. It runs in an empty temporary directory, with no directory added.

export const GEMINI = 'gemini-4-neon-high';
export const PART_BYTES = 150_000;
const PRINT_TIMEOUT = '50m'; // under the hour after which exec stops any command

export const SETTINGS = JSON.stringify({
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  enableTerminalSandbox: true,
  permissions: { deny: ['write_file(*)', 'command(*)', 'read_file(*)'] },
});

export function agyArguments({ schemaPath }) {
  return [
    '--model',
    GEMINI,
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--json-schema',
    schemaPath,
    '--print-timeout',
    PRINT_TIMEOUT,
    '--sandbox',
    '--disable-slash-commands',
    '--settings',
    SETTINGS,
  ];
}

const size = (text) => Buffer.byteLength(text);

// Cuts the text at line ends into parts of at most `limit` bytes; a longer line is cut between
// characters. Joined again, the parts are the text.
function split(text, limit) {
  const parts = [];
  let current = '';
  let bytes = 0;
  const push = () => {
    if (current !== '') parts.push(current);
    current = '';
    bytes = 0;
  };
  for (const line of text.split(/(?<=\n)/)) {
    const lineBytes = size(line);
    if (bytes + lineBytes > limit) push();
    if (lineBytes <= limit) {
      current += line;
      bytes += lineBytes;
      continue;
    }
    for (const character of line) {
      const characterBytes = size(character);
      if (bytes + characterBytes > limit) push();
      current += character;
      bytes += characterBytes;
    }
  }
  push();
  return parts;
}

// What agy reads on standard input: the pack, with a note on the images it was not shown, as one
// NDJSON message per part.
export function agyInput(pack, imagePaths) {
  const note =
    imagePaths.length === 0
      ? ''
      : [
          '',
          '## Images this reviewer was not shown',
          '',
          'This pack says images are attached to it. This reviewer takes text only, so none was attached:',
          ...imagePaths.map(
            (path) =>
              `- ${path}: you were not shown this image. Its text version stands beside it in the proof.`,
          ),
          '',
        ].join('\n');
  const parts = split(`${pack}${note}`, PART_BYTES);
  const lines = parts.map((part, index) => {
    const [number, total] = [index + 1, parts.length];
    const lead =
      total === 1
        ? 'The review pack, whole.'
        : number < total
          ? `Part ${number} of ${total} of the review pack. It continues in the next message: do not answer yet, reply only "received".`
          : `Part ${number} of ${total} of the review pack, the last. You now have all of it: answer it.`;
    return JSON.stringify({
      event: 'user',
      message: { content: [{ type: 'text', text: `${lead}\n\n${part}` }] },
    });
  });
  return { input: `${lines.join('\n')}\n`, parts: parts.length };
}

// The verdict, as JSON text, from what agy printed; throws unless every part had its turn and the
// last answer passed the schema.
export function verdictFrom(output, parts) {
  const results = [];
  for (const line of String(output).split('\n')) {
    try {
      const event = JSON.parse(line);
      if (event?.event === 'result') results.push(event.result ?? {});
    } catch {
      // Not an event line.
    }
  }
  const last = results.at(-1);
  if (last === undefined) throw new Error('The second reviewer gave no result.');
  if (last.status !== 'SUCCESS') {
    throw new Error(`The second reviewer ended in an error: ${last.error ?? last.status}.`);
  }
  if (last.finished_reason !== undefined) {
    throw new Error(`The second reviewer stopped: ${last.finished_reason}.`);
  }
  if (results.length !== parts) {
    throw new Error(`The second reviewer stopped after ${results.length} of ${parts} parts.`);
  }
  const answer = last.structured_output;
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new Error('The second reviewer gave no answer that passes the verdict schema.');
  }
  return { raw: JSON.stringify(answer, null, 2), result: last };
}
