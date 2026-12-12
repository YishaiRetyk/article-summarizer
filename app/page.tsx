import { LiveList } from '../components/live-list';

// The page (spec 11). The form comes with issue #5; the header holds the heading only.
export default function Page() {
  return (
    <div className="wrap">
      <header className="top">
        <h1>Article summaries</h1>
      </header>
      <main>
        <LiveList />
      </main>
      <footer>Anonymous usage analytics (PostHog, EU)</footer>
    </div>
  );
}
