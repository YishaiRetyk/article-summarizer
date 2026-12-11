// The numbered acceptance criteria of an issue: the numbered list under the heading
// "Acceptance criteria". The reviewer marks each number, and the status is a pass only when the
// verdict carries exactly these numbers.

const HEADING = /^#{1,6}\s+acceptance criteria\s*$/i;
const ANY_HEADING = /^#{1,6}\s/;
// A list item as Markdown reads it: up to three spaces, a number, a full stop or a bracket.
const ITEM = /^( {0,3})(\d{1,9})[.)]\s+(.*)$/;

export function parseCriteria(issueBody) {
  const lines = String(issueBody ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const start = lines.findIndex((line) => HEADING.test(line.trim()));
  if (start === -1) {
    throw new Error('The linked issue has no "Acceptance criteria" heading.');
  }

  const criteria = [];
  let open = false; // true while lines still belong to the last item
  let nestedFrom = 0; // a numbered line indented this far belongs to the last item
  for (const line of lines.slice(start + 1)) {
    if (ANY_HEADING.test(line)) break;
    const item = ITEM.exec(line);
    if (item && (criteria.length === 0 || item[1].length < nestedFrom)) {
      criteria.push({ number: Number(item[2]), text: item[3].trim() });
      nestedFrom = item[1].length + item[2].length + 2;
      open = true;
    } else if (line.trim() === '') {
      open = false;
    } else if (criteria.length > 0 && (open || /^\s/.test(line))) {
      criteria.at(-1).text += ` ${line.trim()}`;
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
