/**
 * @module page-reader/address-guard
 * May an address be sent to an outside page reader (issue 377)? Not when it holds a secret or points into a private network.
 */
'use strict';

const { BlockList, isIP } = require('node:net');
const dns = require('node:dns/promises');
const { IGNORED_HOST, masked } = require('../utils/leg-sources');

const PRIVATE = 'the address is private or local';
const LOOKUP_MS = 5000;
const DECODINGS = 5;

// Wider than the masking of a stored address: there a miss stays on this machine, here it cannot be taken back.
const NAME_HOLDS = /token|secret|passw|pwd|passphrase|signature|credential|jwt|session|(?:api|access|private)[-_]?key|auth(?!or(?!i[sz]))/i;
const NAME_IS = /^(?:key|sig|sid|pass|pin|otp)$/i;
// A name and its equals sign, when a value follows.
const PARAM_NAME = /[?&;#]([^?&;#=]*)=(?=[^&;#])/g;
const USER_IN_ADDRESS = /https?:[/\\]+[^/\\?#&]*@/i;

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

/** Is the name, or its last word (`user[key]`, `userKey`, `x-sig`), one that says its value is secret? */
function secretName(name) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(w => w && !/^\d+$/.test(w));
  return NAME_HOLDS.test(name) || NAME_IS.test(words.pop() ?? '');
}

/**
 * Does the address hold a secret as written, or after any number of decodings? Still changing after DECODINGS counts as one.
 * Only ASCII escapes are read: the names are ASCII, and no escape can then make the reading fail.
 */
function holdsSecret(address) {
  let form = address;
  for (let decoded = 0; ; decoded += 1) {
    if (masked(form) !== form || USER_IN_ADDRESS.test(form) || [...form.matchAll(PARAM_NAME)].some(m => secretName(m[1]))) { return true; }
    const next = form.replace(/%([0-7][0-9a-f])/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (next === form) { return false; }
    // Named mutant "DEEPESTSENT": `return false;`; reddens tests/page-reader/address-guard.test.js "an address still changing after 5 decodings is not sent".
    if (decoded === DECODINGS) { return true; }
    form = next;
  }
}

/** The address as it is sent: as `new URL` reads it, without what follows #, which no browser sends even to the site itself. */
function sendable(url) {
  const u = new URL(url);
  u.hash = '';
  return u;
}

/**
 * Judges `sendable(url)`, which is what may be sent: never the string given.
 * @param {string} url
 * @param {{lookup?: Function}} [deps] as dns.promises.lookup
 * @returns {Promise<string|null>} why it may not be sent, in words that hold nothing of the address; null when it may
 */
async function refusalFor(url, { lookup = dns.lookup } = {}) {
  let u;
  try { u = sendable(url); } catch { u = null; }
  if (!u || !/^https?:\/\//i.test(url)) { return 'only http and https addresses are sent'; }
  if (u.username || u.password || holdsSecret(u.href)) { return 'the address holds a password or an access token'; }
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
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

module.exports = { refusalFor, sendable };
