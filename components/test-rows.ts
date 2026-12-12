// Rows for the component tests, shaped as the database sends them (steer_key included, as
// Realtime sends the whole row). Not used by the app.
export function rawRow(n: number, extra: Record<string, unknown> = {}) {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  // Newer for a larger n: n minutes after a fixed time, with microseconds.
  const created_at = new Date(Date.UTC(2026, 11, 1) + n * 60_000)
    .toISOString()
    .replace('Z', '123+00:00');
  return {
    id,
    url: `https://proof.example/rows/${n}`,
    steer: '',
    steer_key: '',
    title: `Row ${n}`,
    language: 'en',
    takeaway: `Takeaway ${n}.`,
    key_points: [`Point ${n}a.`, `Point ${n}b.`, `Point ${n}c.`],
    truncated: false,
    created_at,
    ...extra,
  };
}

/** Rows from..to, newest first, as a page of the list read returns them. */
export const page = (from: number, to: number) => {
  const rows = [];
  for (let n = to; n >= from; n -= 1) rows.push(rawRow(n));
  return rows;
};
