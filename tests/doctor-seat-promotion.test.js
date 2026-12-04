'use strict';

/**
 * #257 r3 C2 (owner decision 2026-12-03): doctor's `seat-promotion` row warns when a seat
 * (alias + resolved model) was lost to promotion in 2 of its last 3 council runs. Warn only:
 * never error, never throws, exit code unchanged. Named mutants (each turns the named test red):
 *   THRESHOLDONE — `lost >= PROMOTION_LOSS_THRESHOLD` → `lost >= 1` → "one loss in the last 3 runs never warns",
 *     "a loss older than the last 3 runs does not count" and "a seat is alias + resolved model: …".
 *   WINDOWDROPPED — delete `.slice(-PROMOTION_LOSS_WINDOW)` → "a loss older than the last 3 runs does not count"
 *     and "recorded losses under the threshold say "recorded", …".
 *   COERCED — `r.promoted === true` → `r.promoted` (in runsBySeat) → "only the literal true counts" and
 *     "a non-literal promoted value is not a recorded loss in the ok text either".
 *   RECALWAYS — `row('ok', recorded ?` → `row('ok', true ?` → "rows written before the field existed …" and
 *     "a non-literal promoted value …". RECNEVER — `recorded ?` → `false ?` → "one loss in the last 3 runs
 *     never warns" and "recorded losses under the threshold …". RECCOERCED — in the `recorded` line
 *     `r.promoted === true` → `r.promoted` → "a non-literal promoted value …".
 *   UNGUARDED — replace the `try { … } catch (e) { return row('ok', …) }` with the bare assignment
 *     `rows = typeof d.readLedgerRows === 'function' ? d.readLedgerRows() : readRows(d.getConfigDir());`
 *     → "an unreadable ledger is ok, never a throw".
 *   LABELRAW — in seatLabel replace `safeFragment(alias)` with `alias` (both places)
 *     → "HOSTILE: a model name from the ledger reaches the row only as a bounded fragment".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluateSeatPromotion, PROMOTION_LOSS_THRESHOLD, PROMOTION_LOSS_WINDOW } = require('../src/council/doctor-seat-promotion');
const doctor = require('../src/cli-handlers-doctor');
const { makeBaseDeps } = require('./helpers/doctor-base-deps');

const R = (runId, model, promoted) => ({ schemaVersion: 2, runId, model, resolvedModel: `v/${model}`, ...(promoted ? { promoted: true } : {}) });
const withRows = (rows) => ({ readLedgerRows: () => rows });
const CLAUSE = ' — it answered only in its reasoning channel, which is not a review';
const HINT = 'Re-seat the model — the lever is the seat, not a timeout (docs/troubleshooting.md, "A Seat Answered Only in Its Reasoning Channel")';
// Polish round (lane-c2 review, Minor 2): the ok text says only what the ledger RECORDS. The field is
// emit-when-true, so a ledger with no `promoted: true` row (every row written by 4.16.2 or earlier, or a
// clean history since) is indistinguishable from a clean one — the row must not claim either.
const OK_UNDER = 'no seat recorded as lost to its reasoning channel in 2 of its last 3 council runs';
const OK_NO_RECORD = 'no ledger row records a seat lost to its reasoning channel (rows written by 4.16.2 or earlier never do)';

describe('evaluateSeatPromotion — the rule', () => {
  test('the threshold constants are the owner decision of 2026-12-03: 2 of the last 3', () => {
    expect([PROMOTION_LOSS_THRESHOLD, PROMOTION_LOSS_WINDOW]).toEqual([2, 3]);
  });

  test('2 losses in the last 3 runs warns, naming the seat, the count, the cause and the remedy', () => {
    expect(evaluateSeatPromotion(withRows([R('r1', 'gpt', true), R('r1', 'glm', false), R('r2', 'gpt', false), R('r3', 'gpt', true)])))
      .toEqual({ id: 'seat-promotion', name: 'Reasoning-only seats', status: 'warn',
        message: `gpt (v/gpt) had a seat lost in 2 of its last 3 council runs${CLAUSE}`, hint: HINT });
  });

  test('2 of 2 (only two runs recorded) warns and says "2 of its last 2"', () => {
    const r = evaluateSeatPromotion(withRows([R('r1', 'gpt', true), R('r2', 'gpt', true)]));
    expect(r.status).toBe('warn');
    expect(r.message).toBe(`gpt (v/gpt) had a seat lost in 2 of its last 2 council runs${CLAUSE}`);
  });

  test('one loss in the last 3 runs never warns', () => {
    expect(evaluateSeatPromotion(withRows([R('r1', 'gpt', true)]))).toMatchObject({ status: 'ok', message: OK_UNDER, hint: null });
    expect(evaluateSeatPromotion(withRows([R('r1', 'gpt', true), R('r2', 'gpt', false), R('r3', 'gpt', false)])).status).toBe('ok');
  });

  test('a loss older than the last 3 runs does not count', () => {
    const rows = [R('r0', 'gpt', true), R('r1', 'gpt', true), R('r2', 'gpt', false), R('r3', 'gpt', false), R('r4', 'gpt', true)];
    expect(evaluateSeatPromotion(withRows(rows)).status).toBe('ok');
  });

  test('rows written before the field existed count as not lost, and the row says nothing about them', () => {
    expect(evaluateSeatPromotion(withRows([R('r1', 'gpt'), R('r2', 'gpt'), R('r3', 'gpt')]))).toMatchObject({ status: 'ok', message: OK_NO_RECORD });
  });

  test('recorded losses under the threshold say "recorded", never "no record"', () => {
    const rows = [R('r0', 'gpt', true), R('r1', 'gpt', true), R('r2', 'gpt', false), R('r3', 'gpt', false), R('r4', 'gpt', false)];
    expect(evaluateSeatPromotion(withRows(rows))).toMatchObject({ status: 'ok', message: OK_UNDER, hint: null });
  });

  test('a non-literal promoted value is not a recorded loss in the ok text either', () => {
    expect(evaluateSeatPromotion(withRows([{ runId: 'a', model: 'gpt', promoted: 'true' }, { runId: 'b', model: 'gpt', promoted: 1 }])))
      .toMatchObject({ status: 'ok', message: OK_NO_RECORD });
  });

  test('only the literal true counts', () => {
    expect(evaluateSeatPromotion(withRows([{ runId: 'a', model: 'gpt', promoted: 'true' }, { runId: 'b', model: 'gpt', promoted: 1 }])).status).toBe('ok');
  });

  test('a seat is alias + resolved model: one loss under each of two resolutions never warns', () => {
    const rows = [R('r1', 'gpt', true), { runId: 'r2', model: 'gpt', resolvedModel: 'v/other', promoted: true }];
    expect(evaluateSeatPromotion(withRows(rows)).status).toBe('ok');
  });

  test('a --no-ledger gap is just an absent run: losses in r1 and r3 with r2 never appended warn', () => {
    expect(evaluateSeatPromotion(withRows([R('r1', 'gpt', true), R('r3', 'gpt', true)])).status).toBe('warn');
  });

  test('two flagged seats are joined into one message', () => {
    const rows = [R('r1', 'gpt', true), R('r1', 'qwen', true), R('r2', 'gpt', true), R('r2', 'qwen', true)];
    expect(evaluateSeatPromotion(withRows(rows)).message)
      .toBe(`gpt (v/gpt) had a seat lost in 2 of its last 2 council runs${CLAUSE}; qwen (v/qwen) had a seat lost in 2 of its last 2 council runs${CLAUSE}`);
  });

  test('HOSTILE: a model name from the ledger reaches the row only as a bounded fragment', () => {
    const evil = '\u001b[31mevil\u202e\nx';
    const r = evaluateSeatPromotion(withRows([R('r1', evil, true), R('r2', evil, true)]));
    expect(r.status).toBe('warn');
    expect(r.message).not.toMatch(/[\u001b\u202e\n]/);
    expect(r.message.startsWith('evil x (v/evil x) had a seat lost in 2')).toBe(true);
  });
});

describe('evaluateSeatPromotion — the ledger on disk: never throws, never warns', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-promotion-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const at = (d) => ({ getConfigDir: () => d });

  test('a missing ledger, an empty file and a non-array seam are ok', () => {
    expect(evaluateSeatPromotion(at(path.join(dir, 'missing')))).toMatchObject({ status: 'ok', message: 'no council runs on the ledger yet' });
    fs.writeFileSync(path.join(dir, 'council-ledger.jsonl'), '');
    expect(evaluateSeatPromotion(at(dir))).toMatchObject({ status: 'ok', message: 'no council runs on the ledger yet' });
    expect(evaluateSeatPromotion({ readLedgerRows: () => ({}) }).status).toBe('ok');
  });

  test('malformed lines are skipped; the real rows still count', () => {
    fs.writeFileSync(path.join(dir, 'council-ledger.jsonl'),
      ['{not json', JSON.stringify(R('r1', 'gpt', true)), '[1,2]', 'null', JSON.stringify(R('r2', 'gpt', true)), '{"torn":'].join('\n'));
    expect(evaluateSeatPromotion(at(dir)).status).toBe('warn');
  });

  test('an unreadable ledger is ok, never a throw', () => {
    fs.mkdirSync(path.join(dir, 'council-ledger.jsonl'));
    expect(evaluateSeatPromotion(at(dir))).toMatchObject({ status: 'ok', message: 'could not read the council ledger (EISDIR) — nothing to check' });
    const boom = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
    expect(evaluateSeatPromotion({ readLedgerRows: boom }))
      .toMatchObject({ status: 'ok', message: 'could not read the council ledger (EACCES) — nothing to check' });
  });
});

describe('doctor wiring: the row runs after curated-pins, warns, and the exit code does not move', () => {
  function capture(fn) {
    const out = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => { out.push(s); return true; };
    return Promise.resolve(fn())
      .then((code) => { process.stdout.write = orig; return { code, out: out.join('') }; })
      .catch((e) => { process.stdout.write = orig; throw e; });
  }
  const LOST = [R('r1', 'gpt', true), R('r2', 'gpt', false), R('r3', 'gpt', true)];

  test('runDoctorChecks carries a seat-promotion row right after curated-pins', async () => {
    const checks = await doctor.runDoctorChecks(makeBaseDeps({ readLedgerRows: () => LOST }));
    const ids = checks.map(c => c.id);
    expect(ids.indexOf('seat-promotion')).toBe(ids.indexOf('curated-pins') + 1);
    expect(checks.find(c => c.id === 'seat-promotion').status).toBe('warn');
  });

  test('a warning seat-promotion row leaves doctor exit 0, human and --json alike', async () => {
    const checks = await doctor.runDoctorChecks(makeBaseDeps({ readLedgerRows: () => LOST }));
    expect(checks.filter(c => c.status === 'error')).toEqual([]);
    const human = await capture(() => doctor.handleDoctor({ _: ['doctor'] }, () => checks));
    expect(human.code).toBe(0);
    expect(human.out).toContain('⚠ Reasoning-only seats: gpt (v/gpt) had a seat lost in 2 of its last 3 council runs');
    const json = await capture(() => doctor.handleDoctor({ _: ['doctor'], json: true }, () => checks));
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out).ok).toBe(true);
  });
});
