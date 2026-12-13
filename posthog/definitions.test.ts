import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { EVENT_NAMES } from '../lib/analytics/events';

/** Issue #8, criterion 8: the committed definitions say what spec 10.4 says. */
const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const FILTER = [
  { key: 'environment', operator: 'exact', type: 'event', value: ['production'] },
  { key: 'is_proof', operator: 'is_not', type: 'event', value: ['true'] },
];
/**
 * Issue #27: the funnel keeps proof runs out with "is_proof equals false". The saved funnel with
 * "is_not true" and its breakdown by cached matched nothing, so the saved insight was changed.
 */
const FUNNEL_FILTER = [
  { key: 'environment', operator: 'exact', type: 'event', value: ['production'] },
  { key: 'is_proof', operator: 'exact', type: 'event', value: ['false'] },
];

describe('The PostHog definitions of spec 10.4', () => {
  test('the funnel: $pageview, summary_submitted, summary_request_success, in order, within an hour', () => {
    const { source } = read('insights/summary-funnel.json').query;
    expect(source.kind).toBe('FunnelsQuery');
    expect(source.series.map((s: { event: string }) => s.event)).toEqual([
      '$pageview',
      'summary_submitted',
      'summary_request_success',
    ]);
    expect(source.funnelsFilter).toMatchObject({
      funnelOrderType: 'ordered',
      funnelWindowInterval: 1,
      funnelWindowIntervalUnit: 'hour',
    });
    // Counted by unique visitors: the funnel's own default, so no other aggregation is set.
    expect(source.funnelsFilter.funnelAggregateByHogQL ?? null).toBeNull();
    expect(source.properties).toEqual(FUNNEL_FILTER);
  });

  test('the one breakdown is cached, taken from the last step', () => {
    const { source } = read('insights/summary-funnel.json').query;
    expect(source.breakdownFilter).toEqual({ breakdown: 'cached', breakdown_type: 'event' });
    expect(source.funnelsFilter).toMatchObject({
      breakdownAttributionType: 'step',
      breakdownAttributionValue: source.series.length - 1,
    });
  });

  test('the failures: summary_request_failure broken down by outcome_code, same filter', () => {
    const { source } = read('insights/summary-failures.json').query;
    expect(source.series.map((s: { event: string }) => s.event)).toEqual([
      'summary_request_failure',
    ]);
    expect(source.breakdownFilter).toEqual({ breakdown: 'outcome_code', breakdown_type: 'event' });
    expect(source.properties).toEqual(FILTER);
  });

  test('every event named is one of the spec', () => {
    for (const file of ['insights/summary-funnel.json', 'insights/summary-failures.json']) {
      for (const { event } of read(file).query.source.series) {
        expect(['$pageview', ...EVENT_NAMES]).toContain(event);
      }
    }
  });

  test('one dashboard with the two insights; the project filter is the failures filter', () => {
    expect(read('dashboard.json').insights).toEqual([
      'insights/summary-funnel.json',
      'insights/summary-failures.json',
    ]);
    expect(read('project-settings.json').test_account_filters).toEqual(FILTER);
  });

  test('the project settings turn off everything the init turns off', () => {
    expect(read('project-settings.json')).toMatchObject({
      autocapture_opt_out: true,
      autocapture_exceptions_opt_in: false,
      autocapture_web_vitals_opt_in: false,
      capture_console_log_opt_in: false,
      capture_performance_opt_in: false,
      session_recording_opt_in: false,
      heatmaps_opt_in: false,
      anonymize_ips: true,
    });
  });
});
