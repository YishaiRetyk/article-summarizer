import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import RootLayout, { metadata, viewport } from './layout';
import Page from './page';

// next/font/local is a build-time transform that only Next.js's compiler can run. Vitest hoists
// this above the imports.
vi.mock('next/font/local', () => ({ default: () => ({ className: '', style: {} }) }));

const html = renderToStaticMarkup(
  <RootLayout>
    <Page />
  </RootLayout>,
);

test('the page is an English document with the heading, the form, the list and the footer line', () => {
  expect(html).toMatch(/^<html lang="en">/);
  expect(html).toContain('<header class="top"><h1>Article summaries</h1><div class="well">');
  expect(html).toContain('<footer>Anonymous usage analytics (PostHog, EU)</footer>');
});

test('before the script runs, the list says it is loading', () => {
  expect(html).toContain(
    '<div class="blank" data-shown=""><div role="status" tabindex="-1"><p>Loading summaries…</p></div></div>',
  );
  expect(html).toContain('<ol class="list"></ol>');
});

test('the form is in the header (issue #5), novalidate, with nothing required', () => {
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  // HTML attribute names are case-insensitive; React's static markup keeps its own spelling.
  expect(header.toLowerCase()).toContain('<form class="well-form" novalidate="">');
  expect(header).toContain('<input id="url"');
  expect(html).not.toContain('required');
});

test('the status plate is in the page, empty, above the list', () => {
  expect(html).toContain(
    '<main><div class="status" data-tone=""><p class="status-url" aria-hidden="true"></p><p id="status" role="status"></p></div>',
  );
});

test('the page asks not to be indexed and is dark only', () => {
  expect(metadata.robots).toBe('noindex');
  expect(viewport.colorScheme).toBe('dark');
});
