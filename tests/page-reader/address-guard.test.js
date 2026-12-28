// tests/page-reader/address-guard.test.js
'use strict';
// Issue 377: which addresses may be sent to an outside page reader. Mutants: src/page-reader/address-guard.js names its own.
const { refusalFor } = require('../../src/page-reader/address-guard');

const PRIVATE = 'the address is private or local';
const SECRET = 'the address holds a password or an access token';
const UNRESOLVED = 'the host name does not resolve';
const WEB = 'only http and https addresses are sent';
const at = (...addresses) => async () => addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
const PUBLIC = at('93.184.216.34');

describe('refusalFor: what stays here', () => {
  test.each([
    'http://localhost/x', 'http://localhost./x', 'http://printer/x', 'http://nas.local/x',
    'http://10.1.2.3/', 'http://127.0.0.1:8080/', 'http://0.0.0.0/', 'http://100.64.0.1/', 'http://169.254.169.254/latest',
    'http://172.31.0.1/', 'http://192.168.1.1/', 'http://224.0.0.1/', 'http://255.255.255.255/', 'http://198.18.0.1/',
    'http://0x7f.1/', 'http://2130706433/',
    'http://[::1]/', 'http://[::]/', 'http://[fe80::1]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/', 'http://[ff02::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:10.0.0.1]/', 'http://[::ffff:192.168.0.1]/',
    'http://[2001:db8::1]/', 'http://[2002:7f00:1::]/', 'http://[64:ff9b::7f00:1]/', 'http://[::7f00:1]/',
  ])('%s', async (url) => {
    await expect(refusalFor(url, { lookup: PUBLIC })).resolves.toBe(PRIVATE);
  });

  test.each(['ftp://a.org/x', 'file:///etc/passwd', 'data:text/plain,hi', 'a.org/x', '', undefined])('%s is not a web address', async (url) => {
    await expect(refusalFor(url, { lookup: PUBLIC })).resolves.toBe(WEB);
  });

  test.each([
    'https://user:pass@a.org/x', 'https://user@a.org/x', 'https://a.org/f?X-Amz-Signature=abc123', 'https://a.org/f?token=abc123',
    'https://a.org/f#access_token=abc123', `https://a.org/f?q=fc-${'0'.repeat(32)}`,
  ])('%s holds a secret', async (url) => {
    await expect(refusalFor(url, { lookup: PUBLIC })).resolves.toBe(SECRET);
  });

  test.each([
    ['a private address', at('192.168.1.20')],
    ['one private address among public ones', at('93.184.216.34', '10.0.0.5')],
    ['a mapped private address', at('::ffff:192.168.1.20')],
    ['a link-local address with a zone', at('fe80::1%eth0')],
  ])('a name resolving to %s', async (_what, lookup) => {
    await expect(refusalFor('https://a.org/', { lookup })).resolves.toBe(PRIVATE);
  });

  test.each([
    ['that fails', async () => { throw new Error('ENOTFOUND a.org'); }],
    ['with no address', at()],
  ])('a lookup %s', async (_what, lookup) => {
    await expect(refusalFor('https://a.org/', { lookup })).resolves.toBe(UNRESOLVED);
  });
});

describe('refusalFor: what may be sent', () => {
  test.each([
    'https://a.org/x?id=3', 'http://a.org:8080/a%20b', 'https://93.184.216.34/', 'https://[2606:4700::1111]/', 'https://[::ffff:93.184.216.34]/',
  ])('%s', async (url) => {
    await expect(refusalFor(url, { lookup: PUBLIC })).resolves.toBeNull();
  });

  test('the lookup is asked for every address of the name', async () => {
    const lookup = jest.fn(at('93.184.216.34', '2606:4700::1111'));
    await expect(refusalFor('https://www.a.org./x', { lookup })).resolves.toBeNull();
    expect(lookup).toHaveBeenCalledWith('www.a.org', { all: true });
  });
});

describe('refusalFor: a lookup that does not answer', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('counts after 5 seconds as a name that does not resolve, and a late failure is harmless', async () => {
    let failLate;
    const done = jest.fn();
    refusalFor('https://a.org/', { lookup: () => new Promise((_resolve, reject) => { failLate = reject; }) }).then(done);
    await jest.advanceTimersByTimeAsync(4999);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(UNRESOLVED);
    failLate(new Error('ETIMEOUT'));
    jest.useRealTimers();
    await new Promise(setImmediate); // an unhandled rejection would fail the run here
  });

  test.each([['answers', PUBLIC], ['fails', async () => { throw new Error('ENOTFOUND'); }]])('one that %s leaves no timer', async (_what, lookup) => {
    await refusalFor('https://a.org/', { lookup });
    expect(jest.getTimerCount()).toBe(0);
  });
});
