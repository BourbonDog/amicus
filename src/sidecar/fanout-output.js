// src/sidecar/fanout-output.js
'use strict';
const { formatCost } = require('../utils/pricing');
const { formatDuration } = require('../utils/format-duration');
const { promotedFacts, reasoningOnlyAnswerNote } = require('../council/promoted'); // #257 R1: the one note, from its one home
const { lateErrorNote, lateErrorText } = require('../utils/late-error'); // N-01: the one late-error note; the text form redacts to one line

/**
 * @module fanout-output
 * Human-readable rendering of a wave document (the non-JSON default for
 * `amicus fanout` stdout and `amicus read <waveId>`).
 */

/** Format ms as "1m5s" / "42s" (shared helper; "-" placeholder for null). */
function fmtDuration(ms) {
  return formatDuration(ms, '-');
}

/**
 * Render a wave document for humans: per-leg sections in order, then a footer.
 * @param {object} wave - Wave document (result-schema shape)
 * @returns {string}
 */
function formatWaveHuman(wave) {
  const lines = [];
  for (const leg of wave.legs) {
    const label = leg.modelInput || leg.model || leg.taskId;
    lines.push(`${'─'.repeat(8)} ${label} (${leg.taskId}) ${'─'.repeat(8)}`);
    if (leg.summary && leg.summary.trim()) {
      if (['error', 'crashed'].includes(leg.status)) { lines.push(`[${leg.status}: ${lateErrorText(leg.error) || 'Unknown error'}]`); } // else its text reads as an answer
      lines.push(leg.summary.trim());
      // #257 R1 (owner decision 2026-12-03): a promoted leg's text is its reasoning; say so in its own section.
      const note = reasoningOnlyAnswerNote(promotedFacts(leg));
      if (note) { lines.push(note); }
      const late = lateErrorNote(leg.lateError); // N-01: after the reasoning-only note, as on solo stderr
      if (late) { lines.push(late); }
    } else {
      lines.push(`(no output) [${leg.status}${leg.error ? `: ${leg.error}` : ''}]`);
    }
    lines.push('');
  }
  if (wave.error) { lines.push(`Error: ${wave.error}`); }
  // #61 whole-branch review FIX 2: advisory per-leg migration notices (no
  // routing effect) surfaced here since fanout has no CLI-single stderr path.
  if (Array.isArray(wave.notices) && wave.notices.length) {
    for (const notice of wave.notices) { lines.push(`Notice: ${notice}`); }
  }
  lines.push('─'.repeat(40));
  const counts = wave.counts || { complete: '?', total: '?' };
  lines.push(`Wave ${wave.waveId}: ${wave.status} — ${counts.complete}/${counts.total} complete in ${fmtDuration(wave.durationMs)}`);
  lines.push(`  Wave cost: ${formatCost(wave.usage && wave.usage.cost)}`);
  for (const leg of wave.legs) {
    const label = leg.modelInput || leg.model || leg.taskId;
    lines.push(`  ${leg.taskId}  ${String(label).padEnd(12)} ${String(leg.status).padEnd(9)} ` +
      `${String(fmtDuration(leg.durationMs)).padEnd(7)} ${formatCost(leg.usage && leg.usage.cost)}`);
  }
  return lines.join('\n');
}

/**
 * formatWaveHuman for a terminal (`amicus fanout` and its retry without --json): the leg summaries are model
 * text, so the report goes through the terminal pass `amicus read` uses (council/run-text.js :: runTextBlock).
 * @param {object} wave
 * @returns {string}
 */
function formatWaveTerminal(wave) {
  return require('../council/run-text').runTextBlock(formatWaveHuman(wave));
}

module.exports = { formatWaveHuman, formatWaveTerminal, fmtDuration };
