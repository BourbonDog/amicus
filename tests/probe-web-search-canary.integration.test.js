'use strict';

/**
 * #376 — the ENGINE side of the web search variables. tests/opencode-client-web-search.test.js proves
 * amicus sets them for the spawn; only this proves the pinned engine still offers `websearch` to a
 * seat when it does, and to nothing else. Three engine starts in the probe's own keyless sandbox, zero
 * spend, no search sent. An engine bump that renames OPENCODE_ENABLE_PARALLEL turns this red instead
 * of silently taking web search away (the engine's tool id list would still name it, #375).
 */

const { spawnSync } = require('child_process');
const path = require('path');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-web-search.js');
const PREFIX = 'PROBE_WEB_SEARCH_JSON ';

test('the pinned engine offers websearch on the wire to a searching seat only', () => {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 240000,
    env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const line = out.split(/\r?\n/).find((l) => l.startsWith(PREFIX));
  expect(line || out).toContain(PREFIX);
  expect(JSON.parse(line.slice(PREFIX.length))).toStrictEqual({
    seat: ['webfetch', 'websearch'],
    fetchOnly: ['webfetch'],
    support: [],
    parallelZero: ['webfetch'],
    configOff: ['webfetch'],
  });
  expect(r.status).toBe(0);
}, 300000);
