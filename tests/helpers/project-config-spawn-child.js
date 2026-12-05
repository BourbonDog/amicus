'use strict';

/**
 * Plain node child (not jest: the SDK is ESM behind a dynamic import()). Puts the fake engine first
 * on PATH, optionally records the CLI trust flag the way bin/amicus.js does (PC_CHILD_CLI_FLAG=1),
 * starts the engine through the real startServer -> the real createOpencodeServer -> the fake, and
 * prints what the fake engine saw at spawn plus the handle's projectConfigTrusted.
 */
const fs = require('fs');
const path = require('path');

(async () => {
  const fixture = path.join(__dirname, '..', 'fixtures', 'fake-engine');
  process.env.PATH = fixture + path.delimiter + (process.env.PATH || '');
  if (process.platform === 'win32' && !/\.CMD(;|$)/i.test(process.env.PATHEXT || '')) {
    process.env.PATHEXT = `${process.env.PATHEXT || ''};.CMD`;
  }
  if (process.env.PC_CHILD_CLI_FLAG === '1') {
    require('../../src/utils/project-config-trust').setCliTrustFlag(true);
  }
  const { startServer } = require('../../src/opencode-client');
  const { server } = await startServer({
    _hasOpencodeBinary: () => true,
    _createClient: async () => ({}),
    timeout: 15000,
  });
  const seen = JSON.parse(fs.readFileSync(process.env.FAKE_ENGINE_OUT, 'utf8'));
  const trusted = server.projectConfigTrusted;
  await server.close();
  process.stdout.write(JSON.stringify({ ...seen, trusted }));
})().catch((err) => {
  process.stderr.write(String((err && err.stack) || err));
  process.exit(1);
});
