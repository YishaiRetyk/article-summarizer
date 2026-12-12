/**
 * Every special-purpose range. First, every entry of IANA's IPv4 and IPv6 special-purpose
 * address registries, one row each: the aggregates and, separately, each block or address
 * assigned inside one (`192.0.0.9/32` inside `192.0.0.0/24`, `2001:1::1/128` inside
 * `2001::/23`), so that a rule which refuses the rest of an aggregate but lets one of its
 * assignments through fails here. Entries the registry marks as globally reachable are refused
 * too: no article lives at an anycast relay, a discovery address or an AS112 server. Then what
 * the registries leave out: the multicast blocks, the deprecated IPv4-compatible, translated and
 * site-local forms, and the rest of the IPv6 space outside global unicast (`2000::/3`).
 * Each row has addresses inside it, the first and the last where the edge matters.
 */
const RANGES: Array<[range: string, addresses: string]> = [
  // The IPv4 special-purpose address registry.
  ['0.0.0.0/8 this network', '0.0.0.0 0.0.0.1 0.255.255.255'],
  ['0.0.0.0/32 this host on this network', '0.0.0.0'],
  ['10.0.0.0/8 private-use', '10.0.0.0 10.0.0.1 10.255.255.255'],
  ['100.64.0.0/10 shared address space (CGNAT)', '100.64.0.0 100.127.255.255'],
  ['127.0.0.0/8 loopback', '127.0.0.1 127.0.0.53 127.255.255.255'],
  ['169.254.0.0/16 link-local, with cloud metadata', '169.254.0.0 169.254.169.254 169.254.255.255'],
  ['172.16.0.0/12 private-use', '172.16.0.0 172.31.255.255'],
  [
    '192.0.0.0/24 IETF protocol assignments, between its assignments',
    '192.0.0.11 192.0.0.100 192.0.0.169 192.0.0.172 192.0.0.255',
  ],
  ['192.0.0.0/29 IPv4 service continuity prefix', '192.0.0.0 192.0.0.1 192.0.0.7'],
  ['192.0.0.8/32 IPv4 dummy address', '192.0.0.8'],
  ['192.0.0.9/32 PCP anycast, globally reachable', '192.0.0.9'],
  ['192.0.0.10/32 TURN anycast, globally reachable', '192.0.0.10'],
  ['192.0.0.170/32 NAT64/DNS64 discovery', '192.0.0.170'],
  ['192.0.0.171/32 NAT64/DNS64 discovery', '192.0.0.171'],
  ['192.0.2.0/24 documentation (TEST-NET-1)', '192.0.2.0 192.0.2.1 192.0.2.255'],
  ['192.31.196.0/24 AS112-v4, globally reachable', '192.31.196.0 192.31.196.1 192.31.196.255'],
  ['192.52.193.0/24 AMT, globally reachable', '192.52.193.0 192.52.193.1 192.52.193.255'],
  ['192.88.99.0/24 deprecated 6to4 relay anycast', '192.88.99.0 192.88.99.1 192.88.99.255'],
  ['192.88.99.2/32 6a44 relay anycast', '192.88.99.2'],
  ['192.168.0.0/16 private-use', '192.168.0.0 192.168.1.1 192.168.255.255'],
  [
    '192.175.48.0/24 direct delegation AS112, globally reachable',
    '192.175.48.0 192.175.48.1 192.175.48.255',
  ],
  ['198.18.0.0/15 benchmarking', '198.18.0.0 198.19.255.255'],
  ['198.51.100.0/24 documentation (TEST-NET-2)', '198.51.100.0 198.51.100.1 198.51.100.255'],
  ['203.0.113.0/24 documentation (TEST-NET-3)', '203.0.113.0 203.0.113.1 203.0.113.255'],
  ['240.0.0.0/4 reserved', '240.0.0.0 255.255.255.254'],
  ['255.255.255.255/32 limited broadcast', '255.255.255.255'],
  // The IPv6 special-purpose address registry.
  ['::1/128 loopback', '::1'],
  ['::/128 unspecified', '::'],
  [
    '::ffff:0:0/96 IPv4-mapped, whatever it carries',
    '::ffff:7f00:1 ::ffff:a9fe:a9fe ::ffff:808:808',
  ],
  [
    '64:ff9b::/96 IPv4-IPv6 translation (NAT64), globally reachable, whatever it carries',
    '64:ff9b::7f00:1 64:ff9b::a9fe:a9fe 64:ff9b::808:808',
  ],
  ['64:ff9b:1::/48 local-use IPv4-IPv6 translation', '64:ff9b:1:: 64:ff9b:1:ffff::808:808'],
  ['100::/64 discard-only', '100:: 100::1 100::ffff:ffff:ffff:ffff'],
  ['100:0:0:1::/64 dummy IPv6 prefix', '100:0:0:1:: 100:0:0:1:ffff:ffff:ffff:ffff'],
  [
    '2001::/23 IETF protocol assignments, between its assignments',
    '2001:4::1 2001:5::1 2001:40::1 2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff',
  ],
  [
    '2001::/32 Teredo',
    '2001:: 2001:0:4136:e378:8000:63bf:3fff:fdd2 2001:0:ffff:ffff:ffff:ffff:ffff:ffff',
  ],
  ['2001:1::1/128 PCP anycast, globally reachable', '2001:1::1'],
  ['2001:1::2/128 TURN anycast, globally reachable', '2001:1::2'],
  ['2001:1::3/128 DNS-SD service registration anycast, globally reachable', '2001:1::3'],
  ['2001:2::/48 benchmarking', '2001:2:: 2001:2:0:ffff:ffff:ffff:ffff:ffff'],
  ['2001:3::/32 AMT, globally reachable', '2001:3:: 2001:3:ffff:ffff:ffff:ffff:ffff:ffff'],
  [
    '2001:4:112::/48 AS112-v6, globally reachable',
    '2001:4:112:: 2001:4:112:ffff:ffff:ffff:ffff:ffff',
  ],
  ['2001:10::/28 deprecated ORCHID', '2001:10:: 2001:1f:ffff:ffff:ffff:ffff:ffff:ffff'],
  ['2001:20::/28 ORCHIDv2, globally reachable', '2001:20:: 2001:2f:ffff:ffff:ffff:ffff:ffff:ffff'],
  [
    '2001:30::/28 drone remote ID (DETs), globally reachable',
    '2001:30:: 2001:3f:ffff:ffff:ffff:ffff:ffff:ffff',
  ],
  ['2001:db8::/32 documentation', '2001:db8:: 2001:db8::1 2001:db8:ffff:ffff:ffff:ffff:ffff:ffff'],
  ['2002::/16 6to4, whatever it carries', '2002:7f00:1::1 2002:a00:1::1 2002:808:808::1'],
  [
    '2620:4f:8000::/48 direct delegation AS112, globally reachable',
    '2620:4f:8000:: 2620:4f:8000::1 2620:4f:8000:ffff:ffff:ffff:ffff:ffff',
  ],
  ['3fff::/20 documentation', '3fff:: 3fff::1 3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff'],
  [
    '5f00::/16 segment routing (SRv6) SIDs',
    '5f00:: 5f00::1 5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  ],
  [
    'fc00::/7 unique local, with AWS metadata',
    'fc00:: fd00:ec2::254 fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  ],
  ['fe80::/10 link-local unicast', 'fe80:: fe80::1 febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  // Not in the registries.
  ['224.0.0.0/4 multicast', '224.0.0.1 239.255.255.255'],
  ['::/96 IPv4-compatible, deprecated', '::7f00:1 ::808:808'],
  ['::ffff:0:0:0/96 IPv4-translated', '::ffff:0:7f00:1 ::ffff:0:808:808'],
  ['fec0::/10 site-local, deprecated', 'fec0::1 feff::1'],
  ['ff00::/8 multicast', 'ff02::1 ff0e::1'],
  ['the rest of the space outside 2000::/3', '1::1 1fff::1 4000::1 8000::1 e000::1'],
];

export const SPECIAL_PURPOSE = RANGES.map(([range, addresses]) => ({
  range,
  addresses: addresses.split(' '),
}));

/** Public addresses, which the guard must let through; most sit just outside a range above. */
export const PUBLIC_ADDRESSES = (
  '93.184.216.34 9.255.255.255 11.0.0.0 100.63.255.255 100.128.0.0 126.255.255.255 128.0.0.0 ' +
  '169.253.255.255 169.255.0.0 172.15.255.255 172.32.0.0 192.167.255.255 192.169.0.0 ' +
  '223.255.255.255 2606:4700:4700::1111 2001:200::1 2003::1 3ffe::1'
).split(' ');
