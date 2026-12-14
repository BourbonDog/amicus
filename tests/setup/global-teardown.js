'use strict';
/**
 * jest globalTeardown (jest.config.js): removes this run's hermetic folder (tests/setup/run-isolation.js). A folder
 * that cannot be removed is reported, never thrown: jest would fail a run whose tests all passed.
 */
const iso = require('./run-isolation');

module.exports = async function globalTeardown() {
  const dir = process.env[iso.RUN_DIR_ENV];
  const code = iso.removeRunScratch(dir);
  if (code) {
    process.stderr.write(`amicus tests: could not remove this run's folder ${dir} (${code}); a later run removes it after a day.\n`);
  }
};
