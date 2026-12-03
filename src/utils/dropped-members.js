'use strict';

/**
 * @module utils/dropped-members
 * ONE home for the sentence that says a council preset member was not seated.
 * `council/run-degrade.js :: noteDroppedMembers` builds its degrade record's
 * `what` from `droppedMemberWhat`; the fanout surfaces
 * (`cli-handlers-fanout.js :: handleFanout`, `mcp-server.js :: amicus_fanout`)
 * print `droppedMemberLine`. A second spelling of this sentence is a defect:
 * change it here.
 */

/**
 * @param {{member: string}} dm
 * @returns {string} e.g. `seat gpt-pro was not seated`
 */
function droppedMemberWhat(dm) { return `seat ${dm.member} was not seated`; }

/**
 * @param {{member: string, reason: string}} dm
 * @returns {string} `<what> — <reason>`, the shape `utils/degrade.js :: formatDegrade` prints
 */
function droppedMemberLine(dm) { return `${droppedMemberWhat(dm)} — ${dm.reason}`; }

module.exports = { droppedMemberWhat, droppedMemberLine };
