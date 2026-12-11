// tests/council/tree-git-version.test.js
'use strict';

/**
 * #307 step 3a (I6): on a git older than 2.45 GIT_NO_LAZY_FETCH is ignored, so a partial clone is
 * refused as a git tree source (working tree and ref); on 2.45 or later no config is read.
 * git is a fake: `git --version` and `git config` answer from a table, every other call is recorded.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');
const { parseGitVersion } = require('../../src/council/tree-git-version');

let fake;
let tmpRoot;

beforeEach(() => {
  fake = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-git-ver-')));
  tmpRoot = path.join(fake, 'tmp');
  fs.mkdirSync(tmpRoot);
  fs.writeFileSync(path.join(fake, 'a.txt'), 'a');
});
afterEach(() => { fs.rmSync(fake, { recursive: true, force: true }); });

const COMMIT = 'a'.repeat(40);

/**
 * @param {{version: string, partial?: boolean, remote?: string}} cfg
 * @returns {{deps: object, calls: string[][]}} calls = every git argument list after the fixed options
 */
function fakeGit(cfg) {
  const calls = [];
  const spawnSync = (cmd, args) => {
    const a = args.slice(4);
    calls.push(a);
    const out = (text) => ({ status: 0, stdout: Buffer.from(text) });
    if (a[0] === '--version') { return out(`${cfg.version}\n`); }
    if (a[0] === 'rev-parse' && a.includes('--show-toplevel')) { return out(`${fake}\n`); }
    if (a[0] === 'rev-parse') { return out(`${COMMIT}\n`); }
    if (a[0] === 'config') {
      // Council round 3 A1: one effective read (`config -z [--show-scope] --get-regexp`), answered like real git: with
      // --show-scope each entry is `scope NUL key LF value NUL`, without it `key LF value NUL`; a bare key has no LF value.
      // cfg.partial / cfg.remote ('remote.x.promisor v' lines) sit in scope cfg.scope (default local; globalOnly: global);
      // cfg.entries adds {scope, key, value} rows. A `--local` read sees only local rows (it does not follow includes).
      const rows = [...(cfg.entries || [])];
      const scope = cfg.globalOnly ? 'global' : (cfg.scope || 'local');
      if (cfg.partial) { rows.push({ scope, key: 'extensions.partialclone', value: cfg.partialValue === undefined ? 'origin' : cfg.partialValue }); }
      for (const line of String(cfg.remote || '').split('\n').filter(Boolean)) {
        const sp = line.indexOf(' ');
        rows.push(sp < 0 ? { scope, key: line } : { scope, key: line.slice(0, sp), value: line.slice(sp + 1) });
      }
      const local = a.includes('--local');
      const shown = rows.filter((r) => !local || (r.scope === 'local' && !r.included));
      if (!shown.length) { return { status: 1, stdout: Buffer.from(''), stderr: '' }; }
      const withScope = a.includes('--show-scope');
      return out(shown.map((r) => `${withScope ? `${r.scope}\0` : ''}${r.key}${r.value === undefined ? '' : `\n${r.value}`}\0`).join(''));
    }
    if (a[0] === 'ls-files') { return out('a.txt\0'); }
    if (a[0] === 'ls-tree') { return out(`100644 blob ${'b'.repeat(40)}\ta.txt\0`); }
    return { status: 1, stdout: Buffer.from(''), stderr: 'unexpected' };
  };
  const readBlobs = async (root, entries, onBlob) => { calls.push(['cat-file']); entries.forEach((e) => onBlob(e, Buffer.from('a'), { size: 1, missing: false })); return { ok: true, stopped: false }; };
  return { calls, deps: { tmpRoot, commandFor: (n, a) => ({ command: 'git-fake', args: a, shell: false }), spawnSync, readBlobs } };
}

const SOURCES = [
  ['working tree', { source: 'working-tree', project: null, runId: 'v1' }],
  ['ref', { source: 'ref', ref: 'main', project: null, runId: 'v2' }],
];
const touchedRepo = (calls) => calls.filter((a) => ['ls-files', 'ls-tree', 'cat-file'].includes(a[0]) || (a[0] === 'rev-parse' && a[1] === '--verify'));
const build = (opts, deps) => buildTreeSnapshot({ ...opts, project: fake }, deps);

describe('a partial clone on git older than 2.45', () => {
  test.each(SOURCES)('%s: extensions.partialClone is refused, naming --tree-from, before any listing or blob read', async (name, opts) => {
    const { deps, calls } = fakeGit({ version: 'git version 2.44.0', partial: true });
    const r = await build(opts, deps);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('BAD_ARGS');
    expect(r.message).toMatch(/^Error: /);
    expect(r.message).toContain('older than 2.45');
    expect(r.message).toContain('partial clone');
    expect(r.message).toContain('--tree-from <dir>');
    expect(touchedRepo(calls)).toEqual([]);
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  });

  test.each(SOURCES)('%s: remote.origin.promisor=true alone is refused', async (name, opts) => {
    const { deps, calls } = fakeGit({ version: 'git version 2.44.0', remote: 'remote.origin.promisor true\n' });
    const r = await build(opts, deps);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('--tree-from <dir>');
    expect(touchedRepo(calls)).toEqual([]);
  });

  test.each(SOURCES)('%s: neither marker (or a promisor set to false) proceeds', async (name, opts) => {
    for (const remote of [undefined, 'remote.origin.promisor false\n']) {
      const { deps } = fakeGit({ version: 'git version 2.44.0', remote });
      const r = await build({ ...opts, runId: `${opts.runId}${remote ? 'f' : 'n'}` }, deps);
      expect(r.ok).toBe(true);
      r.tree.release();
    }
  });

  test.each(SOURCES)('%s: an unparseable version counts as old, so a marker refuses', async (name, opts) => {
    const { deps } = fakeGit({ version: 'not git output at all', partial: true });
    const r = await build(opts, deps);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('older than 2.45');
  });

  // #307 follow-ups Task 7 (fix round 1, M1): the refusal in the brackets already says what to do (--tree-from, or git
  // 2.45), so the notice says it once there and closes with --no-tree alone, never the generic --tree tip.
  test('a default copy refused for old git carries a remedy that does not say --tree', async () => {
    const { REMEDY_IN_REASON, treeDefaultSkipped } = require('../../src/council/tree-default-text');
    const text = require('../../src/council/tree-text');
    const r = await build({ ...SOURCES[0][1], defaulted: true }, fakeGit({ version: 'git version 2.44.0', partial: true }).deps);
    expect(r.ok).toBe(false);
    expect(REMEDY_IN_REASON).toBe('');
    expect(r.remedy).toBe(REMEDY_IN_REASON);
    const notice = treeDefaultSkipped(r.message, r.remedy);
    expect(notice).toBe(`Notice: the working-tree copy a review run makes by default was skipped (${text.treeOldGitPartialClone()}), so the seats have no read access this run and see the briefing only; pass --no-tree to silence this notice.`);
    expect(notice.split('--tree-from').length - 1).toBe(1);
    expect(notice.split('upgrade git to 2.45 or later').length - 1).toBe(1);
    const typed = await build({ ...SOURCES[0][1], runId: 'v1t' }, fakeGit({ version: 'git version 2.44.0', partial: true }).deps);
    expect(typed.ok).toBe(false);
    expect('remedy' in typed).toBe(false);
  });

  // M1's other half: an MCP caller reads the recorded reason (run.json treeSkipped, through treeStatusOf and
  // mcpTreeWording, as amicus_status and amicus_wait do). It still ends with advice an MCP caller can act on, and names
  // no CLI flag.
  test('a default copy skipped for old git reads over MCP as a reason ending "upgrade git to 2.45 or later"', async () => {
    const { skipRecord, treeStatusOf } = require('../../src/council/tree-outcome');
    const { mcpTreeWording } = require('../../src/mcp-council-tree');
    const r = await build({ ...SOURCES[0][1], defaulted: true }, fakeGit({ version: 'git version 2.44.0', partial: true }).deps);
    const reason = mcpTreeWording(treeStatusOf({ treeSkipped: skipRecord(r.message) }).reason);
    expect(reason).toBe("this git is older than 2.45 and the repository is a partial clone, so amicus cannot stop git fetching from its remote (which would run commands from the repository's own config); upgrade git to 2.45 or later");
    expect(reason).not.toMatch(/--[a-z]/);
  });
});

describe('council round 2 C4: only a set value that applies to this repository is a partial clone', () => {
  test.each(SOURCES)('%s: extensions.partialClone empty, and remote.origin.promisor=false, proceed', async (name, opts) => {
    const cases = [{ partial: true, partialValue: '' }, { remote: 'remote.origin.promisor false\n' },
      { remote: 'remote.origin.promisor off\nremote.up.promisor 0\n' }];
    for (const [i, cfg] of cases.entries()) {
      for (const version of ['git version 2.44.0', 'git version 2.25.1']) { // two old gits (round 3 read them differently)
        const { deps } = fakeGit({ version, ...cfg });
        const r = await build({ ...opts, runId: `${opts.runId}c${i}${version.length}` }, deps);
        expect(r.ok).toBe(true);
        r.tree.release();
      }
    }
  });

  // Council round 4 C1/D3 (ruling, reverses round 3): git can use a promisor remote configured globally (or in the system
  // config, or an included file) for this repository, so a marker in ANY scope counts. Named mutant GLOBALPROMISORSKIPPED
  // (tree-git-version.js: read with --show-scope on git 2.26+ and skip the global and system entries again): reddens.
  test.each(SOURCES)('%s: a marker present only in a global or system config is refused (any scope counts)', async (name, opts) => {
    for (const version of ['git version 2.44.0', 'git version 2.26.0', 'git version 2.25.1']) {
      for (const scope of ['global', 'system']) {
        for (const cfg of [{ partial: true }, { remote: 'remote.origin.promisor true\n' }]) {
          const { deps, calls } = fakeGit({ version, ...cfg, scope });
          const r = await build(opts, deps);
          expect(r.ok).toBe(false);
          expect(r.message).toContain('--tree-from <dir>');
          expect(touchedRepo(calls)).toEqual([]);
        }
      }
    }
  });
});

// 4.19.0 release council round 1 C1: git reads extensions.partialClone as the NAME of the promisor remote, not as a
// yes/no value, so a remote named `false`, `off`, `no` or `0` is a partial clone git fetches from (measured on git 2.56
// with lazy fetch on, as git older than 2.45 always behaves). Any non-empty value counts; an empty one names no remote
// (git's fetch from "" fails, measured). Named mutant PARTIALCLONEFALSEWORD (tree-git-version.js :: hasPromisor: read
// extensions.partialClone through the yes/no test again, as remote.<name>.promisor is): every row below reddens.
describe('4.19.0 release round 1 C1: extensions.partialClone names a remote, so a false-looking name still counts', () => {
  // Fix round B1: a quoted blank (" ") is a value git keeps as it is and fetches from, so it counts too (named mutant
  // PARTIALCLONETRIMMED: trim the value before the empty test again; the " " row reddens).
  test.each(SOURCES)('%s: extensions.partialClone set to false, off, no, 0, FALSE or a quoted blank is refused on an old git', async (name, opts) => {
    for (const [i, partialValue] of ['false', 'off', 'no', '0', 'FALSE', ' '].entries()) {
      for (const [j, version] of ['git version 2.44.0', 'git version 2.25.1'].entries()) {
        const { deps, calls } = fakeGit({ version, partial: true, partialValue });
        const r = await build({ ...opts, runId: `${opts.runId}p${i}v${j}` }, deps);
        expect(r.ok).toBe(false);
        expect(r.message).toContain('--tree-from <dir>');
        expect(touchedRepo(calls)).toEqual([]);
      }
    }
  });
});

describe('council round 3 A1: the effective configuration is read, not --local alone', () => {
  // Named mutant INCLUDEDPROMISORMISSED (put `--local` back into the read in tree-git-version.js): the included-file rows fail.
  test.each(SOURCES)('%s: a marker in a file included from the local config is refused (the read has no --local)', async (name, opts) => {
    for (const entries of [[{ scope: 'local', key: 'remote.origin.promisor', value: 'true', included: true }],
      [{ scope: 'local', key: 'extensions.partialclone', value: 'origin', included: true }]]) {
      const { deps, calls } = fakeGit({ version: 'git version 2.44.0', entries });
      const r = await build(opts, deps);
      expect(r.ok).toBe(false);
      expect(r.message).toContain('--tree-from <dir>');
      expect(touchedRepo(calls)).toEqual([]);
      const reads = calls.filter((c) => c[0] === 'config');
      expect(reads).toEqual([['config', '-z', '--get-regexp','^(extensions\\.partialclone|remote\\..*\\.promisor)$']]);
    }
  });

  test.each(SOURCES)('%s: a marker in the local or worktree scope is refused', async (name, opts) => {
    for (const scope of ['local', 'worktree']) {
      const { deps } = fakeGit({ version: 'git version 2.40.1', remote: 'remote.origin.promisor true\n', scope });
      const r = await build({ ...opts, runId: `${opts.runId}${scope}` }, deps);
      expect(r.ok).toBe(false);
      expect(r.message).toContain('partial clone');
    }
  });

  test.each(SOURCES)('%s: a true global marker beside a false local one refuses; so does a true local one beside a false global one', async (name, opts) => {
    const quiet = fakeGit({ version: 'git version 2.44.0', entries: [{ scope: 'global', key: 'remote.g.promisor', value: 'true' }, { scope: 'local', key: 'remote.origin.promisor', value: 'false' }] });
    const r1 = await build({ ...opts, runId: `${opts.runId}q` }, quiet.deps);
    expect(r1.ok).toBe(false); // remote g is a promisor git can fetch from for this repository
    const loud = fakeGit({ version: 'git version 2.44.0', entries: [{ scope: 'global', key: 'remote.g.promisor', value: 'false' }, { scope: 'local', key: 'remote.origin.promisor' }] });
    const r2 = await build({ ...opts, runId: `${opts.runId}l` }, loud.deps);
    expect(r2.ok).toBe(false); // a bare key means true
  });

  test.each(SOURCES)('%s: every old git (2.44, 2.26, older than 2.26, unparseable) reads one effective config, no scope filter', async (name, opts) => {
    for (const version of ['git version 2.44.0', 'git version 2.26.0', 'git version 2.25.1', 'git version 1.8.3.1', 'garbled']) {
      const { deps, calls } = fakeGit({ version, partial: true, globalOnly: true });
      const r = await build({ ...opts, runId: `${opts.runId}${version.length}` }, deps);
      expect(r.ok).toBe(false);
      expect(r.message).toContain('--tree-from <dir>');
      expect(calls.filter((c) => c[0] === 'config')).toEqual([['config', '-z', '--get-regexp', '^(extensions\\.partialclone|remote\\..*\\.promisor)$']]);
    }
  });

  test.each(SOURCES)('%s: output of an unexpected shape fails closed', async (name, opts) => {
    const { deps } = fakeGit({ version: 'git version 2.44.0' });
    const spawn = deps.spawnSync;
    deps.spawnSync = (cmd, args) => (args.slice(4)[0] === 'config' ? { status: 0, stdout: Buffer.from('local\0') } : spawn(cmd, args));
    const r = await build(opts, deps);
    expect(r.ok).toBe(false);
  });

  test.each(SOURCES)('%s: a failed config read still fails closed', async (name, opts) => {
    const { deps } = fakeGit({ version: 'git version 2.44.0' });
    const spawn = deps.spawnSync;
    deps.spawnSync = (cmd, args) => (args.slice(4)[0] === 'config' ? { status: 128, stdout: Buffer.from(''), stderr: 'fatal' } : spawn(cmd, args));
    const r = await build(opts, deps);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('partial clone');
  });
});

describe('council round 3 A1 on the real git (its config read, the version stood in as 2.44)', () => {
  const { oldGitPartialCloneRefusal } = require('../../src/council/tree-git-version');
  const { execFileSync } = require('child_process');
  /** A repository in `fake`, git's global config pointed at a file of the test's own, the system config off. */
  function realRepo(globalText) {
    const env = { GIT_CONFIG_GLOBAL: path.join(fake, 'global.cfg'), GIT_CONFIG_NOSYSTEM: '1' };
    fs.writeFileSync(env.GIT_CONFIG_GLOBAL, globalText || '');
    const repo = path.join(fake, 'repo');
    fs.mkdirSync(repo);
    const run = (args) => execFileSync('git', args, { cwd: repo, env: { ...process.env, ...env }, stdio: 'pipe' });
    run(['init', '-q']);
    return { repo, run, deps: { gitVersion: 'git version 2.44.0', childEnv: env } };
  }

  test('a promisor in a file the local config includes is refused; so is the same marker in the global config (round 4)', () => {
    const inc = path.join(fake, 'inc.cfg');
    fs.writeFileSync(inc, '[remote "origin"]\n\tpromisor = true\n');
    const plain = realRepo('');
    expect(oldGitPartialCloneRefusal(plain.repo, plain.deps)).toBeNull(); // no marker anywhere
    plain.run(['config', 'include.path', inc.split(path.sep).join('/')]);
    expect(oldGitPartialCloneRefusal(plain.repo, plain.deps)).toMatch(/^Error: .*--tree-from <dir>/);
    fs.rmSync(plain.repo, { recursive: true, force: true });
    const g = realRepo('[remote "g"]\n\tpromisor = true\n[extensions]\n\tpartialClone = g\n');
    expect(oldGitPartialCloneRefusal(g.repo, g.deps)).toMatch(/^Error: .*--tree-from <dir>/); // global only: git can still use it here
  });
});

describe('git 2.45 or later', () => {
  test.each([['2.45.0'], ['2.50'], ['3.0.1']])('git %s with both markers set proceeds and reads no config', async (v) => {
    for (const [, opts] of SOURCES) {
      const { deps, calls } = fakeGit({ version: `git version ${v}`, partial: true, remote: 'remote.origin.promisor true\n' });
      const r = await build({ ...opts, runId: `${opts.runId}${v}` }, deps);
      expect(r.ok).toBe(true);
      r.tree.release();
      expect(calls.filter((a) => a[0] === 'config')).toEqual([]);
    }
  });
});

describe('parseGitVersion', () => {
  test('Git for Windows and Apple Git version strings parse', () => {
    expect(parseGitVersion('git version 2.44.0.windows.1')).toEqual({ major: 2, minor: 44 });
    expect(parseGitVersion('git version 2.39.5 (Apple Git-154)')).toEqual({ major: 2, minor: 39 });
    expect(parseGitVersion('git version 2.56.1.windows.2\n')).toEqual({ major: 2, minor: 56 });
    expect(parseGitVersion('hello')).toBeNull();
    expect(parseGitVersion('')).toBeNull();
  });
});
