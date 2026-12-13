import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../..');

type Cron = { path: string; schedule: string };

describe('The daily cron (spec 9.9, vercel.json)', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as {
    crons?: Cron[];
    schedules?: unknown;
  };

  test('there is exactly one cron, on the keep-awake route', () => {
    expect(config.crons).toHaveLength(1);
    expect(config.crons?.[0].path).toBe('/api/keep-awake');
    // Both would call the route twice a day (Vercel's migration guide).
    expect(config.schedules).toBeUndefined();
  });

  test('it runs once a day: a fixed minute and hour, every day of every month', () => {
    const fields = config.crons![0].schedule.split(' ');
    expect(fields).toHaveLength(5);
    const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
    expect(Number(minute)).toBeGreaterThanOrEqual(0);
    expect(Number(minute)).toBeLessThanOrEqual(59);
    expect(minute).toMatch(/^\d{1,2}$/);
    expect(hour).toMatch(/^\d{1,2}$/);
    expect(Number(hour)).toBeLessThanOrEqual(23);
    expect([dayOfMonth, month, dayOfWeek]).toEqual(['*', '*', '*']);
  });

  test('the path is a route that answers GET, the method Vercel cron sends', () => {
    const route = join(ROOT, 'app/api/keep-awake/route.ts');
    expect(existsSync(route)).toBe(true);
    expect(readFileSync(route, 'utf8')).toMatch(/export async function GET\(/);
  });
});
