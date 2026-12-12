import { LiveList } from '../components/live-list';
import { StatusPlate } from '../components/status-plate';
import { SummarizeForm } from '../components/summarize-form';

// The page (spec 11): the form in the header, the status plate above the list.
export default function Page() {
  return (
    <div className="wrap">
      <header className="top">
        <h1>Article summaries</h1>
        <SummarizeForm />
      </header>
      <main>
        <StatusPlate />
        <LiveList />
      </main>
      <footer>Anonymous usage analytics (PostHog, EU)</footer>
    </div>
  );
}
