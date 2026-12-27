'use strict';

/**
 * @module council/residual-risk
 * Issue 378: a task chair can close with "RESIDUAL RISK: none" while a claim
 * its answer may rest on could not be verified. The chair's text is not
 * edited; the run says so in an info note. Pure.
 */

const { UNVERIFIABLE, UNCHECKED_TIER } = require('./unchecked');

// "residual risk" or "residual risks", punctuation/markup, then "none" (not "none of" on one line). A heading that repeats the words is matched from its last copy.
const SAYS_NONE = /residual risks?\W*none\b(?![ \t*_]+of\b)/i;

/** @param {?string} text the chair's synthesis */
function saysNoResidualRisk(text) {
  return typeof text === 'string' && SAYS_NONE.test(text);
}

/**
 * @param {{intent: ?string, chairText: ?string, record: {findings: Array<object>}}} args
 * @returns {?object} a `degrade.note` argument, or null
 */
function residualRiskNote({ intent, chairText, record }) {
  if (intent !== 'task' || !saysNoResidualRisk(chairText)) { return null; }
  const open = record.findings
    .filter(f => f.tier === UNCHECKED_TIER
      || (f.adjudications || []).some(a => a.verdict === UNVERIFIABLE))
    .map(f => f.id);
  if (open.length === 0) { return null; }
  return {
    kind: 'info', channel: 'residual-risk-none',
    what: 'the chair reported no residual risk',
    why: `could not be verified: ${open.join(', ')}`,
    effect: 'check those claims yourself before relying on the answer',
  };
}

module.exports = { saysNoResidualRisk, residualRiskNote };
