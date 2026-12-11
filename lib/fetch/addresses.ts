import 'server-only';

import { isIP } from 'node:net';
import { isSafeIpAddress } from 'guarded-fetch';

/**
 * Whether a resolved address may be dialed.
 *
 * `guarded-fetch` 0.3.0 judges it first: its classifier refuses the private, loopback,
 * link-local, CGNAT, metadata, documentation, benchmarking, multicast and reserved ranges, and
 * the IPv6 forms that carry such an IPv4 address. Read against IANA's special-purpose
 * registries, it lets these through:
 *
 * - `5f00::/16` (segment routing) and `100:0:0:1::/64` (dummy prefix), which it does not know;
 * - IPv4-mapped, NAT64 and 6to4 addresses that carry a public IPv4 address.
 *
 * So one rule is added: an IPv6 address must be global unicast, `2000::/3`, and not 6to4,
 * `2002::/16`. No article lives at an address this refuses. On a network whose resolver makes
 * up NAT64 addresses (DNS64) it refuses every IPv4-only site; Vercel's functions are not on one.
 */
export function isPublicAddress(address: string): boolean {
  if (!isSafeIpAddress(address)) return false;
  if (isIP(address) === 4) return true;
  // The URL parser writes any spelling in the one canonical form; `::…` starts with zero. It
  // refuses what is not an address, such as one with a zone.
  if (!URL.canParse(`http://[${address}]/`)) return false;
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const first = Number.parseInt(canonical.split(':', 1)[0] || '0', 16);
  return first >= 0x2000 && first <= 0x3fff && first !== 0x2002;
}
