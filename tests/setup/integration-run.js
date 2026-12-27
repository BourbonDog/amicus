'use strict';
/**
 * Is this command line one of the integration rails? They carry a `--testMatch` ending in `*.integration.test.js`, or the
 * path of such a file. The one answer for jest.config.js (the hermetic pin) and global-setup.js (engine preparation).
 * The leading dot matters: tests/mcp-discovery-integration.test.js is a unit file.
 * @returns {boolean}
 */
function isIntegrationRun() { return process.argv.some((a) => a.includes('.integration.test.js')); }

/**
 * Why jest must not start, or null. isIntegrationRun() decides for the whole command, so a command that mentions an
 * integration file and can also run a unit file would run that unit file without the hermetic pin, against the real
 * ~/.config/amicus. Only a testMatch that collects nothing but integration files rules that out, which is how the rails
 * are written. The names given are not enough to judge by: jest reads them as patterns.
 * @param {string[]} testMatch jest's own, from the project config
 * @returns {string|null}
 */
function mixedRunRefusal(testMatch, integrationRun = isIntegrationRun()) {
  // jest reads an empty testMatch, or one of exclusions only, as every test file.
  const integrationOnly = testMatch.length > 0
    && testMatch.every((glob) => !glob.startsWith('!') && glob.endsWith('.integration.test.js'));
  if (!integrationRun || integrationOnly) { return null; }
  return 'this command names an integration file, so any unit file it runs would use the real ~/.config/amicus. '
    + 'Use separate commands: npx jest <unit files>, and npm run test:integration -- <integration files>, which has no keys '
    + 'and so skips the paid ones. To run a paid file with real keys, which spends money: '
    + "npx jest --testMatch='**/<name>.integration.test.js' --testPathIgnorePatterns='worktrees'";
}

module.exports = { isIntegrationRun, mixedRunRefusal };
