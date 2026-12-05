// tests/claude-cli-path.test.js
'use strict';

/**
 * registerClaudeCode starts the claude CLI only from its installed location. child_process is a
 * recording spy that starts nothing (it throws after recording, so the file edit follows), and the
 * home folder is a temp folder, so that edit writes only there. The first row injects the lookup's
 * answer (an absolute claude.exe outside the working folder), so it asserts one recorded start on
 * every machine; the Windows row runs the real program-path.js lookup from a folder holding
 * planted claude scripts and asserts the branch that lookup's answer selects.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockCalls = [];
jest.mock('child_process', () => ({
  execFileSync: jest.fn((cmd, args, opts) => { mockCalls.push({ cmd, args, opts }); throw new Error('recorded, not started'); }),
}));
let mockLookup = null;
const mockFound = [];
jest.mock('../src/utils/program-path', () => {
  const actual = jest.requireActual('../src/utils/program-path');
  return {
    ...actual,
    findProgram: (...a) => { const r = mockLookup ? mockLookup(...a) : actual.findProgram(...a); mockFound.push(r); return r; },
  };
});
const reg = require('../src/utils/claude-register');
const { needsShell } = require('../src/utils/program-path');
const { neutralCwd } = require('../src/utils/neutral-cwd');
const { plantDecoys } = require('./helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;

/** Runs registerClaudeCode from `cwd` with a temp home folder. */
function registerFrom(cwd) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cli-path-'));
  const homedirSpy = jest.spyOn(os, 'homedir').mockReturnValue(home);
  const saved = process.cwd();
  try {
    process.chdir(cwd);
    reg.registerClaudeCode();
  } finally {
    process.chdir(saved);
    homedirSpy.mockRestore();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

beforeEach(() => { mockCalls.length = 0; mockFound.length = 0; mockLookup = null; });

test('a claude CLI the lookup finds is started by that absolute path, from the amicus empty working folder', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cli-work-'));
  const installed = path.join(os.tmpdir(), 'claude-installed-not-run', 'claude.exe');
  mockLookup = (name) => (name === 'claude' ? installed : null);
  try {
    registerFrom(work);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  expect(mockCalls).toHaveLength(1);
  expect(mockCalls[0].cmd).toBe(installed);
  expect(mockCalls[0].opts.cwd).toBe(neutralCwd('claude'));
});

winTest('Windows only: from a folder holding planted claude scripts, a claude CLI started is an absolute path outside it, never a .cmd or .bat', () => {
  const d = plantDecoys([['claude', '.cmd'], ['claude', '.bat'], ['claude', '']]);
  let ran;
  try {
    registerFrom(d.dir);
  } finally {
    ran = d.ran();
    d.cleanup();
  }
  expect(mockFound).toHaveLength(1);
  const found = mockFound[0];
  if (found === null || needsShell(found)) {
    expect(mockCalls).toEqual([]); // no claude CLI startable without a shell: the file edit registers
  } else {
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0].cmd).toBe(found);
    expect(path.isAbsolute(found)).toBe(true);
    expect(path.dirname(found).toLowerCase()).not.toBe(d.dir.toLowerCase());
    expect(mockCalls[0].opts.cwd).toBe(neutralCwd('claude'));
  }
  expect(ran).toEqual([]);
});
