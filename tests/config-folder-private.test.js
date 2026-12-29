'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFailureRecord } = require('../src/utils/engine-prepare-record');
const { upsertEnvLine } = require('../src/utils/env-raw-store');

// The council and spend records are in tests/council/task-record.test.js. Named mutant "FOLDERMODE": drop the mode in either module.
test('saving a key and recording a failed engine install create the config folder private to the user', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'config-private-'));
  const previous = process.env.AMICUS_CONFIG_DIR;
  const [a, b] = ['a', 'b'].map(n => path.join(root, n));
  process.env.AMICUS_CONFIG_DIR = a;
  const mkdir = jest.spyOn(fs, 'mkdirSync');
  try {
    writeFailureRecord({});
    upsertEnvLine(path.join(b, '.env'), 'MADE_UP_KEY', 'not-a-key');
    expect(mkdir.mock.calls).toEqual([a, b].map(dir => [dir, { recursive: true, mode: 0o700 }]));
    expect([a, b].map(dir => fs.readdirSync(dir).length)).toEqual([1, 1]);
  } finally {
    mkdir.mockRestore();
    if (previous === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = previous; }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
