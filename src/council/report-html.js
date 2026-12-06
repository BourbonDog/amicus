// src/council/report-html.js
'use strict';

/**
 * @module council/report-html
 * Self-contained HTML renderer for the council report (inline CSS, no server,
 * tier-colored rows). Consumes the neutral model from council/report.js.
 */

const { formatCost } = require('../utils/pricing');
const { formatDuration } = require('../utils/format-duration');
const { TIER_ORDER, SYMBOL } = require('./report');
const { tokenCss } = require('../design/tokens');
const { formatDegrade } = require('../utils/degrade');
const { UNCHECKED_TIER, uncheckedCount, uncheckedLine, hasUnverifiableVote } = require('./unchecked'); // #307

const TIER_VAR = {
  Disputed: 'var(--tier-disputed)',
  Contested: 'var(--tier-contested)',
  Confirmed: 'var(--tier-confirmed)',
  Singleton: 'var(--tier-singleton)',
  Unchecked: 'var(--tier-unchecked)',
};
const TIER_INK = {
  Disputed: 'var(--tier-disputed-ink)',
  Contested: 'var(--tier-contested-ink)',
  Confirmed: 'var(--tier-confirmed-ink)',
  Singleton: 'var(--tier-singleton-ink)',
  Unchecked: 'var(--tier-unchecked-ink)',
};

function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function num(v) { return (v === null || v === undefined) ? '—' : v.toFixed(2); }
function dur(ms) { return formatDuration(ms, '—'); }

function renderHtml(m) {
  const h = m.header;
  const judgeHead = m.judges.map(j => `<th>${esc(j)}</th>`).join('');
  const matrixRows = m.findings.map((f) => {
    const cells = m.judges.map((j) => {
      const v = f.byJudge[j];
      // D-09 (B-CV-11): '?' for an unrecognized verdict, as report-md.js :: renderMd and
      // matrix-model.js :: buildMatrixModel render it; a constant '?' needs no esc().
      return `<td class="c">${v ? (SYMBOL[v] || '?') : ''}${j === f.raiser ? '<sup>*</sup>' : ''}</td>`;
    }).join('');
    return `<tr style="background:${TIER_VAR[f.tier] || '#fff'}">` +
      // #307: the raiser's own mark, as model text: escaped like every other model string here, never raw.
      `<td>${esc(f.id)}${uncheckedLine(f) ? `<br><small>${esc(uncheckedLine(f))}</small>` : ''}</td><td>${esc(f.severity)}</td><td>${esc(f.raiser)}</td>${cells}` +
      // v4.8 PR5a T6 (R5-10): the R8 marker on the TIER cell, mirroring renderMd. A
      // SEPARATE test pins each renderer — a shared one would let either regress silently.
      `<td style="color:${TIER_INK[f.tier] || 'inherit'};font-weight:600">${esc(f.tier)}${f.sameModelCorroboration ? '<sup>†</sup>' : ''}</td>` +
      `<td>${esc(f.decision || '')}</td></tr>`;
  }).join('');
  // v4.8 SI-22.4 rider (R22.4-6): the seat-keyed label, mirroring renderMd's
  // street-cred loop. A SEPARATE test pins each renderer — a shared one would
  // let either regress silently (the same rule the R8 marker above follows).
  // `seat` is emit-when-DIFFERENT, so a unique-alias bench renders byte-
  // identically to before. Named mutant: tests/council/preset-trim-mutants.js :: ROWSEATDROP.
  const credRows = m.streetCred.map(s =>
    `<tr><td>${esc(s.seat || s.model)}</td><td>${num(s.peersOnly)}</td><td>${num(s.withSelf)}</td></tr>`).join('');
  // Named mutant "UNCHECKEDROWALWAYS": drop the filter so the row prints at count 0; reddens tests/council/report-unchecked.test.js "no Unchecked finding: nothing about the tier appears" and tests/council/report.test.js.
  const tierRows = TIER_ORDER.filter(t => t !== UNCHECKED_TIER || uncheckedCount(m.tierCounts) >= 1).map(t =>
    `<tr><td>${t}</td><td>${m.tierCounts[t]}</td></tr>`).join('');
  const costRows = m.cost.rows.map(r =>
    `<tr><td>${esc(r.model)}</td><td>${esc(r.status)}</td><td>${dur(r.durationMs)}</td>` +
    `<td>${esc(formatCost(r.cost))}</td></tr>`).join('');
  // v4.6 Plan 2: 'What was lost' rows — m.degrades is absent on hand-built
  // models (same tolerance as m.debate below); ONE voice (Plan 1's
  // formatDegrade) rendered into the row, not a second HTML dialect.
  const lostRows = (m.degrades || []).map(d =>
    `<tr><td>${esc(d.channel)}</td><td>${esc(formatDegrade(d).trimEnd())}</td></tr>`).join('');
  // v4.9 W8 T-A: kind:'info' records are announcements, not losses (`report.js ::
  // toModel` splits them). A <ul>, not a second table: the debate lists below use
  // exactly this idiom, and a note carries no channel column's worth of weight.
  const noteItems = (m.notes || []).map(d => `<li>${esc(formatDegrade(d).trimEnd())}</li>`).join('');
  // #307: the Unchecked token pair lives in tokens.css for every surface, but a report with no Unchecked
  // finding must stay byte-identical to before it existed, so its inlined copy and the re-declaration
  // below appear only when the tier has a row. Named mutant "TOKENSALWAYS": set `hasUnchecked` to true;
  // reddens the pinned no-Unchecked HTML snapshots (tests/council/report-debate.test.js).
  const hasUnchecked = uncheckedCount(m.tierCounts) >= 1;
  const css = hasUnchecked ? tokenCss() : tokenCss().replace(/^[ \t]*--tier-unchecked(?:-ink)?:[^\n]*\n/gm, '');
  const meta = [h.date, h.chair ? `chair: ${h.chair}` : null, `council: ${h.council.join(', ')}`,
    h.claudeInCouncil ? 'Claude in council' : null].filter(Boolean).map(esc).join(' · ');

  // Heading-over-nothing, same guard idiom as debateSection below: absent or
  // empty degrades ⇒ no section at all, so a clean verdict's HTML stays
  // byte-identical to before this section existed. Losses are headline news,
  // so the section sits directly after the summary tier table (report-md.js's
  // renderMd mirrors this placement immediately after the tier loop). ⚠️ Named
  // by ROLE, not by heading text: that heading forks with intent (see
  // `summaryHeading` below), so 'the Verdict-summary table' was true of review
  // runs only from B1 onward.
  const lostSection = lostRows
    ? `<h2>What was lost</h2><table><tr><th>Channel</th><th>Notice</th></tr>${lostRows}</table>`
    : '';
  // Same heading-over-nothing guard, one level quieter: no info records ⇒ nothing
  // at all, so every report that has none is byte-identical to before this existed.
  const notesSection = noteItems ? `\n<p><strong>Notes:</strong></p><ul>${noteItems}</ul>` : '';
  // v4.9 W8 T-A (spec §5.4): the concurrence qualifier rides the tier table on a
  // TASK run only, placed where a reader of the tiers cannot miss it — the mirror
  // of report-md.js :: renderMd's placement, pinned SEPARATELY per renderer so
  // neither can regress silently. Named mutant: QUALIFIERDROP.
  const qualifier = m.intent === 'task'
    ? '\n<p class="legend">Tiers report peer concurrence, never verification.</p>' : '';
  // v4.9 PR #200 round-4 B1: the primary summary heading is named for what the
  // run PRODUCED — a task run answers, it does not adjudicate a verdict. The
  // mirror of report-md.js :: renderMd's fork, pinned SEPARATELY per renderer.
  // A review run renders the identical old string, so both .snap documents and
  // every shipped review report stay byte-identical. Named mutant: SUMMARYLABEL.
  const summaryHeading = m.intent === 'task' ? 'Answer summary' : 'Verdict summary';

  // m.debate is absent on hand-built models (tests/council/report.test.js calls
  // renderHtml directly with no debate key) — the guard must tolerate that, and
  // absent/empty ⇒ no section at all so a no-debate report stays byte-identical
  // to v4.0's HTML output. no-response findings get their own list (same
  // reasoning as report-md.js's renderMd) so the heading never dangles over
  // nothing when a run's only debating raiser never responded.
  let debateSection = '';
  if (m.debate && m.debate.present) {
    const withdrawnItems = (m.debate.withdrawn || []).map((w) => {
      const arrow = w.previousTier && w.previousTier !== w.tier ? `${esc(w.previousTier)} → ${esc(w.tier)}` : esc(w.previousTier || w.tier);
      return `<li>${esc(w.id)}: ${arrow} (withdrawn — no longer live)</li>`;
    }).join('');
    const movementItems = (m.debate.movements || []).map(mv =>
      `<li>${esc(mv.id)}: ${esc(mv.previousTier)} → ${esc(mv.tier)} (${esc(mv.action)})</li>`).join('');
    const noResponseItems = (m.debate.noResponse || []).map((nr) => {
      const arrow = nr.previousTier && nr.previousTier !== nr.tier ? `${esc(nr.previousTier)} → ${esc(nr.tier)}` : esc(nr.previousTier || nr.tier);
      return `<li>${esc(nr.id)}: ${arrow} (no response — original stands)</li>`;
    }).join('');
    // Defensive: never emit the heading unless at least one grouping has content.
    if (withdrawnItems || movementItems || noResponseItems) {
      debateSection = '\n<h2>Debate round</h2>' +
        (withdrawnItems ? `<p><strong>Withdrawn by raiser:</strong></p><ul>${withdrawnItems}</ul>` : '') +
        (movementItems ? `<p><strong>Tier movements after re-vote:</strong></p><ul>${movementItems}</ul>` : '') +
        (noResponseItems ? `<p><strong>No response (raiser did not defend):</strong></p><ul>${noResponseItems}</ul>` : '');
    }
  }

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Council Report — ${esc(h.runId)}</title>
<style>
${css}
:root {
  /* Council tiers — light-ground palette + ink. Intentionally re-declared
     here with the SAME values tokenCss() emits (self-documenting + robust to
     a loader refactor; the cascade resolves identically). */
  --tier-confirmed: #d7ead0;
  --tier-contested: #efe4c4;
  --tier-disputed: #ecd4ec;
  --tier-singleton: #e2e0ea;
  --tier-confirmed-ink: #15803d;
  --tier-contested-ink: #b45309;
  --tier-disputed-ink: #a21caf;
  --tier-singleton-ink: #4b5563;${hasUnchecked ? '\n  --tier-unchecked: #f3f2ee;\n  --tier-unchecked-ink: #44403c;' : ''}
}
body { font: 14px/1.6 'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif; max-width: 1000px; margin: 2rem auto; padding: 0 1rem; color: #1f2937; background: #fff; }
h1 { font-family: 'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 1.5rem; font-weight: 700; letter-spacing: -.02em; }
h2 { font-family: 'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif; margin-top: 2rem; font-weight: 600; border-bottom: 1px solid #e5e7eb; padding-bottom: .25rem; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0; }
th, td { border: 1px solid #e5e7eb; padding: .35rem .5rem; text-align: left; }
th { background: #f9fafb; font-family: 'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif; font-weight: 600; }
td.c { text-align: center; }
.meta, .legend { color: #6b7280; font-family: 'IBM Plex Mono', ui-monospace, monospace; }
.legend { font-size: .85rem; }
</style></head><body>
<h1>Council Report — ${esc(h.runType)} (${esc(h.runId)})</h1>
<p class="meta">${meta}</p>${h.coverage ? `\n<p class="meta">${esc(h.coverage)}</p>` : ''}
<h2>${summaryHeading}</h2>
<table><tr><th>Tier</th><th>Count</th></tr>${tierRows}</table>${qualifier}${lostSection}${notesSection}
<h2>Adjudication matrix</h2>
<table><tr><th>Finding</th><th>Sev</th><th>Raiser</th>${judgeHead}<th>Tier</th><th>Decision</th></tr>${matrixRows}</table>
<p class="legend">✓ agree · ✗ dispute · – neutral${hasUnverifiableVote(m.findings) ? ' · ? unverifiable' : ''} · <sup>*</sup> raiser's own vote</p>${m.findings.some(f => f.sameModelCorroboration) ? '\n<p class="legend"><sup>†</sup> corroborated only by another seat running the SAME model — concurrence, not independent support.</p>' : ''}
<h2>Street-cred <span class="meta">(peers-only; lower = better)</span></h2>
<table><tr><th>Model</th><th>peers-only</th><th>with-self</th></tr>${credRows}</table>${debateSection}
<h2>Cost</h2>
<table><tr><th>Model</th><th>Status</th><th>Duration</th><th>Cost</th></tr>${costRows}
<tr><td><strong>Wave total</strong></td><td></td><td></td><td>${esc(formatCost(m.cost.total))}</td></tr></table>
</body></html>
`;
}

module.exports = { renderHtml };
