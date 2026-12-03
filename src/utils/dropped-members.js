/**
 * @module utils/dropped-members
 * ONE home for the sentence that says a council preset member was not seated.
 *
 * `council/run-degrade.js :: noteDroppedMembers` builds its degrade record's
 * `what` from `droppedMemberWhat` and its `why` from `droppedMemberReason`; the
 * fanout surfaces (`cli-handlers-fanout.js :: handleFanout`,
 * `mcp-server.js :: amicus_fanout`) print `droppedMemberLine`. A second
 * spelling of this sentence is a defect: change it here.
 *
 * The member is a raw config string and the reason is caller data, so both
 * ride `text-sanitize.js :: safeFragment` (the house sanitizer for one quoted
 * value: no escapes, no bidi, one line, capped). For every real alias and both
 * reasons `classifyCouncilMembers` emits, the output is byte-identical.
 */

'use strict';

const { safeFragment } = require('./text-sanitize');

/**
 * @param {{member: string}} dm
 * @returns {string} e.g. `seat gpt-pro was not seated`
 */
function droppedMemberWhat(dm) { return `seat ${safeFragment(dm.member)} was not seated`; }

/**
 * @param {{reason: string}} dm
 * @returns {string} the reason, sanitized like the member
 */
function droppedMemberReason(dm) { return safeFragment(dm.reason); }

/**
 * @param {{member: string, reason: string}} dm
 * @returns {string} `<what> — <reason>`, the shape `utils/degrade.js :: formatDegrade` prints
 */
function droppedMemberLine(dm) { return `${droppedMemberWhat(dm)} — ${droppedMemberReason(dm)}`; }

module.exports = { droppedMemberWhat, droppedMemberReason, droppedMemberLine };
