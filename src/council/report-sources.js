// src/council/report-sources.js
'use strict';

/**
 * @module council/report-sources
 * The report's "Sources each seat opened" section, in both formats (issue 379). Addresses are plain text, never links.
 */

const { sanitizeSources } = require('../utils/leg-sources');
const { SOURCES_NOTE, describeSources } = require('./source-lines');

const HEADING = 'Sources each seat opened';

/**
 * The model's field. A verdict.json can be edited by hand, so a malformed row is dropped.
 * @param {object} verdict
 * @returns {{sources: object[], sourcesUnread?: number}|{}} {} when no row is usable, so the report is unchanged
 */
function sourcesField(verdict) {
  // Named mutant "SOURCESUNCHECKED": drop `.map(sanitizeSources)`; reddens tests/council/report-sources.test.js "only malformed rows".
  const rows = Array.isArray(verdict.sources) ? verdict.sources.map(sanitizeSources).filter(r => r?.seat) : [];
  if (!rows.length) { return {}; }
  const unread = verdict.sources.length - rows.length;
  return { sources: rows, ...(unread && { sourcesUnread: unread }) };
}

/** So a dropped row does not read as a seat that had no web tools. */
function unreadLine(n) {
  return `${n} seat ${n === 1 ? 'record' : 'records'} in verdict.json could not be read and ${n === 1 ? 'is' : 'are'} not shown.`;
}

/** Each seat's name, headline and lists. The weak list is left out: its words are already on the opened items. */
function described(rows) {
  return rows.map(r => {
    const { headline, lists } = describeSources(r);
    return { seat: r.seat, headline, lists: lists.filter(l => l.key !== 'weak') };
  });
}

/** `url (words)` with the address in a code span. An address holds no space, and a backtick would end the span. */
function codeItem(item) {
  const [url, ...words] = item.split(' ');
  // Named mutant "SOURCESBACKTICK": drop the replace; reddens tests/council/report-sources.test.js "a backtick in an address cannot end its code span".
  return [`\`${url.replace(/`/g, '%60')}\``, ...words].join(' ');
}

/**
 * @param {object[]} [rows] from sourcesField
 * @param {number} [unread] from sourcesField
 * @returns {string[]} lines for report-md.js, [] without rows
 */
function sourcesMd(rows, unread) {
  if (!rows) { return []; }
  const out = [`## ${HEADING}\n`, `${SOURCES_NOTE}\n`];
  for (const { seat, headline, lists } of described(rows)) {
    out.push(`**${seat}**: ${headline}\n`);
    for (const l of lists) { out.push(`- ${l.label}:`, ...l.items.map(i => `  - ${codeItem(i)}`)); }
    if (lists.length) { out.push(''); }
  }
  if (unread) { out.push(`${unreadLine(unread)}\n`); }
  return out;
}

/**
 * @param {object[]|undefined} rows from sourcesField
 * @param {(s: string) => string} esc report-html.js's escaper
 * @param {number} [unread] from sourcesField
 * @returns {string} '' without rows
 */
function sourcesHtml(rows, esc, unread) {
  if (!rows) { return ''; }
  const seats = described(rows).map(({ seat, headline, lists }) => {
    // Named mutant "SOURCESRAWHTML": `i` for `esc(i)`; reddens tests/council/report-sources.test.js "markup in an address and a seat name is escaped".
    const body = lists.map(l => `<p>${esc(l.label)}:</p><ul style="overflow-wrap:anywhere">${l.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
    return `<p><strong>${esc(seat)}</strong>: ${esc(headline)}</p>` + (body && `<details><summary>Addresses for ${esc(seat)}</summary>${body}</details>`);
  }).join('');
  return `\n<h2>${HEADING}</h2><p class="legend">${SOURCES_NOTE}</p>${seats}${unread ? `<p>${unreadLine(unread)}</p>` : ''}`;
}

module.exports = { sourcesField, sourcesMd, sourcesHtml };
