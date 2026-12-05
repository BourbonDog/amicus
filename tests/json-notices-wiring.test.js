// tests/json-notices-wiring.test.js
'use strict';

/**
 * Source pins for the --json printers that no behaviour test here drives end to end (continue and
 * resume print through the same call as start, judged in tests/start-json-notices.test.js; council
 * run is also judged in tests/council-run-json-notices.test.js), and for the one place the CLI
 * records its notice (bin/amicus.js). Each line is the site's whole statement.
 */
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8');

test.each([
  ['src/sidecar/continue.js', "    console.log(JSON.stringify(require('../utils/process-notices').withProcessNotices(doc), null, 2));"],
  ['src/sidecar/resume.js', "      console.log(JSON.stringify(require('../utils/process-notices').withProcessNotices(doc), null, 2));"],
  ['src/cli-handlers-council-run.js', "      process.stdout.write(JSON.stringify(require('./utils/process-notices').withProcessNotices(run), null, 2) + '\\n');"],
  ['bin/amicus.js', "  trustCli.applyCliTrust(args, require('../src/utils/process-notices').recordingWriter((line) => process.stderr.write(line)));"],
])('%s routes its line through utils/process-notices.js', (file, line) => {
  expect(read(file).split('\n')).toContain(line);
});
