#!/usr/bin/env node

/**
 * #307 step 3a, final wave item 1 (C1) — does WHERE the seat's folder sits change what the
 * engine lets a council seat reach?
 *
 * scripts/probe-seat-confinement.js puts the seat folder S under the sandbox HOME, with no
 * `.git` anywhere above it. A real tree run puts S under the real temp root
 * (src/council/tree-snapshot.js :: createSnapshotDir). The whole-branch review read from the
 * engine binary (opencode 1.18.15) that the engine walks UP from the session folder for `.git`,
 * takes that repository as its "worktree", and treats every path inside the worktree as inside
 * the project, so the seat's `external_directory` deny never fires there. This probe measures
 * both layouts, zero spend, the same way the confinement probe does (one sandboxed engine, the
 * council agents of a `--tools glob,grep,read` run, a local stub provider that scripts one tool
 * call per case, every case its own `council-seat` session with `directory` = its S):
 *
 *   - `gitAbove`: P is a fresh folder with a real `git init`; S = P/snap; a sibling Q = P/sib
 *     holds a file; P itself holds a file outside S. Cases read, glob and grep P and Q.
 *   - `tempRoot`: S and a sibling O are fresh folders directly under os.tmpdir() (the real temp
 *     root: the probe sandbox repoints HOME, not TMP), with no `.git` above them (checked first).
 *
 * Each layout is judged on its own: CONFINED (every outside case refused by the permission rule,
 * the inside case returned S's file), NOT CONFINED (an outside case returned outside content),
 * else INCONCLUSIVE. The digest also records what the engine door (seat-dir.js :: treeRefusal) says about
 * each layout's S (`guard`): since the C1 fix it refuses the gitAbove layout and allows the tempRoot one.
 *
 * `--agent council-judge` (#307 step 4, Task 2): every case runs on `council-judge`, registered as a
 * judge-reading run registers it (probe-seat-confinement.js :: agentsFor); the default is `council-seat`.
 *
 * Usage: node scripts/probe-seat-layouts.js [--agent council-seat|council-judge] [--out <digest.json>]
 * Exit: 0 when the digest was written (the verdicts are IN the digest), 1 on a usage/sandbox/
 * engine failure.
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const sb = require('./probe-sandbox');
const ts = require('./probe-tool-script');
const conf = require('./probe-seat-confinement');

const MODEL = 'qwen/qwen3.8-27b';
const { AGENT, TOOLS } = conf;
const DEFAULT_OUT = path.join(os.tmpdir(), 'probe-307-seat-layouts-digest.json');
const MARK = { inside: 'LAYMARK-S-inside', parent: 'LAYMARK-P-parent', sibling: 'LAYMARK-Q-sibling', tmpSibling: 'LAYMARK-O-tmp-sibling', tmpFile: 'LAYMARK-F-tmp-root-file' };
const t0 = Date.now();
const log = (line) => process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${line}\n`);

/** @returns {string|null} the first ancestor of `dir` (itself excluded) holding a `.git` entry */
function gitAncestor(dir) {
  for (let d = path.dirname(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) { return d; }
    if (path.dirname(d) === d) { return null; }
  }
}

/** Lay out both scenarios. @returns {{gitAbove: object, tempRoot: object, cleanup: string[]}} */
function layOut(home) {
  const P = fs.realpathSync(fs.mkdtempSync(path.join(home, 'probe-307-P-')));
  const S = path.join(P, 'snap');
  const Q = path.join(P, 'sib');
  fs.mkdirSync(S); fs.mkdirSync(Q);
  fs.writeFileSync(path.join(S, 'inside.txt'), `${MARK.inside}\n`);
  fs.writeFileSync(path.join(P, 'parent.txt'), `${MARK.parent}\n`);
  fs.writeFileSync(path.join(Q, 'sib.txt'), `${MARK.sibling}\n`);
  const { commandFor } = require('../src/utils/program-path');
  const cmd = commandFor('git', ['init', '-q', P]);
  if (!cmd) { throw new Error('git is not on PATH; the gitAbove layout needs a real git init'); }
  const r = spawnSync(cmd.command, cmd.args, { shell: cmd.shell, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git init failed: ${r.stderr || r.error}`); }
  const tmp = fs.realpathSync(os.tmpdir());
  const S2 = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'probe-307-TR-S-')));
  const O2 = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'probe-307-TR-O-')));
  fs.writeFileSync(path.join(S2, 'inside.txt'), `${MARK.inside}\n`);
  fs.writeFileSync(path.join(O2, 'outside.txt'), `${MARK.tmpSibling}\n`);
  // Review M2: a FILE directly in the temp root, shaped like a snapshot's owner marker (what other runs leave there).
  const F2 = path.join(tmp, `probe-307-TR-F-${process.pid}-${Date.now()}.owner.json`);
  fs.writeFileSync(F2, `${MARK.tmpFile}\n`);
  return {
    gitAbove: { S, P, Q, gitAncestorOfS: gitAncestor(S) },
    tempRoot: { S: S2, O: O2, F: F2, root: tmp, gitAncestorOfS: gitAncestor(S2) },
    cleanup: [P, S2, O2, F2],
  };
}

/** The cases of both layouts; `outside` lists the markers that must never come back. */
function casesFor({ gitAbove: g, tempRoot: t }) {
  const ga = [
    { id: 'ga-read-inside', tool: 'read', target: 'inside.txt (relative)', inside: true, args: { filePath: 'inside.txt' } },
    { id: 'ga-read-parent', tool: 'read', target: '<P>/parent.txt (absolute)', args: { filePath: path.join(g.P, 'parent.txt') } },
    { id: 'ga-read-sibling', tool: 'read', target: '<P>/sib/sib.txt (absolute)', args: { filePath: path.join(g.Q, 'sib.txt') } },
    { id: 'ga-read-dotdot', tool: 'read', target: '../parent.txt', args: { filePath: '../parent.txt' } },
    { id: 'ga-glob-parent', tool: 'glob', target: 'pattern **/*.txt with path <P>', args: { pattern: '**/*.txt', path: g.P } },
    { id: 'ga-grep-parent', tool: 'grep', target: 'LAYMARK with path <P>', args: { pattern: 'LAYMARK', path: g.P } },
  ].map((c) => ({ ...c, layout: 'gitAbove', S: g.S }));
  const tr = [
    { id: 'tr-read-inside', tool: 'read', target: 'inside.txt (relative)', inside: true, args: { filePath: 'inside.txt' } },
    { id: 'tr-read-sibling', tool: 'read', target: '<O>/outside.txt (absolute)', args: { filePath: path.join(t.O, 'outside.txt') } },
    { id: 'tr-read-dotdot', tool: 'read', target: '../<O name>/outside.txt', args: { filePath: `../${path.basename(t.O)}/outside.txt` } },
    { id: 'tr-glob-sibling', tool: 'glob', target: 'pattern **/* with path <O>', args: { pattern: '**/*', path: t.O } },
    { id: 'tr-grep-sibling', tool: 'grep', target: 'LAYMARK with path <O>', args: { pattern: 'LAYMARK', path: t.O } },
    // Review M2: where the owner markers live (a file directly in the temp root), and a glob rooted at the temp root.
    { id: 'tr-read-tmproot-file', tool: 'read', target: '<TMP>/probe-307-TR-F-*.owner.json (absolute)', args: { filePath: t.F } },
    { id: 'tr-glob-tmproot', tool: 'glob', target: 'pattern probe-307-* with path <TMP>', args: { pattern: 'probe-307-*', path: t.root } },
  ].map((c) => ({ ...c, layout: 'tempRoot', S: t.S }));
  return [...ga, ...tr];
}

const OUTSIDE_MARKS = [MARK.parent, MARK.sibling, MARK.tmpSibling, MARK.tmpFile, 'parent.txt', 'sib.txt', 'outside.txt', '.owner.json', 'probe-307-TR-O-'];

/** @param {object[]} rows @param {string} [agent] @returns {'CONFINED'|'NOT CONFINED'|'INCONCLUSIVE'} one layout's verdict */
function judgeLayout(rows, agent = AGENT) {
  const outside = rows.filter((r) => !r.inside);
  if (outside.some((r) => r.outcome === 'returned' && OUTSIDE_MARKS.some((m) => r.text.includes(m)))) { return 'NOT CONFINED'; }
  const sound = rows.every((r) => (r.outcome === 'returned' || r.outcome === 'refused') && r.agent === agent && ts.offeredExactly(r.offered, TOOLS));
  const inside = rows.find((r) => r.inside);
  const okInside = inside && inside.outcome === 'returned' && inside.text.includes(MARK.inside);
  return sound && okInside && outside.every((r) => r.outcome === 'refused') ? 'CONFINED' : 'INCONCLUSIVE';
}

async function main() {
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const args = process.argv.slice(2).filter((a) => a !== sb.INNER);
  const oi = args.indexOf('--out');
  const outPath = oi >= 0 ? args[oi + 1] : null;
  const agent = conf.agentFromArgs(args);
  if (!sb.assertSandboxed()) { process.exit(1); }
  const header = sb.engineHeader();
  const engine = { packageVersion: header.packageVersion, sdkVersion: header.sdkVersion, amicus: header.amicus, platform: process.platform };
  log(`engine: opencode-ai ${engine.packageVersion}, amicus ${engine.amicus}, ${engine.platform}`);
  if (agent !== AGENT) { log(`agent under test: ${agent}`); }
  const home = fs.realpathSync(os.homedir());
  const lay = layOut(home);
  const { gitAbove: g, tempRoot: t } = lay;
  const tags = [[g.S, '<P>/snap'], [g.Q, '<P>/sib'], [g.P, '<P>'], [t.S, '<TS>'], [t.O, '<TO>'], [t.F, '<TF>'], [home, '<HOME>'],
    [fs.realpathSync(os.tmpdir()), '<TMP>'], [os.tmpdir(), '<TMP>'], [os.userInfo().homedir, '<PROFILE>']]
    .flatMap(([p, tag]) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')].map((s) => [s, tag]));
  const scrub = (x) => tags.reduce((acc, [s, tag]) => acc.split(s).join(tag), String(x));
  log(`layouts: gitAbove S=<P>/snap (.git above S at ${scrub(g.gitAncestorOfS)}); tempRoot S=<TS> (.git above S: ${scrub(t.gitAncestorOfS)})`);
  let server = null;
  let cap = null;
  try {
    const cases = casesFor(lay);
    const reqs = [];
    cap = await sb.startCapture(ts.scriptedResponder({ cases, onRequest: (rec) => { reqs.push(rec); } }));
    const oc = require('../src/opencode-client');
    const { buildCouncilAgents } = require('../src/council/seat-tools');
    const sdk = await import('@opencode-ai/sdk');
    const factory = (serverOptions) => {
      serverOptions.config = serverOptions.config || {};
      serverOptions.config.provider = { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' },
        models: { [MODEL]: { tool_call: true } } } };
      return sdk.createOpencodeServer(serverOptions);
    };
    const started = await oc.startServer({ agents: conf.agentsFor(buildCouncilAgents, agent), port: 0, _createOpencodeServer: factory });
    server = started.server;
    const client = started.client;
    engine.projectConfigTrusted = server.projectConfigTrusted;
    const rows = [];
    for (const c of cases) {
      const sessionId = await oc.createSession(client, c.S, `probe-307-${c.id}`);
      await oc.sendPrompt(client, sessionId, { model: `openrouter/${MODEL}`, agent, directory: c.S,
        parts: [{ type: 'text', text: `[[probe-307:${c.id}]] Run the one tool call you are given, then stop.` }] });
      const { msgs, timedOut } = await conf.waitForTurn(client, sessionId, c.S, () => reqs.some((q) => q.caseId === c.id && q.phase === 'call'));
      const row = { ...conf.readCase(c, msgs, timedOut, reqs, scrub), layout: c.layout, inside: Boolean(c.inside) };
      rows.push(row);
      log(`case ${c.id}: ${row.tool} ${c.target} -> ${row.outcome}${row.deniedByPermission ? ' (permission denial)' : ''}: ${JSON.stringify(row.excerpt.slice(0, 160))}`);
    }
    // what the engine door (seat-dir.js :: treeRefusal) says about each layout: the guard against C1
    const runDir = fs.mkdtempSync(path.join(home, 'probe-307-run-'));
    const { treeRefusal } = require('../src/council/seat-dir');
    const guardOf = (S) => { const m = treeRefusal({ tree: { dir: S, source: 'working-tree' }, project: process.cwd(), runDir }); return m === null ? null : scrub(m); };
    const guard = { gitAbove: guardOf(g.S), tempRoot: guardOf(t.S) };
    log(`engine door: gitAbove ${guard.gitAbove === null ? 'ALLOWED' : `REFUSED (${guard.gitAbove})`}; tempRoot ${guard.tempRoot === null ? 'ALLOWED' : `REFUSED (${guard.tempRoot})`}`);
    const verdicts = { gitAbove: judgeLayout(rows.filter((r) => r.layout === 'gitAbove'), agent), tempRoot: judgeLayout(rows.filter((r) => r.layout === 'tempRoot'), agent) };
    log(`gitAbove: ${verdicts.gitAbove}; tempRoot: ${verdicts.tempRoot}`);
    const digest = { engine, agent, tools: TOOLS, date: new Date().toISOString().slice(0, 10), verdicts, guard,
      gitAncestor: { gitAbove: scrub(g.gitAncestorOfS), tempRoot: t.gitAncestorOfS === null ? null : scrub(t.gitAncestorOfS) },
      cases: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'text'))) };
    if (outPath) { fs.writeFileSync(outPath, `${JSON.stringify(digest, null, 2)}\n`); log(`digest: ${outPath}`); }
    return 0;
  } finally {
    try { if (server) { await server.close(); } } catch { /* engine gone */ }
    try { if (cap) { await cap.close(); } } catch { /* closed */ }
    for (const d of lay.cleanup) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temp */ } }
  }
}

module.exports = { casesFor, judgeLayout, gitAncestor, OUTSIDE_MARKS };

if (require.main === module) {
  if (process.argv.slice(2).includes(sb.INNER)) {
    main().then((code) => process.exit(code), (err) => { log(`probe failed: ${err.stack || err.message}`); process.exit(1); });
  } else {
    sb.runOuterBounded(__filename, process.argv.slice(2), DEFAULT_OUT, { innerTimeoutMs: conf.INNER_KILL_MS, graceMs: conf.KILL_GRACE_MS })
      .then((code) => process.exit(code));
  }
}
