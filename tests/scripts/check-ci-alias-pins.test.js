// tests/scripts/check-ci-alias-pins.test.js
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  parsePin, compareVersions, newestSibling, auditPins,
  validateHolds, loadHolds, formatReport, exitCodeFor,
} = require('../../scripts/check-ci-alias-pins');

// Why this gate exists at all: `amicus models --check` compares a curated
// FAMILY entry against whatever its idPattern resolves to live. The bench
// aliases (glm/qwen/kimi) are flat CARDLESS entries with NO pattern, so all
// that audit can ask is whether the pinned id still EXISTS — and it does,
// which is how `glm` sat pinned at 5.1 while 5.2 and 5.3 both shipped and
// every gate stayed green. These cases are drawn from that real catalog.
const CATALOG = [
  'openrouter/z-ai/glm-4.7', 'openrouter/z-ai/glm-5', 'openrouter/z-ai/glm-5-turbo',
  'openrouter/z-ai/glm-5.1', 'openrouter/z-ai/glm-5.2', 'openrouter/z-ai/glm-5.2:free',
  'openrouter/z-ai/glm-5.3', 'openrouter/z-ai/glm-4.5v', 'openrouter/z-ai/glm-5v-turbo',
  'openrouter/~z-ai/glm-latest',
  'openrouter/qwen/qwen3.7-max', 'openrouter/qwen/qwen3.8-max', 'openrouter/qwen/qwen3.8-27b',
  'openrouter/moonshotai/kimi-k2.6', 'openrouter/moonshotai/kimi-k3',
  'openrouter/moonshotai/kimi-k2.7-code', 'openrouter/moonshotai/kimi-k2-thinking',
  'openrouter/deepseek/deepseek-v4-pro', 'openrouter/deepseek/deepseek-v4-pro-0813',
  'openrouter/deepseek/deepseek-v4-flash',
  'openrouter/openai/gpt-5.6-terra', 'openrouter/openai/gpt-5.6-terra-pro',
  'openrouter/openai/gpt-5.6-sol',
];

describe('check-ci-alias-pins', () => {
  describe('parsePin', () => {
    test('splits vendor / prefix / version / suffix', () => {
      expect(parsePin('openrouter/z-ai/glm-5.3')).toEqual({
        vendor: 'openrouter/z-ai', prefix: 'glm-', version: [5, 3], suffix: '',
      });
      // The version is embedded in the stem here, not after a dash.
      expect(parsePin('openrouter/qwen/qwen3.8-max')).toEqual({
        vendor: 'openrouter/qwen', prefix: 'qwen', version: [3, 8], suffix: '-max',
      });
    });

    test('rejects floating pointers and unversioned ids', () => {
      // `~vendor/x-latest` names no concrete release — see the map's comment.
      expect(parsePin('openrouter/~z-ai/glm-latest')).toBeNull();
      expect(parsePin('openrouter/some/model')).toBeNull();
      expect(parsePin(null)).toBeNull();
    });
  });

  describe('compareVersions', () => {
    test('orders by numeric segment, not lexically', () => {
      // The whole point: '5.10' must beat '5.9', which string compare reverses.
      expect(compareVersions([5, 10], [5, 9])).toBeGreaterThan(0);
      expect(compareVersions([5, 3], [5, 3])).toBe(0);
      expect(compareVersions([5], [5, 1])).toBeLessThan(0);
    });
  });

  describe('newestSibling', () => {
    test('finds the newer release the existing audit cannot see', () => {
      expect(newestSibling('openrouter/z-ai/glm-5.1', CATALOG))
        .toBe('openrouter/z-ai/glm-5.3');
      expect(newestSibling('openrouter/moonshotai/kimi-k2.6', CATALOG))
        .toBe('openrouter/moonshotai/kimi-k3');
      expect(newestSibling('openrouter/qwen/qwen3.7-max', CATALOG))
        .toBe('openrouter/qwen/qwen3.8-max');
    });

    test('is silent on a current pin', () => {
      for (const id of ['openrouter/z-ai/glm-5.3', 'openrouter/qwen/qwen3.8-max',
        'openrouter/moonshotai/kimi-k3', 'openrouter/deepseek/deepseek-v4-pro',
        'openrouter/openai/gpt-5.6-terra']) {
        expect(newestSibling(id, CATALOG)).toBeNull();
      }
    });

    // Council finding D3: a blanket `:` skip meant a pin that is ITSELF a
    // billing variant could never find its own sibling and went unwatched.
    // Suffix equality already keeps the variant lines apart, so the skip was
    // redundant AND blinding.
    test('a billing-variant pin still finds its own variant sibling', () => {
      const variants = CATALOG.concat([
        'openrouter/z-ai/glm-5.3:free', 'openrouter/z-ai/glm-5.1:batch',
      ]);
      expect(newestSibling('openrouter/z-ai/glm-5.2:free', variants))
        .toBe('openrouter/z-ai/glm-5.3:free');
      // ...and a plain pin is still never bumped onto a variant.
      expect(newestSibling('openrouter/z-ai/glm-5.1', variants))
        .toBe('openrouter/z-ai/glm-5.3');
    });

    test('never crosses a tier or variant line', () => {
      // Each of these would be a WRONG bump: -turbo/-code/-thinking/-27b are
      // different products, `-pro-0813` is a dated snapshot, `sol` is another
      // price tier, and `:free` is a billing variant of the same release.
      const glm = newestSibling('openrouter/z-ai/glm-5.1', CATALOG);
      expect(glm).not.toContain('turbo');
      expect(glm).not.toContain(':');
      expect(newestSibling('openrouter/openai/gpt-5.6-terra', CATALOG)).toBeNull();
      expect(newestSibling('openrouter/deepseek/deepseek-v4-pro', CATALOG)).toBeNull();
      expect(newestSibling('openrouter/qwen/qwen3.8-max', CATALOG)).toBeNull();
    });
  });

  describe('auditPins', () => {
    test('reports drift and delisting separately', () => {
      const { drift, missing } = auditPins({
        glm: 'openrouter/z-ai/glm-5.1',
        kimi: 'openrouter/moonshotai/kimi-k3',
        gone: 'openrouter/z-ai/glm-9.9',
      }, CATALOG);
      expect(drift).toEqual([{
        alias: 'glm', pinned: 'openrouter/z-ai/glm-5.1', newer: 'openrouter/z-ai/glm-5.3',
      }]);
      expect(missing).toEqual([{ alias: 'gone', pinned: 'openrouter/z-ai/glm-9.9' }]);
    });

    test('the shipped map is clean against its own catalog snapshot', () => {
      const map = require('../../.github/amicus-ci-aliases.json');
      const { drift, missing } = auditPins(map.aliases, CATALOG.concat(
        Object.values(map.aliases)));
      expect(missing).toEqual([]);
      expect(drift).toEqual([]);
    });
  });

  // A pin kept on purpose (owner ruling, #318: glm stays at 5.3 because 5.4 costs
  // several times more). Without a hold the weekly job is red forever over a
  // decision already made; with one, the decision is printed every week instead.
  describe('holds', () => {
    const WITH_54 = CATALOG.concat(['openrouter/z-ai/glm-5.4']);
    const HOLD = {
      alias: 'glm',
      pinned: 'openrouter/z-ai/glm-5.3',
      declined: 'openrouter/z-ai/glm-5.4',
      reason: '5.4 costs several times more',
    };

    test('a hold naming the pin and the sibling it declines turns that drift into held', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.3' }, WITH_54, [HOLD]);
      expect(report.drift).toEqual([]);
      expect(report.held).toEqual([{
        alias: 'glm', pinned: 'openrouter/z-ai/glm-5.3',
        declined: 'openrouter/z-ai/glm-5.4', reason: '5.4 costs several times more',
      }]);
      expect(report.unusedHolds).toEqual([]);
    });

    test('a release newer than the declined one is drift again, and the hold is unused', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.3' },
        WITH_54.concat(['openrouter/z-ai/glm-5.5']), [HOLD]);
      expect(report.drift).toEqual([{
        alias: 'glm', pinned: 'openrouter/z-ai/glm-5.3', newer: 'openrouter/z-ai/glm-5.5',
      }]);
      expect(report.held).toEqual([]);
      expect(report.unusedHolds).toEqual([HOLD]);
    });

    test('a hold whose pin has since moved is reported unused', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.4' }, WITH_54, [HOLD]);
      expect(report.drift).toEqual([]);
      expect(report.held).toEqual([]);
      expect(report.unusedHolds).toEqual([HOLD]);
    });

    test('a hold for an alias the map no longer has is reported unused', () => {
      const report = auditPins({ kimi: 'openrouter/moonshotai/kimi-k3' }, WITH_54, [HOLD]);
      expect(report.unusedHolds).toEqual([HOLD]);
    });

    test('without holds the report carries empty held and unusedHolds lists', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.3' }, WITH_54);
      expect(report.drift).toHaveLength(1);
      expect(report.held).toEqual([]);
      expect(report.unusedHolds).toEqual([]);
    });

    test('validateHolds accepts a well-formed list, with or without a decided date', () => {
      expect(validateHolds([HOLD, { ...HOLD, alias: 'qwen', decided: '2026-12-11' }])).toEqual([]);
    });

    test('validateHolds names every malformed entry instead of ignoring it', () => {
      const errors = validateHolds([
        { ...HOLD, reason: '' },
        { alias: 'glm', pinned: 'openrouter/z-ai/glm-5.3', reason: 'x' },
        { ...HOLD, declind: 'openrouter/z-ai/glm-5.4' },
        'glm',
      ]);
      expect(errors).toHaveLength(4);
      expect(errors[0]).toMatch(/holds\[0\].*reason/);
      expect(errors[1]).toMatch(/holds\[1\].*declined/);
      expect(errors[2]).toMatch(/holds\[2\].*declind/);
      expect(errors[3]).toMatch(/holds\[3\]/);
      expect(validateHolds({ glm: HOLD })).toEqual([expect.stringMatching(/array/)]);
    });

    describe('loadHolds', () => {
      let dir;
      beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alias-holds-')); });
      afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
      const write = (body) => {
        const p = path.join(dir, 'holds.json');
        fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
        return p;
      };

      test('an absent file means no holds', () => {
        expect(loadHolds(path.join(dir, 'none.json'))).toEqual([]);
      });

      test('returns the holds of a valid file', () => {
        expect(loadHolds(write({ $comment: ['x'], holds: [HOLD] }))).toEqual([HOLD]);
      });

      test('throws on a file that is not JSON, and on one with malformed holds', () => {
        expect(() => loadHolds(write('{ nope'))).toThrow(/not valid JSON/);
        expect(() => loadHolds(write({ holds: [{ alias: 'glm' }] }))).toThrow(/holds\[0\]/);
        expect(() => loadHolds(write({ hold: [HOLD] }))).toThrow(/no holds array/);
      });
    });

    test('formatReport prints each held pin with what it declines and why', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.3' }, WITH_54, [HOLD]);
      expect(formatReport(report, 1)).toEqual([
        'HELD: glm -> openrouter/z-ai/glm-5.3  (declined: openrouter/z-ai/glm-5.4; 5.4 costs several times more)',
        'No CI alias pin needs a bump: 0 current, 1 held on purpose.',
      ]);
    });

    test('formatReport names an unused hold so it gets removed', () => {
      const report = auditPins({ glm: 'openrouter/z-ai/glm-5.4' }, WITH_54, [HOLD]);
      expect(formatReport(report, 1)).toEqual([
        'UNUSED HOLD: glm -> openrouter/z-ai/glm-5.3 declining openrouter/z-ai/glm-5.4 no longer matches the map or the catalog; remove it from .github/amicus-ci-alias-holds.json',
      ]);
    });

    test('formatReport keeps the all-current line when nothing is held', () => {
      expect(formatReport(auditPins({ glm: 'openrouter/z-ai/glm-5.3' }, CATALOG), 1))
        .toEqual(['All 1 CI alias pins are current.']);
    });

    test('exitCodeFor fails on drift, delisting or an unused hold, and passes on held pins', () => {
      const empty = { drift: [], missing: [], held: [], unusedHolds: [] };
      expect(exitCodeFor(empty)).toBe(0);
      expect(exitCodeFor({ ...empty, held: [HOLD] })).toBe(0);
      expect(exitCodeFor({ ...empty, drift: [{}] })).toBe(1);
      expect(exitCodeFor({ ...empty, missing: [{}] })).toBe(1);
      expect(exitCodeFor({ ...empty, unusedHolds: [HOLD] })).toBe(1);
    });

    test('the shipped holds file is valid, and every hold in it is in use', () => {
      const map = require('../../.github/amicus-ci-aliases.json');
      const holdsPath = path.resolve(__dirname, '..', '..', '.github', 'amicus-ci-alias-holds.json');
      // loadHolds treats an absent file as "no holds", which would pass the
      // assertions below vacuously; the file is shipped, so require it.
      expect(fs.existsSync(holdsPath)).toBe(true);
      const holds = loadHolds(holdsPath);
      // Owner ruling 2026-12-11 on issue 318: glm stays at 5.3. Remove this line
      // together with the hold when that ruling changes.
      expect(holds.map((h) => `${h.alias} ${h.pinned} ${h.declined}`))
        .toContain('glm openrouter/z-ai/glm-5.3 openrouter/z-ai/glm-5.4');
      const snapshot = CATALOG.concat(Object.values(map.aliases), holds.map((h) => h.declined));
      const report = auditPins(map.aliases, snapshot, holds);
      expect(report.unusedHolds).toEqual([]);
      expect(report.drift).toEqual([]);
      expect(report.held).toHaveLength(holds.length);
    });
  });
});
