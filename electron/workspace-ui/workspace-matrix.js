/**
 * Council Workspace — adjudication matrix + verdict panel painters.
 * Tier row colors use the report-html light-ground token pairs
 * (--tier-* / --tier-*-ink). Cells carry symbols + title/aria text (never
 * color alone). Dispute cells drill into the judge's prose with the finding
 * id highlighted client-side — HONESTY NOTE rendered with it: the Stage-2
 * contract captures {id, verdict} only, so rationale is LOCATED IN prose,
 * not parsed from it (spec §5.2).
 */
(function () {
  'use strict';

  var MATRIX_ROW_CAP = 500; // §5.4 safety valve

  function verdictTitle(cell) {
    var v = cell.verdict || 'no vote';
    return display(cell.judge) + ': ' + v + (cell.isRaiser ? ' (raiser)' : '');
  }

  function display(pair) {
    var blind = window.AmicusApp ? window.AmicusApp.isBlind() : false;
    return window.AmicusRender.display(pair, blind);
  }

  // ⚠️ Fix-wave item 2 (F29): matrix-model.js's buildMatrixModel already attaches
  // row.debate ({action, previousTier}, action ∈ defended|amended|withdrawn|no-response) on
  // every --debate run — renderMatrix used to never read it, so a withdrawn/amended/
  // defended/no-response finding rendered identically to an ordinary live row (the exact
  // defect F29 was filed against). Rendered as a badge alongside the existing thin/
  // tierOverride badges (same element shape, same CSS rule) rather than new machinery.
  var DEBATE_LABEL = { withdrawn: 'withdrawn', amended: 'amended', defended: 'defended', 'no-response': 'no response' };

  function debateBadge(R, debate, tier) {
    if (!debate || !debate.action) { return null; }
    var label = DEBATE_LABEL[debate.action] || debate.action;
    var moved = !!(debate.previousTier && tier && debate.previousTier !== tier);
    var arrow = moved ? ' (' + debate.previousTier + ' → ' + tier + ')' : '';
    var title;
    if (debate.action === 'withdrawn') {
      title = 'withdrawn by raiser — no longer live' + (arrow || (debate.previousTier ? ' (was ' + debate.previousTier + ')' : ''));
    } else if (debate.action === 'no-response') {
      title = 'no response — original stands' + arrow;
    } else {
      title = debate.action + ' after re-vote' + (arrow || ' — tier unchanged');
    }
    return R.el('span', { className: 'debate-badge debate-' + debate.action, title: title }, [label]);
  }

  function renderMatrix(container, matrix, onDrill) {
    var R = window.AmicusRender;
    container.textContent = '';
    if (!matrix) {
      container.appendChild(R.el('p', { className: 'empty-note' }, ['tally.json not written yet — the matrix appears after the tally stage.']));
      return;
    }
    if (!matrix.judged) {
      container.appendChild(R.el('p', { className: 'truncate-note' }, ['Fewer than 2 judges completed — tally is peers-reduced.']));
    }
    var shown = matrix.rows.slice(0, MATRIX_ROW_CAP);
    var head = R.el('tr', {}, [
      R.el('th', {}, ['Finding']), R.el('th', {}, ['Sev']), R.el('th', {}, ['Raiser']),
    ].concat(matrix.judges.map(function (j) {
      return R.el('th', { className: 'num' }, [display(j)]);
    })).concat([R.el('th', {}, ['Tier']), R.el('th', { className: 'num' }, ['a/d/n'])]));

    var body = shown.map(function (row) {
      var cells = [
        R.el('td', { className: 'mono' }, [row.id]),
        R.el('td', {}, [row.severity || '—']),
        R.el('td', {}, [display(row.raiser)]),
      ];
      row.cells.forEach(function (cell) {
        var td = R.el('td', {
          className: 'vote-cell ' + (cell.verdict || ''),
          title: verdictTitle(cell),
          'aria-label': verdictTitle(cell),
        }, [cell.sym + (cell.isRaiser ? '*' : '')]);
        if (cell.verdict === 'dispute') {
          // ⚠️ T19-m2 (v4.7 PR7): drillIntoJudge's derived promise was discarded here, so a
          // rejection — or a throw inside its own post-load body, which loadPanel's onRejected
          // does NOT cover — escaped unhandled. `Promise.resolve(onDrill(...))` would NOT fix the
          // synchronous half: onDrill(...) is evaluated BEFORE Promise.resolve sees it, so the
          // throw escapes anyway (measured). Calling it inside the .then callback moves both the
          // sync and async failure modes onto the chain. A trailing .catch is correct HERE
          // (unlike loadPanel — see workspace-verbs.js:76-84) because there is no separate
          // onFulfilled whose throw it could absorb: the callback IS the whole operation.
          td.addEventListener('click', function () {
            Promise.resolve().then(function () { return onDrill(cell.judge, row.id); })
              .catch(function (err) { console.error('workspace matrix: drill into judge failed', err); });
          });
        }
        cells.push(td);
      });
      var tierTd = R.el('td', {}, [row.tier || '—']);
      if (row.thin) { tierTd.appendChild(R.el('span', { className: 'thin-badge', title: 'thin confidence (a+d ≤ 1)' }, ['thin'])); }
      if (row.tierOverride) {
        tierTd.appendChild(R.el('span', {
          className: 'override-badge',
          title: 'override: ' + row.tierOverride.from + ' → ' + row.tierOverride.to,
        }, ['override']));
      }
      var dBadge = debateBadge(R, row.debate, row.tier);
      if (dBadge) { tierTd.appendChild(dBadge); }
      // issue 307: the raiser's own mark is model text — a text node (R.el children), never innerHTML.
      // The label says which: in the Unchecked tier the claim could not be checked; under any other tier the note is the raiser's, about the time it wrote it (a mark two peers lifted).
      if (row.unchecked) { tierTd.appendChild(R.el('div', { className: 'unchecked-note' }, [(row.tier === 'Unchecked' ? 'Could not check: ' : "Raiser's note (could not check at the time): ") + row.unchecked])); }
      cells.push(tierTd);
      cells.push(R.el('td', { className: 'num' }, [row.basis.a + '/' + row.basis.d + '/' + row.basis.n + (row.basis.u >= 1 ? '/u' + row.basis.u : '')]));
      return R.el('tr', { className: 'tier-' + (row.tier || 'none'), dataset: { findingId: row.id } }, cells);
    });

    var table = R.el('table', { className: 'table' }, [R.el('thead', {}, [head]), R.el('tbody', {}, body)]);
    container.appendChild(R.el('div', { className: 'matrix-wrap' }, [table]));
    if (matrix.rows.length > MATRIX_ROW_CAP) {
      container.appendChild(R.el('p', { className: 'truncate-note' }, [
        'Showing ' + MATRIX_ROW_CAP + ' of ' + matrix.rows.length + ' findings.',
      ]));
    }
    // ⚠️ DE-ROT (F38): on `--debate` runs the re-vote rationale IS structured — debate.json
    // `revotes[] {judge, id, verdict, reason}` (run-debate.js :: runDebate's `revotesJson` push)
    // — so the parenthetical must not claim "no structured field". Wording below covers both.
    container.appendChild(R.el('p', { className: 'empty-note' }, [
      'Legend: ✓ agree · ✗ dispute · – neutral' + (matrix.rows.some(function (r) { return r.cells.some(function (c) { return c.verdict === 'unverifiable'; }); }) ? ' · ? unverifiable' : '') + ' · * raiser · click a dispute cell for the judge’s prose (rationale lives in prose; on --debate runs a re-voted cell also carries a structured reason from debate.json).',
    ]));
  }

  function renderVerdict(container, vp, opts) {
    var R = window.AmicusRender;
    container.textContent = '';
    var head = R.el('div', { className: 'chips' }, []);
    if (vp.overallVerdict) {
      // v4.9 W8: the chip names the SCALE the phrase belongs to — a task chair's
      // phrase comes from CHAIR_ANSWERS and is never a verdict. Payload-driven:
      // this file cannot require() src/, so run-detail.js :: verdictPanel mints
      // `intent`. `=== 'task'` (not `!== 'review'`) so a pre-v4.9 payload with no
      // intent key reads as review instead of relabelling every legacy run.
      head.appendChild(R.el('span', { className: 'chip complete' },
        [(vp.intent === 'task' ? 'ANSWER: ' : 'VERDICT: ') + vp.overallVerdict]));
    } else {
      head.appendChild(R.el('span', { className: 'chip error' }, [vp.intent === 'task' ? 'no chair answer' : 'no chair verdict']));
      if (vp.reason) { head.appendChild(R.el('span', { className: 'empty-note' }, [vp.reason])); }
    }
    container.appendChild(head);

    if (vp.tierCounts) {
      container.appendChild(R.el('p', { className: 'mono' }, [
        'Confirmed ' + (vp.tierCounts.Confirmed || 0) + ' · Disputed ' + (vp.tierCounts.Disputed || 0) +
        ' · Contested ' + (vp.tierCounts.Contested || 0) + ' · Singleton ' + (vp.tierCounts.Singleton || 0) +
        // issue 307: only when a finding is Unchecked, so every other run's line is unchanged.
        (vp.tierCounts.Unchecked >= 1 ? ' · Unchecked ' + vp.tierCounts.Unchecked : ''),
      ]));
    }

    var chairHost = R.el('div', { id: 'chair-prose', className: 'prose-host' }, []);
    container.appendChild(chairHost);

    if (vp.streetCred && vp.streetCred.length) {
      var rows = vp.streetCred.map(function (s) {
        // v4.9 W9 — SI-22.4 rider (2): the THIRD street-cred renderer, joining
        // report-md.js :: renderMd and report-html.js :: renderHtml (v4.8 R22.4-6), which
        // both label the row `s.seat || s.model`. Until now a twin bench read `gemini#1`/
        // `gemini#2` in the report and `gemini` TWICE here, different numbers under one
        // identical name. `seat` is emit-when-DIFFERENT (street-cred.js :: computeStreetCred),
        // so a unique-alias bench has no seat key and this renders exactly what it did before.
        // ⚠️ BLIND KEEPS THE ALIAS SPACE, both branches. `opts.labelOf` is ALIAS-keyed
        // (workspace-app.js's state.labelByModel, from run.json's labelMap — label -> alias,
        // which the seat work deliberately left alone: anonymize.js :: assignLabels puts seat
        // identity in the separate seatMap), so the lookup key stays `s.model` and the
        // signature is unchanged. The fallback stays `s.model` too: a seat id CONTAINS its
        // alias, so printing one with blind mode on defeats blind mode — the same rule
        // seat-space.js :: isSeatTable and workspace-lazy.js :: roster were both fixed to.
        // Named mutant RIDERALIAS (workspace-matrix.test.js).
        var label = opts.labelOf(s.model);
        var name = opts.isBlind() ? (label || s.model) : (s.seat || s.model);
        var fmt = function (v) { return (v === null || v === undefined) ? '—' : Number(v).toFixed(2); };
        return R.el('tr', {}, [
          R.el('td', {}, [name]),
          R.el('td', { className: 'num' }, [R.el('strong', {}, [fmt(s.peersOnly)])]),
          R.el('td', { className: 'num' }, [fmt(s.withSelf)]),
        ]);
      });
      container.appendChild(R.el('table', { className: 'table' }, [
        R.el('thead', {}, [R.el('tr', {}, [
          R.el('th', {}, ['Street-cred']), R.el('th', { className: 'num' }, ['peers-only']), R.el('th', { className: 'num' }, ['with-self']),
        ])]),
        R.el('tbody', {}, rows),
      ]));
    }

    if (vp.decisions && vp.decisions.length) {
      container.appendChild(R.el('table', { className: 'table' }, [
        R.el('thead', {}, [R.el('tr', {}, [R.el('th', {}, ['Finding']), R.el('th', {}, ['Decision']), R.el('th', {}, ['Applied'])])]),
        R.el('tbody', {}, vp.decisions.map(function (d) {
          return R.el('tr', {}, [
            R.el('td', { className: 'mono' }, [d.id]),
            R.el('td', {}, [d.decision]),
            R.el('td', {}, [d.applied ? 'yes' : 'no']),
          ]);
        })),
      ]));
    }

    var actions = R.el('div', { className: 'dialog-actions' }, [
      R.el('button', { id: 'fold-btn', className: 'btn primary' }, ['Fold to Claude Code']),
      R.el('button', { id: 'open-report-btn', className: 'btn' }, ['Open report.html']),
    ]);
    container.appendChild(actions);
    actions.querySelector('#fold-btn').addEventListener('click', opts.onFold);
    actions.querySelector('#open-report-btn').addEventListener('click', opts.onOpenReport);
    if (!opts.reportPresent) { actions.querySelector('#open-report-btn').disabled = true; }
    return chairHost;
  }

  /**
   * Wrap EVERY occurrence of `needle` in a `<mark>` (DOM-safe: splitText + replaceChild,
   * never innerHTML).
   *
   * ⚠️ v4.4.1 RN-3 + DOC-6: this used to do exactly ONE `indexOf`/`splitText` per collected
   * text node, so a finding id mentioned twice inside a single text node was highlighted once
   * — and the reader, drilling in from a dispute cell, believed they had seen every reference
   * to it in that judge's prose. This docblock nonetheless promised "every occurrence" (DOC-6),
   * which is what made two `wsgate04` reviewers file the same bug from opposite directions.
   * Behaviour and doc now agree.
   *
   * The rescan continues from `tail`, not from `cursor`, because `splitText` MUTATES the node
   * being walked: the first call truncates `cursor` to the text BEFORE the match and returns the
   * match-plus-remainder; the second peels the remainder off into a NEW node the TreeWalker's
   * already-collected list does not contain. Advancing to that new node is what makes the loop
   * both complete (it can reach later matches) and terminating (it can never re-find the match
   * it just replaced).
   *
   * NOT idempotent — a second call re-walks the text nodes inside the marks this one created and
   * nests a second `<mark>`. drillIntoJudge (workspace-panels.js) calls clearHighlight() first
   * for exactly that reason.
   *
   * ⚠️ v4.4.1 M1: clearHighlight() (below) unwraps each `<mark>` back into a plain text node but
   * never calls `normalize()`, so the sibling text nodes either side of the old mark are left
   * un-merged — the drill-clear-drill cycle fragments the prose a little more every time. Because
   * the scan above only ever calls `.indexOf`/`.splitText` on ONE text node at a time, a needle
   * whose match now straddles one of those leftover boundaries is invisible to it — silently
   * under-marking on a re-drilled panel, the opposite of this docblock's "every occurrence"
   * promise. `container.normalize()` below re-merges adjacent text nodes before every scan, so
   * highlightText is robust to fragmentation regardless of how the container got that way.
   */
  function highlightText(container, needle) {
    if (!needle) { return; }  // also the loop's termination guard: a 0-length needle never advances
    // v4.4.1 M1: undo any un-merged fragmentation clearHighlight() left behind (it does not
    // normalize) — without this, a needle whose match spans a leftover node boundary is missed.
    container.normalize();
    var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) { nodes.push(walker.currentNode); }
    nodes.forEach(function (node) {
      var cursor = node;
      for (;;) {
        var idx = cursor.nodeValue.indexOf(needle);
        if (idx === -1) { return; }
        var match = cursor.splitText(idx);            // `match` now starts with the needle
        var tail = match.splitText(needle.length);    // `tail` is everything after it
        var mark = document.createElement('mark');
        mark.textContent = needle;
        match.parentNode.replaceChild(mark, match);
        cursor = tail;
      }
    });
  }

  // ⚠️ R4 COUNCIL REVIEW (fourth live paid council, major, unanimous): undoes highlightText —
  // needed because drillIntoJudge's prose section is built once (loadPanel's promise cache)
  // and never rebuilt, so re-drilling into a DIFFERENT finding on the same judge must clear
  // the PREVIOUS finding's <mark> before applying the new one, rather than leaving it stuck
  // (the stale mark was what made the old idempotency guard misfire on a different finding).
  function clearHighlight(container) {
    var marks = container.querySelectorAll('mark');
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      if (mark.parentNode) { mark.parentNode.replaceChild(document.createTextNode(mark.textContent), mark); }
    }
  }

  window.AmicusMatrix = {
    renderMatrix: renderMatrix, renderVerdict: renderVerdict,
    highlightText: highlightText, clearHighlight: clearHighlight, MATRIX_ROW_CAP: MATRIX_ROW_CAP,
  };
})();
