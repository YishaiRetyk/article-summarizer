// Reads a unified diff in git's format: one section per file, with each added line and its line
// number in the new file, and the number of removed lines. The reviewer cannot run git, so the diff is carried to it as text.

// git quotes a path that holds special or non-ASCII bytes: "a/caf\303\251.txt".
function unquote(path) {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const simple = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 };
  const bytes = [];
  const inner = path.slice(1, -1);
  for (let index = 0; index < inner.length; index += 1) {
    if (inner[index] !== '\\') {
      bytes.push(...Buffer.from(inner[index], 'utf8'));
      continue;
    }
    const octal = /^[0-7]{3}/.exec(inner.slice(index + 1));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      index += 3;
    } else {
      index += 1;
      bytes.push(simple[inner[index]] ?? inner.charCodeAt(index));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

// "a/x" or "b/x" of a ---/+++ line; null for /dev/null.
function sidePath(text) {
  const path = unquote(text.replace(/\t.*$/, ''));
  return path === '/dev/null' ? null : path.replace(/^[ab]\//, '');
}

// The header names the path twice ("a/x b/x") unless the file was renamed; a rename is named by
// its own "rename from" and "rename to" lines, read below.
function headerPath(line) {
  const rest = line.slice('diff --git '.length);
  if (rest.startsWith('"')) {
    const first = /^"(?:[^"\\]|\\.)*"/.exec(rest);
    return first ? unquote(first[0]).replace(/^a\//, '') : rest;
  }
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === ' ' && rest.startsWith('a/')) {
    return rest.slice(2, half);
  }
  return rest.replace(/^a\//, '');
}

const BINARY_NOTE = /^Binary files .* differ$/;

export function parseDiff(diff) {
  const sections = [];
  let section = null;
  let inHunk = false;
  let newLine = 0;

  for (const line of String(diff ?? '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      section = {
        path: headerPath(line),
        previousPath: null,
        added: [],
        removed: 0,
        lines: [line],
      };
      sections.push(section);
      inHunk = false;
      continue;
    }
    if (!section) continue;
    section.lines.push(line);

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      inHunk = true;
      newLine = Number(hunk[1]);
    } else if (inHunk) {
      if (line.startsWith('+')) {
        section.added.push({ line: newLine, text: line.slice(1) });
        newLine += 1;
      } else if (line.startsWith('-')) {
        section.removed += 1;
      } else if (!line.startsWith('\\')) {
        newLine += 1;
      }
    } else if (line.startsWith('rename from ')) {
      section.previousPath = unquote(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      section.path = unquote(line.slice('rename to '.length));
    } else if (line.startsWith('--- ')) {
      const path = sidePath(line.slice(4));
      if (path !== null && path !== section.path) section.previousPath = path;
    } else if (line.startsWith('+++ ')) {
      const path = sidePath(line.slice(4));
      if (path !== null) section.path = path;
    }
  }

  return sections.map(({ lines, ...rest }) => {
    const text = lines.join('\n');
    // A file with a NUL byte is not text to show a reader. Its added lines are kept all the same:
    // the private-term check reads every one.
    const binary = text.includes('\0') || lines.some((line) => BINARY_NOTE.test(line));
    return { ...rest, binary, text };
  });
}

// Every path a diff touches, old names included.
export function pathsIn(sections) {
  return [
    ...new Set(sections.flatMap((section) => [section.path, section.previousPath]).filter(Boolean)),
  ];
}
