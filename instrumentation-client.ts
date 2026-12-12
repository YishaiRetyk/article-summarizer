// The browser analytics (spec 10.5). Next.js runs this file after the HTML has loaded and before
// hydration. The server render marks the document with one boolean, from the visitor's country
// (spec 18 item 10): for a refused region posthog-js is never fetched. It is imported on demand,
// from its build that loads no other script, so the page talks to no host but its own,
// Supabase's and PostHog's.
import { startBrowserAnalytics, type BrowserClient } from './lib/analytics/browser';
import { environmentFrom } from './lib/analytics/events';

void startBrowserAnalytics({
  allowed: document.documentElement.dataset.analytics === 'on',
  token: process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN,
  host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  environment: environmentFrom(process.env.NEXT_PUBLIC_VERCEL_ENV),
  developmentOptIn: process.env.NEXT_PUBLIC_POSTHOG_IN_DEVELOPMENT === '1',
  isProof: new URLSearchParams(window.location.search).get('proof') === '1',
  load: () =>
    import('posthog-js/dist/module.no-external') as unknown as Promise<{ default: BrowserClient }>,
});
