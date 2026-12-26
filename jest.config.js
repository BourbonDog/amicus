// The hermetic config/keys pin (tests/setup/hermetic-config-dir.js) protects the UNIT
// suite only. The integration rails run *.integration.test.js with REAL creds (the paid
// `test:integration:live` rail) or a parent-process credential scrub (the keyless
// `test:integration` rail), and must manage their own credential env — so the pin is
// omitted when jest is invoked to run integration tests. Detected from argv, which
// carries the rails' `--testMatch=**/tests/**/*.integration.test.js` override.
// The leading dot matters: tests/mcp-discovery-integration.test.js is a unit file.
const runningIntegration = process.argv.some((a) => a.includes('.integration.test.js'));

module.exports = {
  testEnvironment: 'node',
  // Every run, unit and integration alike: drop git's own variables (a pre-push hook's GIT_DIR made the
  // suites write into the real repository) and give the run its own hermetic folder. tests/setup/run-isolation.js.
  globalSetup: '<rootDir>/tests/setup/global-setup.js',
  globalTeardown: '<rootDir>/tests/setup/global-teardown.js',
  // Pin config/keys dirs to a per-worker scratch dir so no unit test can touch the real
  // ~/.config/amicus. Unit runs only — see the runningIntegration note above.
  ...(runningIntegration ? {} : { setupFiles: ['<rootDir>/tests/setup/hermetic-config-dir.js'] }),
  // ...and fail any unit test that reached a real signal, even one production code caught (unit runs only).
  ...(runningIntegration ? {} : { setupFilesAfterEnv: ['<rootDir>/tests/setup/no-real-signal.js'] }),
  testMatch: ['**/tests/**/*.test.js'],
  testPathIgnorePatterns: [
    '/node_modules/',
    '\\.integration\\.test\\.js$',
    'worktrees',
    // Local agent scratch (git-ignored, see .gitignore) can hold whole copies of the tree.
    '/\\.superpowers/'
  ],
  // ...and keep those copies out of the module map too (same pattern, any depth). Measured
  // on jest 29.7.0: this alone also keeps them out of test collection, which covers the
  // rails that replace testPathIgnorePatterns on the command line. Jest documents this
  // option for module resolution only, so re-measure that on a jest upgrade.
  modulePathIgnorePatterns: ['/\\.superpowers/'],
  collectCoverageFrom: [
    'src/**/*.js',
    'bin/**/*.js',
    'electron/**/*.js',
    '!**/node_modules/**'
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov'],
  verbose: true
};
