'use client';
// One summary (spec 11.3), as the prototype's row without the follow-up column (issue #7). The
// row takes `lang` and `dir` from the summary's language, never from dir="auto"; interface text
// inside it keeps lang="en" and dir="ltr". Memoized: the list hands each row the same object for
// as long as the row stays, so an arriving row rebuilds nothing else (spec 11.6).
import { memo } from 'react';
import { dirOf, hostOf, whenOf, type Summary } from '../lib/summaries/summary';
import { CopyButton } from './copy-button';
import { InfoControl } from './info-control';

export const SummaryRow = memo(function SummaryRow({ summary: s }: { summary: Summary }) {
  const host = hostOf(s.url);
  return (
    <li id={`s-${s.id}`} className="dossier" lang={s.language} dir={dirOf(s.language)}>
      <div className="dossier-bar">
        <span className="meta-src" lang="en">
          {/* A title that is only the host would say it twice. */}
          {s.title !== host && (
            <>
              <span className="host" dir="ltr">
                {host}
              </span>
              <span className="sep" aria-hidden="true">
                ·
              </span>
            </>
          )}
          <time dir="ltr" dateTime={s.created_at}>
            {whenOf(s)}
          </time>
        </span>
        <span className="bar-end" lang="en">
          <span className="meta-tags">
            {s.truncated && (
              <span className="tag" dir="ltr">
                first part only
              </span>
            )}
          </span>
          <CopyButton summary={s} />
        </span>
      </div>
      <div className="dossier-core">
        {/* The heading is inline so that a steered row's info control follows the title's last word. */}
        <div className="head">
          <h2 className="title">
            <a href={s.url} target="_blank" rel="noopener noreferrer nofollow ugc">
              <span id={`t-${s.id}`}>{s.title}</span>
              <span className="vh" lang="en" dir="ltr">
                {' (opens in new tab)'}
              </span>
            </a>
          </h2>
          {s.steer !== '' && <InfoControl id={s.id} steer={s.steer} />}
        </div>
        <p className="takeaway">{s.takeaway}</p>
      </div>
      <ol className="points">
        {s.key_points.map((point, i) => (
          <li key={i}>{point}</li>
        ))}
      </ol>
    </li>
  );
});
