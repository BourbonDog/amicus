/**
 * @module page-reader/address-guard
 * May an address be sent to an outside page reader (issue 377)? Not when it holds a secret or points into a private network.
 */
'use strict';

const { BlockList, isIP } = require('node:net');
const dns = require('node:dns/promises');
const { IGNORED_HOST, cleaned, masked } = require('../utils/leg-sources');

const PRIVATE = 'the address is private or local';
const LOOKUP_MS = 5000;

// IPv4: private, loopback, link-local, carrier-grade NAT, documentation, benchmarking, multicast and reserved.
const V4 = new BlockList();
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [net, bits] = range.split('/');
  V4.addSubnet(net, Number(bits), 'ipv4');
}
// IPv6: only global unicast (2000::/3) is public, less the parts of it that are special or carry an IPv4 address.
const V6_GLOBAL = new BlockList();
V6_GLOBAL.addSubnet('2000::', 3, 'ipv6');
const V6_SPECIAL = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) { V6_SPECIAL.addSubnet(net, bits, 'ipv6'); }

function isPublic(address) {
  if (isIP(address) === 4) { return !V4.check(address, 'ipv4'); }
  let v6;
  // One spelling for each address, without the zone (fe80::1%eth0).
  try { v6 = new URL(`http://[${address.split('%')[0]}]`).hostname.slice(1, -1); } catch { return false; }
  // Named mutant "MAPPEDKEPT": drop these two lines; reddens tests/page-reader/address-guard.test.js "https://[::ffff:93.184.216.34]/".
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (mapped) { return isPublic(mapped.slice(1).flatMap(h => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join('.')); }
  return V6_GLOBAL.check(v6, 'ipv6') && !V6_SPECIAL.check(v6, 'ipv6');
}

/**
 * @param {string} url
 * @param {{lookup?: Function}} [deps] as dns.promises.lookup
 * @returns {Promise<string|null>} why it may not be sent, in words that hold nothing of the address; null when it may
 */
async function refusalFor(url, { lookup = dns.lookup } = {}) {
  let u;
  try { u = new URL(url); } catch { u = null; }
  if (!u || !/^https?:\/\//i.test(url)) { return 'only http and https addresses are sent'; }
  if (cleaned(url) !== url || masked(url) !== url) { return 'the address holds a password or an access token'; }
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) { return isPublic(host) ? null : PRIVATE; }
  if (!host.includes('.') || IGNORED_HOST.test(host)) { return PRIVATE; }
  let found;
  let timer;
  try {
    // The race also takes a rejection that comes after the time is up.
    found = await Promise.race([lookup(host, { all: true }), new Promise(resolve => { timer = setTimeout(resolve, LOOKUP_MS, []); })]);
  } catch {
    found = [];
  } finally {
    // Named mutant "LOOKUPTIMERKEPT": drop this line; reddens tests/page-reader/address-guard.test.js "one that answers leaves no timer".
    clearTimeout(timer);
  }
  if (!found.length) { return 'the host name does not resolve'; }
  // Named mutant "ANYPUBLIC": `some` for `every`; reddens tests/page-reader/address-guard.test.js "a name resolving to one private address among public ones".
  return found.every(entry => isPublic(entry.address)) ? null : PRIVATE;
}

module.exports = { refusalFor };
