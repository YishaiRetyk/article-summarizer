import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// linkedom as it is, with its parser watched: a document over the cap must never reach it.
vi.mock('linkedom', async (importOriginal) => {
  const linkedom = await importOriginal<typeof import('linkedom')>();
  return { ...linkedom, parseHTML: vi.fn(linkedom.parseHTML) };
});

import { parseHTML } from 'linkedom';
import { countCharacters } from '../characters';
import {
  MAX_DOCUMENT_DEPTH,
  MAX_DOCUMENT_ELEMENTS,
  MAX_TEXT_CHARS,
  MAX_TITLE_CHARS,
  MIN_TEXT_CHARS,
} from '../limits';
import { extractArticle } from './extract';

const URL_OF_PAGE = 'https://news.example.com/world/a-story';

/** A page around an article body, with the given <title>. */
function pageWith(body: string, title = 'A story about the harbour'): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><nav><a href="/">Home</a> <a href="/world">World</a></nav><article>${body}</article><footer><p>© Example News</p></footer></body></html>`;
}

/** A sentence-like paragraph of exactly `chars` characters: words of five letters, then a full stop. */
function paragraphOf(chars: number, word = 'lorem'): string {
  const words = `${word} `.repeat(Math.ceil(chars / (word.length + 1)));
  return `${words.slice(0, chars - 1)}.`;
}

function extracted(html: string, url = URL_OF_PAGE) {
  const result = extractArticle(html, url);
  if (!result.ok) throw new Error('the page was unreadable');
  return result;
}

beforeEach(() => {
  vi.mocked(parseHTML).mockClear();
});

describe('nothing readable', () => {
  test('a script-only page', () => {
    const shell =
      '<!doctype html><html><head><title>News app</title><script src="/static/runtime.js"></script></head>' +
      '<body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript>' +
      '<script>window.__STATE__={"route":"/world/a-story","user":null};</script><script src="/static/main.js"></script></body></html>';
    expect(extractArticle(shell, URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
  });

  test('a page whose text is 156 characters', () => {
    const text = paragraphOf(156);
    expect(text).toHaveLength(156);
    expect(extractArticle(pageWith(`<p>${text}</p>`), URL_OF_PAGE)).toEqual({
      ok: false,
      kind: 'unreadable',
    });
  });

  test('a login wall', () => {
    const wall =
      '<h1>Sign in to continue</h1><p>This article is for subscribers.</p>' +
      '<form><label>Email <input type="email"></label><label>Password <input type="password"></label><button>Sign in</button></form>';
    expect(extractArticle(pageWith(wall), URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
  });

  test('text one character under the floor of 500', () => {
    const html = pageWith(`<p>${paragraphOf(MIN_TEXT_CHARS - 1)}</p>`);
    expect(extractArticle(html, URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
  });

  test('text of exactly 500 characters is readable', () => {
    const text = paragraphOf(MIN_TEXT_CHARS);
    expect(extracted(pageWith(`<p>${text}</p>`))).toMatchObject({
      text,
      chars: 500,
      truncated: false,
    });
  });

  test('the floor counts characters, not UTF-16 units: 300 emoji are 600 units and unreadable', () => {
    const html = pageWith(`<p>${'😀'.repeat(300)}</p>`);
    expect('😀'.repeat(300)).toHaveLength(600);
    expect(extractArticle(html, URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
  });

  test('an empty document', () => {
    expect(extractArticle('', URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
  });
});

describe('the text keeps its paragraphs', () => {
  test('one paragraph per block element, with the whitespace inside each collapsed', () => {
    const filler = paragraphOf(520);
    const body =
      '<h2>The   harbour\n at dawn</h2>' +
      '<p>  Boats   leave\n\tbefore&nbsp;&nbsp;light,   and <b>come back</b> at <a href="/noon">noon</a>.  </p>' +
      '<p>A line<br>broken in two.</p>' +
      '<ul><li>First   catch<ul><li>Nested catch</li></ul></li><li>Second\ncatch</li></ul>' +
      '<blockquote><p>We have always   fished here.</p>Said the harbour master.</blockquote>' +
      '<pre>tide   06:12\n  tide   18:40</pre>' +
      '<table><tr><td>Cod</td><td>12  tonnes</td></tr></table>' +
      `<p>${filler}</p>`;

    const { text, truncated, chars } = extracted(pageWith(body));

    expect(text.split('\n\n')).toEqual([
      'The harbour at dawn',
      'Boats leave before light, and come back at noon.',
      'A line broken in two.',
      'First catch',
      'Nested catch',
      'Second catch',
      'We have always fished here.',
      'Said the harbour master.',
      'tide 06:12 tide 18:40',
      'Cod',
      '12 tonnes',
      filler,
    ]);
    expect(truncated).toBe(false);
    expect(chars).toBe(countCharacters(text));
  });

  test('only the article: navigation, footer, scripts and styles are left out', () => {
    const body = `<style>p { color: red }</style><p>${paragraphOf(600)}</p><script>track("view")</script>`;
    const { text } = extracted(pageWith(body));
    expect(text).toBe(paragraphOf(600));
  });

  test('a character the database cannot store is dropped', () => {
    const body = `<p>Before\u0000after. ${paragraphOf(600)}</p>`;
    expect(extracted(pageWith(body)).text).toBe(`Beforeafter. ${paragraphOf(600)}`);
  });
});

describe('a long text is cut at a paragraph boundary at or under 30,000 characters', () => {
  /** Forty paragraphs of 999 characters, each starting with its own number. */
  const paragraphs = Array.from({ length: 40 }, (_, index) =>
    `Paragraph ${String(index + 1).padStart(2, '0')}. ${paragraphOf(999)}`
      .slice(0, 998)
      .concat('.'),
  );
  const longArticle = pageWith(paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('\n'));

  test('the start is kept, whole paragraphs only, and the result is flagged', () => {
    const { text, truncated, chars } = extracted(longArticle);

    // 29 paragraphs of 999 characters and 28 breaks of two are 29,027; a thirtieth would make
    // 30,028.
    expect(text).toBe(paragraphs.slice(0, 29).join('\n\n'));
    expect(truncated).toBe(true);
    expect(chars).toBe(29_027);
    expect(chars).toBeLessThanOrEqual(MAX_TEXT_CHARS);
    expect(text.startsWith('Paragraph 01.')).toBe(true);
    expect(text.endsWith(paragraphs[28])).toBe(true);
    expect(text).not.toContain('Paragraph 30.');
  });

  test('a text of exactly 30,000 characters is not cut', () => {
    // Three paragraphs: 9,998 + 2 + 9,998 + 2 + 10,000.
    const exact = [paragraphOf(9_998), paragraphOf(9_998), paragraphOf(10_000)];
    const { text, truncated, chars } = extracted(
      pageWith(exact.map((p) => `<p>${p}</p>`).join('')),
    );

    expect(chars).toBe(MAX_TEXT_CHARS);
    expect(truncated).toBe(false);
    expect(text).toBe(exact.join('\n\n'));
  });

  test('one character more, and the last paragraph goes', () => {
    const over = [paragraphOf(9_998), paragraphOf(9_998), paragraphOf(10_001)];
    const { text, truncated, chars } = extracted(pageWith(over.map((p) => `<p>${p}</p>`).join('')));

    expect(truncated).toBe(true);
    expect(text).toBe(over.slice(0, 2).join('\n\n'));
    expect(chars).toBe(19_998);
  });

  test('paragraphs that fill the limit exactly are all kept, and what follows goes', () => {
    const full = [paragraphOf(9_998), paragraphOf(9_998), paragraphOf(10_000), paragraphOf(700)];
    const { text, truncated, chars } = extracted(pageWith(full.map((p) => `<p>${p}</p>`).join('')));

    expect(truncated).toBe(true);
    expect(text).toBe(full.slice(0, 3).join('\n\n'));
    expect(chars).toBe(MAX_TEXT_CHARS);
  });

  test('a short article is whole and not flagged', () => {
    const short = [paragraphOf(400), paragraphOf(400)];
    const { text, truncated, chars } = extracted(
      pageWith(short.map((p) => `<p>${p}</p>`).join('')),
    );

    expect(text).toBe(short.join('\n\n'));
    expect(truncated).toBe(false);
    expect(chars).toBe(802);
  });

  test('when no boundary leaves 500 characters, one block of 40,000 is cut at a space instead', () => {
    const { text, truncated, chars } = extracted(
      pageWith(`<p>Intro.</p><p>${paragraphOf(40_000)}</p>`),
    );

    expect(truncated).toBe(true);
    expect(chars).toBeLessThanOrEqual(MAX_TEXT_CHARS);
    expect(chars).toBeGreaterThan(MAX_TEXT_CHARS - 10);
    expect(text.startsWith('Intro.\n\nlorem lorem')).toBe(true);
    expect(text.endsWith(' lorem')).toBe(true);
  });
});

describe('the title rule', () => {
  const body = `<p>${paragraphOf(600)}</p>`;
  const titleOf = (title: string, url = URL_OF_PAGE) => extracted(pageWith(body, title), url).title;

  test("Readability's title", () => {
    expect(titleOf('A story about the harbour')).toBe('A story about the harbour');
  });

  test('whitespace collapsed', () => {
    expect(titleOf('  A story \n\t about   the&nbsp;harbour  ')).toBe('A story about the harbour');
  });

  test('a title of exactly 200 characters is left whole', () => {
    const title = paragraphOf(MAX_TITLE_CHARS);
    expect(titleOf(title)).toBe(title);
  });

  test('a longer title is cut to 200 characters, the last an ellipsis', () => {
    const title = titleOf(paragraphOf(260));
    expect(countCharacters(title)).toBe(MAX_TITLE_CHARS);
    expect(title).toBe(`${paragraphOf(260).slice(0, 199)}…`);
  });

  test('the cut leaves no space before the ellipsis', () => {
    const title = titleOf(`${'a'.repeat(198)} ${'b'.repeat(60)}`);
    expect(title).toBe(`${'a'.repeat(198)}…`);
  });

  test('a long Hebrew title is cut by characters', () => {
    const title = titleOf('כותרת ארוכה מאוד '.repeat(20));
    expect(countCharacters(title)).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(title.endsWith('…')).toBe(true);
    expect(title.startsWith('כותרת ארוכה מאוד כותרת')).toBe(true);
  });

  test.each([
    ['an empty title', '<title></title>'],
    ['a title of whitespace', '<title> \n\t </title>'],
    ['no title at all', ''],
  ])("%s becomes the URL's host", (_case, titleElement) => {
    const html = `<!doctype html><html><head>${titleElement}</head><body><article>${body}</article></body></html>`;
    expect(extracted(html, 'https://www.example.co.il/a/b?c=1').title).toBe('www.example.co.il');
  });

  test('a title with a site suffix is left alone', () => {
    expect(titleOf('Harbour reopens - Example News')).toBe('Harbour reopens - Example News');
    expect(titleOf('Harbour reopens | Example News')).toBe('Harbour reopens | Example News');
  });

  test("nothing is cleaned beyond Readability's own title, which drops the site from a long one", () => {
    expect(titleOf('The harbour reopens after a long winter | Example News')).toBe(
      'The harbour reopens after a long winter',
    );
  });

  test('a title is never a reason to refuse the page', () => {
    for (const title of ['<', '?', '404', '🙂', '&lt;script&gt;alert(1)&lt;/script&gt;']) {
      expect(extractArticle(pageWith(body, title), URL_OF_PAGE).ok).toBe(true);
    }
  });
});

describe('the element cap', () => {
  const article = `<article><p>${paragraphOf(600)}</p></article>`;
  const withElements = (extra: number) =>
    // html, head, body, article and p are five; each <i> is one more.
    `<!doctype html><html><head></head><body>${article}${'<i></i>'.repeat(extra - 5)}</body></html>`;
  const nested = (depth: number) =>
    // html and body are two levels; each <div> is one more, and the <p> is the deepest.
    `<!doctype html><html><body>${'<div>'.repeat(depth - 3)}<p>${paragraphOf(600)}</p>${'</div>'.repeat(depth - 3)}</body></html>`;

  test('a document of exactly 50,000 elements is read', () => {
    expect(extractArticle(withElements(MAX_DOCUMENT_ELEMENTS), URL_OF_PAGE).ok).toBe(true);
    expect(parseHTML).toHaveBeenCalledTimes(1);
  });

  test('one element more and it is unreadable, refused before it is parsed into a document', () => {
    const result = extractArticle(withElements(MAX_DOCUMENT_ELEMENTS + 1), URL_OF_PAGE);
    expect(result).toEqual({ ok: false, kind: 'unreadable' });
    expect(parseHTML).not.toHaveBeenCalled();
  });

  test('2 MB of empty elements is refused the same way', () => {
    const html = `<!doctype html><html><body>${article}${'<b></b>'.repeat(290_000)}</body></html>`;
    expect(html.length).toBeGreaterThan(2_000_000);
    expect(extractArticle(html, URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
    expect(parseHTML).not.toHaveBeenCalled();
  });

  test('elements nested as deep as the limit allows are read', () => {
    expect(extractArticle(nested(MAX_DOCUMENT_DEPTH), URL_OF_PAGE).ok).toBe(true);
  });

  test('one level deeper and it is unreadable, refused before it is parsed into a document', () => {
    const result = extractArticle(nested(MAX_DOCUMENT_DEPTH + 1), URL_OF_PAGE);
    expect(result).toEqual({ ok: false, kind: 'unreadable' });
    expect(parseHTML).not.toHaveBeenCalled();
  });

  test('elements that are never closed nest too: 50,000 of them are refused without being parsed', () => {
    const html = `<!doctype html><html><body>${'<div>x'.repeat(50_000)}</body></html>`;
    expect(extractArticle(html, URL_OF_PAGE)).toEqual({ ok: false, kind: 'unreadable' });
    expect(parseHTML).not.toHaveBeenCalled();
  });
});
