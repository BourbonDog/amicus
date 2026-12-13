'use strict';
// Spec Goal 6: the install stays network-free. Engine preparation runs at first use, `init` and `doctor --fix`,
// never from the postinstall script.
const fs = require('fs');
const path = require('path');

describe('scripts/postinstall.js does not prepare the engine', () => {
  test('its source does not reference engine-prepare', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'postinstall.js'), 'utf8');
    expect(src).not.toMatch(/engine-prepare/);
  });

  test('main() with its injected deps spawns nothing named npm', async () => {
    const cp = require('child_process');
    const spies = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']
      .map((k) => jest.spyOn(cp, k).mockImplementation(() => { throw new Error('spawn blocked'); }));
    const prev = process.env.AMICUS_SKIP_POSTINSTALL;
    delete process.env.AMICUS_SKIP_POSTINSTALL;
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { main } = require('../scripts/postinstall');
      const noop = () => {};
      await main({ setupHooks: noop, installSkill: noop, installCouncilSkill: noop, registerClaudeCode: noop,
        registerClaudeDesktop: noop, migrateLegacyMcp: noop, provisionElectron: async () => {} });
      const npmCalls = spies.flatMap((s) => s.mock.calls).filter((c) => /npm/i.test(String(c[0])));
      expect(npmCalls).toEqual([]);
    } finally {
      if (prev !== undefined) { process.env.AMICUS_SKIP_POSTINSTALL = prev; }
      log.mockRestore();
      spies.forEach((s) => s.mockRestore());
    }
  });
});
