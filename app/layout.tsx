import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
