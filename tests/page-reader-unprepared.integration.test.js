'use strict';

/**
 * Issue 377: a plugin makes the engine wait for its own npm install, and amicus gives up on an engine that does not answer in about
 * 75 seconds. So with a config folder that cannot be prepared (offline, a company registry) the page reader stays off, and the engine
 * starts as without it. Measured before that rule: `OpenCode server failed to become ready`, after 77 seconds. Keyless, all local.
 */

const { spawnSync } = require('child_process');
const path = require('path');

const PREFIX = 'UNPREPARED_JSON ';

test('an engine whose folder cannot be prepared starts without the page reader, as fast as with it off', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'helpers', 'page-reader-unprepared-child.js')], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 280000, env: process.env, // the child re-sandboxes itself regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const line = out.split(/\r?\n/).find((l) => l.startsWith(PREFIX));
  expect(line || out).toContain(PREFIX);
  const [first, off, on] = JSON.parse(line.slice(PREFIX.length));
  for (const row of [first, off, on]) { expect(row).toEqual({ name: row.name, ms: expect.any(Number), plugins: [], prepared: false }); }
  expect(on.ms).toBeLessThan(off.ms + 10000);
  expect((out.match(/Notice: .*prepar/gi) || []).length).toBe(2); // npm's start and its failure: nothing more for the reader
}, 300000);
