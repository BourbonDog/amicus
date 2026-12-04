'use strict';

/**
 * Plain node child (the SDK is ESM behind a dynamic import() that jest cannot load). Applies the
 * exe-search guard first, as every amicus entry does; puts ENGINE_LOOKUP_PREFIX (if set) and then
 * the fake engine at the front of PATH; starts the engine through the real startServer -> the real
 * SDK -> the fake; prints what the fake engine saw at spawn.
 */
require('../../src/utils/exe-search-guard').applyExeSearchGuard();
const fs = require('fs');
const path = require('path');

(async () => {
  const fixture = path.join(__dirname, '..', 'fixtures', 'fake-engine');
  const prefix = process.env.ENGINE_LOOKUP_PREFIX ? `${process.env.ENGINE_LOOKUP_PREFIX}${path.delimiter}` : '';
  process.env.PATH = prefix + fixture + path.delimiter + (process.env.PATH || '');
  if (process.platform === 'win32' && !/\.CMD(;|$)/i.test(process.env.PATHEXT || '')) {
    process.env.PATHEXT = `${process.env.PATHEXT || ''};.CMD`;
  }
  const { startServer } = require('../../src/opencode-client');
  const { server } = await startServer({
    _hasOpencodeBinary: () => true,
    _createClient: async () => ({}),
    timeout: 15000,
  });
  const seen = JSON.parse(fs.readFileSync(process.env.FAKE_ENGINE_OUT, 'utf8'));
  await server.close();
  process.stdout.write(JSON.stringify(seen));
})().catch((err) => {
  process.stderr.write(String((err && err.stack) || err));
  process.exit(1);
});
