'use strict';

/**
 * Issue 379 — the ENGINE side of a seat's sources. tests/leg-sources.test.js and tests/sidecar/web-call.test.js use
 * tool parts written by hand; only this proves the pinned engine still sends that shape. One engine start in the
 * probe's own keyless sandbox, pages from a local server, zero spend. An engine bump that moves the address, the media
 * type, the status code or the truncation flag turns this red instead of silently emptying the record.
 */

const { spawnSync } = require('child_process');
const path = require('path');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-web-outcomes.js');
const PREFIX = 'PROBE_WEB_OUTCOMES_JSON ';

test('the pinned engine reports a finished webfetch in the shape amicus reads', () => {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 240000,
    env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const line = out.split(/\r?\n/).find((l) => l.startsWith(PREFIX));
  expect(line || out).toContain(PREFIX);
  const rows = JSON.parse(line.slice(PREFIX.length));
  // The length is left out: how the engine words a page may change without the shape changing.
  const facts = Object.fromEntries(Object.entries(rows).map(([row, { outcome }]) => {
    const { chars, addresses: _addresses, ...rest } = outcome || {};
    return [row, { ...rest, measured: chars > 0 }];
  }));
  expect(facts).toStrictEqual({
    ok: { status: 'opened', url: '/ok#frag', type: 'text/html', measured: true },
    redir: { status: 'opened', url: '/redir', type: 'text/html', measured: true },
    missing: { status: 'failed', url: '/404', code: 404, measured: false },
    pdf: { status: 'opened', url: '/pdf', type: 'application/pdf', measured: true },
    big: { status: 'opened', url: '/big', type: 'text/html', truncated: true, measured: false },
  });
  expect(Object.values(rows).map((r2) => r2.log.length)).toEqual([1, 1, 1, 1, 1]); // one log line per call
  expect(r.status).toBe(0);
}, 300000);
