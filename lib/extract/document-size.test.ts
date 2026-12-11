import { parseHTML } from 'linkedom';
import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_ELEMENTS } from '../limits';
import { isOverTheElementCap } from './document-size';

/** How many elements linkedom itself builds from the HTML. */
function elementsInLinkedom(html: string): number {
  return parseHTML(html).document.querySelectorAll('*').length;
}

/** How deep linkedom itself nests the deepest element of the HTML. */
function depthInLinkedom(html: string): number {
  let deepest = 0;
  const walk = (element: Element, depth: number) => {
    deepest = Math.max(deepest, depth);
    for (const child of Array.from(element.children)) walk(child, depth + 1);
  };
  walk(parseHTML(html).document.documentElement, 1);
  return deepest;
}

// Markup whose element count a naive count of "<" would get wrong: void elements, elements
// closed by the next one, tags inside a script, a comment, a text area and an attribute.
const AWKWARD =
  '<div><p>one<br><img src="a.png" alt="<b>"><p>two<li>three<li>four' +
  '<script>if (a<b && c>d) { document.write("<i>x</i>"); }</script>' +
  '<!-- <u>not an element</u> --><textarea><em>text</em></textarea>' +
  '<table><tr><td>cell<td>cell<tr><td>cell</table><svg><path d="M0 0"/></svg></div>';

describe('the element count is the count of the document linkedom would build', () => {
  const page = (body: string) =>
    `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
  const fragments = AWKWARD.repeat(400);
  const awkwardElements = elementsInLinkedom(page(fragments));
  const padded = (total: number) => page(fragments + '<i></i>'.repeat(total - awkwardElements));

  test('the awkward markup has elements a naive count would miss or invent', () => {
    expect(awkwardElements).toBeGreaterThan(5_000);
    expect(awkwardElements).not.toBe((page(fragments).match(/<[a-z]/gi) ?? []).length);
  });

  test('exactly 50,000 elements by linkedom: not over', () => {
    const html = padded(MAX_DOCUMENT_ELEMENTS);
    expect(elementsInLinkedom(html)).toBe(MAX_DOCUMENT_ELEMENTS);
    expect(isOverTheElementCap(html)).toBe(false);
  });

  test('50,001 elements by linkedom: over', () => {
    const html = padded(MAX_DOCUMENT_ELEMENTS + 1);
    expect(elementsInLinkedom(html)).toBe(MAX_DOCUMENT_ELEMENTS + 1);
    expect(isOverTheElementCap(html)).toBe(true);
  });
});

describe('the depth is the depth of the document linkedom would build', () => {
  // Unclosed inline elements nest until something closes them; unclosed paragraphs do not.
  const nested = (levels: number) =>
    // html and body are two levels, and each unclosed <font> is one more.
    `<!doctype html><html><body><div>${'<span><p>x'.repeat(40)}</div>${'<font>'.repeat(levels - 2)}deep</body></html>`;

  test('as deep as the limit by linkedom: not over', () => {
    const html = nested(MAX_DOCUMENT_DEPTH);
    expect(depthInLinkedom(html)).toBe(MAX_DOCUMENT_DEPTH);
    expect(isOverTheElementCap(html)).toBe(false);
  });

  test('one level deeper by linkedom: over', () => {
    const html = nested(MAX_DOCUMENT_DEPTH + 1);
    expect(depthInLinkedom(html)).toBe(MAX_DOCUMENT_DEPTH + 1);
    expect(isOverTheElementCap(html)).toBe(true);
  });

  test('many paragraphs that are never closed are siblings, not a deep document', () => {
    const html = `<!doctype html><html><body>${'<p>a paragraph with no end tag'.repeat(5_000)}</body></html>`;
    expect(depthInLinkedom(html)).toBe(3);
    expect(isOverTheElementCap(html)).toBe(false);
  });
});
