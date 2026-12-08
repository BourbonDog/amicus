// tests/mcp-council-tree.test.js
'use strict';

/**
 * #307 step 3b: src/mcp-council-tree.js :: resolveMcpTree, the table that turns amicus_council_run's `tree` and
 * `treeRef` inputs into the child's tree flags, and mcpTreeWording, which says the CLI's tree flags as MCP inputs.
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

  // A handler called without the schema (no pack fills these, but the handler is reachable directly).
  test('a tree value the schema would refuse is refused, never the value', () => {
    for (const tree of ['-x', 'all', '', true]) {
      const r = resolveMcpTree({ tree }, ctx);
      expect(r.error).toBe('tree must be "working" or "none".');
    }
  });
});

test('mcpTreeWording says the CLI tree flags as MCP inputs', () => {
  expect(mcpTreeWording('pass --tree-ref x or --tree or --no-tree')).toBe('pass treeRef x or tree: "working" or tree: "none"');
  expect(mcpTreeWording('use --tree-from <dir>; --tree-roots; --tree=false')).toBe('use --tree-from <dir>; --tree-roots; --tree=false');
});
