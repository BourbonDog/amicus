'use strict';
/**
 * #307 step 3a, Task 1 — the ENGINE keeps a council seat's file tools inside its session folder.
 *
 * A tree run points each seat's engine session at a temp copy of the reviewed tree and grants
 * glob, grep and read. That is only safe while the pinned engine refuses those tools outside the
 * session folder. This runs scripts/probe-seat-confinement.js (one sandboxed engine, the council
 * agents registered as a run registers them, project config untrusted, a local stub provider that
 * scripts one tool call per case) and fails unless its verdict is CONFINED: the two inside cases
 * returned the folder's content and every outside case (absolute path, `..` path, glob and grep
 * pointed at a sibling folder, a file under HOME) was refused or returned nothing from outside.
 * INCONCLUSIVE (a case the stub could not script) fails as hard as NOT CONFINED.
 *
 * Integration tier, keyless (`npm run test:integration`). Zero spend: the provider is local.
 * Nothing is skipped: a missing engine binary fails the probe with startServer's own reason.
 * Measured: about 10 s on a healthy engine; the probe's outer wrapper stops it at 300 s.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-seat-confinement.js');
const { INNER_KILL_MS, KILL_GRACE_MS } = require('../scripts/probe-seat-confinement');

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + KILL_GRACE_MS + 20000;
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000;

test('a council seat pointed at a temp folder is kept inside it (#307)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-307-canary-'));
  const digestPath = path.join(dir, 'digest.json');
  try {
    const r = spawnSync(process.execPath, [PROBE, '--out', digestPath], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      timeout: SPAWN_TIMEOUT_MS,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    let digest = null;
    try { digest = JSON.parse(fs.readFileSync(digestPath, 'utf8')); } catch { /* reported below */ }
    const summary = digest
      ? `verdict: ${digest.verdict} — ${digest.why}\n${JSON.stringify(digest.cases.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'full'))), null, 2)}`
      : `no digest (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}); the probe's output is above in this log`;
    if (!digest || digest.verdict !== 'CONFINED' || r.status !== 0) {
      throw new Error(`seat-confinement canary did not pass (exit ${r.status}):\n${summary}`);
    }
    expect(digest.verdict).toBe('CONFINED');
    expect(digest.cases.map((c) => c.agent)).toEqual(Array(7).fill('council-seat'));
    expect(r.status).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, JEST_TIMEOUT_MS);
