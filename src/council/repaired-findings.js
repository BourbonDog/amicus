// src/council/repaired-findings.js
'use strict';

/**
 * @module council/repaired-findings
 * A review whose findings list was repaired carries the list that is counted: the judges and the
 * chair read the review's text, and would otherwise see each repaired claim as one index line.
 */

/**
 * @param {string} text the seat's own review, kept whole and first
 * @param {Array<object>} findings the validated repaired findings
 * @param {{unverified: boolean}} opts `unverified`: there was no original count to check against
 * @returns {string}
 */
function withCountedFindings(text, findings, { unverified }) {
  const said = 'The findings list in this review was missing or could not be read, so its author was asked to send it again.'
    // Named mutant "EMPTYBLOCK": replace `findings.length ?` with `true ?`; reddens tests/council/repaired-findings.test.js "no findings: said so, and no block".
    + (findings.length ? ' This is the list that was sent, and the one that is counted.' : ' The new list has no findings.')
    // Named mutant "UNVERIFIEDSILENT": replace `unverified ?` with `false ?`; reddens tests/council/repaired-findings.test.js "unverified: one more sentence".
    + (unverified ? ' Nothing could check it against the text above.' : '');
  const list = findings.length ? `\n\n\`\`\`json\n${JSON.stringify({ findings }, null, 2)}\n\`\`\`` : '';
  return `${text}\n\n--- FINDINGS AS COUNTED ---\n\n${said}${list}`;
}

module.exports = { withCountedFindings };
