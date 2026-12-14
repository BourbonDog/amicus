'use strict';
/**
 * jest globalSetup (jest.config.js), for every run, unit and integration alike. It runs once in the parent
 * jest process before any worker starts: jest copies that process's environment into each worker it starts,
 * and a single-process run uses it directly, so what this changes reaches every test file and every child
 * process a test starts with the default environment. See tests/setup/run-isolation.js for why.
 */
const iso = require('./run-isolation');

// The same argv test as jest.config.js :: runningIntegration: the integration rails pass a testMatch naming
// *.integration.test.js.
const runningIntegration = process.argv.some((a) => a.includes('integration.test.js'));

module.exports = async function globalSetup() {
  iso.scrubGitEnv(process.env);
  iso.pruneStaleRunScratch();
  process.env[iso.RUN_DIR_ENV] = iso.createRunScratch();
  // Unit runs: no CLI child a test starts may run npm into a real engine folder
  // (src/utils/engine-prepare.js :: preparationDisabled). Integration runs keep it on: their canary runs npm.
  if (!runningIntegration) { process.env.AMICUS_ENGINE_PREPARE = '0'; }
};
