// The build spec in the review pack. The reviewer cannot open docs/spec.md, so the pack carries
// the text of every section that the context pack names on its line "Spec sections that bind
// this pull request".

const LABEL = /spec sections that bind this pull request/i;
const NUMBER = /^\d+(\.\d+)?$/;

function between(first, last) {
  const [a, b] = [first.split('.').map(Number), last.split('.').map(Number)];
  if (a.length !== b.length || a.at(-1) > b.at(-1)) return [first, last];
  if (a.length === 2 && a[0] !== b[0]) return [first, last];
  const ids = [];
  for (let n = a.at(-1); n <= b.at(-1); n += 1) ids.push(a.length === 1 ? `${n}` : `${a[0]}.${n}`);
  return ids;
}

// The sections that line names: "4", "13.4", "A" for an appendix. A whole number means the
// section with its subsections. What stands in brackets after a number only narrows it ("17
// (items 1 and 2)") and is not read: the whole section is carried.
export function namedSections(contextPack) {
  const lines = String(contextPack ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const start = lines.findIndex((line) => LABEL.test(line));
  if (start === -1) return [];
  const paragraph = [lines[start].replace(/^.*?that bind this pull request/i, '')];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || /^\s*(\*\*|#)/.test(line)) break;
    paragraph.push(line);
  }
  const text = paragraph.join(' ').replace(/\([^)]*\)/g, ' ');

  const ids = [];
  const token =
    /appendix\s+([A-Z])\b|(\d+(?:\.\d+)?)\s*(?:to|through|–|-)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)/gi;
  for (const [, appendix, first, last, single] of text.matchAll(token)) {
    if (appendix) ids.push(appendix.toUpperCase());
    else if (first) ids.push(...between(first, last));
    else ids.push(single);
  }
  // "13" already carries "13.4".
  const unique = [...new Set(ids)];
  return unique.filter(
    (id) => !(NUMBER.test(id) && id.includes('.') && unique.includes(id.split('.')[0])),
  );
}

// What a context pack must hold for the pack to be complete: it must be there, and it must have
// the line that names the spec sections. A line that names none is still that line.
export function contextPackProblems(contextPack) {
  if (contextPack === null) return ['The pull request description has no Context pack section.'];
  if (
    !String(contextPack)
      .split(/\r?\n/)
      .some((line) => LABEL.test(line))
  ) {
    return ['The context pack has no "Spec sections that bind this pull request" line.'];
  }
  return [];
}

// Every heading of the spec that opens a numbered section, a subsection or an appendix, with the
// lines it runs over. A line inside a fenced block is never a heading.
function sectionsOf(specText) {
  const lines = String(specText).replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  let fence = null;
  lines.forEach((line, index) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (
        marker &&
        marker[0] === fence[0] &&
        marker.length >= fence.length &&
        line.trim() === marker
      ) {
        fence = null;
      }
      return;
    }
    if (marker) {
      fence = marker;
      return;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!heading) return;
    const title = heading[2];
    const id =
      /^(\d+)\.\s/.exec(title)?.[1] ??
      /^(\d+\.\d+)\s/.exec(title)?.[1] ??
      /^Appendix\s+([A-Z])\b/.exec(title)?.[1] ??
      null;
    headings.push({ id, level: heading[1].length, index });
  });
  return headings.map((heading, position) => {
    const next = headings.slice(position + 1).find((later) => later.level <= heading.level);
    const end = next ? next.index : lines.length;
    return { id: heading.id, text: lines.slice(heading.index, end).join('\n').trim() };
  });
}

// The text of the named sections, in the order of the spec, and the names that the spec has no
// section for. `specText` is null when the checkout has no spec at all.
export function readSections(specText, ids) {
  const sections = specText === null ? [] : sectionsOf(specText);
  const found = sections.filter((section) => section.id !== null && ids.includes(section.id));
  const missing = ids.filter((id) => !found.some((section) => section.id === id));
  return { found, missing };
}
