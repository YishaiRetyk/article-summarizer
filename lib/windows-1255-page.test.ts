import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { extractArticle } from './extract/extract';
import { createSafeFetch, type SafeFetch } from './fetch/safe-fetch';
import { startLocalSite, type LocalSite } from './fetch/testing/local-site';
import { startStubNameserver, type StubNameserver } from './fetch/testing/stub-nameserver';
import { windows1255 } from './fetch/testing/windows-1255';

// Criterion 7, end to end: a server sends a Hebrew article as windows-1255 bytes; safeFetch
// decodes it by the response's charset; extraction returns the title and the text in correct
// Hebrew.

const TITLE = 'העיר העתיקה מתעוררת לחיים חדשים';
const PARAGRAPHS = [
  'העיר העתיקה מתעוררת מוקדם בבוקר. בעלי החנויות פותחים את התריסים, מסדרים את הסחורה על המדפים ומחכים לקונים הראשונים. ריח של לחם טרי עולה מן המאפייה שבפינת הרחוב, והילדים ממהרים לבית הספר עם תיקים כבדים על הגב.',
  'בשנים האחרונות חזרו לשכונה משפחות צעירות רבות. הן שיפצו בתים ישנים, נטעו עצים בחצרות והקימו גינה קהילתית ליד התחנה הישנה. התושבים הוותיקים מספרים כי הרחובות שקטים פחות מבעבר, אבל גם שמחים הרבה יותר.',
  'העירייה מתכננת כעת לסלול שביל אופניים חדש לאורך הנחל ולהוסיף ספסלים ותאורה. לדברי מהנדס העיר, העבודות יתחילו בחודש הבא ויימשכו כחצי שנה. עלות הפרויקט כולו נאמדת בשלושה מיליון שקלים, ורובה תגיע מתקציב המדינה.',
];

function hebrewPage(meta: string): string {
  const body = PARAGRAPHS.map((paragraph) => `<p>${paragraph}</p>`).join('\n');
  return `<!doctype html><html lang="he" dir="rtl"><head>${meta}<title>${TITLE}</title></head><body><article>${body}</article></body></html>`;
}

const URL_OF_PAGE = 'http://news.example.test/ir/atika';
const ADDRESS = '93.184.216.34';

let nameserver: StubNameserver;
let site: LocalSite;
let safeFetch: SafeFetch;

beforeAll(async () => {
  nameserver = await startStubNameserver();
  site = await startLocalSite();
});
afterAll(async () => {
  await site.stop();
  await nameserver.stop();
});
beforeEach(() => {
  nameserver.reset();
  site.reset();
  nameserver.set('news.example.test', { a: [ADDRESS] });
  safeFetch = createSafeFetch({ openSocket: site.openSocket });
});

async function fetchAndExtract(contentType: string, meta: string) {
  const bytes = windows1255(hebrewPage(meta));
  site.on('news.example.test', (_request, response) => {
    response.writeHead(200, { 'content-type': contentType }).end(bytes);
  });
  const fetched = await safeFetch(URL_OF_PAGE, {
    appUrl: 'https://app.example',
    signal: new AbortController().signal,
  });
  if (!fetched.ok) throw new Error(`the fetch failed: ${fetched.kind}`);
  return { html: fetched.html, extraction: extractArticle(fetched.html, URL_OF_PAGE) };
}

describe('a windows-1255 page decodes to correct Hebrew', () => {
  test('the page on the wire is windows-1255: one byte a letter, and not readable as UTF-8', () => {
    const bytes = windows1255(hebrewPage(''));
    expect(bytes.length).toBe(hebrewPage('').length);
    expect(new TextDecoder('utf-8').decode(bytes)).not.toContain('העיר');
  });

  test.each([
    ['the charset in the Content-Type header', 'text/html; charset=windows-1255', ''],
    ['the charset in a <meta charset>', 'text/html', '<meta charset="windows-1255">'],
    [
      'the charset in a <meta http-equiv>',
      'text/html',
      '<meta http-equiv="Content-Type" content="text/html; charset=windows-1255">',
    ],
    [
      'the header, against a <meta> that says UTF-8',
      'text/html; charset=windows-1255',
      '<meta charset="utf-8">',
    ],
  ])('with %s', async (_case, contentType, meta) => {
    const { html, extraction } = await fetchAndExtract(contentType, meta);

    expect(html).toBe(hebrewPage(meta));
    expect(extraction).toEqual({
      ok: true,
      title: TITLE,
      text: PARAGRAPHS.join('\n\n'),
      truncated: false,
      chars: PARAGRAPHS.join('\n\n').length,
    });
    expect(extraction.ok && extraction.chars).toBeGreaterThanOrEqual(500);
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });
});
