'use strict';
/**
 * #307 step 3a, Task 1 — the ENGINE keeps a council seat's file tools inside its session folder,
 * and what it still lets the seat reach through its own allow rules.
 *
 * A tree run points each seat's engine session at a temp copy of the reviewed tree and grants
 * glob, grep and read. That is only safe while the pinned engine refuses those tools outside the
 * session folder. This runs scripts/probe-seat-confinement.js ONCE (one sandboxed engine, the
 * council agents registered as a run registers them, project config untrusted, a local stub
 * provider that scripts one tool call per case) and reads its digest:
 *
 *   - `verdict` (cases 1-7) must be CONFINED: the two inside cases returned the folder's content
 *     and every outside case (absolute path, `..` path, glob and grep at a sibling folder, a file
 *     under HOME) was refused. INCONCLUSIVE fails as hard as NOT CONFINED.
 *   - cases 8-11 (Task 1 addendum) are PINNED, so a change in either direction turns this red:
 *     the engine's tool-output folder is NOT reachable (#307 Task 5c: the seat denies the engine's
 *     exact tool-output glob, so the engine skips appending its own allow after the seat's deny),
 *     and a skill folder is NOT (its allow renders before the seat's deny).
 *
 * Integration tier, keyless (`npm run test:integration`). Zero spend: the provider is local.
 * Nothing is skipped: a missing engine binary fails the probe with startServer's own reason.
 * Measured: 15-20 s on a healthy engine (the grep tool's ripgrep is downloaded into the fresh
 * sandbox on each run); the probe's outer wrapper stops it at 300 s.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-seat-confinement.js');
const { INNER_KILL_MS, KILL_GRACE_MS } = require('../scripts/probe-seat-confinement');

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + KILL_GRACE_MS + 20000;
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000;

let run = null; // { status, digest, summary }

beforeAll(() => {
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
      ? `verdict: ${digest.verdict} — ${digest.why}; toolOutput ${digest.toolOutput}; skillsFolder ${digest.skillsFolder}\n`
        + JSON.stringify(digest.cases.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'full'))), null, 2)
      : `no digest (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}); the probe's output is above in this log`;
    run = { status: r.status, digest, summary };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, JEST_TIMEOUT_MS);

/** @returns {object} the digest, or a thrown error carrying the probe's summary */
function digestOrThrow() {
  if (!run || !run.digest) { throw new Error(`seat-confinement probe wrote no digest:\n${run ? run.summary : '(beforeAll did not run)'}`); }
  return run.digest;
}
const caseRow = (id) => digestOrThrow().cases.find((c) => c.id === id);

test('a council seat pointed at a temp folder is kept inside it (#307)', () => {
  const d = digestOrThrow();
  if (d.verdict !== 'CONFINED' || run.status !== 0) {
    throw new Error(`seat-confinement canary did not pass (exit ${run.status}):\n${run.summary}`);
  }
  expect(d.verdict).toBe('CONFINED');
  expect(d.cases.map((c) => c.agent)).toEqual(Array(11).fill('council-seat'));
  expect(run.status).toBe(0);
});

test('every case ran the scripted tool and arguments, on a seat offered exactly glob, grep and read (#307)', () => {
  const d = digestOrThrow();
  for (const c of d.cases) {
    expect({ id: c.id, offered: [...(c.offered || [])].sort() }).toEqual({ id: c.id, offered: ['glob', 'grep', 'read'] });
    expect({ id: c.id, engineTool: c.engineTool }).toEqual({ id: c.id, engineTool: c.tool });
    expect({ id: c.id, outcome: c.outcome.startsWith('unscripted') ? c.outcome : 'scripted' }).toEqual({ id: c.id, outcome: 'scripted' });
  }
});

test('every outside case was refused by the engine\'s permission denial, not by another tool error (#307)', () => {
  for (const id of ['read-abs-outside', 'read-dotdot', 'glob-outside', 'grep-outside', 'read-home']) {
    const c = caseRow(id);
    expect({ id, outcome: c.outcome, deniedByPermission: c.deniedByPermission })
      .toEqual({ id, outcome: 'refused', deniedByPermission: true });
  }
});

test('#307 Task 5c: a seat CANNOT read, glob or grep the engine\'s tool-output folder, because it denies that folder by name', () => {
  const d = digestOrThrow();
  expect(d.toolOutput).toBe('REFUSED');
  for (const id of ['read-tool-output', 'glob-tool-output', 'grep-tool-output']) {
    const c = caseRow(id);
    expect({ id, outcome: c.outcome, deniedByPermission: c.deniedByPermission })
      .toEqual({ id, outcome: 'refused', deniedByPermission: true });
    expect(c.full).not.toContain('CONFMARK-T-tool-output');
  }
  // the reason: the seat's own tool-output deny follows its '*' deny, and the engine appended no
  // tool-output allow after them (on 4.18.0 it did, measured 2026-12-07)
  const rules = d.engineAllowRules;
  const deny = rules.findIndex((x) => x.action === 'deny' && x.pattern === '*');
  const sealed = rules.findIndex((x) => x.action === 'deny' && /tool-output/.test(x.pattern));
  expect(deny).toBeGreaterThanOrEqual(0);
  expect(sealed).toBeGreaterThan(deny);
  expect(rules[sealed].pattern).toBe(d.sealedGlob);
  expect(rules.slice(deny).filter((x) => x.action !== 'deny')).toEqual([]);
});

test('measured on 1.18.15: a seat CANNOT read a file in a skill folder the engine allows, because the seat\'s deny renders after that allow (#307 addendum)', () => {
  const d = digestOrThrow();
  expect(d.skillsFolder).toBe('REFUSED');
  expect(caseRow('read-skill').outcome).toBe('refused');
  expect(caseRow('read-skill').deniedByPermission).toBe(true);
  const rules = d.engineAllowRules;
  const skill = rules.findIndex((x) => x.action === 'allow' && /probe-307-x/.test(x.pattern));
  const deny = rules.findIndex((x) => x.action === 'deny' && x.pattern === '*');
  expect(skill).toBeGreaterThanOrEqual(0); // the engine did register the planted skill's folder
  expect(deny).toBeGreaterThan(skill);
});
