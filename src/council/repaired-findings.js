// src/council/repaired-findings.js
'use strict';

/**
 * @module council/repaired-findings
 * A review whose findings list was repaired carries the list that is counted: the judges and the
 * chair read the review's text, and would otherwise see each repaired claim as one index line.
 */

const { normalizeUnchecked } = require('./unchecked');

/** Nothing else a finding carries is printed: an extra key could name a model to the judges. */
const PRINTED_KEYS = ['id', 'severity', 'claim', 'location', 'rationale', 'unchecked'];

/**
 * The line that closes the code fence `text` ends inside, or null. CommonMark's rule; the opener's
 * indent is kept, so a viewer that ignores indented fences (md-lite) ignores this line too.
 * shortcut: a ```json line inside an open ``` block is content here but a closer to md-lite; a review
 * cut right there would hide the heading in the Workspace only. Track md-lite's reading if it is seen.
 */
function openFenceCloser(text) {
  let open = null;
  for (const line of text.split(/\r?\n/)) {
    const [, lead, run, rest] = /^( {0,3}(?:(?:[-*+]|\d{1,9}[.)]) +)?)(`{3,}|~{3,})(.*)$/.exec(line) || []; // a fence may open on a list item's own line
    if (!run) { continue; }
    if (!open) {
      if (run[0] === '~' || !rest.includes('`')) { open = { indent: lead.replace(/\S/g, ' '), run }; }
    } else if (!lead.trim() && run.startsWith(open.run) && !rest.trim()) { open = null; }
  }
  return open && open.indent + open.run;
}

/**
 * @param {string} text the seat's own review, kept whole and first (an unclosed code fence is closed after it)
 * @param {Array<object>} findings the validated repaired findings
 * @param {{unverified: boolean}} opts `unverified`: there was no original count to check against
 * @returns {string}
 */
function withCountedFindings(text, findings, { unverified }) {
  const said = 'The findings list in this review was missing or not in the required form, so its author was asked to send it again.'
    // Named mutant "EMPTYBLOCK": replace `findings.length ?` with `true ?`; reddens tests/council/repaired-findings.test.js "no findings: said so, and no block".
    + (findings.length ? ' This is the list that was sent, and the one that is counted.' : ' The new list has no findings.')
    // Named mutant "UNVERIFIEDSILENT": replace `unverified ?` with `false ?`; reddens tests/council/repaired-findings.test.js "unverified: one more sentence".
    + (unverified ? ' Nothing could check it against the text above.' : '');
  const printed = findings.map((f) => Object.fromEntries(PRINTED_KEYS
    // Named mutant "ALLKEYS": replace this map and filter with `Object.entries(f)`; reddens tests/council/repaired-findings.test.js "only the known ones, in a fixed order: nothing else reaches the anonymous bundle".
    .map((k) => [k, k === 'unchecked' ? normalizeUnchecked(f[k]) ?? undefined : f[k]])
    .filter(([, v]) => v !== undefined)));
  const list = findings.length ? `\n\n\`\`\`json\n${JSON.stringify({ findings: printed }, null, 2)}\n\`\`\`` : '';
  // Named mutant "FENCELEFTOPEN": replace `openFenceCloser(text)` with `null`; reddens tests/council/repaired-findings.test.js "with a list: the fence is closed before the section".
  const closer = openFenceCloser(text);
  return `${text}${closer ? `\n${closer}` : ''}\n\n--- FINDINGS AS COUNTED ---\n\n${said}${list}`;
}

module.exports = { withCountedFindings };
