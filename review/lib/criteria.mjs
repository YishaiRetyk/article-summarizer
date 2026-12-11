// The numbered acceptance criteria of an issue: the numbered list under the heading
// "Acceptance criteria". The reviewer marks each number, and the status is a pass only when the
// verdict carries exactly these numbers.

// Headings and list items as Markdown reads them: indented by at most three spaces.
const HEADING = /^ {0,3}(#{1,6})\s+acceptance criteria\s*#*\s*$/i;
const ANY_HEADING = /^( {0,3})(#{1,6})\s/;
const ITEM = /^( {0,3})(\d{1,9})[.)]\s+(.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// The lines of the body, each marked as code when it is inside a fenced block. A heading or a
// number in an example is not the issue's own.
function readLines(body) {
  let fence = null; // the marker that opened the block we are in
  return String(body ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((text) => {
      const marker = FENCE.exec(text)?.[1];
      if (fence === null && marker) {
        fence = marker;
        return { text, code: true };
      }
      if (fence !== null) {
        const closes = marker && marker[0] === fence[0] && marker.length >= fence.length;
        if (closes && text.trim() === marker) fence = null;
        return { text, code: true };
      }
      return { text, code: false };
    });
}

export function parseCriteria(issueBody) {
  const lines = readLines(issueBody);
  const headings = lines.flatMap((line, index) =>
    !line.code && HEADING.test(line.text) ? [index] : [],
  );
  if (headings.length === 0) {
    throw new Error('The linked issue has no "Acceptance criteria" heading.');
  }
  if (headings.length > 1) {
    throw new Error('The linked issue has more than one "Acceptance criteria" heading.');
  }

  const level = HEADING.exec(lines[headings[0]].text)[1].length;
  const criteria = [];
  let open = false; // true while lines still belong to the last item
  let nestedFrom = 0; // a numbered line indented this far belongs to the last item
  for (const { text, code } of lines.slice(headings[0] + 1)) {
    // A heading that is indented far enough sits inside the last item, and is read as its text.
    // Otherwise a heading of the level of "Acceptance criteria", or of a higher one, ends the
    // list; a deeper subheading only ends the item before it.
    const heading = code ? null : ANY_HEADING.exec(text);
    if (heading && (criteria.length === 0 || heading[1].length < nestedFrom)) {
      if (heading[2].length <= level) break;
      // What follows the subheading is a new list: the item before it nests nothing any more.
      open = false;
      nestedFrom = Infinity;
      continue;
    }
    const item = code ? null : ITEM.exec(text);
    if (item && (criteria.length === 0 || item[1].length < nestedFrom)) {
      criteria.push({ number: Number(item[2]), text: item[3].trim() });
      nestedFrom = item[1].length + item[2].length + 2;
      open = true;
    } else if (text.trim() === '') {
      open = false;
    } else if (criteria.length > 0 && (open || code || /^\s/.test(text))) {
      criteria.at(-1).text += ` ${text.trim()}`;
    }
  }

  if (criteria.length === 0) {
    throw new Error('The linked issue has no numbered acceptance criteria.');
  }
  const numbers = criteria.map((criterion) => criterion.number);
  if (new Set(numbers).size !== numbers.length) {
    throw new Error('The linked issue numbers two acceptance criteria alike.');
  }
  return criteria;
}
