'use strict';

/**
 * Plain-node child for tests/session-index-relative.test.js (B-IO-1). Runs ONE step of the
 * two-cwd scenario in the OS cwd the parent chose, with the config dir from AMICUS_CONFIG_DIR:
 *   record <project>  -> session-index.js :: recordSession('live-task', <project>)
 *   prune             -> list the stale rows, prune them, print {listed, removed} as JSON
 */
const path = require('path');

const utils = path.join(__dirname, '..', '..', 'src', 'utils');
const [mode, arg] = process.argv.slice(2);

if (mode === 'record') {
  require(path.join(utils, 'session-index')).recordSession('live-task', arg);
} else if (mode === 'prune') {
  const prune = require(path.join(utils, 'session-index-prune'));
  const listed = prune.listStaleSessionIndexEntries();
  const removed = prune.pruneStaleSessionIndexEntries(listed.staleTaskIds);
  process.stdout.write(JSON.stringify({ listed, removed }));
} else {
  process.stderr.write(`unknown mode: ${mode}\n`);
  process.exit(2);
}
