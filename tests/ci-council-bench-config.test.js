// tests/ci-council-bench-config.test.js
'use strict';

/**
 * v4.9.7 BENCH lane — the CI council bench's OUTPUT RESERVATION, pinned on the
 * CONFIG rather than on the code that reads it.
 *
 * WHY THIS FILE EXISTS. `.github/amicus-ci-aliases.json` is copied verbatim to
 * `$AMICUS_CONFIG_DIR/config.json` by council-review.yml's provisioning step, and
 * `config.js :: getOutputBudget` reads `outputBudget` out of it. Every gate that
 * already reads that map iterates `map.aliases` ONLY —
 * tests/scripts/council-review-workflow.test.js ('every pin in the map is a
 * fully-qualified, non-floating model id' / 'the default bench and chair are all
 * covered by the map'), tests/alias-shadow.test.js and scripts/check-ci-alias-pins.js
 * — and the workflow's own `validate-map.js` heredoc does too. A sibling top-level
 * key is invisible to all four, so nothing today would notice if `outputBudget`
 * were deleted, stringified, zeroed or raised past the engine's ceiling.
 *
 * WHAT THE NUMBER IS. Without the key the engine's own 32000 default governs every
 * leg of a run (one shared engine serves Stage 1, its ordinary retry, Stage 2 and the
 * chair alike; since #309 a Stage-1 seat that dies OUTPUT_LENGTH is relaunched once on
 * an engine of its own that asks for DOUBLE the number), and 4 of the 6 seats lost across the FIVE paid v4.9.6 council runs died
 * against it with `finish: 'length'` and 0–651 usable output tokens.
 *
 * ⚠️ THE BOUND IS MEASURED ON THE CHAIR'S ROW — NOT PROVEN TO BE THE CHAIR'S ALONE.
 * 65536 is the lowest COLD engine ceiling MEASURED on this bench, measured on the
 * chair's row (`google/gemini-3.1-pro-preview`): the flag at 100000 arrives there as
 * `max_tokens 65536` (opencode-ai 1.18.15, bare `{}` descriptors, 2026-09-09; 4 of 4
 * reads, one probe case per process). The deepseek seat
 * (`deepseek/deepseek-v4.1-flash-1017`) does not bind it cold: measured 2026-12-10
 * (opencode-ai 1.18.15, bare `{}`, 6 of 6 reads cold), the flag at 100000 arrived as
 * `max_tokens` 100000 in every read. Until 2026-12-10
 * the deepseek seat (`deepseek/deepseek-v4-flash-0731`) bound it too: it shared 65536
 * with the chair on every COLD read (4 of 5, 2026-09-09). WARM, measured 2026-12-15
 * (opencode-ai 1.18.15, bare `{}`, keyless, one read per row; CI runs on the warm list
 * since council-review.yml's "Warm the engine's price list" step): the flag at 100000
 * reached the wire as 65536 on the chair and on gemini-hydrogen
 * (`google/gemini-4-hydrogen`, on the default bench), and as 100000 on gpt, glm and
 * deepseek; at 64000 every row sent 64000, cold and warm. Re-measured on opencode-ai
 * 1.19.6, the engine amicus 4.23.0 ships (2026-12-15, the same rows, flags and states, one
 * read each): the chair sent 65536 cold and warm and gemini-hydrogen 65536 warm; cold,
 * 1.19.6's bundled list knows the four seats' rows, so they sent 100000; at 64000 every row
 * sent 64000 in both states. So 65536 binds in both states, on both engines;
 * do not raise the bound because the chair moved. 2026-12-17: minimax (`minimax/minimax-m4`)
 * took gemini-hydrogen's seat; 100000 reaches it unchanged (probe row D42, opencode-ai
 * 1.19.6), so raising past 65536 needs a fresh measurement of the chair's row, cold and warm.
 *
 * A STATIC bound on purpose: a runner never writes `model-catalog.json`, so a test
 * that consulted a catalog would prove something CI never sees.
 */

const fs = require('fs');
const path = require('path');

const MAP_PATH = path.join(__dirname, '..', '.github', 'amicus-ci-aliases.json');
const WF_PATH = path.join(__dirname, '..', '.github', 'workflows', 'council-review.yml');

/**
 * The lowest COLD engine ceiling MEASURED on the CI bench, measured on the chair's
 * row (see the file docblock). Written here as a literal rather than derived, because the
 * thing being pinned is a MEASUREMENT, not a computation.
 */
const COLD_CEILING = 65536;

describe('CI council bench config (.github/amicus-ci-aliases.json)', () => {
  const map = () => JSON.parse(fs.readFileSync(MAP_PATH, 'utf-8'));

  test('declares an outputBudget as a SIBLING of aliases, where loadConfig can see it', () => {
    const m = map();
    // MUTANT "BUDGETMISSING": delete the key. Every existing map gate still
    // passes (all four read `map.aliases`), getOutputBudget() returns null, no
    // engine flag is set, and the bench silently returns to the 32000 default
    // that killed 4 of the 6 lost seats.
    expect(Object.prototype.hasOwnProperty.call(m, 'outputBudget')).toBe(true);
    // MUTANT "BUDGETNESTED": move the key inside `aliases`. loadConfig() would
    // still parse the file, getOutputBudget() would still read `undefined`, and
    // the misplacement would be invisible — while config.js :: saveConfig's alias
    // validation treats every `aliases` member as a model id.
    expect(Object.keys(m).sort()).toEqual(['$comment', 'aliases', 'outputBudget']);
    expect(m.aliases).not.toHaveProperty('outputBudget');
  });

  test('the declared budget survives amicus\'s own acceptance rule unchanged', () => {
    const { normalizeOutputBudget } = require('../src/utils/model-output-limit');
    const declared = map().outputBudget;
    // MUTANT "BUDGETSTRING": write "64000" (a numeric STRING), or 64000.7, or
    // true. normalizeOutputBudget rejects the first and third outright and FLOORS
    // the second, so the value amicus honours stops being the value the file
    // declares. Delegated to the shipped primitive rather than re-implemented, so
    // the pin cannot drift from the code that enforces it.
    expect(normalizeOutputBudget(declared)).toBe(declared);
    expect(typeof declared).toBe('number');
    expect(Number.isInteger(declared)).toBe(true);
  });

  test('the budget is at or under the lowest COLD engine ceiling on the bench', () => {
    // MUTANT "CHAIRCLAMP": raise the map to 100000. The chair is silently clamped
    // to 65536 (measured on the wire), and so is any seat whose ceiling is lower,
    // and a run stops reserving one number.
    expect(map().outputBudget).toBeLessThanOrEqual(COLD_CEILING);
  });

  test('the budget is above the engine default, so the key is not a decorative no-op', () => {
    const { ENGINE_DEFAULT_OUTPUT_TOKENS } = require('../src/utils/engine-output-flag');
    // MUTANT "BUDGETNOOP": set the map to 32000 (or lower) after a cost scare. The
    // file then LOOKS configured, the pre-flight prints a budget, and the bench
    // reserves exactly what it reserves today — or less. A budget that cannot
    // change the wire is worse than an absent one, because it reads as a fix.
    expect(map().outputBudget).toBeGreaterThan(ENGINE_DEFAULT_OUTPUT_TOKENS);
  });

  test('council-review.yml still pre-flights the budget, on the same ceiling', () => {
    const y = fs.readFileSync(WF_PATH, 'utf-8');
    // MUTANT "GUARDDROPPED": delete the budget branch from the `preflight.js`
    // heredoc. A malformed or over-ceiling budget then degrades in complete
    // silence again — the exact class the alias-shape validation was added to
    // remove, one key over.
    expect(y).toContain('cfg.getOutputBudget()');
    expect(y).toContain('::error::outputBudget ');
    // MUTANT "CEILINGDRIFT": raise the guard's own constant without re-measuring.
    // Two hand-maintained surfaces carry this number (the guard that stops a run
    // and the pin that fails a test); asserting they agree is a drift check, not
    // a read-back — neither writes the other.
    const m = /^\s*const COLD_CEILING = (\d+);\s*$/m.exec(y);
    expect(m).not.toBeNull();
    expect(Number(m[1])).toBe(COLD_CEILING);
  });
});
