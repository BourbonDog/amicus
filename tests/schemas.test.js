// tests/schemas.test.js
'use strict';

/**
 * v4.0 §7 Publishing — every emitted --json doc family has a published JSON
 * Schema (draft 2020-12) under schemas/, and every builder's REAL output must
 * validate against its schema. ajv is a devDependency ONLY (ajv/dist/2020).
 * council-run.schema.json is validated against a spec-§4 fixture until the
 * Plan-B engine lands its emitter.
 */
const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');

const SCHEMAS_DIR = path.join(__dirname, '..', 'schemas');

function compile(name) {
  const schemaPath = path.join(SCHEMAS_DIR, `${name}.schema.json`);
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8'));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  return ajv.compile(schema);
}

function expectValid(validate, doc) {
  const ok = validate(doc);
  if (!ok) {
    throw new Error(`schema validation failed:\n${JSON.stringify(validate.errors, null, 2)}\ndoc:\n${JSON.stringify(doc, null, 2)}`);
  }
  expect(ok).toBe(true);
}

describe('published result-family schemas validate real builder output (v4.0 §7)', () => {
  const {
    buildRunResult, buildWaveResult, buildCatalogDoc, buildAuditDoc,
    buildDoctorDoc, buildAbortResult,
  } = require('../src/utils/result-schema');
  const { buildErrorDoc, ERROR_CODES } = require('../src/utils/error-doc');
  const { buildSpendDoc } = require('../src/cli-handlers-spend');

  const runDoc = buildRunResult({
    taskId: 'sch-run-1',
    metadata: {
      model: 'openrouter/deepseek/deepseek-v4', agent: 'plan',
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:03:04.211Z',
      status: 'complete', opencodeSessionId: 'ses_123',
    },
    result: { completed: true, timedOut: false, aborted: false },
    summary: 'all good',
    modelInput: 'deepseek',
    sessionDir: 'C:\\x\\sch-run-1',
  });

  test('run.schema.json accepts buildRunResult output', () => {
    expectValid(compile('run'), runDoc);
  });

  // v4.5 Task 13: additive — present only when the solo session was launched via --pack.
  test('run.schema.json accepts buildRunResult output with a recorded pack', () => {
    const doc = buildRunResult({
      taskId: 'sch-run-2',
      metadata: {
        model: 'openrouter/deepseek/deepseek-v4', status: 'complete',
        pack: { name: 'quick-check', version: '1.0.0', hash: 'abc123def456', source: 'dir' },
      },
    });
    expectValid(compile('run'), doc);
  });

  // v4.7 F8 (D13): additive — present only when the solo session was launched via --tag.
  test('run.schema.json accepts buildRunResult output with a recorded tag', () => {
    const doc = buildRunResult({
      taskId: 'sch-run-2b',
      metadata: { model: 'openrouter/deepseek/deepseek-v4', status: 'complete', tag: 'sprint-42' },
    });
    expectValid(compile('run'), doc);
  });

  // #218 PR 4: additive — present only when a `variant` was sent for the leg.
  test('run.schema.json accepts buildRunResult output with a recorded variant, rejects a non-true variantUnverified', () => {
    const doc = buildRunResult({
      taskId: 'sch-run-2c',
      metadata: { model: 'openrouter/deepseek/deepseek-v4', status: 'complete', variant: 'low', variantUnverified: true },
    });
    expectValid(compile('run'), doc);
    expect(compile('run')({ ...doc, variantUnverified: 'yes' })).toBe(false);
  });

  // #251 item 1 (whole-branch review F4): `backstop` is additive and emit-when-VALID,
  // like `finish`/`variant`/`ttftMs` beside it, and this file is where an added field is
  // recorded ("Fields are only ADDED within a schemaVersion"). buildRunResult's own
  // `isBackstopRecord` gate refuses a malformed record at the emit site, so the schema is
  // the only check that can catch one in a document read back off disk or built by hand.
  test('run.schema.json accepts a recorded backstop, rejects a malformed and an over-full one', () => {
    const validate = compile('run');
    const record = { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000 };
    const doc = buildRunResult({
      taskId: 'sch-run-2d',
      metadata: { model: 'openrouter/deepseek/deepseek-v4', status: 'error', backstop: record },
    });
    expect(doc.backstop).toEqual(record);                          // the builder really carried it
    expectValid(validate, doc);
    expect(validate({ ...doc, backstop: { windowMs: 'x' } })).toBe(false);      // wrong type + missing required
    expect(validate({ ...doc, backstop: { ...record, extra: 1 } })).toBe(false); // additionalProperties: false
    // …and a leg the backstop never fired for carries no key at all, which stays valid.
    const clean = buildRunResult({ taskId: 'sch-run-2e', metadata: { model: 'm', status: 'complete' } });
    expect('backstop' in clean).toBe(false);
    expectValid(validate, clean);
  });

  // Council #269 r1 (D4, glm): the flat `properties` block above was WEAKER than the
  // producer's own predicate — it accepted `extended: true` with no `extendedToMs`,
  // `extended: false` WITH one, and a `retry-beyond-window` with no schedule. A document
  // read back off disk or hand-assembled is the only place that gap could bite, and this
  // schema is that reader's whole contract, so the four `oneOf` arms now mirror
  // `isBackstopRecord`. The ONE rule they cannot express is the inequality
  // `extendedToMs > windowMs` (no `$data` in draft 2020-12) — the description says so.
  test('run.schema.json backstop mirrors isBackstopRecord: the four arms, and every record the producer builds', () => {
    const validate = compile('run');
    const { decideBackstopExtension, isBackstopRecord } = require('../src/utils/no-output-backstop');
    const { probeUnknown } = require('../src/utils/session-status');
    const doc = buildRunResult({ taskId: 'sch-run-2f', metadata: { model: 'm', status: 'error' } });
    const withRecord = (backstop) => validate({ ...doc, backstop });

    // The shapes the predicate rejects, which the flat block used to accept.
    expect(withRecord({ windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true })).toBe(false);
    expect(withRecord({ windowMs: 480000, firedAtMs: 480722, status: 'idle', extended: false, extendedToMs: 912000 })).toBe(false);
    expect(withRecord({ windowMs: 480000, firedAtMs: 480722, status: 'retry', extended: false, why: 'retry-beyond-window' })).toBe(false);
    expect(withRecord({ windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: false, why: 'at-cap', retryNextIso: '2026-09-18T12:34:56.000Z' })).toBe(false);
    // …and an extended record never carries a `why`, exactly as the predicate says.
    expect(withRecord({ windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000, why: 'at-cap' })).toBe(false);

    // Every record the PRODUCER builds validates — one per row of spec §3, plus the
    // `elapsed` rewrite the poll loop performs when `extend()` refuses (#269 r1 C1/D1).
    const base = { windowMs: 480000, firedAtMs: 480722, legTimeoutMs: 960000, clockStartedAt: 1000000 };
    const records = [
      decideBackstopExtension({ ...base, status: { type: 'busy' } }).record,
      decideBackstopExtension({ ...base, status: { type: 'retry', attempt: 2, message: '429', next: 1911999 } }).record,
      decideBackstopExtension({ ...base, status: { type: 'retry', attempt: 3, message: '503', next: 1912001 } }).record,
      decideBackstopExtension({ ...base, windowMs: 912000, firedAtMs: 913904, status: { type: 'busy' } }).record,
      decideBackstopExtension({ ...base, status: { type: 'idle' } }).record,
      decideBackstopExtension({ ...base, status: probeUnknown('failed', 'ECONNRESET') }).record,
      { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: false, why: 'pre-send' },
      { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: false, why: 'elapsed' },
    ];
    for (const record of records) {
      expect(isBackstopRecord(record)).toBe(true);        // the producer agrees…
      expectValid(validate, { ...doc, backstop: record }); // …and so does the published schema
    }
  });

  // #257: `promoted` is additive and emit-when-TRUE, declared beside `backstop`
  // above. run.schema.json is OPEN at the top level (no additionalProperties:
  // false), so an ajv pass alone proves nothing about a new key — the shape is
  // pinned structurally AND shown to be enforced when the key is present, the
  // same pairing the v4.9 W5.3 `intent` tests use further down this file.
  test('run.schema.json accepts a recorded promoted: true, rejects promoted: false / "true"', () => {
    const validate = compile('run');
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, 'run.schema.json'), 'utf-8'));
    expect(schema.properties.promoted).toMatchObject({ type: 'boolean', enum: [true] });
    expect(schema.required).not.toContain('promoted');

    const doc = buildRunResult({
      taskId: 'sch-run-2g',
      metadata: { model: 'openrouter/deepseek/deepseek-v4', status: 'complete', promoted: true },
      result: { completed: true }, summary: 'the model deliberated',
    });
    expect(doc.promoted).toBe(true);        // the builder really carried it
    expectValid(validate, doc);
    // Emit-when-true is the producer's rule; the schema enforces it for a document
    // read back off disk or assembled by hand, where the builder's gate cannot.
    expect(validate({ ...doc, promoted: false })).toBe(false);
    expect(validate({ ...doc, promoted: 'true' })).toBe(false);
    expect(validate({ ...doc, promoted: 1 })).toBe(false);
    // …and a leg whose output was the model's answer carries no key at all.
    const clean = buildRunResult({ taskId: 'sch-run-2h', metadata: { model: 'm', status: 'complete' } });
    expect('promoted' in clean).toBe(false);
    expectValid(validate, clean);
  });

  test('wave.schema.json accepts buildWaveResult output', () => {
    const doc = buildWaveResult({
      waveId: 'sch-wave-1', legs: [runDoc],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    expectValid(compile('wave'), doc);
  });

  // v4.5 Task 13: additive — present only when the wave was launched via --pack.
  test('wave.schema.json accepts buildWaveResult output with a recorded pack', () => {
    const doc = buildWaveResult({
      waveId: 'sch-wave-2', legs: [runDoc],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      pack: { name: 'fanout-review', version: '1.0.0', hash: 'abc123def456', source: 'dir' },
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    expectValid(compile('wave'), doc);
  });

  // v4.5 final-review F5: wave.schema.json's pack was typed ["object","null"]
  // — the only nullable-pack schema among the three siblings (run.schema.json/
  // council-run.schema.json are both object-only) — but every emitter uses
  // the absent-not-null idiom (never emits pack:null), so the "null" branch
  // was dead. Tightened to object-only; this locks it against regression.
  test('wave.schema.json rejects an explicit pack:null (every emitter is absent-not-null, matching run/council-run siblings)', () => {
    const doc = buildWaveResult({
      waveId: 'sch-wave-3', legs: [runDoc],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    doc.pack = null; // simulates a hand-rolled/legacy doc; buildWaveResult itself never does this
    expect(compile('wave')(doc)).toBe(false);
  });

  // v4.7 F8 (D13): additive — present only when the wave was launched via --tag.
  test('wave.schema.json accepts buildWaveResult output with a recorded tag', () => {
    const doc = buildWaveResult({
      waveId: 'sch-wave-4', legs: [runDoc],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      tag: 'sprint-42',
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    expectValid(compile('wave'), doc);
  });

  // tag is a plain string (schemas.test.js:94-102 pack:null-rejection
  // precedent): never ["string","null"], so an explicit tag:null must reject
  // exactly like pack:null does above.
  test('wave.schema.json rejects an explicit tag:null (absent-not-null, same rule as pack)', () => {
    const doc = buildWaveResult({
      waveId: 'sch-wave-5', legs: [runDoc],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    doc.tag = null;
    expect(compile('wave')(doc)).toBe(false);
  });

  // #257 (council r2): a wave's legs ARE run documents, so a promoted leg reaches
  // wave.json too — but `legs.items` was the bare `{ "type": "object" }`, which
  // left "does the wave schema close its legs?" an open question the review asked
  // twice. It declares `promoted` now, on the same emit-when-true terms as
  // run.schema.json, and the leg object stays OPEN (no additionalProperties:
  // false): declaring one key must not turn a leg into a closed shape, or every
  // other field run.schema.json declares would start failing the wave.
  test('wave.schema.json declares promoted on its legs: true validates, false / "true" reject, and the leg object stays OPEN', () => {
    const validate = compile('wave');
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, 'wave.schema.json'), 'utf-8'));
    expect(schema.properties.legs.items.properties.promoted).toMatchObject({ type: 'boolean', enum: [true] });
    expect(schema.properties.legs.items.additionalProperties).toBeUndefined();
    expect(schema.properties.legs.items.required).toBeUndefined();

    const withLeg = leg => buildWaveResult({
      waveId: 'sch-wave-6', legs: [leg],
      promptMeta: { source: 'file', file: 'briefing.md', chars: 42 },
      createdAt: '2026-07-19T10:00:00.000Z', completedAt: '2026-07-19T10:05:00.000Z',
    });
    expectValid(validate, withLeg({ ...runDoc, promoted: true }));
    expect(validate(withLeg({ ...runDoc, promoted: false }))).toBe(false);
    expect(validate(withLeg({ ...runDoc, promoted: 'true' }))).toBe(false);
    expect(validate(withLeg({ ...runDoc, promoted: 1 }))).toBe(false);
    // A leg carrying arbitrary additive keys still validates — the object is open.
    expectValid(validate, withLeg({ ...runDoc, promoted: true, backstop: { status: 'idle' }, somethingNew: [1, 2] }));
    // …and a wave whose leg was never promoted carries no key at all.
    expect('promoted' in runDoc).toBe(false);
    expectValid(validate, withLeg(runDoc));
  });

  // Issue 379. Named mutant "WAVESOURCESUNDECLARED": delete the wave schema's `sources` block; reddens this test.
  test('run and wave schemas declare a leg\'s sources, and reject a malformed one', () => {
    const { buildRunResult } = require('../src/utils/result-schema');
    const sources = {
      searches: { ok: 1, failed: 0 },
      pages: [{ url: 'https://a.org/x', status: 'opened', chars: 0, type: 'text/html' }, { url: 'https://a.org/l', status: 'opened', truncated: true },
        { url: 'https://a.org/y', status: 'failed', code: 404 }],
      cited: ['opened', 'failed', 'search', 'elsewhere', 'none'].map((seen, i) => ({ url: `https://a.org/${i}`, seen })),
    };
    const doc = buildRunResult({ taskId: 't1', metadata: { model: 'x/y', status: 'complete', sources }, summary: 's', waveId: 'w1' });
    expect(doc.sources).toEqual(sources);
    const run = compile('run');
    const wave = compile('wave');
    const waveOf = (leg) => ({ ...buildWaveResult({ waveId: 'w1', legs: [doc] }), legs: [leg] });
    expectValid(run, doc);
    expectValid(wave, waveOf(doc));
    // Issue 377: how many of the failed searches were refused for too many requests; absent when none was.
    const limited = (n) => ({ ...sources, searches: { ok: 1, failed: 2, limited: n } });
    expectValid(run, { ...doc, sources: limited(1) });
    expectValid(wave, waveOf({ ...doc, sources: limited(1) }));
    for (const bad of [limited(0), limited('1'), 'x', { ...sources, searches: 4 }, { ...sources, pages: [{ url: 'https://a.org/x' }] }, { ...sources, cited: [{ url: 'https://a.org/x', seen: 'maybe' }] }]) {
      expect(run({ ...doc, sources: bad })).toBe(false);
      expect(wave(waveOf({ ...doc, sources: bad }))).toBe(false);
    }
  });

  // Issue 377, the page reader's marks. All four schemas that describe a page row declare them.
  test('a page\'s reader and a record\'s reader refusals are declared, and a wrong one is rejected', () => {
    const load = (n) => require(`../schemas/${n}.schema.json`);
    const blocks = [load('run').properties.sources, load('wave').properties.legs.items.properties.sources,
      load('council-run').properties.sources.items, load('council-verdict').properties.sources.items];
    for (const block of blocks) {
      const validate = new Ajv2020({ strict: false }).compile(block);
      const doc = { seat: 's', searches: { ok: 0, failed: 0 }, pages: [{ url: 'https://a.org/x', status: 'opened', by: 'firecrawl' }], cited: [], readerLimited: { parallel: 1 } };
      expectValid(validate, doc);
      expect(validate({ ...doc, pages: [{ ...doc.pages[0], by: 'tavily' }] })).toBe(false);
      const failed = { url: 'https://a.org/x', status: 'failed', code: 404, tried: true };
      expectValid(validate, { ...doc, pages: [failed] });
      expect(validate({ ...doc, pages: [{ ...failed, tried: false }] })).toBe(false);
      for (const readerLimited of [{ parallel: 0 }, { tavily: 1 }, {}]) { expect(validate({ ...doc, readerLimited })).toBe(false); }
    }
  });

  test('abort.schema.json accepts buildAbortResult output', () => {
    expectValid(compile('abort'), buildAbortResult({ scope: 'session', taskId: 't1', aborted: ['t1'] }));
    expectValid(compile('abort'), buildAbortResult({ scope: 'all', taskId: null, aborted: [] }));
    expectValid(compile('abort'), buildAbortResult({ scope: 'council-run', taskId: 'c1', aborted: ['c1'] }));
  });

  test('error.schema.json accepts buildErrorDoc output', () => {
    expectValid(compile('error'), buildErrorDoc({ code: ERROR_CODES.BAD_ARGS, message: 'bad flag' }));
    expectValid(compile('error'), buildErrorDoc({
      code: ERROR_CODES.MISSING_KEY, message: 'no key', hint: 'amicus key openai <key>', command: 'start',
    }));
  });

  // Finding 2 regression guard: data-driven over the EXPORTED ERROR_CODES object
  // (not a hardcoded list) so a future code added to error-doc.js without a
  // matching schema enum entry fails this test immediately, the way
  // COUNCIL_QUORUM/COST_EXCEEDED/COUNCIL_CLAUDE_REVIEW_INVALID silently didn't.
  test('every ERROR_CODES value round-trips through buildErrorDoc and validates', () => {
    const validate = compile('error');
    for (const code of Object.values(ERROR_CODES)) {
      expectValid(validate, buildErrorDoc({ code, message: `test message for ${code}` }));
    }
  });

  test('spend.schema.json accepts buildSpendDoc output', () => {
    const total = { amount: 1.23, sourceMix: { reported: 1, estimated: 0, unknown: 0 } };
    const doc = buildSpendDoc({
      total,
      byModel: [{ model: 'openai/gpt-5.5', amount: 1.23, sourceMix: { reported: 1, estimated: 0, unknown: 0 } }],
      windowDays: 30,
      credit: null,
    });
    expectValid(compile('spend'), doc);
  });

  test('model-catalog.schema.json accepts buildCatalogDoc output', () => {
    const doc = buildCatalogDoc({ models: [{ id: 'openai/gpt-5.5' }], fetchedAt: 1752900000000, refreshed: true, search: null });
    expectValid(compile('model-catalog'), doc);
  });

  test('alias-audit.schema.json accepts buildAuditDoc output', () => {
    const doc = buildAuditDoc({
      stale: [{ alias: 'gpt', model: 'openai/gpt-4o', source: 'default', suggestions: ['openai/gpt-5.5'] }],
      catalogAvailable: true,
    });
    expectValid(compile('alias-audit'), doc);
  });

  test('doctor.schema.json accepts buildDoctorDoc output', () => {
    const doc = buildDoctorDoc({
      version: '4.0.0', timestamp: '2026-07-19T10:00:00.000Z',
      checks: [{ id: 'keys', name: 'API keys', status: 'ok', message: 'found', hint: null }],
    });
    expectValid(compile('doctor'), doc);
  });
});

describe('published council-family schemas validate real builder output (v4.0 §7)', () => {
  const avInput = require('./council/fixtures/av-receiver-input');
  const { tally } = require('../src/council/tally');
  const { buildVerdict } = require('../src/council/verdict');
  const { buildStatsDoc } = require('../src/council/ledger');
  const { validateFindings, buildValidateDoc } = require('../src/council/findings');

  const record = tally(avInput);

  test('council-tally.schema.json accepts tally() output', () => {
    expectValid(compile('council-tally'), record);
  });

  // #257: a runStats row carries `promoted` verbatim from the leg document, beside
  // `ttftMs`. That row has no `additionalProperties: false` (it never did), so ajv
  // accepted the key before it was declared — the declaration is pinned
  // structurally, and enforcement is shown on the values the producer never writes.
  test('council-tally.schema.json accepts a runStats row carrying promoted: true, rejects false / "true"', () => {
    const validate = compile('council-tally');
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, 'council-tally.schema.json'), 'utf-8'));
    expect(schema.properties.runStats.items.properties.promoted).toMatchObject({ type: 'boolean', enum: [true] });

    const withPromoted = (value) => ({
      ...record,
      runStats: record.runStats.map((row, i) => (i === 0 ? { ...row, promoted: value } : row)),
    });
    expectValid(validate, withPromoted(true));
    expect(validate(withPromoted(false))).toBe(false);
    expect(validate(withPromoted('true'))).toBe(false);
    expectValid(validate, record); // …and a run with no promoted leg is untouched
  });

  // #257 R-X45 (fix round 1): `rescued` is declared beside `promoted` on the same
  // runStats row, because it travels with it — tally.js's allowlist carries both,
  // and buildVerdict copies the array verbatim. Same pairing as the test above:
  // the declaration is pinned structurally AND enforcement is shown on the values
  // the producer never writes (the row has no `additionalProperties: false`, so an
  // ajv pass alone would prove nothing about a newly declared key).
  test('council-tally.schema.json declares rescued beside promoted, rejects false / "true"', () => {
    const validate = compile('council-tally');
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, 'council-tally.schema.json'), 'utf-8'));
    expect(schema.properties.runStats.items.properties.rescued).toMatchObject({ type: 'boolean', enum: [true] });

    const withRescued = (value) => ({
      ...record,
      runStats: record.runStats.map((row, i) => (i === 0 ? { ...row, promoted: true, rescued: value } : row)),
    });
    expectValid(validate, withRescued(true));
    expect(validate(withRescued(false))).toBe(false);
    expect(validate(withRescued('true'))).toBe(false);
    expect(validate(withRescued(1))).toBe(false);
    expectValid(validate, record); // …and a run with no rescued judge is untouched
  });

  // #307: an Unchecked finding (an unverifiable vote and/or a seat's mark) validates in both documents.
  test('council-tally and council-verdict schemas accept an Unchecked finding, its basis.u, tierCounts.Unchecked and unchecked text', () => {
    const doc = tally({
      meta: avInput.meta,
      findings: [{ id: 'U1', raiser: 'A', severity: 'major', unchecked: 'the callee in x.js was not shown' }],
      rankings: [],
      adjudications: [{ findingId: 'U1', judge: 'B', verdict: 'unverifiable' }],
    });
    expect(doc.findings[0]).toMatchObject({ tier: 'Unchecked', basis: { a: 0, d: 0, n: 0, u: 1 } });
    expect(doc.tierCounts.Unchecked).toBe(1);
    expectValid(compile('council-tally'), doc);
    const verdict = buildVerdict(doc, []);
    expect(verdict.findings[0].tier).toBe('Unchecked');
    expectValid(compile('council-verdict'), verdict);
    // The optional string is typed, not merely tolerated.
    const bad = JSON.parse(JSON.stringify(doc));
    bad.findings[0].unchecked = 5;
    expect(compile('council-tally')(bad)).toBe(false);
    const badVerdict = JSON.parse(JSON.stringify(verdict));
    badVerdict.findings[0].unchecked = 5;
    expect(compile('council-verdict')(badVerdict)).toBe(false);
  });

  test('council-verdict.schema.json accepts buildVerdict output (null and set overallVerdict)', () => {
    expectValid(compile('council-verdict'), buildVerdict(record, []));
    expectValid(compile('council-verdict'), buildVerdict(record, [], { overallVerdict: 'Ship it' }));
  });

  test('council-stats.schema.json accepts buildStatsDoc output', () => {
    // v4.7 GOA-7 D10: documentation pin — the fixture rows carry `aliases`
    // and `legacy` (additive row properties) so the schema exercise actually
    // covers them, not just the pre-D10 shape.
    const doc = buildStatsDoc([{
      model: 'gpt', runs: 3, lowN: false, avgStreetCredPeersOnly: 1.4,
      lifetimeConfirmRate: 0.5, lifetimeFactErrorRate: 0, conformance: { clean: 3 },
      aliases: ['gpt'],
    }, {
      model: 'gemini', runs: 2, lowN: true, avgStreetCredPeersOnly: null,
      lifetimeConfirmRate: null, lifetimeFactErrorRate: null, conformance: { clean: 2 },
      aliases: ['gemini'], legacy: true,
    }]);
    expectValid(compile('council-stats'), doc);
    expectValid(compile('council-stats'), buildStatsDoc([]));
  });

  test('council-validate.schema.json accepts buildValidateDoc output (ok and invalid)', () => {
    const good = buildValidateDoc(validateFindings(
      'prose\n```json\n{"findings":[{"id":1,"severity":"minor","claim":"c","location":"l","rationale":"r"}]}\n```'));
    expectValid(compile('council-validate'), good);
    const bad = buildValidateDoc(validateFindings('no block here'));
    expectValid(compile('council-validate'), bad);
  });

  test('council-run.schema.json accepts the spec-§4 run.json shape (Plan-B emitter pending)', () => {
    // Hand-built fixture matching spec §4's run.json manifest. The Plan-B
    // engine's run-state writer MUST keep satisfying this schema.
    const fixture = {
      schemaVersion: 2,
      type: 'council-run',
      runId: 'council-20260719-abc123',
      status: 'complete',
      stages: [
        { name: 'stage1', status: 'complete', startedAt: '2026-07-19T10:00:00.000Z',
          completedAt: '2026-07-19T10:08:00.000Z', waveId: 'wv-1', taskIds: ['wv-1-1', 'wv-1-2'] },
        { name: 'stage2', status: 'complete', startedAt: '2026-07-19T10:08:00.000Z',
          completedAt: '2026-07-19T10:15:00.000Z', waveId: 'wv-2' },
        { name: 'chair', status: 'complete', startedAt: '2026-07-19T10:15:00.000Z',
          completedAt: '2026-07-19T10:18:00.000Z', taskIds: ['solo-chair'] }
      ],
      bench: ['gemini', 'gpt', 'mistral'],
      chair: 'deepseek',
      critic: null,
      lenses: null,
      labelMap: { 'Review A': 'gemini', 'Review B': 'gpt', 'Review C': 'mistral' },
      options: { maxCost: 2, timeoutMinutes: 10, gateway: 'auto' },
      // v4.5 Task 12 (B7/F5): additive — present only when the run was launched via --pack.
      pack: { name: 'sec-review', version: '1.0.0', hash: 'abc123def456', source: 'dir' },
      // v4.5 Task 5 (F3): template metadata — present only when the run was launched via --template.
      template: { name: 'x', hash: 'abcdef123456' },
      // v4.7 F8 (D13): additive — present only when the run was launched via --tag.
      tag: 'sprint-42',
      usage: { cost: { amount: 1.1, source: 'reported' } },
      exitCode: 0
    };
    expectValid(compile('council-run'), fixture);
  });
});

// v4.9 W5.3: optional `intent` — council-tally meta + council-verdict top
// level. Both schemas are OPEN at these levels (no additionalProperties:false),
// so an ajv pass alone proves nothing about a new key — the enum must be pinned
// structurally AND shown to be enforced when the key is present. The enum
// includes 'review' although the ENGINE never emits it (emit-when-'task', the
// W4/W5 plan's byte-identity ruling): hand-assembled input may spell it out.
describe('v4.9 W5.3: intent (enum review|task) on council-tally meta and council-verdict top level', () => {
  const avInput = require('./council/fixtures/av-receiver-input');
  const { tally } = require('../src/council/tally');
  const { buildVerdict } = require('../src/council/verdict');
  const readSchema = (name) =>
    JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, `${name}.schema.json`), 'utf-8'));

  test('declared shape: enum [review, task], never required', () => {
    const tallySchema = readSchema('council-tally');
    const verdictSchema = readSchema('council-verdict');
    expect(tallySchema.properties.meta.properties.intent.enum).toEqual(['review', 'task']);
    expect(tallySchema.properties.meta.required).not.toContain('intent');
    expect(verdictSchema.properties.intent.enum).toEqual(['review', 'task']);
    expect(verdictSchema.required).not.toContain('intent');
  });

  test('enforced: task and explicit-review documents validate; a bogus intent FAILS both schemas', () => {
    const task = tally({ ...avInput, meta: { ...avInput.meta, intent: 'task' } });
    expectValid(compile('council-tally'), task);
    expectValid(compile('council-verdict'), buildVerdict(task, []));
    const review = tally({ ...avInput, meta: { ...avInput.meta, intent: 'review' } });
    expectValid(compile('council-tally'), review);
    expectValid(compile('council-verdict'), { ...buildVerdict(task, []), intent: 'review' });
    const bogus = tally({ ...avInput, meta: { ...avInput.meta, intent: 'bogus' } });
    expect(compile('council-tally')(bogus)).toBe(false);
    expect(compile('council-verdict')({ ...buildVerdict(task, []), intent: 'bogus' })).toBe(false);
  });
});

describe('published pack-family schemas validate policy packs (v4.5)', () => {
  test('pack.schema.json accepts council pack shape', () => {
    const validate = compile('pack');
    const councilPack = {
      schemaVersion: 1,
      type: 'pack',
      name: 'sec-review',
      version: '1.0.0',
      kind: 'council',
      description: 'x',
      bench: ['deepseek', 'qwen-coder'],
      chair: 'gpt',
      critic: null,
      lenses: null,
      options: { timeout: 10 },
      briefing: { template: 'review' },
    };
    expectValid(validate, councilPack);
  });

  test('pack.schema.json accepts solo pack shape', () => {
    const validate = compile('pack');
    const soloPack = {
      schemaVersion: 1,
      type: 'pack',
      name: 'quick-check',
      version: '1.0.0',
      kind: 'solo',
      model: 'gpt-4o',
    };
    expectValid(validate, soloPack);
  });

  test('pack.schema.json rejects invalid kind', () => {
    const validate = compile('pack');
    const invalid = {
      schemaVersion: 1,
      type: 'pack',
      name: 'bad-pack',
      version: '1.0.0',
      kind: 'nope',
    };
    expect(validate(invalid)).toBe(false);
  });

  test('pack.schema.json rejects bench array with fewer than 2 items', () => {
    const validate = compile('pack');
    const invalid = {
      schemaVersion: 1,
      type: 'pack',
      name: 'single-bench',
      version: '1.0.0',
      kind: 'council',
      bench: ['only-one'],
    };
    expect(validate(invalid)).toBe(false);
  });
});

describe('schema publishing (v4.0 §7)', () => {
  test('exactly the 19 published schema files exist', () => {
    const files = fs.readdirSync(SCHEMAS_DIR).filter((f) => f.endsWith('.schema.json')).sort();
    // Lexicographic sort: '-' (0x2D) < '.' (0x2E), so every "-live" variant
    // sorts BEFORE its base name (council-run-live < council-run, etc.) —
    // verified against readdirSync(...).sort() output, not hand-guessed.
    expect(files).toEqual([
      'abort.schema.json', 'alias-audit.schema.json',
      'council-run-live.schema.json', 'council-run.schema.json',
      'council-stats.schema.json', 'council-tally.schema.json',
      'council-validate.schema.json', 'council-verdict.schema.json',
      'doctor.schema.json', 'error.schema.json', 'event.schema.json',
      'model-catalog.schema.json', 'pack.schema.json', 'progress.schema.json',
      'run-live.schema.json', 'run.schema.json', 'spend.schema.json',
      'wave-live.schema.json', 'wave.schema.json',
    ]);
  });

  test('schemas/ ships in the npm tarball (package.json files entry)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8'));
    expect(pkg.files).toContain('schemas/');
    expect(pkg.devDependencies.ajv).toBeDefined();
    expect(pkg.dependencies.ajv).toBeUndefined();
  });

  test('docs/schemas.md exists and indexes every schema file', () => {
    const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'schemas.md'), 'utf-8');
    for (const f of fs.readdirSync(SCHEMAS_DIR).filter((x) => x.endsWith('.schema.json'))) {
      expect(doc).toContain(f);
    }
    expect(doc).toContain('council stats');
    expect(doc).toContain('ledger');
  });
});

// #307 B4: `coverage` on council-run and council-verdict. Both schemas are open at the top level, so an
// ajv pass alone proves nothing about a new key: the shape is also shown to be enforced when present.
describe('#307: coverage (access enum, tools, parts minItems 1) on council-run and council-verdict', () => {
  const avInput = require('./council/fixtures/av-receiver-input');
  const { tally } = require('../src/council/tally');
  const { buildVerdict } = require('../src/council/verdict');
  const { buildCoverage } = require('../src/council/coverage');
  const declared = { bytesShown: 239995, bytesTotal: 2853750, filesShown: 60, filesTotal: 521 };
  const coverages = [
    buildCoverage({ briefing: 'abc' }, null),
    buildCoverage({ briefing: 'abc', seatTools: ['read', 'glob', 'grep'], seatToolsLocal: true }, declared),
    buildCoverage({ briefing: 'abc', agent: 'Plan' }, declared),
  ];
  const verdictWith = (coverage) => buildVerdict(tally(avInput), [], { coverage });
  const runWith = (coverage) => ({ schemaVersion: 2, type: 'council-run', runId: 'r', status: 'complete', stages: [], bench: ['a', 'b'], chair: 'c', coverage });

  test.each(coverages.map((c, i) => [i, c]))('a built verdict and a run document with coverage %#  validate', (_i, c) => {
    expect(verdictWith(c).coverage).toEqual(c);
    expectValid(compile('council-verdict'), verdictWith(c));
    expectValid(compile('council-run'), runWith(c));
  });

  test.each([
    ['an unknown access', (c) => ({ ...c, access: 'everything' })],
    ['empty parts', (c) => ({ ...c, parts: [] })],
    ['parts without briefingBytes', (c) => ({ ...c, parts: [{}] })],
    ['tools.seats as a string', (c) => ({ ...c, tools: { ...c.tools, seats: 'read' } })],
    ['a negative size', (c) => ({ ...c, parts: [{ briefingBytes: -1 }] })],
    ['a missing tools', (c) => { const { tools, ...rest } = c; return rest; }],
  ])('%s is rejected by both schemas', (_n, mutate) => {
    const bad = mutate(coverages[1]);
    expect(compile('council-verdict')(verdictWith(bad))).toBe(false);
    expect(compile('council-run')(runWith(bad))).toBe(false);
  });

  test('a run document\'s error.hint is optional, and a string', () => {
    const withError = (error) => ({ ...runWith(coverages[0]), status: 'error', error });
    expectValid(compile('council-run'), withError({ code: 'BAD_ARGS', message: 'm' }));
    expectValid(compile('council-run'), withError({ code: 'BAD_ARGS', message: 'm', hint: 'h' }));
    expect(compile('council-run')(withError({ code: 'BAD_ARGS', message: 'm', hint: 1 }))).toBe(false);
  });

  test('a verdict built without coverage carries no key and still validates', () => {
    const v = buildVerdict(tally(avInput), []);
    expect('coverage' in v).toBe(false);
    expectValid(compile('council-verdict'), v);
  });
});
