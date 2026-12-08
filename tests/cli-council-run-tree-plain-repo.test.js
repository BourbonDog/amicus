// tests/cli-council-run-tree-plain-repo.test.js
'use strict';

// Real git children in every test (the 30 s bound tests/cli-council-run-tree-default.test.js uses).
jest.setTimeout(30000);

/**
 * #307 step 3b, wave 2 (owner ruling "B"): with the internal --tree-roots, a ref copy is made only from an ordinary
 * repository (src/council/tree-plain-repo.js :: plainRepoRefusal). It replaces the previous wave's list of redirections,
 * which two executed bypasses defeated (the first two describe blocks below; both copied the outside file at 327cf5f2).
 * Without --tree-roots nothing changes, and the default copy and --tree are not touched by the rule.
 *
 * This is the one test file that creates links: a directory junction on win32 (no privilege needed), a symlink
 * elsewhere. A file symlink needs privilege on Windows, so the loose-object test is skipped there, by name.
 * Every link is removed as a link (never recursively through it) before its scratch folder is removed.
 *
 * Named mutants (src/council/tree-plain-repo.js and src/council/tree-roots.js, each restored by editing), and the test
 * each turns red: GITFOLDERNOTREAL ("a .git that is a link"); GITDIRELSEWHERE, COMMONDIRELSEWHERE and TOPLEVELELSEWHERE
 * (the seam answers naming another folder); WORKTREESET (both core.worktree tests); COMMONDIRFILE ("a commondir file
 * that names the folder itself"); ALTERNATESPRESENT ("objects/info/alternates present"); OBJECTSLINKED ("a refs folder
 * that is a link"); LOOSELINKED ("a directory link inside a loose-object folder", and on POSIX also "a loose object file
 * that is a link"); ASKFROMPROJECT ("from a subfolder project" and "a nested repository naming a plain top").
 * Wave 3: PACKENTRYLINKED ("a directory link directly inside objects/pack", and on POSIX "a pack file that is a link");
 * OBJECTSENTRYLINKED (both "a directory link directly inside objects" tests); WORKTREESET still turns "core.worktree
 * answered with a value (status 0)" red.
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { tempRoot } = require('./helpers/temp-root');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const dflt = require('../src/council/tree-default-text');

const REFUSAL = 'Error: the copy of the repository was refused: over MCP a git ref can be read only from an ordinary repository, '
  + 'one whose .git is a real folder at its top with no shared, redirected or linked git data; give tree: "working" or omit '
  + 'treeRef to review the files on disk, or run the review from the CLI';

let allowed; let ext; let snapTmp; let err; let links;
beforeEach(() => {
  allowed = tempRoot('cli-tree-plain-in-');
  ext = tempRoot('cli-tree-plain-ext-');
  snapTmp = tempRoot('cli-tree-plain-tmp-');
  links = [];
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  err.mockRestore();
  for (const l of links.reverse()) { // the link itself, never what it points at
    try { fs.unlinkSync(l); } catch { try { fs.rmdirSync(l); } catch { /* already gone */ } }
  }
  for (const d of [allowed, ext, snapTmp]) { fs.rmSync(d, { recursive: true, force: true }); }
});

const git = (cwd, ...a) => {
  const r = cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${a.join(' ')} failed: ${r.stderr}`); }
  return r.stdout;
};
/** git's own spelling of a path inside a pointer or config file: forward slashes on every platform. */
const gitPath = (p) => p.split(path.sep).join('/');
/** A repository at `dir` with one committed file. */
const repo = (dir, name = 'a.txt', body = 'committed') => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, name), body);
  git(dir, 'add', name);
  git(dir, 'commit', '-q', '-m', 'x');
  return dir;
};
/** A directory link: a junction on win32, a symlink elsewhere. Recorded for removal. */
const dirLink = (target, at) => { fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir'); links.push(at); };
/** Replace the folder `at` by a directory link to `target`. */
const swapForLink = (at, target) => { fs.rmSync(at, { recursive: true, force: true }); dirLink(target, at); };
/** The outside repository, with the file that must never be copied over MCP. */
const secret = () => repo(path.join(ext, 's'), 'secret.txt', 'outside');

const spyBuild = () => jest.fn(async () => ({ ok: true, tree: { source: 'ref', files: 1, bytes: 1, withheld: {}, release() {} } }));
const run = (project, withRoots, deps = {}, args = { 'tree-ref': 'HEAD' }) => checkCouncilRunTree({
  args: { ...args, ...(withRoots ? { 'tree-roots': JSON.stringify([allowed]) } : {}) },
  project, intent: 'review', toolIds: [], runId: 'x',
}, { tmpRoot: snapTmp, homedir: () => snapTmp, ...deps });

/** Refused with the one sentence, which names no path, and the snapshot builder never called. */
async function expectRefused(project, deps = {}) {
  const build = spyBuild();
  const r = await run(project, true, { buildTreeSnapshot: build, ...deps });
  expect(r.error && r.error.message).toBe(REFUSAL);
  expect(r.error.code).toBe('BAD_ARGS');
  expect(build).not.toHaveBeenCalled();
}
/** The real builder copies `files` files (a ref copy). */
async function expectCopied(project, withRoots, files = 1) {
  const r = await run(project, withRoots);
  expect(r.error).toBeNull();
  try { expect(r.tree.source).toBe('ref'); expect(r.tree.files).toBe(files); } finally { r.tree.release(); }
}

test('the sentence is the module\'s, and the MCP rewording leaves it intact', () => {
  const { PLAIN_REPO_REASON } = require('../src/council/tree-plain-repo');
  const { mcpTreeWording } = require('../src/mcp-council-tree');
  expect(`Error: the copy of the repository was refused: ${PLAIN_REPO_REASON}`).toBe(REFUSAL);
  expect(mcpTreeWording(REFUSAL)).toBe(REFUSAL);
  expect(mcpTreeWording(`BAD_ARGS: ${REFUSAL}`)).toBe(`BAD_ARGS: ${REFUSAL}`);
});

/**
 * Bypass 1 (text files only): project <allowed>/x/sub, whose plain `.git` sets core.worktree to <allowed>/x; x/.git is a
 * pointer FILE to the outside repository. git names x as the top (inside the roots), and the builder runs git from x.
 */
function bypassOne() {
  secret();
  const x = path.join(allowed, 'x');
  const sub = path.join(x, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  git(sub, 'init', '-q');
  git(sub, 'config', 'core.worktree', gitPath(x));
  fs.writeFileSync(path.join(x, '.git'), `gitdir: ${gitPath(path.join(ext, 's', '.git'))}\n`);
  return sub;
}

describe('bypass 1: a nested repository names a top whose .git is a pointer file to an outside repository', () => {
  test('git names the top inside the roots; the ref copy is refused', async () => {
    const sub = bypassOne();
    const top = require('../src/council/tree-git').gitTopLevel(sub);
    expect(top.ok).toBe(true);
    expect(require('../src/council/tree-roots').outsideRoots(top.root, [allowed])).toBe(false); // the roots check alone lets it through
    await expectRefused(sub);
  });

  test('without --tree-roots it copies the outside file, as at 327cf5f2', async () => { await expectCopied(bypassOne(), false); });

  // The docs say the default copy and --tree read files from disk under the top folder: pinned with this very setup.
  test('with --tree-roots, the default copy and --tree do not copy the outside file (the copy would hold no files)', async () => {
    const sub = bypassOne();
    const d = await run(sub, true, {}, {});
    expect(d.error).toBeNull();
    expect(d.tree).toBeNull();
    expect(d.skipped).toEqual({ reason: dflt.EMPTY_REASON });
    const t = await run(sub, true, {}, { tree: true });
    expect(t.error.message).toBe(`Error: ${dflt.emptyRefusal('--tree')}`);
  });
});

/** Bypass 2 (links): an ordinary .git folder inside the roots whose objects and refs are directory links to an outside repository's. */
function bypassTwo() {
  secret();
  const r = path.join(allowed, 'r');
  fs.mkdirSync(r);
  git(r, 'init', '-q');
  swapForLink(path.join(r, '.git', 'objects'), path.join(ext, 's', '.git', 'objects'));
  swapForLink(path.join(r, '.git', 'refs'), path.join(ext, 's', '.git', 'refs'));
  return r;
}

describe('bypass 2: objects and refs are directory links to an outside repository', () => {
  test('refused', async () => { await expectRefused(bypassTwo()); });
  test('without --tree-roots it copies the outside file, as at 327cf5f2', async () => { await expectCopied(bypassTwo(), false); });
});

test('a refs folder that is a link to an outside repository\'s refs: refused', async () => {
  repo(path.join(ext, 's'));
  const r = repo(path.join(allowed, 'r'));
  swapForLink(path.join(r, '.git', 'refs'), path.join(ext, 's', '.git', 'refs'));
  await expectRefused(r);
});

test('a .git that is a link to an outside repository\'s .git: refused; without --tree-roots copied as before', async () => {
  secret();
  const j = path.join(allowed, 'j');
  fs.mkdirSync(j);
  dirLink(path.join(ext, 's', '.git'), path.join(j, '.git'));
  await expectRefused(j);
  await expectCopied(j, false);
});

// A file symlink needs a privilege on Windows that a test cannot assume.
const posixOnly = process.platform === 'win32' ? test.skip : test;
posixOnly(`a loose object file that is a link to an outside repository's object: refused (${process.platform === 'win32' ? 'skipped on win32: a file symlink needs privilege there' : 'POSIX'})`, async () => {
  const s = secret();
  const r = path.join(allowed, 'r');
  fs.mkdirSync(r);
  git(r, 'init', '-q');
  const objects = path.join(s, '.git', 'objects');
  for (const d of fs.readdirSync(objects).filter((n) => /^[0-9a-f]{2}$/.test(n))) {
    fs.mkdirSync(path.join(r, '.git', 'objects', d));
    for (const f of fs.readdirSync(path.join(objects, d))) {
      const at = path.join(r, '.git', 'objects', d, f);
      fs.symlinkSync(path.join(objects, d, f), at, 'file'); links.push(at);
    }
  }
  fs.mkdirSync(path.join(r, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(r, '.git', 'refs', 'heads', 'main'), git(s, 'rev-parse', 'HEAD'));
  await expectCopied(r, false); // the links do carry the outside repository's objects
  await expectRefused(r);
});

// The same check, with a link that needs no privilege anywhere: a directory link named like a loose object.
test('a directory link inside a loose-object folder: refused', async () => {
  const r = repo(path.join(allowed, 'r'));
  const objects = path.join(r, '.git', 'objects');
  const two = fs.readdirSync(objects).find((n) => /^[0-9a-f]{2}$/.test(n));
  fs.mkdirSync(path.join(ext, 'd'));
  dirLink(path.join(ext, 'd'), path.join(objects, two, 'f'.repeat(38)));
  await expectRefused(r);
});

// Wave 3 W3: a link directly inside objects/pack, or directly inside objects (which the loose-object pass skips, a link not
// being a real folder). Each points at an empty outside folder; without the guard line the copy goes ahead.
describe('links directly inside the object store', () => {
  const emptyOutside = () => { const d = path.join(ext, 'd'); fs.mkdirSync(d); return d; };
  test('a directory link directly inside objects/pack: refused; without --tree-roots copied as before', async () => {
    const r = repo(path.join(allowed, 'r'));
    dirLink(emptyOutside(), path.join(r, '.git', 'objects', 'pack', 'zz'));
    await expectCopied(r, false);
    await expectRefused(r);
  });

  test.each([['a non-hex name', () => 'zz'], ['a two-hex name', (taken) => {
    for (let i = 0; i < 256; i++) { const n = i.toString(16).padStart(2, '0'); if (!taken.includes(n)) { return n; } }
    throw new Error('every two-hex name is taken');
  }]])('a directory link directly inside objects with %s: refused; without --tree-roots copied as before', async (what, pick) => {
    const r = repo(path.join(allowed, 'r'));
    const objects = path.join(r, '.git', 'objects');
    dirLink(emptyOutside(), path.join(objects, pick(fs.readdirSync(objects))));
    await expectCopied(r, false);
    await expectRefused(r);
  });

  posixOnly(`a pack file that is a link to an outside repository's pack: refused (${process.platform === 'win32' ? 'skipped on win32: a file symlink needs privilege there' : 'POSIX'})`, async () => {
    const s = secret();
    git(s, 'repack', '-q', '-a', '-d');
    const spack = path.join(s, '.git', 'objects', 'pack');
    const r = path.join(allowed, 'r');
    fs.mkdirSync(r);
    git(r, 'init', '-q');
    for (const f of fs.readdirSync(spack).filter((n) => n.endsWith('.pack') || n.endsWith('.idx'))) {
      const at = path.join(r, '.git', 'objects', 'pack', f);
      fs.symlinkSync(path.join(spack, f), at, 'file'); links.push(at);
    }
    fs.mkdirSync(path.join(r, '.git', 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(r, '.git', 'refs', 'heads', 'main'), git(s, 'rev-parse', 'HEAD'));
    await expectCopied(r, false); // the links do carry the outside repository's objects
    await expectRefused(r);
  });
});

describe('.git pointer files', () => {
  test('to an outside repository: refused; without --tree-roots copied as before', async () => {
    secret();
    const x = path.join(allowed, 'x');
    fs.mkdirSync(x);
    fs.writeFileSync(path.join(x, '.git'), `gitdir: ${gitPath(path.join(ext, 's', '.git'))}\n`);
    await expectRefused(x);
    await expectCopied(x, false);
  });

  test('a relative pointer, even to a plain repository inside the roots: refused', async () => {
    repo(path.join(allowed, 'in'));
    const y = path.join(allowed, 'y');
    fs.mkdirSync(y);
    fs.writeFileSync(path.join(y, '.git'), 'gitdir: ../in/.git\n');
    await expectCopied(y, false);
    await expectRefused(y);
  });
});

describe('a real linked worktree (git worktree add)', () => {
  test('its main repository inside the roots: refused (new in wave 2); without --tree-roots copied as before', async () => {
    const main = repo(path.join(allowed, 'main'));
    const wt = path.join(allowed, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    await expectRefused(wt);
    await expectCopied(wt, false);
  });

  test('its main repository outside the roots: refused', async () => {
    const main = repo(path.join(ext, 'main'));
    const wt = path.join(allowed, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    await expectRefused(wt);
  });
});

test('a .git folder holding a commondir file: refused; without --tree-roots it reads the outside repository, as before', async () => {
  secret();
  const c = path.join(allowed, 'c');
  fs.mkdirSync(c);
  git(c, 'init', '-q');
  fs.writeFileSync(path.join(c, '.git', 'commondir'), `${gitPath(path.join(ext, 's', '.git'))}\n`);
  await expectRefused(c);
  await expectCopied(c, false);
});

// git honours a commondir file in any git folder; one that names the folder itself passes every other condition.
test('a .git folder holding a commondir file that names the folder itself: refused (its mere presence)', async () => {
  const c = repo(path.join(allowed, 'c'));
  fs.writeFileSync(path.join(c, '.git', 'commondir'), '.\n');
  await expectCopied(c, false);
  await expectRefused(c);
});

describe('objects/info/alternates present (git clone --shared)', () => {
  let alt;
  beforeEach(() => {
    const src = repo(path.join(ext, 'src'));
    alt = path.join(allowed, 'alt');
    git(allowed, 'clone', '-q', '--shared', src, alt);
    expect(fs.existsSync(path.join(alt, '.git', 'objects', 'info', 'alternates'))).toBe(true);
  });
  test('refused', async () => { await expectRefused(alt); });
  test('without --tree-roots it copies as before', async () => { await expectCopied(alt, false); });
});

describe('core.worktree set (to the top folder itself, so no other condition refuses)', () => {
  test('in the repository\'s own config: refused; without --tree-roots copied as before', async () => {
    const w = repo(path.join(allowed, 'w'));
    git(w, 'config', 'core.worktree', gitPath(w));
    await expectRefused(w);
    await expectCopied(w, false);
  });

  test('through an included config file (include.path): refused', async () => {
    const i = repo(path.join(allowed, 'i'));
    fs.writeFileSync(path.join(i, '.git', 'extra.cfg'), `[core]\n\tworktree = ${gitPath(i)}\n`);
    git(i, 'config', 'include.path', 'extra.cfg');
    expect(git(i, 'config', '--get', 'core.worktree').trim()).toBe(gitPath(i)); // git does read it
    await expectRefused(i);
  });
});

test('a submodule checkout used as the project: refused (new in wave 2); without --tree-roots copied as before', async () => {
  const src = repo(path.join(ext, 'src'));
  const p = repo(path.join(allowed, 'p'));
  git(p, 'submodule', 'add', '-q', src, 'sub');
  const sub = path.join(p, 'sub');
  expect(fs.lstatSync(path.join(sub, '.git')).isFile()).toBe(true);
  await expectRefused(sub);
  await expectCopied(sub, false);
});

describe('git failing or answering elsewhere, through the deps seam (each of the four git calls)', () => {
  const failed = { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: no'), signal: null };
  const said = (text) => ({ status: 0, stdout: Buffer.from(`${text}\n`), stderr: Buffer.alloc(0), signal: null });
  /** A spawnSync that answers `reply` to the asking of `word` (after `skip` such askings), and runs git otherwise. */
  const seam = (word, reply, skip = 0) => {
    let n = 0;
    return { spawnSync: (cmd, a, o) => (Array.isArray(a) && a.includes(word) && (n += 1) > skip ? reply : cp.spawnSync(cmd, a, o)) };
  };
  let main;
  beforeEach(() => { main = repo(path.join(allowed, 'plain')); });

  // The CLI asks --show-toplevel once from the project before the check: the second asking is the check's.
  test.each([
    ['--absolute-git-dir', 0], ['--git-common-dir', 0], ['--show-toplevel', 1], ['core.worktree', 0],
  ])('git failing on %s: refused', async (word, skip) => { await expectRefused(main, seam(word, failed, skip)); });

  // Wave 3 W4: "unset" is exit status 1 with nothing on stdout, whatever stderr holds.
  test('core.worktree: an exit 1 with a warning on stderr and nothing on stdout is "unset": copied', async () => {
    const r = await run(main, true, seam('core.worktree', { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('warning: printed on every command\n'), signal: null }));
    expect(r.error).toBeNull();
    try { expect(r.tree.source).toBe('ref'); expect(r.tree.files).toBe(1); } finally { r.tree.release(); }
  });

  test('core.worktree: status 128 with nothing on stdout: refused', async () => {
    await expectRefused(main, seam('core.worktree', { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), signal: null }));
  });

  test('core.worktree: an exit 1 that prints on stdout: refused', async () => {
    await expectRefused(main, seam('core.worktree', { status: 1, stdout: Buffer.from('x\n'), stderr: Buffer.alloc(0), signal: null }));
  });

  test('core.worktree answered with a value (status 0): refused', async () => {
    await expectRefused(main, seam('core.worktree', said(gitPath(main))));
  });

  test('core.worktree: git not starting (a spawn error, no status): refused', async () => {
    const e = Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });
    await expectRefused(main, seam('core.worktree', { status: null, stdout: null, stderr: null, signal: 'SIGTERM', error: e }));
  });

  test.each([
    ['--absolute-git-dir', 0], ['--git-common-dir', 0], ['--show-toplevel', 1],
  ])('git answering %s with another folder: refused', async (word, skip) => {
    await expectRefused(main, seam(word, said(gitPath(path.join(ext, 'elsewhere'))), skip));
  });

  test('an answer of two lines: refused', async () => { await expectRefused(main, seam('--absolute-git-dir', said(`${gitPath(path.join(main, '.git'))}\nx`))); });

  test('the seam passing through, the same repository copies (the seam itself refuses nothing)', async () => {
    const r = await run(main, true, seam('never-asked', failed));
    expect(r.error).toBeNull();
    r.tree.release();
  });
});

describe('plain repositories copy', () => {
  test('from its top', async () => { await expectCopied(repo(path.join(allowed, 'plain')), true); });

  test('from a subfolder project (its top inside the roots); without --tree-roots too', async () => {
    const sub = path.join(repo(path.join(allowed, 'plain')), 'sub');
    fs.mkdirSync(sub);
    await expectCopied(sub, true);
    await expectCopied(sub, false);
  });

  test('holding packed objects only (git repack -ad, prune-packed)', async () => {
    const p = repo(path.join(allowed, 'packed'));
    git(p, 'repack', '-q', '-a', '-d');
    git(p, 'prune-packed');
    const objects = path.join(p, '.git', 'objects');
    expect(fs.readdirSync(objects).filter((n) => /^[0-9a-f]{2}$/.test(n)).flatMap((d) => fs.readdirSync(path.join(objects, d)))).toEqual([]);
    expect(fs.readdirSync(path.join(objects, 'pack')).some((n) => n.endsWith('.pack'))).toBe(true);
    await expectCopied(p, true);
  });

  // Bypass 1's shape with a plain top: the nested repository names x as its worktree, x is an ordinary repository, and
  // the copy is x's own files, read from x's own store (the rule asks the top, never the project).
  test('a nested repository naming a plain top as its worktree: the top\'s own files', async () => {
    const x = repo(path.join(allowed, 'x'));
    const sub = path.join(x, 'sub');
    fs.mkdirSync(sub);
    git(sub, 'init', '-q');
    git(sub, 'config', 'core.worktree', gitPath(x));
    await expectCopied(sub, true);
  });
});
