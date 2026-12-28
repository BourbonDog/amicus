#!/usr/bin/env node
'use strict';

/**
 * A stand-in for the opencode binary. It records the env it was SPAWNED with
 * and speaks the one line @opencode-ai/sdk's createOpencodeServer waits for,
 * then stays alive until the SDK's close() kills it (15 s at most).
 * Used by tests/opencode-client-sdk-spawn-timing.test.js to drive the REAL
 * SDK through the REAL startServer with no engine and no network.
 */
const fs = require('fs');

const out = process.env.FAKE_ENGINE_OUT;
if (out) {
  const flag = process.env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX;
  fs.writeFileSync(out, JSON.stringify({
    flag: flag === undefined ? null : flag,
    // Issue 364 step 1: the engine database variable startServer sets around the spawn (src/utils/engine-db.js).
    opencodeDb: process.env.OPENCODE_DB === undefined ? null : process.env.OPENCODE_DB,
    // Issue 377: what a local provider's key is called in here, and whether search is on.
    search: Object.fromEntries(['OPENCODE_ENABLE_PARALLEL', 'PARALLEL_API_KEY', 'EXA_API_KEY', 'AMICUS_ENGINE_PARALLEL_API_KEY'].map((n) => [n, process.env[n] === undefined ? null : process.env[n]])),
    localApiKey: (((JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || '{}').provider || {}).lab || {}).options || {}).apiKey || null,
    args: process.argv.slice(2),
    configContent: process.env.OPENCODE_CONFIG_CONTENT ? 'present' : 'absent',
    disableProjectConfig: process.env.OPENCODE_DISABLE_PROJECT_CONFIG === undefined ? null : process.env.OPENCODE_DISABLE_PROJECT_CONFIG,
    pathFirst: (process.env.PATH || '').split(require('path').delimiter)[0],
    hasProviderKey: ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'DEEPSEEK_API_KEY'].some((k) => process.env[k] !== undefined),
  }));
}
process.stdout.write('opencode server listening on http://127.0.0.1:1\n');
setTimeout(() => process.exit(0), 15000);
