// tests/helpers/doctor-base-deps.js
'use strict';

/**
 * makeBaseDeps({ omit = [], ...overrides } = {})
 *
 * Factory for the canonical 31-key `runDoctorChecks` deps fixture, formerly
 * duplicated byte-identically across 11 doctor-family suites (~360 lines).
 * Builds a FRESH object on every call and returns it — no shared/module-level
 * state — so each consumer file owns its own instance.
 *
 * Contract (do not weaken without re-reading the 11 consumer files):
 *
 * - Fresh `jest.fn()` per call. `probeLocalProvider` must be a new mock
 *   instance every time this factory runs — cli-handlers-doctor.test.js:79
 *   asserts `allGood.probeLocalProvider` was NEVER called across the whole
 *   file's test run. A shared/module-level jest.fn() would let calls from
 *   one test bleed into that assertion for another; a factory sidesteps the
 *   whole class of bug by construction.
 *
 * - `omit` means true key ABSENCE, not `key: undefined`. Two consumers rely
 *   on this:
 *     - doctor-electron-stat-exe.test.js needs `getElectronPath` genuinely
 *       missing so realDeps()'s electron wrapper seam falls through (a
 *       present-but-undefined key does not trigger the same fall-through in
 *       a plain object spread/merge).
 *     - doctor-local-providers.test.js needs `getLocalProviders` and
 *       `probeLocalProvider` genuinely missing — not because a pinned base
 *       value would otherwise fight the per-test override (spreading
 *       `{...baseDeps, ...deps}` already lets `deps` win either way, and
 *       every call site in that file supplies both keys). The omission is
 *       preserved byte-conservatively: it matches the pre-consolidation
 *       fixture's exact shape, which this factory does not silently change.
 *     - doctor-local-providers.test.js ALSO omits `env` — a preserved
 *       divergence from that file's pre-consolidation fixture, not a reasoned
 *       pin — see its own "Preserved divergence" comment. Inert today: only
 *       doctor-base-url-check.js reads `d.env`, and that row is never asserted
 *       in that file.
 *   `omit` deletes the keys from the freshly-built object before returning
 *   it, so `Object.keys(makeBaseDeps({ omit: ['x'] }))` truly excludes `x`.
 *
 * - `overrides` spread LAST, after the omit deletions, so a caller can both
 *   omit and override in one call if ever needed (`{...base, ...overrides}`
 *   ordering, applied post-omit).
 *
 * Institutional comments below (M14, B14, B15, D8, engine-mcp, electron-mcp
 * #76, v4.6.2 PR1 env forward-pin) are transcribed verbatim from
 * cli-handlers-doctor.test.js's original `allGood` (the canonical source,
 * :6-58) — they document WHY each fixture value is pinned, not just what it
 * is, and must not be deleted on future edits to this helper.
 */
function makeBaseDeps({ omit = [], ...overrides } = {}) {
  const base = {
    nodeVersion: 'v22.12.0',
    readApiKeys: () => ({ openrouter: true, google: false, openai: false, anthropic: false, deepseek: false }),
    readApiKeyValues: () => ({ openrouter: 'sk-or-good' }),
    // `checked: true` is REQUIRED for a healthy row: the credit check refuses to
    // report "credit ok" from `warning: null` alone, because that is also what a
    // failed or skipped probe resolves (fourth council pass on PR 222).
    checkOpenRouterCredit: () => Promise.resolve({ checked: true, warning: null, isFreeTier: false, limitRemaining: 5, limit: 10, usage: 5 }),
    // #210: the key-auth check re-validates every key readApiKeyValues() reports
    // — and this fixture deliberately reports one (openrouter, above). Without
    // this pin every doctor-family suite would fall through to realDeps() and
    // fire a REAL authenticated https request against openrouter.ai using the
    // literal string 'sk-or-good'. Same M14 hazard as getLocalProviders/
    // probeLocalProvider below, one provider further out; it is also what
    // doctor-local-providers.test.js's https.get/https.request "never called"
    // assertions would catch first if this pin were ever dropped.
    validateApiKey: () => Promise.resolve({ valid: true }),
    getCwd: () => 'C:\\Users\\me\\code\\amicus',
    readProjectMarkers: () => ({ hasGit: true, hasPackageJson: true, hasClaude: false }),
    getConfigDir: () => '/cfg',
    // The empty-workdir row (utils/neutral-cwd.js) judges <config folder>/empty-workdir through this fs: a
    // plain, empty folder. Without it the row creates a real `/cfg/empty-workdir` (C:\cfg on Windows; on
    // POSIX the root refuses it and the row warns).
    fs: {
      lstatSync: () => ({ isSymbolicLink: () => false, isDirectory: () => true }),
      readdirSync: () => [],
      mkdirSync: () => { throw new Error('the model folder exists'); },
      chmodSync: () => { throw new Error('the model folder exists'); },
    },
    resolveModel: () => 'openrouter/google/gemini-3.5-flash',
    readCache: () => ({ fetchedAt: Date.now(), models: [{ id: 'openrouter/google/gemini-3.5-flash' }] }),
    collectAliasSources: () => [{ alias: 'gemini', model: 'openrouter/google/gemini-3.5-flash', source: 'defaults' }],
    findStaleAliases: () => [],
    // #218 PR 2: the output-budget row reads the stored value as-is. Pinned
    // absent (not null — null would be "set to null", a malformed value) so the
    // base fixture stays healthy regardless of the host's real config.json.
    readOutputBudgetRaw: () => undefined,
    // #238 Phase 2 follow-up: the curated-pins row's facts come from the
    // shipped-pin loader and the catalog cache above (readCache, already
    // pinned); isSourceCheckout stays false so this "pure doctor suite"
    // fixture never claims to be the source checkout.
    loadCuratedPins: () => ({ version: 1, pins: { gemini: { routes: { openrouter: 'openrouter/google/gemini-3.5-flash' }, verifiedOn: '2026-08-04' } }, retired: {}, notable: [] }),
    buildFallbackDriftReport: () => [],
    isSourceCheckout: () => false,
    // #257 r3 C2: the seat-promotion row reads the council ledger through this seam
    // (council/doctor-seat-promotion.js falls back to the real getConfigDir() ledger when it
    // is absent). Pinned empty so a "pure doctor suite" never reads the host's ledger.
    readLedgerRows: () => [],
    // B3 (council review of PR 198): deterministic no-repair fixture — the
    // 'defaults'-sourced row above would fall through to [] via the real
    // alias-audit module anyway (not 'user-config'), but pinning it explicitly
    // matches this file's "never real I/O in a pure doctor suite" convention
    // (mirrors findStaleAliases above). repairAlias is a no-op since
    // findFabricatedAliasRepairs always returns [] here — never touches the
    // real config.
    findFabricatedAliasRepairs: () => [],
    repairAlias: () => {},
    hasOpencodeBinary: () => true,
    getElectronPath: () => '/path/to/electron',
    // B14: hasAmicusRegistration (raw, unstripped read) is the PRIMARY 'mcp'
    // check signal — discoverClaudeCodeMcps can never produce { amicus: {} }
    // because it always strips the amicus entry (recursive-spawn guard).
    hasAmicusRegistration: () => true,
    discoverCoworkMcps: () => ({ amicus: {} }),
    inspectLegacyMcpEntries: () => [
      { target: 'Claude Code', status: 'absent' },
      { target: 'Claude Desktop', status: 'absent' },
    ],
    migrateLegacyMcpEntries: () => [],
    skillInstalled: () => true,
    // B15: deterministic fixture — without this the check would fall through to
    // the real config dir on whatever machine runs the suite (non-deterministic).
    listSessionIndexTmpFiles: () => [],
    // D8: same rationale, one level down — without this the metadata sweep
    // would fall through to the real cwd's .claude/amicus_sessions.
    listSessionMetadataTmpFiles: () => [],
    // R16: same rationale again — without this the stale-entry check would
    // fall through to the real config dir's sessions-index.json. Pinning
    // list alone (like B15/D8 above) is enough: 0 stale entries means
    // evaluateSessionIndexPrune never calls pruneStaleSessionIndexEntries.
    listStaleSessionIndexEntries: () => ({
      staleTaskIds: [], entryCount: 0, distinctProjectCount: 0, staleProjectCount: 0,
    }),
    // engine-mcp: deterministic scan — without it the check probes the real
    // machine's installs (non-deterministic). 'none' → the check reports ok.
    scanEngineInstalls: () => ({ installs: [], mcpLaunch: 'none' }),
    // engine self-heal (--fix): deterministic no-op unless a test overrides it.
    repairEngine: async () => ({ repaired: false }),
    // electron-mcp (#76): deterministic scan, same rationale as scanEngineInstalls.
    scanElectronInstalls: () => ({ installs: [], mcpLaunch: 'none' }),
    // M14: deterministic fixture — without this the local-providers check would
    // fall through to the real config dir (and, worse, fire a REAL probe against
    // it) on whatever machine runs this "pure" doctor suite. probeLocalProvider
    // must never be called with the empty map above.
    getLocalProviders: () => ({}),
    probeLocalProvider: jest.fn(),
    // v4.6.2 PR1: the anthropic-base-url check reads d.env (falling through to the
    // real process.env only when a caller omits it — see
    // src/utils/doctor-base-url-check.js). Pinning it empty here keeps this fixture
    // "healthy" deterministic regardless of the host/parent-process env, same
    // rationale as the M14 getLocalProviders() pin above (a dev or CI process that
    // happens to carry ANTHROPIC_BASE_URL, e.g. set by the Claude Code app itself,
    // must not turn this into a warn).
    env: {},
    // issue 364: the engine-db and opencode-config rows read real files under this home; one that does not
    // exist keeps a "pure" suite from reading the host's OpenCode config or database.
    opencodeWhere: { env: {}, home: '/no-such-home', cwd: null, configPath: '/no-such-home/config.json' },
  };

  for (const key of omit) {
    delete base[key];
  }

  return { ...base, ...overrides };
}

module.exports = { makeBaseDeps };
