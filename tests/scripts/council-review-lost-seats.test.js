// tests/scripts/council-review-lost-seats.test.js
'use strict';

/**
 * B-CI-11 (owner decision 2026-12-03): the sticky PR comment lists each lost seat with the cause
 * its run recorded. Four safeguards, each proved here with hostile VALUES at the destination — the
 * final comment body: the cause is REDACTED inside the workflow (the runner installs the released
 * amicus, so its redaction gaps stay live until the next release), CAPPED, wrapped in a CODE SPAN
 * (its backticks replaced first, so the span cannot be closed early) and passed through the step's
 * existing neutralize(). A promotion loss prints "answered with reasoning only", read off
 * `data.promoted`; any other missing reason prints "no cause recorded".
 *
 * Mechanisms are the ones tests/scripts/council-review-workflow.test.js already uses: harvest the
 * heredoc and run it with node; run the step's own shell (neutralize() and the body block) with
 * bash, skipped where bash has no GNU sed (the `I` flag), as its jq suites skip without jq.
 *
 * Named mutants (each turns the named test red):
 *   CAUSEBEFOREREDACT — in inert(), move the line
 *     `for (const [re, to] of REDACT) { t = t.replace(re, to); }` to just above `return` → "the
 *     cap cuts AFTER redaction …" and "every safeguard holds in the posted body …" (the truncated key
 *     `sk-FAKExxxx…` survives).
 *   BACKTICKKEPT — delete `.replace(/`/g, "'")` → "a backtick run cannot close the span …" and "every safeguard holds in the posted body …".
 *   MULTILINE — delete `.replace(/\s+/g, ' ')` → "a backtick run cannot close the span …".
 *   NOCAP — delete the `if (cps.length > max) { … }` line → "a 10,000-character cause …" and "the cap cuts AFTER redaction …".
 *   EVERYNULLPROMOTED — replace `d.data.promoted === true || plain(d.data.promoted)` with `!d.data.reason`
 *     → "non-string and null causes …", "a null reason that is not a promotion …" and "every safeguard holds in the posted body …".
 *   NOLINECAP — replace `lost.slice(0, MAX_LINES)` with `lost` → "more than 12 lost records …" and "the worst case over the legal inputs …".
 *   GUARDDROPPED — delete the `if [ "$COMMENT_BYTES" -gt 58000 ]; then … fi` block → "an oversized body …".
 *   REDACTDROPPED — replace `for (const [re, to] of REDACT)` with `for (const [re, to] of [])`
 *     → "a fake key in URL form and in bare form …", "the cap cuts AFTER redaction …", "every check-secrets key family …"
 *     and "every safeguard holds in the posted body …".
 *   Polish-round mutants (measured red sets):
 *   STRIPAFTERREDACT — strip ZERO_WIDTH after the REDACT loop instead of before → "a key split by a
 *     zero-width character is redacted whole". STRIPDROPPED (no strip) → the same test.
 *   GUARDGE — `-gt 58000` to `-ge 58000` → "exactly 58,000 bytes posts in full". GUARDBIG
 *     (`-gt 58001`) → "58,001 bytes falls back". GUARDDROPPED also reds "58,001 bytes falls back" and
 *     "the over-budget body is bounded …".
 *   FOOTERCAPDROPPED — MODELS_SHOWN/CHAIR_SHOWN take the raw inputs → "the over-budget body is bounded
 *     for ANY models/chair input …" and "a normal-length models/chair is shown whole …".
 *   Key-shapes mutants (measured red sets; the pinned-literal test also reds for any edit of the region):
 *   LEFTEDGE (a (?<![A-Za-z0-9]) before every bare key) → "every shape, in every carrier …" and "a key glued
 *     to a letter …". NOTAILTEST (no key-material test on the loose prefixes) → "every shape … no ordinary
 *     string changes" and "a loose prefix needs key material …". FLOORLOW (16 not 40 on the new shapes) →
 *     the same two. FCDROPPED (the fc- line) → the pinned literal, the corpus, two-per-line and 13-seats tests.
 *     EXAMPLEDROPPED (a KEYS entry) → "every key shape in SECRET_PATTERNS has an example …". SHAPEDROPPED (the gsk_ or the xai- line) → seven tests incl. "13 seats in one run …".
 *   CAUSEBEFOREREDACT (redact after the cap's cps) → "the cap cuts AFTER redaction …", "redaction runs
 *     before the cap …", "every safeguard holds …". STRIPAFTERREDACT / STRIPDROPPED → "a key split by a
 *     zero-width character …" and "redaction runs before the cap, and zero-width … stripped first".
 *   STRIPNARROW (the old hand-picked list instead of Cf + U+034F) → "a key split by a zero-width character …".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { scanForSecrets } = require('../../scripts/check-secrets');
const { SECRET_PATTERNS } = require('../../src/utils/secret-patterns');
const { deriveSeatLoss } = require('../../src/council/verdict-seat-loss');

const WF = path.join(__dirname, '..', '..', '.github', 'workflows', 'council-review.yml');
const yml = () => fs.readFileSync(WF, 'utf-8');
const dedent = (s) => s.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');

function causesProgram() {
  const y = yml();
  const open = y.indexOf("cat > \"$CT/seat-causes.cjs\" <<'CAUSES'");
  if (open < 0) { throw new Error('seat-causes.cjs heredoc not found in council-review.yml'); }
  return dedent(y.slice(y.indexOf('\n', open) + 1, y.indexOf('\n          CAUSES\n', open)));
}

/** Run the harvested program the way the step does; `degrades === undefined` writes no run.json. */
function causes(degrades, { rawRun } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-lost-seats-'));
  try {
    const file = path.join(dir, 'seat-causes.cjs');
    fs.writeFileSync(file, causesProgram());
    if (rawRun !== undefined) { fs.writeFileSync(path.join(dir, 'run.json'), rawRun); }
    else if (degrades !== undefined) { fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ degrades })); }
    return execFileSync(process.execPath, [file], { env: { ...process.env, RUN_DIR: dir }, encoding: 'utf8' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const lines = (md) => md.split('\n').filter((l) => l.startsWith('- '));
const dl = (seat, reason, extra = {}) => ({ channel: 'dead-leg', kind: 'degrade', what: `seat ${seat} did not review`,
  why: 'w', effect: 'e', data: { seat, status: 'error', reason, ...extra } });
// Obviously fake, built by concatenation (the precedent in tests/scripts/check-secrets.test.js).
const FAKE_BARE = 'sk-' + 'FAKE' + 'x'.repeat(40);
const FAKE_URL = 'https://openrouter.ai/workspaces/default/keys/' + 'f'.repeat(64);
const SHAPE = /^- (seat|wave) `[^`\n]*`: (`[^`\n]*`|answered with reasoning only|no cause recorded)$/;
const PROMOTED = { reasoning: 40332, output: 1, finish: 'stop' };

describe('B-CI-11 — the lost-seat program (harvested, run with node)', () => {
  test('no lost seat, no record, or an unreadable record: no section at all', () => {
    expect(causes([])).toBe('');
    expect(causes(undefined)).toBe('');
    expect(causes(undefined, { rawRun: '{not json' })).toBe('');
    expect(causes([{ channel: 'stage1-retry', kind: 'heal', data: { seat: 'h' } },
      { channel: 'dead-leg', kind: 'info', data: { seat: 'i', reason: 'x' } },
      { channel: 'seat-unbound', kind: 'degrade', data: { waveId: 'w-s2', seat: 'orphan' } }])).toBe('');
  });

  test('a backtick run cannot close the span, and a newline cannot start a new line', () => {
    expect(lines(causes([dl('glm', 'tick ```` run ``` and `x` here\nsecond line\r\nthird')])))
      .toEqual(["- seat `glm`: `tick '''' run ''' and 'x' here second line third`"]);
  });

  test('Markdown, HTML, @mentions and #refs land inside one code span', () => {
    const cause = '@someone see #123 [link](http://e.invalid) ![img](http://e.invalid/i.png) <img src=x onerror=alert(1)> <details><summary>x</summary> </sub>';
    expect(lines(causes([dl('qwen', cause)]))).toEqual([`- seat \`qwen\`: \`${cause}\``]);
  });

  test('a 10,000-character cause is cut to 300 code points; a label to 64; no surrogate pair is split', () => {
    expect(lines(causes([dl('gpt', 'A'.repeat(10000))]))).toEqual([`- seat \`gpt\`: \`${'A'.repeat(299)}…\``]);
    const astral = '\u{1F600}';
    const [line] = lines(causes([dl(astral.repeat(1000), astral.repeat(10000))]));
    const spans = [...line.matchAll(/`([^`]*)`/g)].map((m) => Array.from(m[1]));
    expect(spans.map((s) => s.length)).toEqual([64, 300]);
    expect(spans.every((s) => s.slice(0, -1).every((c) => c === astral) && s[s.length - 1] === '…')).toBe(true);
  });

  test('non-string and null causes say "no cause recorded"', () => {
    expect(lines(causes([dl('a', null), dl('b', 42), dl('c', { nested: 'object' }), dl('d', '   ')]))).toEqual([
      '- seat `a`: no cause recorded', '- seat `b`: no cause recorded', '- seat `c`: no cause recorded', '- seat `d`: no cause recorded']);
  });

  test('a promotion loss is named from data.promoted: "answered with reasoning only"', () => {
    expect(lines(causes([dl('p', null, { status: 'complete', promoted: PROMOTED }), dl('q', null, { promoted: true })])))
      .toEqual(['- seat `p`: answered with reasoning only', '- seat `q`: answered with reasoning only']);
  });

  test('a null reason that is not a promotion says no cause recorded', () => {
    expect(lines(causes([dl('r', null, { status: 'timeout' }), dl('s', null, { promoted: 'yes' })])))
      .toEqual(['- seat `r`: no cause recorded', '- seat `s`: no cause recorded']);
  });

  test('a fake key in URL form and in bare form is redacted', () => {
    const out = causes([dl('u', `402 credit refused, manage at ${FAKE_URL} ok`), dl('v', `auth failed for ${FAKE_BARE} today`)]);
    expect(lines(out)).toEqual([
      '- seat `u`: `402 credit refused, manage at https://openrouter.ai/workspaces/default/keys/<redacted> ok`',
      '- seat `v`: `auth failed for <redacted> today`']);
  });

  // M1 (review of 0154c7c8): U+200B/200C/200D/2060/FEFF (and the other zero-width and bidi controls
  // the workflow strips) must not split a key past the redactor.
  test('a key split by a zero-width character is redacted whole', () => {
    // the whole Cf class plus U+034F: the first eight are the old hand-picked list, the rest (soft hyphen,
    // Mongolian vowel separator, Arabic letter mark, a tag character, CGJ) are what it missed.
    for (const cp of [0x200B, 0x200C, 0x200D, 0x2060, 0xFEFF, 0x200E, 0x202E, 0x2066, 0x00AD, 0x180E, 0x061C, 0xE0020, 0x034F]) {
      const split = 'sk-' + 'FAKE' + 'x'.repeat(20) + String.fromCodePoint(cp) + 'x'.repeat(20);
      expect(lines(causes([dl('z', `before ${split} after`)]))).toEqual(['- seat `z`: `before <redacted> after`']);
    }
  });

  // The line-break case stays as it is: the collapse turns a break into a space, so the halves are
  // never rejoined. Pinned so it cannot silently change: the key's first half is redacted, the tail
  // survives as a fragment (not a key).
  test('a key split by a line break: the first half is redacted, the tail survives as a fragment', () => {
    const key = 'sk-' + 'or-v1-' + 'FAKE'.repeat(5);
    expect(lines(causes([dl('n', `x ${key}\n${'FAKE'.repeat(5)} y`)])))
      .toEqual(['- seat `n`: `x <redacted> FAKEFAKEFAKEFAKEFAKE y`']);
  });

  test('the cap cuts AFTER redaction, so a key straddling the cut leaves no fragment', () => {
    const [line] = lines(causes([dl('w', `${'x'.repeat(270)} ${FAKE_BARE} ${'y'.repeat(100)}`)]));
    expect(line).not.toContain('FAKE');
    expect(line).toContain('<redacted>');
    expect(line.endsWith('…`')).toBe(true);
  });

  test('every check-secrets key family is redacted (each fake is first FLAGGED by scanForSecrets)', () => {
    const FAKES = {
      'sk-or-': 'sk-' + 'or-v1-' + 'FAKE'.repeat(10),
      'sk-ant-': 'sk-' + 'ant-api03-' + 'FAKE'.repeat(10),
      AKIA: 'AKIA' + 'FAKEFAKEFAKEFAKE',
      ghp_: 'ghp' + '_' + 'FAKE'.repeat(9),
      'BEGIN.*KEY': '-----BEGIN ' + 'RSA PRIVATE KEY-----\nMIIFAKE\nFAKE\n-----END RSA PRIVATE KEY-----',
      AIza: 'AIza' + 'FAKE'.repeat(8) + 'FAK',
      'sk-proj-': 'sk-' + 'proj-' + 'FAKE'.repeat(4) + 'x1' + 'FAKE'.repeat(3), // key material: a digit, upper and lower case
      'sk-': FAKE_BARE,
    };
    for (const [family, fake] of Object.entries(FAKES)) {
      expect(scanForSecrets(fake, 'x.env').map((s) => s.pattern)).toEqual([family]);
    }
    const out = causes(Object.entries(FAKES).map(([k, v]) => dl(`k${Object.keys(FAKES).indexOf(k)}`, `before ${v} after`)));
    expect(lines(out)).toHaveLength(Object.keys(FAKES).length);
    for (const l of lines(out)) { expect(l).toMatch(/: `before <redacted> after`$/); }
    expect(out).not.toContain('FAKE');
  });

  // The workflow cannot require src/, so its redaction region is pinned HERE as a literal (and, when the
  // repo's own redactor carries the same shapes, compared with it on a corpus: see the next describe).
  test('the redaction region is pinned as a literal', () => {
    const p = causesProgram();
    const region = p.slice(p.indexOf('// BEGIN REDACTION\n') + '// BEGIN REDACTION\n'.length, p.indexOf('\n// END REDACTION'));
    expect(region.split('\n').map((l) => l.trim())).toEqual([
      String.raw`const PEM = /-----BEGIN\s[\w\s]*?PRIVATE\sKEY-----[\s\S]*?(?:-----END\s[\w\s]*?PRIVATE\sKEY-----|$)/g;`,
      'const KEY_IDS = [',
      String.raw`[/(\/keys\/)((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2}){31,}(?:[A-Za-z0-9_-]|%[0-9A-Fa-f]{2}))/gi, '$1<redacted>'],`,
      String.raw`[/([?&](?:keys?|api_key|apikey|(?:access_)?token)=)((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2}){31,}(?:[A-Za-z0-9_-]|%[0-9A-Fa-f]{2}))/gi, '$1<redacted>'],`,
      '];',
      'const BARE_KEYS = [',
      String.raw`['sk-or-', /sk-or-[\w-]{3,}/g],`,
      String.raw`['sk-ant-', /sk-ant-[\w-]{3,}/g],`,
      String.raw`['AKIA', /AKIA[0-9A-Z]{16}/g],`,
      String.raw`['ghp_', /ghp_[A-Za-z0-9_]{10,}/g],`,
      String.raw`['AIza', /AIza[0-9A-Za-z\-_]{35}/g],`,
      String.raw`['sk-proj-', /sk-proj-[A-Za-z0-9_-]{20,}/g],`,
      String.raw`['sk-', /sk-[A-Za-z0-9]{32,}/g],`,
      String.raw`['sk-svcacct-', /sk-svcacct-[A-Za-z0-9_-]{40,}/g],`,
      String.raw`['sk-admin-', /sk-admin-[A-Za-z0-9_-]{40,}/g],`,
      String.raw`['xai-', /xai-[A-Za-z0-9_-]{40,}/g],`,
      String.raw`['gsk_', /gsk_[A-Za-z0-9_-]{40,}/g],`,
      String.raw`['tvly-', /tvly-[A-Za-z0-9_-]{20,}/g],`,
      String.raw`['fc-', /(?:(?<![a-z0-9])|(?<=%(?:25){0,3}[0-9A-Fa-f]{2}|(?<!\\)(?:\\\\)*\\(?:[bfnt]|u[0-9A-Fa-f]{4})|\[[0-9;]{0,20}m))fc-[A-Za-z0-9]{20,}/g],`,
      '];',
      '// The LOOSE prefixes are redacted only when the text after the prefix looks like key',
      '// material, so a hyphenated word that merely contains one ("de" + "sk-or-" + "chair") stays a word.',
      "const LOOSE_PREFIXES = new Set(['sk-or-', 'sk-ant-', 'sk-proj-', 'sk-svcacct-', 'sk-admin-', 'xai-', 'gsk_', 'tvly-', 'fc-']);",
      String.raw`const looksLikeKeyMaterial = (tail) => (tail.match(/[A-Za-z0-9]{12,}/g) || []).some((run) => /[0-9]/.test(run))`,
      String.raw`|| (tail.length >= 20 && /[0-9]/.test(tail) && /[A-Z]/.test(tail) && /[a-z]/.test(tail));`,
      'const redactKeys = (text) => {',
      "let t = text.replace(PEM, '<redacted>');",
      "for (const [re, to] of KEY_IDS) { t = t.replace(re, to); }",
      'for (const [name, re] of BARE_KEYS) {',
      "t = t.replace(re, (m) => (!LOOSE_PREFIXES.has(name) || looksLikeKeyMaterial(m.slice(name.length)) ? '<redacted>' : m));",
      '}',
      'return t;',
      '};',
    ]);
  });

  test('the admission rule lists exactly the seats verdict-seat-loss.js :: deriveSeatLoss counts', () => {
    const recs = [
      { channel: 'dead-leg', kind: 'degrade', data: { seat: 'a', status: 'error', reason: 'x' } },
      { channel: 'dead-leg', data: { seat: 'b', status: 'error', reason: 'kindless' } },
      { channel: 'dead-wave', kind: 'degrade', data: { waveId: 'w', models: ['c', 'd'], reason: 'r' } },
      { channel: 'seat-unbound', kind: 'degrade', data: { seat: 'e', retryWaveId: 'w-r1' } },
      { channel: 'seat-unbound', kind: 'degrade', data: { seat: 'f', firstFailure: { seat: 'f' } } },
      { channel: 'seat-unbound', kind: 'degrade', data: { waveId: 'w-s2', seat: 'orphan' } },
      { channel: 'stage2-judge', kind: 'degrade', data: { judge: 'J', seat: 'g' } },
      { channel: 'stage1-retry', kind: 'heal', data: { seat: 'h' } },
      { channel: 'dead-leg', kind: 'info', data: { seat: 'i' } },
      { channel: 'dead-leg', kind: 'degrade' },
    ];
    const listed = lines(causes(recs)).flatMap((l) => /`([^`]*)`/.exec(l)[1].split(', ')).sort();
    const real = deriveSeatLoss({ runId: 'r', critic: '__no_critic__', degrades: recs }).deadBenchSeats.slice().sort();
    expect(listed).toEqual(real);
    expect(listed).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  test('a dead wave is one line naming its seats', () => {
    expect(lines(causes([{ channel: 'dead-wave', kind: 'degrade', data: { waveId: 'r-s1', models: ['a1', 'b1'], reason: 'wave died' } }])))
      .toEqual(['- wave `a1, b1`: `wave died`']);
  });

  const fl = (seat, why, extra = {}) => ({ channel: 'findings-lost', kind: 'degrade', what: `seat ${seat}'s findings did not reach the tally`,
    why, effect: 'e', data: { seat, repairWaveIds: ['x-p1'], repairs: [], skipped: [], ...extra } });

  test('a findings-lost record is listed with its cause', () => {
    const why = "its review's findings block did not validate (NO_FENCED_BLOCK) and both findings repairs failed: Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/<redacted> \$50.00 of \$50.00 used; "
      + 'f6fea12a-p2 ended error: '.repeat(20);
    const md = causes([fl('deepseek', why)]);
    expect(md.split('\n')[0]).toBe('### Lost seats and lost findings (cause as recorded)');
    const out = lines(md);
    expect(out).toHaveLength(1);
    const prefix = '- seat `deepseek`: reviewed, but its findings did not reach the tally: `';
    expect(out[0].startsWith(prefix)).toBe(true);
    expect(out[0].endsWith('…`')).toBe(true);
    expect(Array.from(out[0].slice(prefix.length, -1))).toHaveLength(300);
    expect(out[0]).toContain('NO_FENCED_BLOCK');
  });

  test('a findings-lost cause is made inert like any other', () => {
    expect(lines(causes([fl('d', 'see @x <b>hi</b> `tick`\nnext')])))
      .toEqual(["- seat `d`: reviewed, but its findings did not reach the tally: `see @x <b>hi</b> 'tick' next`"]);
  });

  test('dead seats and lost findings share the heading and the cap', () => {
    const recs = [...Array.from({ length: 7 }, (_, i) => dl(`d${i}`, 'x')), ...Array.from({ length: 6 }, (_, i) => fl(`f${i}`, 'y'))];
    const out = lines(causes(recs));
    expect(out).toHaveLength(13);
    expect(out.slice(0, 7).every((l) => l.startsWith('- seat `d'))).toBe(true);
    expect(out.slice(7, 12).every((l) => l.startsWith('- seat `f'))).toBe(true);
    expect(out[12]).toBe('- …and 1 more lost-seat or lost-findings records: see the evidence artifact');
  });

  test('a findings-lost record with no seat is not listed', () => {
    expect(causes([fl(undefined, 'y'), fl('', 'y'), fl(5, 'y'), { channel: 'findings-lost', kind: 'degrade', why: 'y' },
      { ...fl('s', 'y'), kind: 'info' }, { ...fl('s', 'y'), data: ['s'] }])).toBe('');
  });

  test('more than 12 lost records: 12 lines and one pointer to the artifact', () => {
    const out = lines(causes(Array.from({ length: 14 }, (_, i) => dl(`s${i}`, 'x'))));
    expect(out).toHaveLength(13);
    expect(out[12]).toBe('- …and 2 more lost-seat or lost-findings records: see the evidence artifact');
  });
});

// ---------------------------------------------------------------------------------------------
// Key shapes round (owner decision 2026-12-03, review M2): the workflow's redaction must decide
// exactly as the security lane's redactor does (src/utils/secret-patterns.js +
// src/utils/redact-provider-error.js). The workflow cannot require src/, so it holds a COPY; this
// corpus keeps the copy honest. Every key is assembled at runtime, so no literal here is a key.
// ---------------------------------------------------------------------------------------------
function workflowRedactor() {
  const p = causesProgram();
  const region = p.slice(p.indexOf('// BEGIN REDACTION\n'), p.indexOf('// END REDACTION'));
  // eslint-disable-next-line no-new-func
  return new Function(`${region}\nreturn redactKeys;`)();
}
const T8 = 'a1B2c3D4'; // mixed case and a digit: reads as key material
const KEYS = {
  'sk-or-': 'sk-' + 'or-v1-' + T8.repeat(6),
  'sk-ant-': 'sk-' + 'ant-api03-' + T8.repeat(6),
  'sk-proj-': 'sk-' + 'proj-' + T8.repeat(4),
  AKIA: 'AKIA' + 'ABCD1234EFGH5678',
  ghp_: 'ghp' + '_' + T8 + 'e5',
  AIza: 'AIza' + T8.repeat(4) + 'xyz',
  'sk-': 'sk-' + T8.repeat(5),
  'sk-svcacct-': 'sk-' + 'svcacct-' + T8.repeat(5),
  'sk-admin-': 'sk-' + 'admin-' + T8.repeat(5),
  'xai-': 'xai' + '-' + T8.repeat(5),
  gsk_: 'gsk' + '_' + T8.repeat(5),
  'tvly-': 'tvly' + '-dev-' + T8.repeat(4),
  'fc-': 'fc' + '-' + T8.repeat(4),
};
const ESC = String.fromCharCode(27);
// `fc-` also ends ordinary ids (rfc-, bfc-), so it alone is not matched after a small letter or a digit,
// unless that ends a percent or JSON escape or a colour code (src/utils/secret-patterns.js).
const FC_CARRIED = ['q%3d', ' %20', ' %253d', 'a\\n', 'q\\u003d', `${ESC}[31m`, `${ESC}[m`].map((before) => `${before}${KEYS['fc-']}`);
const HEX32 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const glued = (shape, k) => (shape === 'fc-' ? `Bearer ${k}` : `Bearer${k}`);
const carriers = (shape, k) => [k, `before ${k} after`, `error: ${k}`, `key%3D${k}`, glued(shape, k),
  JSON.stringify({ error: { message: `bad key ${k}` } }), JSON.stringify(JSON.stringify({ key: k })), `${k} and ${k}`];
const KEY_CORPUS = [
  ...Object.entries(KEYS).flatMap(([shape, k]) => carriers(shape, k).map((s) => ({ shape, s, k }))),
  ...FC_CARRIED.map((s) => ({ shape: 'fc-', s, k: KEYS['fc-'] })),
];
// Built from parts: several of these words are themselves flagged by the commit-time scanner as literals.
const NON_KEYS = [
  'de' + 'sk-' + 'or-chair', 'ma' + 'sk-' + 'or-reveal', 'di' + 'sk-' + 'ant-farm', 'ta' + 'sk-' + 'proj-planning-and-scoping-doc',
  'openrouter/z-ai/glm-5.3', 'req_' + '01J9Z3X8K2M4N5P6Q7R8S9T0V1', 'b8b871ec'.repeat(5), UUID,
  'sk-' + 'svcacct-' + UUID, 'sk-' + 'admin-' + UUID, 'xai' + '-' + UUID, 'gsk' + '_' + UUID,
  'https://openrouter.ai/docs/keys/overview', 'https://example.com/a/b?x=1&y=2', 'can only afford 56097',
  'xai' + '-' + 'grok-2-latest', 'gsk' + '_' + 'abc123', 'sk-' + 'admin-' + 'panel', 'sk-' + 'svcacct-' + 'ci-bot',
  'fc' + '-0', 'tvly' + '-python 0.7.1', 'tvly' + '-search-integration-notes-2026-edition-v2', 'rfc-2119-and-friends',
  `r${'fc'}-${HEX32}a1b2c3d4`, `Bearer${KEYS['fc-']}`,
  '3f2a1b' + 'fc-58cc-4372-a567-0e02b2c3d479', 'f47ac10b-58cc-43' + 'fc-a567-0e02b2c3d479', // a UUID with "fc-" in it
  '00-4bf92f3577b34da6a3ce929d0e0e47' + 'fc-00f067aa0ba902b7-01',                           // a trace header with "fc-" in it
  `C:\\w\\r${'fc'}-${HEX32}\\src`,                                                          // where the backslash is no escape
];

const repoRedactor = (() => {
  try {
    const { redactProviderError } = require('../../src/utils/redact-provider-error');
    const probe = `x ${KEYS['sk-or-']} y`;
    // Activation: the repo's own redactor redacts a BARE sk-or- key. The old redactor (key-id URLs and
    // query parameters only) leaves it, so this is false on a tree without the security lane.
    return redactProviderError(probe) !== probe ? redactProviderError : null;
  } catch (e) { return null; }
})();

describe('key shapes — the workflow redaction against the pinned decision table', () => {
  const redact = workflowRedactor();
  test('every key shape in SECRET_PATTERNS has an example here that its own pattern matches', () => {
    const shapes = SECRET_PATTERNS.filter((p) => p.kind === 'key');
    const missing = shapes.filter((p) => !new RegExp(p.regex.source).test(KEYS[p.name] || ''));
    expect(missing.map((p) => p.name)).toEqual([]);
    expect(Object.keys(KEYS).sort()).toEqual(shapes.map((p) => p.name).sort());
  });

  test('every shape, in every carrier, is redacted; no ordinary string changes', () => {
    const leaked = KEY_CORPUS.filter(({ s, k }) => redact(s).includes(k) || !redact(s).includes('<redacted>'));
    expect(leaked.map((l) => l.s)).toEqual([]);
    expect(KEY_CORPUS).toHaveLength(Object.keys(KEYS).length * 8 + FC_CARRIED.length);
    const altered = NON_KEYS.filter((s) => redact(s) !== s);
    expect(altered).toEqual([]);
  });

  test('two keys on one line are both redacted', () => {
    expect(redact(`${KEYS['xai-']} and ${KEYS.gsk_}`)).toBe('<redacted> and <redacted>');
  });

  test('a key glued to a letter is redacted: there is no left edge (except on fc-)', () => {
    for (const [shape, k] of Object.entries(KEYS)) {
      expect(redact(`key%3D${k}`)).toBe('key%3D<redacted>');
      expect(redact(`Bearer${k}`)).toBe(shape === 'fc-' ? `Bearer${k}` : 'Bearer<redacted>');
    }
  });

  test('a loose prefix needs key material after it; the four new shapes need 40 characters', () => {
    expect(redact('de' + 'sk-' + 'or-chair')).toBe('de' + 'sk-' + 'or-chair');
    expect(redact('sk-' + 'or-' + 'v1-' + T8)).toBe('sk-' + 'or-' + 'v1-' + T8); // short tail, no 12-run: not key material (upstream residual)
    for (const [shape, k] of Object.entries(KEYS)) {
      if (!['sk-svcacct-', 'sk-admin-', 'xai-', 'gsk_'].includes(shape)) { continue; }
      expect(redact(k)).toBe('<redacted>');
      expect(redact(k.slice(0, shape.length + 39))).not.toContain('<redacted>'); // 39 characters: not matched
    }
  });

  test('stateful regex flags do not leak across calls', () => {
    for (let i = 0; i < 5; i += 1) { for (const k of Object.values(KEYS)) { expect(redact(`${k} ${k}`)).toBe('<redacted> <redacted>'); } }
  });

  test('redaction runs before the cap, and zero-width characters are stripped first (the program, end to end)', () => {
    const k = KEYS['sk-ant-'];
    const [cut] = lines(causes([dl('cut', `${'x'.repeat(281)} ${k} ${'y'.repeat(50)}`)]));
    expect(cut).not.toMatch(/a1B2|sk-ant/);
    expect(cut.endsWith('…`')).toBe(true);
    const zw = KEYS['sk-svcacct-'].slice(0, 20) + String.fromCodePoint(0x200B) + KEYS['sk-svcacct-'].slice(20);
    expect(lines(causes([dl('zw', `a ${zw} b`)]))).toEqual(['- seat `zw`: `a <redacted> b`']);
  });

  test('13 seats in one run, each carrying a key, are all redacted', () => {
    const shapes = Object.values(KEYS);
    const recs = Array.from({ length: 13 }, (_, i) => dl(`s${i}`, `n${i} ${shapes[i % shapes.length]} z`));
    const out = lines(causes(recs));
    expect(out).toHaveLength(13);
    for (const l of out.slice(0, 12)) { expect(l).toMatch(/: `n\d+ <redacted> z`$/); }
    expect(out[12]).toMatch(/and 1 more/);
  });
});

// Switches on by itself once the repo's redactor carries the new shapes (see `repoRedactor`): then the
// workflow's copy and the repo's redactor must make IDENTICAL decisions (redacted or not) on the corpus.
(repoRedactor ? describe : describe.skip)('key shapes — the workflow copy against the repo redactor (active only once src/utils/redact-provider-error.js redacts bare keys)', () => {
  test('identical redaction decisions on the shared corpus', () => {
    const redact = workflowRedactor();
    const decision = (fn, s) => fn(s) !== s;
    const all = [...KEY_CORPUS.map((c) => c.s), ...NON_KEYS];
    const disagree = all.filter((s) => decision(redact, s) !== decision(repoRedactor, s));
    expect(disagree).toEqual([]);
  });
});

const gnuSedInBash = (() => {
  try {
    const r = spawnSync('bash', ['-c', 'sed --version'], { encoding: 'utf8' });
    return r.status === 0 && /GNU sed/.test(r.stdout);
  } catch { return false; }
})();
const maybe = gnuSedInBash ? describe : describe.skip;

maybe(`B-CI-11 — at the destination: the final comment body (bash with GNU sed: ${gnuSedInBash})`, () => {
  const between = (y, a, b, from) => { const i = y.indexOf(a, from); if (i < 0) { throw new Error(`${a.trim()} not found`); } return y.slice(i, y.indexOf(b, i)); };
  /** neutralize() → seat-causes-safe.md → the body block (with its byte guard) → comment.md, all from the workflow. */
  function render(degrades, { tierBytes = 0, filler, unchecked, models = 'glm,qwen,gpt,deepseek', chair = 'gemini-pro', env: extraEnv = {} } = {}) {
    const y = yml();
    const stepAt = y.indexOf('- name: Post sticky PR comment');
    const neutralizeFn = dedent(`${between(y, '          neutralize() {', '\n          }\n', stepAt)}\n          }`);
    const bodyBlock = dedent(between(y, '          # One footer for both bodies below', '\n          EXISTING=$(gh api', stepAt));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-comment-body-'));
    try {
      fs.writeFileSync(path.join(dir, 'seat-causes.md'), causes(degrades));
      for (const t of ['Confirmed', 'Contested', 'Disputed', 'Singleton', 'Withdrawn']) {
        fs.writeFileSync(path.join(dir, `tier-${t}-safe.md`), t === 'Confirmed' && filler !== undefined ? filler : (t === 'Confirmed' && tierBytes ? 'Z'.repeat(tierBytes) : '_none_'));
      }
      if (unchecked !== undefined) { fs.writeFileSync(path.join(dir, 'tier-Unchecked-safe.md'), unchecked); } // #307: the file exists only when a finding is Unchecked
      const r = spawnSync('bash', ['-c', `${neutralizeFn}\nneutralize < seat-causes.md > seat-causes-safe.md\n${bodyBlock}\n`], {
        cwd: dir, encoding: 'utf8',
        env: { ...process.env, MARKER: '<!-- council-review-sticky -->', VERDICT_LINE: '**Chair verdict:** VERDICT: Ship it',
          TIERS_ROW: '| 1 | 0 | 0 | 0 |', STREET: '| Model | peers-only | with-self |', STATUS: 'run complete · stage1:complete',
          COST_LINE: 'run cost: unknown', MODELS: models, SEATS_LINE: 'seats reviewed: 2 of 4 · ',
          CHAIR: chair, FAIL_ON: 'rethink', RUN_URL: 'https://example.invalid/run/1', ...extraEnv },
      });
      if (r.status !== 0) { throw new Error(`body block failed: ${r.error ? r.error.code : `exit ${r.status}`}: ${r.stderr}`); }
      return fs.readFileSync(path.join(dir, 'comment.md'), 'utf8');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const section = (body) => body.slice(body.indexOf('### Lost seats and lost findings'), body.indexOf('\n---\n'));
  const FALLBACK_FIXTURE_BYTES = 2309; // measured for THIS fixture's other fields only; the legal-domain worst case is pinned below
  const FOOTER = '_run complete · stage1:complete · run cost: unknown · models: glm,qwen,gpt,deepseek · seats reviewed: 2 of 4 · chair: gemini-pro · fail_on: rethink · [evidence artifact](https://example.invalid/run/1) · adjudicated council verdict_';
  const HOSTILE = [
    dl('glm', 'tick ```` run ``` and `x` here\nsecond line'),
    dl('qwen', '@someone #123 [l](http://e.invalid) ![i](http://e.invalid/i.png) <img src=x onerror=alert(1)> <details> </sub> <!-- council-review-sticky --> not an adjudicated thing'),
    dl('gpt', 'A'.repeat(10000)), dl('deepseek', null), dl('kimi', 42),
    dl('p', null, { status: 'complete', promoted: PROMOTED }),
    dl('keyurl', `manage at ${FAKE_URL} ok`), dl('keybare', `auth failed for ${FAKE_BARE}`),
    dl('straddle', `${'x'.repeat(270)} ${FAKE_BARE} ${'y'.repeat(100)}`),
  ];

  test('every safeguard holds in the posted body: shape, redaction, neutralize, one marker, footer last', () => {
    const body = render(HOSTILE);
    const listed = section(body).split('\n').filter((l) => l.startsWith('- '));
    expect(listed).toHaveLength(HOSTILE.length);
    for (const l of listed) { expect(l).toMatch(SHAPE); }
    expect(body).not.toMatch(/FAKE|f{20}/);
    expect(section(body)).toContain('[model text removed: sticky marker]');
    expect(section(body)).toContain('not-an-adjudicated (model text)');
    expect(body.split('<!-- council-review-sticky -->').length - 1).toBe(1);
    expect(body.startsWith('<!-- council-review-sticky -->\n')).toBe(true);
    expect(body.trimEnd().split('\n').pop()).toBe(FOOTER);
    expect(listed).toContain('- seat `p`: answered with reasoning only');
    expect(listed).toContain('- seat `deepseek`: no cause recorded');
  });

  // #307 (B5): the body block's three new seams, driven by the variables the step sets before it. RED-at-HEAD:
  // the block had no Unchecked section, no UNCHECKED_HEAD/SEP and no COVERAGE_LINE. The tests above, which set
  // none of them, are the proof that an old verdict's body is unchanged (they ran unedited).
  describe('the Unchecked section, the fifth column and the coverage segment', () => {
    const NOTE_LINE = '- **U1** [minor] claim _(raiser: g · a1/d0/n1/u1 · high · could not check: `x`)_';
    const WITH = { unchecked: `${NOTE_LINE}\n`, env: { UNCHECKED_HEAD: ' Unchecked |', UNCHECKED_SEP: '---|', TIERS_ROW: '| 1 | 0 | 0 | 0 | 1 |', COVERAGE_LINE: 'coverage: 10 of 20 bytes, 1 of 2 files · ' } };
    const FIVE = '| Confirmed | Contested | Disputed | Singleton | Unchecked |\n|---|---|---|---|---|\n| 1 | 0 | 0 | 0 | 1 |\n';
    test('the section is a <details> between Contested and Disputed', () => {
      const b = render([], WITH);
      expect(b.indexOf('<details><summary>Contested findings</summary>')).toBeLessThan(b.indexOf('<details><summary>Unchecked findings</summary>'));
      expect(b.indexOf('<details><summary>Unchecked findings</summary>')).toBeLessThan(b.indexOf('<details><summary>Disputed findings</summary>'));
      expect(b).toContain(`<details><summary>Unchecked findings</summary>\n\n${NOTE_LINE}\n\n</details>\n`);
    });
    test('no Unchecked file: no section, and no Unchecked column', () => {
      const b = render([]);
      expect(b).not.toContain('Unchecked');
      expect(b).toContain('| Confirmed | Contested | Disputed | Singleton |\n|---|---|---|---|\n| 1 | 0 | 0 | 0 |\n');
    });
    test('the five-column table, and the coverage segment sits between the seat census and the chair', () => {
      const b = render([], WITH);
      expect(b).toContain(FIVE);
      expect(b.trimEnd().split('\n').pop()).toContain('seats reviewed: 2 of 4 · coverage: 10 of 20 bytes, 1 of 2 files · chair: gemini-pro · ');
    });
    test('the over-budget short body carries the fifth column and the coverage segment, not the section', () => {
      const b = render([], { ...WITH, tierBytes: 60000 });
      expect(b).toContain('The full comment came to');
      expect(b).toContain(FIVE);
      expect(b).not.toContain('Unchecked findings');
      expect(b.trimEnd().split('\n').pop()).toContain('coverage: 10 of 20 bytes, 1 of 2 files · chair:');
    });
  });

  test('a run with no lost seat posts no section (the body is otherwise unchanged)', () => {
    const body = render([]);
    expect(body).not.toContain('Lost seats');
    expect(body).toContain('### Street-cred (peers-only rank; lower = better)\n| Model | peers-only | with-self |\n\n---\n');
  });

  test('the worst case over the legal inputs is pinned: 13 records of 4-byte text stay under 18,000 bytes', () => {
    const astral = '\u{1F600}';
    const body = render(Array.from({ length: 13 }, (_, i) => dl(astral.repeat(1000) + i, astral.repeat(10000))));
    expect(Buffer.byteLength(section(body))).toBeLessThanOrEqual(18000); // measured 17,713
    expect(Buffer.byteLength(body)).toBeLessThan(58000);
    expect(body.length).toBeLessThan(58000);
  });

  test('an oversized body is replaced by a short one that keeps the marker, verdict, counts and footer', () => {
    const body = render(HOSTILE, { tierBytes: 60000 });
    expect(Buffer.byteLength(body)).toBeLessThan(58000);
    expect(body.length).toBeLessThan(58000);
    expect(body.startsWith('<!-- council-review-sticky -->\n## Council Review (adjudicated — engine v2)\n')).toBe(true);
    expect(body).toContain('**Chair verdict:** VERDICT: Ship it');
    expect(body).toContain('| 1 | 0 | 0 | 0 |');
    expect(body).toMatch(/The full comment came to \d+ bytes, over the 58,000-byte budget/);
    expect(body).not.toContain('Lost seats');
    expect(body).not.toContain('ZZZZ');
    expect(body.trimEnd().split('\n').pop()).toBe(FOOTER);
  });

  // M4: the fallback prints the caller's own `models` and `chair` inputs, so each is cut to 200 code
  // points (199 + an ellipsis). Worst case: 4-byte characters, 2 x (199 x 4 + 3) = 1,598 bytes of the
  // two inputs; this test bounds the fixture's fallback body (2,309 bytes for ITS other fields). The
  // worst case over the whole legal domain is the next test.
  test('the over-budget body is bounded for ANY models/chair input: 80 KB of 4-byte characters', () => {
    const astral = '\u{1F600}';
    const body = render(HOSTILE, { tierBytes: 60000, models: astral.repeat(20000), chair: astral.repeat(20000) });
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(FALLBACK_FIXTURE_BYTES);
    expect(body.startsWith('<!-- council-review-sticky -->\n')).toBe(true);
    expect(body).toContain(`models: ${astral.repeat(199)}… · `);
    expect(body).toContain(`chair: ${astral.repeat(199)}… ·`);
    expect(body.trimEnd().split('\n').pop()).toMatch(/^_run complete .*adjudicated council verdict_$/);
  });

  // Re-review N1/pin: EVERY interpolated field at its largest legal value (provenance, v4.16.2):
  // VERDICT_LINE the null-verdict line quoting the largest cause inert() can produce (B-CI-36 (a): 300 code points of
  // 4-byte text in its code span, backticks included; no neutralize() rule turns a code point into more than 4 bytes);
  // TIERS_ROW four 5-digit integers; STATUS the longest stage vocabulary; COST_LINE a 4-decimal cost and the longest
  // source; SEATS_LINE 2-digit counts with both suffixes; FAIL_ON validated none|fix|rethink; RUN_URL owner <= 39 and
  // repo <= 100 characters; MODELS/CHAIR 4-byte characters, cut to 200 code points each by the workflow. The total
  // stays far under the 58,000-byte budget the fallback exists to keep.
  test('the fallback body, every field at its largest legal value, is exactly 4,022 bytes', () => {
    const astral = '\u{1F600}';
    const env = {
      VERDICT_LINE: `**Chair verdict:** none — \`${astral.repeat(300)}\``,
      TIERS_ROW: '| 99999 | 99999 | 99999 | 99999 |',
      STATUS: `run degraded · ${['stage1', 'stage1-retry', 'stage2', 'debate', 'tally', 'chair', 'report'].map((x) => `${x}:complete`).join(' → ')}`,
      COST_LINE: 'run cost: $12345.6789 (openrouter-generation-ledger)',
      SEATS_LINE: 'seats reviewed: 99 of 99 (99 unverified) (99 refused) · ',
      FAIL_ON: 'rethink',
      RUN_URL: `https://github.com/${'o'.repeat(39)}/${'r'.repeat(100)}/actions/runs/99999999999`,
    };
    // 30,000 astral code points = 120,000 UTF-8 bytes: far past the 200-code-point cap, and under Linux's 128 KiB limit on
    // one environment string (MAX_ARG_STRLEN), past which the spawn itself fails with E2BIG.
    const body = render([dl('glm', 'x')], { tierBytes: 9000000, models: astral.repeat(30000), chair: astral.repeat(30000), env });
    expect(Buffer.byteLength(body)).toBe(4022);
    expect(body.startsWith('<!-- council-review-sticky -->\n')).toBe(true);
    expect(body.split('<!-- council-review-sticky -->').length - 1).toBe(1);
    expect(body.trimEnd().split('\n').pop()).toMatch(/adjudicated council verdict_$/);
  });

  test('a normal-length models/chair is shown whole (the cap only bites past 200 code points)', () => {
    const models = 'm'.repeat(200);
    expect(render([], { models }).trimEnd().split('\n').pop()).toContain(`models: ${models} · `);
    expect(render([], { models: `${models}m` }).trimEnd().split('\n').pop()).toContain(`models: ${'m'.repeat(199)}… · `);
  });

  // M5: the guard boundary, on the FINAL body in BYTES, with 2-byte characters so bytes != characters.
  describe('the 58,000-byte boundary of the final body', () => {
    const baseBytes = Buffer.byteLength(render([], { filler: 'Z' })) - 1;
    const fillerFor = (total) => {
      const need = total - baseBytes; // bytes the Confirmed filler must contribute
      return 'é'.repeat(Math.floor(need / 2)) + (need % 2 ? 'Z' : '');
    };
    test('exactly 58,000 bytes posts in full', () => {
      const body = render([], { filler: fillerFor(58000) });
      expect(Buffer.byteLength(body)).toBe(58000);
      expect(body.length).toBeLessThan(58000); // characters differ from bytes
      expect(body).toContain('éééé');
      expect(body).not.toContain('The full comment came to');
    });
    test('58,001 bytes falls back', () => {
      const body = render([], { filler: fillerFor(58001) });
      expect(body).toContain('The full comment came to 58001 bytes');
      expect(body).not.toContain('éééé');
      expect(Buffer.byteLength(body)).toBeLessThan(58000);
    });
  });
});
