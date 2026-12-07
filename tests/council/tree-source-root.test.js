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
