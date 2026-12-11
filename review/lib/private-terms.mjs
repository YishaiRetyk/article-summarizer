// The private-term check (spec 13.4): before reviewing, refuse a pull request whose added lines
// or changed file names hold a term from a denylist kept outside the repo. Nothing here returns
// a term or the text of a line, so what is printed or posted can never repeat one.

export const PRIVATE_TERM_DESCRIPTION =
  'A private term was found in this pull request; it was not reviewed.';

// What is said instead when a term is itself a word of the sentence above, or of a line that
// would be printed: a code with no word in it.
export const PRIVATE_TERM_CODE = 'R17';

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

// A function that finds the first of `terms` that occurs in a text, or nothing.
function finder(terms) {
  const known = terms.map(({ term, line }) => ({ line, readings: readings(term) }));
  return (text) => {
    const read = readings(text);
    return known.find((term) => read.some((reading, way) => reading.includes(term.readings[way])));
  };
}

// The first of the candidate texts in which no term occurs, or the empty string when a term
// occurs in every one. Whatever the refusal posts or prints goes through here, so even its own
// fixed words cannot repeat a term.
export function sayWithout(terms, ...candidates) {
  const termIn = finder(terms);
  return candidates.find((candidate) => !termIn(candidate)) ?? '';
}

// `paths` is every changed file name; `sections` is the parsed diff.
export function findPrivateTerms({ terms, paths, sections }) {
  const termIn = finder(terms);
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

// One line for the person running the script. It says where, never what: in words, or, when a
// term is one of those words, as the code and the same numbers (the line of the terms file, the
// number of the changed file, the added line), or not at all.
export function describeMatch(match, terms = []) {
  const file = match.path ?? `changed file number ${match.fileNumber} (its name is private)`;
  const where = match.kind === 'name' ? `the name of ${file}` : `${file}, added line ${match.line}`;
  const numbers = [
    match.termLine,
    match.fileNumber,
    ...(match.kind === 'name' ? [] : [match.line]),
  ];
  return sayWithout(
    terms,
    `Private term (line ${match.termLine} of the terms file) in ${where}.`,
    `${PRIVATE_TERM_CODE} ${numbers.join(' ')}`,
  );
}
