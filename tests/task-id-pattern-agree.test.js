// tests/task-id-pattern-agree.test.js
'use strict';

/**
 * The CLI's task-id rule (utils/validators.js :: validateTaskId, TASK_ID_PATTERN) and the MCP one
 * (mcp-tools.js :: safeTaskId) accept exactly the same ids: neither takes one that starts with '-'.
 * The argv rule's positional id (mcp-child-argv.js) agrees too.
 */
const { validateTaskId, TASK_ID_PATTERN } = require('../src/utils/validators');
const { safeTaskId } = require('../src/mcp-tools');
const { buildChildArgv } = require('../src/mcp-child-argv');

const IDS = ['abc', 'a1b2c3d4', 'task_001', 'w1-2', '_x', '1', 'a'.repeat(64), '-x', '--json', '-', 'a'.repeat(65), '', 'a b', 'a/b', '../x', 'ä'];

test.each(IDS)('%j: the CLI and MCP rules agree', (id) => {
  expect(validateTaskId(id).valid).toBe(safeTaskId.safeParse(id).success);
});

test('an id that starts with - is refused by every rule', () => {
  for (const id of ['-x', '--json', '-']) {
    expect(validateTaskId(id).valid).toBe(false);
    expect(TASK_ID_PATTERN.test(id)).toBe(false);
    expect(() => buildChildArgv(['resume', id])).toThrow();
  }
});
