'use client';
// The list on the page: the real source over the browser client, and the page's store, which a
// POST response (issue #5) also feeds through `upsertSummary`.
import { browserClient } from '../lib/supabase/browser';
import { supabaseSource, type SummarySource } from '../lib/summaries/source';
import { pageMarks } from '../lib/summaries/marks';
import { pageSummaries } from '../lib/summaries/store';
import { SummaryList } from './summary-list';

// The client is made on first use, in the browser, not while the page is rendered on the server.
let real: SummarySource | null = null;
const source = () => (real ??= supabaseSource(browserClient()));
const lazySource: SummarySource = {
  readPage: (before) => source().readPage(before),
  listen: (onInsert, onStatus) => source().listen(onInsert, onStatus),
};

export function LiveList() {
  return <SummaryList source={lazySource} store={pageSummaries} marks={pageMarks} />;
}
