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

test('the page is an English document with the heading, the list and the footer line', () => {
  expect(html).toMatch(/^<html lang="en">/);
  expect(html).toContain('<header class="top"><h1>Article summaries</h1></header>');
  expect(html).toContain('<footer>Anonymous usage analytics (PostHog, EU)</footer>');
});

test('before the script runs, the list says it is loading', () => {
  expect(html).toContain(
    '<div class="blank" data-shown=""><div role="status" tabindex="-1"><p>Loading summaries…</p></div></div>',
  );
  expect(html).toContain('<ol class="list"></ol>');
});

test('the header holds the heading only: the form is not part of this page yet', () => {
  expect(html).not.toContain('<form');
  expect(html).not.toContain('<input');
});

test('the page asks not to be indexed and is dark only', () => {
  expect(metadata.robots).toBe('noindex');
  expect(viewport.colorScheme).toBe('dark');
});
