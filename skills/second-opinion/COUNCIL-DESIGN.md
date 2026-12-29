# Second Opinion v3 — "LLM Council" Design

_Status: implemented (v3). v2 (2026-06-03) added the council mechanics; v3 (2026-06-10) swapped the
transport onto the Amicus fanout/JSON engine primitives; v3.1 (2026-07-14) added the optional
council elements (§12). v2 history lives in git (`V2-COUNCIL-DESIGN.md`, deleted at v3)._
_Design for `SKILL.md` and `MODEL-NOTES.md` of the `second-opinion` skill._

## 1. Intent

Upgrade `second-opinion` by porting the best mechanics of the **LLM Council** web-app
pattern — peer cross-review, anonymized
ranking, aggregate scoring, and a designated chairman — into the skill, while keeping its
existing strengths (model recommendation, sidecar orchestration, tiered accept/deny,
reviewed-copy output, and the model-notes self-improvement loop).

This is the **"full port" (option C)**: cross-review + anonymization + aggregate scoring +
non-Claude chairman + per-model inspectable artifacts.

## 2. Core framing & principles

- **Second-opinion is a *secondary* review tool.** By the time it runs, **Claude has already
  given its opinion** in the main conversation. The skill exists to bring in *independent
  outside* views.
- **The council is the *non-Claude* bench by default.** Council members are models from
  families other than the orchestrator (Gemini, DeepSeek, GPT, etc.). Claude is **not** a
  first-opinion council member unless the optional "Claude in the council" toggle is on (§5.4)
  — and even then it is judged but does not vote or chair.
- **Claude's role shrinks to orchestrator:** prep material, recommend the council, anonymize,
  drive the stages, score, present accept/deny, write files. **Claude does not synthesize the
  verdict** — a council model chairs that (§5.3).
- **Subject of review.** The novel cross-review step has models critique **each other's
  reviews of your artifact** — *not* re-review the artifact. (LLM Council ranks the models'
  own answers; here the "answers" are the reviews.)
- **This is an executed skill, not an app.** All council logic (anonymize → rank → aggregate →
  chair) is prose workflow Claude performs while driving the `amicus` CLI. v3 note: the *transport*
  is now engine-native — each review wave is ONE `amicus fanout --json` call returning structured
  run documents — but scoring, tallying, anonymization, and synthesis remain Claude's manual work.
  No backend, no parsing code beyond reading JSON fields. Deterministic arithmetic/formatting/schema helpers under `amicus council` (findings validation, tier tally, street-cred, ledger) are sanctioned; judgment, synthesis, anonymization, and de-anonymization remain Claude's inline work.
  _(v4.1 annotation — superseded by the engine in the fast path: `amicus council run` now performs
  the anonymization, scoring, tallying, and chair-dispatch steps above headlessly, with no Claude
  runtime in the loop. This v3 note remains an accurate historical record of the design this repo
  shipped from v3 through v4.0's manual path; see §13.)_

## 3. What changes vs. v1

| Area | v1 | v3 (this design) |
|---|---|---|
| Independent reviews | ✅ Phase 2 parallel sidecars | ✅ Stage 1 — now emits a **structured findings list** |
| Cross-review | ❌ none | ⭐ **Stage 2** — anonymized peer ranking **+** per-finding adjudication |
| Synthesis | Claude synthesizes | ⭐ **Council-model chair** synthesizes; Claude only presents |
| Decision tiers | Claude's consensus/divergence read | ⭐ **Peer-validated** tiers (Disputed / Unchecked / Confirmed / Contested / Singleton) |
| Scoring | none | ⭐ Reviewer **street-cred** + per-finding **peer-confidence** |
| Artifacts | reviewed copy + report | + per-model raw reviews, cross-review matrix, chair verdict (run folder) |
| Model notes | per-model quirks | a shipped page of measured facts + the user's own notes; **reviewer reliability** comes from the ledger (§7) |
| Transport (v3) | N parallel `start` calls + prose-scraping | ⭐ one `fanout --json` wave per stage; briefings via `--prompt-file`; JSON status/summary parsing |

Preserved unchanged: intake/criteria intake, reviewed-copy vs
standalone-report logic, cost guardrail, and the Stage 6 approval-gated update of the notes.

## 4. The council flow

Run as ordered phases; track as todos. **Three sequential waves of model calls** (Stage 1 →
2 → 3 each depend on the prior); within each wave, models run in parallel.

### Stage 0 — Intake & prep
- Confirm **source material**, **the analysis**, **the criteria** (ask only for what's missing).
- Prepare material for council models (extract clean text from links / large /
  marked-up sources to a small temp file; small text used as-is).
- Pick the council: **non-Claude models, default 3 from different families** (enough voices for
  a real cross-review + a tie-breaker). Recommend ranked-by-fit (consult
  `amicus council stats` and the model notes, §7), state cost, **disclose run shape up front** — "~2N+1 calls across 3
  waves, ~X min" — and **wait for confirmation**. Honor the cost guardrail.
- **Scale-down is explicit:** 1 model = thorough single pass (skip Stage 2 & chair); 2 = cross-
  review works but ranking is thin; 3 = default deep council.
- **Optional — "Claude in the council" (default off):** offer to add Claude as a *judged*
  contributor so the bench's verdict on Claude's own take is visible. When on, Claude adds one
  Stage-1 review to the bundle but does **not** judge (Stage 2) or chair (Stage 3). See §5.4.

### Stage 1 — Independent reviews
- All council models review **your artifact** via ONE fanout wave (see SKILL.md Stage 1 for the
  canonical command). The wave JSON returns every leg's status + review in one parse. A red-team
  reviewer with a distinct brief runs as a separate concurrent `amicus start --json` call alongside the wave (fanout legs share
  one prompt by design).
- Required structured output: a **findings list**, each finding = `id · claim · severity
  (blocker/major/minor/nit) · location (section/quote) · rationale`, plus a short overall take.
- Save each raw review to the run folder (§6).
- If **"Claude in the council"** is on, Claude also produces a **fresh** review in the same
  findings format (a new structured pass on the artifact, regardless of any upstream feedback)
  and adds it to the bundle as one more review (§5.4).

### Stage 2 — Cross-review (the headline)
- Claude builds **one shared anonymized bundle**: all Stage 1 reviews relabeled **Review A/B/C…**,
  with a private label↔model map Claude keeps (§5.1). In a review run the bundle ends with the material
  the seats reviewed, fenced as reference text (see MANUAL-ORCHESTRATION.md, Stage 2).
- The **same bundle** goes to **every** council model — exactly fanout's shared-prompt model: one
  wave call distributes it, and each judge is asked to do two things on the bundle:
  1. **Rank** the reviews by accuracy + insight, ending with a parseable block:
     `FINAL RANKING:` then `1. Review C` / `2. Review A` … (LLM Council's format).
  2. **Adjudicate findings** — for each finding in the bundle: `agree | dispute | neutral | unverifiable` +
     one-line reason (an "I missed this, it's valid" counts as agree). Findings are referenced
     by **review label + finding id** (e.g. `A2` = Review A's 2nd finding) so Claude can map
     each verdict back to the originating model and claim when tallying.
- Each model **unknowingly ranks/adjudicates its own review too** — this is the anti-favoritism
  mechanism, not a bug (§5.1).
- Claude de-anonymizes for scoring/display only.

### Stage 3 — Council-chair synthesis
- A designated **non-Claude** chair (recommended + confirmed in Stage 0/launch) receives all
  reviews + rankings + adjudications (with the judges' notes) and writes the **synthesized verdict**, weighted by
  street-cred and peer-confidence. Independent of Claude.
- Chair selection & fallback: §5.3.

### Stage 4 — Tiered decisions (peer-validated)
- **Consensus tier** = **Confirmed** findings (≥ 2 peer agreements with agrees dominating — or a lone corroborating peer with zero disputes) → offer one **bulk accept/deny** (user may name exceptions).
- **Judgment tier** = **Disputed** (strong peer pushback), **Contested** (live dispute), or **Singleton** (only the raiser), or **Unchecked** (no one could check the claim) → present **each individually**, showing the adjudication data and which model raised/disputed it.
- Record every decision (accepted / denied / modified / deferred).

### Stage 5 — Outputs
- **Editable source** → write `<stem>-reviewed.<ext>` next to the original (accepted changes
  only; validate structural integrity). **Fixed source** → standalone reviewed report.
- Always write the run folder artifacts (§6).

### Stage 6 — Capture lessons (compounding)
- Reflect on failures/mitigations and briefing wording, as today.
- **Ledger auto-appends** — `ledger.appendRun(record)` writes one row per (run × model × resolved executable) to `council-ledger.jsonl` automatically at finalize (shown in the run summary) — one row per model on an ordinary bench, and since v4.8 one row per executable when an alias's seats resolved differently. No manual reliability-table update needed.
- **Update of the user's notes (approval-gated):** start from the `lessons` list in `run.json`; draft notes that each name the model ID, the date and the number of runs; write the proposed diff to `_tmp-proposed-model-notes-update.md`; present its path in the approval prompt; do not write until approved. Approved notes go only to the user's `model-notes.md`, never to the shipped page.
  The approval prompt carries the diff file's path; chat text alone is not sufficient (an approval
  dialog can hide the chat transcript). Keep it tight.

## 5. Key mechanics

### 5.1 Anonymization (shared bundle)
- After Stage 1, Claude assembles **one** bundle with stable labels Review A/B/C… and keeps a
  private map (e.g., `Review A → deepseek`, `Review B → gemini`, …).
- The identical bundle is sent to every judge. Because a model can't tell which review is its
  own, it ranks/adjudicates all of them honestly; symmetric self-bias washes out across judges.
- Claude only de-anonymizes when computing scores and writing the matrix/report for the user.
- When "Claude in the council" is on, Claude's own review is anonymized into the **same** bundle
  and judged blind by the council models. Claude never ranks/adjudicates (it holds the map) —
  the asymmetry detailed in §5.4.

### 5.2 Scoring (`amicus council tally` computes; Claude may override at the margins)

**Street cred** — computed two ways by `amicus council tally`:
- **withSelf** = each model's mean rank position across **all** judges' `FINAL RANKING:` blocks (lower = better).
- **peersOnly** = mean rank across judges **other than** that row's own vote on itself — **by seat,
  not by model, whenever seat ids are present** (v4.8, see the ⚠️ note below): a twin's OTHER seat
  is a real peer and counts, so only that row's own seat is excluded. Falls back to excluding by
  alias when seat ids are unavailable.
The cross-review matrix shows both; the ledger and Stage-0 bench recommendations consume **peersOnly** only.

**Per-finding peer-confidence tier** — determined by a **peers-only** cascade: for a finding raised by model R, peers are all judges except R (the raiser's own adjudication is excluded — consistent with the peers-only street-cred rule). Let `a` = peer agrees, `d` = peer disputes. The cascade is exhaustive and mutually exclusive:

| Priority | Tier | Rule | Meaning |
|---|---|---|---|
| 1 | **Disputed** | `d ≥ 2` and `d > a` | Strong peer pushback — the finding itself is likely wrong |
| 2 | **Unchecked** | the raiser marked the finding `unchecked` and the mark is not lifted (lifted = `a ≥ 2` and the judges were given the whole material, not a cut one; judges that read the copy of the repository do not lift it), or `u ≥ 1` and `u ≥ a` — and `d = 0`; with `d ≥ 1` it is **Contested** instead, never promoted by rows 3–5 | The council could not check the claim against what it was shown (`u` = peers' `unverifiable` votes) |
| 3 | **Confirmed** | `a ≥ 2` and `a > d`, or `a = 1` and `d = 0` | ≥ 2 independent corroborations, agrees dominate — or a lone corroborating peer (thin) |
| 4 | **Contested** | `d ≥ 1` (whatever remains) | At least one live dispute — in question |
| 5 | **Singleton** | else (`a = 0` and `d = 0`) | No peer engaged at all — thin |

`confidence` is `thin` when total engaged peers `a + d ≤ 1` — cells `(0,0)`, `(1,0)`, and `(0,1)`. **Claude may override the tier at `thin` margins** (recorded as `tierOverride: {from, to, reason}` and surfaced in the matrix and `verdict.json`). These five tiers drive Stage 4 (Unchecked appears when an undisputed finding is marked and the mark is not lifted, or draws at least one `unverifiable` vote and at least as many as its agrees, and Disputed is decided first; a run with neither has the four tiers it always had). A raiser's `unchecked` mark is lifted when at least two peers agree and the judges were given the whole material, not a cut one (the tally input's `meta.judgeMaterial: true`, which the engine writes and a hand-assembled input must set only if every judge was given all of it); judges that read the copy the seats read do not lift it. A lifted finding is tiered by the ordinary rules, as if it had not been marked, and keeps its note. One agreeing peer does not lift it, and a finding that would be Unchecked but for a dispute is Contested, not Confirmed. `amicus council tally` assigns them deterministically; judgment at the margins remains Claude's.

⚠️ **v4.8 — "except R" is a SEAT rule, not a model rule, whenever seat ids are available.** A bench may seat the same model twice (`--models deepseek,deepseek,gpt`), and those two seats are genuinely independent reviewers: each gets its own review, its own anonymized label, and its own vote. Excluding by *model* threw away the twin's real vote along with the raiser's own, which is why a finding with one true corroborating peer could report as `Singleton {a:0,d:0}` — and why a bench of three identical aliases discarded its entire cross-review. The engine now excludes by **seat** (`adjudications[].seat` vs `findings[].raiserSeat`) whenever the vote *and* the finding both carry one, and falls back to excluding by **alias** when either does not — a pre-v4.8 document, a hand-assembled one, or a real run whose leg never bound to its seat. Two consequences to expect on a repeated-alias bench: tiers move in **both** directions (a twin's corroboration promotes, a twin's dispute demotes), and a finding whose only agreeing peer shares the raiser's alias is stamped `sameModelCorroboration: true` — corroboration that exists, but is not independent.

### 5.3 Chair selection & fallback
- Default: Claude **recommends a non-Claude chair** from the council each run (often the
  strongest reasoner / best reviewer-reliability) and the user confirms at launch.
- The chair **may** also be a Stage-1 council member (it sees the anonymized bundle + scores).
  _(v4.1 annotation: the engine fast path's `amicus council run` rejects this — the chair must
  NOT be a bench seat, checked pre-flight, exit 1 before any spend. This flexibility survives only
  in the manual path; see `MANUAL-ORCHESTRATION.md` and §13.)_
- **Fallback order if the chair fails:** re-run → promote next-best council model →
  **Claude chairs only as last resort, with explicit disclosure** that the verdict is no longer
  fully independent.

### 5.4 Claude in the council (optional, default off)
Lets you see how the bench judges Claude's *own* take.
- **Asymmetric by necessity.** Claude is the orchestrator and holds the label↔model map, so it
  cannot judge blind. Therefore Claude **contributes a review to be judged but does not vote
  (Stage 2) or chair (Stage 3).** The verdict stays independent.
- **Which review: always fresh** — Claude does a new structured Stage-1 review on the artifact
  every time it's enabled (not a formalization of upstream feedback).
- **Readout — "How Claude's review fared":** Claude's street-cred rank among peers and the
  Disputed/Confirmed/Contested/Singleton split of its findings (plus Unchecked when any), reported in the matrix and report.
- **Integrity:** when Claude presents results, it reports the bench's verdict on its own review
  at face value — no defending or re-litigating.

## 6. Outputs & naming
One tidy run folder: `output/<stem>-council/` (or `./second-opinion/<stem>-council/` if no
`output/` exists), or the next free numbered sibling (`<stem>-council-2/`, …) when an earlier run's
`run.json` or `verdict.json` is already there:
- `review-<model>.md` ×N — raw Stage 1 reviews (plus `review-claude.md` when "Claude in the
  council" is on)
- `crossreview-matrix.md` — adjudication grid + street-cred table (de-anonymized)
- `verdict.md` — the chair's synthesis (prose)
- `verdict.json` — schema-stamped machine-readable record: tally output + Stage-4 decisions, written via `buildVerdict(record, decisions)` at Stage 5
- `report.md` — synthesis + decision log + what was applied (+ the "How Claude's review fared"
  readout when "Claude in the council" is on)
- `<stem>-reviewed.<ext>` — written **next to the original**, as today (editable sources only)
- Temp extracts get a clearly-temporary name and are cleaned up at the end.

## 7. Model notes and reviewer reliability

The append-only `council-ledger.jsonl` (consumed via `amicus council stats`) is the **authoritative source of quantitative reviewer-reliability data** — runs, avg peers-only street-cred, confirm-rate, fact-error rate, conformance distribution. Two files hold what the ledger cannot:

- `MODEL-NOTES.md`, next to `SKILL.md`: the shipped page. One page of measured facts about named model IDs. Every install replaces it.
- `model-notes.md`, in the amicus config folder: the user's own notes. Stage 6 proposes additions, the user approves them, and Claude writes them there. Upgrades never change it.

Reliability numbers are not copied into either file.

## 8. Gating, cost, degradation & failure handling

- **Gating:** council is the default identity but scales down (§ Stage 0). Always disclose run
  shape/cost and confirm before launching.
- **Cost guardrail (unchanged):** never `o3`/`o3-pro` unless the user asks by name; warn on cost.
- **Degradation (judge-count thresholds, unchanged):** gating counts **non-Claude judges**.
  1 judge → single-pass (no Stage 2/chair); if the bench drops below 2 mid-run, degrade to
  single-pass and disclose. 2 judges → Stage 2 runs but note the thin ranking. ("Claude in the
  council" adds a *judged* review but **no** judge.)
- **Wave-degrade rules (v3):** leg failures are read from the wave document
  (`status: partial`, `counts`, per-leg `status`/`error`):
  - **Stage 1:** a leg ends `error`/`timeout`/`crashed`/`aborted` → proceed when ≥2 reviews
    survive; below 2, offer a re-run of the dead leg or a disclosed downgrade to single-pass.
  - **Stage 2:** a judge leg dies → tally rankings/adjudications over the surviving judges and
    disclose the reduced bench in `crossreview-matrix.md`. Tier definitions are unchanged (they
    already count "judges engaged").
  - **Stage 3:** chair failure uses the same fallback chain (re-run → promote next-best non-Claude
    → Claude chairs with explicit disclosure).
- **Run stats (v3):** `report.md` includes a per-leg table (model, status, durationMs) read from
  the wave/run documents. `durationMs` and `usage` are copied verbatim from the per-leg run docs; any leg with no run doc gets `durationMs: null` (and `usage: null`) — never invent a value. The schema carries no cost data — never invent cost figures.
- **Transient failures:** provider 502s etc. → re-run the affected leg (solo `start --json`) or
  the wave; never present a half-finished run as an answer.

## 9. Non-goals (YAGNI)
- No web UI, API server, or persistent conversation store (LLM Council's app shell).
- No code/backend for scoring or parsing — Claude does it inline. Deterministic arithmetic/formatting/schema helpers under `amicus council` (findings validation, tier tally, street-cred, ledger) are sanctioned; judgment, synthesis, anonymization, and de-anonymization remain Claude's inline work.
- No lesson is written to the notes without the user's approval.
- Claude is **not** a council member by default; it joins only via the opt-in toggle (§5.4),
  and even then it is judged-but-non-voting/non-chairing.

## 10. Open questions
- None blocking. Possible later refinement: a numeric peer-confidence score instead of the
  four qualitative tiers, if tiers prove too coarse in practice.

## 11. Implementation surface
- `SKILL.md` — the Stage 0–6 council flow on the v3 transport (WS-3: findings contract, tally assembly recipe, `amicus council tally/stats`, `verdict.json`, ledger auto-append). v3.1 adds the Stage-0 optional-elements menu, the Stage-1 critic/lens launch blocks, Stage 2.5, and the chair verdict-scale addendum.
- `SEAT-BRIEFS.md` — v3.1 briefing boilerplate for the optional elements + the standard anti-sycophancy clause.
- `MODEL-NOTES.md`: the shipped page, with measured facts about named models, replaced on every install. The user's own notes are `model-notes.md` in the amicus config folder. Quantitative reliability data is generated by `amicus council stats` (ledger). Engine workarounds that F1/F2/F4 made obsolete were pruned at v3.
- `src/council/` — the deterministic helpers (`findings.js`, `tally.js`, `verdict.js`, `ledger.js`). No other files. **v3.1 required zero engine changes**: `runStats[].role` labels are free-form, the rebuttal round is a tally-input re-assembly, and `--no-ledger` already existed.

## 12. Optional council elements (v3.1)

The `/critic` and `/debate` behaviors from John Renaldi's product-kit plugin (MIT — the
elite-advisor and expert-debate-facilitator agents), grafted onto the council. Both source
agents are single-model theater: one model playing an adversarial reviewer or a panel of
disagreeing experts, with no external check on manufactured negativity or fake disagreement.
The council supplies exactly that check — independent models and deterministic peer-validated
tiers — so the methodologies port over as *optional elements* whose output is disciplined by
Stage-2 adjudication.

**Opt-in contract.** All elements default OFF. They are presented once, as a single numbered
menu at Stage 0 (after bench/chair selection, before launch confirmation); the user must name
an element to enable it — silence means off, and the launch confirmation enumerates enabled
elements by name. "Claude in the council" (§5.4, semantics unchanged) is presented as one item
of the same menu so there is exactly one opt-in point per run. Elements compose freely except
critic + lenses on one seat (the critic takes one seat; lenses take the rest).

### 12.1 Critic seat
One bench member swaps its standard brief for an adversarial four-pass brief (adversarial
pass, edge-case hunt, consistency check, executability test — `SEAT-BRIEFS.md`). Launches as
a concurrent solo run (the red-team variant pattern); same findings contract; `role: "critic"`.
Judges are never told the seat exists. Two deliberate deviations from the source agent: the
minimum-10-findings quota is dropped (quotas force invented findings, which waste the bench's
adjudication capital — the anti-padding rule replaces it), and the hard questions +
Ship/Fix/Rethink verdict moved to the chair (§12.4). Known cost: the critic model can
self-identify its review in the Stage-2 bundle by shape, weakening self-bias wash-out for that
one seat — disclosed in the report. A single-seat brief variant is judged acceptable to record
to the ledger (precedent: the red-team variant records normally).

### 12.2 Expert lenses
Each seat gets a distinct expert-perspective brief (panel domain scoped with the user:
business/technical/specialty/customer/financial/custom). All legs launch as concurrent solos
(no shared-prompt wave); lens↔model assignment is random and private; `role: "lens:<slug>"`.
Two standing caveats, both disclosed: (a) **anonymity leak** — every judge can spot its own
lens-flavored review, so self-bias wash-out is weakened bench-wide; (b) **ledger pollution** —
lens reviews are not comparable to standard reviews (street-cred and confirm-rate assume a
shared task), so lens-run tallies always pass `--no-ledger`. The bench-wide task change is what
separates lenses (no ledger) from the single-seat critic (ledger ok).

### 12.3 Debate mode (Stage 2.5 rebuttal round)
The debate agent's challenge/stress-test rounds, grounded in findings instead of persona
prose: the Stage-2 tally runs `--no-ledger` (provisional); every Contested/Disputed finding
goes back to its raiser (defense mini-wave — solo per raiser: DEFEND / AMEND / WITHDRAW), the
disputing judges re-vote on defended/amended findings (one shared fanout), and the final tally
runs with the ledger. Exactly one round — the source agent's open-ended rounds become a fixed
convergence step, or cost is unbounded. Withdrawn findings stay in `findings[]` and are
auto-recorded `denied` (never presented for user decision). Missing/unparseable rebuttal or
re-vote lines mean the original claim/verdict stands. No new decision vocabulary and no engine
changes: `buildVerdict` and the renderer see a normal tally record.

### 12.4 Chair verdict scale
A chair-packet addendum: the chair closes with 3–5 hard questions plus a final parseable
`VERDICT: Ship it | Fix these first | Fundamental rethink` line, surfaced verbatim at the top
of `report.md` and in chat. Gives the council the single overall call its tier counts never
provided. Possible later engine touch: an `overallVerdict` field in `verdict.json` + a
renderer line (not needed for the prose version).

### 12.5 Future work — parallel panels
The debate agent's parallel-panels + cross-panel synthesis maps to two full council runs over
different benches or lens-sets plus a super-chair synthesis of where the panels agree,
disagree, and what each missed. Deferred: cost doubles and the run-folder conventions need
namespacing. Revisit if lens runs prove valuable.

## 13. v4.1 — the engine fast path

`amicus council run` (v4.0; extended in v4.1 with `--debate`, `--claude-review`, and `council
verdict --render`) is the **headless realization of Stages 1–3 plus the Stage-5 deterministic
artifacts** described above: the Stage-1 review wave, per-leg findings validation and bounded
repair, anonymization and run-global finding-id rewriting, the identical judge bundle, the
Stage-2 cross-review wave, the optional Stage-2.5 debate round (§12.3), the tally, the chair
synthesis, and the deterministic `verdict.json` (undecided) + `report.html` — all as **one
command with no Claude runtime** in the loop. `SKILL.md`'s engine fast path drives this directly.
The hand-driven Stage 1 → 2 → 3 waves this document describes above remain available as
`MANUAL-ORCHESTRATION.md` — the fallback for the engine being unavailable/misbehaving, a fully
custom per-seat brief beyond `--critic`/`--lenses`, or deliberate mid-stage inspection.

**Stage 4 stays human, always.** The engine is report-only: `amicus council run` never
fabricates an accept/deny decision. Claude still drives Stage 4 (§4) and finalizes the verdict via
`amicus council verdict --decisions <decisions.json> --render` (§4, Stage 5) — the fast path
changes the *transport* for Stages 1–3 plus the Stage-5 artifacts, not the decision authority of
Stage 4.

**§12.4 (chair verdict scale) is standard-on in the fast path.** What was an opt-in menu item in
the manual path is now baked into `amicus council run`'s chair packet unconditionally — every
headless chair closes with the hard questions and a parseable `VERDICT:` line, surfaced as
`overallVerdict` in `verdict.json`. There is no toggle for it on the engine path; it is always on.

**§12.3 (debate mode) headless realization: `--debate` on `council run`.** The Stage-2.5 rebuttal
round described in §12.3 is implemented headlessly in `src/council/run-debate.js`
(orchestration) + `src/council/debate.js` (pure tally-input reassembly) +
`src/council/briefings-debate.js` (rebuttal/re-vote prompt templates) — same mechanics, same
exactly-one-round rule, same withdrawn-findings-auto-denied outcome (§12.3), now driven by the
engine instead of Claude's hand-launched solos/waves. The round's summary lands in `run.json`'s
`debate` object and each affected finding's `findings[].debate` decoration — see
[docs/council.md](../../docs/council.md) for the field-by-field reference.
