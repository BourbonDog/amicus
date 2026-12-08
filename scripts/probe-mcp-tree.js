#!/usr/bin/env node

/**
 * #307 step 3b, Task 4 (GATE) — does an MCP-started review run get the repository copy, at zero spend?
 *
 * Until step 3b an amicus_council_run never got the read-only copy of the repository a CLI review gets. It now
 * does by default. This probe watches a REAL MCP-started run make (or skip, or refuse) that copy:
 *
 *   - the credential-free sandbox of scripts/probe-sandbox.js (OUTER re-execs INNER under a throwaway HOME with
 *     every provider key, legacy key and engine credential channel removed; the INNER refuses to run otherwise);
 *   - a scratch git repository inside that HOME: four tracked files (a.txt, b.txt, s/c.txt and a `.env` holding a
 *     dummy value, which the copy withholds as a secret) and one untracked file (u.txt);
 *   - per case a FRESH temp root, given to the server process (TMP, TEMP and TMPDIR) so the CLI child it starts
 *     inherits it. The repository is never below that temp root: the temp folder is one of the folders the server
 *     reads from (src/mcp-path-door.js :: mcpReadRoots), so a repository under it would pass every case through
 *     that side door instead of the rule the case names;
 *   - the real MCP server (`bin/amicus.js mcp`) over stdio, `amicus_council_run` with two stub models (the provider
 *     is the local capture server of probe-sandbox.js, registered as a local provider in the sandbox config; it
 *     answers the model list with 400, so each seat ends "the local endpoint didn't respond" and no chat request is
 *     sent; one that did arrive would be held, never answered), then `amicus_status` until `tree.state` leaves
 *     `pending` or 120 s pass; a run still running then is aborted through `amicus_abort`;
 *   - the server's environment is the sanitised one minus every name that looks like a credential;
 *   - the temp root is polled every 15 ms from the moment of the call, so the copy folder's listing is read while
 *     the run lives (measured on Windows: the copy is there for about 2.6-2.9 s, the engine's start), and its
 *     absence is checked after the run ends.
 *
 * Verdict per case (judgeCase below) and overall: PASS only when every case passed; FAIL when any case observed
 * the opposite of its row; INCONCLUSIVE when a case could not be driven (a timeout, a setup that is not what the
 * row says, no status). INCONCLUSIVE is never PASS.
 *
 * Usage: node scripts/probe-mcp-tree.js [--out <digest.json>]
 * Exit: 0 PASS, 1 FAIL (also a sandbox/usage failure), 2 INCONCLUSIVE.
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const sb = require('./probe-sandbox');

const BIN = path.join(__dirname, '..', 'bin', 'amicus.js');
const STUB = 'probestub';
const MODELS = [`${STUB}/seat-a`, `${STUB}/seat-b`];
const CHAIR = `${STUB}/chair`;
const DECIDE_MS = 120000; // the brief's bound on tree.state leaving pending
const END_MS = 60000; // the run's end after an abort
const GONE_MS = 20000; // the copy folder's removal after the run ended
const POLL_MS = 15;
const INNER_KILL_MS = 480000;
const KILL_GRACE_MS = 15000;
const DEFAULT_OUT = path.join(os.tmpdir(), 'probe-307-mcp-tree-digest.json');
const PREFIX = 'amicus-tree-';
const TOKEN = `probe-307-${require('crypto').randomBytes(6).toString('hex')}`; // in every tracked file: marks a copy as this run's
const CREDENTIAL_LIKE =/KEY|TOKEN|SECRET|AUTH|PASSWORD|CREDENTIAL/i;
const t0 = Date.now();
const log = (line) => process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${line}\n`);

/** The six rows of the brief (C has two runs). Values verbatim from task-4-brief.md. */
const CASES = [
  { id: 'A', row: 'A default', start: 'repo', temp: 'plain', input: {}, expect: 'copied' },
  { id: 'B', row: 'B guard', start: 'repo', temp: 'git', input: {}, expect: 'skipped-git' },
  // C1's reason must also name the second repository (judgeCase adds o.gitRepoName, as in B). C2: the refusal itself,
  // src/council/tree-git.js `--tree-ref ${ref} does not name a commit (git: ...)`, plus the ref it names.
  { id: 'C1', row: 'C typed refusal (tree: working, temp root in a git repository)', start: 'repo', temp: 'git', input: { tree: 'working' }, expect: 'error', reasonHas: ['holds .git'] },
  { id: 'C2', row: 'C typed refusal (treeRef: no-such-ref)', start: 'repo', temp: 'plain', input: { treeRef: 'no-such-ref' }, expect: 'error', reasonHas: ['does not name a commit', 'no-such-ref'] },
  { id: 'D', row: 'D server elsewhere', start: 'empty', temp: 'plain', project: 'repo', roots: ['repo'], input: {}, expect: 'copied' },
  { id: 'E', row: 'E subfolder', start: 'empty', temp: 'plain', project: 'sub', roots: ['sub'], input: {}, expect: 'skipped-roots' },
  { id: 'F', row: 'F none', start: 'repo', temp: 'plain', input: { tree: 'none' }, expect: 'none' },
];

const EXPECT_FILES = ['a.txt', 'b.txt', 's/c.txt'];

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) { throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.error}`); }
  return r.stdout.trim();
}

/** The scratch repository: three tracked files, a tracked `.env` (dummy value), one untracked file. */
function makeRepo(dir) {
  fs.mkdirSync(path.join(dir, 's'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), `${TOKEN} a\n`);
  fs.writeFileSync(path.join(dir, 'b.txt'), `${TOKEN} b\n`);
  fs.writeFileSync(path.join(dir, 's', 'c.txt'), `${TOKEN} c\n`);
  fs.writeFileSync(path.join(dir, '.env'), 'PROBE_DUMMY=not-a-key\n');
  git(dir, ['init', '-q']);
  git(dir, ['add', 'a.txt', 'b.txt', 's/c.txt', '.env']);
  git(dir, ['commit', '-q', '-m', 'probe']);
  fs.writeFileSync(path.join(dir, 'u.txt'), 'probe untracked\n');
  return git(dir, ['ls-files']).split('\n').filter(Boolean).sort();
}

/** @returns {string[]} files below `dir`, relative, '/'-separated, sorted */
function listFiles(dir, rel = '') {
  let out = [];
  let ents = [];
  try { ents = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { out = out.concat(listFiles(dir, r)); } else { out.push(r); }
  }
  return out.sort();
}

/** Poll `root` for copy folders from now on (those named in `skip` already existed): first/last seen, every file seen in each. */
function watchTemp(root, { skip = new Set(), listAll = true, token = TOKEN } = {}) {
  const seen = new Map();
  // `marked`: a file of the copy holds this probe's token, so the folder is a copy of THIS scratch repository
  const marks = (dir) => EXPECT_FILES.some((f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').includes(token); } catch { return false; } });
  const tick = () => {
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(PREFIX) && !skip.has(e.name)).map((e) => e.name); } catch { /* gone */ }
    for (const n of names) {
      const rec = seen.get(n) || { name: n, firstSeen: Date.now(), files: new Set(), marked: false };
      rec.lastSeen = Date.now();
      // a folder under the real temp root is only checked for the token (another process's copy can be large)
      if (listAll) { for (const f of listFiles(path.join(root, n))) { rec.files.add(f); } }
      rec.marked = rec.marked || marks(path.join(root, n));
      seen.set(n, rec);
    }
  };
  tick();
  const timer = setInterval(tick, POLL_MS);
  return {
    stop: () => { clearInterval(timer); tick(); },
    folders: () => [...seen.values()].map((r) => ({ name: '<copy>', files: [...r.files].sort(), marked: r.marked, seenMs: r.lastSeen - r.firstSeen })),
    present: () => { try { return fs.readdirSync(root).filter((n) => n.startsWith(PREFIX)); } catch { return []; } },
  };
}

/** The stdio MCP client of tests/mcp-protocol.integration.test.js, with a stderr tail kept. */
function startServer(cwd, env) {
  const child = spawn(process.execPath, [BIN, 'mcp'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderr = '';
  const pending = new Map();
  let next = 1;
  child.stdout.on('data', (c) => {
    buf += c.toString();
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) { continue; }
      try { const m = JSON.parse(line); const p = pending.get(m.id); if (p) { pending.delete(m.id); clearTimeout(p.timer); p.resolve(m); } } catch { /* not JSON-RPC */ }
    }
  });
  child.stderr.on('data', (c) => { stderr = (stderr + c.toString()).slice(-4000); });
  const exited = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));
  return {
    child, exited, stderr: () => stderr,
    request(method, params, ms = 60000) {
      return new Promise((resolve, reject) => {
        const id = next++;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout waiting for ${method}`)); }, ms);
        pending.set(id, { resolve, timer });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    notify(method, params) { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`); },
    async close() {
      for (const [, p] of pending) { clearTimeout(p.timer); }
      try { child.stdin.end(); } catch { /* closed */ }
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 5000);
      await exited;
      clearTimeout(t);
    },
  };
}

const textOf = (msg) => ((msg && msg.result && msg.result.content) || []).map((c) => c.text || '').join('\n');

/** The JSON object a fenced tool result carries (first '{' to last '}'), or null. */
function jsonOf(text) {
  const a = text.indexOf('{'); const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) { return null; }
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Ruled against the brief's PASS column. @returns {{verdict: 'PASS'|'FAIL'|'INCONCLUSIVE', why: string}} */
function judgeCase(c, o) {
  if (o.setupError) { return { verdict: 'INCONCLUSIVE', why: `setup: ${o.setupError}` }; }
  if (o.callError) { return { verdict: 'INCONCLUSIVE', why: `the run did not start: ${o.callError}` }; }
  if (!o.tree) { return { verdict: 'INCONCLUSIVE', why: 'no tree field was read from amicus_status' }; }
  if (o.decideTimedOut) { return { verdict: 'INCONCLUSIVE', why: `tree.state still pending after ${DECIDE_MS} ms` }; }
  const copies = o.copies;
  const left = o.leftAfter.length;
  const bad = (why) => ({ verdict: 'FAIL', why });
  // Every branch: a copy of THIS repository under the probe's real temp root (a file in it holds this probe's random
  // token) is a FAIL; another new copy folder there may be another amicus process's, so the case cannot be ruled.
  const realOurs = (o.realTmpNewCopies || []).filter((k) => k.marked);
  if (realOurs.length) { return bad(`${realOurs.length} copy of this repository appeared under the real temp root, not the one the server was given`); }
  if ((o.realTmpNewCopies || []).length) { return { verdict: 'INCONCLUSIVE', why: `${o.realTmpNewCopies.length} new copy folder(s) under the real temp root that cannot be attributed to this run` }; }
  if (o.endTimedOut) { return { verdict: 'INCONCLUSIVE', why: `the run did not end within ${END_MS} ms (after the abort, if one was sent)` }; }
  if (o.childAliveAfter) { return { verdict: 'INCONCLUSIVE', why: 'the council child was still alive after the run ended and the abort' }; }
  if (c.expect === 'copied') {
    if (o.tree.state !== 'copied') { return bad(`tree.state is ${o.tree.state}${o.tree.reason ? ` (${o.tree.reason})` : ''}`); }
    if (o.tree.files !== 3) { return bad(`tree.files is ${o.tree.files}`); }
    if (copies.length !== 1) { return copies.length === 0 ? { verdict: 'INCONCLUSIVE', why: 'tree says copied but no copy folder was seen under the temp root (removed between polls?)' } : bad(`${copies.length} copy folders under the temp root`); }
    const files = copies[0].files;
    if (files.includes('u.txt') || files.includes('.env')) { return bad(`the copy holds ${files.filter((f) => f === 'u.txt' || f === '.env').join(', ')}`); }
    if (JSON.stringify(files) !== JSON.stringify(EXPECT_FILES)) {
      const missing = EXPECT_FILES.filter((f) => !files.includes(f));
      return missing.length && files.every((f) => EXPECT_FILES.includes(f))
        ? { verdict: 'INCONCLUSIVE', why: `the copy was read before it was complete: ${JSON.stringify(files)}` } : bad(`the copy holds ${JSON.stringify(files)}`);
    }
    if (!copies[0].marked) { return { verdict: 'INCONCLUSIVE', why: 'the copy folder\'s files were never read back with this probe\'s token' }; }
    if (left) { return bad(`${left} copy folder(s) remain after the run ended`); }
    return { verdict: 'PASS', why: `copied, files 3, one copy folder holding ${files.join(', ')}, gone after the run` };
  }
  if (c.expect === 'skipped-git' || c.expect === 'skipped-roots') {
    if (o.tree.state !== 'skipped') { return bad(`tree.state is ${o.tree.state}`); }
    // B: the reason names the git repository above the copy (its folder's own name, so no spelling of the path matters)
    const wants = c.expect === 'skipped-git' ? ['holds .git', o.gitRepoName] : ['not inside a folder amicus reads over MCP'];
    const lacking = wants.find((want) => !want || !String(o.tree.reason).includes(want));
    if (lacking !== undefined) { return bad(`reason lacks "${lacking}": ${o.tree.reason}`); }
    if (copies.length || left) { return bad('a copy folder was created'); }
    return { verdict: 'PASS', why: `skipped: ${o.tree.reason}` };
  }
  if (c.expect === 'error') {
    if (o.status !== 'error') { return bad(`status is ${o.status}`); }
    const wants = [...c.reasonHas, ...(c.temp === 'git' ? [o.gitRepoName] : [])];
    const lacking = wants.find((want) => !want || !String(o.reason || '').includes(want));
    if (lacking !== undefined) { return bad(`reason lacks the child's sentence ("${lacking}"): ${o.reason}`); }
    if (left) { return bad('a copy folder remains'); }
    return { verdict: 'PASS', why: `error: ${o.reason}` };
  }
  if (o.tree.state !== 'none') { return bad(`tree.state is ${o.tree.state}`); }
  if (copies.length || left) { return bad('a copy folder was created'); }
  // `none` is also what a run that failed BEFORE the copy step reads as (tree-outcome.js :: treeStatusOf); run.json's
  // `seats` array is written after the copy decision, so only a run that has it shows "none" was the decision.
  if (!o.runJson || !Array.isArray(o.runJson.seats)) { return { verdict: 'INCONCLUSIVE', why: 'tree.state none, but run.json has no seats: the run may have ended before the copy step' }; }
  return { verdict: 'PASS', why: `tree.state none, no copy folder, run.json has ${o.runJson.seats.length} seat record(s)` };
}

async function runCase(c, ctx) {
  const o = { id: c.id, row: c.row, copies: [], leftAfter: [] };
  const caseDir = fs.mkdtempSync(path.join(ctx.home, `c${c.id}-`));
  if (c.temp === 'git') { git(caseDir, ['init', '-q']); } // B, C1: the temp root sits inside this second repository
  let temp = path.join(caseDir, 't');
  fs.mkdirSync(temp);
  temp = fs.realpathSync(temp);
  const { gitAncestorOf } = require('../src/council/tree-git-above');
  const above = gitAncestorOf(temp);
  o.tempRoot = c.temp === 'git' ? '<case>/t (inside a git repository at <case>)' : '<case>/t (fresh, no .git above)';
  o.gitAboveTemp = above ? ctx.scrub(above) : null;
  o.gitRepoName = c.temp === 'git' ? path.basename(caseDir) : null;
  if ((c.temp === 'git') !== Boolean(above)) { o.setupError = `temp root .git ancestor is ${o.gitAboveTemp}`; return o; }
  const briefing = path.join(temp, 'brief.md');
  fs.writeFileSync(briefing, 'Probe briefing: review the repository. (zero-spend probe: the only provider is a local stub)\n');
  const where = { repo: ctx.repo, sub: path.join(ctx.repo, 's'), empty: ctx.empty };
  const env = { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp };
  for (const k of Object.keys(env)) { if (CREDENTIAL_LIKE.test(k)) { delete env[k]; } }
  o.serverCredentialLikeEnv = Object.keys(env).filter((k) => CREDENTIAL_LIKE.test(k));
  delete env.AMICUS_PROJECT_DIR; delete env.AMICUS_PROJECT_ROOTS;
  if (c.roots) { env.AMICUS_PROJECT_ROOTS = c.roots.map((r) => where[r]).join(path.delimiter); }
  o.serverStartedIn = c.start === 'repo' ? '<repo>' : '<empty>';
  o.projectArg = c.project ? (c.project === 'repo' ? '<repo>' : '<repo>/s') : '(omitted)';
  o.projectRoots = c.roots ? c.roots.map((r) => (r === 'repo' ? '<repo>' : '<repo>/s')) : [];
  const realW = watchTemp(ctx.realTmp, { skip: new Set(ctx.realTmpCopies()), listAll: false }); // the probe's own temp root: no copy may land there
  const capFrom = ctx.cap.captures.length;
  const w = watchTemp(temp);
  const srv = startServer(where[c.start], env);
  let runId = null; let runDir = null; let statusArgs = null;
  try {
    await srv.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-307', version: '1.0.0' } }, 30000);
    srv.notify('notifications/initialized', {});
    const args = { briefingFile: briefing, models: MODELS, chair: CHAIR, ui: false, ...c.input, ...(c.project ? { project: where[c.project] } : {}) };
    const res = await srv.request('tools/call', { name: 'amicus_council_run', arguments: args }, 60000);
    const text = textOf(res);
    const j = jsonOf(text);
    if (!j || !j.runId) { o.callError = ctx.scrub(text || JSON.stringify(res.error || res)).slice(0, 800); return o; }
    runId = j.runId; runDir = j.runDir;
    log(`case ${c.id}: run ${runId} started`);
    statusArgs = { taskId: runId, ...(c.project ? { project: where[c.project] } : {}) };
    const status = async () => jsonOf(textOf(await srv.request('tools/call', { name: 'amicus_status', arguments: statusArgs }, 30000))) || {};
    let st = {};
    const decideEnd = Date.now() + DECIDE_MS;
    for (;;) {
      st = await status();
      if (st.tree && st.tree.state !== 'pending') { break; }
      if (Date.now() >= decideEnd) { o.decideTimedOut = true; break; }
      await sb.sleep(250);
    }
    o.tree = st.tree ? JSON.parse(ctx.scrub(JSON.stringify(st.tree))) : null;
    log(`case ${c.id}: tree ${JSON.stringify(o.tree)} (status ${st.status})`);
    // the stub never answers, so a run that got its copy is still running: let the copy be read, then abort it
    if (st.status === 'running') {
      await sb.sleep(1500);
      o.copiesWhileRunning = w.present().length;
      const ab = await srv.request('tools/call', { name: 'amicus_abort', arguments: statusArgs }, 30000).catch((e) => ({ error: e.message }));
      o.abort = ctx.scrub(textOf(ab) || JSON.stringify(ab.error || '')).slice(0, 300);
    }
    const endBy = Date.now() + END_MS;
    for (;;) {
      st = await status();
      if (st.status && st.status !== 'running') { o.ended = true; break; }
      if (Date.now() >= endBy) { o.endTimedOut = true; break; }
      await sb.sleep(300);
    }
    o.status = st.status || null;
    o.reason = st.reason ? ctx.scrub(String(st.reason)) : (st.error && st.error.message ? ctx.scrub(st.error.message) : null);
    const goneBy = Date.now() + GONE_MS;
    while (w.present().length && Date.now() < goneBy) { await sb.sleep(100); }
  } catch (err) {
    o.callError = o.callError || ctx.scrub(err.message);
  } finally {
    // a run not seen to end (a status call threw, or the end deadline passed) is aborted before the server goes
    if (runId && !o.ended) {
      o.endTimedOut = true;
      const ab = await srv.request('tools/call', { name: 'amicus_abort', arguments: statusArgs }, 30000).catch((e) => ({ error: e.message }));
      o.finallyAbort = ctx.scrub(textOf(ab) || JSON.stringify(ab.error || '')).slice(0, 300);
    }
    w.stop(); realW.stop();
    o.copies = w.folders();
    o.leftAfter = w.present();
    o.realTmpNewCopies = realW.folders().map((k) => ({ marked: k.marked, seenMs: k.seenMs }));
    o.stubRequests = ctx.cap.captures.slice(capFrom).map((q) => `${q.method} ${q.url}`);
    await srv.close();
    o.serverStderrTail = ctx.scrub(srv.stderr()).slice(-600);
    if (runDir) {
      try { o.debugLog = ctx.scrub(fs.readFileSync(path.join(runDir, 'debug.log'), 'utf8')).split('\n').filter((l) => l.trim()).slice(0, 30); } catch { o.debugLog = ['(no debug.log)']; }
      try {
        const rj = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
        // seats: the roster run.js checkpoints after the copy decision and the engine door (pre-spend); stages: how
        // each leg ended (what COUNCIL_QUORUM counted), cut to 1500 characters
        o.runJson = JSON.parse(ctx.scrub(JSON.stringify({ status: rj.status, error: rj.error, tree: rj.tree, treeSkipped: rj.treeSkipped, seats: rj.seats })));
        o.stagesExcerpt = ctx.scrub(JSON.stringify(rj.stages || null)).slice(0, 1500);
      } catch { o.runJson = null; }
      try {
        const pid = require('../src/council/run-state').readSpawnPid(runDir);
        o.childPid = pid;
        const deadBy = Date.now() + END_MS; // the abort's own grace before amicus stops the child
        while (pid && alive(pid) && Date.now() < deadBy) { await sb.sleep(200); }
        o.childAliveAfter = pid ? alive(pid) : null;
        if (o.childAliveAfter) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } // recorded above; never left running
      } catch { /* no pid */ }
    }
    try { fs.rmSync(caseDir, { recursive: true, force: true }); } catch { /* the outer wrapper removes the sandbox */ }
  }
  return o;
}

async function main() {
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const args = process.argv.slice(2).filter((a) => a !== sb.INNER);
  const oi = args.indexOf('--out');
  const outPath = oi >= 0 ? args[oi + 1] : null;
  if (!sb.assertSandboxed()) { process.exit(1); }
  const keyish = Object.keys(process.env).filter((k) => CREDENTIAL_LIKE.test(k)).sort();
  log(`sandbox env names that look like credentials (names only; none is a provider key, all are removed from the server's env): ${keyish.join(',') || '(none)'}`);
  const header = sb.engineHeader();
  const home = fs.realpathSync(os.homedir());
  const realTmp = os.tmpdir();
  const ctx = { home };
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(home, 'r-')));
  const empty = fs.realpathSync(fs.mkdtempSync(path.join(home, 'e-')));
  ctx.repo = repo; ctx.empty = empty;
  // every spelling a path takes in a message (native, forward-slashed, JSON-escaped), longest first so a folder inside
  // another (the repository inside HOME, HOME inside the real temp root) is replaced before its parent
  const tags = [[repo, '<repo>'], [empty, '<empty>'], [home, '<HOME>'], [os.homedir(), '<HOME>'], [realTmp, '<TMP>']]
    .flatMap(([p, t]) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')].map((s) => [s, t]))
    .sort((x, y) => y[0].length - x[0].length);
  ctx.scrub = (t) => tags.reduce((acc, [s, tag]) => acc.split(s).join(tag), String(t));
  ctx.realTmp = realTmp;
  ctx.realTmpCopies = () => { try { return fs.readdirSync(realTmp).filter((n) => n.startsWith(PREFIX)); } catch { return []; } };
  const tracked = makeRepo(repo);
  log(`repo: tracked ${tracked.join(',')}; untracked u.txt; .env holds a dummy value`);
  // the stub provider: probe-sandbox.js's capture server, registered as a local provider; it HOLDS every chat request
  const held = [];
  const cap = await sb.startCapture(({ res }) => { held.push(res); });
  ctx.cap = cap; // every request the stub received is recorded (startCapture's `captures`), per case in the digest
  const cfgDir = path.join(home, '.config', 'amicus');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ aliases: {}, providers: { [STUB]: { type: 'openai-compatible', baseURL: `${cap.origin}/v1`, flavor: 'generic' } } }));
  fs.writeFileSync(path.join(cfgDir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: [] }));
  const rows = [];
  try {
    for (const c of CASES) {
      log(`case ${c.id}: ${c.row}`);
      const o = await runCase(c, ctx);
      Object.assign(o, judgeCase(c, o));
      rows.push(o);
      log(`case ${c.id}: ${o.verdict} — ${o.why}`);
    }
  } finally {
    for (const r of held) { try { r.destroy(); } catch { /* closed */ } }
    await cap.close().catch(() => {});
  }
  const verdicts = rows.map((r) => r.verdict);
  const verdict = verdicts.includes('FAIL') ? 'FAIL' : verdicts.every((v) => v === 'PASS') ? 'PASS' : 'INCONCLUSIVE';
  const stubRequests = cap.captures.map((q) => `${q.method} ${q.url}`);
  const digest = { verdict, engine: { ...header, binary: undefined, platform: process.platform, node: process.version },
    date: new Date().toISOString().slice(0, 10), folders: '<HOME> is the sandbox home under the real temp root <TMP>; <repo> and <empty> sit in it; each case has its own <case> folder in it whose t/ is the temp root given to the server',
    credentialLikeEnvNames: keyish, stubRequests: [...new Set(stubRequests)], cases: rows };
  log(`verdict: ${verdict} (${rows.map((r) => `${r.id} ${r.verdict}`).join(', ')})`);
  if (outPath) { fs.writeFileSync(outPath, `${JSON.stringify(digest, null, 2)}\n`); log(`digest: ${outPath}`); }
  return { PASS: 0, FAIL: 1, INCONCLUSIVE: 2 }[verdict];
}

module.exports = { judgeCase, CASES, INNER_KILL_MS, KILL_GRACE_MS };

if (require.main === module) {
  if (process.argv.slice(2).includes(sb.INNER)) {
    main().then((code) => process.exit(code), (err) => { log(`probe failed: ${err.stack || err.message}`); process.exit(1); });
  } else {
    sb.runOuterBounded(__filename, process.argv.slice(2), DEFAULT_OUT, { innerTimeoutMs: INNER_KILL_MS, graceMs: KILL_GRACE_MS })
      .then((code) => process.exit(code));
  }
}
