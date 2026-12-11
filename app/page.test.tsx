import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import RootLayout, { metadata } from './layout';
import Page from './page';

test('the placeholder page is one heading inside an English document', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <Page />
    </RootLayout>,
  );
  expect(html).toBe('<html lang="en"><head></head><body><h1>Article summaries</h1></body></html>');
});

test('the page asks not to be indexed', () => {
  expect(metadata.robots).toBe('noindex');
});
