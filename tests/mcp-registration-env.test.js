// tests/mcp-registration-env.test.js
'use strict';

/**
 * Every MCP launch registration amicus writes or ships carries NoDefaultCurrentDirectoryInExePath=1
 * in its `env`, merged with the env already there (no key is dropped), and the launch command is
 * unchanged: src/utils/claude-register.js :: MCP_CONFIG (Claude Code through the claude CLI or the
 * file edit, and Claude Desktop) and .claude-plugin/plugin.json. Whether a host honours the variable
 * when it starts the launch command is not measured here. child_process is a recording spy and the
 * home and APPDATA folders are temp folders, so nothing real is started or written.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockCalls = [];
jest.mock('child_process', () => ({
  execFileSync: jest.fn((cmd, args) => { mockCalls.push({ cmd, args }); return ''; }),
}));
const mockClaudeBin = require('path').join(require('os').tmpdir(), 'claude-cli-not-run', 'claude.exe');
let mockFound = null;
jest.mock('../src/utils/program-path', () => ({
  ...jest.requireActual('../src/utils/program-path'),
  findProgram: jest.fn(() => mockFound),
}));
const reg = require('../src/utils/claude-register');

const VAR = 'NoDefaultCurrentDirectoryInExePath';
const LAUNCH = { command: 'npx', args: ['-y', 'amicus@latest', 'mcp'] };
let home;
let homedirSpy;
let savedAppData;

beforeEach(() => {
  mockCalls.length = 0;
  mockFound = null;
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-reg-env-'));
  homedirSpy = jest.spyOn(os, 'homedir').mockReturnValue(home);
  savedAppData = process.env.APPDATA;
  process.env.APPDATA = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  homedirSpy.mockRestore();
  jest.restoreAllMocks();
  if (savedAppData === undefined) { delete process.env.APPDATA; } else { process.env.APPDATA = savedAppData; }
  fs.rmSync(home, { recursive: true, force: true });
});

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const desktopFile = () => (process.platform === 'darwin'
  ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  : process.platform === 'win32' ? path.join(home, 'Claude', 'claude_desktop_config.json')
    : path.join(home, '.config', 'claude', 'claude_desktop_config.json'));

describe('the registration amicus writes', () => {
  test('MCP_CONFIG: the same launch command, with the variable in env', () => {
    expect(reg.MCP_CONFIG).toEqual({ ...LAUNCH, env: { [VAR]: '1' } });
  });

  test('a new Claude Code registration (file edit) carries the variable', () => {
    expect(reg.registerClaudeCode()).toBe('added');
    expect(readJson(path.join(home, '.claude.json')).mcpServers.amicus).toEqual({ ...LAUNCH, env: { [VAR]: '1' } });
  });

  test('an existing amicus registration keeps every env key and gains the variable on re-registration', () => {
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({
      mcpServers: { amicus: { ...LAUNCH, env: { AMICUS_LEGACY_ALIASES: '1', OPENROUTER_API_KEY: 'k' }, cwd: '/x' } },
    }));
    expect(reg.registerClaudeCode()).toBe('updated');
    expect(readJson(path.join(home, '.claude.json')).mcpServers.amicus)
      .toEqual({ ...LAUNCH, cwd: '/x', env: { AMICUS_LEGACY_ALIASES: '1', OPENROUTER_API_KEY: 'k', [VAR]: '1' } });
  });

  test('a registration that already carries the variable is unchanged', () => {
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { amicus: { ...LAUNCH, env: { [VAR]: '1', A: 'b' } } } }));
    expect(reg.registerClaudeCode()).toBe('unchanged');
  });

  test('through the claude CLI: the add-json payload carries the merged env', () => {
    mockFound = mockClaudeBin;
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { amicus: { ...LAUNCH, env: { A: 'b' } } } }));
    expect(reg.registerClaudeCode()).toBe('updated');
    expect(mockCalls).toHaveLength(1);
    expect(JSON.parse(mockCalls[0].args[3])).toEqual({ ...LAUNCH, env: { A: 'b', [VAR]: '1' } });
  });

  test('a new Claude Desktop registration carries the variable', () => {
    reg.registerClaudeDesktop();
    expect(readJson(desktopFile()).mcpServers.amicus).toEqual({ ...LAUNCH, env: { [VAR]: '1' } });
  });
});

describe('the registration amicus ships', () => {
  test('.claude-plugin/plugin.json: the same launch command, its env plus the variable', () => {
    const manifest = readJson(path.join(__dirname, '..', '.claude-plugin', 'plugin.json'));
    expect(manifest.mcpServers.amicus).toEqual({ ...LAUNCH, env: { AMICUS_SKIP_POSTINSTALL: '1', [VAR]: '1' } });
  });
});
