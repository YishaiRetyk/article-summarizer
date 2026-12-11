// The private-term check (spec 13.4): before reviewing, refuse a pull request whose added lines
// or changed file names hold a term from a denylist kept outside the repo. Nothing here returns
// a term or the text of a line, so what is printed or posted can never repeat one.

export const PRIVATE_TERM_DESCRIPTION =
  'A private term was found in this pull request; it was not reviewed.';

// Case is ignored by comparing in capitals, made from lower case. Lower case alone depends on
// where a letter stands in its word (a Greek sigma at the end of one); capitals alone keep a
// capital sharp S apart from the two letters it stands for.
const caseless = (text) => String(text).toLowerCase().toUpperCase();

// The same text read three ways: as it is written, composed and decomposed. A term is found
// when it is found in any of the three, so normalizing can add a match and never hide one: an
// accent that composes with the last letter of a term in the line leaves the written form.
const READINGS = [
  (text) => caseless(text),
  (text) => caseless(String(text).normalize('NFKC')),
  (text) => caseless(String(text).normalize('NFKD')),
];
const readings = (text) => READINGS.map((read) => read(text));

// One term per line; case is ignored. Blank lines and lines that start with # are skipped. A
// term that itself starts with # is written with a backslash before it: \#launch.
export function parseTerms(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((raw, index) => ({ raw: raw.trim(), line: index + 1 }))
    .filter(({ raw }) => raw !== '' && !raw.startsWith('#'))
    .map(({ raw, line }) => ({ term: raw.startsWith('\\#') ? raw.slice(1) : raw, line }));
}

// `paths` is every changed file name; `sections` is the parsed diff.
export function findPrivateTerms({ terms, paths, sections }) {
  const known = terms.map(({ term, line }) => ({ line, readings: readings(term) }));
  const termIn = (text) => {
    const read = readings(text);
    return known.find((term) => read.some((reading, way) => reading.includes(term.readings[way])));
  };
  const matches = [];

  paths.forEach((path, index) => {
    const hit = termIn(path);
    if (hit) matches.push({ kind: 'name', path: null, fileNumber: index + 1, termLine: hit.line });
  });

  for (const section of sections) {
    // A path that itself holds a term is never named.
    const path = termIn(section.path) ? null : section.path;
    const fileNumber = paths.indexOf(section.path) + 1;
    for (const added of section.added) {
      const hit = termIn(added.text);
      if (hit) {
        matches.push({ kind: 'line', path, fileNumber, line: added.line, termLine: hit.line });
      }
    }
  }
  return matches;
}

// One line for the person running the script. It says where, never what.
export function describeMatch(match) {
  const file = match.path ?? `changed file number ${match.fileNumber} (its name is private)`;
  const where = match.kind === 'name' ? `the name of ${file}` : `${file}, added line ${match.line}`;
  return `Private term (line ${match.termLine} of the terms file) in ${where}.`;
}
