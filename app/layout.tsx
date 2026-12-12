import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { isRefusedRegion } from '../lib/region';
// Imported here so that next/font writes the @font-face rules and preloads the three files on
// every page. The stylesheet names the families itself (app/fonts.ts gives each its name).
import './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'Article summaries',
  robots: 'noindex',
};

export const viewport: Viewport = {
  colorScheme: 'dark',
};

/**
 * The server reads the visitor's country while rendering and passes the page one boolean (spec
 * 18 item 10): for a refused region (spec 6.9) `instrumentation-client.ts` loads no analytics.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const analytics = isRefusedRegion(await headers()) ? 'off' : 'on';
  return (
    <html lang="en" data-analytics={analytics}>
      <body>{children}</body>
    </html>
  );
}
