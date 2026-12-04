// tests/mcp-cwd-control-refusal.test.js
'use strict';

/**
 * A project path that holds a control character, a C1 control or a Unicode line or paragraph
 * separator is never passed to a child as --cwd. Every run-starting MCP tool refuses, and the
 * sentence says what the user can do. Characters are built from code points; nothing is spawned.
 */
const os = require('os');
const path = require('path');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn(() => { throw new Error('REFUSED child_process.spawn'); }), spawnSync: refuse('spawnSync'),
    exec: refuse('exec'), execSync: refuse('execSync'), execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const { buildChildArgv, judgeChildArgv } = require('../src/mcp-child-argv');
const { handlers } = require('../src/mcp-server');
const { AGENT_FACING } = require('../src/mcp-agent-text');
const { rawParts, watchStdout } = require('./helpers/mcp-agent-hostile');

const C = String.fromCharCode;
const SAYS = "the value for --cwd (the project folder's path) contains a character amicus will not pass to a child process; move or rename the folder";
const ROOT = path.join(os.tmpdir(), 'cwd-control');
const CHARS = [[0x85, 'C1 NEL'], [0x9b, 'C1 CSI'], [0x2028, 'line separator'], [0x2029, 'paragraph separator'], [10, 'newline'], [7, 'bell']];

let quiet;
beforeEach(() => { quiet = watchStdout(jest); });
afterEach(() => { expect(quiet.restore()).toEqual([]); });

const refusal = (fn) => { try { fn(); } catch (err) { return err; } return null; };

test.each(CHARS.map(([cp, name]) => [cp.toString(16).toUpperCase().padStart(4, '0'), name, cp]))('U+%s (%s): every command that takes --cwd refuses with the sentence', (_hex, _name, cp) => {
  const dir = path.join(ROOT, `p${C(cp)}q`);
  const lists = [['start', '--cwd', dir], ['resume', 't1', '--cwd', dir], ['continue', 't1', '--cwd', dir],
    ['fanout', '--cwd', dir], ['council', 'run', '--cwd', dir]];
  for (const list of lists) {
    expect(refusal(() => buildChildArgv(list.slice(0, -2)))).toBe(null); // the list without --cwd is accepted
    const err = refusal(() => judgeChildArgv(list));
    expect(err && err.message).toBe(`refused before start: ${SAYS}`);
  }
});

test.each([
  ['amicus_resume', { taskId: 't1' }],
  ['amicus_continue', { taskId: 't1', prompt: 'go on' }],
])('%s in such a project: refused before anything is spawned, with the sentence, sanitized', async (tool, input) => {
  const { spawn } = require('child_process');
  spawn.mockClear();
  const project = path.join(ROOT, `p${C(0x2028)}q${C(0x85)}r`);
  const res = await handlers[tool](input, project, undefined, AGENT_FACING);
  expect(res.isError).toBe(true);
  const text = res.content.map((c) => c.text).join('\n');
  expect(text).toContain('move or rename the folder');
  expect(text).not.toContain(C(0x2028));
  expect(text).not.toContain(C(0x85));
  expect(rawParts(text)).toEqual([]);
  expect(spawn).not.toHaveBeenCalled();
});
