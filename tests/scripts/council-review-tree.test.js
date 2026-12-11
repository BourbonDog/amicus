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
/** A run block's lines with the 10-space YAML indentation removed. */
const dedentRun = (s) => s.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
/** The whole step named `name`, from its `- name:` line to the next step. */
function stepTextOf(name) {
  const y = fs.readFileSync(WF, 'utf-8');
  const at = y.indexOf(`      - name: ${name}\n`);
  if (at < 0) { throw new Error(`the step "${name}" is not in council-review.yml`); }
  const end = y.indexOf('\n      - name: ', at + 1);
  return y.slice(at, end < 0 ? y.length : end);
}
/** The `run:` block of the step named `name`, dedented. */
function runBlockOf(name) {
  const s = stepTextOf(name);
  const at = s.indexOf('        run: |\n');
  if (at < 0) { throw new Error(`the step "${name}" has no run block`); }
  return dedentRun(s.slice(at + '        run: |\n'.length));
}

describe(`#307 step 5: the unpack step (executed tests need bash, git and GNU tar${hasTools ? '' : ': SKIPPED here, not found'})`, () => {
  const yml = () => fs.readFileSync(WF, 'utf-8');
  const stepText = () => stepTextOf(UNPACK_STEP);
  const runBlock = () => runBlockOf(UNPACK_STEP);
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

// The paid step. Its block is harvested from the COUNCIL_HELP line to the line before `cp council-cli.json`
// and executed under `bash -e` with a stub `amicus` first on the PATH: the stub prints a help text for
// `--help`, and on every other call bumps a counter, appends its arguments to calls.log (one call per line)
// and does what that call's number asks. Nothing real is launched and nothing is spent.
const RUN_STEP = 'Run the adjudicated council (amicus council run, headless)';
/** bash and node as this process finds them: the run step's block needs nothing else. */
const hasBashNode = (() => {
  try { return spawnSync(BASH, ['-c', 'command -v node'], { encoding: 'utf8' }).status === 0; } catch { return false; }
})();

describe(`#307 step 5: the run step (executed tests need bash and node${hasBashNode ? '' : ': SKIPPED here, not found'})`, () => {
  /** The run step's block from the COUNCIL_HELP line to the line before `cp council-cli.json`. */
  function harvest() {
    const lines = runBlockOf(RUN_STEP).split('\n');
    const from = lines.findIndex((l) => l.startsWith('COUNCIL_HELP='));
    const to = lines.findIndex((l) => l.startsWith('cp council-cli.json'));
    if (from < 0 || to < from) { throw new Error('the run step has no COUNCIL_HELP line before its cp council-cli.json'); }
    return lines.slice(from, to).join('\n');
  }
  const HELP_TREE = 'council run <briefing.md> [--tree] [--tree-from <dir>] [--no-tree]';
  const HELP_OLD = 'council run <briefing.md> [--critic <m>] [--debate]';
  const MEASURED = (msg) => JSON.stringify({ schemaVersion: 2, type: 'error', ok: false, error: { code: 'BAD_ARGS', message: msg, hint: null, command: null } }, null, 2);
  const CAP_MSG = 'Error: the tree holds more than 1 files (2 found so far). Raise the cap with AMICUS_TREE_MAX_FILES or AMICUS_TREE_MAX_MB, or choose a smaller tree. (from --tree-from)';
  /** What a call does: print `out`, write run.json and/or verdict.json, then exit `ec`. */
  const act = ({ out = '', run = false, verdict = false, ec = 0 }) => [
    out ? `cat "$STUB_DIR/out-$n.txt"` : ':',
    run ? ': > "$RUN_DIR/run.json"' : ':',
    verdict ? ': > "$RUN_DIR/verdict.json"' : ':',
    `exit ${ec}`,
  ].join('\n');

  /**
   * Run the harvested block. `calls[i]` is what call i+1 does; `help` is the stub's help text;
   * `treeReady` leaves the unpack step's marker. Returns the step's result, the logged calls and the fixture.
   */
  function runStep({ help = HELP_TREE, treeReady = true, calls = [], fallbackTxt = null, outs = {} }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-runstep-'));
    const stubDir = path.join(root, 'stub');
    const bin = path.join(root, 'bin');
    const work = path.join(root, 'work');
    const temp = path.join(root, 'runner-temp');
    for (const d of [stubDir, bin, work, temp, path.join(work, 'council-run')]) { fs.mkdirSync(d, { recursive: true }); }
    const rt = bashPath(temp);
    if (treeReady) { fs.writeFileSync(path.join(work, 'tree-ready'), ''); }
    if (fallbackTxt !== null) { fs.writeFileSync(path.join(work, 'tree-fallback.txt'), fallbackTxt); }
    for (const [i, body] of Object.entries(outs)) { fs.writeFileSync(path.join(stubDir, `out-${i}.txt`), body(rt)); }
    const cases = calls.map((c, i) => `  ${i + 1}) ${act({ ...c, out: outs[i + 1] ? 'x' : '' }).split('\n').join('\n     ')} ;;`).join('\n');
    const stub = [
      '#!/usr/bin/env bash',
      `if [ "$3" = "--help" ]; then printf '%s\\n' '${help}'; exit 0; fi`,
      'n=$(( $(cat "$STUB_DIR/count" 2>/dev/null || echo 0) + 1 ))',
      'echo "$n" > "$STUB_DIR/count"',
      'printf \'%s\\n\' "$*" >> "$STUB_DIR/calls.log"',
      'case "$n" in',
      cases,
      '  *) exit 99 ;;',
      'esac',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(bin, 'amicus'), stub, { mode: 0o755 });
    const script = `ARGS=(--models a,b --chair c)\n${harvest()}\n`;
    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, STUB_DIR: bashPath(stubDir), RUNNER_TEMP: rt, RUN_DIR: 'council-run' };
    delete env.AMICUS_TRUST_PROJECT_CONFIG;
    const r = spawnSync(BASH, ['-e', '-c', script], { cwd: work, encoding: 'utf8', env });
    const log = fs.existsSync(path.join(stubDir, 'calls.log')) ? fs.readFileSync(path.join(stubDir, 'calls.log'), 'utf8').split('\n').filter(Boolean) : [];
    return { r, log, root, work, rt };
  }
  const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
  const has = (...p) => fs.existsSync(path.join(...p));
  const exec = hasBashNode ? test : test.skip;
  const OK = { run: true, verdict: true, ec: 0 };

  exec('help names --tree-from and tree-ready is present: one call, with --tree-from <RUNNER_TEMP>/council-tree', () => {
    const x = runStep({ calls: [OK] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual([`council run --models a,b --chair c --tree-from ${x.rt}/council-tree`]);
      expect(has(x.work, 'tree-fallback.txt')).toBe(false);
      expect(has(x.work, 'council-run', 'tree-fallback.json')).toBe(false);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('tree-ready absent: one call, with neither --tree-from nor --no-tree', () => {
    const x = runStep({ treeReady: false, calls: [OK] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual(['council run --models a,b --chair c']);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('the unpack step\'s cause is carried into tree-fallback.json after a successful run', () => {
    const x = runStep({ treeReady: false, fallbackTxt: 'the PR head could not be read\n', calls: [OK] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual(['council run --models a,b --chair c']);
      expect(JSON.parse(read(x.work, 'council-run', 'tree-fallback.json'))).toEqual({ cause: 'the PR head could not be read' });
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('help does not name --tree-from, tree-ready present: one call without it, and the cause says why', () => {
    const x = runStep({ help: HELP_OLD, calls: [OK] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual(['council run --models a,b --chair c']);
      expect(read(x.work, 'tree-fallback.txt')).toBe('the installed amicus has no --tree-from flag\n');
      expect(x.r.stdout).toMatch(/^::warning::.*the installed amicus has no --tree-from flag/m);
      expect(JSON.parse(read(x.work, 'council-run', 'tree-fallback.json'))).toEqual({ cause: 'the installed amicus has no --tree-from flag' });
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('help names --tree-from only inside a longer flag: not passed', () => {
    const x = runStep({ help: 'council run <b> [--tree-from-x <d>] [--tree-fromage]', calls: [OK] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual(['council run --models a,b --chair c']);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('refused before launch, then a good run: two calls, the second --no-tree, the cause on one line without the unpack path', () => {
    const x = runStep({
      calls: [{ ec: 1 }, OK],
      outs: { 1: (rt) => MEASURED(`Error: --tree-from '${rt}/council-tree' is not a folder that can be read`), 2: () => '{"call":2}\n' },
    });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toEqual([
        `council run --models a,b --chair c --tree-from ${x.rt}/council-tree`,
        'council run --models a,b --chair c --no-tree',
      ]);
      const txt = read(x.work, 'tree-fallback.txt');
      expect(txt).toBe("Error: --tree-from 'the unpacked folder' is not a folder that can be read\n");
      expect(txt).not.toContain(x.rt);
      expect(JSON.parse(read(x.work, 'council-run', 'tree-fallback.json'))).toEqual({ cause: txt.slice(0, -1) });
      expect(read(x.work, 'council-cli.json')).toBe('{"call":2}\n');
      expect(x.r.stdout.split('\n').filter((l) => l.startsWith('::warning::'))).toEqual([
        "::warning::the first launch was refused before anything ran: Error: --tree-from 'the unpacked folder' is not a folder that can be read. Running once more, briefing only.",
      ]);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('a cause that ends in a period gets one period in the warning, not two', () => {
    const x = runStep({ calls: [{ ec: 1 }, OK], outs: { 1: () => MEASURED('Error: refused here.') } });
    try {
      expect(x.r.status).toBe(0);
      expect(read(x.work, 'tree-fallback.txt')).toBe('Error: refused here.\n');
      expect(x.r.stdout).toMatch(/^::warning::the first launch was refused before anything ran: Error: refused here\. Running once more, briefing only\.$/m);
      expect(x.r.stdout).not.toContain('..');
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('hostile refusal text: one warning line, nothing that can act, the cause one line of at most 200', () => {
    const hostile = `::error::x \` %0A${'\n'}::warning::y ${'z'.repeat(300)}`;
    const x = runStep({ calls: [{ ec: 1 }, OK], outs: { 1: () => MEASURED(hostile) } });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toHaveLength(2);
      const warnings = x.r.stdout.split('\n').filter((l) => l.startsWith('::warning::'));
      expect(warnings).toHaveLength(1);
      expect(x.r.stdout.split('\n').filter((l) => l.includes('::error::'))).toEqual([]);
      const txt = read(x.work, 'tree-fallback.txt');
      expect(txt.endsWith('\n')).toBe(true);
      const line = txt.slice(0, -1);
      expect(line).not.toMatch(/[\r\n`%]/);
      expect(line).not.toContain('::');
      expect(line.length).toBeLessThanOrEqual(200);
      expect(line.startsWith(':error:x  0A:warning:y z')).toBe(true);
      const rest = warnings[0].slice('::warning::'.length);
      expect(rest).not.toMatch(/[`%]/);
      expect(rest).not.toContain('::');
      expect(JSON.parse(read(x.work, 'council-run', 'tree-fallback.json'))).toEqual({ cause: line });
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('exit 2 with no run.json while --tree-from was passed: one call, the step exits 1, no cause written', () => {
    const x = runStep({ calls: [{ ec: 2 }], outs: { 1: () => MEASURED(CAP_MSG) } });
    try {
      expect(x.r.status).toBe(1);
      expect(x.log).toHaveLength(1);
      expect(x.log[0]).toContain('--tree-from');
      expect(has(x.work, 'tree-fallback.txt')).toBe(false);
      expect(x.r.stdout).toContain('::error::council run exited 2 but the run dir is missing verdict.json/run.json');
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('the measured cap refusal: its message is the cause, whole and on one line', () => {
    const x = runStep({ calls: [{ ec: 1 }, OK], outs: { 1: () => MEASURED(CAP_MSG) } });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toHaveLength(2);
      expect(read(x.work, 'tree-fallback.txt')).toBe(`${CAP_MSG}\n`);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('a refusal whose stdout is not that JSON: the cause is the generic sentence', () => {
    const x = runStep({ calls: [{ ec: 1 }, OK], outs: { 1: () => 'not json at all\n' } });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toHaveLength(2);
      expect(read(x.work, 'tree-fallback.txt')).toBe('the package refused the copy\n');
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('refused both times: two calls, the step exits 1, and its output is the second call\'s', () => {
    const x = runStep({ calls: [{ ec: 1 }, { ec: 1 }], outs: { 1: () => MEASURED(CAP_MSG), 2: () => '{"call":2}\n' } });
    try {
      expect(x.r.status).toBe(1);
      expect(x.log).toHaveLength(2);
      expect(x.log[1]).toContain('--no-tree');
      expect(read(x.work, 'council-cli.json')).toBe('{"call":2}\n');
      expect(x.r.stdout).toMatch(/^::error::council run failed\n\{"call":2\}$/m);
      expect(has(x.work, 'council-run', 'tree-fallback.json')).toBe(false);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('exit 1 on a run with no --tree-from: one call, the step exits 1', () => {
    const x = runStep({ treeReady: false, calls: [{ ec: 1 }], outs: { 1: () => MEASURED(CAP_MSG) } });
    try {
      expect(x.r.status).toBe(1);
      expect(x.log).toEqual(['council run --models a,b --chair c']);
      expect(has(x.work, 'tree-fallback.txt')).toBe(false);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('exit 1 after run.json was written: one call, the step exits 1 (never a second paid launch)', () => {
    const x = runStep({ calls: [{ ec: 1, run: true }], outs: { 1: () => MEASURED(CAP_MSG) } });
    try {
      expect(x.r.status).toBe(1);
      expect(x.log).toHaveLength(1);
      expect(x.log[0]).toContain('--tree-from');
      expect(has(x.work, 'tree-fallback.txt')).toBe(false);
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  exec('exit 2 with run.json and verdict.json: one call, the step exits 0', () => {
    const x = runStep({ calls: [{ run: true, verdict: true, ec: 2 }] });
    try {
      expect(x.r.status).toBe(0);
      expect(x.log).toHaveLength(1);
      expect(x.log[0]).toContain('--tree-from');
    } finally { fs.rmSync(x.root, { recursive: true, force: true }); }
  });

  test('static: one_line is defined exactly twice in the workflow (unpack and run steps), byte for byte the same', () => {
    const defs = fs.readFileSync(WF, 'utf-8').split('\n').filter((l) => /^\s*one_line\(\) \{/.test(l));
    expect(defs).toHaveLength(2);
    expect(defs[0]).toBe(defs[1]);
    expect(runBlockOf(UNPACK_STEP).split('\n')).toContain(defs[0].replace(/^ {10}/, ''));
    expect(runBlockOf(RUN_STEP).split('\n')).toContain(defs[1].replace(/^ {10}/, ''));
  });

  test('static: the copy is passed by the same --tree-from predicate shape as --coverage, and the rerun names --no-tree once', () => {
    const b = runBlockOf(RUN_STEP);
    expect(b).toContain(`*"--tree-from "*|*"--tree-from="*|*"--tree-from]"*|*"--tree-from<"*|*"--tree-from"$'\\n'*)`);
    expect(b.split('amicus council run "${ARGS[@]}" --no-tree > council-cli.json').length - 1).toBe(1);
    expect(b.split('amicus council run "${ARGS[@]}" "${TREE_ARGS[@]}" > council-cli.json').length - 1).toBe(1);
  });
});
