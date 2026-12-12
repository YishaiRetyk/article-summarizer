import 'server-only';

import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

import type { Environment } from '../analytics/events';

/**
 * The IP of spec 6.8. On a deployed build (`environment` is Vercel's, production or preview) only
 * the platform's own `x-vercel-forwarded-for` counts; without it there is no IP, so a header the
 * client sent never chooses the counter. On a local run, where that header cannot exist, the first `x-forwarded-for` entry is
 * the fallback. IPv6 is grouped by /64. Returns the key the limit counts, or null when there is no
 * parseable IP, in which case the route fails closed before anything is charged.
 */
export function clientNetwork(headers: Headers, environment: Environment): string | null {
  const platform = headers.get('x-vercel-forwarded-for');
  const raw =
    environment === 'development'
      ? (platform ?? headers.get('x-forwarded-for')?.split(',')[0] ?? null)
      : platform;
  if (raw === null) return null;
  const ip = raw.split(',')[0].trim();

  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return null;

  const groups = expandIpv6(ip.toLowerCase());
  // An IPv4 address written as IPv6 (::ffff:a.b.c.d) is that IPv4 address.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address, zone removed. */
function expandIpv6(ip: string): number[] {
  let address = ip.split('%')[0];
  // A trailing dotted IPv4 part becomes two groups.
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    address = `${address.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = address.includes('::') ? address.split('::') : [address, undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(missing).fill('0'), ...right].map((g) => parseInt(g, 16));
}

/** The only form of the IP that is stored: an HMAC-SHA-256 under the server's secret, in hex. */
export function hashNetwork(network: string, secret: string): string {
  return createHmac('sha256', secret).update(network).digest('hex');
}
