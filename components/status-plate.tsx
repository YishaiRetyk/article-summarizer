'use client';
// The status plate above the list (spec 11.5). The sentence is in a status region that is always
// in the page; the link it is about is a line of its own, outside that region (aria-hidden), so it
// is not read out with every message.
import { useSyncExternalStore } from 'react';
import { EMPTY_PLATE, pagePlate, type PlateStore } from '../lib/summaries/plate';
import { shortLink } from '../lib/summarize/submit';

const empty = () => EMPTY_PLATE;

export function StatusPlate({ plate = pagePlate }: { plate?: PlateStore }) {
  const { tone, message, url } = useSyncExternalStore(plate.subscribe, plate.getSnapshot, empty);
  return (
    <div className="status" data-tone={tone}>
      <p className="status-url" aria-hidden="true">
        {tone && url ? shortLink(url) : ''}
      </p>
      <p id="status" role="status">
        {message}
      </p>
    </div>
  );
}
