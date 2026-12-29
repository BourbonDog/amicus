const fs = require('fs');
const path = require('path');
const os = require('os');

describe('Postinstall setup text', () => {
  // Named mutant: drop the web search line from main()'s Setup block -> this test goes red.
  test('main() says council task runs search the web and how to turn it off', async () => {
    const { main } = require('../scripts/postinstall');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const skip = process.env.AMICUS_SKIP_POSTINSTALL;
    delete process.env.AMICUS_SKIP_POSTINSTALL;
    const noop = () => {};
    try {
      await main({ setupHooks: noop, installSkill: noop, installCouncilSkill: noop, registerClaudeCode: noop,
        registerClaudeDesktop: noop, migrateLegacyMcp: noop, provisionElectron: async () => {} });
      const lines = log.mock.calls.map((c) => c[0]);
      expect(lines.slice(lines.indexOf('[amicus] Setup:'))).toContain(
        '  - Web search: council task runs can search the web through Parallel; queries can quote your prompt. '
        + 'The addresses of pages a seat cannot read go to Parallel or Firecrawl. To turn both off, set "webSearch": "off" and "pageReader": "off" in ~/.config/amicus/config.json');
    } finally {
      if (skip !== undefined) { process.env.AMICUS_SKIP_POSTINSTALL = skip; }
      log.mockRestore();
    }
  });
});

describe('Postinstall MCP registration', () => {
  test('addMcpToConfigFile creates config file if it does not exist', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'postinstall-test-'));
    const configPath = path.join(tmpDir, 'claude.json');

    const { addMcpToConfigFile } = require('../scripts/postinstall');
    addMcpToConfigFile(configPath, 'sidecar', { command: 'sidecar', args: ['mcp'] });

    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    expect(config.mcpServers.sidecar).toEqual({ command: 'sidecar', args: ['mcp'] });

    fs.rmSync(tmpDir, { recursive: true });
  });

  test('addMcpToConfigFile preserves existing config entries', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'postinstall-test-'));
    const configPath = path.join(tmpDir, 'claude.json');

    fs.writeFileSync(configPath, JSON.stringify({
      mcpServers: { existing: { command: 'other' } },
      otherKey: 'preserved',
    }));

    const { addMcpToConfigFile } = require('../scripts/postinstall');
    addMcpToConfigFile(configPath, 'sidecar', { command: 'sidecar', args: ['mcp'] });

    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    expect(config.mcpServers.existing).toEqual({ command: 'other' });
    expect(config.mcpServers.sidecar).toEqual({ command: 'sidecar', args: ['mcp'] });
    expect(config.otherKey).toBe('preserved');

    fs.rmSync(tmpDir, { recursive: true });
  });

  test('addMcpToConfigFile updates existing sidecar entry with new config', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'postinstall-test-'));
    const configPath = path.join(tmpDir, 'claude.json');

    const oldConfig = { command: 'sidecar', args: ['mcp'] };
    const newConfig = { command: 'npx', args: ['-y', 'amicus@latest', 'mcp'] };
    fs.writeFileSync(configPath, JSON.stringify({
      mcpServers: { sidecar: oldConfig },
    }));

    const { addMcpToConfigFile } = require('../scripts/postinstall');
    const status = addMcpToConfigFile(configPath, 'sidecar', newConfig);

    expect(status).toBe('updated');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    expect(config.mcpServers.sidecar).toEqual(newConfig);

    fs.rmSync(tmpDir, { recursive: true });
  });

  test('addMcpToConfigFile returns unchanged when config matches', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'postinstall-test-'));
    const configPath = path.join(tmpDir, 'claude.json');

    const config = { command: 'npx', args: ['-y', 'amicus@latest', 'mcp'] };
    fs.writeFileSync(configPath, JSON.stringify({
      mcpServers: { sidecar: config },
    }));

    const { addMcpToConfigFile } = require('../scripts/postinstall');
    const status = addMcpToConfigFile(configPath, 'sidecar', config);

    expect(status).toBe('unchanged');

    fs.rmSync(tmpDir, { recursive: true });
  });
});
