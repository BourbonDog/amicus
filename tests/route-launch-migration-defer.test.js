// tests/route-launch-migration-defer.test.js
'use strict';

/**
 * src/utils/route-launch.js :: maybeMigrationNotice persists the one-time "routing moved to direct"
 * flag at once, unless the caller asks it to wait (`deferMigrationPersist`); then the result names
 * the vendor and `persistMigrationNotice` persists it once the caller knows the call goes ahead.
 * config is a recording mock; nothing is written.
 */
const marks = [];
jest.mock('../src/utils/config', () => ({
  ...jest.requireActual('../src/utils/config'),
  getRoutingConfig: () => ({ migration_notified: {} }),
  markMigrationNotified: (v) => { marks.push(v); },
}));
const { maybeMigrationNotice, persistMigrationNotice } = require('../src/utils/route-launch');

const args = (defer) => ({
  result: { kind: 'resolved', gateway: 'direct' }, descriptor: { vendor: 'vendorx', isExplicitOpenRouter: false },
  gatewayMode: 'auto', keys: { openrouter: true }, deferMigrationPersist: defer,
});

beforeEach(() => { marks.length = 0; });

test('without the wait, the flag is persisted at once (unchanged behaviour)', () => {
  const r = maybeMigrationNotice(args(false));
  expect(r.notice).toMatch(/^Routing vendorx via direct API/);
  expect(marks).toEqual(['vendorx']);
  expect(r.migrationVendor).toBeUndefined();
});

test('with the wait, nothing is persisted until persistMigrationNotice runs', () => {
  const r = maybeMigrationNotice(args(true));
  expect(r.notice).toMatch(/^Routing vendorx via direct API/);
  expect(marks).toEqual([]);
  expect(r.migrationVendor).toBe('vendorx');
  persistMigrationNotice(r);
  expect(marks).toEqual(['vendorx']);
  persistMigrationNotice({ kind: 'resolved' });
  expect(marks).toEqual(['vendorx']);
});
