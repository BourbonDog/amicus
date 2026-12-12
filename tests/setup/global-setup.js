'use strict';
/**
 * jest globalSetup (jest.config.js), for every run, unit and integration alike. It runs once in the parent
 * jest process before any worker starts: jest copies that process's environment into each worker it starts,
 * and a single-process run uses it directly, so what this changes reaches every test file and every child
 * process a test starts with the default environment. See tests/setup/run-isolation.js for why.
 */
const iso = require('./run-isolation');

module.exports = async function globalSetup() {
  iso.scrubGitEnv(process.env);
  iso.pruneStaleRunScratch();
  process.env[iso.RUN_DIR_ENV] = iso.createRunScratch();
};
