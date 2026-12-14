# MODEL-NOTES — Operating Lessons for Amicus Models

This file is the `second-opinion` skill's evolving memory of **how to actually drive each model
well**. Read it before Stage 0 (council selection and launch); update it, with the user's
approval, at the end of each run (Stage 6). Keep it tight — merge and prune rather than append.

_Last updated: 2026-11-11 (fold-back, both directions, from three design-spec councils: platform
facts fail in BOTH tiers, a Confirmed error and a correctly-disputed-then-wrong dispute alike, and
no chair caught one; inline the derived user guide; deepseek truncating on a ~65 KB briefing;
kimi at the backstop cliff over ~60 KB; gemini-pro off design-spec benches; a new `gpt-pro` chair
section; the glm and minimax headings moved to the v4.16.0 pins). Prior: 2026-09-25 (the #135 record — the CI egress's first-token ranges, the busy tail,
the input-size refutation, the single-upstream pin result — and the promoted-reasoning rule as
4.14.0 ships it, #257; per-model CI notes for glm, qwen, deepseek and gpt). Prior: 2026-09-18 (the
once-only extension, #251 item 1 — the backstop now reads `session.status` at its deadline and buys
a busy session one more window; four stale line citations in the `NO_OUTPUT_BACKSTOP` bullet
re-anchored to symbols); 2026-09-16 (the
`NO_OUTPUT_BACKSTOP` global-rule and kimi-section bullets corrected —
300s default, not 120s; the retry escalation formula; the tool-call disarm; `ttftMs` as the disarm
moment; see changelog, #245); 2026-08-25 (per-section fold-back, both directions — the
`NO_OUTPUT_BACKSTOP` mechanism, conformance-vs-content plus the credit-exhaustion attribution
correction, the inlined-source-pack technique, and per-model calibration nuances upstreamed from
the field ledger; the `runStats` allowlist correction adopted back into the local ledger; see
changelog); 2026-08-03 (haiku "hard-404" re-diagnosed as a `/v1`-less `ANTHROPIC_BASE_URL`,
pre-degrade-era claims re-grounded in the announcement contract, three model sections and the
peer-consensus≠evidence rule upstreamed)._

## Global operating rules (all models)
- **Fast path:** `council run` applies `--agent Plan` / `--no-context` / `--summary-length
  verbose` and the no-tools preambles automatically; the flag rules below govern the manual path
  and sidecar solos.
- **Council runs are headless by design** (autonomous batch work): `fanout` is headless by
  definition; solo runs use `--no-ui`. Interactive GUI sessions are for the `sidecar` chat skill,
  not councils.
- **`--agent Plan`** for review/analysis — read-only, so a model can't accidentally edit the source.
- **`--no-context`** always — council briefings are self-contained; don't drag the host
  conversation in.
- **`--summary-length verbose`** — the analysis IS the deliverable; don't let it get summarized away.
- **Briefings via `--prompt-file`** (temp `_tmp-*.md` files in the run folder — `output/<stem>-council/`,
  defined in SKILL.md Stage 0) — no size cap, no shell-quoting hazards. Never inline a briefing as
  a CLI argument.
- **Run in the background (`run_in_background: true`); you're notified on completion. Don't poll.**
- **A stale MCP server kills councils with a distinctive signature — zero output on every leg.**
  If any amicus MCP tool result carries the "Amicus was upgraded on disk (running vX, on-disk vY).
  Restart your MCP client" notice, do NOT launch councils through the MCP tools — relaunch via the
  CLI (`amicus council run`, a fresh process) or restart the client first. A version-skewed server
  has timed out an entire Stage-1 wave with literally zero output bytes on every leg; that
  all-legs-zero-output shape is what distinguishes it from model/provider failures, which produce
  partial output or errors.
- **Read results from the JSON documents** (`--json`): a wave's `legs[].summary` / a run's
  `summary` is the model's output; `status`/`error`/`counts` are ground truth for failures. Never
  scrape stderr logs to judge success.
- **`conformance` measures FORMAT, not content — read an `unstructured` leg before writing it
  off.** A leg that fails to emit a parseable findings block scores zero findings in the tally even
  when its prose review is the bench's strongest — hand-extracted, one such "zero-finding" leg has
  tied for the best peers-only street-cred on its bench and carried the round's deepest structural
  finding no other seat found. Open every non-`clean` `review-<seat>.md` and judge it by substance
  before discarding it. Before blaming a model's format for a run of `unstructured`/zero-finding
  legs, **check account credit health** — a mid-run credit exhaustion produces the same signature
  (repair and judge legs failing together) and has been traced to billing, not model behavior. Tell:
  a cluster of legs failing in seconds with zero tokens, especially if OpenRouter-routed seats die
  while direct-routed seats on the same run keep working.
- **`NO_OUTPUT_BACKSTOP` is a 300s no-FIRST-token deadline (NOT 120s — re-verified against v4.11.0
  source 2026-09-16; every number in the pre-2026-09 version of this bullet was stale).** Read the
  code, not this file, before tuning: `src/utils/no-output-backstop.js :: DEFAULT_NO_OUTPUT_BACKSTOP_MS`
  is `300000`. The 120s figure was correct only through ~v4.6.2; CI
  carried a `300000` override, the maintainer read that as evidence the default was wrong, and
  300s became the default (CHANGELOG, "the default was wrong rather than merely conservative").
  CI's `council-review.yml` runs 480s.
  - **Arms at leg launch, disarms PERMANENTLY on the first substantive tick** — output growth,
    reasoning-token growth, **or a tool call**. Independent of `--timeout` — except for the ONE
    extension (below), which is clamped by it. The only knob is
    `AMICUS_NO_OUTPUT_BACKSTOP_MS`; explicit `0` disables it (documented escape hatch, which is why
    the resolver uses `envNumber` and not `Number(env) || default`).
  - **A leg's recorded `ttftMs` IS the disarm moment** (`src/headless.js :: runHeadless` measures from
    the backstop's own clock origin to the first `substantiveActivity` poll), so `runStats[].ttftMs` is
    directly comparable to the window — you can read the margin straight off a finished run.
    Measured 2026-09-16 (PR #254, CI, 480s window): the non-gpt seats first spoke at 282–468s;
    one glm leg had 12s of margin.
  - **The retry DOES escalate — the old "retry inherits the same threshold" claim is false.**
    `src/council/run-retry.js:97` forwards `escalatedBackstopMs`, and
    `src/utils/no-output-backstop.js :: extendWindowMs` computes `min(2 × base,
    floor(legTimeoutMs × 0.95))` — `run-retry-window.js :: retryBackstopMs` is now that same function
    object, re-exported (#251 item 1 moved the formula; the value is unchanged) — doubled, and clamped
    *strictly below* the leg cap rather than to it, deliberately: an
    equal-deadline tie let the backstop win only by poll-loop ordering, and losing it would downgrade
    a named `NO_OUTPUT_BACKSTOP` into a generic `timeout`. At defaults with `--timeout 20` the retry
    window is 600s; in CI (480s, `--timeout 16`) it is 912s.
  - **Since #251 item 1 the first attempt can be extended ONCE.** At the deadline the engine's
    `session.status` is read; `busy` or `retry` (next attempt within reach) re-arms the backstop at
    `extendWindowMs(window, legCap)` = the retry's formula (CI: 480 s → 912 s); `idle`, an unknown
    arm or a probe that could not answer kills at once. The CI retry leg is already at 912 s and
    records `not extended: … leg cap`. Read `backstop` on the leg document (`extended`, `why`) and
    the death report's last clause to tell a saved leg from a delayed death.
  - **A tool call disarms this detector, so it cannot catch a tool wedge.** A model that immediately
    fires a tool call disarms the backstop within seconds; only the separate
    `TOOL_CALL_STALL_MS` (`src/headless.js :: TOOL_CALL_STALL_MS`) can kill it after that, and *that* window is
    not doubled on retry. Since v4.9.8 review-mode seats run with no tools at all (`council-seat`),
    unless the review runs inside a git repository, where seats read a copy of it with `read`, `glob`
    and `grep` by default (#307), so this concerns tree reviews, task mode and `--tools` opt-ins.
  - The error text ("likely a listed-but-not-serving model or a dead endpoint") names the
    mechanism's design target, not the case in front of you; it fires identically on a dead route
    and on a live model that simply thinks past the window. **Distinguish with a solo re-run before
    blaming the model.**
  - Size an override from the *slowest observed leg's `ttftMs` × 2* with headroom. It applies to
    every leg in the process, so raising it loses the genuine dead-endpoint fast-fail for the whole
    bench.
  Originally filed upstream as BourbonDog/amicus#129; corrected under #245.
- **First-token time on the CI egress (one OpenRouter key, concurrent legs) is continuous and
  wide, and input size does not drive it — size a window from `ttftMs`, never from the briefing
  (the #135 record, closed at v4.13.0).** Measured on three CI rounds: gpt 8–18 s, the gemini-pro
  chair 14–18 s, deepseek 34–260 s, qwen 80–275 s, glm 157–411 s, with no gap in the sequence; a
  411 s first token still completed. Across 27 local artifact sets (295 legs) first-token time
  grows ~1.6 ms per input token pooled (~0.17 ms on Stage-1 first attempts), so an input-derived
  window never binds against the 480 s floor — shrink a briefing for quality, never to buy a seat
  time.
  - **The tail is a busy provider stream.** On 4.12.0 every backstop kill read `(session: busy)` —
    8 of 8 across four CI rounds — and the once-only retry healed most of them, with first tokens
    that vary widely for the same seat under the same briefing shape (qwen 402 s and 154 s on the
    same day; 503 s once, saved only by the 912 s retry window). That is the case the once-only
    extension in the bullet above answers.
  - **A single-upstream pin does not remove it.** qwen pinned to one OpenRouter upstream (`reka`)
    for two rounds was served by it and still lost 3 of 5 pinned legs at the backstop; the CI pin
    channel ships blank. A pin buys attribution, not speed.
- **A seat that answers only in its reasoning channel has delivered nothing — since 4.14.0 the
  council treats it that way (#257).** When the engine's last message carries reasoning and no
  text, the mirror promotes the reasoning to `output` and the leg document says `promoted: true`;
  a solo `amicus start` still prints it as the answer, followed by a stderr `Note:` that says it is the model's reasoning. A council never adjudicates it: a promoted
  Stage-1 review fires the once-only retry, and a seat whose retry repeats it is lost (a `Notice:`
  names the cause; exit 2); a promoted judge, defence or re-vote is relaunched once with its
  original briefing, never repaired against its deliberation; a promoted chair is handled as a
  chair with no output. Before 4.14.0 it was adjudicated as a review: once in three CI rounds the
  qwen seat answered with 40,332 reasoning tokens and 1 output token, the 149 KB deliberation
  became 92 % of the Stage-2 bundle, and three of four judges died on it. A seat that does this on
  every call loses every council it sits on — re-seat it. On the manual path (`fanout`, solo legs)
  read `promoted` on the leg document before bundling a review; a build older than 4.14.0 sets no
  flag, and there a `review-<seat>.md` that opens in the first person with no fenced block is this
  case — keep it out of any bundle you assemble.
- **Transient provider errors** (502s, connection drops): re-run the affected leg (solo
  `amicus start --json`, same briefing file) or the wave — see per-model notes for
  model-specific signals. Never present a half-finished run as an answer.
- **Seat losses are announced, retried once, and exit-coded — read the surfaces, don't diff
  finding counts.** Every lost seat/leg is announced in one voice on stderr and recorded in
  `run.json.degrades[]`, `verdict.json.degrades[]`, the report's **"What was lost"** section, and
  `verdict.seatLoss`, and the run exits degraded (2). A Stage-1 wave or leg that dies is relaunched exactly once (serially, after the
  surviving launches settle; skipped when the run is already over `--max-cost`; an
  `OUTPUT_LENGTH` death is relaunched once at double its output budget, on one verified engine of its own, and the
  `Notice:` says why when it cannot be — the lever past that is `outputBudget`): a heal announces
  as a `Recovered:` line and the run stays exit 0; a seat still dead after its retry is recorded
  with both attempts named in the why. A dead route still doesn't stop a council — it shrinks it —
  but the shrinkage is no longer silent: confirm the bench you paid for from
  `seatLoss`/`degrades[]` after every run, because a shrunken bench weakens the tiers (fewer
  corroborators per finding).
- **Credentials:** keys live in `~/.config/amicus/.env`. The legacy `~/.config/sidecar/.env`
  fallback was removed in v2.0.0 (see `docs/SHIMS.md`). Configure with `amicus setup`. If
  `ANTHROPIC_BASE_URL` is set anywhere in the environment, it must carry its `/v1` suffix for
  direct-Anthropic legs — see the haiku section for the full diagnosis.
- **PowerShell `--models` quoting (Windows):** always quote comma-separated model lists —
  `--models "gemini,gpt,deepseek"`. Unquoted, PowerShell splits on commas and amicus receives one
  mangled alias → instant arg-parse failure. (Now baked into every SKILL.md example.)
- **Inject the current date into briefings for time-sensitive artifacts** (resumes, dated plans).
  Headless models don't reliably know "today": one run produced a false "future-dated" blocker two
  judges then confirmed. (Now a Stage-0 rule in SKILL.md.)
- **Very long artifacts (80k+ words) break the agent-reads-the-file transport for some models.**
  gpt/deepseek/grok have handled 82k-word agentic reads; gemini(-flash) and kimi stalled (narrate-
  stall / 25-min timeout / poller "Incomplete"). Pre-select proven long-read models or inline the
  text for large-context models.
- **Long agentic reads can "narrate-then-never-deliver" even on capable models that DO finish
  reading — bake the anti-narration hardening into the FIRST attempt, not the retry.** Models have
  done a genuine full chunked read (confirmed by realistic input-token counts) and then ended the
  turn with only process narration ("Continuing…"), never producing the review + JSON: the read
  completed, but the turn budget ran out before the switch from reading mode to writing mode.
  Whenever the task requires many sequential file-read tool calls before writing, the briefing
  needs an explicit preamble: *"this is headless with no follow-up turn; you must produce the
  complete deliverable by the end of THIS response; if running low on room, stop reading early and
  write from what you have rather than deliver nothing."*
- **Multi-FILE agentic reads stub out like long single reads — even WITH the anti-narration
  preamble baked in.** Weaker readers have returned narration stubs of roughly 60–100 chars on a
  multi-file packet despite the standard preamble. Treat a many-file briefing as a long-read task:
  expect stubs, retry solo once with the identical briefing, then substitute the model — or
  pre-concatenate the packet into one file for weaker readers.
- **For code/plan review, inline a curated source pack and forbid tools — it eliminates the
  narrate-then-stub class outright.** Instead of pointing seats at a repo to read live, put the
  artifact plus a line-numbered extract of exactly the cited source regions directly in the
  briefing, each headed with its real file path, under an explicit "everything is inline; do NOT
  use any tools or read any files" preamble. This has produced first-attempt findings from every
  seat on a bench — including models whose documented failure mode is multi-file agentic reads —
  and it makes citation-checking possible, since reviewers can verify line numbers against the
  pack. Trade is a bigger briefing per seat; worth it whenever the question is "are these claims
  true of this code?"
- **When a spec promises user-facing behaviour, inline the derived user guide as an appendix.**
  Appending a ~15 KB participant guide to an ~86 KB spec let three seats catch five places where
  the guide contradicted the spec, including a worked example that failed the spec's own lint rule.
  No reviewer of the spec alone could have seen them. The cost is about 20% more input.
- **`--agent Plan` can trigger a literal, hard "planning mode — cannot execute" refusal on some
  models** (terse, near-zero-token responses), not just the intended read-only tool restriction —
  and prompt wording alone has not fixed it; switching that model to `--agent Build` has, immediately.
  On the manual path, Stages 2-3 never touch the source file (the briefing is self-contained plus a
  no-tools preamble), so `--agent Build` is safe there; reserve `--agent Plan` for Stage-1 legs
  that read the source, and fall back to Build per-model on a hard refusal.
- **Debate mode rarely fires on correctness questions — design for it or expect a no-op.**
  `--debate` only engages findings the tally marked Contested or Disputed, and judges agree far
  more than expected: **2 disputes in 123 adjudications across four councils** (gemini/gpt/qwen).
  Three of those four runs produced zero debatable findings, so the round never ran. Bug hunts
  converge — a race condition either exists or it does not. If you want a rebuttal round, brief a
  genuine judgement call (architecture, tradeoffs, "is this over-engineered"), not a defect hunt.
- **Peer consensus is not evidence on published, checkable numbers — verify against a primary
  source before applying such a finding, especially from the Confirmed tier and findings that
  survived debate.** In one paid council, 2 of 23 findings were factually wrong about published
  specs and BOTH sat in the tiers that are supposed to signal reliability: one reached Confirmed
  on two peer agreements, the other hardened after a debate round in which a correct dispute was
  talked out of its objection. A rebuttal is a rhetorical performance — judges re-voting on a
  persuasive defense have no more access to the spec sheet than they did the first time. Any
  finding that asserts a published figure (spec, capacity, rating, dimension, date) gets a
  verification pass before you act on it.
- **Platform facts fail the same way, in BOTH directions — verify every tier, Disputed included.**
  Claims about plan tiers, permissions and product behaviour (which features a hosting plan
  includes, how a review rule is evaluated, whether a tool runs hooks) have reached Confirmed 3-0
  while false in three consecutive councils on one design spec, each time from a different seat,
  often at "high" confidence. A false Confirmed premise can also **cascade**: judges then disputed
  a largely-correct finding on the strength of it. And a 3-0 Disputed finding from the
  lowest-ranked seat was the one that was probably right. A unanimous vote is no more evidence than
  a single seat on a platform fact. Before Stage 4, check every plan-tier, pricing and
  platform-behaviour claim against the vendor's docs whatever its tier. The chair's "Contested
  Claims" / "Open Questions" section is a useful list of targets, but no chair across those runs
  flagged a Confirmed platform error, so it is not a substitute for the check.
- **Read spend from `run.json`, never from a provider credit balance.** `usage.cost.amount` is the
  run total; per-leg costs are in `runStats[].usage.cost`. Only OpenRouter-routed legs move the
  OpenRouter balance — gemini/gpt/anthropic bill directly against their own keys, so inferring cost
  from that balance under-reports it badly (observed: ~6x low). A 3-model bench + chair + debate is
  roughly **$0.60-0.80 per run**, not cents; budget `--max-cost` accordingly or the chair gets
  skipped mid-run (exit 2, degraded) when the debate legs push the total past the ceiling. Totals
  read higher again as of v4.7 — repairs, failed chair attempts, and superseded legs now get their
  own `runStats` rows too — so anything keying `runStats` by model must use an **allowlist**, not a
  judge exclusion; see `docs/council.md`'s `runStats[].role` roster (under `amicus council tally`)
  for the exact set.
- **Budget Stage 2 at rough parity with Stage 1 on a multi-seat bench, not as a rounding error.**
  Every judge reads the *whole* anonymized bundle, so judge input scales with `seats ×
  review-length` while Stage-1 input is just the briefing — on a 4-seat bench the bundle is often
  larger than the briefing itself. Rule of thumb: estimate Stage 2 ≈ Stage 1, then add the chair.
  The old habit of treating cross-review as cheap comes from small benches with short reviews.
- **Expect agreement inflation in Stage-2 adjudication.** The judge contract defines `agree` by
  worked example ("an 'I missed this — it's valid' counts as agree") but gives no example for
  `dispute` and no positive definition of `neutral`, while requiring a verdict on EVERY finding —
  including ones outside a judge's focus. A council reviewing this contract flagged the asymmetry
  unanimously. Weigh a lone `Confirmed` tier accordingly, and prefer `Contested` evidence over
  vote counts when a finding matters.
- **`council run` prints nothing until the run is terminal.** The run id is generated internally and
  the only stdout write happens after the run resolves, so a backgrounded `council run` gives you no
  id to watch. **Pin it up front with `--run-id <id>`** and point `amicus watch <id>` at it directly.
- **Resolve every alias before you spend.** Two failure shapes, both cheap to pre-empt:
  - **An alias that does not exist aborts the run before any spend** — `resolveModel` throws
    `Unknown model alias '<x>'`. `deepseek-r1` is a recurring guess and is **not** shipped; the real
    alias is `deepseek`. Check the alias table (`amicus models`) rather than inferring a name from a
    model's marketing string.
  - **A local alias override can silently upgrade a "cheap" seat to a frontier model.** Aliases in
    `~/.config/amicus/config.json` take precedence over the shipped routes, so a bench you picked for
    price can resolve to a Pro/preview tier and trip a low `--max-cost` (exit 1) — or quietly cost
    5-10× what you budgeted. Confirm what each seat actually resolves to before a budget bench.
  - **`amicus models` shows what THIS machine resolves an alias to, not the shipped catalog.** It
    merges local `config.json` overrides silently, so a CI runner or a teammate's machine — which
    carries no user config — can seat a materially different model under the identical alias and
    price. To know what actually ships, read the alias table in `src/utils/curated-models.js`
    directly rather than trusting a local `amicus models` listing.
- **The chair cannot also hold a bench seat**, so a bench built from budget aliases cannot chair
  itself with one of them — pick the chair from *outside* the bench list.
- **Stage-6 approvals:** write the proposed MODEL-NOTES diff to a run-folder file and put that path
  in the approval prompt — chat-text diffs can be hidden behind the approval dialog.

## Stage-2 cross-review briefing tips

- **Send the same anonymized bundle to every judge** — stable labels Review A/B/C…, no model
  names — so rankings are directly comparable (one fanout wave distributes it).
- **Require a `FINAL RANKING:` block** at the end of the response (e.g. `1. Review C / 2. Review
  A …`), plus a per-finding `agree | dispute | neutral` verdict with a one-line reason for each
  finding referenced by run-global label id (e.g. `A2` = Review A's 2nd finding).
- After de-anonymizing, assemble the tally input (see SKILL.md Stage 2 assembly recipe) and run
  `amicus council tally <input.json> --json` — do not hand-tally tiers or street-cred numbers.
- Telling judges that **material severity inflation can justify a `dispute`** sharpens adjudications.
- **Plan-agent judges can wander to tools** (reading run-folder files = anonymization leak). The
  no-tools preamble is now mandatory in SKILL.md Stage 2/3 — keep it verbatim.
- The tally input needs **all five keys** (`meta` incl. `meta.models`, `findings`, `adjudications`,
  `rankings`, `runStats`) — see the SKILL.md Stage-2 recipe step 0.
- **Claim-class dedup glosses rationale errors.** When several reviews raise the same claim, judges
  adjudicate the class ("same as A3 — agree") and skip verifying each finding's own rationale text:
  a direction-inverted arithmetic detail inside an otherwise-correct finding drew unanimous agrees
  despite an explicit "dispute material factual errors in the rationale" instruction. If
  rationale-level precision matters, instruct judges to independently verify the numbers in each
  finding; otherwise expect class-level adjudication and let the chair reconcile details (a chair
  has caught and corrected such an error unprompted).
- **Optional council elements (v2.2.0) verified live:** critic seat (solo-alongside-fanout;
  `role: "critic"` passes through `council tally` untouched), debate mode's nothing-to-debate path
  (provisional `--no-ledger` tally → skip rebuttals → final ledger-recorded tally), and the chair
  verdict scale (parseable `VERDICT:` line + hard questions) all behaved per SEAT-BRIEFS.
- **Debate's defense/re-vote waves have now been exercised** (an ideation council, where severity
  means impact rather than correctness): they parse and tally cleanly, and the round behaves as a
  **rescope** mechanism rather than a defense — raisers overwhelmingly AMEND (downgrade an
  overstated severity, narrow a scope) rather than DEFEND, and amendments are re-confirmed on the
  re-vote. Expect high-amend / low-defend; the idea usually survives, the severity claim often does
  not. In ideation councils, **cross-lens convergence** (independent lenses proposing the same
  idea) is the strongest priority signal — compute it yourself when clustering; it is
  complementary to, not the same as, the tally's agree/dispute tiers.

## Per-model notes

### Gemini  (`--model gemini`)
- **Strengths:** fast, very large context. Good for broad sweeps and long documents.
- **Quirk:** tends to narrate intentions and pad with preamble; instruct it to emit the
  structured output verbatim, without preamble. (Historical: its narrate-then-glob habit used to
  trip the old headless poller; the engine handles tool-call gaps now — F1.)
- Don't trust its self-reported version string ("I am gemini-X") as ground truth.
- **Red-team:** takes an adversarial brief well — high variance by design; use when consensus risk is high.
- **Blind self-votes are inconsistent** (self-#1 in some runs, self-last in others) → discount self-votes either way.
- Before 4.22.0 the alias resolved to **flash** tiers, and these notes are from them: fast, shallowest coverage, yet a recurring sharp fact/consistency checker (it alone refuted a bench-wide date error), cheap cross-check value. Since 4.22.0 it follows Gemini 4 Hydrogen, which costs more; see the Gemini 4 Hydrogen section (two CI review rounds so far).
- **Asserts quantitative "corrections" (timings, capacities) with unearned confidence** — one such
  "severely wrong" correction was disputed 3-0, including its own blind self-dispute. Cross-check
  its numeric claims before weighting; its honest blind self-disputes are a useful calibration tell.
- **Unreliable on long agentic reads** (see global rule) — inline the text or swap models for book-length material.

### DeepSeek  (`--model deepseek` → via OpenRouter)
- **Strengths:** resilient; produces strong, well-structured, well-cited critical analysis. A good
  default reviewer and a proven chair.
- **Quirk:** occasional transient 502 mid-run → re-run the leg.
- Proven chair (many clean chairings) — decisive, well-structured synthesis.
- As a Stage-1 reviewer of human-facing documents it **over-escalates severity** (typos/tenure → "blocker"); discount its blocker labels against peers. Prune its self-retractions when tallying.
- **"Agree-with-the-adversary" lean:** it has been the lone endorser of a red-team's harshest claims, turning them Contested — cross-check before treating its lone agreements as consensus.
- **Stub-on-fanout / clean-on-solo-retry:** its Stage-1 fanout leg has returned a sub-100-char
  narration stub despite the anti-narration preamble, then produced a full review on a plain solo
  retry with the identical briefing — retry solo before substituting the model.
- **On the CI bench: first token 34–260 s, and with glm the seat most often killed as a JUDGE at
  the 480 s wall** — judges get no retry (the 4.13.0 once-only extension is their only second
  window), so a deepseek judge lost at the backstop is a lost adjudication, not a delay. Its
  Stage-1 retries heal (retry first tokens of 282 s, 388 s and 133 s observed). It has also
  answered once entirely in its reasoning channel, on a Stage-1 retry on
  `openrouter/deepseek/deepseek-v4-flash-0731` (4,095 reasoning / 3 output tokens) — the #257 case
  is not a qwen quirk.
- **On a very large inlined briefing (~65 KB) it spends its output reservation thinking.** One
  Stage-1 leg's first token came at 523 s (past the 300 s window, saved by the once-only extension),
  then it stopped for length after ~30 K reasoning / ~2 K output tokens, and its findings came from
  a repair the engine marked unverifiable. A seat that dies this way with no answer is relaunched once
  at double its output budget; raise `outputBudget` for briefings that size, or expect a truncated
  review.

### GPT  (`--model gpt` → via OpenRouter)
- **Strengths:** reachable via the OpenRouter key; resilient; very thorough structured critique
  (25 findings on a 1-page framework). Cleanly separates the review criteria.
- **Quirks:** verbose — peers dinged it for volume-over-judgment (good coverage, lower
  discrimination); **self-ranked its own review #1** in cross-review → discount self-votes.
- Ranked genuine #1 by all judges (incl. non-self) in one run — thoroughness is real, not a self-vote artifact. Handled an 82k-word agentic read cleanly — but a later similar-size read delivered only narration until retried with the anti-narration preamble; apply the preamble to gpt by default, not just to weaker models.
- **Asserts context-dependent facts (dates, "is this future?") without verifying** — and self-confirms them in adjudication. Cross-check any time-dependent claim it raises.
- A good calibration anchor in cross-review: confirms observational findings, disputes interpretive overreach. A repeatable role: the seat most likely to catch **confidence inflation** in an otherwise-correct argument (theoretical risk asserted as demonstrated mechanism, proxies used as pseudo-diagnostics).
- **When gpt disputes a specific numeric claim, weight that dispute heavily before a debate round erodes it** — it has been right and then talked out of the objection by a persuasive rebuttal (see the peer-consensus rule).
- **On long, dense, code-heavy artifacts it returns fast and skims — seat it for calibration, not
  coverage, there.** Where it returns 25-32 findings on prose/resumes/business docs, on a dense
  technical/code plan it has come in the fastest leg on the bench by a wide margin with only a
  couple of findings against peers' 8 — both real, both confirmed, so this is shallow rather than
  wrong; its lifetime confirm-rate held. Put a slower, deeper model on coverage and let gpt anchor
  calibration on artifacts like this.
- **The one fast seat on the CI egress:** 8–35 s first token in every measured round while its
  peers sat 100–400 s out; in those rounds it never narrated and never died at the backstop (its
  one loss was a credit refusal, a different class). When a round loses judges to the wall, gpt is
  usually the judge that survived — read a gpt-only adjudication as `thin-cross-review`, not as
  consensus.
- **Its calibration-anchor role does not cover platform plan-tier facts.** On a design spec it
  asserted, at "high" confidence, a hosting-plan feature that the vendor's docs restrict to paid
  tiers, and the bench confirmed it 3-0. Verify its platform claims like anyone else's (see the
  platform-facts rule).

### Grok  (`--model grok` → via OpenRouter)
- Very fast legs; credible judge and chair (rejected its own weak findings as chair; honest blind self-rank).
- Strong red-team fit; handled an 82k-word agentic read. Weight its **observational** catches heavily and its **interpretive** verdicts cautiously (bench pattern: the former confirmed, the latter disputed).
- Stage-1 non-red-team reviews skew to scope-inflated "missing content" majors.
- Has **hard-refused under `--agent Plan`** ("Plan mode active… cannot execute"; near-zero tokens)
  where `--agent Build` worked immediately — prefer Build for grok legs (see the global Plan-refusal rule).
- **Fabrication risk on long-document tasks:** one fast, suspiciously low-fresh-token response
  contained an invented "major"-severity finding plus unsupported flavor details, verified false
  against the source. A later run under Build (genuine read, no fabrications on spot-check)
  partially rebuilt confidence — usable for red-team slots under Build **with the spot-check
  discipline**: verify its most specific/surprising claims against the source before letting them
  into a council.

### Kimi  (`--model kimi` → via OpenRouter)
- The bench's sharpest adjudicator (caught strawmen and misreads other judges waved through).
- Repeatedly the **top-ranked reviewer on consumer-practical, safety-heavy artifacts** (food
  safety, mechanical advice) — top-ranked in two such runs (unanimous in one), with the most
  granular findings on the bench and genuine structural catches.
- Its specificity is also its risk: it reaches for **exhaustive quantitative claims ("every",
  "all", "none") that are directionally right and literally wrong** — and it has successfully
  DEFENDED one in a debate round against a correct dispute. Verify its universal quantifiers
  against a primary source (see the peer-consensus rule). It has also been observed doing the
  opposite well: correctly scoping its own blocker-severity finding as *contingent on an unprobed
  precondition* rather than asserting it outright — a genuine calibration improvement worth
  crediting when it shows up.
- **Top-ranked on process/design-spec reviews too** — #1 or tied #1 by every judge in three
  consecutive councils on one spec, with the run's deepest security catches (both verified true).
  The quantifier risk travels with it: in two of those runs its categorical platform claim ("this
  tool never runs hooks", "one approval from any owner satisfies the rule") reached Confirmed and
  was wrong, and one drove judges to dispute a correct finding. Weight its structural catches
  heavily; verify its categorical platform claims.
- **Its time-to-first-token now sits directly on the `NO_OUTPUT_BACKSTOP` cliff, not comfortably
  under it** — observed legs have run past the 300s default (see the Global `NO_OUTPUT_BACKSTOP`
  rule: 300s default, 480s in CI). Size any override from the run's own slowest observed leg's
  `ttftMs` × 2 with real headroom; it still gates wave wall-clock either way. Measured on
  `kimi-k3`: a ~21 KB briefing ran clean with no override (first tokens 143 s Stage 1, 109 s as
  judge), but briefings over ~60 KB put the first token at 281 s and then 324 s — the second past
  the window and saved only by the once-only extension.
- Stalls on long agentic reads (poller "Incomplete" with only a preamble). Reserve for short-artifact work.
- **A bad choice for a tool-using seat** (`--tools read,glob,grep`, or any run where seats read a
  tree). Measured 2026-12-06 on `kimi-k3` over eight review runs of about 60 tool calls a seat: it
  lost four of eight first attempts (three ran to a 25-minute leg limit while still reading, one
  died on a provider error raised during tool use), needed its once-only retry to recover three of
  them, and lost one seat outright. Its legs cost several times the other two seats' combined, and
  one run reached its cost ceiling before Stage 2. Both of that bench's false claims were its own,
  each on a file it did not open or misread. The same eight runs with `glm` in the seat had no
  timeout, no lost seat and about a third of the total cost, at the same accuracy. Keep kimi for
  inline briefings, where the notes above stand; give a tool-using seat to another model.

### Mistral  (`--model mistral` → via OpenRouter)
- Fast, broad coverage, catches real issues.
- **Hallucination risk is real:** has invented non-existent product models/specs, disputed independently by two judges. Cross-check every specific model number or product claim it introduces.

### Claude  (in-council, when toggle on)
- Consistently the most *calibrated* reviewer (no severity inflation; findings overwhelmingly Confirmed; bench-best street-cred in recent runs) but sometimes the least *original* — it can miss the boldest single catch. Treat as a reliability floor, not a discovery engine — though on some benches its findings have anchored the entire Confirmed tier.
- Its own checkable, arithmetic-style claims deserve the same **mechanical verification** as everyone else's: one calendar-consistency claim in a Claude first-pass review was a genuine reasoning error, caught only by computing the dates programmatically before submission (see General). The same holds for its claims about Claude Code itself: in two design-spec councils one of its own findings on Claude Code behaviour (permission rules, skill loading) was partly wrong and was corrected against Claude Code's docs before Stage 4.

### haiku  (`--model haiku`) — **the "hard-404" was the environment, not the model**
- **The model was never the problem.** The direct-Anthropic route returned an instant `Not Found`
  (~2 s, zero tokens) on every invocation of a paid corpus — 3 of 3 legs across two runs, as chair
  and as bench seat — and the standing diagnosis was a rotten alias. It is not: the cause is an
  **`ANTHROPIC_BASE_URL` set in host form, without its `/v1` suffix**. Anthropic SDKs (including
  Claude Code itself) treat the var as a HOST and append `/v1` themselves; OpenCode's provider
  layer treats it as the full prefix — so a value that is correct for the host app kills every
  direct-Anthropic leg amicus launches. Proven by control pair: an identical `fanout --models
  opus` call fails "Not Found" on the host form and completes with `/v1` appended.
- **Symptom signature:** instant "Not Found", zero tokens, direct-Anthropic routes only —
  OpenRouter-routed legs in the same run are unaffected. It hits every direct-Anthropic alias
  equally (haiku, opus, sonnet, claude; `fable` is OpenRouter-only and unaffected), so a "dead"
  cheap seat and a "dead" frontier chair with this signature share one cause.
- **The check:** inspect `ANTHROPIC_BASE_URL` in the environment amicus actually runs in — the var
  can live only in a parent process's env (e.g. the host app), absent from every shell profile and
  settings file on disk. If it lacks `/v1`, that is the kill. A doctor check for this is filed on
  the backlog; until it ships, check by hand before blaming a model or an alias.
- Seat-loss mechanics for a dead route are the same as any other loss — announced in one voice,
  exit 2 if still dead. A dead Stage-1 seat gets the one retry; a dead CHAIR walks the chair's own
  chain instead — same-chair retry, then promotion of the best non-bench model from the ledger —
  with the actual chair checkpointed into `run.json` (see the seat-loss bullet in Global
  operating rules).

### GLM  (`--model glm` → `glm-5.3` via OpenRouter as of v4.16.0; the observations below are from 5.2 except where marked 5.3)
- The v4.4.0-era "structured-output reliability not established" warning is **withdrawn as
  wrong-cause**: its `unstructured`-conformance results and repair refusals traced to two
  since-fixed engine defects (the unanchored fence extractor that truncated any JSON quoting a
  code fence, and repair prompts that omitted the artifact under repair — both fixed in v4.4.1),
  not to the model. Conformance has been `clean` in subsequent paid runs.
- Cheap and fast; **ranked best-by-peers on an ideation-bench debut** — a focused,
  fewest-findings reviewer whose findings land. Promising budget-to-mid bench member.
- **First recorded confident fact error:** it asserted an engine spec that the primary source (the
  owner's manual) contradicts outright — and the finding reached Confirmed on two peer agreements,
  denied only by a post-council verification pass. Treat glm's confident factual assertions as
  unverified until checked (the peer-consensus rule exists because of findings like this one).
- Honest under pressure both ways: it refused to fabricate on repair attempts, and it has
  withdrawn a contested finding cleanly in debate. An honest refusal still costs the seat — watch
  `conformance` per seat, not just the finding count.
- **Cheap-seat pattern across repeat use: low finding count, high calibration value.** It has
  repeatedly been the cheapest seat on its bench while contributing fewer findings by volume than
  peers, but its findings have skewed toward internal-consistency catches (a claim contradicted by
  an earlier section of the same artifact) rather than raw coverage — read them for that, not for
  volume, before discounting a low count.
- **glm-5.3 on a process/design spec: ranked last by every judge, and a second fact error.** The
  cheapest and fastest seat (first token ~20 s, clean conformance), but its calibration-over-volume
  value did not show, and it independently made the same false hosting-plan claim another seat
  made; that claim reached Confirmed 3-0 and was denied only after verification. Keep treating its
  confident factual assertions as unverified.
- **First use as chair was clean and notably good:** recognized when two surviving reviews had
  split the labor rather than duplicated it and synthesized across that seam instead of flattening
  it. A viable chair candidate alongside deepseek.
- **Slowest first token on the CI egress:** 157–411 s measured, 468 s once (12 s from the 480 s
  line), and a 411 s first token still completed. Its Stage-1 first attempt has died at the wall
  and healed on the once-only retry more than once (retry first tokens of 28 s and 34 s). Size a
  window from glm's `ttftMs`, not gpt's. As a judge it has answered entirely in its reasoning
  channel (0 output tokens) — 4.14.0 relaunches such a judge rather than using it.
- **Holds up as a tool-using seat** (5.3, measured 2026-12-06): eight review runs with
  `--tools read,glob,grep`, 43 to 89 tool calls a leg, no timeout and no lost seat, 4 to 9 findings a
  run, one false claim in the eight runs (on a file it never opened). As a judge on those runs it
  disputed more than the other two judges did.

### Qwen  (`--model qwen` → qwen3.8-max via OpenRouter; distinct from `qwen-coder`)
- Very large context (1M tokens per catalog). As a red-team substitute it has produced a thorough,
  well-organized adversarial review with accurate, specific line citations and genuinely unique
  catches that verified true against the source — weight its specific, cited claims heavily.
- Same observational-vs-interpretive split as grok: its cited observational findings get
  confirmed; its "blocker"-severity interpretive claims get disputed as genre-normative. Weight
  its severity labels on broad interpretive claims cautiously.
- **Do not assign qwen Stage-1 multi-file reads.** Its proven mode is single-file reads and
  short-artifact work: a book-length single-file read succeeded on retry with the anti-narration
  preamble, but multi-file packets have produced narration stubs twice in one run — with the
  preamble present, under both Plan and Build. It narrates rather than refuses under Plan.
- **Inlining removes its multi-file-read failure mode entirely.** On a fully inlined briefing (no
  agentic file reads) it has tied for most findings on the bench and ranked #2 by every judge —
  the counterpart to the multi-file-read stalls above. Seat qwen for inlined verification-
  scaffolding review; keep it off agentic multi-file reads.
- **On the CI bench's qwen seat** (a different model: `openrouter/qwen/qwen3.8-27b` since
  2026-08-27): first token 80–275 s, with same-day swings of 402 s against 154 s and one retry
  saved only by the 912 s window, at 503 s; and once in three rounds an answer entirely in its
  reasoning channel (40,332 reasoning / 1 output tokens) — the #257 case, which 4.14.0 retries
  instead of adjudicating. Pinning it to one upstream (`reka`) served the model and did not remove
  the first-token tail (3 of 5 pinned legs failed).
- **On a very large briefing the CI seat can spend its whole output budget thinking** (2026-12-07,
  `qwen3.8-27b`): on two review rounds of one pull request, with a briefing of about 245 KB, it
  wrote no review either time. One leg used 62,981 reasoning tokens for 1 output token, and its
  retry 37,318 for 0; the next round's leg stopped for length at 64,004 reasoning and 0 output
  tokens against a 64,000-token output budget. Keep it off briefings that size. The CI bench
  replaced it with Gemini 4 Hydrogen (below).

### minimax  (`--model minimax` → `minimax-m4` via OpenRouter after v4.21.0; the notes below are from m3, the pin from v4.16.0, and m2.7)
- After v4.21.0 the shipped `minimax` alias follows `minimax-m4` (owner ruling 2026-12-11). The notes below
  are from m3 and m2.7; m4 is not yet observed on a council.
- Fast (~2 min review legs), cheap, `clean` findings-JSON conformance on debut.
- Took the **critic seat** brief exceptionally well: unanimously ranked #1 by its bench, full
  coverage on a ground-truth test, zero padded findings under the anti-padding rule. A strong
  default critic-seat candidate.
- **Quirks:** occasional CJK character intrusions mid-English prose (cosmetic; the findings JSON
  is unaffected); can invert the direction of an arithmetic detail inside an otherwise-correct
  rationale — see the claim-class-dedup tip in Stage-2 briefing tips.
- **minimax-m3 as critic on a long design spec: ranked 4th by every judge, including itself, and
  the cheapest seat by ~10×.** It still raised useful specifics no one else did (an ownership rule
  that would flag every change, spikes with no fallback, ambiguous cross-repo issue references).
  Two of its findings rested on false platform premises, and the bench correctly disputed both.
  Many of its `claim` fields quoted the spec instead of stating the defect, so the defect lived only
  in the rationale — read the rationales.

### qwen-coder  (`--model qwen-coder` → via OpenRouter; distinct from `qwen`)
- Very fast (16–22 s legs, review and judging alike), `clean` conformance, competent
  core-blocker coverage on prose/PRD artifacts.
- Ranked last on its debut bench — misses the offline, interruption-handling, and
  test-methodology gap classes stronger seats catch. Fine budget-bench filler; do not chair it.

### GPT-5.6-Terra  (`openrouter/openai/gpt-5.6-terra`)
- Debut (one paid ideation run): `clean` conformance, thorough — the most findings on its bench.
  Handled an inlined ~13K-token digest cleanly under `--agent Build`.
- The priciest leg on its bench (~5× the cheap seats) and it self-ranked #1 (discount self-votes,
  as always) while peers ranked it lower — thoroughness did not convert to peer standing. Low-N;
  re-confirm before leaning on it.

### Gemini 3.1 Pro  (`openrouter/google/gemini-3.1-pro-preview` — reached only by this full id; the shipped aliases follow Gemini 4)
- After v4.21.0 the shipped `gemini-pro` alias follows Gemini 4 Neon and `gemini` follows Gemini 4 Hydrogen
  (owner ruling 2026-12-11, issue 323). The notes in this section are about 3.1 Pro, now reached only by its
  full id; Neon is not yet observed on a council.
- Debut (one paid ideation run): `clean` conformance, mid-bench peer standing.
  No narration or stall — but the material was INLINED, not an agentic read (where gemini-flash
  historically stalls); don't extend the result to agentic reads untested.
- To seat 3.1 Pro, name its full id. The shipped `gemini-pro` alias live-resolves to the current
  Pro-class tier (Gemini 4 Neon) and falls back to its pin, `openrouter/google/gemini-4-neon`, not to
  3.1 Pro; the bare `gemini` alias gives you Gemini 4 Hydrogen, not flash.
- **Do not seat it on process or design-spec reviews.** In three consecutive councils on one spec
  it was ranked last by every peer (it self-ranked #1 once). Its failure shapes: **stale platform
  knowledge stated at "High" confidence** (it denied features a current desktop app has);
  "categorical impossibility" blockers the bench disputed; and `claim` fields that restated spec
  text instead of the defect, so the tally and judges saw non-findings until they read the
  rationale. Its true findings were almost all duplicates of other seats'. Its one unique value was
  a 3-0 Disputed finding that was probably right — so don't let its rank decide its findings when it
  is seated, but give the seat to a stronger reviewer.

### GPT Sol Pro  (`gpt-pro` → `openai/gpt-6.1-sol-pro` as of v4.16.0)
- **A clean, well-structured chair in three consecutive councils** (~50–75 s each): deduplicated
  large Confirmed tallies into themes, correctly rejected categorical "impossible" claims, and
  closed with hard questions that each mapped to a real design gap. In its first run it said
  outright that Confirmed "does not establish technical truth" and named exactly the two platform
  claims that later proved wrong.
- **But it is not a fact check.** In the next two runs it named no platform claims as
  verification targets, accepted a 3-0 dispute that was probably wrong, and upheld a Confirmed
  platform error as "material despite one peer dissent". Treat its synthesis as structure; verify
  platform facts independently (see the platform-facts rule).
- Same family as the `gpt` seat — disclose that when both are seated.

### Gemini 4 Hydrogen  (`openrouter/google/gemini-4-hydrogen`; `gemini-hydrogen` is an alias in amicus's own CI alias map, not a shipped alias)
- On amicus's CI review bench since 2026-12-07, in the seat qwen held. Two review rounds so far,
  each on a briefing of about 240 KB: every seat reviewed and none was lost. That is two rounds:
  an observation, not yet a recommendation.
- The costliest seat of that bench in its first round; its catalog price is several times qwen's.
- Same vendor as the `gemini-pro` chair: disclose that when both are on one council.

### (others — add as used)
- Opus / o-series etc. are reachable via amicus **if their API keys are configured**. Add notes
  here the first time each is used.

## Reviewer-reliability

Quantitative reliability data (runs, avg peers-only street-cred, confirm-rate, fact-error rate, conformance distribution) is now generated from the append-only `council-ledger.jsonl` via:

```
amicus council stats [--json]
```

**Do not hand-edit reliability numbers here.** The ledger is the authoritative source; `amicus council stats` aggregates it and flags low-N models (`runs < 3`). Consult `amicus council stats` in Stage 0 for bench recommendations. In Stage 6 the ledger row is appended automatically — no manual update needed.

This section keeps only per-model **qualitative quirks** and **structural-conformance notes** (`clean` / `repaired` / `unstructured`), which cannot be captured by the ledger:

### Qualitative notes (hand-curated)

- **deepseek** — strong synthesis, resilient; occasional transient 502 → re-run the leg. Proven chair. Conforms cleanly.
- **gpt** — thorough but verbose; peers have dinged it for volume-over-judgment. Self-ranked its own review #1 in the 2026-06-04 run → the peers-only street-cred rule (now enforced by `tally`) mitigates this. Conforms cleanly. Accessible via OpenRouter.
- **gemini** — fast, very large context; these notes come from the flash tiers the bare alias followed before 4.22.0 (shallow coverage, cheap fact-checks); since 4.22.0 it follows Gemini 4 Hydrogen (see the Gemini 4 Hydrogen section: two CI review rounds so far); asserts numeric "corrections" with unearned confidence — cross-check them. Conforms cleanly; watch for preamble narration — instruct it to emit the JSON block verbatim after the prose.

## Free-tier models (OpenRouter `:free`)
- Heavily rate-limited (shared daily pool); a 3-leg parallel wave + cross-review can 429 mid-run.
- Quality-variable; weaker at strict structured (findings JSON) output.
- Some `:free` models 404 unless the account enables data-sharing at openrouter.ai/settings/privacy.
- No reliability history — chair selection can't use `council stats`; pick the strongest free model and disclose lower confidence.

## Cost guardrail
- The budget gate enforces this in code: a per-$/Mtok threshold (ON by default)
  refuses o3/o3-pro-class models before a wave launches. This replaces the old
  "remember not to" rule — it can no longer be forgotten.
- To run `o3`/`o3-pro` (≈ $10–60+/request) the user must ask by name AND you
  pass `--no-cost-gate` (disables both guards) for that run. Still warn first.
- `--max-cost <$>` raises only the soft total ceiling; it does not unblock an
  over-threshold model.

## General
- Model citations are usually real but **verify any load-bearing reference before publishing**;
  watch for loosely-attached attributions (e.g., a real paper cited for the wrong claim).
- **Checkable, arithmetic-style claims (calendar/date consistency, counts, named specific facts)
  deserve a mechanical verification pass before publishing — including claims from Claude's own
  review, not just other models'.** One calendar-consistency claim in a Claude first-pass review
  was wrong; running the actual dates through a real calendar caught it before it reached the
  council or the author. This class of claim is cheap to verify mechanically and expensive to get
  wrong in a document going to a human — don't re-reason it a second time; compute it.
- Prefer models from **different families** for genuinely independent opinions.
- **In task mode, Confirmed means the bench agreed with the brief, not that the brief was
  complete.** On the first task-mode council in these notes, a finding that the answer held no
  duplicates was Confirmed while the answer re-proposed a feature that already existed and that the
  brief had not listed. When a task asks for new ideas or options, list the existing surface in
  full in the brief.

## Lessons changelog
- **2026-06-03** — Seeded from the study-guide review (Gemini + DeepSeek). Found the (since-fixed)
  headless poller trap and Gemini's narrate-then-glob pattern; confirmed DeepSeek's resilience and
  its occasional transient 502.
- **2026-06-03** — v2 council upgrade: added cross-review (Stage-2 anonymized peer ranking +
  per-finding adjudication) and reviewer-reliability tracking.
- **2026-06-04** — B2B messaging-framework council (Gemini + GPT + DeepSeek + Claude-in-council;
  DeepSeek chair). First GPT use → per-model note. First scored reviewer-reliability rows
  (deepseek 2.33/100%, gpt 2.67/92%, gemini 3.67/89%; 1–4 scale).
- **2026-06-10** — v3 migration: transport moved to `fanout --json` + `--prompt-file` (F4); pruned
  the obsolete engine workarounds they replaced — the headless-poller trap + single-read/no-glob/
  no-narration ritual + "Polling loop exited" false-alarm note (fixed by F1), the ~32 KB inline-arg
  cap (superseded by `--prompt-file`), the absolute-path/cwd trap (fixed by F2), and the
  GUI-hangs-on-this-machine rule (resolved 2026-06-10; headless stays the council default by
  design). Config path updated to `~/.config/amicus/.env`.
- **2026-07-02** — Folded back field lessons from runs 4-7 (AV-receiver, pork-shoulder, resume, novel ×2 councils): PowerShell `--models` quoting; current-date injection; long-read model selection; judge no-tools preamble; severity-inflation-justifies-dispute; five-keys tally schema; new Grok/Kimi/Mistral/Claude-in-council sections. Quantitative history stays in the ledger (`amicus council stats`).
- **2026-07-26 (v4.4.0)** — Fold-back from six paid councils (workspace/renderer review ×4, a
  frontier cost-pipeline council, and an ideation council). Operating lessons: alias-resolution
  hygiene before spending (a non-existent alias aborts the run; a local `config.json` override can
  silently upgrade a "cheap" seat to a Pro tier and trip `--max-cost`); the chair may not also hold
  a bench seat; `council run` prints nothing until terminal, so pin `--run-id` when backgrounding.
  Debate's defense/re-vote waves exercised for the first time — they work, and behave as a rescope
  (amend-heavy) rather than a defense. New per-model notes: **haiku** hard-404ed 3/3 legs across two
  runs and both councils silently degraded around it *(both halves since superseded: the 404 was a
  `/v1`-less `ANTHROPIC_BASE_URL`, not the alias — see the haiku section — and the silent-degrade
  era ended with the v4.5.2→v4.6 announcement contract)*; **glm** returned `unstructured` conformance
  with 0 findings twice after a clean debut, and honestly refused to fabricate on repair — which
  still costs the seat *(since re-diagnosed: both results were v4.4.0 engine defects, fixed in
  v4.4.1 — see the GLM section)*.
- **2026-07-14 (v2.2.0)** — Optional council elements shipped and verified on a planted-flaw
  ground-truth council (critic seat, debate mode nothing-to-debate path, chair verdict scale;
  expert lenses defined but not yet field-run). New lessons: claim-class dedup glosses
  rationale-level errors in Stage-2; minimax debut (strong critic seat, CJK-intrusion quirk);
  qwen-coder debut (fast budget filler). Debate mode's defense/re-vote waves still unexercised.
- **2026-08-03 (fold-back, both directions — owner's ruling)** — Per-section reconciliation with
  the machine-local field ledger after six release-cycle deferrals. Corrections: the haiku
  "hard-404" re-diagnosed (a `/v1`-less `ANTHROPIC_BASE_URL` in host form — the model was never
  the problem; control pair: identical `fanout --models opus` fails host-form, completes with
  `/v1`); glm's `unstructured` era re-attributed to the since-fixed v4.4.1 fence-extractor and
  repair-prompt defects; every pre-degrade-era "silent shrink" claim re-grounded in the current
  contract (one-voice announcement on stderr + `degrades[]` + `seatLoss`, exit 2, one Stage-1
  retry with `Recovered:` heals). Upstreamed from the field: the peer-consensus≠evidence rule
  (2 of 23 findings factually wrong inside high-trust tiers, caught only by primary-source
  verification), the anti-narration-preamble and multi-file-stub rules, the Plan-hard-refusal
  fallback, the stale-MCP-server signature, three model sections (qwen, gpt-5.6-terra,
  gemini-3.1-pro), and gemini/deepseek/gpt/grok/kimi/Claude enrichments. Standing practice: each
  release cherry-picks generalizable lessons per-section (docs/publishing.md release checklist),
  never a bulk copy.
- **2026-08-25 (fold-back, both directions)** — Folded in from the field ledger: the
  `NO_OUTPUT_BACKSTOP` no-first-token-deadline mechanism and sizing rule; `conformance` measures
  format not content, with the credit-exhaustion attribution correction; the `amicus models`
  local-vs-shipped alias-resolution caveat; the inlined-source-pack technique; the Stage-2
  cost-parity rule; kimi's backstop-cliff and contingent-precondition calibration nuance; gpt's
  technical-artifact shallowness and qwen's inlining rehabilitation; glm's calibration-over-volume
  and chair-debut notes; minimax's pinned route id. Adopted back into the local ledger: the v4.7
  `runStats` allowlist correction to the spend-tracking rule (the local copy's v4.6
  judge-exclusion description was superseded). No client/engagement material, run identifiers, or
  dollar figures carried over.
- **2026-09-25 (v4.14.0; #135 closed at v4.13.0)** — The #135 record folded in: the CI egress's
  per-seat first-token ranges (continuous, gpt 8–18 s … glm 157–411 s), the input-size refutation
  (~1.6 ms per input token pooled), the `(session: busy)` tail that the 4.13.0 once-only extension
  answers, and the single-upstream pin result (it serves the model and does not remove the tail).
  The promoted-reasoning class as 4.14.0 handles it (#257): no deliverable, retried or relaunched,
  never adjudicated. Per-model: glm's slowest first token, qwen's CI seat, deepseek as a judge the
  wall kills and a second reasoning-only seat, gpt as the one fast seat. No run identifiers or
  dollar figures carried in.
- **2026-11-11 (after v4.16.0; fold-back, both directions)** — Folded in from three field councils
  on one design spec: the platform-facts rule (false claims reached Confirmed 3-0 in all three, a
  false premise cascaded into disputing a correct finding, a 3-0 Disputed was probably right, and
  no chair caught a Confirmed error); inlining the derived user guide. Per-model: deepseek's
  output-reservation truncation on a ~65 KB briefing; kimi's top rank on design specs with its
  categorical-platform-claim risk, and its first tokens at the cliff over ~60 KB; gpt's anchor role
  not covering plan-tier facts; Claude's own Claude-Code claims needing a doc check; glm-5.3's
  last place and second fact error; minimax-m3 as critic; gemini-pro off design-spec benches; a new
  `gpt-pro` chair section. The glm and minimax headings follow the v4.16.0 pins. Adopted back into
  the local ledger: the shipped pins for qwen (3.8-max), `gpt-pro`, glm and minimax. No run
  identifiers, project material or dollar figures carried in.
- **2026-12-06** — Tool-using seats measured for the first time since the 4.9.8 and 4.13.0 fixes:
  two arms of eight review runs with `--tools read,glob,grep`, differing only in the third seat.
  kimi is a bad choice for a tool-using seat (timeouts, a lost seat, cost); glm-5.3 held up. gpt
  and deepseek delivered every tool-using leg in both arms. No run identifiers, project material
  or dollar figures carried in.
- **2026-12-09 (v4.19.0; fold-back, both directions)** — Folded in from the field ledger: the
  task-mode Confirmed lesson (General), qwen's two no-review rounds on a briefing of about 245 KB
  (Qwen), and a Gemini 4 Hydrogen section for the CI bench seat that replaced it. Adopted back into
  the local ledger: the tree-review scope of the tool-call stall note, the solo reasoning `Note:`,
  the `OUTPUT_LENGTH` retry at double the budget and the DeepSeek large-briefing line. No run
  identifiers, project material or dollar figures carried in.
