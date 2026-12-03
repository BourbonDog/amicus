// tests/utils/redaction-perimeter.test.js
'use strict';

/**
 * #256 / council #264 r2 (HQ4, finding D4) — THE REDACTION PERIMETER, PINNED.
 *
 * The earlier comment asserted "the two seams where provider prose enters a
 * death reason, and no more". deepseek's objection was not that the claim was
 * wrong; it was that the claim was UNVERIFIABLE from the diff — a third entry
 * point could appear and nothing would notice, because a claim in a comment is
 * not a check.
 *
 * So this file makes it one. It enumerates every site that assigns a leg's
 * death reason in `src/headless.js` and `src/sidecar/fanout-leg*.js`, classifies
 * each by WHERE ITS TEXT COMES FROM, and asserts the multiset is exactly the
 * known one. A new assignment site — or an old one whose source changes —
 * produces an unrecognised entry and reddens this test, instead of silently
 * bypassing `redactProviderError`.
 *
 * The perimeter, stated once so the classification below has something to mean:
 *   ENGINE-AUTHORED text (a provider can put anything in it, including a key
 *   identifier) enters at these sites, and every one redacts:
 *     - the assistant message's own error, in the poll loop;
 *     - the engine-log excerpt a no-output backstop folds in
 *       (`engineErrorExcerptSafe`, which redacts at its own seam);
 *     - the engine's SESSION STATUS (a retry `message`, a probe `detail`), on both
 *       backstop sites and on RETRY_BEYOND_DEADLINE, redacted at its one render
 *       site, `session-status.js :: formatSessionStatusSuffix` (#263-B1).
 *   Everything else is AMICUS-AUTHORED: a fixed string, a template amicus
 *   writes, an HTTP/Node error message, or a routing diagnosis. Those carry no
 *   provider prose, so they are not redacted — and if one ever starts to, this
 *   test is where it is noticed.
 */

const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf-8');

/**
 * Classify one right-hand side by the ORIGIN of the text it puts in the reason.
 * An unrecognised shape is deliberately returned verbatim so the failure message
 * names the new site instead of a generic count mismatch.
 */
function classify(rhs) {
  const s = rhs.trim();
  if (/^null\b/.test(s)) { return 'declaration'; }
  if (s.includes('redactProviderError(')) { return 'ENGINE:redacted'; }
  // #251 item 1: `noOutputBackstopReason(` rather than `noOutputBackstopReason()` —
  // both firing sites now hand it the status they already read and the extension
  // record. NOT a new site and NOT a new text origin: the record's clause is built
  // from numbers amicus measured, a sanitised status identifier and an ISO timestamp
  // amicus formatted (utils/no-output-backstop.js :: formatBackstopExtensionClause).
  // The engine-authored inputs on this path are the engine-log excerpt (redacted at
  // its own seam) and the session clause's retry `message` (redacted, then sanitised,
  // at render in session-status.js, #263-B1); the extension clause carries only a sanitised type identifier,
  // integers and an amicus-formatted timestamp.
  if (s.includes('noOutputBackstopReason(')) { return 'AMICUS:backstop (engine-log excerpt redacted at its own seam)'; }
  // Council #269 r1 (A1/B1/C2): the decision block's own catch kills under the backstop's
  // name instead of letting a throw be retried as a poll failure. It calls the PURE
  // module-scope formatter (not the closure — the closure does I/O, and this site is
  // already handling a failure), with no engine-log excerpt and no skew: its only variable
  // text is `decisionErr.message`, an amicus-authored exception from amicus's own decision
  // code, carried through `probeUnknown` and sanitised at render by `collapseExcerpt`
  // (utils/session-status.js). The load-bearing reason no provider prose reaches it:
  // `sessionStatusSafe` converts every engine/SDK rejection into a `probeUnknown` RETURN,
  // never a throw, and the decision is pure — so the only throwable inside the block is
  // amicus's own code. A NEW site, deliberately classified, not a shape that slipped in.
  if (s.includes('formatNoOutputBackstopReason(')) { return 'AMICUS:backstop decision failure (no engine text)'; }
  if (s.includes('promptResult.providerError')) { return 'AMICUS:client-boundary synthetic'; }
  if (s.includes('formatOutputLengthReason(')) { return 'AMICUS:output-length'; }
  // F4: the census sees only `sessionError` on the first line; the next line carries the
  // SDK's own error text, redacted since #263-B1 (pinned in the engine-log test below).
  if (s.startsWith('sessionError')) { return 'POLL:failure fallback (SDK error text redacted)'; }
  // #263-B1: a template that renders the ENGINE's session status. Its `s` is the raw
  // engine status, whose `message` is provider prose, redacted at render inside
  // session-status.js :: formatSessionStatusSuffix (pinned in a test below).
  // Checked BEFORE the template arm: starting with a backtick says nothing about origin.
  if (s.includes('formatSessionStatusSuffix(')) { return 'ENGINE:redacted at render (session-status.js)'; }
  if (s.startsWith('`')) { return 'AMICUS:template'; }
  return `UNCLASSIFIED: ${s.slice(0, 80)}`;
}

describe('#256 the redaction perimeter is enumerated, not asserted', () => {
  test('src/headless.js assigns a death reason at exactly these sites', () => {
    const src = read('src/headless.js');
    const sites = [...src.matchAll(/sessionError\s*=(?!=)([^\n]*)/g)].map((m) => classify(m[1]));

    // ⚠️ A CHANGE HERE IS A DESIGN DECISION, NOT A TEST FIX. Adding a site means
    // deciding whether its text can carry provider prose; if it can, it belongs
    // behind redactProviderError BEFORE this list grows.
    expect(sites).toEqual([
      'declaration',
      'AMICUS:backstop (engine-log excerpt redacted at its own seam)',  // pre-send firing site
      'AMICUS:client-boundary synthetic',                                // #37
      'ENGINE:redacted',                                                 // the assistant message's error
      'ENGINE:redacted at render (session-status.js)',                   // RETRY_BEYOND_DEADLINE (#263-B1)
      'AMICUS:backstop (engine-log excerpt redacted at its own seam)',  // poll-loop firing site
      'AMICUS:backstop decision failure (no engine text)',                // #269 r1 A1/B1/C2
      'AMICUS:template',                                                 // tool-call stall
      'POLL:failure fallback (SDK error text redacted)',                 // F4 (#263-B1)
      'AMICUS:output-length',                                            // #218 PR 3
    ]);

    // Two sites take engine prose directly, and both redact: the assistant message's error
    // at entry, and RETRY_BEYOND_DEADLINE's session clause at render (#263-B1). The two
    // backstop sites carry the same session clause; see the session-status test below.
    expect(sites.filter((s) => s.startsWith('ENGINE:'))).toEqual(
      ['ENGINE:redacted', 'ENGINE:redacted at render (session-status.js)']);
    expect(sites.filter((s) => s.startsWith('UNCLASSIFIED'))).toEqual([]);
  });

  test('the engine-log excerpt redacts at its own seam, which is the second entry point', () => {
    // Lane sec (2026-12-03): the excerpt is also redacted INSIDE the reader, before its
    // 200-character cut, so no id fragment survives the cut (tests/engine-log.test.js X1).
    expect(read('src/utils/engine-log-tail.js'))
      .toContain('collapseExcerpt(redactProviderError(extractMessage(line)))');
    const src = read('src/headless.js');
    // The backstop reason folds this in, so redacting it HERE covers both of the
    // backstop's firing sites with one call.
    expect(src).toMatch(/return redactProviderError\(engineErrorForSession\(/);
    // And those two, plus the F4 poll-failure message (#263-B1), are the only three
    // CALLS in the file: entry points, not consumers.
    // (The destructuring `require` names the symbol without calling it.)
    expect(src.match(/redactProviderError\(/g)).toHaveLength(3);
    expect(src).toContain('consecutive times: ${redactProviderError(pollError.message)}`');
  });

  test('the session clause redacts engine text BEFORE truncating it (#263-B1)', () => {
    // The third entry: both backstop sites and RETRY_BEYOND_DEADLINE render the engine's
    // status through this one function. Redact-then-truncate is the order that matters:
    // a cut inside a key id leaves a fragment under the redactor's 32-character floor.
    const src = read('src/utils/session-status.js');
    expect(src).toContain('collapseExcerpt(redactProviderError(status.detail), MAX_STATUS_MESSAGE_CHARS)');
    expect(src).toContain('collapseExcerpt(redactProviderError(status.message), MAX_STATUS_MESSAGE_CHARS)');
  });

  test('src/sidecar/fanout-leg*.js builds a leg error only from amicus-authored text', () => {
    // Every leg attempt — first AND retry — runs through runSingleAttempt here,
    // which is why the two headless.js seams cover both. These two sites are the
    // only places this module puts text in a leg's `error`.
    const src = read('src/sidecar/fanout-leg.js');
    const sites = [...src.matchAll(/\berror:\s*([^,\n]*)/g)].map((m) => m[1].trim());
    expect(sites).toEqual([
      'message',       // buildRoutingFailureLeg: toCliMessage, then redactProviderError (B-SEC-5)
      'err.message',   // a thrown Node/HTTP error, amicus-observed
    ]);
    // buildRoutingFailureLeg sits OUTSIDE the headless.js seams by construction: it
    // never calls runHeadless. Its text is amicus-authored today, and it redacts its
    // own message anyway (B-SEC-5), so a provider string that ever reaches a
    // RouteResult field cannot ride out of it unredacted.
    expect(src).toContain("const { toCliMessage } = require('../utils/route-error')");
    expect(src).toContain('const message = redactProviderError(toCliMessage(leg.routeResult));');
    expect(read('src/sidecar/fanout-leg-fallback.js')).not.toMatch(/\berror:\s/);
  });

  test('B-SEC-5, by value: a key id planted in a RouteResult field never reaches the leg error', () => {
    const { buildRoutingFailureLeg } = require('../../src/sidecar/fanout-leg');
    // Obviously fake: 'FAKE' plus 60 zeros, in the redactor's `/keys/<id>` shape.
    const FAKE_ID = `FAKE${'0'.repeat(60)}`;
    const doc = buildRoutingFailureLeg({
      leg: { modelInput: 'm', routeResult: { kind: 'error', requested: 'm', reason: 'local_endpoint_unreachable',
        suggestions: [], hint: `Check https://openrouter.ai/keys/${FAKE_ID}` } },
      legId: 'L1', waveId: 'W1', quiet: true,
    });
    expect(doc.error).toBe('The local endpoint didn\'t respond. (requested "m")\nCheck https://openrouter.ai/keys/<redacted>');
    expect(JSON.stringify(doc)).not.toContain(FAKE_ID);
  });
});

/**
 * N-01 (owner decision 2026-12-03): the `lateError` rider carries the same engine text as the poll loop's
 * death reason, so it is part of this perimeter. It redacts BEFORE its 800-character cap (a cut inside a
 * key leaves a fragment under the redactor's floor), and headless.js builds it at exactly one site.
 */
describe('N-01: the late-error rider is inside the redaction perimeter', () => {
  test('late-error.js redacts, then caps', () => {
    expect(read('src/utils/late-error.js'))
      .toContain('collapseExcerpt(redactProviderError(rawText(raw)), LATE_ERROR_MAX_CHARS)');
  });

  test('headless.js builds the rider once, from sessionError, and adds no redactor call of its own', () => {
    const src = read('src/headless.js');
    expect(src.match(/lateErrorRider\(/g)).toHaveLength(1);
    expect(src).toContain("...require('./utils/late-error').lateErrorRider(mirror.errorAfterText === true ? sessionError : null),");
    expect(src.match(/redactProviderError\(/g)).toHaveLength(3);
  });
});
