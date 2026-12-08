'use strict';
/**
 * #307 step 3b, Task 4 — an MCP-started review run gets the repository copy (or skips or refuses it) as the CLI does.
 *
 * Runs scripts/probe-mcp-tree.js ONCE: the real MCP server (`bin/amicus.js mcp`) over stdio inside the probe's own
 * credential-free sandbox, a scratch git repository (three tracked files, a tracked `.env` with a dummy value, one
 * untracked file), a fresh temp root per case handed to the server (TMP, TEMP, TMPDIR), and two stub models on a local
 * provider that refuses its model list (no chat request is ever sent). Seven runs (the brief's rows A-F, C twice): the default copy (A), a temp root inside a
 * second git repository (B, skipped), a typed copy refused (C: tree "working" under that temp root, and treeRef
 * "no-such-ref"), the server started elsewhere with the repository listed in AMICUS_PROJECT_ROOTS (D), only a
 * subfolder listed (E, skipped), and tree "none" (F). The probe exits 0 only when every case passed; INCONCLUSIVE (2)
 * fails as hard as FAIL (1).
 *
 * Integration tier, keyless (`npm run test:integration`). Zero spend: no provider key exists in the sandbox and the
 * only provider the runs name is local. Measured on Windows: about 29 s for the seven runs; the probe's outer wrapper
 * stops it at 480 s.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-mcp-tree.js');
const { INNER_KILL_MS, KILL_GRACE_MS } = require('../scripts/probe-mcp-tree');

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + KILL_GRACE_MS + 20000;
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000;

test('an MCP-started review run copies, skips or refuses the repository copy as each case says (#307 step 3b)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-307-mcp-'));
  const digestPath = path.join(dir, 'digest.json');
  let r; let digest = null;
  try {
    r = spawnSync(process.execPath, [PROBE, '--out', digestPath], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      timeout: SPAWN_TIMEOUT_MS,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    try { digest = JSON.parse(fs.readFileSync(digestPath, 'utf8')); } catch { /* reported below */ }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (!digest || r.status !== 0) {
    const cases = digest ? digest.cases.map((c) => ({ id: c.id, verdict: c.verdict, why: c.why, tree: c.tree, status: c.status, reason: c.reason, debugLog: c.debugLog })) : null;
    throw new Error(`mcp-tree probe did not pass (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}):\n${cases ? JSON.stringify(cases, null, 2) : 'no digest; the probe\'s output is above in this log'}`);
  }
  expect(digest.verdict).toBe('PASS');
  expect(digest.cases.map((c) => [c.id, c.verdict])).toEqual(['A', 'B', 'C1', 'C2', 'D', 'E', 'F'].map((id) => [id, 'PASS']));
  for (const id of ['A', 'D']) {
    const c = digest.cases.find((x) => x.id === id);
    expect({ id, state: c.tree.state, files: c.tree.files, copies: c.copies.map((k) => k.files), left: c.leftAfter })
      .toEqual({ id, state: 'copied', files: 3, copies: [['a.txt', 'b.txt', 's/c.txt']], left: [] });
  }
  // zero spend, as the stub saw it: every request it received is recorded per case, and no chat request reached it
  const chats = digest.cases.flatMap((c) => c.stubRequests.filter((q) => /chat\/completions/.test(q)).map((q) => `${c.id}: ${q}`));
  expect(chats).toEqual([]);
}, JEST_TIMEOUT_MS);
