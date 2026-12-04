// tests/claude-cli-path.test.js
'use strict';

/**
 * registerClaudeCode starts the claude CLI only from its installed location: the real
 * program-path.js lookup runs from a working folder holding planted claude scripts. child_process
 * is a recording spy that starts nothing (it throws after recording, so the file edit follows),
 * and the home folder is a temp folder, so that edit writes only there.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockCalls = [];
jest.mock('child_process', () => ({
  execFileSync: jest.fn((cmd, args, opts) => { mockCalls.push({ cmd, args, opts }); throw new Error('recorded, not started'); }),
}));
const reg = require('../src/utils/claude-register');
const { needsShell } = require('../src/utils/program-path');
const { neutralCwd } = require('../src/utils/neutral-cwd');
const { plantDecoys } = require('./helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;

winTest('Windows only: from a folder holding planted claude scripts, a claude CLI started is an absolute path outside it, never a .cmd or .bat', () => {
  const d = plantDecoys([['claude', '.cmd'], ['claude', '.bat'], ['claude', '']]);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cli-path-'));
  const homedirSpy = jest.spyOn(os, 'homedir').mockReturnValue(home);
  const saved = process.cwd();
  let ran;
  try {
    process.chdir(d.dir);
    reg.registerClaudeCode();
  } finally {
    process.chdir(saved);
    homedirSpy.mockRestore();
    ran = d.ran();
    fs.rmSync(home, { recursive: true, force: true });
    d.cleanup();
  }
  for (const c of mockCalls) {
    expect(path.isAbsolute(c.cmd)).toBe(true);
    expect(path.dirname(c.cmd).toLowerCase()).not.toBe(d.dir.toLowerCase());
    expect(needsShell(c.cmd)).toBe(false);
    expect(c.opts.cwd).toBe(neutralCwd('claude'));
  }
  expect(ran).toEqual([]);
});
