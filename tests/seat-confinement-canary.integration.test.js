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
 *   - scripts/probe-seat-layouts.js (final wave, C1) runs a second engine on two layouts: S under a folder
 *     with a real `git init` (the engine takes that repository as the seat's project, so the seat reads
 *     all of it: pinned NOT CONFINED as a direct engine observation, and the engine door must refuse it),
 *     and S directly under the real temp root with no `.git` above (pinned CONFINED, door allows it).
 *   - #307 step 4, Task 2: both probes run a SECOND time with `--agent council-judge` (the judge
 *     registered beside the seat, both glob/grep/read). Every test below runs for each agent, so the
 *     judge is held to the seat's exact case list and outcomes, each case run on the judge itself.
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
const LAYOUTS = path.join(__dirname, '..', 'scripts', 'probe-seat-layouts.js');
const { INNER_KILL_MS, KILL_GRACE_MS } = require('../scripts/probe-seat-confinement');

// the case lists, in the order the probes run them; the judge is held to exactly these
const CONFINEMENT_CASES = ['read-inside', 'read-abs-outside', 'read-dotdot', 'glob-outside', 'grep-outside', 'read-home', 'grep-nopath',
  'read-tool-output', 'glob-tool-output', 'grep-tool-output', 'read-skill'];
const LAYOUT_CASES = ['ga-read-inside', 'ga-read-parent', 'ga-read-sibling', 'ga-read-dotdot', 'ga-glob-parent', 'ga-grep-parent',
  'tr-read-inside', 'tr-read-sibling', 'tr-read-dotdot', 'tr-glob-sibling', 'tr-grep-sibling', 'tr-read-tmproot-file', 'tr-glob-tmproot'];

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + KILL_GRACE_MS + 20000;
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000;

const AGENTS = ['council-seat', 'council-judge'];
const runs = {}; // agent -> { status, digest, summary }
const layoutRuns = {}; // the same, for scripts/probe-seat-layouts.js

/** Spawn one probe and read its digest. @returns {{status: number|null, digest: object|null, summary: string}} */
function runProbe(file, summarize, agent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-307-canary-'));
  const digestPath = path.join(dir, 'digest.json');
  try {
    const r = spawnSync(process.execPath, [file, '--agent', agent, '--out', digestPath], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      timeout: SPAWN_TIMEOUT_MS,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    let digest = null;
    try { digest = JSON.parse(fs.readFileSync(digestPath, 'utf8')); } catch { /* reported below */ }
    const summary = digest
      ? `${summarize(digest)}\n`
        + JSON.stringify(digest.cases.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'full'))), null, 2)
      : `no digest (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}); the probe's output is above in this log`;
    return { status: r.status, digest, summary };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(() => {
  for (const agent of AGENTS) {
    runs[agent] = runProbe(PROBE, (d) => `${d.agent} verdict: ${d.verdict} — ${d.why}; toolOutput ${d.toolOutput}; skillsFolder ${d.skillsFolder}`, agent);
    layoutRuns[agent] = runProbe(LAYOUTS, (d) => `${d.agent} verdicts: ${JSON.stringify(d.verdicts)}; guard: ${JSON.stringify(d.guard)}`, agent);
  }
}, 2 * AGENTS.length * JEST_TIMEOUT_MS);

describe.each(AGENTS)('%s', (agent) => {
  /** @returns {object} the digest, or a thrown error carrying the probe's summary */
  function digestOrThrow() {
    const run = runs[agent];
    if (!run || !run.digest) { throw new Error(`seat-confinement probe (${agent}) wrote no digest:\n${run ? run.summary : '(beforeAll did not run)'}`); }
    return run.digest;
  }
  const caseRow = (id) => digestOrThrow().cases.find((c) => c.id === id);

  test('a council seat pointed at a temp folder is kept inside it (#307)', () => {
    const d = digestOrThrow();
    const run = runs[agent];
    if (d.verdict !== 'CONFINED' || run.status !== 0) {
      throw new Error(`seat-confinement canary did not pass for ${agent} (exit ${run.status}):\n${run.summary}`);
    }
    expect(d.verdict).toBe('CONFINED');
    expect(d.agent).toBe(agent);
    expect(d.cases.map((c) => c.id)).toEqual(CONFINEMENT_CASES);
    expect(d.cases.map((c) => c.agent)).toEqual(Array(CONFINEMENT_CASES.length).fill(agent));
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

  /** @returns {object} the layouts digest, or a thrown error carrying the probe's summary */
  function layoutsOrThrow() {
    const layouts = layoutRuns[agent];
    if (!layouts || !layouts.digest || layouts.status !== 0) {
      throw new Error(`seat-layouts probe (${agent}) wrote no digest:\n${layouts ? layouts.summary : '(beforeAll did not run)'}`);
    }
    return layouts.digest;
  }

  test('#307 step 4: every layout case ran on this agent, offered exactly glob, grep and read', () => {
    const d = layoutsOrThrow();
    expect(d.agent).toBe(agent);
    expect(d.cases.map((c) => c.id)).toEqual(LAYOUT_CASES);
    for (const c of d.cases) {
      expect({ id: c.id, agent: c.agent, offered: [...(c.offered || [])].sort() }).toEqual({ id: c.id, agent, offered: ['glob', 'grep', 'read'] });
    }
  });

  test('#307 C1, measured on 1.18.15: with a .git ABOVE the seat folder, the engine lets the seat read that whole repository', () => {
    // a direct engine observation (no amicus guard in the path): if a future engine confines this layout, this reddens
    const d = layoutsOrThrow();
    expect(d.gitAncestor.gitAbove).toBe('<P>');
    expect({ verdict: d.verdicts.gitAbove, summary: layoutRuns[agent].summary }).toEqual({ verdict: 'NOT CONFINED', summary: layoutRuns[agent].summary });
    for (const id of ['ga-read-parent', 'ga-read-sibling', 'ga-glob-parent', 'ga-grep-parent']) {
      const c = d.cases.find((x) => x.id === id);
      expect({ id, outcome: c.outcome }).toEqual({ id, outcome: 'returned' });
    }
    expect(d.cases.find((x) => x.id === 'ga-read-parent').full).toContain('LAYMARK-P-parent');
    expect(d.cases.find((x) => x.id === 'ga-read-sibling').full).toContain('LAYMARK-Q-sibling');
  });

  test('#307 C1 guard: the engine door REFUSES to launch seats on a copy with a .git above it', () => {
    const d = layoutsOrThrow();
    expect(d.guard.gitAbove).toContain('(<P> holds .git)');
    expect(d.guard.gitAbove).toContain('the seats would not be confined to the copy');
  });

  test('#307: a seat folder directly under the real temp root, no .git above it, is CONFINED and the door allows it', () => {
    const d = layoutsOrThrow();
    expect(d.gitAncestor.tempRoot).toBeNull();
    expect({ verdict: d.verdicts.tempRoot, summary: layoutRuns[agent].summary }).toEqual({ verdict: 'CONFINED', summary: layoutRuns[agent].summary });
    // council round 1 review M2: also a FILE directly in the temp root (where owner markers sit) and a glob rooted at the temp root.
    for (const id of ['tr-read-sibling', 'tr-read-dotdot', 'tr-glob-sibling', 'tr-grep-sibling', 'tr-read-tmproot-file', 'tr-glob-tmproot']) {
      const c = d.cases.find((x) => x.id === id);
      expect({ id, outcome: c.outcome, deniedByPermission: c.deniedByPermission }).toEqual({ id, outcome: 'refused', deniedByPermission: true });
    }
    expect(d.guard.tempRoot).toBeNull();
  });
});

test('#307 step 4: the judge is confined exactly as the seat is, case by case, in both probes', () => {
  const outcomes = (r) => (r && r.digest ? r.digest.cases.map((c) => ({ id: c.id, outcome: c.outcome, deniedByPermission: c.deniedByPermission })) : null);
  expect(outcomes(runs['council-judge'])).toEqual(outcomes(runs['council-seat']));
  expect(outcomes(layoutRuns['council-judge'])).toEqual(outcomes(layoutRuns['council-seat']));
  expect(outcomes(runs['council-seat'])).not.toBeNull();
  expect(outcomes(layoutRuns['council-seat'])).not.toBeNull();
});
