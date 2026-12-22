/**
 * v4.1.1 regression — the product must never warn about its OWN shipped
 * defaults.
 *
 * `amicus doctor` reported "Model aliases: 2 stale: opus, haiku" on every
 * install, and the scheduled Model Drift Check workflow ran red, because
 * `toDefaultAliases()` derived each alias's pinned id by stripping the
 * `openrouter/` prefix instead of routing through `directFormFor()`. That
 * emitted OpenRouter's DOT ids for Anthropic (`anthropic/claude-opus-4.8`) —
 * ids the direct API never serves — and fabricated a bare direct id for
 * OpenRouter-only `fable`. No user config was involved: the warning came
 * from shipped data alone.
 *
 * The hardcoded Anthropic floor (`model-fetcher.ANTHROPIC_MODELS`) is the one
 * namespace every user's catalog always contains — keyless/offline users get
 * nothing else, and OpenRouter-only users still get floor rows under
 * `anthropic/`. That makes it the sharpest hermetic check that the shipped
 * defaults, the shipped curated routes, and the shipped offline truth all
 * agree. Without this guard the audit silently re-drifts on the next model
 * refresh, which is exactly how the defect reached a release.
 *
 * Deliberately in its own file: tests/utils/alias-audit.test.js installs
 * `jest.doMock` stubs for config/curated-models that survive
 * `jest.resetModules()`, so a sibling block there would assert against mock
 * data and pass vacuously.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

describe('shipped defaults never go stale against the shipped Anthropic floor', () => {
  let tempDir;
  let originalEnv;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-alias-floor-'));
    originalEnv = { ...process.env };
    // Empty config dir → collectAliasSources() sees shipped data only.
    process.env.AMICUS_CONFIG_DIR = tempDir;
    process.env.AMICUS_ENV_DIR = tempDir;
    jest.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.resetModules();
  });

  it('reports zero stale aliases against a floor-only Anthropic catalog', () => {
    const { ANTHROPIC_MODELS } = require('../../src/utils/model-fetcher');
    const { collectAliasSources, findStaleAliases } = require('../../src/utils/alias-audit');
    // As rows of a live fetch: the audit takes no absence from rows tagged
    // `authoritative: false` (what model-fetcher hands back with no key), so
    // with that tag this test would pass whatever the shipped ids are.
    const sources = collectAliasSources();
    expect(findStaleAliases(sources, ANTHROPIC_MODELS)).toEqual([]);
    expect(findStaleAliases(sources, ANTHROPIC_MODELS.slice(1)).map(r => r.alias)).toContain('opus'); // it can fail
  });

  it('pins every Anthropic-vendor default to its authored direct form', () => {
    const { toDefaultAliases } = require('../../src/utils/curated-models');
    const defaults = toDefaultAliases();
    // Authored direct ids, never derived: the dot forms are OpenRouter's, not
    // Anthropic's (every shipped Anthropic pair diverges since 2026-11-10).
    expect(defaults.opus).toBe('anthropic/claude-opus-5-5');
    expect(defaults.haiku).toBe('anthropic/claude-haiku-5-5');
    // fable's direct route is now AUTHORED (owner ruling R2, v4.6.3 spec §3,
    // 2026-08-05; moved to 5.1 in the D3 baseline, 2026-09-15): the direct
    // API serves claude-fable-5-2, so the pinned default routes to the
    // authored direct id, same as opus/haiku above.
    expect(defaults.fable).toBe('anthropic/claude-fable-5-2');
  });

  it('the shipped gpt-pro default never reports stale while its authored openrouter route is live (and thus never yields a retarget fix:) — the 2026-08-05 release-gate false positive', () => {
    // Direct openai namespace serves the 5.6 base tiers but NOT sol-pro
    // (today's real catalog shape); the authored openrouter route is live.
    const catalog = [
      { id: 'openai/gpt-6.1-sol' }, { id: 'openai/gpt-6.1-terra' }, { id: 'openai/gpt-6.1-luna' },
      { id: 'openrouter/openai/gpt-6.1-sol-pro' },
    ];
    const { collectAliasSources, findStaleAliases } = require('../../src/utils/alias-audit');
    const stale = findStaleAliases(collectAliasSources(), catalog);
    expect(stale.filter(r => r.alias === 'gpt-pro')).toEqual([]);
  });

  it('with NO openrouter rows in the catalog the shipped gpt-pro default is unverifiable, so it reports nothing', () => {
    // The default IS the authored openrouter route now (gatewayOnly pins have
    // no direct form), and a catalog with zero openrouter rows cannot judge an
    // openrouter id: findStaleAliases skips an unverifiable provider. A
    // catalog that DOES carry other openrouter rows but not this one reports
    // it stale: tests/utils/alias-audit-gateway-only.test.js.
    const catalog = [
      { id: 'openai/gpt-6.1-sol' }, { id: 'openai/gpt-6.1-terra' }, { id: 'openai/gpt-6.1-luna' },
    ];
    const { collectAliasSources, findStaleAliases } = require('../../src/utils/alias-audit');
    const stale = findStaleAliases(collectAliasSources(), catalog);
    expect(stale.filter(r => r.alias === 'gpt-pro')).toEqual([]);
  });
});
