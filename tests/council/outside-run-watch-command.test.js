// tests/council/outside-run-watch-command.test.js
'use strict';

/**
 * src/council/outside-run-hint.js :: workspaceWatchCommand, the command the CLI's Workspace notice
 * offers (cli-handlers-council-run.js). An in-project run keeps `amicus watch <id> --ui`; a run whose
 * directory is outside the project adds the `--cwd` that finds it, quoting the directory only when
 * isSafeDisplayDir vouches for it. Pure string work: nothing here touches the run directory.
 * Hostile values are built from code points.
 */
const path = require('path');
const { workspaceWatchCommand } = require('../../src/council/outside-run-hint');

const C = String.fromCharCode;
const ROOT = process.platform === 'win32' ? 'C:\\work' : '/work';
const project = path.join(ROOT, 'proj');

test('a run inside the project: the command is unchanged', () => {
  expect(workspaceWatchCommand(project, 'r1', path.join(project, 'council-r1'))).toBe('amicus watch r1 --ui');
});

test('a run outside the project: the command names the --cwd that finds it', () => {
  const out = path.join(ROOT, 'out-run');
  expect(workspaceWatchCommand(project, 'r1', out)).toBe(`amicus watch r1 --ui --cwd "${out}"`);
});

test.each([
  ['a double quote', 'x" & echo y'],
  ['a command substitution', '$(touch z)'],
  ['a backtick', '`id`'],
  ['a semicolon', 'a;b'],
  ['a tag, an escape, a bidi override and a newline', `<b>x${C(27)}[2J${C(0x202e)}MARKA${C(10)}MARKB`],
])('an outside directory holding %s is not printed; the placeholder is', (_name, tail) => {
  const out = path.join(ROOT, tail);
  const cmd = workspaceWatchCommand(project, 'r1', out);
  expect(cmd).toBe('amicus watch r1 --ui --cwd <your --out-dir>');
  expect(cmd).not.toContain(tail);
});

test('no run directory: the command is unchanged', () => {
  expect(workspaceWatchCommand(project, 'r1', null)).toBe('amicus watch r1 --ui');
});

test('a council- prefix on the id is dropped, as the start Notice drops it', () => {
  expect(workspaceWatchCommand(project, 'council-r1', path.join(ROOT, 'out-run'))).toMatch(/^amicus watch r1 --ui --cwd /);
});
