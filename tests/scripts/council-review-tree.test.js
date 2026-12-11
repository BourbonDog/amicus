// tests/scripts/council-review-tree.test.js
// #307 step 5: the council workflow reads a copy of the PR's files.
'use strict';
const fs = require('fs');
const path = require('path');
const WF = path.join(__dirname, '..', '..', '.github', 'workflows', 'council-review.yml');

describe('#307 step 5: inputs', () => {
  const yml = () => fs.readFileSync(WF, 'utf-8');

  test('the tree input is a boolean defaulting true, and false gives the diff-only review', () => {
    const m = /^ {6}tree:\n((?: {8}.*\n)+)/m.exec(yml());
    expect(m).not.toBeNull();
    const block = m[1];
    expect(block).toMatch(/^ {8}type: boolean$/m);
    expect(block).toMatch(/^ {8}default: true$/m);
    const desc = /^ {8}description: (.*)$/m.exec(block);
    expect(desc).not.toBeNull();
    expect(desc[1]).toMatch(/false/);
    expect(desc[1]).toMatch(/diff-only/i);
  });

  test('the job env formats the tree input as a string', () => {
    expect(yml()).toMatch(/^ {6}TREE: \$\{\{ format\('\{0\}', inputs\.tree\) \}\}$/m);
    expect(yml().split("TREE: ${{").length - 1).toBe(1);
  });

  test('the cost ceiling default is 3.00 in both spellings, never 2.00', () => {
    const y = yml();
    expect(y).toMatch(/^ {6}max_cost:\n(?: {8}.*\n)*? {8}default: '3\.00'$/m);
    expect(y).toMatch(/^ {6}MAX_COST: \$\{\{ inputs\.max_cost \|\| '3\.00' \}\}$/m);
    expect(y).not.toContain("default: '2.00'");
    expect(y).not.toContain("inputs.max_cost || '2.00'");
  });
});

// The step that unpacks the PR head into a plain folder (no checkout). Its run block is harvested by the
// step's name and executed under `bash -e` against a throwaway bare repository built here, with no network.
const { spawnSync } = require('child_process');
const os = require('os');

const UNPACK_STEP = "Unpack the PR head for the council's copy (no checkout; nothing from it runs)";
/** The first bash on the PATH this process runs under, as spawnSync('bash') would find it. */
const BASH = (() => {
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    for (const n of ['bash', 'bash.exe']) { const f = path.join(d, n); if (d && fs.existsSync(f)) { return f; } }
  }
  return 'bash';
})();
/** git, GNU tar and realpath as that bash finds them (on Windows: Git Bash's own, not System32's tar). */
const hasTools = (() => {
  try { return spawnSync(BASH, ['-c', 'command -v git && tar --version | grep -q GNU && command -v realpath'], { encoding: 'utf8' }).status === 0; } catch { return false; }
})();
/** A path as bash takes it: forward slashes, so `C:\x` is not read as escapes. */
const bashPath = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

describe(`#307 step 5: the unpack step (executed tests need bash, git and GNU tar${hasTools ? '' : ': SKIPPED here, not found'})`, () => {
  const yml = () => fs.readFileSync(WF, 'utf-8');
  const dedentRun = (s) => s.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  /** The whole step, from its `- name:` line to the next step. */
  function stepText() {
    const y = yml();
    const at = y.indexOf(`      - name: ${UNPACK_STEP}\n`);
    if (at < 0) { throw new Error('the unpack step is not in council-review.yml'); }
    const end = y.indexOf('\n      - name: ', at + 1);
    return y.slice(at, end < 0 ? y.length : end);
  }
  /** The step's `run:` block, dedented. */
  function runBlock() {
    const s = stepText();
    const at = s.indexOf('        run: |\n');
    if (at < 0) { throw new Error('the unpack step has no run block'); }
    return dedentRun(s.slice(at + '        run: |\n'.length));
  }
  /** The `one_line` function definition alone, as the step has it. */
  function oneLineDef() {
    const line = runBlock().split('\n').find((l) => l.startsWith('one_line() {'));
    if (!line) { throw new Error('the unpack step defines no one_line'); }
    return line;
  }

  const git = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
    if (r.status !== 0) { throw new Error(`git ${a.join(' ')}: ${r.stderr}`); }
    return r.stdout;
  };
  /** Files a PR's own attributes could re-encode or rewrite in the copy; each must come out as written. */
  const REWRITABLE = { 'enc.js': 'line one\nneedle here\n', 'id.txt': '$Id$\n', 'eol.txt': 'a\nb\n' };
  /**
   * A temp root holding `runner-temp/council-diff.git` (refs/council/head unless `noHead`) and a `work` cwd.
   * `small`: a head of two plain files only. `links`: that head plus two link entries.
   */
  function fixture({ noHead = false, small = false, links = false } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-unpack-'));
    const src = path.join(root, 'src-repo');
    fs.mkdirSync(path.join(src, 'src'), { recursive: true });
    fs.mkdirSync(path.join(src, 'sub'));
    git(src, 'init', '-q');
    fs.writeFileSync(path.join(src, 'a.txt'), 'a\n');
    if (small || links) {
      fs.writeFileSync(path.join(src, 'b.txt'), 'b\n');
      git(src, 'add', '-A');
      if (links) {
        // Link entries made in the index only (no filesystem link support needed): one out of the tree,
        // one to a file in it.
        for (const [name, target] of [['link-out', '/etc/passwd'], ['link-in', 'a.txt']]) {
          const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: src, input: target, encoding: 'utf8' }).stdout.trim();
          git(src, 'update-index', '--add', '--cacheinfo', `120000,${blob},${name}`);
        }
      }
      git(src, 'commit', '-q', '-m', 'head');
    } else {
    fs.writeFileSync(path.join(src, 'src', 'hide.js'), 'hidden\n');
    fs.writeFileSync(path.join(src, 'subst.txt'), '$Format:%H$\n');
    fs.writeFileSync(path.join(src, 'sub', 'opencode.json'), '{}\n');
    fs.writeFileSync(path.join(src, '.gitattributes'), 'src/hide.js export-ignore\nsubst.txt export-subst\n');
    for (const [f, body] of Object.entries(REWRITABLE)) { fs.writeFileSync(path.join(src, f), body); }
    git(src, 'add', '-A'); git(src, 'commit', '-q', '-m', 'files');
    // The attributes for these three come in a SECOND commit: git refuses to add a file that is not
    // UTF-16 under working-tree-encoding=UTF-16LE. refs/council/head points at this commit.
    fs.appendFileSync(path.join(src, '.gitattributes'), 'enc.js working-tree-encoding=UTF-16LE\nid.txt ident\neol.txt text eol=crlf\n');
    git(src, 'add', '.gitattributes'); git(src, 'commit', '-q', '-m', 'head');
    }
    git(src, 'branch', '-M', 'main');
    const temp = path.join(root, 'runner-temp');
    fs.mkdirSync(temp);
    const bare = path.join(temp, 'council-diff.git');
    git(root, 'init', '-q', '--bare', bare);
    git(bare, 'fetch', '-q', '--no-tags', src, `+refs/heads/main:${noHead ? 'refs/council/base' : 'refs/council/head'}`);
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    return { root, temp, work, tree: path.join(temp, 'council-tree') };
  }
  /** Run the harvested block under `bash -e`, cwd the fixture's work folder; `env` overrides the defaults. */
  function run(fx, env = {}) {
    const e = { ...process.env };
    delete e.AMICUS_TREE_MAX_FILES; delete e.AMICUS_TREE_MAX_MB; // the machine's own caps must not leak in
    // A runner has no user or system git config; this machine's (Git for Windows sets core.autocrlf=true)
    // would make `git archive` rewrite line endings in the copy.
    const noConfig = path.join(fx.root, 'empty.gitconfig');
    fs.writeFileSync(noConfig, '');
    Object.assign(e, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: noConfig });
    Object.assign(e, { RUNNER_TEMP: bashPath(fx.temp), RUN_DIR: 'council-run', TREE: 'true' }, env);
    return spawnSync(BASH, ['-e', '-c', runBlock()], { cwd: fx.work, encoding: 'utf8', env: e });
  }
  const at = (...p) => fs.existsSync(path.join(...p));
  const exec = hasTools ? test : test.skip;

  exec('happy path: a faithful copy with the PR\'s own attributes overridden, the marker and no tar left', () => {
    const fx = fixture();
    try {
      const r = run(fx);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(at(fx.work, 'tree-ready')).toBe(true);
      expect(at(fx.work, 'tree-fallback.txt')).toBe(false);
      expect(fs.readFileSync(path.join(fx.tree, 'a.txt'), 'utf8')).toBe('a\n');
      expect(at(fx.tree, 'src', 'hide.js')).toBe(true); // export-ignore did not apply
      expect(fs.readFileSync(path.join(fx.tree, 'subst.txt'), 'utf8')).toBe('$Format:%H$\n'); // export-subst did not apply
      expect(at(fx.tree, 'sub', 'opencode.json')).toBe(true); // the package withholds it later
      // Not re-encoded (working-tree-encoding), not expanded (ident), no CRLF (text eol=crlf): the committed bytes.
      const got = {};
      const want = {};
      for (const [f, body] of Object.entries(REWRITABLE)) { got[f] = fs.readFileSync(path.join(fx.tree, f)); want[f] = Buffer.from(body, 'utf8'); }
      expect(got).toEqual(want);
      expect(at(fx.temp, 'council-tree.tar')).toBe(false);
      expect(r.stdout).toMatch(/^::notice::.*\b8 files\b/m);
      expect(r.stdout).not.toContain('::warning::');
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('TREE=false: no folder, no marker, no fallback file', () => {
    const fx = fixture();
    try {
      const r = run(fx, { TREE: 'false' });
      expect(r.status).toBe(0);
      expect(at(fx.tree)).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(false);
      expect(at(fx.work, 'tree-fallback.txt')).toBe(false);
      expect(r.stdout).not.toContain('::warning::');
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('over the file cap: no folder, the cause in tree-fallback.txt, one warning line', () => {
    const fx = fixture();
    try {
      const r = run(fx, { AMICUS_TREE_MAX_FILES: '1' });
      expect(r.status).toBe(0);
      expect(at(fx.tree)).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(false);
      expect(fs.readFileSync(path.join(fx.work, 'tree-fallback.txt'), 'utf8')).toMatch(/over the copy's cap \(\d+ files, \d+ MB\)/);
      expect(r.stdout.split('\n').filter((l) => l.includes('::warning::'))).toHaveLength(1);
      expect(r.stdout).toMatch(/^::warning::the council's copy could not be made: .*over the copy's cap.*\. This run is briefing only\.$/m);
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('refs/council/head missing: the fallback file, no folder, no marker', () => {
    const fx = fixture({ noHead: true });
    try {
      const r = run(fx);
      expect(r.status).toBe(0);
      expect(fs.readFileSync(path.join(fx.work, 'tree-fallback.txt'), 'utf8')).toBe('the PR head could not be read\n');
      expect(at(fx.tree)).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(false);
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  const PLACEMENT = "the unpack folder is not outside the run's folders\n";
  /** Expect the placement fallback: the cause, no marker, nothing unpacked. */
  function expectPlacementFallback(fx, r) {
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(fx.work, 'tree-fallback.txt'), 'utf8')).toBe(PLACEMENT);
    expect(at(fx.work, 'tree-ready')).toBe(false);
    expect(at(fx.tree, 'a.txt')).toBe(false);
  }

  exec('placement: a run folder below the unpack folder falls back before anything is deleted or written', () => {
    const fx = fixture();
    try {
      const runDir = path.join(fx.tree, 'run');
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, 'keep.txt'), 'keep\n');
      const r = run(fx, { RUN_DIR: `${bashPath(fx.tree)}/run` });
      expectPlacementFallback(fx, r);
      expect(fs.readFileSync(path.join(runDir, 'keep.txt'), 'utf8')).toBe('keep\n'); // the check ran before any rm
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('placement: a run folder equal to the unpack folder falls back', () => {
    const fx = fixture();
    try {
      expectPlacementFallback(fx, run(fx, { RUN_DIR: bashPath(fx.tree) }));
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('placement (reverse): an unpack folder below the run folder falls back', () => {
    const fx = fixture();
    try {
      expectPlacementFallback(fx, run(fx, { RUN_DIR: bashPath(fx.temp) }));
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('placement: a sibling run folder whose name extends the unpack folder\'s is not below it, and the copy is made', () => {
    const fx = fixture();
    try {
      const r = run(fx, { RUN_DIR: `${bashPath(fx.temp)}/council-tree2` });
      expect(r.status).toBe(0);
      expect(at(fx.work, 'tree-fallback.txt')).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(true);
      expect(fs.readFileSync(path.join(fx.tree, 'a.txt'), 'utf8')).toBe('a\n');
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('a cap override of 20 digits is ignored and the default applies', () => {
    const fx = fixture({ small: true });
    try {
      const r = run(fx, { AMICUS_TREE_MAX_FILES: '9'.repeat(20), AMICUS_TREE_MAX_MB: '9'.repeat(20) });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(at(fx.work, 'tree-fallback.txt')).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(true);
      expect(at(fx.tree, 'b.txt')).toBe(true);
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  // Measured 2026-12-11: Git Bash's GNU tar 1.35 cannot create a link ("Cannot create symlink to ...") and
  // exits 2, so on Windows the step falls back. The workflow runs on ubuntu-latest; this runs on Linux legs.
  (hasTools && process.platform !== 'win32' ? test : test.skip)('links are removed after the unpack (skipped on Windows: Git Bash tar 1.35 cannot create a link and exits 2)', () => {
    const fx = fixture({ links: true });
    try {
      const r = run(fx);
      expect(r.status).toBe(0);
      expect(at(fx.work, 'tree-fallback.txt')).toBe(false);
      expect(at(fx.work, 'tree-ready')).toBe(true);
      expect(fs.readFileSync(path.join(fx.tree, 'a.txt'), 'utf8')).toBe('a\n');
      expect(fs.readFileSync(path.join(fx.tree, 'b.txt'), 'utf8')).toBe('b\n');
      const links = [];
      const walk = (d) => {
        for (const n of fs.readdirSync(d)) {
          const p = path.join(d, n);
          const st = fs.lstatSync(p);
          if (st.isSymbolicLink()) { links.push(p); } else if (st.isDirectory()) { walk(p); }
        }
      };
      walk(fx.tree);
      expect(links).toEqual([]);
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }); }
  });

  exec('one_line: one line of at most 200 characters, no backtick, %, newline or ::', () => {
    const input = `a\`b%\n::warning::x${'y'.repeat(300)}`;
    const r = spawnSync(BASH, ['-e', '-c', `${oneLineDef()}\nprintf '%s' "$IN" | one_line`], { encoding: 'utf8', env: { ...process.env, IN: input } });
    expect(r.status).toBe(0);
    expect(r.stdout.endsWith('\n')).toBe(true);
    const out = r.stdout.slice(0, -1);
    expect(out).not.toMatch(/[`%\r\n]/);
    expect(out).not.toContain('::');
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.startsWith('ab:warning:xy')).toBe(true);
  });

  test('static: the step has the briefing step\'s condition and no env of its own', () => {
    const s = stepText();
    expect(s).toMatch(/^ {8}if: steps\.gate\.outputs\.available == 'true'$/m);
    expect(s).not.toMatch(/^ {8}env:/m);
    expect(s).not.toMatch(/secrets\.|github\.token|GH_TOKEN/);
  });

  test('static: the step directly follows the briefing step', () => {
    const y = yml();
    const brief = y.indexOf('      - name: Build council briefing from the PR diff\n');
    const next = y.indexOf('\n      - name: ', brief + 1);
    expect(y.slice(next + 1)).toMatch(new RegExp(`^ {6}- name: ${UNPACK_STEP.replace(/[()]/g, '\\$&')}\n`));
  });

  test('static: the attributes line is written before the archive, and the tar reads from stdin', () => {
    const b = runBlock();
    const attrs = b.indexOf("'* -export-ignore -export-subst -ident -text -filter -working-tree-encoding'");
    expect(attrs).toBeGreaterThan(-1);
    expect(b.slice(Math.max(0, b.lastIndexOf('\n', attrs)), b.indexOf('\n', attrs))).toMatch(/(printf|echo)[^\n]*> "\$DIFF_GIT\/info\/attributes"/);
    const archive = b.indexOf('git -C "$DIFF_GIT" archive --format=tar');
    expect(archive).toBeGreaterThan(attrs);
    const tarLine = b.split('\n').find((l) => /\btar -x\b/.test(l));
    expect(tarLine).toMatch(/--no-same-owner --no-same-permissions/);
    expect(tarLine).toMatch(/-f - [^\n]*< "\$TREE_TAR"/);
    expect(b).not.toMatch(/\btar\b[^\n]*-f "/);
  });

  test('static: links are removed between the tar extraction and the tree-ready write', () => {
    const b = runBlock();
    const tarAt = b.search(/\btar -x\b/);
    const findAt = b.indexOf('find "$TREE_DIR" -type l -delete');
    const readyAt = b.indexOf(': > tree-ready');
    expect(tarAt).toBeGreaterThan(-1);
    expect(findAt).toBeGreaterThan(tarAt);
    expect(readyAt).toBeGreaterThan(findAt);
  });

  test('static: the run block names no checkout, worktree, switch or restore, and never exits 1', () => {
    const b = runBlock();
    expect(b).not.toMatch(/\b(checkout|worktree|switch|restore)\b/);
    expect(b).not.toMatch(/\bexit 1\b/);
    expect(b).not.toMatch(/actions\/checkout/);
  });

  test('static: the default caps are the package\'s (src/council/tree-snapshot.js)', () => {
    const { resolveCaps } = require('../../src/council/tree-snapshot');
    const caps = resolveCaps({});
    expect(caps.files).toBe(20000);
    expect(caps.bytes).toBe(200 * 1024 * 1024);
    const b = runBlock();
    expect(b).toContain('${AMICUS_TREE_MAX_FILES:-20000}');
    expect(b).toContain('${AMICUS_TREE_MAX_MB:-200}');
  });
});
