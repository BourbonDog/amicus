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
      // C4: the markers live in the repository's config unless cfg.globalOnly (then only a read WITHOUT --local sees them).
      const local = a[1] === '--local';
      const op = local ? a[2] : a[1];
      const seen = (v) => (cfg.globalOnly && local ? undefined : v);
      const notSet = { status: 1, stdout: Buffer.from(''), stderr: '' };
      const partial = seen(cfg.partial ? (cfg.partialValue === undefined ? 'origin' : cfg.partialValue) : undefined);
      if (op === '--get') { return partial === undefined ? notSet : out(`${partial}\n`); }
      if (op === '--get-regexp') { const r = seen(cfg.remote); return r ? out(r) : notSet; }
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
});

describe('council round 2 C4: only a set value in the repository\'s own config is a partial clone', () => {
  test.each(SOURCES)('%s: extensions.partialClone empty or false, and remote.origin.promisor=false, proceed', async (name, opts) => {
    const cases = [{ partial: true, partialValue: '' }, { partial: true, partialValue: 'false' }, { remote: 'remote.origin.promisor false\n' }];
    for (const [i, cfg] of cases.entries()) {
      const { deps, calls } = fakeGit({ version: 'git version 2.44.0', ...cfg });
      const r = await build({ ...opts, runId: `${opts.runId}c${i}` }, deps);
      expect(r.ok).toBe(true);
      r.tree.release();
      expect(calls.filter((c) => c[0] === 'config').every((c) => c[1] === '--local')).toBe(true); // the repository's config only
    }
  });

  test.each(SOURCES)('%s: a marker present only in a global/system config proceeds', async (name, opts) => {
    const { deps } = fakeGit({ version: 'git version 2.44.0', partial: true, remote: 'remote.origin.promisor true\n', globalOnly: true });
    const r = await build(opts, deps);
    expect(r.ok).toBe(true);
    r.tree.release();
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
