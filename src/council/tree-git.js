/**
 * @module council/tree-git
 * #307 step 3a: the git side of a tree snapshot. Reads only: the working tree's file list, a ref's
 * objects (never a checkout), and blobs over one `git cat-file --batch` child.
 *
 * Every git start goes through runGit: the absolute program from program-path.js :: commandFor
 * (never the bare name; a .cmd/.bat shim is refused rather than run through a shell), the options
 * `-c core.fsmonitor=false -c core.hooksPath=`, the env of gitEnv (no inherited GIT_* variable,
 * GIT_OPTIONAL_LOCKS=0, GIT_TERMINAL_PROMPT=0, GIT_NO_LAZY_FETCH=1),
 * cwd = the repository (so that repository's own git config applies), stdin closed, a 60 s timeout.
 * On a git older than 2.45 (which ignores GIT_NO_LAZY_FETCH) a partial clone is refused first: tree-git-version.js.
 * Lists are read with -z and split on NUL.
 */
'use strict';

const childProcess = require('child_process');
const { commandFor } = require('../utils/program-path');

const GIT_TIMEOUT_MS = 60000;
/** How long readBlobs waits for a killed `cat-file` child to report its exit before settling anyway. */
const KILL_GRACE_MS = 10000;
const FIXED_OPTIONS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath='];

/** The first non-empty line of git's stderr, or the fallback. */
function firstLine(text, fallback) {
  const line = String(text || '').split(/\r?\n/).find((l) => l.trim());
  return line ? line.trim() : fallback;
}

/**
 * The env every git child gets: the caller's environment WITHOUT any GIT_* variable (and SSH_ASKPASS) except GIT_CEILING_DIRECTORIES (the user's own limit on where git looks for a repository),
 * so an exported GIT_DIR, GIT_INDEX_FILE (as a git hook sets), GIT_CONFIG_* or GIT_SSH_COMMAND cannot
 * point the child at another repository or inject config; then GIT_OPTIONAL_LOCKS=0, GIT_TERMINAL_PROMPT=0
 * and GIT_NO_LAZY_FETCH=1. `deps.childEnv` (tests: their own isolation, passed through the seam) is applied
 * BEFORE those three, so a seam cannot override them.
 * GIT_NO_LAZY_FETCH (the env form of `git --no-lazy-fetch`, git 2.45, per its release notes) makes a
 * partial clone report a missing object as missing instead of fetching it, which would run the remote's
 * transport helpers (core.sshCommand, credential helpers). A git older than 2.45 ignores the variable,
 * so there a partial clone can still fetch (tree-git-version.js refuses such a repository up front);
 * `--no-lazy-fetch` is NOT passed, because git before 2.45 would refuse the unknown option.
 */
function gitEnv(deps) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if ((!/^git_/i.test(k) && k.toUpperCase() !== 'SSH_ASKPASS') || k.toUpperCase() === 'GIT_CEILING_DIRECTORIES') { env[k] = v; } // the ceiling is the user's own safety setting: kept
  }
  return { ...env, ...(deps.childEnv || {}), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' };
}

/** Resolve git once: `{command, args}` or a refusal. */
function resolveGit(args, deps) {
  const how = (deps.commandFor || commandFor)('git', [...FIXED_OPTIONS, ...args], deps);
  if (!how) { return { ok: false, kind: 'no-git', message: 'git was not found on PATH (install git, or use --tree-from <folder>)' }; }
  if (how.shell) {
    return { ok: false, kind: 'shell', message: 'git must be a real program on PATH (a .cmd or .bat shim is not run, because that would pass arguments through a shell)' };
  }
  return { ok: true, command: how.command, args: how.args };
}

/**
 * Run git synchronously in `root` and return its output.
 * @param {string} root the repository (or, for gitTopLevel, the project folder); git's cwd
 * @param {string[]} args git arguments after the fixed options
 * @param {{commandFor?: function, spawnSync?: function, childEnv?: object}} [deps] tests only
 * @returns {{ok: true, stdout: Buffer}|{ok: false, kind: 'no-git'|'shell'|'failed', message: string, status?: number, noStdout?: boolean}} `status` is git's
 *   exit code when it ran and failed; `noStdout` says it printed nothing on stdout then (tree-plain-repo.js: an unset config key)
 */
function runGit(root, args, deps = {}) {
  const git = resolveGit(args, deps);
  if (!git.ok) { return git; }
  const r = (deps.spawnSync || childProcess.spawnSync)(git.command, git.args, {
    cwd: root, env: gitEnv(deps), stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT_MS,
    maxBuffer: 512 * 1024 * 1024, windowsHide: true, shell: false,
  });
  if (r.error) { return { ok: false, kind: 'failed', message: firstLine(r.error.code === 'ETIMEDOUT' ? 'git timed out' : r.error.message, 'git failed') }; }
  if (r.status !== 0) {
    const noStdout = String(r.stdout || '') === ''; // stderr may hold a warning git prints on every command (wave 3 W4)
    return { ok: false, kind: 'failed', status: r.status, noStdout, message: firstLine(String(r.stderr || ''), `git exited with ${r.status}`) };
  }
  return { ok: true, stdout: r.stdout };
}

/** Split NUL-separated git output into strings, dropping the empty tail. */
function splitNul(buf) {
  return buf.toString('utf8').split('\0').filter((s) => s !== '');
}

/**
 * The top of the repository that holds `project`.
 * @param {string} project a folder inside the repository
 * @param {object} [deps] as runGit
 * @returns {{ok: true, root: string}|{ok: false, message: string, notRepo: boolean, reason: string}} `notRepo`: git
 *   ran and said the folder is not in a repository; any other failure (no git, a shim, dubious ownership, a timeout)
 *   is not that, and `reason` says which, in one plain clause
 */
function gitTopLevel(project, deps = {}) {
  const r = runGit(project, ['rev-parse', '--show-toplevel'], deps);
  if (r.ok) { return { ok: true, root: r.stdout.toString('utf8').replace(/\r?\n$/, '') }; }
  // Named mutant ALLNOTAREPO: make the next line `const notRepo = true;` (every git failure is then "not a repository").
  const notRepo = r.kind === 'failed' && /not a git repository/i.test(r.message);
  const why = r.kind !== 'failed' ? r.message : (notRepo ? `${project} is not inside a git repository (git: ${r.message})` : `git could not read ${project} (${r.message})`);
  return { ok: false, notRepo, reason: why, message: `Error: --tree and --tree-ref need a git repository: ${why}. Use --tree-from <folder> to review a prepared folder instead.` };
}

/**
 * Paths of the working tree: tracked files plus (scope 'all') untracked files that git does not ignore, each once.
 * Scope 'tracked' (the untyped default, owner ruling 2026-12-07) lists the files git tracks only.
 * A tracked file deleted from disk is still listed (the copier counts it).
 * @param {string} root the repository top
 * @param {object} [deps] as runGit
 * @param {'tracked'|'all'} [scope] default 'all'
 * @returns {string[]} posix paths relative to `root`
 * @throws {Error} when git fails
 */
function listWorkingTree(root, deps = {}, scope = 'all') {
  // Named mutant DEFAULTCOPIESUNTRACKED: make the next line's condition `false` (the untracked files are then listed for 'tracked' too).
  const others = scope === 'tracked' ? [] : ['--others', '--exclude-standard'];
  const r = runGit(root, ['ls-files', '-z', '--cached', ...others], deps);
  if (!r.ok) { throw new Error(r.message); }
  return [...new Set(splitNul(r.stdout))];
}

/**
 * Resolve a user-typed ref to a commit id. `--end-of-options` keeps a ref that starts with `-` from
 * ever being read as an option.
 * @param {string} root the repository top
 * @param {string} ref as typed
 * @param {object} [deps] as runGit
 * @returns {{ok: true, commit: string}|{ok: false, message: string}}
 */
function resolveRef(root, ref, deps = {}) {
  // Named mutant NOENDOFOPTIONS: delete '--end-of-options' from the next line.
  const r = runGit(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], deps);
  const commit = r.ok ? r.stdout.toString('utf8').trim() : '';
  if (r.ok && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) { return { ok: true, commit }; }
  return { ok: false, message: `Error: --tree-ref ${ref} does not name a commit (git: ${r.ok ? 'unexpected output' : r.message}).` };
}

/**
 * The regular files of a commit's tree (modes 100644 and 100755; links, submodules and the rest are left out).
 * @param {string} root the repository top
 * @param {string} commit a 40-hex commit id from resolveRef
 * @param {object} [deps] as runGit
 * @returns {Array<{path: string, blob: string}>}
 * @throws {Error} when git fails
 */
function listRef(root, commit, deps = {}) {
  const r = runGit(root, ['ls-tree', '-r', '-z', '--full-tree', commit], deps);
  if (!r.ok) { throw new Error(r.message); }
  const out = [];
  for (const rec of splitNul(r.stdout)) {
    const tab = rec.indexOf('\t');
    const [mode, type, blob] = rec.slice(0, tab).split(' ');
    // Named mutant KEEPSYMLINKMODE: add `|| mode === '120000'` to the next condition.
    if (type === 'blob' && (mode === '100644' || mode === '100755')) { out.push({ path: rec.slice(tab + 1), blob }); }
  }
  return out;
}

/**
 * Parse the `git cat-file --batch` stream incrementally: a header line, `size` bytes, a newline.
 * @returns {{push: function(Buffer): (string|null), done: function(): boolean}}
 */
function batchParser(entries, wantBlob, onBlob) {
  let i = 0;
  let head = [];
  let cur = null;
  const finish = () => { cur = null; i += 1; };
  function header(line) {
    const entry = entries[i];
    const m = /^[0-9a-f]+ (\S+) (\d+)$/.exec(line);
    // A6: a missing object honours onBlob's 'stop' like any other entry.
    if (!m) { const v = onBlob(entry, null, { missing: true, size: 0 }); i += 1; return v === 'stop' ? 'stop' : null; }
    const size = Number(m[2]);
    const want = m[1] === 'blob' && wantBlob(entry, size);
    if (want === 'stop') { return 'stop'; }
    cur = { entry, size, left: size, want: Boolean(want), chunks: [], nl: false };
    return null;
  }
  function push(chunk) {
    while (chunk.length && i < entries.length) {
      if (!cur) {
        const nl = chunk.indexOf(10);
        if (nl < 0) { head.push(chunk); return null; }
        const line = Buffer.concat([...head, chunk.subarray(0, nl)]).toString('utf8');
        head = [];
        chunk = chunk.subarray(nl + 1);
        if (header(line) === 'stop') { return 'stop'; }
      } else if (cur.nl) {
        chunk = chunk.subarray(1);
        finish();
      } else {
        const take = Math.min(cur.left, chunk.length);
        if (cur.want) { cur.chunks.push(chunk.subarray(0, take)); }
        cur.left -= take;
        chunk = chunk.subarray(take);
        if (cur.left === 0) {
          cur.nl = true;
          if (onBlob(cur.entry, cur.want ? Buffer.concat(cur.chunks) : null, { size: cur.size, missing: false }) === 'stop') { return 'stop'; }
        }
      }
    }
    return null;
  }
  return { push, done: () => i >= entries.length };
}

/**
 * Read blobs over ONE `git cat-file --batch` child, in the order of `entries`, never holding the
 * whole stream: each blob's content is buffered only when `deps.wantBlob(entry, size)` says true
 * (judged from the header, before any content is read); false skips the content unread, and the
 * string 'stop' ends the run. `onBlob(entry, buffer|null, {size, missing})` is called once per entry
 * (buffer null when skipped or missing) and may return 'stop'. On every path (done, stop, error, timeout) the
 * promise settles only after the child has exited, so no git process is left standing in `root`.
 * @param {string} root the repository top
 * @param {Array<{path: string, blob: string}>} entries
 * @param {function} onBlob
 * @param {{wantBlob?: function, commandFor?: function, spawn?: function, childEnv?: object, timeoutMs?: number}} [deps]
 * @returns {Promise<{ok: true, stopped: boolean}|{ok: false, message: string}>}
 */
function readBlobs(root, entries, onBlob, deps = {}) {
  const git = resolveGit(['cat-file', '--batch'], deps);
  if (!git.ok) { return Promise.resolve(git); }
  if (!entries.length) { return Promise.resolve({ ok: true, stopped: false }); }
  return new Promise((resolve) => {
    const child = (deps.spawn || childProcess.spawn)(git.command, git.args, {
      cwd: root, env: gitEnv(deps), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false,
    });
    const parser = batchParser(entries, deps.wantBlob || (() => true), onBlob);
    let stderr = '';
    let settled = false;
    let timer;
    let grace;
    let outcome = null;
    // The promise settles only once the child has EXITED (its 'close'): a live child keeps the repository as its
    // cwd, and Windows refuses to remove a folder a process stands in (EPERM, measured 2026-12-07). A child that
    // never started (no pid) has nothing to wait for; one that does not report its exit is waited for at most
    // KILL_GRACE_MS, then killed with SIGKILL and given up on. Named mutant CHILDOPENATSETTLE: make `end` call `finish()` right after `child.kill()`.
    const finish = () => { clearTimeout(grace); resolve(outcome); };
    // B4: a child still standing after the grace is killed once more, hard, and then the wait is given up.
    // Named mutant NOREKILL: make giveUp just `finish()`.
    const giveUp = () => { try { child.kill('SIGKILL'); } catch { /* already gone */ } finish(); };
    const end = (result) => {
      if (settled) { return; }
      settled = true;
      outcome = result;
      clearTimeout(timer);
      if (child.pid === undefined) { finish(); return; }
      try { child.kill(); } catch { /* already gone */ }
      grace = setTimeout(giveUp, deps.killGraceMs || KILL_GRACE_MS);
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => end({ ok: false, message: 'git cat-file timed out' }), deps.timeoutMs || GIT_TIMEOUT_MS);
    };
    arm();
    child.on('error', (err) => end({ ok: false, message: firstLine(err.message, 'git failed') }));
    child.stderr.on('data', (d) => { if (stderr.length < 4096) { stderr += d; } });
    child.stdout.on('data', (chunk) => {
      if (settled) { return; }
      arm();
      let verdict;
      try { verdict = parser.push(chunk); } catch (err) { end({ ok: false, message: err.message }); return; }
      if (verdict === 'stop') { end({ ok: true, stopped: true }); } else if (parser.done()) { end({ ok: true, stopped: false }); }
    });
    child.on('close', (code) => {
      end(parser.done() ? { ok: true, stopped: false } : { ok: false, message: firstLine(stderr, `git cat-file ended early (exit ${code})`) });
      finish();
    });
    child.stdin.on('error', () => { /* the child ended; close reports it */ });
    child.stdin.end(`${entries.map((e) => e.blob).join('\n')}\n`);
  });
}

module.exports = { runGit, gitTopLevel, listWorkingTree, resolveRef, listRef, readBlobs };
