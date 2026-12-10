// tests/mcp-council-tree.test.js
'use strict';

/**
 * #307 step 3b: src/mcp-council-tree.js :: resolveMcpTree, the table that turns amicus_council_run's `tree` and
 * `treeRef` inputs into the child's tree flags, and mcpTreeWording, which says the CLI's tree flags as MCP inputs.
 *
 * Named mutants (src/mcp-council-tree.js, each restored by editing):
 * - AGENTDEFAULTCOPY (drop the agent row): "an agent run with nothing typed passes --no-tree" reddens.
 * - TEMPHOLDSHOME (drop the temp-folder filter): "a temp folder that holds the home folder is not sent" reddens.
 * - TREEWORDINGINPATH (drop BEFORE): "a flag inside a path is left alone" reddens.
 * - TREEWORDINGGREEDY (add `-` to AFTER_BARE): "--tree-roots and --tree= stay literal" reddens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveMcpTree, mcpTreeWording } = require('../src/mcp-council-tree');
const { mcpReadRoots } = require('../src/mcp-path-door');

let tmp; let ctx;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-council-tree-'));
  ctx = { project: tmp, clientRoots: [tmp] };
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const roots = () => JSON.stringify(mcpReadRoots(ctx));

describe('resolveMcpTree', () => {
  test('tree and treeRef both given: refused', () => {
    expect(resolveMcpTree({ tree: 'working', treeRef: 'main' }, ctx)).toEqual({ error: 'Give tree or treeRef, not both.' });
    expect(resolveMcpTree({ tree: 'none', treeRef: 'main' }, ctx)).toEqual({ error: 'Give tree or treeRef, not both.' });
  });

  test('a copy asked for on a task run: refused', () => {
    const error = 'A copy of the repository is for review runs; this is a task run (intent: "task").';
    expect(resolveMcpTree({ tree: 'working', intent: 'task' }, ctx)).toEqual({ error });
    expect(resolveMcpTree({ treeRef: 'main', intent: 'task' }, ctx)).toEqual({ error });
  });

  test('a copy asked for with agent: refused', () => {
    const error = 'tree and treeRef cannot be combined with agent.';
    expect(resolveMcpTree({ tree: 'working', agent: 'Build' }, ctx)).toEqual({ error });
    expect(resolveMcpTree({ treeRef: 'main', agent: 'Plan' }, ctx)).toEqual({ error });
  });

  test('tree: "none" passes --no-tree', () => {
    expect(resolveMcpTree({ tree: 'none' }, ctx)).toEqual({ args: ['--no-tree'], requested: 'none' });
    expect(resolveMcpTree({ tree: 'none', intent: 'task' }, ctx)).toEqual({ args: ['--no-tree'], requested: 'none' });
  });

  test('a task run with nothing typed passes no tree flag', () => {
    expect(resolveMcpTree({ intent: 'task' }, ctx)).toEqual({ args: [], requested: 'none' });
    expect(resolveMcpTree({ intent: 'task', agent: 'Build' }, ctx)).toEqual({ args: [], requested: 'none' }); // task before agent
  });

  // Final wave F4: an agent run's seats use the engine's own agent on the live project folder, never a copy.
  test('an agent run with nothing typed passes --no-tree, requested none (no --tree-roots)', () => {
    expect(resolveMcpTree({ agent: 'Build' }, ctx)).toEqual({ args: ['--no-tree'], requested: 'none' });
    expect(resolveMcpTree({ agent: 'Plan', intent: 'review' }, ctx)).toEqual({ args: ['--no-tree'], requested: 'none' });
    expect(resolveMcpTree({ agent: 'Plan', tree: 'none' }, ctx)).toEqual({ args: ['--no-tree'], requested: 'none' });
  });

  test('tree: "working" passes a bare --tree and the roots', () => {
    expect(resolveMcpTree({ tree: 'working' }, ctx)).toEqual({ args: ['--tree', '--tree-roots', roots()], requested: 'working' });
  });

  test('treeRef passes --tree-ref and the roots', () => {
    expect(resolveMcpTree({ treeRef: 'main' }, ctx)).toEqual({ args: ['--tree-ref', 'main', '--tree-roots', roots()], requested: 'ref' });
  });

  test('neither passes the roots alone (the default copy)', () => {
    expect(resolveMcpTree({}, ctx)).toEqual({ args: ['--tree-roots', roots()], requested: 'default' });
    expect(resolveMcpTree({ intent: 'review' }, ctx)).toEqual({ args: ['--tree-roots', roots()], requested: 'default' });
  });

  test('the roots on the argv are mcpReadRoots for the same call', () => {
    const r = resolveMcpTree({}, ctx);
    expect(JSON.parse(r.args[1])).toEqual([...mcpReadRoots(ctx)]);
    const other = { project: tmp, clientRoots: [] };
    expect(JSON.parse(resolveMcpTree({}, other).args[1])).toEqual([...mcpReadRoots(other)]);
  });

  // Final wave F5: a temp folder that is or holds the home folder would let every repository under home pass the limit.
  describe('the temp folder in --tree-roots', () => {
    let home;
    afterEach(() => { jest.restoreAllMocks(); if (home) { fs.rmSync(home, { recursive: true, force: true }); home = null; } });

    test('a temp folder that holds the home folder is not sent; mcpReadRoots still lists it', () => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-council-tree-home-')); // a sibling of ctx's folder: only the temp folder holds it
      jest.spyOn(os, 'homedir').mockReturnValue(home);
      const sent = JSON.parse(resolveMcpTree({}, ctx).args[1]);
      expect(mcpReadRoots(ctx)).toContain(os.tmpdir());
      expect(sent).not.toContain(os.tmpdir());
      expect(sent).toEqual(mcpReadRoots(ctx).filter((r) => r !== os.tmpdir()));
      expect(sent).toContain(tmp);
      expect(JSON.parse(resolveMcpTree({ treeRef: 'main' }, ctx).args[3])).not.toContain(os.tmpdir());
    });

    test('a temp folder that does not hold the home folder is sent', () => {
      expect(JSON.parse(resolveMcpTree({}, ctx).args[1])).toContain(os.tmpdir());
    });
  });

  // A handler called without the schema (no pack fills these, but the handler is reachable directly).
  test('a tree value the schema would refuse is refused, never the value', () => {
    for (const tree of ['-x', 'all', '', true]) {
      const r = resolveMcpTree({ tree }, ctx);
      expect(r.error).toBe('tree must be "working" or "none".');
    }
  });
});

describe('mcpTreeWording', () => {
  const BS = String.fromCharCode(92);

  test('says the CLI tree flags as MCP inputs', () => {
    expect(mcpTreeWording('pass --tree-ref x or --tree or --no-tree')).toBe('pass treeRef x or tree: "working" or tree: "none"');
    expect(mcpTreeWording('(--tree), --no-tree. --tree-ref=main')).toBe('(tree: "working"), tree: "none". treeRef=main');
  });

  test('--tree-roots and --tree= stay literal', () => {
    expect(mcpTreeWording('--tree-roots; --tree=false')).toBe('--tree-roots; --tree=false');
  });

  // Final wave F3 (review M2): the wording runs over every council run error, which can name a folder.
  test('a flag inside a path is left alone', () => {
    expect(mcpTreeWording('git could not read /work/my--tree/x')).toBe('git could not read /work/my--tree/x');
    for (const p of [['C:', 'work', 'x--no-tree', 'y'].join(BS), ['C:', 'work', '--no-tree', 'y'].join(BS), '/work/--tree-ref/y', '/a/--tree']) {
      expect(mcpTreeWording(`git could not read ${p} (fatal)`)).toBe(`git could not read ${p} (fatal)`);
    }
  });
});

/**
 * Final wave F3: no reason amicus itself writes advises `--tree-from` in what the MCP server returns for a council run (MCP
 * offers no prepared folder). A folder path is reported as it is, even one holding that text (council round 1 D2 on PR 326).
 * Every product string that can reach a tree skip reason or a tree refusal and names it, made by the code that makes it.
 */
describe('no --tree-from advice in what an MCP caller reads', () => {
  const text = require('../src/council/tree-text');
  const treeGit = require('../src/council/tree-git');
  const gitFails = (stderr) => ({ spawnSync: () => ({ status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from(stderr), signal: null }) });
  const noGit = treeGit.gitTopLevel('/x', { commandFor: () => null });
  const notRepo = treeGit.gitTopLevel('/x', gitFails('fatal: not a git repository (or any of the parent directories)'));
  const unreadable = treeGit.gitTopLevel('/x', gitFails('fatal: detected dubious ownership'));
  const CASES = [
    ['tree-git.js resolveGit: git not found (a skip reason)', noGit.reason, 'git was not found on PATH (install git)'],
    ['tree-git.js gitTopLevel: git not found (a refusal)', noGit.message, 'Error: tree: "working" and treeRef need a git repository: git was not found on PATH (install git).'],
    ['tree-git.js gitTopLevel: not a repository', notRepo.message, 'Error: tree: "working" and treeRef need a git repository: /x is not inside a git repository (git: fatal: not a git repository (or any of the parent directories)).'],
    ['tree-git.js gitTopLevel: git could not read', unreadable.message, 'Error: tree: "working" and treeRef need a git repository: git could not read /x (fatal: detected dubious ownership).'],
    ['tree-text.js treeOldGitPartialClone', text.treeOldGitPartialClone(), "this git is older than 2.45 and the repository is a partial clone, so amicus cannot stop git fetching from its remote (which would run commands from the repository's own config); upgrade git to 2.45 or later"],
    ['tree-text.js TREE_ONE_SOURCE', text.TREE_ONE_SOURCE, 'tree: "working" or treeRef name one source for the seats to read; give at most one of them'],
    ['tree-text.js TREE_WITH_AGENT', text.TREE_WITH_AGENT, null],
    ['tree-text.js TREE_NEEDS_REVIEW', text.TREE_NEEDS_REVIEW, null],
    ['tree-text.js TREE_BAD_VALUE', text.TREE_BAD_VALUE, 'tree: "working" takes no value (or true, false): name a ref with treeRef <ref>'],
    ['tree-text.js TREE_SPACED_VALUE', text.TREE_SPACED_VALUE, 'tree: "working" does not take a separate value: write --tree=false to turn it off or name a ref with treeRef <ref>'],
    ['tree-text.js TREE_STRAY_WORD', text.TREE_STRAY_WORD('main'), "tree: \"working\" takes no value, but 'main' follows it: name a ref with treeRef <ref>"],
    ['tree-text.js TREE_NOT_A_REPO', text.TREE_NOT_A_REPO, 'Notice: this folder is not a git repository, so seats see the briefing only.'],
  ];
  // A clause left hanging: a connective or a separator right before a stop, a bracket or the end.
  const DANGLING = /(?:\b(?:or|and|to|with|use|pass|by)|[,;:])\s*(?:[.)]|$)/;

  test.each(CASES)('%s', (_n, said, want) => {
    expect(said).toContain('--tree-from'); // each case is a real one (the producer still names it)
    for (const form of [said, `BAD_ARGS: Error: ${said}`]) {
      const mcp = mcpTreeWording(form);
      expect(mcp).not.toContain('--tree-from');
      expect(mcp).not.toMatch(DANGLING);
      expect(mcp).not.toMatch(/\.\s*\./);
    }
    if (want) { expect(mcpTreeWording(said)).toBe(want); }
  });

  // Council round 1 D2 on PR 326: the rule is about amicus's advice, not the user's folder names. A path that holds the
  // text is reported as it is; the advice clause after it still goes.
  test('a folder path holding --tree-from passes through unchanged', () => {
    const odd = '/x/--tree-from/repo';
    const { OUTSIDE_ROOTS_REASON } = require('../src/council/tree-roots');
    expect(mcpTreeWording(OUTSIDE_ROOTS_REASON(odd))).toBe(OUTSIDE_ROOTS_REASON(odd));
    const top = treeGit.gitTopLevel(odd, gitFails('fatal: not a git repository (or any of the parent directories)'));
    expect(mcpTreeWording(`BAD_ARGS: ${top.message}`)).toBe(`BAD_ARGS: Error: tree: "working" and treeRef need a git repository: ${odd} is not inside a git repository (git: fatal: not a git repository (or any of the parent directories)).`);
  });

  /**
   * The guard: every line of src/ that names `--tree-from` outside a comment is listed here, either as one of the CASES
   * above or as a sentence no MCP-started child can say (the MCP server never passes --tree-from: mcp-child-argv.js has no
   * such key). A new such line with no row fails this test.
   */
  const LISTED = [
    ['src/council/tree-git.js', "use --tree-from <folder>)' }", 'case: git not found'],
    ['src/council/tree-git.js', 'Use --tree-from <folder> to review a prepared folder instead.', 'case: gitTopLevel'],
    ['src/council/tree-text.js', "const TREE_FLAGS = '--tree, --tree-ref or --tree-from';", 'case: TREE_ONE_SOURCE, TREE_WITH_AGENT, TREE_NEEDS_REVIEW'],
    ['src/council/tree-text.js', 'const TREE_BAD_VALUE', 'case'],
    ['src/council/tree-text.js', 'const TREE_SPACED_VALUE', 'case'],
    ['src/council/tree-text.js', 'use --tree-from <dir> on a prepared folder', 'case: treeOldGitPartialClone'],
    ['src/council/tree-text.js', 'const TREE_STRAY_WORD', 'case'],
    ['src/council/tree-text.js', 'const TREE_NOT_A_REPO', 'case'],
    ['src/cli-council-run-tree.js', "return refuse(`--tree-from '", 'unreachable: the --tree-from value check'],
    ['src/council/tree-default-text.js', 'const OLD_GIT_REMEDY =', 'unreachable: closes the default notice on stderr only; run.json records the refusal alone (cli-council-run-tree.js :: skipRecord(built.message))'],
    ['src/council/tree-snapshot.js', '} is not a readable folder.', 'unreachable: a folder source'],
    ['src/council/tree-snapshot.js', 'Error: the copy of --tree-from', 'unreachable: a folder source'],
    ['src/council/tree-snapshot.js', 'Error: --tree-from cannot read', 'unreachable: a folder source'],
    ['src/cli.js', "'tree',                 // council run:", 'unreachable: a code comment'],
    ['src/cli.js', '[--tree | --tree-ref <ref> | --tree-from <dir> | --no-tree]', 'unreachable: CLI help'],
    ['src/cli.js', '--tree, --tree-ref <ref> or --tree-from <dir> (at most one)', 'unreachable: CLI help'],
    ['src/mcp-council-tree.js', '[/, --tree-ref or --tree-from', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/, name a ref with --tree-ref <ref> or a folder with --tree-from <dir>/g', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/ or a folder with --tree-from <dir>/g', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/, or use --tree-from <folder>/g', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/ Use --tree-from <folder>', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/use --tree-from <dir> on a prepared folder', 'the rewriter'],
    ['src/mcp-council-tree.js', '[/; pass --tree-from <dir>', 'the rewriter'],
    ['src/mcp-council-tree.js', "k > c.indexOf('--tree-from')", 'the rewriter (a cut-off clause, wave 2)'],
  ];
  const root = path.join(__dirname, '..');
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { return files(full); }
    return e.name.endsWith('.js') ? [full] : [];
  });
  const hits = files(path.join(root, 'src')).flatMap((f) => fs.readFileSync(f, 'utf8').split(/\r?\n/)
    .map((line, i) => ({ file: path.relative(root, f).split(path.sep).join('/'), at: i + 1, line }))
    .filter((h) => h.line.includes('--tree-from') && !/^\s*(\*|\/\/|\/\*)/.test(h.line)));

  test('every --tree-from line of src/ outside a comment has a row, and every row still matches a line', () => {
    const rowOf = (h) => LISTED.filter(([file, has]) => file === h.file && h.line.includes(has));
    const unlisted = hits.filter((h) => rowOf(h).length !== 1).map((h) => `${h.file}:${h.at}`);
    expect(unlisted).toEqual([]);
    const stale = LISTED.filter(([file, has]) => !hits.some((h) => h.file === file && h.line.includes(has))).map(([file, has]) => `${file}: ${has}`);
    expect(stale).toEqual([]);
  });

  test('the MCP server never passes --tree-from to the child (so the rows marked unreachable are)', () => {
    const { buildChildArgv } = require('../src/mcp-child-argv');
    expect(() => buildChildArgv(['council', 'run', '--tree-from', '/x'])).toThrow();
  });
});
