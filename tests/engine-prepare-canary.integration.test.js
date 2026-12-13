'use strict';
/**
 * Engine first-start prepare — the engine ACCEPTS the folder amicus prepares.
 *
 * src/utils/engine-prepare-folder.js :: runNpmInstall fills the engine's config folder with the plugin
 * package so the engine's own in-process install (about 100 s on a cold runner, B-CL-32) is skipped.
 * That only holds while the engine's "already installed" test agrees with what amicus writes, so this
 * runs scripts/probe-session-title.js with --prepare-engine: in its keyless sandbox, npm (empty cache)
 * prepares the engine folder, the engine starts, and the digest must show that npm succeeded, the folder
 * counted as prepared before the engine started, and the engine then changed none of package.json,
 * package-lock.json or node_modules/.package-lock.json. An engine bump that wants a different folder
 * shape turns CI's keyless job red here instead of silently re-opening the stall. Zero spend; needs
 * network for npm (registry.npmjs.org), which CI's keyless job has.
 *
 * Mechanism, timeouts and the inherited probe output are those of
 * tests/probe-session-title-canary.integration.test.js: spawn 360 s, jest 420 s.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-session-title.js');
const { INNER_KILL_MS, KILL_GRACE_MS } = require('../scripts/probe-session-title');

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + KILL_GRACE_MS + 20000; // 360 s
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000; // 420 s

test('the pinned engine accepts the engine folder amicus prepares, and changes nothing in it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-canary-'));
  const digestPath = path.join(dir, 'digest.json');
  try {
    const r = spawnSync(process.execPath, [PROBE, '--prepare-engine', '--n', '2', '--out', digestPath], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      timeout: SPAWN_TIMEOUT_MS,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    let digest = null;
    try { digest = JSON.parse(fs.readFileSync(digestPath, 'utf8')); } catch { /* reported below */ }
    const summary = digest
      ? `verdict: ${digest.verdict} — ${digest.why}\nengineFolder: ${JSON.stringify(digest.engineFolder)}\n${JSON.stringify(digest, null, 2)}`
      : `no digest (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}); the probe's output is above in this log`;
    const f = digest && digest.engineFolder;
    // npm's own cause (engine-prepare-folder.js :: runNpmInstall, carried through the digest) leads the message
    const npmFailed = f && f.npmOk !== true ? ` — npm failed: ${f.cause || 'no cause recorded'}` : '';
    if (!digest || digest.verdict !== 'PASS' || r.status !== 0 || !f
      || f.npmOk !== true || f.preparedBefore !== true || f.changedByEngine !== false) {
      throw new Error(`engine-prepare canary did not pass (exit ${r.status})${npmFailed}:\n${summary}`);
    }
    expect(digest.verdict).toBe('PASS');
    expect(f.mode).toBe('prepared');
    expect(f.npmOk).toBe(true);
    expect(f.preparedBefore).toBe(true);
    expect(f.changedByEngine).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, JEST_TIMEOUT_MS);
