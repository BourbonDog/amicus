'use strict';
/** jest globalTeardown (jest.config.js): removes this run's hermetic folder (tests/setup/run-isolation.js). */
const iso = require('./run-isolation');

module.exports = async function globalTeardown() {
  iso.removeRunScratch(process.env[iso.RUN_DIR_ENV]);
};
