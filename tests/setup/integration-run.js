'use strict';
/**
 * Is this command line one of the integration rails? They carry a `--testMatch` ending in `*.integration.test.js`, or the
 * path of such a file. The one answer for jest.config.js (the hermetic pin) and global-setup.js (engine preparation).
 * The leading dot matters: tests/mcp-discovery-integration.test.js is a unit file.
 * @returns {boolean}
 */
function isIntegrationRun() { return process.argv.some((a) => a.includes('.integration.test.js')); }

module.exports = { isIntegrationRun };
