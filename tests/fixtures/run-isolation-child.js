'use strict';
/**
 * Child process for tests/test-run-isolation.test.js. It runs jest's globalSetup the way jest does (in the
 * process that later starts the workers), in an environment that carries a pre-push hook's GIT_DIR, then
 * runs git with the default environment, exactly as the git-using suites do. It prints JSON on stdout.
 *
 * argv[2] = a repository of its own, argv[3] = a path to `git init --bare`.
 */
const fs = require('fs');
const { execFileSync } = require('child_process');

const RUN_DIR_ENV = 'AMICUS_HERMETIC_RUN_DIR';

(async () => {
  const [own, bare] = process.argv.slice(2);
  await require('../setup/global-setup.js')();
  const runDir = process.env[RUN_DIR_ENV];
  const runDirExisted = Boolean(runDir) && fs.existsSync(runDir);
  const gitVars = Object.keys(process.env).filter((k) => k.toUpperCase().startsWith('GIT_'));
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: own, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', bare], { cwd: own, encoding: 'utf8' });
  await require('../setup/global-teardown.js')();
  const runDirAfterTeardown = Boolean(runDir) && fs.existsSync(runDir);
  process.stdout.write(JSON.stringify({ gitDir, gitVars, runDir, runDirExisted, runDirAfterTeardown }));
})().catch((err) => {
  process.stderr.write(String((err && err.stack) || err));
  process.exit(1);
});
