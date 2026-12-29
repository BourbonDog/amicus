# Amicus — reprioritized roadmap

**Reprioritization guidance (Christian, 2026-07-18):** engine-first is locked; the near-term work
ships as an incremental **4.x point-release line**, each rev delivering a **behavioral / feature
benefit users feel**. The observability arc is split so the **data layer ships first (v4.3)** and
the **Electron "Council Workspace" (v4.4)** rides on top of it. `--dry-run` cost preview dropped to
the backlog.

**Amendment (Christian, 2026-08-05): enterprise-readiness leaves the rev pipeline.** It was carried
here as a numbered **v5.0** heading, which made it read as *scheduled work with a version reserved
for it* — a commitment the product cannot make while it is gated on funding and a cofounder. It now
lives under **Backlog (tracked, not scheduled)** with everything else that is real but unscheduled.
Nothing about the content changed and no judgment about its value is implied; only its status. When
an org buyer and the org to support them exist, it earns a number then.

Amicus is at **v4.26.0** (2026-12-29). Each 4.x rev below leads with the benefit, not the
plumbing; the patch releases (v4.9.1–v4.9.8, v4.14.1–v4.14.3, v4.16.1, v4.16.2 and v4.23.1–v4.23.3) carry no section of their own, because each corrected a
defect or refreshed documentation rather than adding scope — where one added a surface (v4.9.4's `--thinking` refusals and
`output-budget` doctor row, v4.9.5's Electron digest gate, v4.9.6's artifact custody, v4.9.7's dual name-table rescue boundary, v4.9.8's per-run seat tool allowlist and its unverified/refused seat census, v4.14.1's `none` conformance for a row nothing checked, v4.14.2's refusals of a council folder that already holds a run, of an Electron artifact the trusted table does not list and of a `path.txt` outside `dist/`, v4.14.3's re-test of a stored key from the setup window, which never hands the key to the window, v4.23.1's `engine-db` and `opencode-config` doctor rows, v4.23.2's `resumeFailed` and `subtreeCost` fields, v4.23.3's per-leg `reason` in a failed wave's status) it did so to
make an existing promise true, not to widen it. v4.10.0 added a surface (`amicus aliases`) and
v4.11.0 finished it (owner mode, the setup window's Needs-review section, the once-a-day notice),
v4.12.0 added one of its own (the CI council's credit preflight), v4.13.0 changed what a
shipped one does (the no-output backstop asks the engine before it kills), and v4.14.0 changed
what a council accepts as a review (an answer given only in the reasoning channel is not one),
and v4.15.0 removed a provider request no reader could see (an unnamed engine session made the
engine mint its own title, carrying the leg's full prompt at the leg's own output reservation,
and reporting no usage at all), and v4.16.0 changed what a failed read may do (it may no
longer overwrite the file it failed to read), and v4.17.0 changed what amicus accepts from a
project tree, an MCP call and its own records (a path is checked before it is used, a project's
engine configuration loads only when trusted, an abort signals only a process amicus recorded),
and v4.18.0 changed what a council may call Confirmed (a claim no judge could check is labelled
Unchecked, and judges are shown the material the seats reviewed), and v4.19.0 changed what a
review seat may read (a review inside a git repository gives its seats a copy of the files git
tracks, by default, from the CLI and over MCP), and v4.20.0 changed what a judge may read (on a
run with a copy, the judges and the debate legs can open files in it too, by default), and v4.21.0
changed what the CI council may read (the Council Review GitHub Action gives its seats and judges a
copy of the pull request's head, by default), and v4.22.0 changed who installs the engine's plugin
package (amicus does, out of process and with a notice, before the engine's first start), and
v4.23.0 changed where amicus's engines keep their sessions (in a database file of their own, not
the one every OpenCode on the machine shares), and v4.24.0 changed what a council's task seats may do and what its
chair is told (they can search the web by default, and the chair reads the judges' notes), and v4.25.0 changed what
happens to a page a seat cannot open (an outside service reads it, by default), and v4.26.0 changed where notes about models
live (the user's own in the config folder, out of reach of upgrades), so each gets a section. See `CHANGELOG.md` for what each one contained.

**Status:** v4.0 through **v4.26.0** have **shipped**, plus the v4.9.1–v4.9.8, v4.14.1, v4.14.2, v4.14.3, v4.16.1, v4.16.2 and v4.23.1–v4.23.3 patch releases —
everything on this page is a record of what landed, not a plan. Composition — the scope that
carried the number v4.6 here until the degrade-announcement-invariant milestone took the v4.6.0
release (2026-08-02) — is now an unscheduled candidate for the next rev, tabled in its own section
below (dropped from v4.7, 2026-08-05); its contents are decided at kickoff per the anti-rot rule,
not assumed in advance. There is **no numbered major** on this roadmap.

> 📁 **Reading this from an npm install?** Some references below point at working documents that
> live in the git repository and are deliberately **not** in the published package — anything under
> `.superpowers/` (the SDD working area, gitignored) and the root `BACKLOG.md`. The npm tarball
> ships `docs/*.md` only. Read those files at
> [github.com/BourbonDog/amicus](https://github.com/BourbonDog/amicus); the `.superpowers/` ones are
> local-only working notes and are not published anywhere. Every claim this roadmap makes is
> summarized here — the pointers are provenance, not prerequisites.

---

## v4.0 — "Councils become a command you can trust" *(foundation — engine-first)* — ✅ SHIPPED v4.0.0, 2026-07-20
**Benefit:** the flagship council stops being a manual 6-stage ritual — run a real adjudicated
council headlessly and in CI, and trust the output enough to gate on it.
- **Headless council orchestration engine** + `council run --headless` + `amicus_council_run` MCP — B1/A2/D2/F1 *(L)*
- **Council Review GitHub Action v2** (real adjudicated verdict on PRs) — B2 *(M)*
- **Versioned JSON envelope + published schema**, all failures routed through it — D3/C3 *(M)* — the engine's trustable contract
- **Prompt-injection fencing on JSON MCP tools** (H9) — A5/C6/D5 *(S)* — required before councils chew on untrusted CI content
- **Per-run fold nonce** (BL-7) — C5/D4 *(S)* — correctness/safety
> Why here: the engine is the moat and everything downstream (CI, automation, dashboards) needs it. The 3 cheap trust fixes ride along because a council you can't trust in automation isn't automatable.

## v4.1 — "The skill sheds the ritual" *(skill-on-engine fast path)* — ✅ SHIPPED v4.1.0, 2026-07-21
**Benefit:** the daily interactive council stops being a manual 6-stage ritual too — the
second-opinion skill delegates Stages 1–3+5 to `council run` and keeps only the human stages
(0 intake, 4 decisions, 6 lessons).
- **Skill fast path** — SKILL.md orchestration rewired onto `amicus council run` *(M)*
- **Debate mode headless** (Stage 2.5 rebuttal round in the engine; here or v4.2 at the latest) *(M)*
- **README + docs update** — skill fast path and headless debate mode reflected in `README.md` and `docs/council.md` *(S)*
> Why here: locked during the v4.0 design (2026-07-19) — the engine proves itself in CI first
> (v4.0), then the flagship interactive UX adopts it before any new feature front opens.

## v4.2 — "Bring your own models — $0, private, offline" — ✅ SHIPPED v4.2.0, 2026-07-23
**Benefit:** run sidecars and councils on local / OpenAI-compatible models (Ollama, LM Studio, vLLM)
— free marginal cost, private, air-gapped. The single biggest adoption + cost unlock (5 of 6 lenses' #1).
- **Local / OpenAI-compatible provider support** — `baseURL`/`type` discriminator, `$0`/offline pricing tier, setup-wizard support — A1/B3/C1/D1/E1 *(L)*
- **Adoption polish** (rides the "easy to start" story): `amicus init --claude` (C2), `doctor` at end of setup wizard (C8), docs for `spend`/`doctor`/`key` (C10) *(S)*
- **README + docs update** — local / OpenAI-compatible provider setup + `$0` pricing tier in `README.md` and `docs/configuration.md` *(S)*
> Why here (not enterprise): local models are a broad user benefit — cost, privacy, offline — not an enterprise-only feature. Comes right after the engine so councils can run on free/local seats.

## v4.3 — "See runs live in the terminal — and never waste one" *(observability data layer, first)* — ✅ SHIPPED v4.3.0, 2026-07-24
**Benefit:** watch runs in real time in the terminal, recover from dead legs, and see where every dollar went.
- **Live wave observability data layer** + CLI/TUI `amicus watch <waveId>` + `--follow` streaming + `--on-complete <exec|mcp-notify>` hook — F3/D6 *(M)* — the shared data layer v4.4 builds on
- **Failed-leg retry** `fanout --retry-failed <waveId>` + **cheaper-model fallback chains** + failed-leg partial-spend tracking — F2/E10/E8 *(M)*
- **Spend visibility & attribution (basic):** fix continue/resume zero-spend rows, attribute waveId/council/project on every row, queryable `spend query` — A4(basic)/E3/E4/E9/D7/C9 *(M)*
- **README + docs update** — `watch`/`--follow`, failed-leg retry, and `spend query` documented in `README.md` and `docs/usage.md` *(S)*
> Why here / why first: this is the observability data layer + terminal surface. It ships **before** the GUI (v4.4) because the desktop workspace is a front-end on exactly this data. All M-effort, so it lands fast.

## v4.4 — "The Council Workspace" *(desktop GUI on the v4.3 data layer)* — ✅ SHIPPED v4.4.0, 2026-07-26
**Benefit:** the same live data as a rich desktop app — watch a council *think*, not just tail a log.
- **★ Electron "Council Workspace" GUI** — live reviewer progress, anonymized peer packets, adjudication tiers, dissent, cost-by-seat, one-click fold into Claude Code — **B9** *(L)*
- **README + docs update** — Council Workspace walkthrough + screenshots in `README.md` and `docs/` *(S)*
> Why here: a GUI layer on top of v4.3's data layer. Split into its own point release because it's the one **L-effort** build in the observability arc — keeping v4.3 small and shippable.
>
> The five paid gate councils run against it (`wsgate01`–`wsgate04`, `costgate01`) are also what
> produced the 4.4.1 backlog below: the GUI shipped, and running real money through it is what
> surfaced the cost-attribution and repair-path defects that patch closes.

## v4.4.1 — "What the gate councils found" *(fast-follow patch on 4.4.0)* — ✅ SHIPPED v4.4.1, 2026-07-27
**Benefit:** the product stops mis-stating its own spend, a repair leg stops fabricating findings,
and a review that honestly finds nothing stops being an error.
- **Cost truthfulness** — subtree-unknown spend carried into the ledger, the sticky unknown-spend notice unstuck, a cache-only leg reported `unknown` rather than falsely free, and `--max-cost` degraded to exit `2` when the total is inexact rather than claiming a percentage it cannot know — CA-2/CA-3/CA-6/CA-7 *(M)*
- **The repair path, whole** — all four remaining repair-prompt builders now carry the artifact they are repairing, and a repaired review no longer splices two generations together — LC-12/LC-11 *(M)*
- **A clean review is a valid review** — `EMPTY_FINDINGS` accepts a well-formed empty set, and the tally, street-cred and chair degrade gracefully on an all-clean bench — LC-10 *(M)*
- **One OpenCode server per council run** — concurrent waves no longer race each other's SQLite open, which was making `--critic` a coin flip *(M)*
- Renderer, progress and leg-row robustness; `electron/` under the lint gate; the read-only-workspace invariant test; live rails green as documented *(S each)*
> Why a patch and not a rev: every item is a correction to something already shipped, all of it
> measured against real paid runs. Two behaviour changes ride along (LC-2's session abort at the
> tool-settle ceiling, LC-10's acceptance of an empty finding set) — both owner-ruled, both
> corrections rather than new capability. Scope, rulings and the full 61-item inventory live in the
> repo's working notes (`.superpowers/sdd/v441/backlog-and-proposal.md`, local-only) and in the
> repo's root `BACKLOG.md` — neither ships in the npm package; see the note at the top.

## v4.5 — "Save and share your councils" *(scope split 2026-07-27 — composition moved to v4.6)* — ✅ SHIPPED v4.5.0, 2026-07-28
**Benefit:** complex councils become one-command, repeatable, and shareable — and the flagship GUI
stops hiding. Design: `docs/superpowers/specs/2026-07-27-v4.5-save-and-share-design.md`.
- **★ Auto-open the Council Workspace on a council run (Christian, 2026-07-26)** — when a council is
  invoked from Claude Code (local) and Electron is already present, the Workspace window opens by
  default instead of requiring a separate `amicus watch <runId> --ui`. Today the GUI is opt-in and
  discoverable only from `watch --help`, so the flagship v4.4 surface goes unseen on the very
  client best able to show it. *(S–M; the pieces exist — see the design notes below.)*
- **Council policy packs + full run-profiles** (bench + lenses + options + briefing template, invoke by name) — B7/F5 *(M)*
- **Briefing templates + library** (F9) *(S–M)* — the foundation packs reference; the `{{input}}`
  chaining variable and the `critique`/`refine` built-ins arrive with the composition rev (now v4.7)
- **Ride-along fixes** — FR-1 (a failed council seat can render perpetually live), the FR-2 ruling,
  RN-1/RN-5/RN-11 Workspace renderer fixes, TST-3 real-CDP abort pass *(S each; dispositions for
  all 17 open items are tabled in the design doc's §8)*
- **README + docs update** — policy packs, the template library, and auto-open in `README.md` and `docs/` *(S)*
> Why here: save/share velocity multipliers that only pay off once councils are a command (v4.0)
> and observable (v4.3/v4.4); auto-open makes the v4.4 surface discoverable on its best client.

## v4.6 — "A loss announces itself" *(the degrade announcement invariant)* — ✅ SHIPPED v4.6.0, 2026-08-02
**Benefit:** a council run can no longer degrade quietly — every loss states what was lost, why,
and what it does to the run, in one voice, on every surface (stderr, `run.json`, `verdict.json`,
the report, `doctor`). The north star made mechanical: a correct-but-silent degrade fails the bar
as hard as a crash.
- **The ten-channel degrade announcement contract** — every loss routes through one sink
  (`src/council/run-degrade.js`, the only code allowed to flip `degraded.value`, enforced by a
  source-scan invariant test) and lands with mandatory what/why/effect on every surface, including
  the report's new **"What was lost"** section — #85 *(L)*
- **`verdict.seatLoss` derived from the degrade records** (#84 — a dead critic *leg* finally flips
  `criticSeated`; the v4.5.2 seatLoss suites passed byte-unedited) + **Stage-2 judge legs get
  `runStats` cost rows** (#83 — per-leg attribution for ~38% of a run's spend that had none) *(M)*
- **`doctor` speaks the vocabulary** — `doctor --json` gains additive `degrades[]`, `--fix` prints
  `Recovered:` lines in the one voice, and the engine hints state causes as **unverified** instead
  of asserting an antivirus guess *(M)*
- **Workspace discoverability from the CLI** — `watch` usage names `--ui` (#80), a CLI council run
  with Electron present prints how to open the live Workspace (#81), `watch --ui` against an
  `--out-dir` run names its cause (#82), and the Stage-5 verdict rebuild preserves
  `seatLoss`/`degrades[]` (#87) *(S each)*
- **Deliberate behavior changes** — dropped preset members and shared-server acquisition failures
  now exit degraded (2) on every transport; judge rows raise reported cost totals vs v4.5.x
  (`runStats` consumers keying by model must exclude `role: 'judge'`).
- **Docs** — the full record is `CHANGELOG.md` §4.6.0; spec
  `docs/superpowers/specs/2026-08-01-degrade-announcement-invariant-design.md`; plans 1–4 under
  the v4.6 degrade-invariant plans (pruned at the release cut; see git history for the branch).
> Why it jumped the queue (2026-08-01): the v4.5.x field reports showed the engine was not losing
> legs (11 four-seat council runs on v4.5.4, 10 clean) — but when a seat *was* lost, nothing told
> the user which one. That silent-degrade class was ruled a north-star violation and took the rev
> number; the composition scope below moved to v4.7.

**v4.6.1 (shipped 2026-08-03):** the follow-on point release — **SL-2** ("a lost seat gets one
more chance": the once-only Stage-1 retry with `Recovered:` heals, ruled heal-first off SL-3),
the **MCP update notice**, the `rebuildElectron` hint deletion, and the **fold-back-corrected
MODEL-NOTES seed** (PR #93). Ninth consecutive first-attempt publish.

### v4.6.1 / v4.6.2 — the field-report five *(patch train)* — ✅ SHIPPED v4.6.2, 2026-08-05
Field-report-driven hardening in five sequential PRs plus one ruling follow-up: the
`ANTHROPIC_BASE_URL` diagnosis pair (doctor row + host-form normalization) and stored-alias
drift warning (#95); doctor-suite hermeticity (#96); the no-output backstop —
`AMICUS_NO_OUTPUT_BACKSTOP_MS`, legs that produce nothing fail fast with a real reason (#99);
`models --check --live` — one quiet paid wave proves stored aliases actually SERVE (#100);
Workspace dead-seat rows — an announced-dead seat renders on the seats panel, live mid-poll
after the owner's ruling, blind-masked (#102, #103); chair-attempt records — the fallback walk
is diagnosable from `run.json` (`chairAttempts[]`, #105). The v4.6 announcement invariant now
reaches the surface users watch and the artifact they keep.

### v4.6.3 — the post-train sweep *(patch)* — ✅ SHIPPED v4.6.3, 2026-08-05
A four-PR correction patch: the models audit stops crying wolf, the seats panel stops being
fooled, and a handful of proven small defects land with tests.
- **Audit routing-choice + fable direct route** — `models --check` stops flagging deliberate
  gateway-only routes like `gpt-pro` STALE (no more harmful downgrade suggestion); fable gains an
  authored `anthropic/claude-fable-5` route and routes direct-first with an Anthropic key — #107
- **Role-aware, old-run-resilient dead-seat rows + openRun guard** — a model dead as critic but
  alive as chair now renders its dead row; pre-v4.6 runs render dead rows from
  `verdict.degrades`/`seatLoss.deadBenchSeats`; the third F09-class stale-reply hole
  (`openRun`'s `get-run` reply) closes — #108
- **Valueless `-o` + save-shadow notice + metadata tmp sweep** — a trailing bare `-o`/`--out`
  now errors instead of orphaning a tmp file; `council save` announces when it shadows a
  built-in bench; `doctor --fix` sweeps orphaned `metadata.json` tmp files — #109
- **Registry body assert + Node-floor truth sweep + `makeBaseDeps()`** — the MCP-Registry
  skip-check verifies the version *and* status it trusts, fail-toward-publish on every other
  path; the README/install scripts/doctor all agree on the real Node ≥22.12 floor; eleven
  duplicated doctor test fixtures consolidate into one factory — #110

## v4.7 — "The count is the count" — ✅ SHIPPED v4.7.0, 2026-08-08
**Benefit:** every number amicus shows you is the number — what a council cost, which legs ran, and
which model earned the credit.

**Shipped across ten `v4.7-*` PRs** — PR0 (extractions) through PR7, plus the PR3 riders and a
closing documentation pass: the `runStats` completeness half of CA-4, the GOA-7 ledger
prerequisite, F8 session/wave tagging with `--search`, and four correction sweeps (PR4–PR7).

**Why this scope, and why it replaced composition.** Rescoped after a roadmap review on 2026-08-05
(the number was carried here as v4.6 until the degrade-announcement-invariant milestone took the
v4.6.0 release) that started from *how the tool is actually used* rather than from the deferral
list. Two findings drove it:

1. **The Workspace is an instrument panel, not a workspace** (owner, 2026-08-05): it is used for
   **live status while a council runs** and for **quantitative stats** — *never* to read council
   output, which is read in the terminal or through the orchestrating agent. That retires the F10
   ergonomics line wholesale (all three items are reading/working affordances) and promotes anything
   that makes the numbers right.
2. **`runStats` is a cost source, not just a record.** Verified at `8d0584a`:
   `cli-handlers-council.js:56` computes `amicus council stats` cost as
   `sumWaveUsage(r.runStats).cost` with **no fallback**; `council/report.js@8d0584a:79` falls back to
   `sumWaveUsage(runStats).cost` when wave usage is absent; `council/ledger.js@8d0584a:24` joins street-cred
   off the same array. ⚠️ **Two of the three pinned to `@8d0584a` on 2026-08-20 (v4.8 T2.4); the
   first deliberately NOT pinned, because it never rotted.** Opened at all three refs,
   `cli-handlers-council.js:56` is byte-identical — `const cost = sumWaveUsage(r.runStats || []).cost;`
   at `8d0584a`, at `ed5c0c02` and at the current tree — so it is a **live-true** citation and
   pinning it to a historical ref would have made a correct present-tense claim read as history.
   An earlier draft of this note said *"all three had already rotted"*; that universal is false and
   is corrected here. The other two HAD already rotted before T2.4 began (`report.js:79` and
   `ledger.js:24` are comments at `ed5c0c02`), so their drift is pre-existing, not this release's.
   The report fallback is now at `src/council/report-cost.js :: buildCostModel`'s `total` (it was
   `report.js :: toModel`'s until v4.9 W8 extracted the cost table); all three claims
   themselves still hold. So CA-4's omissions are not a schema nicety — they under-report spend on the
   surface the owner relies on, which collides with the cost-truth principle (*reported > estimated
   > unknown; never fabricate $0*). An omitted leg is not "unknown" — it renders as money never
   spent on legs that spent money.

> **Tense note.** The bullets below were written as pre-work problem statements and are kept for
> the record of *why* the rev was scoped this way. Each now leads with what shipped; the
> problem-statement text that follows it is history, not a live defect.

- **CA-4 (remaining half) — `runStats` completeness** *(M)*: **shipped.** Stage-2 judges and repair
  solos *were* absent from `tally.json`'s `runStats` (observed: 5 rows for 11 real legs in
  `wsgate04`); `runStats` now carries one row per paid launch — one `judge` row per judge
  (`run-assemble.js:180-184`) and one `repair` row per `-q<N>` solo, failed ones included
  (`run-stage2.js:230` — the `extraRows.push`; was `:122`, re-anchored 2026-09-19, #257).
  ⚠️ **Scope correction:** the failed-chair third of the original CA-4 is **closed** — v4.6.2's
  `chairAttempts[]` records every attempt on `run.json` (`run-chair.js:71` cites LC-5 by name), and
  failed-chair cost already reaches `runStats` too: a failed ch1–ch3 attempt gets its own
  `chair-attempt` row there carrying that leg's real `usage` (`run-chair.js:91-95`), so no third
  row class was needed.
- **GOA-7 prerequisite — segment the ledger by RESOLVED model, not alias** *(S–M)*: **shipped.**
  `ledger.js:124` now keys on `row.resolvedModel || row.model` and `LEDGER_SCHEMA_VERSION` is 2.
  It *was* a live defect: ledger rows keyed by council alias and aliases silently retarget (`gpt-pro` →
  `gpt-5.6-sol-pro`, the `opus` re-pin — both 2026-08-04), so `council stats` conflates distinct
  models under one name. The ledger is append-only, so every run adds rows that will later have to
  be distrusted, and both GOA-1 and GOA-2 planned to build on this data (both parked since D-07). Bump `LEDGER_SCHEMA_VERSION`;
  old rows stay readable (absent id ⇒ legacy). Full write-up and schema discipline: `BACKLOG.md`
  GOA-7. *(Recency decay — GOA-7's second half — is NOT in this rev.)*
- **Session/wave tagging + `--search` + grouped history** (F8) *(S–M)* — **shipped**
  (`--tag`, `amicus list --search`, `--limit`, `spend --group-by tag`). The one element carried
  over from the composition scope, and the one with a visible paper trail: this repo's own
  `BACKLOG.md` hand-maintained an index of run identifiers (`wave 47278069`, `run dfb6a692`,
  `runs 0084d48c + 2039b2d1`, `wsgate02`/`wsgate04`) **because there was no search**. It is also the
  rev's only daily-felt user surface — three schema fixes alone are a thin story.
- **README + docs update** *(S)* — the last scope line; **closed by PR #132**, which corrected the
  sentences v4.7 had made false rather than adding coverage the feature PRs had already shipped.

> **Why these belong in one rev.** CA-4 and GOA-7's prerequisite are the same defect class — the run
> record under-reporting what actually happened — and both are schema-shaped. Each was individually
> deferred with the same reason (*"M, a schema question, not a fix"*), which is exactly why neither
> has ever been done: too big for a patch, too small to carry a rev alone. One schema pass is
> materially cheaper than two.
>
> **Lineage.** v4.6 made a loss announce itself; v4.7 makes the accounting match reality. Same
> invariant family, applied to numbers instead of degradation.
>
> ⚠️ **Two hard gates apply before any task touches council internals** — see `BACKLOG.md`
> *Next-rev hard gates*: the tight-file extraction pass (`cli-handlers-council-run.js` is at
> **299/300 exactly**, `run-debate.js` at 299, two files **at 300**), and KNOWN_VARIABLES
> single-sourcing **only if** `{{input}}` is ever scoped — it is not in this rev, so that gate
> travels with composition rather than blocking here. *(Update 2026-08-25: the KNOWN_VARIABLES
> gate is now satisfied — landed in v4.9 W1 ahead of any composition work. The tight-file
> numbers in this note are a dated snapshot; re-measure with `npm run check:sizes`.)*

### Deferred out of v4.4.1 into v4.5 (2026-07-27)

Each is `M`+, or needs data or a design decision — the bar a patch on a published release cannot
carry. The table below is self-contained; the full write-ups (what, where, what breaks if it stays)
live in the repo's local-only working notes — `.superpowers/sdd/v44/v4.4.1-backlog.md`, with the
disposition that put them here in `.superpowers/sdd/v441/backlog-and-proposal.md`. **If you have
those notes, read that backlog's Appendix A (settled decisions) and Appendix B (known false
positives) before re-filing anything from this list.**

**Disposition update (2026-07-27):** every item below (plus FR-1/2/3 from `BACKLOG.md`) now carries
a proposed disposition — v4.5 ride-along / v4.6 / backlog — tabled for ruling in §8 of
`docs/superpowers/specs/2026-07-27-v4.5-save-and-share-design.md`.

| ID | What | Why not 4.4.1 |
|---|---|---|
| ~~**CA-4**~~ | ~~`tally.json`'s `runStats` omits Stage-2 judges, repair solos and failed chair attempts (5 rows for 11 real legs in `wsgate04`)~~ — ✅ **CLOSED**: shipped in full — the failed-chair third by v4.6.2, the remaining half (Stage-2 judges + repair solos) by v4.7 PR1; see this file's "CA-4 (remaining half)" note above. **Do not re-file.** | — |
| **CA-5** | `isSubagentToolCall` is still a `name === 'task'` string proxy | `M`, and **reduced** by v4.4.0: it is now only the fallback when the real subtree walk finds nothing |
| **LC-1** | B53's stall kill is skipped while a tool-settle deferral is active | `S–M` — shipped deliberately; the author wants a second opinion, which needs data from real runs |
| ~~**LC-5**~~ | ~~A chair fallback leaves no trace in `run.json`~~ — ✅ **CLOSED by v4.6.2**: `chairAttempts[]` records every attempt (`{waveId, model, outcome, reason}`), checkpointed after each; `run-chair.js@v4.6.2:113` cites LC-5 by name. **Do not re-file.** | — |
| ~~**RN-1**~~ | ~~`sanitizeName` collisions surface as a banner rather than a refusal~~ — ✅ **CLOSED**: revote artifacts now ride the disambiguation map end to end (`588b00a9`). **Do not re-file.** | — |
| **RN-2** | `renderRunList` blind masking is best-effort — only the open run resolves labels | `M` |
| ~~**RN-5**~~ | ~~A blind-mode flip closes every open prose panel and repaints twice~~ — ✅ **CLOSED**: a blind flip now keeps open panels and paints once (`73850c73`; refined by `079e761d`). **Do not re-file.** | — |
| ~~**RN-11**~~ | ~~`renderSeats` never reorders existing rows~~ — ✅ **CLOSED**: `renderSeats` now reorders rows to match the composed doc (`b68ad6e8`). **Do not re-file.** | — |
| **REL-2** | `mcp-repomix-e2e` skips, so plugin-chain MCP discovery is exercised nowhere | `M` — needs `AMICUS_REPOMIX_E2E_PROJECT` pointed at a real project *and* `repomix` on PATH |
| **TST-1** | No real `--debate` fixture | `M` |
| ~~**TST-2**~~ | ~~The `lens:<slug>` role branch has zero coverage~~ — ✅ **CLOSED**: `tests/observe/council-legs.test.js:253-256` (BACKLOG-ARCHIVE.md L9324: done at `ca1003d2`). **Do not re-file.** | — |
| ~~**TST-3**~~ | ~~Abort confirm→status-flip is proven only against the fake DOM~~ — ✅ **CLOSED**: abort confirm now drives through the real DOM via CDP (`a724b597`). **Do not re-file.** | — |
| **TST-7** | Six render functions have no unit coverage | `M` |
| *(new)* | **Residual integration-suite handle leaks** — a NAMED leak with evidence, filed 2026-07-27 after 4.4.1 fixed ENV-6 and the live rail still warned from *different* suites | `S–M`. Full evidence, including why `--detectOpenHandles` cannot diagnose this class, is in the repo's root `BACKLOG.md` (not in the npm package — read it on GitHub) — start there rather than re-deriving it |

**ENV-6 is NOT on this list** — it was pulled into 4.4.1 by owner ruling and fixed at the source
(the CDP e2e suite's SIGKILL escalation timer). **ENV-1** is not on it either: it is a decision
record ("eleven `Number(env) || default` sites"), not a task — a blanket migration would introduce
six new defects to fix one, and `src/utils/env-num.js`'s docblock records which knobs deliberately
keep the old form.

---

### Design notes — auto-open the Council Workspace

Recorded 2026-07-26 from a read of the shipped code, so the v4.5 implementer starts from facts
rather than re-deriving them.

**The pieces already exist.**

| Need | Where it lives today |
|---|---|
| Launch the window | `src/sidecar/workspace-window.js` `launchWorkspaceWindow({project, runId})` |
| Detect the client | `src/utils/client-detect.js` `detectClient(mcpServer)` → `code-local` \| `code-web` \| `cowork` |
| Is Electron usable | `src/sidecar/electron-install.js` `isElectronUsable` / `resolveElectronBinary` |
| Current entry point | `amicus watch <runId> --ui` (`src/cli-handlers-watch.js:87`) |

**"Claude Code (local)" maps to `code-local`.** ⚠️ But `detectClient` reads the MCP client's
`getClientVersion().name`, so it **only works on the MCP path** — `amicus_council_run`, which is
exactly the Claude Code (local) case. A `council run` typed into a terminal has no MCP server, so
detection there falls through to the env override or the `cowork` status-quo default. Do not build
this on the CLI path expecting detection to work; either gate it on the MCP entry point or thread
an explicit client tag through. (Related: the Phase 12 backlog item about persisting the client tag
into shared-server `metadata.json` is the same seam.)

**Four guards, all load-bearing:**

1. **Never under `--json`.** `--ui` already rejects `--json` (interactive-only); an implicit default
   must not create the combination the explicit flag refuses.
2. **Never in CI or headless.** `council run` is the engine behind the Council Review GitHub Action
   and every headless fanout. A popped window on a runner is a hang, not a feature. Gate on the same
   display check the e2e suite uses (`HAS_DISPLAY`).
3. **Never trigger an install.** Requirement is *"where Electron is installed"* — check
   `isElectronUsable`, and if it is absent, do nothing silently. An implicit ~100 MB Electron
   download on someone's first council run is a hostile surprise.
4. **Must be opt-out.** A `--no-ui` (or config key) that suppresses it, because this changes default
   behaviour for an existing command.

**Why not v4.4.1.** It is a new default behaviour — a feature — and 4.4.1 is a patch on a shipped
release whose scope was explicitly locked. The patch already carries two behaviour changes (LC-2,
LC-10) that stretch the definition; a third that pops a GUI window would not be defensible as a
patch. Sits naturally beside v4.5's existing **GUI power ergonomics (F10)** line.

### v4.7.1 — the diagnostics stop lying *(patch)* — ✅ SHIPPED v4.7.1, 2026-08-09
Nine fix/test-hardening items and one mandatory extraction. No new commands; three declared
behaviour changes.
- **`doctor` stops grading the engine on presence** — the install record gains a version and skew
  is reported as a WARN. Underneath it, `npm root -g` could never resolve on Windows, so amicus had
  never been able to see a global install at all — which also blinded `doctor --fix`'s donor
  selection — #133
- **The NO_OUTPUT_BACKSTOP message stops guessing** — it asserted a cause it had no evidence for,
  which misdirected 30 minutes of a real incident. It now states only what the deadline
  observed — #129, #133
- **Retries can heal a slow model** — the once-only Stage-1 retry doubles its window, clamped to the
  leg timeout so a low `--timeout` cannot silently reclassify the failure class — #129
- **Tags stop being dropped** — `continue`, `resume` and `--retry-failed` inherit the parent tag, so
  `spend --group-by tag` stops mis-bucketing continued work under `(unattributed)`. `--tag` is now
  rejected on continue/resume rather than silently ignored *(behaviour change)*
- **The engine is pinned exactly** — `opencode-ai` and `@opencode-ai/sdk` at 1.18.15, moving dev and
  CI off 1.2.20. First release whose suite ran against the engine users actually get
- Plus a `sidecar/reopen-spend.js` extraction, a dead-code deletion, and three documentation gates

## v4.8 — "Every seat counts as itself" *(seat identity)* — ✅ SHIPPED v4.8.0, 2026-08-23
**Benefit:** seat a model twice and the council finally treats the two seats as two reviewers —
each with its own vote, its own row, its own file and its own dead-seat badge. Before this rev a
repeated alias was a bench that quietly disagreed with itself about how many reviewers were in the
room.

**Scope note.** The design spec behind this number
(`docs/superpowers/specs/2026-08-10-v4.8-ask-anything-count-everyone-design.md`) carried two halves,
*ask anything* and *count everyone*. v4.8.0 shipped **count everyone** — the seat-identity spine —
across the `v48-*` PR train; **ask anything** (task mode, #134/#130, with #146 folded in) was sized
and moved whole to v4.9 rather than carried half-done. That is the ruling, not a slip.

- **Seats are first-class.** A seat id *is* its alias on every bench with no repeated `--models`
  entry; where an alias occupies more than one position the seats are `<alias>#1`, `<alias>#2`, and
  the artifacts follow (`review-<alias>-1.md`, and the same rule for `judge-`/`rebuttal-`/`revote-`).
  `meta.seats` rides the tally/verdict documents index-parallel with `meta.models` *(L)*
- **⚠️ The peers-only filter excludes the raiser by SEAT, and findings on a repeated-alias bench
  change tier in BOTH directions** — a genuine twin's corroboration is no longer discarded, and a
  twin's *dispute* now demotes. Deliberate, measured case-by-case, and disclosed with its permanent
  cost: `Disputed` feeds the append-only ledger's `factErrorRate`, which is never migrated.
  Distinct-alias benches are byte-for-byte unaffected *(M)*
- **Two new honesty marks on `tally.json`/`verdict.json`** — `findings[].sameModelCorroboration`
  (corroboration that came from another seat of the same model, so it is not independent) and
  `findings[].unattributedPeerDrops` (a count of votes excluded from `basis` that the engine could
  not attribute to anyone). Both emit-when-set; both shipped with their own wrong-in-two-directions
  disclosures rather than as clean wins *(M)*
- **Prototype pollution closed across the alias tables** — a member literally named `toString`,
  `constructor`, `valueOf` or `hasOwnProperty` is no longer a valid alias at any of five gates, and
  `resolveModel('toString')` throws instead of returning the function itself. One table was not
  enough: a spread into a plain `{}` re-creates the inherited prototype, so all three builders are
  seeded *(M)*
- **A finding with no named raiser stops corroborating itself**, on one principle applied in order —
  *attribute when you can, mark only when you cannot* — with seat ids deciding first *(M)*
- **The Workspace stops collapsing dead seats**, and a live seat no longer erases its dead twin;
  dead rows, retry badges and DOM keys are keyed on the seat, with the producer emitting `null`
  rather than the alias for a seat it could not identify. Residuals pinned by tests asserting the
  known-wrong behaviour so they cannot rot silently *(M)*
- **`streetCred[]` stops dropping or inventing rows** when a hand-assembled `meta.seats` disagrees
  with `meta.models`, and a mixed reliability-ledger pair group stops reading narrower than one with
  no seat information at all *(S–M)*
> Why here: seat identity is a prerequisite, not a feature. Every surface that says *which model
> said what* — the peer split, street-cred, the ledger join, the Workspace panels, the artifact
> filenames — was keyed on the alias, so all of them told the same lie on the same bench shape.
> Fixing them one at a time would have been six half-fixes; the spine makes all six the same fix.
>
> **Lineage.** v4.6 made a loss announce itself, v4.7 made the accounting match reality, v4.8 makes
> the *attribution* match reality. Same invariant family, applied to identity.

**v4.8.1 (shipped 2026-08-25):** the fast-follow patch — setup Step 2 offered one card per curated
model *family* with no way to choose within it, and the route pill it wrote stored a **provider** id
rather than a model id, so nothing downstream could tell two models of one family apart either
(#138). Both wizard surfaces now offer a vendor-scoped drill-down on a new pure `model-shortlist.js`.

## v4.9 — "The council does new work" *(task mode)* — ✅ SHIPPED v4.9.0, 2026-08-26
**Benefit:** the council stops being able only to critique. Point it at open-ended work with
`--intent task` and every seat *produces* the deliverable, the judges rank which response best does
the work, and the chair synthesizes an **answer** — `Converged | Split | Insufficient` — instead of
a verdict about a review that never happened.

- **★ Task mode** — the *ask anything* half deferred out of v4.8, shipped whole: intent plumbing,
  Stage-1 task frames at every dispatch site, task judging and the task chair, honest renderers on
  every surface, and zero reliability rows written by a task run. **Closes #134, #130 and #146** —
  `--intent task` on the CLI, `intent: 'task'` over MCP, and a review run that is byte-identical
  everywhere *(L)*
- **The engine speaks for itself** — a `NO_OUTPUT_BACKSTOP` death report now quotes the engine's own
  newest ERROR line for that session, and names a server-vs-install engine skew when there is one,
  with a remedy that says why `doctor` cannot see this class. **Closes #133** *(M)*
- **Bench signals** — the `ttftMs` probe (measured off the backstop's own substantive-activity
  predicate, never derived), and a one-per-run warning when a local alias shadows a curated one with
  a different id, surfaced on the CLI, over MCP and in `models --check` *(M)*
- **The dead-seat surface finishes the v4.8 job** — an unbound seat stops being invisible in the
  Workspace, and the critic path keys on seat identity, closing the dead-bench-twin-beside-live-critic
  erasure v4.8 disclosed as a residual *(M)*
- **`amicus list` shows council runs on the CLI**, as `amicus_list` has over MCP since v4.0, with
  the current-project-only scope stated out loud rather than left silent *(S–M)*
- **Docs update** — task mode in `README.md`, `docs/council.md` and `docs/usage.md`; the `runStats`
  builder unification, the SI-16 splits and the `seatKey` consolidation carry the internal half *(S)*
> Why here: #130 and #134 are the same problem from two directions — #130 is the bug report of what
> happens when a generative brief meets a review-shaped pipeline, #134 is the request to support
> generative briefs properly — and both trace to one hard-coded frame telling every seat it was a
> reviewer. One declaration serves both, which is why they were designed together and shipped
> together rather than as a detector and a feature.
>
> **Lineage.** v4.6 through v4.8 each made the council *more honest about a run it already knew how
> to do* — announcing losses, counting money, attributing seats. v4.9 changes what a council can be
> asked for in the first place, which is a different kind of rev and is scoped as one.

## v4.10 — "Your aliases follow the pins" *(follow-or-pin aliases — #238 Phase 1)* — ✅ SHIPPED v4.10.0, 2026-09-14
**Benefit:** a curated alias tracks the pin amicus ships until you deliberately pin it, and
`amicus aliases` shows which is which and walks every worthwhile change in a numbered picker —
no more copy-pasting `--add-alias` lines out of `models --check`.

- **★ `amicus aliases`** — every alias as `following` (the shipped pin, moves with releases) or
  `pinned` (yours), grouped by vendor; `--review` proposes one change per pinned alias (a strictly
  newer same-tier sibling, the shipped pin, a same-vendor replacement for an id gone from the
  catalog) and accepts, skips or dismisses it in place; `--json` for scripts; `--unpin <name>`
  removes a pin (a curated name goes back to following, a custom name is deleted, the alias your
  default points at is refused). **Closes the user half of #238** *(L)*
- **Absence is follow** — a name absent from `config.aliases` resolves to the shipped pin, a
  present key is a pin, and a key equal to the shipped pin is dropped on save with a Notice; the
  setup wizard stops seeding the 21 curated ids and pins only the default you chose, and only when
  its live flagship differs from the shipped one *(M)*
- **The drift report cannot propose a downgrade** — `models --check`'s fallback-drift line ignores
  non-authoritative catalog rows and is silent when the OpenRouter namespace was rejected *(S)*
- **The sibling comparator is tier-safe** — lifted out of the CI alias-pin drift gate and shared
  with it; a size or variant token glued to a number (`20b`, `8x22b`, `4o`) is never read as a
  version, so a differently-sized model is never offered as a "newer" sibling *(S)*
> Why here: the two council rounds on #249 (16 + 13 findings) shaped the release — the typed
> shipped id follows without a catalog, the comparator's size rule, the `--unpin` default guard
> and the terminal-escape sanitizer on every alias surface all came out of them. Phases 2–4 of
> the #238 design shipped as v4.11.0 (next section); the spec that scopes all four phases ships in
> the repo under `docs/superpowers/specs/`.

## v4.11 — "The pins keep themselves current" *(#238 Phases 2–4 — owner mode, the setup window's Needs-review section, the once-a-day notice)* — ✅ SHIPPED v4.11.0, 2026-09-16
**Benefit:** the shipped pins are data the maintainer re-baselines with the same picker users get,
the setup window shows the same review the CLI walks and writes it in one Finish, and a user who
never runs `amicus aliases` still hears — once a day, after any command — that updates are waiting,
against a catalog that refreshes itself in the background once a week.

- **★ Owner mode — `amicus aliases --review --owner`** — the shipped pins live in
  `src/utils/curated-pins.json` (routes, `verifiedOn`, rulings; the retired and notable lists) and
  the maintainer re-baselines them through the same picker, one pass per gateway namespace, with
  a compare-and-swap write, gated on the source checkout, a clean tree and a terminal; `models
  --check` names a newer same-tier sibling of each cardless pin and `doctor` shows the pins' state
  and the reset command. The first baseline (2026-09-15) moved six routes. **Closes the owner
  half of #238** *(L)*
- **★ Setup window "Needs review"** — every alias row shows `following` or `pinned` with the
  right remove control; a Needs-review section above the Routing list renders the picker's
  proposals as buttons (accept, follow, use, add, choose…, dismiss), everything staged and written
  by Finish in one write; `amicus aliases --ui` lands there; the Models step announces
  `follows the shipped recommendation` or `live flagship differs — pinned`, never re-writes a
  merely restored default, and yields to the Routing step's stage for the same alias *(L)*
- **★ The once-a-day notice and the weekly background refresh** — one stderr line after any
  terminal command when the cached catalog shows updates waiting (never computed from the
  network), and a detached keyed `models --refresh` after an exit-0 run once the cache is a week
  old; one predicate gates both (a terminal, not `--json`/`--quiet`, not `mcp`/`update`, not CI,
  `AMICUS_NO_NETWORK_PROBES` unset, `aliasReview.autoRefresh` not `false`); the hook never writes
  `config.json` — its stamps and the refresh's log live in `alias-notice-state/` beside the
  catalog cache; the `aliases` footer names the state and `--json` carries it *(M)*
- **The notable list** — the editorial half of the comparator: shipped `add <alias> → <id>`
  proposals for models no sibling rule can reach, with a curation rule and a content gate; ships
  empty *(S)*
> Why here: seven council rounds across the three PRs (#250, #253, #254) shaped the release — the
> compare-and-swap on the owner sink, the one-write Finish and the truthful Step 2 card, and the
> move of the notice's timestamps out of `config.json` into a machine-owned state directory all
> came out of them. The council's own leg failures during those rounds (the 480 s no-output
> backstop, an OpenRouter credit refusal) were the material for the next rev: both are answered in
> v4.12.0 below — the refusal by the credit preflight, the silent backstop kills by the session
> clause on the death report.

## v4.12 — "No round is lost to an unnamed cause" *(the CI credit preflight, the session clause on a death report, the key-store refusals)* — ✅ SHIPPED v4.12.0, 2026-09-17
**Benefit:** a CI council no longer dispatches a bench the money on the key cannot fund — it says
so and refuses before a seat burns its once-only retry on a provider refusal — and when a leg does
die at the no-output backstop, the artifact says what the engine thought the session was doing
instead of going silent. Around those two: a key store that refuses a blank write rather than
wiping the credential already there, and a `config.json` a mid-write crash can no longer truncate.

- **★ The CI credit preflight** — before any seat is dispatched, `council-review.yml` prices what
  OpenRouter actually refuses on (each bench row's per-request `max_tokens` reservation, from a
  keyless catalog read) against the smaller of the key's monthly cap and the account's balance. It
  **refuses** (exit 1, nothing dispatched) only when even the CHEAPEST bench seat cannot be funded,
  **warns** when a refusal is merely likely or when anything could not be read, and clamps
  `--max-cost` to the money as a spend bound; the chair is priced but never gates the bench, cent
  arithmetic is exact, and nothing but a genuine refusal can fail the step. Every decision message
  states what the check does and does not guarantee, and the key never appears in any output.
  Motivated by run 35143585179, where four of seven legs were refused in 2–3 s for $0.003. (#256)
  *(L)*
- **★ A death report names the session probe's answer** — the engine's `session.status` is a map
  keyed by session id, and the death-report formatter required a top-level string `type`, so every
  real answer was dropped: across 27 CI artifact sets, 240 of 240 `NO_OUTPUT_BACKSTOP` reasons
  carry no session clause at all. The keyed answer is now unwrapped exactly as the poll loop
  unwraps it, and the probe's own outcomes (skipped, failed, no-status) render as `unknown` with
  the detail, so "the engine reported X" is finally distinguishable from "nobody asked". The
  `thin-cross-review` note and the still-dead retry note name their own causes on the same
  principle, and provider key-management URLs are redacted before any of it reaches `run.json`.
  (#251 item 3, #202, #256) *(M)*
- **The key store refuses a blank key** — a whitespace-only `amicus key` silently WIPED a working
  credential and reported success; it is refused at the store boundary now, so the CLI, the setup
  window and `provider add`'s bearer are all covered by one check. The setup window's
  `sidecar:save-key` validates in the MAIN process before it persists (the renderer's order was
  advisory, and a CDP session on `AMICUS_DEBUG_PORT` could bypass it), and the `.env` writers
  refuse to write the real user's key store from inside a test run. The key IPC handlers moved to
  `electron/ipc-keys.js` for the size gate; channels and behaviour are unchanged. (#212) *(M)*
- **`config.json` is written atomically** — temp plus rename, so a process crash mid-write can no
  longer truncate it (crash atomicity only; power-loss durability is not claimed). An existing
  symlinked config is followed rather than replaced, and the alias-conversion Notices print only
  after the write lands, so a failed write no longer reports conversions that did not happen.
  (#258) *(S)*
- **The provider-routing wire probe** — a keyless probe (`scripts/probe-provider-routing.js`, repo
  only, not in the tarball) that captures what an OpenRouter provider-routing preference does on
  the wire through the engine, with its digest tracked. Evidence for #202 Lever 2, not a user
  surface *(S)*
> Why here: three council rounds on #264 alone rewrote the preflight's rule — a clamp became a
> rethink became a cheapest-seat gate — and the #263 round is why the session clause is gated on a
> module-private Symbol rather than a forgeable wire field. Two of these reach CI only through a
> release: the workflow installs `amicus@latest`, so the preflight and the death-report fix were
> inert on main. The judge-death investigation (#202) is downstream of this cut for exactly that
> reason.

## v4.13 — "The backstop asks before it kills" *(the busy-aware no-output backstop — #251 item 1; the CI provider-routing pin, shipped blank — #202 Lever 2)* — ✅ SHIPPED v4.13.0, 2026-09-18
**Benefit:** a leg that is still thinking at the no-output deadline is no longer killed for being
slow to speak. The backstop reads the engine's `session.status` before it kills and gives a `busy`
or `retry` session exactly one more window, so a council loses fewer seats to the wall — and every
kill, and every leg the extension saved, leaves a record the next corpus can count. Beside it, the
CI council gains a switch to pin a seat's OpenRouter upstream, shipped off because the one live pin
measured did not remove the tail.

- **★ The busy-aware no-output backstop** — at its deadline a leg that has produced nothing reads
  `session.status` once: `busy`, or `retry` with the engine's next attempt inside reach, extends the
  window exactly once — doubled and clamped strictly below the leg `--timeout`, the Stage-1 retry's
  own formula, 480 s → 912 s in CI — while `idle`, an arm this code does not know, or a probe that
  could not answer kills byte for byte as 4.12.0 did. The death report says which (`… (session:
  busy) — window extended once from 480s to 912s at 481s on session busy`, or why it was not
  extended), its head names both windows so the doubled figure is never read as the value of
  `AMICUS_NO_OUTPUT_BACKSTOP_MS`, and every leg the backstop fired for carries a `backstop` record
  (`windowMs`, `firedAtMs`, `status`, `extended`, and `extendedToMs` or `why`) on its
  `metadata.json` and its `wave.json` entry — including the legs the extension SAVED. The status
  read is bounded by the leg time remaining, so a slow engine cannot push a kill past the leg cap,
  and CI's job worst case is unchanged. Motive: on 4.12.0 every one of 6 backstop kills across two
  CI rounds reported `(session: busy)`. (#251 item 1) *(M)*
- **The CI provider-routing pin, shipped blank** — `council-review.yml` can write an
  `opencode.json` carrying only `provider.openrouter.models.<id>.options.provider` into the run
  directory from `COUNCIL_PROVIDER_ROUTING`, so a pinned bench model is served by the upstream(s)
  named and, with a single-slug `only`, its outcomes are attributable by construction. The document
  is validated before it is written (structure, documented routing keys, every pinned id seated by
  this run's alias map), a keyless pre-run check against OpenRouter's public endpoints route skips
  the pin when a named upstream is not listed and serving, a keyless canary pins the engine's
  forwarding of the file, a post-run step warns when a pinned model's leg died, and the file ships
  inside the `council-run` evidence artifact. **No pin is in force:** two live rounds with qwen
  pinned to `reka` did not remove the tail. (#202 Lever 2) *(M)*
- **The Waves 2–3.0 probe scripts** — six keyless probes (`scripts/probe-shared-server.js`,
  `probe-wire-64k.js`, `probe-agent-wire.js`, `probe-sandbox.js`, `probe-session-obs.js`,
  `probe-council-agents-canon.js`; repo only, not in the tarball) with their digests: the
  zero-spend reads that eliminated both v4.9.8 candidates for the judge-death regime at the code
  level and measured the shared server, the 64000 reservation and the council agents on the wire.
  Evidence for #202, not a user surface *(S)*
> Why here: the workflow installs `amicus@latest`, so the extension was inert on main — every
> council round after this cut is the first live sample of what the lever buys, and the spec's
> revert criterion (kills carrying `extended once … on session busy` versus survivors carrying
> `backstop.extended: true`; if the saved count stays near zero while the delayed count matches
> the old kill count, the extension is only cost) can only be read from released artifacts. Two
> council rounds on #269 shaped the record: the pre-send catch needs no decision, a decision failure
> kills under its own name, a retry scheduled past the extended window is refused, an elapsed
> extension is refused and recorded, and the status read is bounded by the leg time. The
> judge-death regime since v4.9.8 stays open and weekday-collinear; nothing here claims to explain
> it.

## v4.14 — "A deliberation is not a review" *(a seat that answers only in its reasoning channel — #257)* — ✅ SHIPPED v4.14.0, 2026-09-25
**Benefit:** a council no longer adjudicates a model's deliberation as its answer. When a seat,
judge, chair, defence or re-vote answers only in its reasoning channel, the council says so and
treats the leg as no deliverable: it asks again once, with the original briefing, and a seat that
answers the same way twice is a lost seat, announced, rather than a 149 KB "review" crowding the
judges' bundle.

- **★ A reasoning-only answer is no deliverable, at every reader** — the engine's mirror still
  promotes the reasoning to the leg's output, so a solo `amicus start` keeps showing an answer, and
  every leg document now carries `promoted: true`. A council refuses it everywhere it reads a leg:
  a Stage-1 seat takes its once-only retry and, if it answers the same way, is lost (a `Notice:`,
  exit 2, `seatLoss` under `--critic`, and the census counts it unreviewed); the `-p<N>`/`-q<N>`
  repair solos count it a failed attempt; a Stage-2 judge, defence or re-vote is relaunched once
  with its original briefing and never repaired against its deliberation, and a judge that still
  cannot answer stands down with a note that says why; the chair retries and falls back as for a
  chair with no output. Every announcement names the cause, with the token counts when the
  provider reported them; a relaunch is recorded as a relaunch, not a repair, and a rescued judge's
  row says `rescued`. (#257) *(L)*
- **Announcements that stay bounded and honest** — the Stage-1 dead-leg and retry prose bound the
  engine's error text at 800 characters on one line with no control characters, and quote the
  operator's output-token flag bounded, so the longest reason amicus can mint is a computed worst
  case (620 characters on the pinned rows, 660 over all legal inputs) rather than a sample; a
  provider-controlled `finish` is reduced to identifier characters before any prose quotes it; and
  a leg whose provider reported no token usage says `token usage not reported` instead of a
  fabricated `0 reasoning / 0 output tokens`. (#257) *(M)*
> Why here: the council workflow installs `amicus@latest` and never runs PR code, so every council
> round on #270 ran 4.13.0, and round 5 met the case live. deepseek's retry finished with
> 4,095 reasoning and 3 output tokens, its "review" was its deliberation, 4.13.0 counted the seat
> healed, and a repair pass turned the deliberation into three findings. From this release a
> council marks that leg `promoted: true`, loses the seat and exits 2. The flip side is by design:
> a seat that answers only in its reasoning channel on every call loses every council it sits on.
> Re-seat it. From 4.17.0, `amicus doctor`'s `seat-promotion` row warns about such a seat before the next council (2 losses in its last 3 runs; it needs two runs recorded by 4.17.0 or later, and has no history where the config directory starts empty on every run, as in amicus's council-review workflow).

## v4.15 — "Every request a leg pays for is on the ledger" *(the engine’s hidden title generation — #267)* — ✅ SHIPPED v4.15.0, 2026-11-10
**Benefit:** a council leg no longer pays for a second provider request nobody could see. An
unnamed engine session made the engine mint a title for itself before each leg — a generator
carrying that leg's full prompt, reserved at the leg's own output budget — and it reported no
usage, so the spend ledger, `amicus spend`, a council's `usage` and the credit preflight were
all blind to it. Every session amicus creates is now named, so the request is never sent.

- **★ Every engine session is named, so the engine sends no title request** — council and
  fanout legs, `amicus start`, MCP starts and interactive chats all create their sessions as
  `amicus <task id>`, which is also the title an interactive chat now shows. Measured keyless
  on opencode-ai 1.18.15 with `scripts/probe-session-title.js`: 4 of 4 untitled sessions sent
  the request and 0 of 8 named ones did, half of them created without a project directory.
  CI’s keyless integration job runs that probe on every push, so an engine update that brings
  the request back fails CI instead of quietly restoring the charge. (#267) *(M)*
- **A shipped tree with no known advisory** — `npm audit --omit=dev` reports 0 vulnerabilities,
  down from 11 (1 critical, 5 high, 5 moderate). Ten cleared on a lockfile refresh alone; the
  eleventh moved `zod` from `^3.0.0` to `^4.6.7`. The bump changed no runtime code — amicus builds
  zod schemas in one file, uses only core constructors, never reads zod error shapes, and every
  shape it builds validates identically under 4.6.7. The published MCP schema does move, though,
  on four properties: the SDK converts with a different library per zod major, and zod 3's
  single-argument `record` had no key schema to emit, so all four `z.record(z.any())`
  properties now carry `propertyNames: {"type":"string"}`. A JSON object's keys are always strings, so
  nothing a client sends validates differently — but it is a real change to the one
  machine-facing interface, and `tools/list` is now pinned whole as a client receives it so the
  next one is a reviewable diff rather than an unchecked claim. *(M)*
> Why here: the charge was invisible exactly where it mattered most. A CI council run reserves
> its legs against a credit preflight, and the preflight could not count a request nobody had
> asked the engine to make. Naming the session is the whole fix; the keyless probe is what
> keeps it fixed, because the council workflow installs `amicus@latest` and would otherwise
> notice only when a bill grew.

## v4.16 — "A failed read never costs you the file" *(a whole-repo audit — #299; with the pin refresh and drift fixes of #297 and #298)* — ✅ SHIPPED v4.16.0, 2026-11-11
**Benefit:** a file amicus could not read is no longer a file amicus may overwrite. One
trailing comma in `~/.claude.json` used to cost every other MCP server registered there; a
typo in `config.json` cost every alias and preset; an antivirus lock on `run.json` shrank a
council's record to a stub. Each now keeps the original (left untouched, or copied aside) and
says so. The same audit closed two ways out of the project root and turned a default-open
DevTools port off.

- **★ No overwrite after a failed read** — Claude config registration leaves an unparseable
  file untouched and fails `amicus init`'s step; `saveConfig` copies an unparseable
  `config.json` aside before writing; council `run.json` and the session index treat only a
  missing file as empty; Windows atomic writes retry a briefly locked target; a ledger
  re-tally appends only the rows it is missing. Each fix carries a test that failed on the old
  code. *(M)*
- **★ The project root is a fence again** — MCP project paths are resolved (`..` collapsed,
  symlinks judged by their target) before the allowed-roots check, `parentSession` must be a
  session id, and a session file that links outside its directory is refused. Case is ignored
  only on Windows and on a macOS volume that itself ignores case. *(M)*
- **Current-generation pins, read as one model across gateways** — seven curated pins move to
  the live catalog's current ids, and an Anthropic pin's dotted OpenRouter form and dashed
  direct form now count as the same model, so pinning one no longer raises a false
  "different model" notice. `models --check --json` now carries the pinned-fallback drift the
  text output already printed. (#298, #297) *(S)*
- **No hang on a wedged engine** — every abort, the final poll, the startup health check, the
  tool listing and each owned-server shutdown are time-bounded. *(S)*
- **A smaller, honest package surface** — amicus is CLI-only: `exports` named a file that
  never existed, so `require('amicus')` had failed since v0.3.0; four dead modules, a
  never-emitted notice, about a dozen uncalled helpers and the `dotenv` dependency are gone.
  *(S)*
- **Opt-in DevTools port** — Electron windows open a Chrome DevTools port only when
  `AMICUS_DEBUG_PORT` is set. *(S)*
> Why here: these are the failures a user meets once and never forgives: a config file they
> did not know amicus touched comes back empty. None needed new scope, so they waited for an
> audit to find them together; the release ships them before any new feature does.

## v4.17 — "Amicus acts only on what it checked" *(paths, project configuration, MCP arguments and the processes amicus starts; with the council and session-index lanes)* — ✅ SHIPPED v4.17.0, 2026-12-05
**Benefit:** a file in the project tree, a value in an MCP call or a record amicus wrote earlier
can no longer steer amicus somewhere it did not check. A path is judged by its text and walked one
directory at a time before anything is opened; a project's own engine configuration loads only
when you trust the project; an MCP call reaches only folders the client opened or you listed; and
an abort signals only a process amicus recorded starting. Each refusal says why in one sentence,
and the behaviour changes a user can meet carry upgrade notes in the CHANGELOG.

- **★ A path is checked before it is used** — council pointers, run directories, session, wave
  and leg ids and recorded file paths are resolved by amicus itself, each link looked at before it
  is followed, and amicus then reads and writes only at the path it reached. Network and device
  paths are refused by their text before any filesystem call; a run or session file with a second
  name on disk, or one that is not a plain file, is not read; the sessions folder must lie inside
  the project; text from a run's own files is cleaned of control and bidi characters before the
  terminal, the Workspace or an MCP result shows it. *(L)*
- **★ A project's engine configuration loads only when trusted** — `opencode.json`,
  `opencode.jsonc` and `.opencode/` in the project are ignored by every command that starts the
  engine unless `--trust-project-config`, `AMICUS_TRUST_PROJECT_CONFIG=1` or the config key says
  otherwise, and a one-line notice names what was ignored. *(M)*
- **★ An MCP call stays inside the folders it may use** — a `project`, a named briefing, review or
  pack file, and a session found through the session index must lie in a folder the client
  declared, `AMICUS_PROJECT_DIR`, the server's own folder, an `AMICUS_PROJECT_ROOTS` entry or the
  temp folder; a filesystem root never counts; tool values reach the amicus child as values, never
  as options, and pack values are checked against the tool's own schema. *(M)*
- **★ Abort signals only a process amicus recorded** — sessions, fan-out waves, their engines and
  council runs are recorded in the user-level amicus folder, and an abort signals the recorded
  process, never a process id read from the run's own files, and says in one sentence why when it
  signals nothing. *(M)*
- **Programs start from their installed locations** — on Windows every amicus process looks
  programs up on PATH only and starts no engine from a folder holding a file named like the engine;
  helper programs that do not need the project start in an empty amicus folder. *(S)*
- **A late error or a reasoning-only answer is said, not dropped** — a provider error that arrives
  after a leg's text rides the leg as `lateError` on every surface that records legs; a solo or
  fanout answer that is only the model's reasoning is followed by a note; `amicus doctor` warns
  about a seat lost that way in 2 of its last 3 council runs; a leg that reported no token count
  records `tokens: null` instead of zeros. (N-01, #257) *(M)*
- **Council seats and the CI comment say what happened** — a preset member is seated when the
  router would launch it through a gateway whose catalog row is listed, so `frontier` seats
  `gpt-pro`; a dropped member is named with its reason on every fan-out surface; the Council Review
  sticky comment lists each lost seat's cause, and its pre-flight stops a seat the alias map did
  not bind. *(S)*
- **Smaller fixes** — redaction of bare vendor keys and four more key shapes, fence tags
  recognised the way a normalizing reader sees them, a relative session-index project recorded as
  an absolute path, and Electron refusal and repair hints that say only what the code knows. *(S)*
> Why here: the 4.16 audit closed two ways out of the project root; this window followed the same
> question through every place amicus takes a path, a value or a process id from something it does
> not control, and closed them together so the upgrade notes arrive in one release instead of
> several. The council and session-index lanes rode along because each was ready and small.

## v4.18 — "A council says what it could not check" *(honest labelling for review councils — #307 steps 1 and 2; with the output-length retry of #309)* — ✅ SHIPPED v4.18.0, 2026-12-06
**Benefit:** a finding that rests on something nobody on the council was shown no longer reaches
Confirmed because one judge agreed with it. Judges can say they could not check a claim, seats can
say so about their own findings, such findings are listed in their own tier, and every run records
what the council was given. Review judges are shown the material the seats reviewed, so a claim
the briefing lets them check is checked.

- **★ An `unverifiable` vote, an `unchecked` note and an Unchecked tier** — a judge votes
  `unverifiable` when a claim depends on something it was not shown; a seat may attach one sentence
  naming what it was not shown. A finding with such votes at least as many as its agrees, or with
  an unlifted note, is Unchecked when nobody disputed it and Contested when somebody did. Two
  agreeing peers lift a note when the judges were given the whole material. Unchecked findings get
  their own section in the reports, the Workspace and the PR comment, are not reopened by debate,
  and cannot alone carry a blocking verdict. *(L)*
- **★ Review judges see the material** — the review judge bundle ends with the run's briefing,
  fenced as reference text, up to 300,000 characters; a cut is said inside the fence, in a run
  note and in the coverage record. *(M)*
- **★ A coverage record on every run** — `run.json` and `verdict.json` say whether the council had
  the briefing only or a tree, which tools seats and judges had, the briefing's size, and the bytes
  and files shown of the total when the caller declares them (`--coverage`, MCP `coverage`); the
  reports, the Workspace and the PR comment print it as one line. *(M)*
- **A seat that runs out of output room is retried once at double the budget** — on one verified
  engine of its own, with the reason said when the retry cannot run; its findings repairs run at
  the doubled budget too, and a seat whose findings never reached the tally is announced and makes
  the run exit 2. (#309) *(M)*
- **Model notes on tool-using seats** — measured over two sets of eight review runs with read
  tools: kimi is a bad choice for such a seat, glm-5.3 held up. *(S)*
> Why here: a paid probe on the eight areas of the 4.17 review showed blind seats were wrong on
> about four claims in ten and seats with read tools on about one in fifty. Read access for seats
> and judges is the larger change and comes in later steps of #307; this release makes the
> briefing-only council honest about its limits first, so the later steps can be measured against
> a labelled baseline. The PR diff a CI judge now sees is text its author wrote, behind a fence
> only; that exposure is stated in the CHANGELOG and is not closed here.

## v4.19 — "A review seat can open the code" *(review seats read a copy of the repository — #307 step 3, from the CLI and over MCP)* — ✅ SHIPPED v4.19.0, 2026-12-09
**Benefit:** a review seat no longer has to take the briefing's word for code it was not shown. A
review run inside a git repository gives each seat a temporary, read-only copy of the files git
tracks, so a finding can be checked against the code it depends on. Secret, credential,
instruction and engine-configuration files and amicus's own records are left out, the seat is told
what it cannot see, and the run records what the seats could read.

- **★ A copy of the repository for review seats** — `--tree`, `--tree-ref`, `--tree-from` and
  `--no-tree` on `council run`; by default a review inside a git repository copies the files git
  tracks. Seats are confined to the copy, told what it leaves out, and told to open the code before
  rating a finding major or blocker. A default copy that cannot be made is skipped with a Notice; a
  typed one is refused. *(L)*
- **★ The same over MCP** — `amicus_council_run` makes the default copy when the repository lies in
  a folder the MCP door reads, takes `tree` and `treeRef`, and `amicus_status` and `amicus_wait` say
  what the seats could read and why a copy was skipped. *(M)*
- **★ No council agent can read the engine's tool-output folder** — and the launch check refuses an
  `external_directory` entry that allows or asks, when an engine configuration gives one to a council agent. *(S)*
- **The disclosure travels with the default** — the second-opinion skill says what is sent before a
  review and reports a skipped copy after it; `PRIVACY.md` and the site's privacy page describe the
  copy. *(S)*
> Why here: the 4.18 probe found blind seats wrong on about four claims in ten and seats with read
> tools on about one in fifty, and 4.18 made a briefing-only council say what it could not check.
> This release gives seats the reading itself, by default, because the probe's gain came from
> reading. It changes what leaves the machine, so the copy is limited to tracked files, the
> withheld list is by name, and the change is disclosed where users look. Judges reading the copy
> (#307 step 4) and the CI workflow (step 5) come next, each measured on its own.

## v4.20 — "A judge can open the code too" *(judges and debate legs read the seats' copy — #307 step 4; with the follow-ups from the judge-reading work)* — ✅ SHIPPED v4.20.0, 2026-12-10
**Benefit:** a judge no longer has to take a review's word for the code a finding depends on. On a
review run that gives its seats a copy of the repository, each Stage-2 judge and each debate leg
can open files in the same copy with `read`, `glob` and `grep` before it votes. It is on by default
whenever the run has a copy, and the run records whether the judges read.

- **★ Judges and debate legs read the seats' copy** — a third council agent with `read`, `glob`
  and `grep` only, confined to the copy as the seats are; `--tree-judges` and `--no-tree-judges` on
  `council run`, `treeJudges` over MCP. The chair and every repair leg keep no tools. If the
  copy is gone when judging starts, the judges run without tools and the run says so. *(L)*
- **★ `--agent` is refused on a review run** — after one release of a deprecation Notice; task runs
  keep it. `--no-tree` refuses a false word instead of ignoring it, and the new `--no-tree-judges`
  refuses one too. *(S)*
- **★ A fallback substitute is held to a cost cap** — and one that cannot be routed, or is over the
  cap, is skipped with a record of why. *(M)*
- **The copy's source read is checked and bounded** — each file is opened, checked to be the same
  regular file amicus checked a moment before, and read no further than the byte cap. *(S)*
- **The disclosure moved with the default** — `PRIVACY.md`, the site's privacy page, the
  second-opinion skill and `docs/council.md` say that every file a judge or debate leg opens goes
  to that leg's model provider, and how to turn it off. *(S)*
> Why here: 4.19 let seats read, and the judges were still voting on claims about code they had
> not seen. The probe before this release re-judged saved reviews with reading judges: 47 of 48
> judge legs and 18 of 18 debate legs delivered, no false claim in the reviews written by reading
> seats was Confirmed, and on the reviews written by blind seats the false share of Confirmed fell
> from 34.0% to 20.5%, short of the 17.0% the bar asked for. The owner chose on by default with that miss stated. A reading judge is
> not proof a finding is true: one opened the file a false claim rested on and still agreed. The
> Council Review GitHub Action still makes no copy; that is #307 step 5.

## v4.21 — "The CI council can open the code" *(the Council Review GitHub Action reads a copy of the PR head — #307 step 5)* — ✅ SHIPPED v4.21.0, 2026-12-11
**Benefit:** a pull request reviewed by the Council Review GitHub Action is reviewed the way a local
review is: its seats, judges and debate legs can open the pull request's files with `read`, `glob`
and `grep`, instead of working from a briefing whose diff may have been cut to fit. The workflow
makes the copy without checking anything out or running anything from the pull request, and says
in one line what the council could read.

- **★ The workflow unpacks the PR head and passes it with `--tree-from`** — `git archive` from the
  objects the job already fetched, with the pull request's own export attributes overridden, its
  placement checked before anything is written, and caps of 20,000 files and 200 MB. The copy is on
  by default; a caller that passes `tree: false` turns it off. *(L)*
- **★ One coverage line says what the council could read** — in the PR comment footer and the check
  summary: a copy (files, size, and whether the judges read it) or the briefing only, with how much
  of the diff was shown. *(S)*
- **★ A copy that cannot be made falls back to briefing only, and says why** — a warning on the
  workflow run, the cause in the coverage line, `tree-fallback.json` in the evidence artifact; a
  first launch amicus refuses before starting anything is launched once more without the copy, when
  the workflow can confirm nothing was spent, and the refused launch's output is kept when it can be
  written. *(M)*
- **The briefing lists every changed file** — with its status, up to 300 entries or 20,000 bytes,
  so a reviewer knows which files exist when the diff was cut to fit. *(S)*
- **The default cost ceiling is $4.00, up from $2.00** — the three reading rounds on the pull
  request that built this cost $2.87, $2.47 and $2.75. *(S)*
> Why here: 4.19 and 4.20 let seats and judges read on a run started from the command line or over
> MCP, while the CI council, the one that reviews this repository's own pull requests, still read a
> briefing alone. No code in the npm package changed in this release; the workflow and the
> documentation did.

## v4.22 — "The engine is ready before it starts" *(amicus prepares the engine's plugin package out of process — B-CL-32 (a))* — ✅ SHIPPED v4.22.0, 2026-12-14
**Benefit:** the first session after an install, an upgrade or an emptied engine config folder no
longer waits about a minute without a word while the engine installs its plugin package from inside
itself. Amicus runs that install first, out of process, says so in one line, and says plainly when
it could not.

- **★ Amicus prepares the engine's folder before the engine's first start** — the same npm install
  the engine would run, out of process, with a notice on stderr; one 300 s limit for the whole
  preparation; a failure recorded and not retried for 24 hours, with the engine's own install as the
  fallback in each folder its own check finds unprepared (not where the folder's `package.json` is
  unusable, which stops both); `AMICUS_ENGINE_PREPARE=0` turns it off. *(L)*
- **Preparation no longer reads a half-done folder as prepared** — amicus writes the plugin into the
  folder's `package.json` itself, so no `.npmrc` save setting can move it; a folder where npm started
  and was not seen to finish carries a `.amicus-prepare-unfinished` file and does not count as
  prepared until a later install finishes there; a lock whose holder is gone stops blocking within
  about two minutes, even when its process id has been reused. *(M)*
- **★ Every surface says where preparation stands** — an "Engine prepared" row in `amicus doctor`
  (`--fix` prepares at once), an `engine` step in `amicus init`, and background preparation in the
  MCP server with an `enginePreparation` field in `amicus_status`. *(M)*
- **`gemini`, `gemini-pro` and `minimax` follow Gemini 4 Hydrogen, Gemini 4 Neon and MiniMax M4** —
  an alias you pinned keeps your model. A Google key's cost tiers pick Hydrogen and Neon too, never
  a TTS, image, live, `-customtools` or `:batch` variant, and the opt-in fallback moves only to a
  cheaper tier when the failed model's id names a tier. *(S)*
- **★ A council run that ends with no verdict fails the Council Review check, and says why** —
  under `fail_on: rethink` (the default) and `fix`, a run with no chair verdict no longer passes a
  required check as `neutral`; the comment and the check quote the cause the run recorded, and the
  comment lists seats whose findings were lost. *(M)*
- **Smaller council fixes** — a throw in the pre-launch gate no longer leaves an engine server
  running (#322), two refusals say what they got and every choice, the credit preflight says that
  runs started together share the key's money, and the Council Review GitHub Action cleans more of
  what it prints from a pull request, the CLI's own stderr included. *(S)*
> Why here: every first session paid the install wait, and nothing said so. In 26 of this
> repository's CI council rounds the first legs got their first token no sooner than 86–149 s, which
> matches the engine's measured 98–100 s install at start; that is an inference, not a proof
> (BACKLOG B-CL-32 (b)).

## v4.23 — "Amicus keeps its own engine database" *(the engine's sessions in `amicus.db`, and opencode 1.19.6 — issue 364, steps 1 and 2)* — ✅ SHIPPED v4.23.0, 2026-12-15
**Benefit:** installing OpenCode 2 on the same machine no longer breaks amicus. OpenCode 2
converts the database file every OpenCode on the machine shares, and the 1.x engine amicus runs
fails on the converted file; amicus's engines now keep their sessions in a file of their own, and
the 1.19.6 engine starts with an OpenCode 2 global config in place unless it holds OpenCode 2
`permissions`.

- **★ Amicus's engines keep their sessions in their own database file** — every engine amicus
  starts opens `amicus.db` instead of the shared `opencode.db`, except when an interactive resume
  reconnects to a session made before the change, which is in the shared file; a session records
  the file its engine session is in, and a failed resume of an older one says which commands still
  work. An `OPENCODE_DB` you set keeps applying to your own OpenCode. *(M)*
- **★ The engine moves from opencode 1.18.15 to 1.19.6, the newest 1.x release** — an OpenCode 2
  global config no longer stops the engine at start, except OpenCode 2 `permissions`, which stop it
  with a message naming the file; a rate-limited request ends its leg in seconds with the
  provider's error instead of retrying without end. *(M)*
- **The Council Review GitHub Action prices its legs again** — it downloads the engine's price
  list before the council starts, so a fresh runner no longer records the cost of every seat on a
  newer model as unknown; a leg that reports no usage still does (B-CI-37). *(S)*
> Why here: moving amicus to OpenCode 2 is a re-platform, not a version step, and it waits on its
> own triggers (issue 364, step 3). Until then amicus stays on 1.x, so it has to keep working on a
> machine where OpenCode 2 is installed beside it.

## v4.24 — "A council that looks things up, and shows where it looked" *(web search by default for task councils, sources per seat, a chair that reads the judges, and a search key of your own — issues 375, 376, 378, 379 and the first half of 377)* — ✅ SHIPPED v4.24.0, 2026-12-28
**Benefit:** a council asked to work something out can find current pages by itself, you can check which of them it
really opened, and a warning the judges agree on reaches the final answer.

- **★ Task councils search the web by default, through Parallel, with no key** — a run says so in one notice;
  `"webSearch": "off"` turns it off, and a run whose models are all local does not search by default. *(M)*
- **★ The report shows the sources each seat opened** — its searches, the pages that opened or failed, and every address it
  cites, marked as opened, not opened, seen elsewhere or not seen; the judges and the chair get the same summary. *(M)*
- **★ The chair reads what the judges wrote** — their notes and the reasons for re-votes, not only the votes, and a task
  chair's RESIDUAL RISK also covers caveats nobody resolved. *(M)*
- **Your own Parallel key** — `amicus key parallel <key>` tests it for free and saves it; a run whose searches were
  refused for too many requests says so, and `amicus doctor` shows the search service in use. *(M)*
- **Keys are masked in more places** — every key amicus holds, by its value, in the errors and log lines it prints and
  saves. *(S)*
> Why here: seats were told to check facts and had no way to find a page, so they guessed addresses. Search fixes that only
> if a reader can see what was opened, and if the judges' doubts about it reach the answer.

## v4.25 — "A page that will not open gets read anyway" *(a page reader for council seats, through Parallel and Firecrawl — the second half of issue 377)* — ✅ SHIPPED v4.25.0, 2026-12-29
**Benefit:** a council can use PDFs and the many sites that refuse automated visitors, and the report says who read each page.

- **★ Pages a seat cannot open are read by an outside service** — a page that fails, comes back nearly empty or is a PDF goes
  to Parallel or Firecrawl, each backing up the other, with no key; `"pageReader": "off"` turns it off, and an address with
  a password or a secret amicus recognizes, or a private one, is not sent. *(L)*
- **The report names the service that read each page** — with one note per run, also when a service refused or the page
  reader did not run. *(M)*
- **Your own Firecrawl key** — `amicus key firecrawl <key>` tests it for free and saves it; `amicus doctor` shows the services
  in use. *(S)*
> Why here: v4.24 let seats find pages, and many of the pages they found did not open: official sites answered with a refusal,
> and a PDF arrived as unreadable data. The page reader sends out an address, never the page's text or your prompt.

## v4.26 — "What a council taught you stays yours" *(one page of shipped model notes, the user's own kept apart, and facts from each run — issue 380)* — ✅ SHIPPED v4.26.0, 2026-12-29
**Benefit:** what you learn about a model on your councils is kept from one upgrade to the next, and each run says what is
worth adding.

- **★ Your model notes are a file of your own** — an install used to leave any notes file it found alone, and so never delivered
  new shipped notes; now it moves your text word for word to `model-notes.md` in the config folder and replaces the shipped
  page, which is one page of measured facts. Plugin-only installs copy nothing. *(M)*
- **★ A finished run lists facts about its seats** — a lost seat, a second attempt, an answer that was not in the required
  form, refused searches, and, when it had a tool to open pages, cited pages it did not
  open; your agent may offer a note and writes it only after you agree. *(M)*
- **Task councils have a record of their own** — `amicus council stats` shows it under its own heading, and nothing in it
  counts toward reliability. *(S)*
> Why here: a test came first. Twelve separate runs planned the same three councils, half with the notes and half without,
> and the notes prevented known mistakes in one of the three. So the notes are kept short, and the wider plan (looking notes
> up by model, notes inside the council result) was not built.

## Backlog (tracked, not scheduled)

### Enterprise-readiness *(unscheduled — gated on funding / cofounder)*
*Moved here from a numbered `v5.0` heading, 2026-08-05. Content unchanged; only its status. It was
never a rev — it is a distinct product and go-to-market motion (SOC2, SLAs, sales, support), and per
the chair's hard-question #5 a solo dev can't credibly ship or support it alone. These items cluster
because they share one prerequisite that does not exist yet: **an org buyer, and the org to support
them.** Revisit as a funded track; it earns a version number when that track is real.*
- Secret-store backends + env-var-only mode (A3); org allowlists/blocklists, per-team cost ceilings, read-only enforcement (A6); RBAC
- Audit & compliance: reproducibility manifests + replay (B11), seed/temp/version pinning (A7), spend export to SIEM/warehouse (A10), `/health` + metrics + structured logging (A8)
- Team config `.amicusrc` (A9); spend **governance** (per-team caps/enforcement) — the governance half of A4
- Learning loops that need scale anyway: reliability-aware seat selection (B4), calibration benchmarks (B5), decision-outcome feedback (B10), adaptive strategy planner (B8), evidence provenance (B6)
- README + docs update: deployment/admin documentation for the above, in `README.md` and `docs/`
> ⚠️ **B4 (reliability-aware seat selection) now overlaps live backlog work.** `GOA-1` (auto-bench
> query-aware seat selection, filed 2026-08-05 in `BACKLOG.md`) blends the street-cred ledger into
> seat choice — that is B4's core idea arriving as a single-user feature rather than an enterprise
> learning loop. Reconcile before either is scoped; do not build both.
>
> **Resolved 2026-09-28 (D-07):** the GoA family (GOA-1 through GOA-8) is parked: not built
> (beyond GOA-7's shipped ledger prerequisite). Its design is preserved in the GoA paper-review
> adoption notes (the 2026-08-05 plan doc titled "GoA paper review — adoption notes & design
> inputs (GOA-1…GOA-8)"), cited by path from each of the nine closed GOA rows in `BACKLOG.md`
> (GOA-3a/3b, GOA-4a/4b/4c, GOA-5, GOA-6, GOA-7, GOA-8). The notes belong to no release, so they
> are not pruned at a release cut while the family stays parked. GOA-1 and GOA-2 have no
> `BACKLOG.md` row: their original entries are in `BACKLOG-ARCHIVE.md`. B4 itself is untouched — the
> reconciliation above still applies if B4 is ever scoped.

### Composition / chained waves (F6) *(unscheduled — dropped from v4.7, 2026-08-05)*
`--input-from <id>` / `--prompt-file -` pipe + per-source digests *(M)*, bringing the `{{input}}`
template variable and the `critique`/`refine` built-ins.

*Not cancelled — waiting on a use case that asks for it.* The reasoning, recorded so it is not
re-argued from scratch: **the chaining already happens, performed by the orchestrating agent.** When
a council needs to critique a previous council's output, Claude reads run A's verdict and composes
run B's prompt — adapting the handoff, dropping what is irrelevant, reframing what matters. A fixed
`--input-from` digest is *less* flexible than that for interactive use. The feature's real
beneficiary is **headless/CI chaining, where no orchestrator is in the loop** — and the one headless
consumer today (the Council Review GitHub Action) runs a single review per PR, not a chain.

**Revisit when:** a headless or scheduled workflow genuinely needs to chain councils without an
agent driving it, or the `critique`/`refine` built-ins are wanted on their own — those are a much
smaller slice than the chaining machinery and could ship independently of F6.

⚠️ **Its hard gate is already satisfied:** KNOWN_VARIABLES single-sourcing landed in v4.9 W1
(2026-08-25) — `src/template/render.js` now derives both validation and rendering from
`KNOWN_VARIABLES`, drift-tested, so `{{input}}` no longer waits on it. See `BACKLOG.md`
*Next-rev hard gates* (ticked).

### GUI power ergonomics (F10) *(unscheduled — dropped from v4.7, 2026-08-05)*
Focus-follows-fold hotkey, distinguishable window titles, tiling presets *(S each)*.

Dropped on an owner usage finding, recorded here because it should inform every future GUI decision:
**the Council Workspace is used as an instrument panel — live status while a council runs, plus
quantitative stats — and never to read council output.** All three F10 items are reading/working
ergonomics for a surface that is not used that way; "distinguishable window titles" and "tiling
presets" both presuppose multi-window reading sessions that do not happen.

**Consequence beyond F10:** GUI work should be judged on *live-status fidelity* and *stat accuracy*
first. The prose-panel and blind-masking nits (RN-2, RN-5, the `T19-*`/`T20-*` family in
`BACKLOG.md`) sit on the unused half of the surface and should rank accordingly.

### Other tracked items
- **`--dry-run` / cost & route preview** across start/fanout/council — E2/C7/F4 *(M)* — "know the cost/route before you commit"; useful, not essential to the near-term line.
- **F7** — Parallel council panels + super-chair (opt-in `--panels N` high-assurance; niche).
- **E7** — Prompt dedup cache (exact-dup, opt-in, excludes council/fanout) — minor cost optimization.
- **E6** — Cost-per-quality metric (withdrawn in debate; revisit if street-cred stabilizes).
- **`amicus key --local` picker** *(S)* — a default local-provider picker so `amicus key` sets/clears a bearer without naming the provider id: auto-select (and announce) when exactly one local provider is configured, a numbered prompt when several, and a hard error under `--json`/non-interactive rather than guessing a secret's destination. Register `--local` as a boolean flag. Deferred out of v4.2.1 as feature material (a new CLI surface, not a patch fix).
- ~~**Headless no-output fast-fail backstop** *(M)*~~ — **SHIPPED** (#99; the live default is **300 s**, not the ~120 s proposed here, and a Stage-1 retry doubles it to 600 s). Fail a headless run fast (env-tunable `AMICUS_NO_OUTPUT_BACKSTOP_MS`) when a misconfigured local model produces zero output, reasoning, and tool-calls, instead of polling to the request/overall timeout. Disarms permanently on the first token/reasoning/tool_use, so a legit slow cold-prefill local model (30–90s is normal) is never affected. (Was deferred out of v4.2.1 as new runtime behavior; it landed later.)

## What changed vs. the council's flat top-10
- Split the flat list into a **benefit-themed 4.x point-release line** (v4.0 → v4.2 → v4.3 → v4.4 → v4.5).
- **v4.1 inserted post-design (2026-07-19):** skill-on-engine fast path + headless debate mode,
  between the engine (v4.0) and local providers (v4.2). Spec: `docs/superpowers/specs/2026-07-19-v4.0-headless-council-engine-design.md`.
- **Local providers stays near-term** (v4.2) — a broad cost/privacy benefit, not enterprise.
- **Observability arc split:** v4.3 = the data layer + terminal surface + resilience + spend (ships first); **v4.4 = the Electron Council Workspace (B9)** as a GUI on that data.
- **`--dry-run` cost preview → backlog** (was in the observability rev).
- **Enterprise/governance/audit/compliance/learning-loops → v5.0**, reframed as the deliberate *major-version venture* gated on funding. **Superseded 2026-08-05:** moved out of the rev pipeline entirely, into *Backlog (tracked, not scheduled)*. A reserved version number read as a commitment; it isn't one.
- The **cheap trust fixes** (envelope, injection fencing, fold nonce) pulled into **v4.0** because the engine needs them to be trustworthy in automation.
- **Docs are part of the rev (2026-07-20):** every rev from v4.1 onward closes with a **README + docs update** line item, so each release ships its own documentation rather than deferring it.
