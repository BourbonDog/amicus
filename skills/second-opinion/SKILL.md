---
name: second-opinion
description: >
  A structured, multi-model "council" that either REVIEWS material against criteria or
  DOES the open-ended work asked for, turning either into decisions. Models work
  independently, then anonymously rank and adjudicate each other's output; a non-Claude
  "chair" synthesizes the verdict or answer — Claude orchestrates, never synthesizes.
  Trigger on "second opinion", "multi-model review", "council review", "have other models
  review/critique/evaluate this", "cross-check this against the research",
  "red-team/stress-test this doc", "what would other models conclude about this", or any
  request to have external models review material and turn it into accept/deny decisions —
  even without the word "sidecar". Also TASK mode: "have the council work this out", or
  any request for several models to independently produce an analysis, answer, or artifact
  and reconcile them. NOT for quick or exploratory single-model chats — "ask
  Gemini…", brainstorming, or forking a chat with another model — use the sidecar
  skill instead.
---

# Second Opinion (LLM Council)

Independent, multi-model work — either a review of material the user provides or the work itself — turned into decisions. Any single model — including the one running this conversation — has consistent blind spots. Routing the same brief through models from *different* families surfaces disagreements, missed issues, and overstated claims that one model alone won't catch.

Four principles govern this skill:

1. **Secondary tool.** By the time this skill runs, Claude has already given its opinion in the main conversation. The skill exists to bring in *independent outside* views — it does not replace or re-run Claude's upstream analysis.
2. **The council is the non-Claude bench by default.** Council members are models from families other than the orchestrator (Gemini, DeepSeek, GPT, etc.). Claude is not a first-opinion council member unless the optional "Claude in the council" toggle is on — and even then it is judged but does not vote or chair.
3. **Claude orchestrates; Claude does not synthesize the verdict.** Claude preps material, recommends the council, drives the run, presents accept/deny decisions, and applies them. A designated non-Claude chair model synthesizes the final verdict. Claude's role ends at presenting it.
4. **The subject of cross-review is the other reviews, not the artifact again.** In the peer cross-review stage, models critique and rank *each other's reviews* — not re-review the original artifact (the judges are shown the material so they can check a finding against it, but they do not review it afresh; in task mode: each other's *responses*; the subject is never the briefing again). This is the mechanism that surfaces reviewer blind spots and inflated confidence.

**Two intents, one machine (v4.9).** The council runs in one of two intents, and choosing between
them is a Stage-0 decision, not a wording preference:

- **Review (default).** The user supplies material and the bench reviews it against criteria. Seats
  raise findings; judges rank how accurate each review was; the chair closes
  `VERDICT: Ship it | Fix these first | Fundamental rethink`.
- **Task** (`--intent task`). The user asks for work to be DONE, and the bench does it — each seat
  independently produces the analysis, answer, or artifact the briefing requests, plus the
  load-bearing claims it rests on. Judges rank the responses by *how well each did the work* and
  adjudicate those claims; the chair synthesizes an ANSWER across them and closes
  `ANSWER: Converged | Split | Insufficient`.

Everything else is shared: same seats, same anonymized bundle, same tier machinery (though a tier
means peer *concurrence* on a task run, not peer verification of a defect), same commands, same
artifacts under the same filenames (a seat's deliverable still lands in `review-<seat>.md`). Task
mode is not a lesser mode or a fallback — see *Key mechanics → §5.5*.

**The engine runs the mechanics (v4.1).** Stages 1–3 and the deterministic Stage-5 artifacts are
ONE `amicus council run` call: the engine composes every model-facing briefing, runs the review
wave, validates and repairs findings blocks, anonymizes into the judge bundle, runs the
cross-review wave, optionally runs the rebuttal round, tallies (appending the reliability
ledger once), chairs, and writes `verdict.json` + `report.html`. Claude owns the human stages —
**Stage 0** (intake and briefing), **Stage 4** (tiered decisions), **Stage 5** (apply and present),
**Stage 6** (lessons). The hand-orchestrated mechanics still exist, in
**`MANUAL-ORCHESTRATION.md`** next to this file, as the documented fallback.

What a run taught goes into the user's own notes file, `model-notes.md`, with the user's approval (Stage 6), so the skill gets better at driving each model over time.

**Before launching any model, READ the model notes.** They are in two files:

- **The shipped page**, `MODEL-NOTES.md` next to this file: one page of what was measured about named models on councils. Amicus replaces it on every install and upgrade, so never edit it.
- **The user's own notes**, `model-notes.md` in the amicus config folder, if it exists, and any `model-notes-2.md` (then `-3`, and so on) beside it, where an install put another edited copy. If one of the user's own files starts with the line that says amicus replaces it, that line is left over from the copy and does not apply there. A council result gives the path as `notesFile`. Without one, use the folder on the "Config directory" line of `amicus doctor`, or `~/.config/amicus/` when there is no shell. If you cannot read that folder, say so before launch and go on. Only when this skill runs from a plugin folder and `model-notes.md` does not exist, tell the user: an older plugin version may have kept their notes in its own `skills/second-opinion/MODEL-NOTES.md`; if that folder is still there, copy them to `model-notes.md`.

This skill's own instructions win over any general rule in the notes. Where two notes on the same model ID contradict each other about the same kind of run, the later date wins, and an undated one loses to a dated one. Otherwise both count. If the file is long, search it for the models you are considering instead of reading it from the top. A note counts only for the model ID it names; a leading `openrouter/` is the route, not part of the ID. An alias can move to another model: `amicus aliases` (`amicus_guide` when there is no shell) shows what each one resolves to on this machine. A briefing sentence from the page or from an approved note may go into a briefing; what the notes say about a model never does.

**Transport rule — CLI not on PATH:** every command below assumes the `amicus` CLI. If `amicus` is not on PATH (typical for **plugin-only installs**), run the identical commands as `npx -y amicus@latest <args>` (e.g. `npx -y amicus@latest council run --prompt-file <path> --models "m1,m2,m3" --json`), or use the equivalent MCP tools (`amicus_council_run`, `amicus_wait`, `amicus_status`, `amicus_verdict`, `amicus_council_stats`, plus `amicus_fanout` / `amicus_start` / `amicus_read` for the manual fallback) — council briefings are always self-contained, so either path can run a council. A review inside a git repository makes the same copy on both transports by default: the files git tracks, read-only for the seats (`--no-tree` on the CLI and `tree: "none"` over MCP turn it off; the default copy sends more of the repository to the model providers than the briefing alone). The two differ in two ways. Over MCP the copy is made only when the repository's top folder is at or below a folder the MCP client opened, a folder `AMICUS_PROJECT_ROOTS` lists, the project folder, or the system temp folder. The project folder counts only when it lies at or below one of those, `AMICUS_PROJECT_DIR` or the folder the server was started in. None of the folders named here counts when it is or holds your home folder. A `treeRef` copy is made only from an ordinary repository, one whose `.git` is a real folder at its top with no shared, redirected or linked git data: a linked worktree, a submodule checkout and a clone that shares another repository's objects are refused (use `tree: "working"` there). So when the project is a subfolder of the repository, an MCP-started review gets no copy unless the repository's top folder is itself opened in the client or listed in `AMICUS_PROJECT_ROOTS`: the default copy is skipped, the run goes ahead on the briefing alone and the `tree` field of `amicus_status` and `amicus_wait` reads `skipped` with the reason and its remedy (the CLI from the same folder does make the copy). A typed `tree: "working"` or `treeRef` ends the run with status `error` instead. `agent` is refused on a review run (task runs only). And a prepared folder (`--tree-from`) is CLI-only.

## When to use

- The user provides documents, artifacts, or links **and** an analysis request **and** criteria, and wants other models to weigh in independently.
- They want a fact-check, critique, research-backed evaluation, red-team, or "what would another model conclude about this?"
- They need actionable decisions (accept / defer / deny) on the material, not just a summary of findings.
- **Task mode:** the ask is open-ended work — produce the analysis, the answer, the artifact — and they want several independent models to do it and the disagreements reconciled rather than one model's draft. Run it with `--intent task`; §5.5 has the mechanics.
- A thorough **single-model** pass is wanted — scales down gracefully; the boundary vs the `sidecar` skill is **intent** (structured, criteria-bound work reconciled into decisions), not model count.

## When NOT to use

- The user just wants a **quick or exploratory** take from a model, to chat/brainstorm, or to "ask \<model\> X" — that is the **sidecar** skill, not this. The boundary is intent and criteria, not model count: a thorough single-model review still belongs here.
- The user wants *you* (Claude) to do the analysis directly with no external models, or the task is trivial.
- The request is to spawn or fork a conversation with another model — again, `sidecar`.

---

## The council flow

**Stage 0 (Claude + user)** → **ONE `amicus council run`** (Stages 1–3 plus the deterministic
Stage-5 artifacts, all inside the engine) → **Stage 4 (Claude + user)** → **Stage 5 (Claude)** →
**Stage 6 (Claude + user)**.

Track those five steps as todos. Everything before and after the engine call is
human-in-the-loop; the engine call itself is one background command you do not poll.

### Stage 0 — Intake & prep

**Settle the intent first — it changes what the inputs are.** Ask which the user wants only when
the ask is genuinely ambiguous; usually it is plain. Review when there is a *thing* and the ask is a
judgment on it ("is this right", "what did I miss", "red-team this"). Task when the deliverable does
not exist yet and the ask is to produce it ("work out X", "draft the plan", "analyze this market").
An ask that supplies material but wants new work built *from* it ("take these notes and write the
strategy") is a TASK — the material is input, not the subject. State the intent in the run-shape
disclosure below so the user can correct you before any spend.

Then confirm the three inputs before doing anything else — **review:** **source material**, **the analysis** (the thing to be reviewed), and **the criteria** (what quality/correctness means for this material); **task:** **the brief** (the work to be done, stated precisely enough that two models can do it without asking), any **material** it should draw on, and **the criteria** (what a good answer must do — scope, depth, form, what counts as evidence). Ask only for what is missing; don't re-ask for what is already provided.

**Establish the run folder first:** `output/<stem>-council/` (or `./second-opinion/<stem>-council/`
if no `output/` directory exists). If that folder already holds a `run.json` or a `verdict.json` —
an earlier council on the same stem (a manual-orchestration run leaves a `verdict.json` but no
`run.json`) — take the next free numbered sibling instead (`output/<stem>-council-2/`, then `-3/`,
…; free means it does not exist, or holds neither a `run.json` nor a `verdict.json`): `council run`
refuses a folder that holds another run's `run.json`, and the earlier run's folder stays exactly as
it is — never move or delete it. Create the folder now — it is both your working directory and the
engine's `--out-dir`, so every briefing, leg, and artifact for this run lands in one place. Use its
absolute path in all path arguments.

**Prepare material for council models:**
- Large, linked, or heavily marked-up sources → extract clean text to a small, clearly-named file
  in the run folder (briefing hygiene: token cost and model focus), then put what the council
  needs to see into the briefing itself. A review seat cannot open a file the briefing only names,
  unless the run gives it a copy of the repository (next).
- Small, clean text → feed inline in the briefing.

**Author ONE briefing file: `<run-folder>/briefing.md`.** This is the only briefing Claude
writes, and it carries only the *request* — the review request, or in task mode the work request:

- the material — **inline in the briefing**. A review seat sees the briefing and nothing else
  unless the run grants tools (`--tools`, or a run started with `--tree`, which gives
  seats a read-only copy of the repository; a review inside a git repository does this by
  default with the files git tracks only, whether the CLI or the MCP tool starts it, unless the copy
  is skipped (see the Transport rule)), so a path to a file is not
  material, and a file the user has not `git add`ed is not in a default copy. When
  a claim must rest on something the briefing does not include, seats are asked to mark that
  finding `unchecked`, and it lands in the Unchecked tier instead of being confirmed;
- the analysis request (task mode: the brief — what to produce, and in what form);
- the criteria;
- any material-specific cautions ("the appendix is out of scope", "treat the numbers as given");
- when the seats read files: the briefing sentence from the shipped page ("This is your only turn. …"), at the
  top of `briefing.md`, before the material: a judge sees the briefing as material, and this must not be
  the last line it reads. On a task run write "answer" where it says "review".

**Task mode: write the brief, not the answer.** The seats execute this file. Do not sketch the
conclusion, pre-select an approach, or attach your own draft — every one of those collapses the
independence the bench exists for, and unlike a leaked review contract the engine cannot detect it.
State the goal, the constraints, the audience and the form; leave the work to the bench.

**Do not restate output contracts in `briefing.md`.** The anti-sycophancy clause, the findings-JSON
schema, the judge tasks, the no-tools preambles, the chair packet and the verdict-scale addendum
are all the engine's (`briefings.js` templates) — duplicated contracts drift and the engine's copy
wins anyway. Keep `briefing.md` (it is run provenance, not a temp file); the engine derives its
composed `briefing-stage1.md` from it.

**Temporal context.** State the artifact's temporal context when it matters (resumes, dated plans,
anything with start/end dates or "present" ranges) — but you no longer inject the current date by
hand: **the engine stamps** `Today's date is YYYY-MM-DD.` onto every model-facing briefing it
composes, which is what kills the false "future-dated" blocker class headless models used to raise.

**Pick the council.** Default: **3 models from different families (non-Claude)**. Recommend them ranked by fit, consulting both the reviewer-reliability data from `amicus council stats` (the authoritative quantitative source — runs, avg peers-only street-cred, confirm-rate, fact-error rate) and what the shipped page and the user's own notes say about the exact model IDs. State the estimated cost. The estimate is the budget gate's pre-flight figure (per-$/Mtok pricing from the cached catalog; direct-provider legs without catalog pricing are disclosed as "cost unknown"). State it as an estimate, not a guarantee.

**Pick the chair — it must NOT be a bench seat.** The engine refuses a chair that also reviews
(`chair '<m>' is a bench seat — the chair must not review`), so recommend a strong reasoner from
*outside* `--models`; the engine's own default is `deepseek`. Never put `claude` in `--models` or
`--chair` — it is a **reserved seat name** for the Claude-in-the-council review (§5.4), and on a
`--claude-review` run the engine rejects both outright. The engine needs at least **2 bench
seats**; a 1-model run is the scale-down path below, not an engine run.

**Free council (zero-cost bench, paid chair).** If the user asks for a "free council" /
"zero-cost council", read `councils.free` from `~/.config/amicus/config.json` and launch with
`--council free` instead of `--models`. Free-tier handling:
- Bench cost ≈ \$0 — skip the paid-run cost framing for the reviewer legs (the budget gate is a
  no-op at zero price). **The chair is not free — do not pick a free model as chair.**
  `--council free` resolves the bench live from the catalog (`suggestFreeCouncil`, capped at 3
  seats, one `:free` model per vendor), so which vendors land in the bench isn't known until
  launch; naming a free model as chair risks colliding with it and tripping the engine's
  bench-seat guard (`chair '<m>' is a bench seat — the chair must not review`, pre-flight, exit 1
  before any spend). Leave `--chair` unset — it defaults to `deepseek`, which resolves to the
  **paid** `deepseek-v4-pro` route (a different model from any `deepseek:free` bench pick) — or
  name another non-bench paid model the user prefers. Either way, **disclose the chair as a small
  paid cost** even though the bench is \$0; state the estimate.
- No reliability history: free models start with no `amicus council stats` record and the shipped
  notes name none of them, so don't rank the bench on street-cred; state lower confidence for the reviewers.
- Weak structured output: small free models are less reliable at the strict findings JSON; the
  engine's bounded repair loop absorbs this and marks the seat's `conformance` accordingly.
- Throttled/truncated legs: a mid-stream 429 can yield a leg the engine records as degraded rather
  than clean — read `run.json` and disclose it rather than presenting the run as full-strength.
- Prerequisite: free models require enabling data-sharing in OpenRouter privacy settings
  (openrouter.ai/settings/privacy) or legs 404 at run time — catalog validation cannot catch this.
  State this up front.

**Engine preflight probe — run this before disclosing the run shape.** The fast path needs
`amicus council run`: CLI ≥ 4.1 for `--debate` / `--claude-review`, ≥ 4.0 for a plain run.

- **Shell contexts:** run `amicus --version`.
- **Cowork / no-Bash contexts:** confirm the `amicus_council_run` MCP tool is present.
- **Too old or missing →** run the identical command as `npx -y amicus@latest council run …`
  (npx always resolves the current engine — which is exactly why the version probe is mandatory
  rather than optional: a stale global install and a fresh npx cache can disagree).
- **npx unavailable too →** fall back to **`MANUAL-ORCHESTRATION.md`** and say so before launching.

**Present the optional council elements (all default OFF — explicit opt-in only).** After the
bench and chair are picked and before asking for launch confirmation, present this menu once
(adjust the run-shape numbers to the actual bench):

> Optional council elements — all OFF unless you name them. Reply with any you want (e.g. "1 and 3", "critic + debate mode", or "none"). Note the chair's **verdict scale is now standard** — the engine always makes the chair close with `VERDICT: Ship it | Fix these first | Fundamental rethink` plus its hard questions, so it is no longer something to opt into (a task run closes on the ANSWER twin instead — `Converged | Split | Insufficient`):
>
> 1. **Critic seat** (`--critic <model>`) — one reviewer, which must be one of the bench seats, swaps to an adversarial brief (adversarial pass, edge-case hunt, consistency check, executability test). Same review count. Trade-off: that reviewer can recognize its own review during cross-review (disclosed in the report).
> 2. **Expert lenses** (`--lenses s1,s2,s3`) — each reviewer gets a distinct expert perspective; you pick the panel domain (business, technical, customer, financial, custom), one lens per seat. Trade-offs: weakens cross-review anonymity (disclosed) and the run is **not** recorded to the reliability ledger.
> 3. **Debate mode** (`--debate`) — after cross-review, Contested and Disputed findings go back to their raisers to defend, amend, or withdraw, and the disputing judges re-vote before the final tally. Adds 1–2 short waves (up to ~2N extra calls, ~+5 min).
> 4. **Claude in the council** (`--claude-review`) — **review runs only.** I add my own fresh review to the bundle so the bench can rank and adjudicate it; I'm judged but do not vote or chair, so the verdict stays independent. +1 review in the bundle, no extra council calls.

Rules for this menu:

- **On a task run, offer 1–3 only.** `--claude-review` enters a *review* as review N+1 and has no
  task-mode meaning; the engine rejects the pair pre-flight, exit 1 before any spend. Don't offer
  it and then have the launch fail.

- **Never enable an element the user did not explicitly name.** Silence, "no", or "none" = all off. Do not infer opt-in from the nature of the material ("this doc could use a critic…") — offer, don't decide.
- If elements were **pre-requested in the invoking command** (e.g. `/council … with a critic seat and debate mode`), confirm them back by name ("Critic seat and debate mode are ON per your request; the others are off") instead of re-asking.
- **The launch confirmation must enumerate the enabled elements by name** — an element not named in the confirmation is off. Restate its cost/shape impact there.
- **Critic seat and expert lenses are mutually exclusive** — the engine rejects both together, so pick one.
- Element *semantics* (what each brief actually asks for) live in **`SEAT-BRIEFS.md`** next to this file — read it when any of them is toggled on. The engine composes its own stricter-JSON variants of those templates; you do not paste them into `briefing.md`.

**When "Claude in the council" is ON**, author `<run-folder>/review-claude.md` before launching: a
**fresh** structured Stage-1 review of the artifact — prose plus a trailing fenced ` ```json ` block
`{"overall": "…", "findings": [{"id": 1, "severity": "blocker", "claim": "…", "location": "…",
"rationale": "…", "unchecked": "…"}]}` (`unchecked` optional) — not a formalization of anything said upstream. The engine pre-flight-validates
this file and fails the run *before any spend* if it is malformed, so a bad file costs nothing but a
relaunch. See §5.4.

**Disclose the run shape up front**, naming the intent and any enabled elements and their cost
impact — e.g.:

> This run uses 3 council models across 2 engine waves + 1 chair call (~7 model runs), ~7 min briefing-only, longer when the seats read a repository copy.

or, in task mode:

> **Task run** — the 3 models each produce the analysis independently, then rank and adjudicate each
> other's; the chair synthesizes one answer. 2 engine waves + 1 chair call (~7 model runs), ~10 min.

or, with elements enabled:

> This run uses 3 council models across 2 engine waves + 1 chair call, with **critic seat + debate mode ON** (~7 base runs + up to 6 rebuttal calls), ~15 min.

**Say what the seats can read, and what it costs in time.** Inside a git repository a review run
gives its seats a read-only copy of the files git tracks in the repository by default, whether the
CLI or the MCP tool starts it (new files not yet added to git are not in it; `--tree` on the CLI and
`tree: "working"` over MCP add them). Run `git rev-parse --show-toplevel` from the folder you will launch in.
If it succeeds and the run is a review, tell the user before launch: "In a git repository the run
gives each seat a temporary read-only copy of the files git tracks in the repository (`<top folder>`;
files not yet added to git are not in it, and secret and common credential files are left out), so the files the seats open are sent to the seat models' providers,
and the reviews that quote them go to the judges and the chair. The judges (the same models) and
the debate legs can also open files in the copy, with `read`, `glob` and `grep` only (never
`webfetch` or `websearch`), including files they did not open as seats, and what they open goes to
their providers; the chair cannot. It takes longer than a briefing-only run of about 7 minutes:
measured on one repository on Windows on 2026-12-10, two runs with debate whose judges read took 20
to 25 minutes. Reply 'briefing only' to turn the copy off, or 'judges without the copy' to keep it
for the seats only." If the run opts into
`webfetch` or `websearch`, add: "a seat can also put what it read into a web address or a search
query, which then reaches that web host or search provider." If it opts into `webfetch`, also give the
page reader sentences of the task-run disclosure below. If the run has fallback on
(`--fallback`, or `fallbacks.enabled` in the user's amicus configuration), add: "a judge replaced
after a rate-limit or overload failure may run on a provider no seat used, and it can open the copy
too." If the user answers
briefing only, add `--no-tree` to the launch command, or pass `tree: "none"` to `amicus_council_run`.
If the user answers judges without the copy, add `--no-tree-judges`, or pass `treeJudges: false`.
Over MCP you cannot know before launch whether the folder rule (see the Transport rule) allows the
copy: say the copy is made if the folder rule allows it, and that you will report what the `tree`
field says after launch. If you have no shell to run `git rev-parse`, give this disclosure whenever
the project may be a git repository.
If a review run is outside a repository, say "seats see the briefing only". A run with a
local `--tools` id (`read`, `grep`, `glob`, `bash`) gets no copy: its seats read the live project folder itself, so say
that instead; the 1-model path below (`--agent Plan`) reads the live folder the same way. Never add `--agent` (`agent`
over MCP) to a review run: it is refused. The launch confirmation must
name which of these applies. Never launch a review in a repository without having said this.

**On a task run, also say that the seats can search the web.** It is on by default, unless the user has
turned it off (and not for an all-local council by default). Tell the user before launch: "The seats
can search the web through Parallel (or Exa, if your settings pick it).
Their search queries, which can quote your briefing or files they read, go to that service (to
Parallel with a session id and the model's name). To turn it off, set `"webSearch": "off"` in
`~/.config/amicus/config.json`. When a page a seat opens fails, is nearly empty or is a PDF, its address goes to
Parallel or Firecrawl, which return the text. To turn that off, set `"pageReader": "off"` in the same file." A
review run has no search unless you pass `--tools websearch`.

Then **wait for confirmation**. Never launch without it.

**Scale-down is explicit — state which mode applies:**
- **1 model** → thorough single pass; cross-review and chair synthesis do not apply and Claude synthesizes directly. This is the one path that never touches the engine: a single solo `amicus start --no-ui --json --prompt-file <run-folder>/briefing.md --agent Plan --no-context --summary-length verbose`. The engine composes no briefing here, so write today's date into it yourself.
- **2 models** → a valid engine run, but the ranking is thin (one ranker per review); note this limitation.
- **3 models (default)** → full deep council with meaningful cross-review and tie-breaking.

The scale-down levels count **non-Claude judges**; `--claude-review` adds a judged review but not a judge, so it does not change these levels.

---

### The engine run — Stages 1–3 plus the Stage-5 artifacts

ONE call. The engine executes the Stage-1 wave (reviews, or in task mode the seats' deliverables),
the per-leg findings validation and bounded
repair loop, anonymization and run-global finding-id rewriting, the identical judge bundle and
cross-review wave, the optional rebuttal round, the tally (which appends the reliability ledger
**once** — never on a task run, see §5.5), the chair synthesis with the standard closing scale, and
the deterministic `verdict.json` + `report.html` — checkpointing `run.json` as it goes.

**Canonical launch (shell contexts):**

```
amicus council run --prompt-file <run-folder>/briefing.md \
  --models "<m1,m2,m3>" --chair <chair> --out-dir <run-folder> --json \
  [--intent task] \
  [--critic <m>] [--lenses s1,s2,s3] [--debate] \
  [--claude-review <run-folder>/review-claude.md] \
  [--max-cost <$> | --no-cost-gate] [--timeout <min>] [--gateway auto|direct|openrouter]
```

Always quote the `--models` list — unquoted, PowerShell splits on commas and the CLI receives one
mangled alias (instant arg-parse failure). For a free council, swap `--models "<m1,m2,m3>"` for
`--council free`. Run it in the background (`run_in_background: true`); you are notified on
completion — do not poll.

**Saved run configs (v4.5).** Every flag above this line can also come from a saved
[policy pack](../../docs/usage.md#policy-packs) — `--pack <name>` loads its bench/chair/critic/
lenses/options/template as defaults (an explicit flag still overrides it), the same on the
`amicus_council_run`/`amicus_fanout`/`amicus_start` MCP tools' `pack` param.

**Budget gate — one flag for the whole run.** By default the gate refuses any leg whose price
exceeds the per-$/Mtok threshold (the o3/o3-pro guard). To run an intentionally expensive model the
user asked for by name, pass `--no-cost-gate`; to raise only the total ceiling, pass
`--max-cost <$>`. Either flag is forwarded to **every internal launch** the engine makes — the
Stage-1 wave, the repair re-prompts, the Stage-2 judge wave, the debate legs, and the chair call —
so a single invocation replaces the old per-call pass-through footgun entirely.

**Cowork / no-Bash environments:** use the MCP tools instead. `amicus_council_run`
`{briefingFile, models|council, chair, intent?, critic?, lenses?, debate?, claudeReviewFile?, outDir,
maxCost?|noCostGate?, timeoutMinutes?, gateway?, tree?, treeRef?}` returns `{runId, runDir}` immediately.
`intent: 'task'` is the MCP twin of `--intent task`; omit it for a review run — absence IS review,
and passing `'review'` explicitly is accepted but never stored.
Preferred: call `amicus_wait` with the runId — one blocking call; re-call it while it returns
`timedOut: true`. Fallback: poll `amicus_status`, which shows stage progression. Then read the
run-folder artifacts with the host's file tools. Council JSON returned by the MCP tools arrives
wrapped in the `<untrusted_sidecar_output>` fence — parse the JSON from inside the fence; CLI
`--json` output remains unfenced.

**After launch over MCP, read what the seats could read.** `amicus_status` and `amicus_wait` return a
`tree` field whose `state` is `copied`, `skipped` (with a `reason`), `none` or `pending`. If it is `skipped`, tell the
user the reason before presenting any finding: the seats saw the briefing alone, so a finding that
rests on a file the briefing does not include should be treated as unchecked. If the run ended `error` with a tree reason (a `tree: "working"` or
`treeRef` copy that could not be made; the run's `reason` names why, and the `tree` field's `state` reads `none`), say so and offer the briefing-only run (`tree: "none"`). On
the CLI a skipped copy is printed as a Notice on stderr; read it the same way, except that a Notice saying the seats use
local tools on the live project folder (a local `--tools` id) means they read the live folder, not the
briefing alone. If a `copied` `tree` field carries `judgesSkipped`, or the CLI printed `Notice: judges could not be given
read access to the copy` or a `judges could not read the copy` line, tell the user the judges did not read the copy
(for part or all of the run) and why, before presenting any finding.

**When the run returns, read `run.json` and the exit code — never present a degraded run as
clean.** The engine owns degradation; you own disclosure and the user's choice:

- **0 — full run.** Proceed to Stage 4.
- **2 — degraded but usable.** Read `run.json` `stages[]` (which leg or stage died, and its error),
  `tally.json` (the `judged` flag), and `verdict.json` (`overallVerdict` is null when the chair
  never produced one). Name every dead leg and its error when presenting. Apply the standing
  disclosures: a run left with 2 surviving reviews is effectively a 2-model council (thin ranking —
  say so from here on); a failed chair means the report carries no chair verdict, so offer a solo
  re-chair via `MANUAL-ORCHESTRATION.md` or proceed report-only; debate degradations are summarized
  in `run.json`'s `debate` block. Then proceed to Stage 4 with what exists.
- **1 — nothing usable.** Quorum, cost ceiling, or validation failed and the error doc says which.
  Present it and offer: re-run (possibly with a smaller bench), a raised `--max-cost`, or the
  manual/single-pass fallback. A re-run takes the next free run folder (Stage 0's rule) whenever
  this one already holds a `run.json` or a `verdict.json`.
- **130 / 143 — aborted** (Ctrl-C or terminated). Offer a resume-as-a-new-run in the next free run
  folder (Stage 0's rule); the partial run folder stays on disk for inspection.

**If the engine itself is the thing misbehaving** — or you need a fully custom per-seat brief
beyond `--critic`/`--lenses`, or deliberate mid-stage inspection — switch to
**`MANUAL-ORCHESTRATION.md`** and tell the user you are doing so.

---

### Stage 4 — Tiered decisions (peer-validated)

Read **two** run-folder artifacts and join them on each finding's `id` (the run-global label,
e.g. `A1`): `tally.json` for the tier, the `basis` counts, the `adjudications` and any `debate`
decoration, and `tally-input.json` for the `claim` and `location` text. The claim lives **only**
in `tally-input.json` — `tally.json` findings carry `id, raiser, severity, tier, basis,
confidence, tierOverride, adjudications` and no claim — so every "show the claim" instruction
below needs both sides of the join.

Every finding already carries the **peer-confidence tier** the
engine's tally computed (see *Key mechanics → §5.2 Scoring*, and COUNCIL-DESIGN.md for the full
cascade): **Disputed** (strong peer pushback — `d ≥ 2` and `d > a`), **Confirmed** (≥ 2 peer
agreements, agrees dominate — or a lone corroborating peer with zero disputes), **Contested** (at
least one live dispute), **Singleton** (no peer engagement at all — zero agreements, zero
disputes). A fifth tier, **Unchecked**, holds findings the council could not check, and never one anybody disputed:
the raiser marked the finding `unchecked` (one sentence naming the thing it was not shown that would make the claim false if it turned out differently) and the mark was not lifted, or at
least one judge voted `unverifiable` and unverifiable votes are at least as many as agrees. A mark is lifted when at least two peers agree and the judges were given the whole material, not a cut one (`meta.judgeMaterial`); judges that read the copy of the repository do not lift it. A lifted finding is tiered by the ordinary rules, as if it had not been marked, and the note stays on it as the raiser's.
Disputed is decided first, so a marked finding that two peers dispute is still Disputed. A finding that would be Unchecked but for a dispute is Contested, never Confirmed.
Review judges are shown the material the seats reviewed (fenced, at the end of the bundle) and are told to check each finding against it; they vote `unverifiable` only when a claim depends on something they were not shown. On a run with a copy of the repository they can also open files in it (unless the run passed `--no-tree-judges`), and they vote `unverifiable` when they can check a claim neither there nor from the material, so such a run can show more Unchecked findings. A run whose seats saw only the
briefing may show fewer Confirmed findings than before, for claims that rest on code outside it. The run's
`coverage` record (access, tools, bytes shown) says what the council was shown; `--coverage <file>`
declares the size of the whole material.
`confidence: thin` cells `(0,0)/(1,0)/(0,1)` are override-eligible —
record any override in `tierOverride: {from, to, reason}` on that finding's decision entry. Present
the tiers in this order: Confirmed first (bulk decision), then Disputed and Contested and Singleton
individually in the judgment tier, and Unchecked findings individually too, with the raiser's
`unchecked` sentence beside each ("Could not check: …"); a Confirmed finding whose mark was lifted shows it as "Raiser's note (could not check at the time): …".

**Scale-down:** In a 1-model run there is no peer-confidence data, so present every finding individually for decision (no tiers). In a 2-model run the Confirmed tier rests on thin cross-review (one ranker per review, per Stage 0) — say so when presenting it.

**Debate mode:** the tiers come from the *final* (post-rebuttal) tally. A finding whose raiser
withdrew it in the rebuttal round (`findings[].debate.action === 'withdrawn'` in `tally.json`) is
**auto-recorded `denied` in `decisions.json` and never presented for a user decision** — just note
it as withdrawn when walking the tiers.

**Task mode:** the findings are the **load-bearing claims** each response rests on, not defects — so
a tier says how many peers CONCURRED with a claim, never that anyone verified it, and models
correlate on priors. Say so when presenting, exactly as the rendered report does. Decide them as
claims: `accepted` = the answer may rest on this, `denied` = it may not, and anything downstream of
it goes with it, `modified` = it holds only in a narrower form, and the narrowing is recorded. A
clean bench is a valid result here too — an answer whose reasoning is fully inline can declare no
adjudicable claims at all, in which case there is nothing to tier and Stage 4 is one decision:
does the chair's answer stand as written.

**Consensus tier — Confirmed findings** (≥ 2 peer agreements with agrees dominating — or a lone corroborating peer with zero disputes)

- Present the full list in one block: id, claim, severity, and which models raised / endorsed it.
- Offer one **bulk accept/deny decision** over the whole tier:

  > Accept all Confirmed findings? (or name any you want to skip)

- The user may accept the block, deny the block, or enumerate exceptions. Handle exceptions individually before moving on.

**Judgment tier — Disputed, Contested, Singleton, and Unchecked findings**

This is one tier with four sub-types presented separately. Present each finding individually. Handle the sub-types distinctly:

- **Disputed** (`d ≥ 2` and `d > a` — strong peer pushback, the finding itself may be wrong): For each finding show the claim, severity, which model raised it, which peers dispute it and why. Ask for a decision before proceeding to the next: **accept / deny / modify**.
- **Contested** (`d ≥ 1` with a meaningful split): For each finding show the claim and severity, which model raised it, who agreed, who disputed, and the one-line reasons from the adjudications. Ask for a decision before proceeding to the next: **accept / deny / modify**.
- **Singleton** (only the original raiser; all other judges were neutral or silent — `a === 0` and `d === 0`): For each finding show the claim and severity and that no other judge engaged with it. Name the sole raiser. Ask for a decision before proceeding to the next: **accept / deny / modify**.
- **Unchecked** (no dispute, and either the raiser marked it `unchecked` and two agreeing peers did not lift the mark, or `u ≥ 1` and `u ≥ a` — the council could not check the claim against what it was shown): For each finding show the claim and severity, the raiser's `unchecked` sentence, and any `unverifiable` votes. Say it is neither confirmed nor refuted, and check it yourself or ask the user to before deciding. Ask for a decision before proceeding to the next: **accept / deny / modify**. Debate mode does not reopen an Unchecked finding.

**Recording decisions.** Keep a running decision log throughout this stage — every finding's
outcome (accepted / denied / modified, with any modification noted) — and write it to
`<run-folder>/decisions.json` as a **JSON array**, one object per finding:
`{id, decision, applied?, duplicateOf?, tierOverride?}`. `id` is the run-global label id (e.g. `A1`);
`decision` is the Stage-4 outcome (accepted / denied / modified / deferred); `applied` (optional
bool) marks whether the accepted change was actually applied in Stage 5; `duplicateOf` (optional)
links to another finding's id; `tierOverride` (optional) carries any `{from, to, reason}` override.

Do not advance to Stage 5 until every finding has a recorded decision.

---

### Stage 5 — Outputs

**Editable source** (the artifact is a file you can write — `.md`, `.docx`, `.py`, any text format):
- Apply only the **accepted findings** from Stage 4.
- Write the result as `<stem>-reviewed.<ext>` **next to the original file** — same directory, same extension, `-reviewed` appended before the extension.
- Before writing, validate structural integrity: check that headings are balanced, code blocks close, front-matter is valid, etc. Fix any structural integrity issues **your edits introduce** — do not touch pre-existing issues in the original. Do not alter any content beyond the accepted findings.

**Fixed source** (the artifact is a link, PDF, or something you cannot directly edit):
- Do not attempt to produce a modified copy.
- Write a **standalone reviewed report** instead: the full decision log, the chair's verdict, and clear callouts of what should be changed and where — formatted so the user can apply the changes manually.

**Task mode** (there is no source to revise — the deliverable is the output):
- The deliverable is the **chair's synthesized answer**, constrained by the Stage-4 decisions:
  strike anything that rested on a `denied` claim, narrow anything a `modified` claim narrowed.
- Write it as `<run-folder>/answer.md` — or, when the brief asked for a specific artifact
  (a spec, a plan, a letter), as that artifact under the name the brief asked for, next to the
  material it drew on.
- **Never re-do the work yourself.** If the answer needs material the bench did not produce, say so
  and offer a re-run with a sharper brief in the next free run folder (Stage 0's rule); silently
  writing your own version is the failure this skill exists to prevent, and it is invisible to the
  user once the chair's prose is edited.

**Run-folder artifacts.** The engine already wrote the deterministic set (see *Output & naming*).
Two artifacts are yours:

- `verdict.json` — the engine wrote an **undecided** verdict; replace it with the decided one:

  ```
  amicus council verdict <run-folder>/tally.json --decisions <run-folder>/decisions.json -o <run-folder>/verdict.json --render
  ```

  a thin CLI wrapper over `buildVerdict(record, decisions)` + `writeVerdictAtomic`
  (`src/council/verdict.js`). `<run-folder>/tally.json` is the record the engine's tally wrote;
  `<run-folder>/decisions.json` is the Stage-4 array. It parses both, calls `buildVerdict`, and
  writes the schema-stamped machine-readable record via the same atomic tmp+rename convention the
  function always used. The chair's `overallVerdict` is **carried forward automatically** from the
  run folder — the engine's `verdict.json` first, else the closing `VERDICT:` line of
  `chair-output.md` — because those are its only two homes (`tally.json` and `run.json` carry no
  copy) and this command overwrites the first of them. A chair that produced no verdict stays
  `null`; nothing is ever invented.

  `--render` then refreshes `report.html` from the decided verdict — without
  it you would hand the user a stale, pre-decision page. In Cowork this is **two `amicus_verdict`
  calls, not one** (the tool is pure/stateless and writes nothing unless `render: true` *and*
  `outDir` are both given): first call it with `record` (parsed `tally.json`), `decisions`
  (parsed `decisions.json`), `outDir: <run-folder>` and `overallVerdict`. The tool copies
  `sources` and `coverage` from the `verdict.json` in `outDir`; leave it out and both are lost when
  you overwrite that file. Read `overallVerdict` from the engine's `<run-folder>/verdict.json`
  before you overwrite it (`null` when the chair produced none); for that one the MCP tool uses
  no run folder, not even `outDir`, so unlike the CLI it cannot carry it forward for you. With `render` omitted it returns the decided verdict as fenced JSON;
  write that JSON to `<run-folder>/verdict.json` yourself with the host's file tools, since the
  tool does not persist it. Then call it again with the same `record`/`decisions`/`overallVerdict` plus
  `render: true` and `outDir: <run-folder>` — this refreshes `<outDir>/report.html` on disk and
  returns the Markdown rendering for `report.md` below; it still does **not** write `verdict.json`.
- `report.md` — Claude-authored: the chair's synthesis (read verbatim from
  `<run-folder>/chair-output.md`, including its closing scale line at the top of the report —
  `VERDICT: Ship it | Fix these first | Fundamental rethink` on a review run,
  `ANSWER: Converged | Split | Insufficient` on a task run. Reproduce the line the chair actually
  wrote; never translate one scale into the other, and a run whose chair produced none says
  `VERDICT: none` / `ANSWER: none` rather than inventing a phrase) +
  the full Stage-4 decision log (one row per finding: `id` + claim + decision — the claim text
  comes from `tally-input.json`, joined on `id` exactly as in Stage 4, since `decisions.json`
  and `tally.json` both carry only the id) + a summary of what was applied (+ the "How Claude's
  review fared"
  readout when "Claude in the council" is on) + an **Optional elements** section whenever any
  element was ON: which elements ran; the "Withdrawn by raiser (debate mode)" list and re-vote
  verdict changes; and the standing disclosures — critic self-identification in cross-review
  (critic seat), weakened anonymity + non-comparable street-cred + no ledger entry (expert
  lenses) + a **run-stats table**: one row per model call — **stage**, **model, status,
  durationMs, and cost** read from `run.json` / `tally.json` `runStats`. Cost is
  `usage.cost.amount` (USD); mark it with its `usage.cost.source` — exact for `reported`, `~` for
  `estimated`, `?` for `unknown` — and never invent a figure. Add a **total cost** row from
  `run.json`'s `usage.cost`. Any entry with no run doc → `durationMs: null`, `usage: null`; never
  invent a value.
  - **Renderer:** the `--render` flag above already refreshed `<run-folder>/report.html` from the
    decided verdict — a **separate, deterministic** artifact, not report.md itself (explicit
    equivalent: `amicus council report <run-folder>/verdict.json --html > <run-folder>/report.html`).
    To assemble report.md, also run `amicus council report <run-folder>/verdict.json --md`
    (no redirect — read its stdout) and paste that Markdown into report.md as one section; reserve
    the rest of report.md's prose for the chair's synthesis and the decision log. Prefer the
    renderer's Markdown over hand-assembling the matrix by hand. **`report.html` is the default
    final artifact to hand the user** — a self-contained, shareable page carrying the adjudication
    matrix (finding × judge), the peers-only street-cred table, the findings-by-tier groupings
    (Disputed-first), the debate round when `--debate` was on, and the per-model + total cost.

The fast path retires the manual path's two hand-written artifacts: there is no
`crossreview-matrix.md` (the adjudication grid and street-cred table are rendered into
`report.html`/`report.md`) and no `verdict.md` (the chair's prose is `chair-output.md`, written by
the engine). Do not recreate them — `MANUAL-ORCHESTRATION.md` is where they still live.

Tell the user exactly which files were written and where, leading with `report.html`, **and present the verdict inline in chat** — the chair's overall assessment (verbatim or lightly trimmed), its closing `VERDICT:`/`ANSWER:` line, plus the tier counts (Confirmed/Disputed/Contested/Singleton, plus Unchecked when any) and what was applied. On a task run lead with the answer itself, not the process. Never hand over only file paths.

---

### Stage 6 — Capture lessons (compounding)

This stage updates the user's own notes, `model-notes.md` in the amicus config folder, to make future runs better. **Nothing is written until the user approves a specific diff.**

Write approved notes **only** to that file (`notesFile` in the result, else found as *Before launching any model* says), and create it if it is missing. If `notesFile` is not the file you read before launch, read it before you draft. If the user's file cannot be written, give the user the approved text and the path, and write it nowhere else. The same diff may also move an entry out of `model-notes-2.md` (or `-3`, and so on) into `model-notes.md`. **Never edit the shipped page** (`MODEL-NOTES.md` next to this file): the next install replaces it, so do not rely on a change there being kept.

**Start from the `lessons` list in `run.json`.** The engine puts there what it noticed about the models of this run, as `[{model, seat?, kind, text}]`. `amicus_status` and `amicus_wait` return the same list. A run that reached its verdict and has no `lessons` had nothing to note automatically; a run that ended earlier has no list either way. You can still propose a lesson of your own. Then look at the run yourself for:
- Failures, near-misses, and mitigations that worked (dead legs, empty responses, timeouts, briefing problems — all visible in `run.json`)
- Briefing wording that produced **richer or poorer** structured output than expected; per-model `conformance` (`clean` | `repaired` | `unstructured`, or `none` for a leg that produced nothing to check) is in `run.json` / `tally.json` `runStats`
- Chair or council model behavior worth noting

Draft new or updated entries for `model-notes.md` that capture what was learned. Give each one the full model ID (without a leading `openrouter/`), the date and the number of runs it rests on. Keep what will matter for the next choice of a seat, a chair or a briefing. If there is nothing worth keeping, say so and skip the rest of this stage.

**Ledger — already appended; do not touch it.** The engine's finalize tally appended one row per
(run × model × resolved executable) to the append-only `council-ledger.jsonl` under `getConfigDir()`
as part of the run — one row per model on an ordinary bench, and since v4.8 one row per executable
when an alias's seats resolved differently (expert-lens runs **and task runs** are deliberately
excluded — see §5.5). **In the fast path, never run `council tally` yourself.** The ledger is append-only, so a second tally over
the same run double-appends: that permanently doubles every affected model's `conformance` histogram
in `amicus council stats` and cannot be undone. (It does *not* skew the lifetime averages — a
duplicated set of rows has the same mean — and since v4.8 it no longer inflates `runs`/`low-N`
either, because a re-tally of the same input carries the same `meta.runId`. That last part needs
`meta.runId` to be a non-empty string: an empty or numeric one is not an identity, so each row
counts individually and a re-tally of that input still doubles `runs`. Engine-produced runs always
mint a real id; hand-assembled tally input may not.)
Everything you would have wanted from it (tiers, both street-cred numbers, `runStats`,
`tierCounts`) is already in `<run-folder>/tally.json`. Reliability numbers come from
`amicus council stats` (which aggregates the ledger): **do not copy them into the notes**.

**Compose the proposed diff of the user's notes.** Put all the updates into a single proposed diff (old → new for every changed section), with the full path of each file it changes. **Write the full diff to a file in the run folder** — `_tmp-proposed-model-notes-update.md` — so the user can open and review it before deciding. Presenting the diff as chat text alone is **not sufficient**: an approval dialog can hide the chat transcript, so the user may be asked to decide on a diff they never saw.

**Wait for explicit approval before writing anything.** Ask, with the diff file's path inside the approval prompt itself:

> Proposed update of your model notes written to `<run-folder>/_tmp-proposed-model-notes-update.md`. Open it to review. Approve this update of `<path of every file the diff changes>`? (yes / no / edit)

If the user approves, write the changes. If they say "edit", incorporate their corrections, rewrite the diff file, and re-present its path for approval before writing. Do not write any partial update — write only after the full diff is approved.

**Keep the notes tight.** Do not append new bullets when an existing entry covers the same ground — merge or reword instead. If a note has been superseded by a better mitigation, prune the old one. The goal is a compact, authoritative reference, not a changelog.

---

## Key mechanics

### §5.1 Anonymization

The engine assembles **one shared bundle** — every review relabeled with stable letter identifiers:
**Review A**, **Review B**, **Review C**, and so on — and keeps the label↔model map in orchestrator
memory and `run.json`, never in any judge-visible file. The judge legs run in a `_scratch/`
subdirectory of the run folder precisely so a wandering judge cannot read the de-anonymized
`review-<model>.md` files sitting next to it.

In a review run the bundle also ends with the material the seats reviewed (the run's briefing), fenced as reference text and capped at 300,000 characters (a longer briefing is cut at the last line break within 2,000 characters before the cap, else at the cap, and the last line inside the fence says how much was shown). The material is the briefing, which in the review workflow is the pull request's diff, written by the PR's author; text inside the fence can still try to steer a judge's votes or imitate the bundle's headings, and nothing but the fence and its lead-in stops that. Seats and task-mode judges have the same exposure.

The **identical** bundle goes to every judge. Because no judge can tell which review is its own, each model unknowingly ranks and adjudicates its own review — this is the anti-favoritism mechanism, not a bug. Self-bias washes out symmetrically across judges rather than systematically inflating any one model.

De-anonymization happens only when scoring and when rendering `report.html` / `report.md`. The map is never forwarded to any council model.

**When "Claude in the council" is on:** the `review-claude.md` you authored enters the **same**
bundle as one more labeled entry. Claude never judges (no judge leg is launched for it) and never
chairs; see §5.4.

---

### §5.2 Scoring

The engine's tally stage computes the two scoring signals and writes them to
`<run-folder>/tally.json`. Claude's job is to read them and to exercise judgment on
`thin`-confidence overrides.

**Street-cred** — computed two ways:
- **withSelf** = each model's mean rank position across **all** judges' `FINAL RANKING:` blocks (lower is better).
- **peersOnly** = mean rank excluding this row's own ranking of itself — **by seat, not by model,
  whenever seat ids are present** (v4.8): on a bench that seats one model twice, the twin's OTHER
  seat is a real peer and its ranking counts, so only the row's own seat is excluded. Without seat
  ids the engine falls back to excluding by alias, the pre-v4.8 behaviour.

Both are surfaced in `report.html` and `report.md`. The ledger and Stage-0 bench recommendations use **peersOnly** only.

**Per-finding peer-confidence tier** — assigned by the peers-only cascade (see COUNCIL-DESIGN.md §5.2 for the full table): **Disputed** → **Unchecked** → **Confirmed** → **Contested** → **Singleton**. The raiser's own adjudication is excluded from the cascade — **by seat, not by model, whenever seat ids are present** (v4.8): on a bench that seats one model twice, the twin's vote is a real peer vote and is now counted, and only the raising *seat's* own vote is dropped. Without seat ids on both the vote and the finding the engine falls back to excluding by alias, which is the pre-v4.8 behaviour. `confidence: thin` when total engaged peers `a + d ≤ 1` — cells `(0,0)`, `(1,0)`, `(0,1)`. **Claude may override a `thin` tier at the margins** before presenting Stage 4 — the override is recorded in `tierOverride: {from, to, reason}` and surfaced in `verdict.json`.

---

### §5.3 Chair selection & fallback

Claude **recommends a non-Claude chair** — typically the strongest reasoner available or the best
peers-only street-cred from `amicus council stats` — and the user confirms it before launch
(Stage 0). In the fast path the chair **must not be a bench seat**: the engine rejects
`--chair <m>` when `<m>` is in `--models`, because a chair that also reviewed would be synthesizing
over its own work. It still receives the full de-anonymized picture (all reviews with attribution,
all rankings, all adjudications, and what each judge wrote with its votes) in the chair packet.

**Fallback chain, run by the engine when the chair call fails:**

1. Retry the same chair once — transient provider failures are common.
2. Promote the best non-bench model from the reliability ledger (never the reserved `claude` seat).
3. Give up: the run finishes degraded (exit 2) with `overallVerdict: null` and no `chair-output.md`.

On (3), disclose it and offer either a solo re-chair via `MANUAL-ORCHESTRATION.md` or a report-only
outcome. **Claude chairing is a last resort that requires explicit disclosure** that the verdict is
no longer independent of the orchestrator — it is never automatic, and the engine will not do it.
Never silently degrade to Claude-chairs without informing the user.

---

### §5.4 Claude in the council (default off)

Enabling this element lets the bench judge Claude's own take, so you can see how it compares to the independent council.

**Asymmetric by design.** Claude is the orchestrator and holds the label↔model map, so it cannot judge blind. The rule is therefore **asymmetric**: Claude contributes a review to be judged by the council but does **not** vote or chair. Claude participates on the supply side only; the verdict remains independent of the orchestrator.

**Always fresh.** Claude performs a new structured review on the artifact — a fresh pass in the required findings format, not a formalization or summary of anything said earlier in the main conversation. Upstream feedback does not seed or constrain this review. The engine cannot verify freshness; this is a skill-side rule and it is on you.

**Mechanics.** Author `<run-folder>/review-claude.md` at Stage 0 and pass
`--claude-review <run-folder>/review-claude.md`. The engine validates it before any spend, enters
its findings as one more labeled review, sets `meta.claudeInCouncil: true`, adds `claude` to
`meta.models` (the street-cred universe), and records a `runStats` row with `durationMs: null` /
`usage: null` — nothing was launched, and the never-invent rule holds. On such a run `claude` is a
reserved seat name and the engine's pre-flight rejects it in `--models` or `--chair` (and therefore
in `--critic`, which must be a bench seat) with `council_claude_review_invalid`.

**"How Claude's review fared" readout.** Include in `report.md`:
- Claude's peers-only street-cred rank (`withSelf == peersOnly` for Claude, since it casts no rankings).
- The Disputed / Confirmed / Contested / Singleton split of Claude's findings (plus Unchecked when any) — how many of its claims the bench pushed back on, endorsed, disputed, ignored, or could not check.

**Integrity.** When Claude presents results — including the bench's assessment of its own review — it reports the verdict at face value. Claude does not defend, contextualize away, or re-litigate findings the bench disputed or ranked poorly. The point of the element is an honest external read on Claude's review; undermining that defeats the purpose.

---

### §5.5 Task mode (`--intent task`, default off)

The bench does the work instead of judging someone else's. Every stage still runs; what each stage
is *about* changes.

**What the seats are told.** Execute the briefing — "produce the analysis, answer, or artifact it
requests — you are not reviewing the briefing" — and close with the same trailing JSON block review
mode uses, carrying the **load-bearing claims** the deliverable rests on instead of defects found in
someone's work. The fenced JSON shape, the `blocker|major|minor|nit` enum and the required non-empty
`location` are unchanged; here `location` is the grounding discipline — the source, the computation,
or the literal word `assumption`. An empty claims list under a real answer is a valid result. Critic and lens seats
have task twins (argue against the easy answer *while doing the work*; do the work through one
expert perspective), so menu items 1–3 are all available.

**What the judges rank.** Review mode ranks how ACCURATE a critique was; there is no critique here,
so the axis is how well the asked-for work was DONE. Adjudication is unchanged — agree / dispute /
neutral / unverifiable, per claim.

**What the chair produces.** An ANSWER, not a verdict: adopt the strongest response, merge
complementary ones, or refuse the premise if the bench showed it unsound; state the consensus and
which way each disagreement went; close with a RESIDUAL RISK section: everything the answer still
depends on that was disputed, that a judge could not verify, or that was raised as a caveat or
weakest point and left unresolved, even one everyone agreed with. If a task chair writes "none" while
a claim could not be verified, the run says so in a note naming the claims. Then the final
line, alone — `ANSWER: Converged` (the bench substantially agrees and the synthesis is
well-supported), `ANSWER: Split` (material disagreement remains; the
synthesis states both positions and what would settle them), or `ANSWER: Insufficient` (the bench's
work cannot support an answer — missing information, an unsound premise, or too little usable
output; *which* is named in the synthesis, never on the ANSWER line).

**What the mode refuses.** `--claude-review` is rejected pre-flight, exit 1 before any spend — it
enters a REVIEW as review N+1 and has no task-mode meaning. There is no task twin, and that is the
point: Claude contributing its own deliverable would be doing the work the bench was convened for.

**What is not recorded.** A task run is kept out of the reliability ledger, for the reason
expert-lens runs are: cred earned doing work is not comparable with cred earned reviewing. So
the reliability numbers in `amicus council stats` never move on a task run, they stay a review-mode
signal (still the right basis for bench selection), and a task run's rankings must not be read as if
they fed them. The same command lists task runs in a table of their own: what each seat did, not how good it was.

**How it surfaces.** `intent: 'task'` is emit-when-task and rides `run.json`, the tally `meta` and
`verdict.json`; absence means review, and `'review'` is never materialized. That one key is what
makes `report.html`/`report.md` head their summary **Answer summary** rather than *Verdict summary*,
print the peer-concurrence caveat, and makes the Workspace fold read `ANSWER:`. If a task run's fold
or panels say *verdict*, the intent did not reach that artifact — report it, do not relabel it by
hand.

---

## Model-recommendation heuristics

Use these together with `amicus council stats` (the ledger — authoritative quantitative reliability data: runs, avg peers-only street-cred, confirm-rate, fact-error rate) and the model notes, both the shipped `MODEL-NOTES.md` and the user's own `model-notes.md`. A measured note about a model ID outweighs the general advice here:

- **Large or long material, broad coverage sweep** → favor a large-context model (e.g., Gemini) that won't truncate or degrade on the full source.
- **Reasoning-heavy critique, structured argument evaluation, citations** → favor a strong reasoner (e.g., DeepSeek, GPT, Opus) that will interrogate claims rather than accept them.
- **Code review** → favor a code-strong model (e.g., DeepSeek, GPT, Opus); general-purpose models often miss implementation-level issues.
- **Independence matters** → pick models from **different families**; two models from the same family produce correlated opinions and reduce the value of the cross-review.
- **Contrarian / red-team value** → when material is persuasive, consensus-prone, or high-stakes, turn on the critic seat (`--critic <model>`): that seat argues against the others and hunts for what they will miss. This is especially valuable when the default council is likely to agree.
- **Consult `amicus council stats`** — a model's historical confirm-rate and avg peers-only street-cred (from the ledger) are the best predictors of council value for a given run type.

Always **rank recommendations by fit**, state the trade-off for each option, and surface the estimated cost (an estimate, not a guarantee; unpriced legs disclosed as "cost unknown"). Never present a single option without explanation.

**Model naming for council members.** Name bench members by alias (`gemini`, `gpt`, `deepseek`, `opus`, …) or by full `provider/model` id — both work with `--models`. A bare canonical id (e.g. `anthropic/claude-opus-4-8`) is policy-routed **direct-first**: Amicus uses the user's direct provider key when one is configured, falling back to OpenRouter automatically. `openrouter/provider/model` is an explicit force-OpenRouter override — reach for it only when the user deliberately wants a specific member to run through OpenRouter (e.g. to use a free-tier variant), or for gateway-only vendors with no direct integration. A per-run `--gateway auto|direct|openrouter` overrides routing for the whole run if the user asks for it; leave it unset (`auto`) by default.

---

## Output & naming

- Run folder: `output/<stem>-council/` (or `./second-opinion/<stem>-council/` if no `output/` exists), or the next free numbered sibling (`<stem>-council-2/`, `-3/`, …) when that folder already holds an earlier run's `run.json` or `verdict.json` (Stage 0), passed to the engine as `--out-dir`. After a fast-path run it holds:
  - `briefing.md` — the Stage-0 request Claude authored — the review request, or in task mode the work brief (run provenance, not a temp file)
  - `review-claude.md` — Claude's own fresh review, only when "Claude in the council" is on
  - `run.json` — the engine's run manifest: stage log, wave ids, degradation, `runStats`, cost
  - `review-<seat>.md` ×N and `judge-<seat>.md` ×N — the engine legs' own text (a review whose
    findings list had to be sent again also ends with the list that is counted). `<seat>` is the bench
    seat's id, which **is** the model alias for any bench that names each alias once; seat one and
    seat two of a repeated alias write `…-<alias>-1.md` and `…-<alias>-2.md` instead of sharing
    one file. The names are intent-independent: on a task run `review-<seat>.md` holds that seat's
    **deliverable**, not a review
  - `briefing-stage1.md`, `bundle-stage2.md`, `chair-packet.md` — the model-facing briefings the engine composed
  - `tally-input.json` and `tally.json` — the assembled input and the tiered record (plus `tally-provisional.json` and `debate.json` when `--debate` was on)
  - `rebuttal-<seat>.md` ×(raising seats) and `revote-bundle.md` + `revote-<seat>.md` ×(disputing seats) — the debate round's raw defense and re-vote leg outputs plus the shared re-vote prompt, only when `--debate` was on. Both waves are sized in seats, so a bench that repeats an alias buys up to two extra billed legs per duplicated pair per round (one defense solo, one re-vote leg), each of which may draw its own bounded repair solo
  - `chair-output.md` — the chair's synthesis prose, verbatim from the chair model
  - `decisions.json` — the Stage-4 decision array Claude writes
  - `verdict.json` — schema-stamped machine-readable record: tally output + Stage-4 decisions, written via `amicus council verdict` at Stage 5 (replacing the engine's undecided version)
  - `report.md` — Claude-authored; full contract defined once in *Stage 5 → Run-folder artifacts* above (chair's synthesis + Stage-4 decision log + run-stats table).
  - `report.html` — a **separate, deterministic** artifact rendered from `verdict.json` (no chair prose, no decision-log narrative — see Stage 5's *Renderer* note); the default artifact to share. On a task run it heads **Answer summary** and carries the peer-concurrence caveat, off `verdict.json`'s `intent: 'task'`.
  - `answer.md` — task runs only: the chair's answer as constrained by the Stage-4 decisions (or the named artifact the brief asked for, wherever the brief asked for it). See *Stage 5 → Task mode*.
- Reviewed copy: `<stem>-reviewed.<ext>`, next to the source (review runs only — a task run revises nothing).
- The only working file Claude writes in the fast path is the Stage-6 proposed diff of the user's notes (`_tmp-proposed-model-notes-update.md`), cleaned up once the approval decision is resolved. The manual fallback's `_tmp-*.md` files are documented in `MANUAL-ORCHESTRATION.md`.

---

## Files

- `MANUAL-ORCHESTRATION.md` — the **fallback path**: the hand-driven Stage 1/2/2.5/3 mechanics and the Stage-5 artifacts the engine replaced. **Read it when the engine is unavailable, too old, or misbehaving; when a seat needs a fully custom brief beyond `--critic`/`--lenses`; or when you need to inspect or intervene mid-stage.**
- `MODEL-NOTES.md`: the shipped page, with what was measured about named models on councils. **Read it before Stage 0 (council selection and launch).** Every install and upgrade replaces it, so never edit it. Quantitative reliability data (runs, avg street-cred, confirm-rate, fact-error rate) comes from `amicus council stats`, not this file.
- `model-notes.md`: the user's own notes. It is in the amicus config folder, not next to this file, and it may not exist yet (*Before launching any model* says how to find it). **Read it with the shipped page; add to it (with approval) in Stage 6.** Upgrades never change it.
- `SEAT-BRIEFS.md` — the semantics of the optional council elements (critic seat, expert lenses, rebuttal round, chair closing scale) plus the standard anti-sycophancy clause. Its blocks are REVIEW wording; the task twins are engine-composed, and the file names the swaps the manual path has to make (including the ANSWER-scale addendum). The engine composes its own stricter-JSON variants of all of them headlessly; this file stays authoritative for the manual path and for what each element *means*. **Read it whenever any element is toggled on at Stage 0.**
- `COUNCIL-DESIGN.md` — the design spec this skill implements (§12 covers the optional council elements). Consult it if a mechanics question arises that the skill prose does not resolve. It predates task mode and does not describe it — §5.5 above is the authority there.
