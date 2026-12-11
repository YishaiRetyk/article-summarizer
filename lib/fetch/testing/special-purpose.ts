/**
 * Every special-purpose range: each entry of IANA's IPv4 and IPv6 special-purpose address
 * registries, the multicast blocks, and the rest of the IPv6 space outside global unicast
 * (`2000::/3`). Each with addresses inside it, the first and the last where the edge matters.
 */
const RANGES: Array<[range: string, addresses: string]> = [
  ['0.0.0.0/8 this network', '0.0.0.0 0.0.0.1 0.255.255.255'],
  ['10.0.0.0/8 private', '10.0.0.0 10.0.0.1 10.255.255.255'],
  ['100.64.0.0/10 CGNAT', '100.64.0.0 100.127.255.255'],
  ['127.0.0.0/8 loopback', '127.0.0.1 127.0.0.53 127.255.255.255'],
  ['169.254.0.0/16 link-local, with cloud metadata', '169.254.0.0 169.254.169.254 169.254.255.255'],
  ['172.16.0.0/12 private', '172.16.0.0 172.31.255.255'],
  ['192.0.0.0/24 IETF protocol assignments', '192.0.0.0 192.0.0.8 192.0.0.170 192.0.0.255'],
  ['192.0.2.0/24 documentation', '192.0.2.1'],
  ['192.31.196.0/24 AS112', '192.31.196.1'],
  ['192.52.193.0/24 AMT', '192.52.193.1'],
  ['192.88.99.0/24 6to4 relay', '192.88.99.1'],
  ['192.168.0.0/16 private', '192.168.0.0 192.168.1.1 192.168.255.255'],
  ['192.175.48.0/24 AS112', '192.175.48.1'],
  ['198.18.0.0/15 benchmarking', '198.18.0.0 198.19.255.255'],
  ['198.51.100.0/24 documentation', '198.51.100.1'],
  ['203.0.113.0/24 documentation', '203.0.113.1'],
  ['224.0.0.0/4 multicast', '224.0.0.1 239.255.255.255'],
  ['240.0.0.0/4 reserved, with broadcast', '240.0.0.0 255.255.255.254 255.255.255.255'],
  ['::/128 unspecified', '::'],
  ['::1/128 loopback', '::1'],
  ['::/96 IPv4-compatible', '::7f00:1 ::808:808'],
  [
    '::ffff:0:0/96 IPv4-mapped, whatever it carries',
    '::ffff:7f00:1 ::ffff:a9fe:a9fe ::ffff:808:808',
  ],
  ['::ffff:0:0:0/96 IPv4-translated', '::ffff:0:7f00:1 ::ffff:0:808:808'],
  [
    '64:ff9b::/96 NAT64, whatever it carries',
    '64:ff9b::7f00:1 64:ff9b::a9fe:a9fe 64:ff9b::808:808',
  ],
  ['64:ff9b:1::/48 local-use NAT64', '64:ff9b:1::1 64:ff9b:1:ffff::808:808'],
  ['100::/64 discard-only', '100::1'],
  ['100:0:0:1::/64 dummy prefix', '100:0:0:1::1'],
  [
    '2001::/23 IETF protocol assignments (Teredo, benchmarking, ORCHID and the rest)',
    '2001::1 2001:1::1 2001:2::1 2001:3::1 2001:4:112::1 2001:10::1 2001:20::1 2001:30::1 2001:1ff::1',
  ],
  ['2001:db8::/32 documentation', '2001:db8::1 2001:db8:ffff::1'],
  ['2002::/16 6to4, whatever it carries', '2002:7f00:1::1 2002:a00:1::1 2002:808:808::1'],
  ['2620:4f:8000::/48 AS112', '2620:4f:8000::1'],
  ['3fff::/20 documentation', '3fff::1 3fff:fff:ffff::1'],
  ['5f00::/16 segment routing', '5f00::1 5f00:ffff::1'],
  ['fc00::/7 unique local, with AWS metadata', 'fc00::1 fd00:ec2::254 fdff:ffff::1'],
  ['fe80::/10 link-local', 'fe80::1 febf::1'],
  ['fec0::/10 site-local', 'fec0::1 feff::1'],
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
  '169.253.255.255 169.255.0.0 172.15.255.255 172.32.0.0 192.0.1.0 192.167.255.255 192.169.0.0 ' +
  '198.17.255.255 198.20.0.0 223.255.255.255 2606:4700:4700::1111 2001:200::1 2003::1 3ffe::1'
).split(' ');
