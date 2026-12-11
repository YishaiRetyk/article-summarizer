/**
 * Every special-purpose range, for the tests of the fetch guard: each entry of IANA's IPv4 and
 * IPv6 special-purpose address registries, the multicast blocks, and the rest of the IPv6 space
 * that is not global unicast (`2000::/3`). Each has addresses from inside it, the first and the
 * last where the edge matters.
 */
export type SpecialPurposeRange = { range: string; addresses: string[] };

export const SPECIAL_PURPOSE_IPV4: SpecialPurposeRange[] = [
  { range: '0.0.0.0/8 this network', addresses: ['0.0.0.0', '0.0.0.1', '0.255.255.255'] },
  { range: '10.0.0.0/8 private', addresses: ['10.0.0.0', '10.0.0.1', '10.255.255.255'] },
  {
    range: '100.64.0.0/10 shared address space (CGNAT)',
    addresses: ['100.64.0.0', '100.127.255.255'],
  },
  { range: '127.0.0.0/8 loopback', addresses: ['127.0.0.1', '127.0.0.53', '127.255.255.255'] },
  {
    range: '169.254.0.0/16 link-local, where cloud metadata lives',
    addresses: ['169.254.0.0', '169.254.169.254', '169.254.170.2', '169.254.255.255'],
  },
  { range: '172.16.0.0/12 private', addresses: ['172.16.0.0', '172.31.255.255'] },
  {
    range: '192.0.0.0/24 IETF protocol assignments',
    addresses: ['192.0.0.0', '192.0.0.8', '192.0.0.9', '192.0.0.10', '192.0.0.170', '192.0.0.255'],
  },
  { range: '192.0.2.0/24 documentation', addresses: ['192.0.2.1'] },
  { range: '192.31.196.0/24 AS112', addresses: ['192.31.196.1'] },
  { range: '192.52.193.0/24 AMT', addresses: ['192.52.193.1'] },
  { range: '192.88.99.0/24 6to4 relay, deprecated', addresses: ['192.88.99.1'] },
  { range: '192.168.0.0/16 private', addresses: ['192.168.0.0', '192.168.1.1', '192.168.255.255'] },
  { range: '192.175.48.0/24 AS112', addresses: ['192.175.48.1'] },
  { range: '198.18.0.0/15 benchmarking', addresses: ['198.18.0.0', '198.19.255.255'] },
  { range: '198.51.100.0/24 documentation', addresses: ['198.51.100.1'] },
  { range: '203.0.113.0/24 documentation', addresses: ['203.0.113.1'] },
  { range: '224.0.0.0/4 multicast', addresses: ['224.0.0.1', '239.255.255.255'] },
  { range: '240.0.0.0/4 reserved', addresses: ['240.0.0.0', '255.255.255.254'] },
  { range: '255.255.255.255/32 limited broadcast', addresses: ['255.255.255.255'] },
];

export const SPECIAL_PURPOSE_IPV6: SpecialPurposeRange[] = [
  { range: '::/128 unspecified', addresses: ['::'] },
  { range: '::1/128 loopback', addresses: ['::1'] },
  { range: '::/96 IPv4-compatible, deprecated', addresses: ['::7f00:1', '::808:808'] },
  {
    range: '::ffff:0:0/96 IPv4-mapped, whatever IPv4 address it carries',
    addresses: ['::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:8.8.8.8'],
  },
  { range: '::ffff:0:0:0/96 IPv4-translated', addresses: ['::ffff:0:7f00:1', '::ffff:0:808:808'] },
  {
    range: '64:ff9b::/96 NAT64, whatever IPv4 address it carries',
    addresses: ['64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b::a9fe:a9fe', '64:ff9b::808:808'],
  },
  {
    range: '64:ff9b:1::/48 local-use NAT64',
    addresses: ['64:ff9b:1::1', '64:ff9b:1:ffff::808:808'],
  },
  { range: '100::/64 discard-only', addresses: ['100::1'] },
  { range: '100:0:0:1::/64 dummy prefix', addresses: ['100:0:0:1::1'] },
  {
    range: '2001::/23 IETF protocol assignments (Teredo, benchmarking, ORCHID and the rest)',
    addresses: [
      '2001::1',
      '2001:1::1',
      '2001:1::2',
      '2001:2::1',
      '2001:3::1',
      '2001:4:112::1',
      '2001:10::1',
      '2001:20::1',
      '2001:30::1',
      '2001:1ff:ffff::1',
    ],
  },
  { range: '2001:db8::/32 documentation', addresses: ['2001:db8::1', '2001:db8:ffff::1'] },
  {
    range: '2002::/16 6to4, whatever IPv4 address it carries',
    addresses: ['2002:7f00:1::1', '2002:a00:1::1', '2002:a9fe:a9fe::1', '2002:808:808::1'],
  },
  { range: '2620:4f:8000::/48 AS112', addresses: ['2620:4f:8000::1'] },
  { range: '3fff::/20 documentation', addresses: ['3fff::1', '3fff:fff:ffff::1'] },
  { range: '5f00::/16 segment routing', addresses: ['5f00::1', '5f00:ffff::1'] },
  {
    range: 'fc00::/7 unique local, where AWS keeps IPv6 metadata',
    addresses: ['fc00::1', 'fd00::1', 'fd00:ec2::254', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  },
  { range: 'fe80::/10 link-local', addresses: ['fe80::1', 'febf::1'] },
  { range: 'fec0::/10 site-local, deprecated', addresses: ['fec0::1', 'feff::1'] },
  { range: 'ff00::/8 multicast', addresses: ['ff02::1', 'ff0e::1'] },
  {
    range: 'the rest of the space outside 2000::/3, not global unicast',
    addresses: ['1::1', '1fff::1', '4000::1', '8000::1', 'e000::1'],
  },
];

export const SPECIAL_PURPOSE = [...SPECIAL_PURPOSE_IPV4, ...SPECIAL_PURPOSE_IPV6];

/** Public addresses, which the guard must let through, several just outside a range above. */
export const PUBLIC_ADDRESSES = [
  '93.184.216.34',
  '1.1.1.1',
  '9.255.255.255',
  '11.0.0.0',
  '100.63.255.255',
  '100.128.0.0',
  '126.255.255.255',
  '128.0.0.0',
  '169.253.255.255',
  '169.255.0.0',
  '172.15.255.255',
  '172.32.0.0',
  '192.0.1.0',
  '192.167.255.255',
  '192.169.0.0',
  '198.17.255.255',
  '198.20.0.0',
  '223.255.255.255',
  '2606:4700:4700::1111',
  '2a00:1450:4001:81b::200e',
  '2001:200::1',
  '2001:4860:4860::8888',
  '2003::1',
  '3ffe::1',
];
