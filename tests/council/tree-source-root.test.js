// tests/council/tree-source-root.test.js
'use strict';

/**
 * #307 step 3a, council round 2 B1: the withheld rules are judged on the source's own location too.
 * - A source root that IS, or lies inside, a folder the rules leave out whole (.ssh, .gnupg, .git, .opencode,
 *   .config/gcloud, .claude/amicus_sessions, a council record folder) is refused, judged on its PHYSICAL path.
 * - The rules that name a parent segment match when that parent is the source root (`--tree-from ~/.aws` still
 *   withholds `credentials`).
 * - Keep-case: an ordinary folder whose ancestors hold none of these is unaffected.
 *
 * Named mutant ROOTINSIDEPROTECTED (tree-source-root.js: protectedRootReason returns null at once): the refusal rows
 * redden. Named mutant ROOTNAMEIGNORED (tree-withheld.js: `const phys = segments;`): the parent-is-root rows redden.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('../helpers/temp-root');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');
const { protectedRootReason } = require('../../src/council/tree-source-root');
const { checkCouncilRunTree } = require('../../src/cli-council-run-tree');

jest.setTimeout(30000);

let tmp; let roots;
beforeEach(() => {
  tmp = tempRoot('tree-source-root-');
  roots = path.join(tmp, 'snaps');
  fs.mkdirSync(roots);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const put = (rel, body = 'x') => { const p = path.join(tmp, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return p; };
const listAll = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
  const r = rel ? `${rel}/${e.name}` : e.name;
  return e.isDirectory() ? listAll(dir, r) : [r];
}).sort();
const fromFolder = (rel) => buildTreeSnapshot({ source: 'folder', fromDir: path.join(tmp, ...rel.split('/')), runId: 'r' }, { tmpRoot: roots });
const RUN = JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'abc', status: 'complete', stages: [] });

describe('a source inside a folder the rules leave out whole is refused', () => {
  test.each([
    ['.ssh itself', 'home/.ssh', '(.ssh)'],
    ['inside .ssh', 'home/.ssh/keys', '(.ssh)'],
    ['inside .SSH (any case)', 'home/.SSH/keys', '(.ssh)'],
    ['inside .gnupg', 'home/.gnupg/private', '(.gnupg)'],
    ['inside .git', 'repo/.git/info', '(.git)'],
    ['inside .opencode', 'proj/.opencode/agent', '(.opencode)'],
    ['.config/gcloud itself', 'home/.config/gcloud', '(.config/gcloud)'],
    ['inside .config/gcloud', 'home/.config/gcloud/legacy_credentials', '(.config/gcloud)'],
    ['inside .claude/amicus_sessions', 'proj/.claude/amicus_sessions/x', '(.claude/amicus_sessions)'],
  ])('%s', async (_n, rel, rule) => {
    put(`${rel}/f.txt`);
    const r = await fromFolder(rel);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('BAD_ARGS');
    expect(r.message).toMatch(/^Error: the source folder /);
    expect(r.message).toContain(rule);
    expect(r.message).toContain('a folder amicus leaves out of every copy, so it will not copy from inside it');
    expect(fs.readdirSync(roots)).toEqual([]); // nothing was made
  });

  // Council round 4 C3: the council-named folder is LISTED (holdsRecord), so a marker in another case counts there too.
  test('a council-<8 hex> folder whose only marker is RUN.JSON (another case) is refused', async () => {
    put('runs/council-0badcafe/RUN.JSON', RUN); put('runs/council-0badcafe/sub/a.txt');
    const r = await fromFolder('runs/council-0badcafe/sub');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('(a council record folder)');
  });

  test('a council-<8 hex> folder holding an amicus run.json, and a ...-council folder holding a review, are refused', async () => {
    put('runs/council-deadbeef/run.json', RUN); put('runs/council-deadbeef/sub/a.txt');
    put('notes-council/review-glm.md'); put('notes-council/inner/b.txt');
    for (const rel of ['runs/council-deadbeef', 'runs/council-deadbeef/sub', 'notes-council/inner']) {
      const r = await fromFolder(rel);
      expect(r.ok).toBe(false);
      expect(r.message).toContain('(a council record folder)');
    }
  });

  test('judged on the PHYSICAL path: a link to a folder inside .ssh is refused; a link named .ssh to an ordinary folder is not', async () => {
    put('home/.ssh/keys/f.txt');
    put('plain/g.txt');
    fs.symlinkSync(path.join(tmp, 'home', '.ssh', 'keys'), path.join(tmp, 'alias'), 'junction');
    fs.mkdirSync(path.join(tmp, 'named'));
    fs.symlinkSync(path.join(tmp, 'plain'), path.join(tmp, 'named', '.ssh'), 'junction');
    expect((await fromFolder('alias')).message).toContain('(.ssh)');
    const ok = await fromFolder('named/.ssh');
    expect(ok.ok).toBe(true);
    ok.tree.release();
  });

  test('a git repository whose top lies inside .config/gcloud is refused before git reads anything else', async () => {
    const top = path.join(tmp, 'home', '.config', 'gcloud', 'repo');
    fs.mkdirSync(top, { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: top });
    const r = await buildTreeSnapshot({ source: 'working-tree', scope: 'all', project: top, runId: 'r' }, { tmpRoot: roots });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('(.config/gcloud)');
  });

  test('the untyped default is skipped with the reason, not refused', async () => {
    const top = path.join(tmp, 'home', '.gnupg', 'repo');
    fs.mkdirSync(top, { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: top });
    const r = await checkCouncilRunTree({ args: {}, project: top, runId: 'abcd1234' }, { tmpRoot: roots, homedir: () => path.join(tmp, 'nohome') });
    expect(r.error).toBeNull();
    expect(r.tree).toBeNull();
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await r.around(async () => 0);
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toMatch(/was skipped \(the source folder .*\(\.gnupg\)/);
    } finally { err.mockRestore(); }
  });
});

// Council round 3 A3. Named mutant SOURCEINSIDECUSTOMRECORD (tree-source-root.js: ancestorRecordReason returns null at
// once): the refusal, undecidable, git and default-skip rows redden.
describe('council round 3 A3: a source below a record folder of ANY name is refused, judged by what the folder holds', () => {
  const VERDICT = JSON.stringify({ schemaVersion: 2, overallVerdict: 'accept' });

  test('a --tree-from folder below a custom-named folder holding an amicus run.json or verdict.json is refused, nothing made', async () => {
    put('reviews/q3/run.json', RUN); put('reviews/q3/legs/a/out.md');
    put('out/verdict.json', VERDICT); put('out/x/y/z.md');
    for (const [rel, holder, name] of [['reviews/q3/legs', 'reviews/q3', 'run.json'], ['reviews/q3/legs/a', 'reviews/q3', 'run.json'], ['out/x/y', 'out', 'verdict.json']]) {
      const r = await fromFolder(rel);
      expect(r.ok).toBe(false);
      expect(r.code).toBe('BAD_ARGS');
      // Review Minors 1-2: the record file leads; a typed source may choose another folder or move the file.
      expect(r.message).toBe(`Error: the ${name} in ${path.join(tmp, ...holder.split('/'))} is an amicus record, so that folder is an amicus record folder, which amicus leaves out of every copy, and the source folder ${path.join(tmp, ...rel.split('/'))} lies inside it, so it will not copy from inside it; choose a source folder outside it, or move that file away.`);
      expect(fs.readdirSync(roots)).toEqual([]);
    }
  });

  test('an ancestor run.json that cannot be judged (too big) counts as a record, and says so', async () => {
    put('big/run.json', Buffer.alloc(require('../../src/council/tree-records').MAX_RECORD_BYTES + 1, 'a')); put('big/src/a.txt');
    const r = await fromFolder('big/src');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Error: the run\.json in .*big cannot be read, which counts as an amicus record, so that folder is an amicus record folder/);
  });

  test('an ancestor that cannot be checked refuses with a sentence that says so, never claiming a record', async () => {
    put('locked/src/a.txt');
    const target = path.join(fs.realpathSync.native(tmp), 'locked', 'verdict.json');
    const real = fs.lstatSync;
    const spy = jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...rest) => {
      if (p === target) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; }
      return real(p, ...rest);
    });
    try {
      const r = await fromFolder('locked/src');
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/^Error: amicus cannot check whether .*locked, a folder above the source folder .*, holds an amicus record \(EACCES\), so it will not copy from below it; choose a source folder elsewhere\.$/);
      expect(r.message).not.toContain('is or lies inside');
    } finally { spy.mockRestore(); }
  });

  test('a git repository whose top lies below a custom-named record folder: typed refused, the default skipped', async () => {
    put('reviews/q3/verdict.json', VERDICT);
    const top = path.join(tmp, 'reviews', 'q3', 'repo');
    put('reviews/q3/repo/a.txt');
    spawnSync('git', ['init', '-q'], { cwd: top });
    spawnSync('git', ['add', '-A'], { cwd: top });
    const typed = await buildTreeSnapshot({ source: 'working-tree', scope: 'all', project: top, runId: 'r' }, { tmpRoot: roots });
    expect(typed.ok).toBe(false);
    expect(typed.message).toContain(`the verdict.json in ${path.join(tmp, 'reviews', 'q3')} is an amicus record`);
    const r = await checkCouncilRunTree({ args: {}, project: top, runId: 'abcd1234' }, { tmpRoot: roots, homedir: () => path.join(tmp, 'nohome') });
    expect(r.error).toBeNull();
    expect(r.tree).toBeNull();
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await r.around(async () => 0);
      // Review Minor 1: nobody chose the default's source, so the notice says to move or delete the file, or --no-tree.
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toBe(`Notice: the working-tree copy a review run makes by default was skipped (the verdict.json in ${path.join(tmp, 'reviews', 'q3')} is an amicus record, so that folder is an amicus record folder, which amicus leaves out of every copy, and the source folder ${top} lies inside it), so the seats have no read access this run and see the briefing only; move or delete that verdict.json, or pass --no-tree to silence this notice.\n`);
    } finally { err.mockRestore(); }
    expect(fs.readdirSync(roots)).toEqual([]);
  });

  test('review Minor 2: with a source path of about 300 characters the default notice still names the record file whole', () => {
    const base = path.join(tmp, 'rec');
    put('rec/run.json', RUN);
    // Build the path to 300 characters exactly, whatever the temp root's own length is: the macOS
    // temp root (/private/var/folders/...) is far longer than the Linux or Windows one, and a path
    // well past 300 would be cut by the notice's own cap, which is not what this test is about.
    let src = base;
    while (src.length < 300) { src = path.join(src, 'f'.repeat(Math.max(1, Math.min(40, 300 - src.length - 1)))); }
    fs.mkdirSync(src, { recursive: true });
    expect(src.length).toBe(300);
    const { protectedRootRefusal } = require('../../src/council/tree-source-root');
    const r = protectedRootRefusal(src, { defaulted: true });
    expect(r.remedy).toBe('move or delete that run.json');
    const notice = require('../../src/council/tree-default-text').treeDefaultSkipped(`Error: ${r.sentence}`, r.remedy);
    expect(notice).toContain(`skipped (the run.json in ${base} is an amicus record`);
    expect(notice).toMatch(/; move or delete that run\.json, or pass --no-tree to silence this notice\.$/);
    // and a record file whose own path is about 300 characters: named whole too
    fs.writeFileSync(path.join(src, 'verdict.json'), JSON.stringify({ overallVerdict: 'accept' }));
    const below = path.join(src, 'g');
    fs.mkdirSync(below);
    const r2 = protectedRootRefusal(below, { defaulted: true });
    const n2 = require('../../src/council/tree-default-text').treeDefaultSkipped(`Error: ${r2.sentence}`, r2.remedy);
    expect(src.length).toBeGreaterThanOrEqual(300);
    expect(n2).toContain(`skipped (the verdict.json in ${src} is an amicus record`);
    expect(n2).toMatch(/; move or delete that verdict\.json, or pass --no-tree to silence this notice\.$/);
  });

  test('keep-cases: record folders BELOW the root, a non-amicus run.json above it, a folder named run.json above it, a record at the root', async () => {
    // a project holding its own record folders below its top: copied, the records withheld by the copy rules
    put('proj/src/a.js'); put('proj/reviews/q3/run.json', RUN); put('proj/reviews/q3/review-glm.md'); put('proj/old/verdict.json', VERDICT);
    expect(protectedRootReason(path.join(tmp, 'proj'))).toBeNull();
    const p = await fromFolder('proj');
    try { expect(listAll(p.tree.dir)).toEqual(['src/a.js']); } finally { p.tree.release(); }
    // an ordinary run.json (not amicus's) and a folder named verdict.json above the source refuse nothing
    put('tool/run.json', '{"name":"build"}'); put('tool/verdict.json/x.md'); put('tool/src/b.js');
    expect(protectedRootReason(path.join(tmp, 'tool', 'src'))).toBeNull();
    // the root's own record keeps the root rule: the record file is withheld, the rest copied
    put('rooted/run.json', RUN); put('rooted/src/c.js');
    const q = await fromFolder('rooted');
    try { expect(listAll(q.tree.dir)).toEqual(['src/c.js']); } finally { q.tree.release(); }
  });
});

describe('a parent-segment rule matches when that parent is the source root', () => {
  test.each([
    ['.aws', 'credentials', 'config'],
    ['.kube', 'config', 'notes.md'],
    ['.docker', 'config.json', 'daemon.json'],
    ['.claude', 'settings.local.json', 'settings.json'],
  ])('--tree-from <x>/%s withholds %s and keeps %s', async (dot, secret, kept) => {
    put(`home/${dot}/${secret}`); put(`home/${dot}/${kept}`);
    const r = await fromFolder(`home/${dot}`);
    try {
      expect(r.ok).toBe(true);
      expect(listAll(r.tree.dir)).toEqual([kept]);
      expect(r.tree.withheld.secret).toBe(1);
    } finally { r.tree.release(); }
  });

  test('--tree-from ~/.config leaves gcloud/ out; --tree-from ~/.claude leaves amicus_sessions/ out', async () => {
    put('home/.config/gcloud/credentials.db'); put('home/.config/git/config');
    const c = await fromFolder('home/.config');
    try { expect(listAll(c.tree.dir)).toEqual(['git/config']); } finally { c.tree.release(); }
    put('home/.claude/amicus_sessions/s.json'); put('home/.claude/notes.md');
    const k = await fromFolder('home/.claude');
    try {
      expect(listAll(k.tree.dir)).toEqual(['notes.md']);
      expect(k.tree.withheld['amicus-records']).toBe(1);
    } finally { k.tree.release(); }
  });

  test('a git repository whose top is named .aws withholds its tracked credentials', async () => {
    const top = path.join(tmp, 'home', '.aws');
    put('home/.aws/credentials'); put('home/.aws/config');
    spawnSync('git', ['init', '-q'], { cwd: top });
    spawnSync('git', ['add', '-A'], { cwd: top });
    const r = await buildTreeSnapshot({ source: 'working-tree', scope: 'tracked', project: top, runId: 'r' }, { tmpRoot: roots });
    try {
      expect(r.ok).toBe(true);
      expect(listAll(r.tree.dir)).toEqual(['config']);
    } finally { r.tree.release(); }
  });
});

describe('keep-cases: an ordinary folder is unaffected', () => {
  test('a folder whose ancestors hold none of the protected names copies as before, credentials and config included', async () => {
    put('work/proj/credentials'); put('work/proj/config'); put('work/proj/ssh/notes.md'); put('work/proj/gcloud/x.md');
    put('work/council-deadbeef/notes.txt');
    expect(protectedRootReason(path.join(tmp, 'work', 'proj'))).toBeNull();
    const r = await fromFolder('work/proj');
    try {
      expect(listAll(r.tree.dir)).toEqual(['config', 'credentials', 'gcloud/x.md', 'ssh/notes.md']);
      expect(r.tree.withheld.secret).toBe(0);
    } finally { r.tree.release(); }
    const n = await fromFolder('work/council-deadbeef'); // the run-folder name alone refuses nothing (C2)
    try { expect(n.ok).toBe(true); } finally { n.tree.release(); }
  });

  test.each(['ssh', 'config/gcloud', '.configs/gcloud', 'gcloud', 'claude/amicus_sessions', 'my.ssh', '.ssh-backup', 'council-0123abc'])(
    'an ancestor named %s refuses nothing', (rel) => {
      const dir = path.join(tmp, ...rel.split('/'), 'src');
      fs.mkdirSync(dir, { recursive: true });
      expect(protectedRootReason(dir)).toBeNull();
    });
});
