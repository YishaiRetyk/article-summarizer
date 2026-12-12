import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// linkedom as it is, with its parser watched: a document over the cap must never reach it.
vi.mock('linkedom', async (importOriginal) => {
  const linkedom = await importOriginal<typeof import('linkedom')>();
  return { ...linkedom, parseHTML: vi.fn(linkedom.parseHTML) };
});

import { Parser } from 'htmlparser2';
import { parseHTML } from 'linkedom';
import { extractArticle, paragraphsOf } from './extract';
import { xhtmlAsHtml } from './xhtml';

const URL_OF_PAGE = 'https://news.example.com/world/a-story';
const UNREADABLE = { ok: false, kind: 'unreadable' };

/** A page around an article body, with the given <title>. */
const page = (body: string, title = 'A story about the harbour') =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav>` +
  `<article>${body}</article><footer><p>© Example News</p></footer></body></html>`;
/** A paragraph of exactly `chars` characters: words of five letters, then a full stop. */
const words = (chars: number) => `${'lorem '.repeat(chars).slice(0, chars - 1)}.`;
const paragraphs = (...texts: string[]) => texts.map((text) => `<p>${text}</p>`).join('');
const extract = (html: string, url = URL_OF_PAGE) => extractArticle(html, url);
function extracted(html: string) {
  const result = extract(html);
  if (!result.ok) throw new Error('the page was unreadable');
  return result;
}

beforeEach(() => void vi.mocked(parseHTML).mockClear());

describe('Criterion 6: extraction', () => {
  test('a script-only page is unreadable', () => {
    const shell =
      '<!doctype html><html><head><title>News app</title><script src="/static/runtime.js"></script></head>' +
      '<body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript>' +
      '<script>window.__STATE__={"route":"/world/a-story"};</script><script src="/main.js"></script></body></html>';
    expect(extract(shell)).toEqual(UNREADABLE);
  });

  test('a page whose text is 156 characters is unreadable, and so is a login wall or nothing at all', () => {
    expect(words(156)).toHaveLength(156);
    expect(extract(page(paragraphs(words(156))))).toEqual(UNREADABLE);
    const wall =
      '<h1>Sign in to continue</h1><p>For subscribers.</p><form><input type="password"></form>';
    expect(extract(page(wall))).toEqual(UNREADABLE);
    expect(extract('')).toEqual(UNREADABLE);
  });

  test('the floor is 500 characters: 499 are unreadable, 500 are read', () => {
    expect(extract(page(paragraphs(words(499))))).toEqual(UNREADABLE);
    expect(extract(page(paragraphs(words(500))))).toMatchObject({ text: words(500), chars: 500 });
  });

  test('the floor counts characters, not UTF-16 units: 300 emoji are 600 units and unreadable', () => {
    expect(extract(page(paragraphs('😀'.repeat(300))))).toEqual(UNREADABLE);
  });

  test('the text is one paragraph per block element, the whitespace inside each collapsed', () => {
    const body =
      '<h2>The   harbour\n at dawn</h2>' +
      '<p>  Boats   leave\n\tbefore&nbsp;&nbsp;light,   and <b>come back</b> at <a href="/noon">noon</a>.  </p>' +
      '<p>A line<br>broken in two.</p>' +
      '<ul><li>First   catch<ul><li>Nested catch</li></ul></li><li>Second\ncatch</li></ul>' +
      '<blockquote><p>We have always   fished here.</p>Said the harbour master.</blockquote>' +
      '<pre>tide   06:12\n  tide   18:40</pre>' +
      '<table><tr><td>Cod</td><td>12  tonnes</td></tr></table>' +
      `<style>p { color: red }</style><script>track("view")</script><p>Nul\u0000l. ${words(520)}</p>`;
    const { text, truncated, chars } = extracted(page(body));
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
      `Null. ${words(520)}`, // U+0000, which the database cannot store, is dropped
    ]);
    expect([truncated, chars]).toEqual([false, text.length]);
  });

  test('a long text is cut at a paragraph boundary at or under 30,000 characters, and flagged', () => {
    // Forty paragraphs of 999 characters, each starting with its own number.
    const forty = Array.from(
      { length: 40 },
      (_, index) => `Paragraph ${index + 10}. ${words(985)}`,
    );
    const { text, truncated, chars } = extracted(page(paragraphs(...forty)));
    // 29 paragraphs and 28 breaks of two characters are 29,027; a thirtieth would make 30,028.
    expect(text).toBe(forty.slice(0, 29).join('\n\n'));
    expect([truncated, chars]).toEqual([true, 29_027]);
    expect(text.startsWith('Paragraph 10.')).toBe(true);
    expect(text).not.toContain('Paragraph 39.');
  });

  test.each([
    ['exactly 30,000 characters: not cut', [9_998, 9_998, 10_000], 3, 30_000, false],
    ['one character more: the last paragraph goes', [9_998, 9_998, 10_001], 2, 19_998, true],
    [
      'paragraphs that fill the limit exactly are kept',
      [9_998, 9_998, 10_000, 700],
      3,
      30_000,
      true,
    ],
    ['a short article: whole', [400, 400], 2, 802, false],
  ])('%s', (_case, lengths, kept, chars, truncated) => {
    const texts = lengths.map(words);
    expect(extracted(page(paragraphs(...texts)))).toMatchObject({
      text: texts.slice(0, kept).join('\n\n'),
      chars,
      truncated,
    });
  });

  // Spec 6.6, truncation: when the complete paragraphs that fit come to under 500 characters,
  // the next paragraph is cut at a word boundary, because a cut at the only earlier paragraph
  // boundary (after "Intro.") would leave less than the floor.
  test('spec 6.6: when the paragraphs that fit come to under 500 characters, the next is cut at a word boundary', () => {
    const { text, truncated, chars } = extracted(page(paragraphs('Intro.', words(40_000))));
    expect(truncated).toBe(true);
    expect(chars).toBeLessThanOrEqual(30_000);
    expect(chars).toBeGreaterThan(29_990);
    expect(text.startsWith('Intro.\n\nlorem lorem')).toBe(true);
    expect(text.endsWith(' lorem')).toBe(true);
  });

  const titleOf = (title: string) => extracted(page(paragraphs(words(600)), title)).title;

  test("the title is Readability's, with whitespace collapsed", () => {
    expect(titleOf('A story about the harbour')).toBe('A story about the harbour');
    expect(titleOf('  A story \n\t about   the&nbsp;harbour  ')).toBe('A story about the harbour');
  });

  test('a title is cut to 200 characters with an ellipsis; one of exactly 200 is left whole', () => {
    expect(titleOf(words(200))).toBe(words(200));
    expect(titleOf(words(260))).toBe(`${words(260).slice(0, 199)}…`);
    expect(titleOf(words(260))).toHaveLength(200);
    expect(titleOf(`${'a'.repeat(198)} ${'b'.repeat(60)}`)).toBe(`${'a'.repeat(198)}…`); // no space before it
    const hebrew = titleOf('כותרת ארוכה מאוד '.repeat(20));
    expect(hebrew).toBe(`${'כותרת ארוכה מאוד '.repeat(11)}כותרת ארוכה…`); // 199 characters, less the space
  });

  test.each(['<title></title>', '<title> \n\t </title>', ''])(
    "an empty title (%j) becomes the URL's host",
    (titleElement) => {
      const html = `<!doctype html><html><head>${titleElement}</head><body><article>${paragraphs(words(600))}</article></body></html>`;
      expect(extract(html, 'https://www.example.co.il/a/b?c=1')).toMatchObject({
        title: 'www.example.co.il',
      });
    },
  );

  test('issue #28: a NUL in the title is removed where the title is taken, so it never reaches the save', () => {
    expect(titleOf('A story\u0000 about the harbour')).toBe('A story about the harbour');
  });

  describe('issue #28: the title and the text are always well-formed', () => {
    const wellFormed = (value: string) =>
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);

    test('a title over 200 characters with a surrogate pair exactly at the cut keeps the pair whole', () => {
      // 198 letters, then the emoji as the 199th character: the last one kept before the ellipsis.
      const title = titleOf(`${'a'.repeat(198)}😀${'b'.repeat(60)}`);
      expect(title).toBe(`${'a'.repeat(198)}😀…`);
      expect(wellFormed(title)).toBe(true);
      // One letter fewer: the emoji is the 200th character and the cut falls just before it.
      const before = titleOf(`${'a'.repeat(199)}😀${'b'.repeat(60)}`);
      expect(before).toBe(`${'a'.repeat(199)}…`);
      expect(wellFormed(before)).toBe(true);
    });

    test.each(['&#xD800;', '&#xDE00;', '&#55296;'])(
      'a surrogate character reference (%s) in the title becomes U+FFFD',
      (reference) => {
        const title = titleOf(`A story ${reference} about the harbour`);
        expect(title).toBe('A story \uFFFD about the harbour');
      },
    );

    test('a lone surrogate in the string given to the extractor never reaches the title or the text', () => {
      const result = extracted(
        page(`<p>Lone \uD800 high and \uDE00 low. ${words(600)}</p>`, 'A \uD800 story \uDE00'),
      );
      expect(result.title).toBe('A \uFFFD story \uFFFD');
      expect(wellFormed(result.text)).toBe(true);
      expect(result.text.startsWith('Lone \uFFFD high and \uFFFD low.')).toBe(true);
    });

    test('a single paragraph cut at 30,000 characters with a surrogate pair at the cut stays well-formed', () => {
      // No space anywhere: no word boundary, so the cut falls back to a grapheme boundary.
      for (const lead of [29_998, 29_999, 30_000]) {
        const { text, truncated } = extracted(
          page(`<p>${'a'.repeat(lead)}😀${'b'.repeat(500)}</p>`),
        );
        expect(truncated).toBe(true);
        expect(wellFormed(text)).toBe(true);
      }
    });
  });

  test("a site suffix is left alone: nothing is cleaned beyond Readability's own title", () => {
    expect(titleOf('Harbour reopens - Example News')).toBe('Harbour reopens - Example News');
    expect(titleOf('Harbour reopens | Example News')).toBe('Harbour reopens | Example News');
    // Readability itself drops the site from a long title.
    expect(titleOf('The harbour reopens after a long winter | Example News')).toBe(
      'The harbour reopens after a long winter',
    );
  });
});

describe('Criterion 6: the element cap, applied before the document is parsed', () => {
  const article = `<article>${paragraphs(words(600))}</article>`;
  /** `total` elements: html, head, body, article and p are five; each <i> is one more. */
  const withElements = (total: number) =>
    `<!doctype html><html><head></head><body>${article}${'<i></i>'.repeat(total - 5)}</body></html>`;
  /** html and body are two levels; each unclosed <font> is one more, and the <p> is the deepest. */
  const nested = (depth: number) =>
    `<!doctype html><html><body>${'<font>'.repeat(depth - 3)}<p>${words(600)}</p></body></html>`;

  test('a document of exactly 12,000 elements is read; one more and it is refused, unparsed', () => {
    expect(extract(withElements(12_000)).ok).toBe(true);
    expect(parseHTML).toHaveBeenCalledTimes(1);
    expect(extract(withElements(12_001))).toEqual(UNREADABLE);
    expect(extract(`${article}${'<b></b>'.repeat(290_000)}`)).toEqual(UNREADABLE); // 2 MB of them
    expect(parseHTML).toHaveBeenCalledTimes(1);
  });

  test('elements nested 64 deep are read; one level more and the document is refused, unparsed', () => {
    expect(extract(nested(64)).ok).toBe(true);
    expect(parseHTML).toHaveBeenCalledTimes(1);
    expect(extract(nested(65))).toEqual(UNREADABLE);
    expect(extract(`<html><body>${'<div>x'.repeat(50_000)}</body></html>`)).toEqual(UNREADABLE);
    expect(parseHTML).toHaveBeenCalledTimes(1);
  });
});

describe('Issue 15, item 16: a page served as XHTML is read as XHTML', () => {
  const XHTML = 'application/xhtml+xml';
  const xhtml = (body: string, title = 'A story about the harbour') =>
    `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n` +
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head>` +
    `<body><article>${body}</article></body></html>`;
  const cdata = (text: string) => `<p><![CDATA[${text}]]></p>`;
  const asXhtml = (html: string) => extractArticle(html, URL_OF_PAGE, XHTML);

  test('the reviewer’s page: four paragraphs of 8,000 characters in CDATA; the first three are kept', () => {
    const four = [1, 2, 3, 4].map((n) => `Part ${n}. ${words(7_992)}`);
    const page = xhtml(four.map(cdata).join(''));
    expect(asXhtml(page)).toEqual({
      ok: true,
      title: 'A story about the harbour',
      text: four.slice(0, 3).join('\n\n'),
      truncated: true,
      chars: 24_004,
    });
    // Read as HTML, a CDATA section is a comment: that is what an HTML page gets.
    expect(extract(page)).toEqual(UNREADABLE);
  });

  test.each([
    [
      'several sections in one paragraph',
      `<p><![CDATA[First]]> and <![CDATA[second]]>.</p>`,
      'First and second.',
    ],
    [
      'markup in a section is text',
      '<p><![CDATA[<b>bold</b> & <i>co</i>]]></p>',
      '<b>bold</b> & <i>co</i>',
    ],
    [
      'a section ends at its first ]]>, which XML does not nest',
      '<p><![CDATA[x<![CDATA[y]]>z]]></p>',
      'x<![CDATA[yz]]>',
    ],
    ['an empty section', '<p>a<![CDATA[]]>b</p>', 'ab'],
    [
      'references outside a section are decoded, inside it they are not',
      '<p>&amp;&#x41;<![CDATA[&amp;]]></p>',
      '&A&amp;',
    ],
  ])('%s', (_case, paragraph, text) => {
    const result = asXhtml(xhtml(`${paragraph}${paragraphs(words(600))}`));
    expect(result.ok && result.text.split('\n\n')[0]).toBe(text);
  });

  test.each([
    ['in a comment', '<!-- <![CDATA[hidden]]> -->'],
    ['in an attribute value', '<p title="<![CDATA[hidden]]>"></p>'],
    [
      'in a script, which also cannot end the script early',
      '<script><![CDATA[ document.write("</script><p>hidden</p>") ]]></script>',
    ],
    ['in a style', '<style><![CDATA[ p::after { content: "hidden" } ]]></style>'],
  ])('a section %s is not the article’s text', (_case, markup) => {
    const result = asXhtml(xhtml(`${markup}${paragraphs(words(600))}`));
    expect(result.ok && result.text).toBe(words(600));
  });

  test('self-closing elements close: 100 <span/> in a row are not 100 levels deep', () => {
    const page = xhtml(`<p>${'<span/>'.repeat(100)}${words(600)}<br/>end</p>`);
    expect(asXhtml(page)).toMatchObject({ ok: true, text: `${words(600)} end` });
    expect(extract(page)).toEqual(UNREADABLE); // as HTML they nest, past the depth limit
  });

  test('the element cap and the depth limit still apply, before any tree is built', () => {
    vi.mocked(parseHTML).mockClear();
    expect(asXhtml(xhtml(`${cdata(words(600))}${'<i/>'.repeat(12_000)}`))).toEqual(UNREADABLE);
    expect(
      asXhtml(xhtml(`${'<div>'.repeat(64)}${cdata(words(600))}${'</div>'.repeat(64)}`)),
    ).toEqual(UNREADABLE);
    expect(parseHTML).not.toHaveBeenCalled();
    expect(asXhtml(xhtml(`${cdata(words(600))}${'<i/>'.repeat(11_000)}`)).ok).toBe(true);
  });
});

describe('Issue 15, item 9: every block element ends a paragraph', () => {
  test('the reviewer’s page: two adjacent <center> blocks; the cut falls between them', () => {
    const first = `First block. ${words(15_987)}`;
    const second = `Second block. ${words(15_986)}`;
    const body = `<center>${first}</center><center>${second}</center>${paragraphs(words(600))}`;
    expect(extracted(page(body))).toMatchObject({ text: first, truncated: true, chars: 16_000 });
  });

  // The elements the HTML standard renders as blocks (its rendering section), each in a
  // context where the parser keeps it.
  const blocks: Array<[string, string]> = [
    ...'address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup listing main menu nav ol p pre search section summary ul xmp'
      .split(' ')
      .map((tag): [string, string] => [tag, `alpha<${tag}>beta</${tag}>gamma`]),
    ['dd', 'alpha<dl><dd>beta</dd><dd>gamma</dd></dl>'],
    ['dt', 'alpha<dl><dt>beta</dt><dt>gamma</dt></dl>'],
    ['li', 'alpha<ul><li>beta</li><li>gamma</li></ul>'],
    ['legend', 'alpha<fieldset><legend>beta</legend>gamma</fieldset>'],
    ['table, tr, td', 'alpha<table><tr><td>beta</td></tr><tr><td>gamma</td></tr></table>'],
    ['th, caption', 'alpha<table><caption>beta</caption><tr><th>gamma</th></tr></table>'],
    ['hr', 'alpha<hr>beta<hr>gamma'],
    ['plaintext', 'alpha<p>beta</p><plaintext>gamma'],
  ];
  test.each(blocks)('<%s> starts and ends a paragraph', (_tag, markup) => {
    const { document } = parseHTML(`<!doctype html><html><body><div>${markup}</div></body></html>`);
    expect(paragraphsOf(document.querySelector('div') as unknown as Node)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
  });

  test.each(['span', 'b', 'a', 'font', 'small', 'em', 'q', 'sub', 'mark', 'abbr', 'time'])(
    'the inline <%s> does not',
    (tag) => {
      const { document } = parseHTML(`<div>alpha <${tag}>beta</${tag}> gamma</div>`);
      expect(paragraphsOf(document.querySelector('div') as unknown as Node)).toEqual([
        'alpha beta gamma',
      ]);
    },
  );
});

describe('Issue 15, items 4 and 14: the word-boundary cut finds real word boundaries', () => {
  test('item 4: a boundary that falls exactly at the limit is used', () => {
    const word = 'x'.repeat(29_994);
    const { text, truncated, chars } = extracted(page(paragraphs(`Intro ${word} end`)));
    expect([text, truncated, chars]).toEqual([`Intro ${word}`, true, 30_000]);
  });

  test('item 14: Thai words between zero-width spaces are never cut inside a word', () => {
    const word = 'สวัสดี'; // six code points, the last a vowel sign
    const thai = `${word}​`.repeat(5_000);
    const { text, truncated, chars } = extracted(page(paragraphs(thai)));
    // 4,285 words and their spaces are 29,995 characters; the last space is not kept.
    expect([text, truncated, chars]).toEqual([`${word}​`.repeat(4_285).slice(0, -1), true, 29_994]);
  });

  test('a script without spaces is cut where Intl.Segmenter finds a word boundary', () => {
    const japanese = '日本語の文章を書きます。'.repeat(3_000);
    const { text, chars } = extracted(page(paragraphs(japanese)));
    expect(chars).toBeLessThanOrEqual(30_000);
    expect(chars).toBeGreaterThan(29_990);
    const words = (input: string) =>
      [...new Intl.Segmenter('und', { granularity: 'word' }).segment(input)].map((s) => s.segment);
    // Every word kept is whole: the words of the text are the first words of the paragraph.
    expect(words(japanese).slice(0, words(text).length)).toEqual(words(text));
  });

  test('with no boundary within the limit, the cut is at the limit, on a character', () => {
    const { text, chars } = extracted(page(paragraphs('Intro.', 'a'.repeat(40_000))));
    expect([text, chars]).toEqual([`Intro.\n\n${'a'.repeat(29_992)}`, 30_000]);
    const script = '𝒜'.repeat(40_000); // a letter outside the BMP: two UTF-16 units each
    expect(extracted(page(paragraphs(script)))).toMatchObject({
      text: '𝒜'.repeat(30_000),
      chars: 30_000,
    });
  });

  test('with no boundary, a base letter is never parted from its combining marks', () => {
    // 'e' and U+0301 are one character each and one letter together; 30,000 is not a whole
    // number of letters after 'Intro.' and its break (29,992 characters left: 14,996 letters).
    const accented = 'é'.repeat(20_000);
    const odd = extracted(page(paragraphs('Intro', accented)));
    expect(odd.text).toBe(`Intro\n\n${'é'.repeat(14_996)}`);
    expect(odd.chars).toBe(29_999);
  });
});

describe('Review round 9 on #13: a page served as XHTML is counted by its XML reading', () => {
  const XHTML = 'application/xhtml+xml';
  const xhtml = (body: string) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml">` +
    `<head><title>A story about the harbour</title></head><body><article>${body}</article></body></html>`;
  const asXhtml = (html: string) => extractArticle(html, URL_OF_PAGE, XHTML);
  const asHtml = (html: string) => extractArticle(html, URL_OF_PAGE, 'text/html');

  test('the reviewer’s page: 64 self-closing <div/> anchors, then 30,000+ characters, is read and truncated', () => {
    const anchors = Array.from({ length: 64 }, (_, n) => `<div id="section-${n + 1}" />`).join('');
    const four = [1, 2, 3, 4].map((n) => `Part ${n}. ${words(7_992)}`);
    const page = xhtml(`<div>${anchors}${paragraphs(...four)}</div>`);
    expect(asXhtml(page)).toEqual({
      ok: true,
      title: 'A story about the harbour',
      text: four.slice(0, 3).join('\n\n'),
      truncated: true,
      chars: 24_004,
    });
    // The same bytes served as HTML keep HTML's reading: each <div /> opens, 64 levels deep.
    expect(asHtml(page)).toEqual(UNREADABLE);
  });

  test('depth: <p> in <p>, 70 deep, is 70 levels in XML and refused; HTML reads them as siblings', () => {
    const page = xhtml(`${'<p>'.repeat(70)}${words(600)}${'</p>'.repeat(70)}`);
    vi.mocked(parseHTML).mockClear();
    expect(asXhtml(page)).toEqual(UNREADABLE);
    expect(parseHTML).not.toHaveBeenCalled();
    expect(asHtml(page)).toMatchObject({ ok: true, text: words(600) });
  });

  // `<p><div/></p>` is two elements in XML. HTML's reading of the same markup closes the <p> at
  // the <div>, and makes its `</p>` a third, empty <p>.
  const pairs = (count: number) =>
    xhtml(`${paragraphs(words(600))}${'<p><div/></p>'.repeat(count)}`);
  // html, head, title, body, article and the first p are six; each pair is two more.
  test('elements: exactly 12,000 in the XML reading are read, 12,001 are not, whatever HTML would make of them', () => {
    vi.mocked(parseHTML).mockClear();
    expect(asXhtml(pairs(5_997)).ok).toBe(true); // 6 + 11,994 = 12,000
    expect(asXhtml(`${pairs(5_997)}`.replace('</article>', '<i/></article>'))).toEqual(UNREADABLE);
    expect(parseHTML).toHaveBeenCalledTimes(1);
    expect(asHtml(pairs(5_997))).toEqual(UNREADABLE); // HTML reads 6 + 17,991 elements
  });

  /** Elements and depth of markup in one tokenizer reading; `xml` picks XML's. */
  function sizeOf(markup: string, xml: boolean) {
    let elements = 0;
    let depth = 0;
    let deepest = 0;
    const parser = new Parser(
      {
        onopentag() {
          elements += 1;
          depth += 1;
          deepest = Math.max(deepest, depth);
        },
        onclosetag() {
          depth -= 1;
        },
      },
      { xmlMode: xml },
    );
    parser.end(markup);
    return { elements, deepest };
  }

  // What linkedom builds from the rewritten page (HTML's reading of it) can never be larger or
  // deeper than the XML reading the caps judged.
  test.each([
    [
      'blocks inside paragraphs',
      '<p>a<div>b<p>c<h2>d</h2>e</p></div>f</p><p><ul><li>x</li></ul></p>',
    ],
    [
      'table parts without their parents',
      '<td><td><tr><th>a</th></tr></td></td><tbody><tfoot/></tbody>',
    ],
    [
      'lists, definitions and ruby',
      '<li><li><dd><dt>a</dt></dd></li></li><ruby><rt><rp>x</rp></rt></ruby>',
    ],
    [
      'form controls',
      '<select><option><optgroup><option>a</option></optgroup></option><input>b</input></select>',
    ],
    ['void elements with children', '<br>a<span>b</span></br><img><p>c</p></img><hr><div/></hr>'],
    [
      'raw text with elements in it',
      '<title>a<b>b</b></title><script><p>x</p></script><textarea><i/></textarea>',
    ],
    ['foreign content', '<svg><title><p>a</p></title><circle/></svg><math><mi><div/></mi></math>'],
    ['upper case names', '<P><DIV>a</DIV></P><Td><TD/></Td>'],
  ])('rewriting adds nothing HTML would build: %s', (_case, body) => {
    const source = xhtml(`${body}${paragraphs(words(600))}`);
    const written = xhtmlAsHtml(source);
    expect(written).not.toBeNull();
    const xml = sizeOf(source, true);
    const html = sizeOf(written ?? '', false);
    expect(html.elements).toBeLessThanOrEqual(xml.elements);
    expect(html.deepest).toBeLessThanOrEqual(xml.deepest);
  });
});

test('XHTML: a reference in the title is decoded once, and an element in it is not text of its own', () => {
  const page =
    '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Fish &amp; <b>chips</b></title></head>' +
    `<body><article>${paragraphs(words(600))}</article></body></html>`;
  expect(extractArticle(page, URL_OF_PAGE, 'application/xhtml+xml')).toMatchObject({
    title: 'Fish & chips',
  });
});
