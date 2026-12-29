# Council Reference — Pipeline, Schemas, and a Worked Example

> Quick summary is in the [README "The Council" section](../README.md#the-council). This document
> is the field-by-field reference for the `amicus council` subcommands: what each one reads, what
> it writes, and how the pipeline chains together. It is self-contained — every command and JSON
> example below is real and was run against the CLI while writing this doc.

This page exists because `amicus council tally|stats|report|validate|verdict|save|list|show` are
**deterministic local math and file I/O** — none of them call a model. The one exception is
[`amicus council run`](#amicus-council-run) (v4.0), the **headless engine**: it drives the whole
pipeline below — Stage-1 reviews → anonymized cross-review → tally → chair verdict — in one
command, and it does call models. In the interactive path, the models run in the
`second-opinion` skill's Stage 1/2/3 waves (`amicus fanout` / `amicus start`); these subcommands
consume and produce the JSON that glues those stages together. If you're driving a live council
run, follow **[skills/second-opinion/SKILL.md](../skills/second-opinion/SKILL.md)** — it's the
orchestration recipe. This page is the reference for the artifacts that recipe produces.

---

## Table of contents

- [The pipeline, end to end](#the-pipeline-end-to-end)
- [`amicus council run`](#amicus-council-run)
  - [Task mode (`--intent task`)](#task-mode---intent-task)
  - [Tool access per usage (`--tools`)](#tool-access-per-usage---tools)
  - [Debate mode](#debate-mode)
- [Council Workspace (GUI)](#council-workspace-gui)
  - [Auto-open on `amicus_council_run` (v4.5)](#auto-open-on-amicus_council_run-v45)
- [`amicus council validate`](#amicus-council-validate)
- [`amicus council tally`](#amicus-council-tally)
- [`amicus council verdict`](#amicus-council-verdict)
- [`amicus council report`](#amicus-council-report)
- [`amicus council stats`](#amicus-council-stats)
- [Council presets: `save` / `list` / `show`](#council-presets-save--list--show)
- [Worked example](#worked-example)
- [Where artifacts live](#where-artifacts-live)

---

## The pipeline, end to end

```
Stage 1 reviews (models, via `amicus fanout`)
        │  each leg saved as review-<seat>.md (prose + trailing ```json findings block)
        ▼
amicus council validate <leg-file>          ← per-leg findings-block check (tri-state exit)
        │  ok:true → findings[] usable
        ▼
Stage 2 cross-review (models rank + adjudicate, via `amicus fanout`)
        │  Claude assembles the de-anonymized tally-input JSON (see SKILL.md's
        │  "Stage-2 → tally assembly recipe")
        ▼
amicus council tally <tally-input.json>     ← deterministic tiers + street-cred + ledger append
        │  writes/prints the tally RECORD (save it as tally.json)
        ▼
Stage 4 decisions (Claude presents tiers, user accepts/denies/modifies)
        │  Claude writes decisions.json — one {id, decision, ...} object per finding
        ▼
amicus council verdict <tally.json> --decisions <decisions.json> -o verdict.json
        │  merges the tally record + decisions into the schema-stamped verdict.json
        ▼
amicus council report <verdict.json> [--md|--html]
        │  renders the adjudication matrix, street-cred table, findings-by-tier, cost
        ▼
report.md (Claude-authored synthesis) + report.html (deterministic renderer output)

Independently, at any time:
amicus council stats                        ← ledger-derived reviewer reliability (all past runs)
amicus council save|list|show                ← named --models lists for `--council <name>`
```

Three things to hold onto:

1. **`tally` is the finalize step.** It both computes the deterministic record *and* appends one
   row per (run × model) to the append-only reliability ledger (`~/.config/amicus/council-ledger.jsonl`,
   or `$AMICUS_CONFIG_DIR/council-ledger.jsonl` when that env var is set) — unless you pass
   `--no-ledger`. `stats` reads that ledger back.
2. **`verdict` doesn't recompute anything.** It's a pure merge of the tally record (deterministic
   tiers/street-cred, already computed) with your Stage-4 decisions (accept/deny/modify, made by a
   human via Claude). See [provenance](#amicus-council-verdict) below.
3. **`report` never touches a model.** It reads `verdict.json` (+ optional `wave.json` for the cost
   total) and renders it — Markdown or a self-contained HTML page. All prose synthesis (the actual
   "what does this mean" writeup) is `report.md`, written by Claude in Stage 5 of the skill — a
   *different* artifact from what this renderer produces. See
   [Where artifacts live](#where-artifacts-live).
4. **Optional council elements (v2.2.0) are orchestration-level — nothing in these subcommands
   changed for them.** The skill's opt-in elements (critic seat, expert lenses, debate mode, chair
   verdict scale — see [SKILL.md](../skills/second-opinion/SKILL.md) and
   [SEAT-BRIEFS.md](../skills/second-opinion/SEAT-BRIEFS.md)) ride on existing engine surfaces:
   seat roles travel as free-form `runStats[].role` labels in the tally/verdict artifact
   (`"critic"`, `"lens:<slug>"`, or any other skill-authored label) — **but since v4.7 the
   council-ledger join reads only an allowlist** (`seat`, `critic`, `lens:*`, `chair`, `claude`,
   `council`, `redteam` — see the `runStats[]` row inventory under
   [`amicus council tally`](#amicus-council-tally)), so a custom/free-form label outside that set
   still renders in the tally/report artifact but no longer contributes its
   role/wasChair/conformance to `amicus council stats` reliability numbers. Debate mode runs the
   Stage-2 tally with `--no-ledger` (provisional) and re-tallies after the rebuttal round (that
   second, post-rebuttal tally is the ledger-recorded one), and lens runs always pass
   `--no-ledger` so non-comparable reviews never feed `stats`.

---

## `amicus council run`

```
amicus council run --prompt-file <briefing.md>
    (--council <preset> | --models a,b,c)   # >=2 seats, XOR (fanout semantics)
    [--chair <model>]                       # default deepseek; must NOT be a bench seat
    [--critic <model>]                      # must BE a bench seat; adversarial brief
    [--lenses s1,s2,...]                    # count == seat count; forces no-ledger;
                                            #   mutually exclusive with --critic in v4.0
    [--out-dir <dir>]                       # default ./council-<runId>/
    [--json] [--max-cost <usd>] [--timeout <min>]
    [--gateway auto|direct|openrouter] [--no-validate-model]
    [--template <name|path>] [--artifact <file>] [--var k=v]  # v4.5, see docs/usage.md#briefing-templates
    [--pack <name|path>]                                       # v4.5, see docs/usage.md#policy-packs
    [--intent review|task]                                     # v4.9, see Task mode below
    [--tools <a,b,c>] [--agent Plan|Build]                    # v4.9.8, see Tool access below; --agent: task runs only
    [--coverage <file.json>]                                   # #307, see Key semantics below
    [--tree | --tree-ref <ref> | --tree-from <dir> | --no-tree]  # #307: seats read a copy of a tree (default in a git repository); --no-tree = briefing only
    [--tree-judges | --no-tree-judges]                         # #307: judges and debate legs read that copy (default when there is one)
```

**The headless engine (v4.0).** Everything the `second-opinion` skill orchestrates by hand in
Stages 1–3+5 — seat briefings (anti-sycophancy clause included), the Stage-1 review wave,
anonymization and run-global finding-id rewriting, the identical judge bundle, the Stage-2
cross-review wave with bounded repair re-prompts, the tally, chair synthesis with the verdict
scale, and the deterministic report — runs as **one command with no Claude runtime**. Stage 4
stays human: the engine is report-only and never fabricates accept/deny decisions
(`amicus council verdict --decisions` remains the post-hoc path).

Key semantics:

- `--prompt-file` is **required** — councils always have real briefings (no inline `--prompt`).
- Seat/chair/critic/lens validation happens **pre-flight** and fails through the error envelope
  (exit 1) before any spend. The chair must not be a bench seat.
- **`--pack <name|path>` (v4.5)** loads a saved bench/chair/critic/lenses/options/template as this
  run's defaults — any flag you also typed always overrides the pack's value for that field, and
  the pack is recorded on `run.json` (`pack: {name, version, hash, source}`) either way. When a
  pre-flight error names a value the pack supplied (e.g. "chair is a bench seat"), the message adds
  `(set by pack '<name>')` so a pack-caused failure is never mistaken for a typo in your own flags.
  Full reference: [docs/usage.md § Policy packs](./usage.md#policy-packs).
- **`--coverage <file.json>` (#307)** declares what the council was shown. The file is JSON with
  four non-negative whole numbers, `{"bytesShown": 239995, "bytesTotal": 2853750, "filesShown": 60,
  "filesTotal": 521}`, each shown no larger than its total; a missing, unreadable or malformed
  file is refused before any model is launched (exit 1, recorded in `run.json`). amicus does not
  measure the numbers, it records them. The engine adds what it knows itself and writes one
  `coverage` record to `run.json` and `verdict.json`: `access` (`briefing-only`, or `tree` when the
  run granted seats local tools such as `read` or `grep` through `--tools`, used `--agent`, or gave
  seats a copy of the repository, see [Seats read a copy of the repository](#seats-read-a-copy-of-the-repository)),
  `tree` (only on a run that gave seats a copy: `source` is `working-tree`, `ref` or `folder`;
  `ref` and `commit` for a ref; `files` and `bytes` copied; it holds no path, and a `ref` over
  200 characters is cut to 200 characters with an ellipsis),
  `tools` (`seats` and `judges`, the tools granted to each), and `parts` (one entry today: the briefing's `briefingBytes`, plus
  `shown` and `total`, each `{bytes, files}`, when the numbers were declared; and `judgeMaterial`,
  `{shown, total}` in characters, whenever the run prepared a non-empty briefing for its judges: it records what was prepared at preflight, so a run that stops before cross-review still carries it). The line then ends with
  `; judges: no tools, material prepared for judges in full`, or `; judges: no tools, material prepared for judges: <shown> of <total> characters`
  when the material was cut to fit the judge bundle's cap. On a run whose judges read the copy (see
  [Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy)), `no tools` reads
  `glob, grep, read`, the judge tools `tools.judges` lists. A run whose copy was gone before any
  judge wave was launched with read tools lists none; a run whose copy went after one was keeps the
  three tools, with `treeJudgesSkipped` beside them in `run.json`. A record read back from disk is dropped
  (and prints no line) when its `shown` exceeds its `total`, when only one of the two is present, or when
  `judgeMaterial` is not two whole numbers with `shown <= total`. The report header
  and the Workspace print it as one `Coverage: …` line; without the flag the line says the totals
  were not declared. The line says "plus web tools" only when seats had `webfetch` or `websearch`; any other tool
  (`todowrite`, say) is listed after `seats:` and the line keeps its briefing-only wording. A run that
  gave seats a copy prints `Coverage: seats could read a copy of the repository (<source>, <n> files, <n> bytes) with <tools>; briefing …`,
  where `<tools>` is the seats' tools (`glob, grep, read`, plus any other tool the run opted in: `webfetch`, `websearch`, `todowrite`) and `<source>` is `working tree, tracked files only`, `working tree, untracked files included` (plain `working tree` for a record that names no scope), `ref <ref>` or `prepared folder`; a `tree` record that does not
  validate when read back prints `(details unavailable)` in place of that parenthesis, and the line
  never claims the live folder was read. The Council Review workflow's PR comment footer and check
  summary do not print this line: they print a shorter `coverage:` line of their own (see
  [The Council Review GitHub Action reads a copy of the PR head](#the-council-review-github-action-reads-a-copy-of-the-pr-head)).
  The MCP tool `amicus_council_run` takes the same four numbers as a `coverage` object.
- `--timeout` is the **per-leg** timeout (existing fanout semantics); there is no run-level
  watchdog in v4.0 — bound the aggregate with your CI job timeout.
- `--max-cost` is a **whole-run** ceiling checked before each paid stage launch (Stage-1 wave,
  repair solos, Stage-2 wave, chair). Hitting it mid-run stops launching and finalizes what
  exists; in-flight legs are never aborted for cost.
- **It bounds KNOWN spend, and it never blocks a run.** A leg whose cost could not be
  determined contributes nothing to the figure the ceiling is checked against, is never guessed
  at, and never halts anything — the standing ruling is fail *loud*, not fail *closed*. The
  measured consequence of the older, quieter version: `council-wsgate02` really spent
  **$0.9859 against a $0.75 ceiling (131%)** while amicus believed $0.3720 — and exited `0`.
  So when a ceiling is set **and** the run's total is inexact (`usage.costExact: false` — any
  `unknownLegs` or `subtreeUnknownLegs`), the run **exits `2`**, through the same degrade
  channel as a bench the ceiling shrank — the stages, verdict and usage block are untouched;
  `exitCode` becomes `2` and `status` becomes `partial`, as for every other degradation, because
  `0`/`complete` reads as "clean, and inside your ceiling" and a run publishing a floor has not
  earned that. With **no** ceiling there is nothing to be inexact against and an unpriced leg
  leaves the exit code (and status) alone.
- Each launch is measured against the **remaining** allowance (ceiling − known spend −
  allowances already claimed by a wave that is launching right now). Stage 1 launches its seat
  wave and its critic/lens waves concurrently, so the claim is atomic — two waves can never
  both spend the same remaining dollars. **If the ceiling refuses one of them, the run
  continues with a partial bench**: launched waves are never rolled back and the run is never
  aborted for cost. The refusal is printed as a `Notice:` naming the wave and its models,
  recorded on `run.json` as `budgetRefusals[]`, and degrades the exit code to `2`. If it takes
  the bench below two reviews, the usual `COUNCIL_QUORUM` failure (exit 1) applies.
- A run starts **one** OpenCode server and threads it through every wave (two concurrent
  starts race on OpenCode's SQLite). Whether that worked is always on the record, in the
  affirmative as well as the negative — exactly one of these two keys is present:
  - `sharedServer` `{acquired: true, at, goPid, models}` — the run got its shared server and
    every wave rode it. `goPid` is the server's pid; no wave writes a `goPid` into its own
    `metadata.json` while riding an injected server, so this is direct evidence rather than
    an inference drawn from a `goPid` appearing where it should not.
  - `sharedServerUnavailable` `{error, at}` — the server could not start and the run **still
    proceeded** on one server per wave, the configuration that races. Also printed as a
    `Notice:`. It does not change the exit code; treat its presence as "expect degraded
    results".
- **A `--council <preset>` member that resolution drops is recorded on `run.json`, not just
  printed.** A preset member whose alias no longer resolves, or whose resolved id has fallen out
  of the cached model catalog, is silently excluded from `bench` (the same graceful-degradation
  `resolveCouncilMembers` applies everywhere) — human mode also prints a `Notice: dropped
  unavailable council member(s): ...`, but `--json` mode (every scripted/MCP caller) printed
  nothing at all. `run.json` now carries an additive `droppedMembers: [{member, reason}]` array —
  present only when at least one member was actually dropped. The `--json` envelope carries it
  via the same run.json serialization; the `amicus_council_run` MCP response body includes it
  via an explicit conditional spread (`...(droppedMembers.length ? { droppedMembers } : {})`),
  hand-built separate from run.json. `amicus council show <name>` reports the identical resolved/dropped split (and the
  same per-member reason) as a preview, before you spend anything.
- Chair failure recovery: one retry of the same chair → promote the highest peers-only
  street-cred model (from `amicus council stats`) that is not a bench seat → give up and write
  the verdict with `overallVerdict: null`. Each attempt in that walk is additionally recorded on
  `run.json` as `chairAttempts[]` (`{waveId, model, outcome, reason}`), checkpointed after every
  attempt so a mid-walk kill preserves what already happened.
- SIGINT/SIGTERM abort the active wave/solo, finalize `run.json` as `aborted`, exit 130/143.
  `amicus abort <councilRunId>` (and the MCP tools via the sessions-dir pointer file
  `council-<runId>.json`) work on council runs; `status`/`list` resolve them the same way.
  There is no CLI `wait` — the MCP `amicus_wait` tool is the blocking primitive and resolves
  council runs the same way. A run whose directory is outside the project (a local-tool run's
  `--out-dir`) keeps a second pointer in that directory: address it with `--cwd <out-dir>` (MCP:
  `project`). Asked from the launch directory instead, the CLI's `status`, `abort`, `list` and
  `watch` name that directory and the flag when its recorded path is a plain absolute local path
  (ASCII letters, digits and `_ - . / \`; a path with a space does not qualify); otherwise they
  name no directory and ask for your own: `--cwd <your --out-dir>`.
  Every reader judges a pointer's recorded directory by its text before touching the disk: a
  network share or device path (`\\server\share\…`, `//server/share/…`, `\\?\…`) is refused unless
  the project itself lives on that same share, and on macOS so is a path under `/net` unless the
  project is under the same `/net/<host>`. A symlink or junction on the way to a run directory, or
  as the project's `.claude` directory or its sessions directory, is looked at first and followed
  only when its target passes the same check (the sessions directory must still lie inside the project:
  a `.claude` that leads outside it is refused, naming the entry; the home folder's own `~/.claude` is
  exempt);
  amicus then works on the directory it reached, never on the path spelled through the link (with a
  linked `.claude`, the session paths it prints are the link's target). Inside a run directory or
  the sessions directory amicus creates no links, and it follows none there, wherever one points:
  a reader refuses a run directory that holds a link (the Workspace names the entry), and opening a
  session through one stops with a message naming it (replace it with the real file or directory).
  Before a council run (`council run`, MCP `amicus_council_run`) or MCP `amicus_verdict` with an
  `outDir` creates or writes anything, it resolves its run directory the same way and refuses one
  that holds a link in it, in its `_scratch`, or in the `.claude` and sessions directories below
  them, naming the entry; a new run directory is created below the directory amicus reached, and an
  `outDir` (or the `--out-dir` of a run without a local tool) that leads outside the project through
  a link is refused. Each file the run then writes there is checked again as it is written and is
  refused, not written through, when it has become a link (`run.json`, `tally.json` and
  `verdict.json` are written by a rename, which replaces a link instead).
  Ids and every path component are judged
  too: a session id must be a plain id, a name must be one its folder lists (another letter case
  takes the listed spelling; a short 8.3 name, a stream or a reserved device name is refused), and
  a directory on the way that cannot be listed is refused. A project under OneDrive is not
  affected. Open a project the same way each
  time: one opened as a mapped drive (`Z:\proj`) does not see runs recorded under its share name
  (`\\server\share\proj`), or the reverse. A run directory on a drive letter passes the text check
  even when the letter is a mapped network drive (it is your own mapping, not a name a file chose),
  so a disconnected mapped drive can still make a reader wait while Windows tries to reach it.
  The same spelling rule applies to an MCP tool's `project` or file path on a share: it is accepted
  only when its text lies under an allowed root, so a root listed as a mapped drive (`Z:\`) does not
  admit the same share spelled `\\server\share\…`; list that spelling in `AMICUS_PROJECT_ROOTS` too.
  `status`, `list`, `watch` (including `--json` event lines) and the Workspace run list and fold
  print a run's own strings (its id, status, stage names, reason, tag, chair text) with control,
  bidi and invisible characters removed.
  What these checks do not cover: they judge the folders as they are when amicus looks, so a process
  that can write the project tree while a run is in progress can replace a checked directory with a
  link after the check. A `.claude` directory that is itself a link to a local folder inside the
  project is followed, for reads and writes. "Local" means not shaped like a network path by its text: a mount that is
  network-backed but has a local-looking path, or a mapped drive letter, is treated as local. A
  process id recorded in a run's files is signalled on abort once its shape passes a check; nothing
  else confirms that the process belongs to the run. Following a link to its target needs permission
  to list each folder on the way; a folder that cannot be listed is refused.

**Exit codes and degradation:**

| Condition | Behavior | Exit |
|---|---|---|
| All stages complete, chair verdict parsed | full run | 0 |
| Fewer than 2 completed Stage-1 reviews | stop; error doc `COUNCIL_QUORUM` | 1 |
| At least 2 reviews but fewer than 2 completed judges | proceed; tally `judged:false` | 2 |
| Chair fails (1 retry + 1 fallback promotion) | `verdict.json` written, `overallVerdict:null` | 2 |
| Chair output missing `VERDICT:` line after 1 repair | chair prose kept, `overallVerdict:null` | 2 |
| Cost ceiling hit after the tally exists | verdict written (no chair), `overallVerdict:null` | 2 |
| Cost ceiling hit before the tally | stop; error doc `COST_EXCEEDED` | 1 |
| Cost ceiling refused a wave at pre-flight | partial bench; `Notice:` + `run.json` `budgetRefusals[]` | 2 |
| A Stage-1 seat's findings repairs all failed or were skipped (#309) | its review still judged, none of its findings tallied; `Notice: seat <seat>'s findings did not reach the tally — …` on the `findings-lost` channel | 2 |
| `--tree-judges` typed, and the copy was gone when a judge or debate leg started, or when a wave that read returned (#307) | the run goes on; from then on judge and debate legs have no tools; `Notice: judges could not read the copy — …` on the `judge-tree-lost` channel; `run.json` `treeJudgesSkipped`. Without `--tree-judges` the same line is a `Note:` and the exit code does not move | 2 |
| `--max-cost` set and `usage.costExact:false` | stages/verdict/usage untouched; `run.json` `status` becomes `partial` — the total is a floor, so it is not reported as clean | 2 |
| Aborted | `run.json` status `aborted` | 130/143 |

**The run directory** (durable state; skill-compatible layout):

```
council-<runId>/
  briefing-stage1.md          # composed seat briefing (user briefing + templates)
  review-<seat>.md x N        # Stage-1 outputs (one per bench seat; a repaired one also lists the counted findings)
  bundle-stage2.md            # anonymized judge bundle (identical for all judges)
  judge-<seat>.md x N         # Stage-2 raw outputs (one per judging seat)
  chair-packet.md             # de-anonymized chair packet (+ verdict-scale addendum)
  chair-output.md             # chair raw output
  tally-input.json            # the assembled five-keys object (auditability)
  tally.json                  # engine tally record (council family v2)
  verdict.json                # undecided verdict (tiers + overallVerdict)
  report.html                 # deterministic renderer output
  run.json                    # manifest: schemaVersion 2, type council-run, stages, usage
  _scratch/                   # cwd for judge legs (isolation)
```

**`<seat>` in those filenames is the seat id, not the model alias.** A seat id *is* its alias
whenever that alias occupies exactly one bench position — which is every bench with no repeated
`--models` entry, so these filenames are unchanged there. When the same alias occupies more than
one seat, the seats are `<alias>#1`, `<alias>#2`, … and the files they write are
`review-<alias>-1.md`, `review-<alias>-2.md`, and so on. The same rule names the `judge-`,
`rebuttal-` and `revote-` files below. The Council Workspace reads these names directly: its
allowlist is built from `run.seats`, so each seat's own file opens under that seat.

One case is deliberately left unattributed. When a leg cannot be bound to a seat, the engine still
writes its output — under the **alias**, because that is all it knows (`review-<alias>.md`). That
file stays readable, but it is attributed to **no seat**: `run.json` records that *an* orphan
happened, not *which* seat produced it, and guessing would be exactly the silent mis-attribution
seat identity exists to prevent. If such a name collides with another seat's own artifact — possible
when one alias sanitizes onto another seat's filename — neither is attributed and the run-integrity
banner names both claimants.

**What the chair reads.** `chair-packet.md` holds the reviews, the rankings, each judge's vote on each
finding, and what each judge wrote with its votes: the text of its `judge-<seat>.md` without the
votes block, up to 25,000 characters per judge (a longer one is cut, and a line says so). A judge that
wrote its reasons inside the block is shown with the block included. When a judge's votes were
missing or not in the required form and were asked for again, the reply in `judge-<seat>.md` is shown
with its block, and its heading says that the counted votes came later. Only judges whose votes count
are included, and any other judge that wrote nothing but its ranking and votes has no notes. The judges
knew the reviews by letter, so the packet says which model each letter is. After a debate the packet
ends with its outcomes: each changed claim, each re-vote and the reason the judge gave for it.

**What a run says about its seats.** A run that reached its verdict may have `lessons` in `run.json`: a list of
`{model, seat?, kind, text}`, facts about its seats worth keeping for next time. `seat` appears only when the
bench repeats a model. A run with nothing to say has no such key, and a run that ended before its verdict has
none either. The list is for you and your agent: no seat, judge, debate leg or chair gets it, and it changes neither
the exit code nor the reliability numbers.

| `kind` | `text` (a task run says "answer" for "review") |
|---|---|
| `seat-lost` | `delivered no review`, and `, even after a second attempt` when the record shows one |
| `seat-retried` | `needed a second attempt to deliver its review` |
| `answer-repaired` | `had to be asked again for one of its answers` |
| `answer-unreadable` | `did not give one of its answers in the required form` |
| `searches-refused` | `2 of its 4 web searches were refused for too many requests` |
| `pages-not-opened` | `cited 5 addresses, 5 of them with no record that it opened them` |

"One of its answers" is the seat's list of findings or its ranking of the others: the record keeps the worse of
the two. "Not in the required form" says nothing about how good the answer was: such a review is still kept and
ranked. When another model wrote the ranking (a `--fallback` substitute), neither text appears. A second attempt is
mentioned only after a failed first one by the same model. One that left no record of its own goes unmentioned. When
the bench repeats a name, one also goes unmentioned if the last attempt of any seat with that name left no record, or if
the record does not settle whose first attempt failed. An address has no record when `sources` marks it `search` or
`none`. `pages-not-opened` appears only when the seats had a tool to open pages; under `--agent`, only when a seat of
the run opened one.

Once the run has ended, `amicus_status` and `amicus_wait` return the same `lessons`, when there are some. For every
council run that has ended they also return `notesFile`: the path of your own model notes, `model-notes.md` in the amicus
config folder (left out when no home folder is set). amicus does not write lessons there. Your agent can offer you a note and write it after you agree.

Two more files appear when the run was started through **`amicus_council_run`** rather than the
CLI, both written by the MCP handler before it spawns the engine:

```
  briefing.md                 # the briefing the tool copied in (the child briefs off this copy)
  spawn.pid                   # the spawned child's pid
```

`spawn.pid` exists so a child that dies *before* the engine checkpoints its own pid into
`run.json` is still detectable: `amicus status` crash detection reads `run.json`'s pid first and
falls back to this file. `amicus abort` never signals either value: it signals only the process
amicus recorded for the run in the user-level process record (see docs/usage.md, "How `amicus
abort` stops a process"), and uses these two only to say when they disagree with that record. It is deliberately a
separate single-write file rather than a field patched into `run.json` — the spawning process and
the engine child both write `run.json`, and its checkpoint is a read-merge-write with no
cross-process lock.

`verdict.json` here is the **undecided** verdict — same schema as [`amicus council
verdict`](#amicus-council-verdict)'s output (council family v2) plus **`overallVerdict`**
(`"Ship it" | "Fix these first" | "Fundamental rethink" | null`), parsed from the chair's final
`VERDICT:` line — or, on a task run (`--intent task`, v4.9), `"Converged" | "Split" |
"Insufficient" | null` parsed from its final `ANSWER:` line instead (both scales, and why they
are disjoint, are in the `overallVerdict` key note under [`amicus council
verdict`](#amicus-council-verdict)). Example excerpt:

```json
{
  "schemaVersion": 2,
  "runId": "pr-142-council",
  "chair": "deepseek",
  "overallVerdict": "Fix these first",
  "tierCounts": { "Confirmed": 2, "Contested": 1, "Singleton": 1, "Disputed": 0 }
}
```

One-shot CI-shaped example (the Council Review GitHub Action runs a command of this shape with its
own values and more flags, `--tree-from <folder>` among them when it made a copy; see
[The Council Review GitHub Action reads a copy of the PR head](#the-council-review-github-action-reads-a-copy-of-the-pr-head)):

```bash
$ amicus council run --models gemini,glm --chair deepseek \
    --prompt-file briefing.md --out-dir council-run \
    --json --max-cost 2.00 --timeout 10 --no-validate-model
```

Consumers gate on **tiers + the chair verdict line** (`overallVerdict`), per the engine's
report-only Stage-4 policy. Headless runs pin `meta.claudeInCouncil: false`,
`meta.runType: "headless"`, and the chair is excluded from the street-cred universe.

### Task mode (`--intent task`)

By default a council **reviews** the material it is given. `--intent task` (over MCP: the `intent`
parameter on `amicus_council_run`, spelled `'task'`) points the same pipeline at **open-ended work**
instead: the bench *produces* what the briefing asks for, and the chair synthesizes an **answer**
rather than a verdict about a review that never happened.

`review` is the default, and it is never stored: `--intent review` is accepted and normalized away
at every door, so nothing writes `intent: "review"` onto `run.json`, `tally.json` or `verdict.json`.
Only `"task"` is ever recorded — the same emit-when-set idiom as `--tag`. Any other value is a
pre-flight `BAD_ARGS` failure before any spend.

**What changes, stage by stage:**

| Stage | Review intent (default) | Task intent |
|---|---|---|
| Stage 1 | *"You are one reviewer… Review the material"* — each seat critiques the briefing | *"you are not reviewing the briefing, you are executing it"* — each seat produces the deliverable, then declares the load-bearing claims it rests on |
| Stage 2 rank | Order the reviews by how **accurate** each critique was | Order the responses from the one that **best does the work the briefing asked for** to the one that does it least well |
| Stage 2 adjudicate | For every finding id, `agree`/`dispute`/`neutral`/`unverifiable` on the **critique** | For every claim id, `agree`/`dispute`/`neutral`/`unverifiable` on whether **the claim holds** |
| Chair | `VERDICT: Ship it \| Fix these first \| Fundamental rethink` | `ANSWER: Converged \| Split \| Insufficient` |
| Reliability ledger | One row per (run × model) appended | **Nothing appended** |

**The two scales are disjoint on purpose.** They share no value and no keyword, which is what lets
each parser stay blind to the other's line: a task run can never report `"Ship it"`, and a review run
can never report `"Converged"`. The run's intent is what selects the parser — including on a Stage-5
`amicus council verdict` rebuild long after the run is over, where a carried `overallVerdict` from
the *wrong* scale is refused and the chair's prose is re-parsed instead. Full field semantics are in
the `overallVerdict` and `intent` key notes under
[`amicus council verdict`](#amicus-council-verdict).

**What does *not* change.** The Stage-1 output contract is identical — the same trailing fenced JSON
skeleton, the same `blocker | major | minor | nit` severity enum, the same required-non-empty
`location`, validated by the same validator and repaired by the same bounded repair loop. Only the
frame and the field *glosses* fork. In task mode `location` is the grounding discipline: it names
what the claim rests on — a source, a computation, or the literal word `assumption`. An empty
`findings[]` under a real `overall` is a valid task response, exactly as it is a valid review, and
the bench is told so rather than left to invent claims to fill the array.

Two things a task bundle carries that a review bundle never does: the Stage-2 judge packet ends with
a `--- THE BRIEFING (what every response was asked to do) ---` section — judges cannot rank *how well
the work was done* without the ask — and that section is fenced as reference material, because it is
the first time briefing text reaches a judge in band.

**Task runs write no reliability rows, and say so.** (They have a separate record of facts, shown by [`amicus council stats`](#amicus-council-stats).) Two gates enforce it (the engine's own append
and `amicus council tally`'s), and `council tally` refuses a `meta.intent` that is neither spelling
rather than letting a near-miss slide into the ledger. Where the skip is **load-bearing** it is
**announced, and the announcement does not degrade the run** — a `Note:` record on the
`ledger-skipped` channel with `kind: "info"`, which the degrade sink cannot use to flip a run's
`degraded` state. ⚠️ It is emitted at one site, not on every task run: the chair-fallback promotion
arm, reached only after the chair's own attempts have all failed and the run still has budget,
because that arm is the one step that draws on ledger history a task run never fed. A task run whose
chair answers has no `ledger-skipped` note, and needs none. `info` records are announcements, not losses: the report gives
them their own **Notes:** list and keeps them out of `## What was lost`. Relatedly,
[`amicus council stats`](#amicus-council-stats) on an empty ledger now names where rows come from
instead of implying that no council ever ran.

**A task chair that reports no residual risk is checked** (#378). A task chair closes with a RESIDUAL
RISK section: whatever its answer still depends on that was disputed, that a judge could not verify,
or that was raised as a caveat and never resolved, even when everyone agreed with it. When it writes
"none" while a claim drew an `unverifiable` vote or sits in the Unchecked tier, the run prints a
`Note:` on the `residual-risk-none` channel (`kind: "info"`) naming those claims, and the report lists
it under **Notes:**. The chair's text is not changed and the exit code does not move.

**A review cut at its output reservation is announced, not lost** (#218 PR 3). When a Stage-1 leg's
assistant message carries `finish: 'length'` and still delivered answer text, the run prints a
`Note:` on the `output-truncated` channel (`kind: "info"`, so it never degrades the run or moves the
exit code) naming the seat and the engine's reasoning/output token counts for the leg, with `Try:
raise outputBudget…`. The chair packet marks that review too — its header reads `--- Review by
<seat> — CUT at its output reservation (…) ---` — so the chair weighs it as partial. A length stop
with **no** answer text is a dead leg whose reason starts `OUTPUT_LENGTH:`, and it is the one death
class the once-only Stage-1 retry treats differently: the seat is relaunched once, on one verified engine of its
own, at double the output budget it ran at, never requested at the same budget, though the engine's own per-model ceiling can still clamp the doubled request (#309). If that retry cannot run, the
`Notice:` says why, and the quoted reason names the `outputBudget` in force — see
[When a seat runs out of room](./configuration.md#when-a-seat-runs-out-of-room) and
[Troubleshooting](./troubleshooting.md#headless-leg-fails-with-output_length).

**A cut judge bundle is announced, not lost** (#307). A review judge's bundle carries at most 300,000
characters of the material. When the briefing is longer, the run prints one `Note:` on the
`judge-material-cut` channel (`kind: "info"`, so it never degrades the run or moves the exit code):
`review judges were shown part of the material`, naming the briefing's size and how much the judges
were shown, with `Try: send a smaller briefing, or split the review`. Findings about the part that was
not shown may be voted `unverifiable`. The coverage record and line carry the same two numbers.

**Read the tiers correctly.** A task run's report carries the line *"Tiers report peer concurrence,
never verification."* directly under the tier counts, and the chair's own packet carries the same
caveat beside the adjudications it is weighing. Peer agreement on a generative bench is correlation
between models trained on overlapping priors — a tier says *how many peers concurred*, never *that
the claim was checked*.

**Review runs are byte-identical** (without a tree: a tree run's seat prompt carries one more
sentence, see Seats read a copy of the repository). Not "unchanged as far as we know": the review path composes
through the same dispatcher, and the shared packet — section headers, `Review by <model>` labels,
empty-section wordings — is used verbatim in both intents. One vocabulary, two instructions.

**Limitations, as of v4.9:**

- **One intent per run.** There is no mixed bench; the whole run is a task run or a review run.
- **Intent is not pack-settable.** A [policy pack](./usage.md#policy-packs) cannot carry it — pass
  the flag (or the MCP parameter) explicitly.
- **`--claude-review` is refused with `--intent task`.** Entering a file as review N+1 is review
  machinery and has no task-mode meaning.
- **Task runs build no reliability history**, so they never contribute to — and never benefit from —
  `amicus council stats`, including the ledger-driven chair-fallback promotion.

### Tool access per usage (`--tools`)

Tool access is a property of the **run**, set by the caller according to whether the seats
must go and get their material — not a property of the mode (spec 2026-09-11 §2). Every
council leg runs as one of three agents the run's own OpenCode server registers (the third only
on a run whose judges read a copy):

- **`council-seat`** — stage-1 seats (the bench wave, the critic, the lenses) and their retries.
  Its tools are the intent's default ∪ `--tools`: **task mode** defaults to `webfetch` and
  `websearch` (when web search is on), so the co-worker can research; with search off it is
  `webfetch` alone. **Review mode** has two cases. A review run started from the CLI or the MCP server
  inside a git repository gives its seats `read`, `glob` and `grep` on a copy of the repository
  by default (next section); `--no-tree` turns that off. Every other review run (outside a
  repository, one the folder rule below leaves briefing-only, or run with `--no-tree`) has no tools by default, and the
  artifact under review arrives in the briefing — `--artifact`, `--pack`, or pasted.
  `--tools read,grep,glob,bash` opts local tools in on the **live** project folder, even for
  task mode — opt-in is deliberate.
- **`council-judge`** — the Stage-2 judges and the debate defence and re-vote legs (a relaunch of
  one of them included), on a run whose judges read the copy the seats read (the default whenever the run has a
  copy; see [Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy)). Its
  tools are exactly `read`, `glob` and `grep` on that copy, whatever the seats were given, with the
  same `.env` read denials and the same sealed `external_directory` as the seat agent. It is
  registered only on such a run, so a run without it registers the same two agents as before.
- **`council-support`** — repair re-prompts (judge and debate repairs included), the chair, and the
  Stage-2 judges and debate legs of a run whose judges do not read a copy. No tools, ever: their
  briefings already say so, and the agent enforces it.
  The wildcard deny also covers the engine's own doom-loop and question prompts, so the engine
  never blocks a headless leg on a tool-level prompt; a model that asks its question in prose
  simply ends its turn (what a leg does after a refusal is the §7 live check).

`task` and `skill` are refused (`task` spawns child sessions amicus cannot observe; `skill` is
where a seat starts reading the harness instead of the brief), as are `edit`, `write`,
`apply_patch` (a seat never modifies the tree), `question` (a headless leg has no human) and
`invalid`. Every seat tool — the intent's default included — is validated against the engine's
declared list when the engine lists its tools; an unknown id is `BAD_ARGS` naming what the engine
declares. `--agent Plan|Build` is the escape hatch for **task runs** (`--intent task`): every leg
runs on the engine's own agent, no council agents, no allowlist; it cannot be combined with
`--tools` or with a tree flag. **A review run refuses it** before anything is launched or spent:
`Error: --agent is not available on a review run`, with the hint `Review runs use the council
agents. To let seats use more tools, pass --tools; judges read the copy by default (--no-tree-judges
turns that off); for a run on the engine's own agent, use task mode (--intent task).` (exit 1,
`BAD_ARGS`). Over MCP, `agent` on a review run is refused with the same sentences naming `tools`,
`treeJudges: false` and `intent: "task"`. 4.19.0 printed a deprecation Notice instead. On a task
run, its legs run with the run
directory (inside the project) as their working directory, so a seat can read the run's own
records, the label map included — use it only where that is acceptable.
`Build` is edit-capable: unlike the council agents' fenced allowlist, it can edit files and run
commands over that directory (the CLI prints a Notice when you opt into it); `Plan` is the
pre-4.9.8 default: it denies edits but allows reads, searches and the shell (measured on the
pinned engine), so it is the escape hatch that restores v4.9.7's behaviour exactly, and the CLI
prints a Notice for it too (every leg — judges and the chair included — can run commands).

Refusals land in a run directory that already exists, so the refusal itself is recorded (the same
order the other pre-spend checks use); nothing is launched and nothing is spent. When the engine
cannot list its tools at all, a defaults-only run continues on the recorded degrade while an
explicit opt-in is refused — in practice this only decides a defaults-only run's outcome when the
shared server is otherwise up and only the tool-ids endpoint itself fails; a server that cannot
start at all is now caught by the engine-rendered verification below regardless of intent (ruling
P2-R38).

**Web search.** It is on by default for task seats when the run has a hosted model, through
Parallel. You need no key. A review run gets it only with `--tools websearch`; judges and the chair never
do, except on a task run with `--agent`, where every leg uses the engine's own agent.
`--tools websearch` while search is off is refused before anything is launched. `run.json` records `webSearch`, the service used
(`parallel` or `exa`), when a seat has `websearch`. A search the service refuses
because there were too many (HTTP 429) is reported to the seat that asked; amicus does not switch
service. A run with refused searches prints one `Note:` with the count, kept in `degrades[]` of
`run.json` and `verdict.json` on the `web-search-limited` channel, kind `info`: it does not change the
exit code. A [Parallel key](./configuration.md#a-parallel-key) raises the limit. What is sent, the off switch and the engine variables:
[docs/configuration.md § Web search](./configuration.md#web-search-websearch).

**Page reader.** When a page a seat opens with `webfetch` fails, is a web page (HTML) with less than 200
characters of text or is a PDF, amicus asks an outside service, Parallel or Firecrawl, for its text. By default this is on wherever the web
search setting is on, so also on a review run with `--tools webfetch`. What the seat gets:

- The service's text, as the result of its `webfetch` call. When a PDF was cut at 30 pages, a last line says so.
- When no service has the text, the ordinary error with the reason after it: `; page reader: …` or
  `; not sent to a page reader: …`. A nearly empty page stays as it was, without a reason.
- For a page that asks for a sign-in (HTTP 401 or 407), the ordinary error. Its address is not sent.
- For a PDF that may not be sent, for example one at a private address, an error. With the page reader off, the
  seat gets the PDF's raw data.

A seat can ask for 8 pages. While the page reader is on, a page that stalls half-way also ends, in an error or at the
page reader: after 15 seconds in which nothing arrives, or 120 seconds in all. A slow page that keeps arriving opens.

`run.json` records `pageReader` (`auto`, `parallel` or `firecrawl`) when it is on and a seat has `webfetch`. The
run prints one `Note:` at most about it, kept in `degrades[]` of `run.json` and `verdict.json`, kind `info`, so the
exit code does not change:

- channel `page-reader`: how many pages each service read for the seats that answered, and how often one refused because
  there were too many requests;
- channel `page-reader-not-loaded`: no page the seats asked for shows that the page reader ran. See
  [docs/troubleshooting.md](./troubleshooting.md#a-page-could-not-be-read-or-the-page-reader-did-not-run).

What is sent, the setting, the limits and the keys:
[docs/configuration.md § Page reader](./configuration.md#page-reader-pagereader).

**Engine-rendered verification.** After registration, the run reads back what the engine actually
rendered for `council-seat`/`council-support` (and `council-judge`, on a run that registers it) — the run directory, its `_scratch` support-leg
directory, and the seat's own folder when it has one (the copy on a tree run; the live project
tree when a local tool is opted in with `--tools`, ruling P2-R39) — and refuses
before any launch if an `opencode.json` or `.opencode/agent` file the engine loads for that
directory (the project's own, loaded only when project configuration is trusted, or your global engine
configuration; a tree copy never holds one) altered them — naming those two places as the cause,
`--no-trust-project-config` for the project's file, and, on a task run only, `--agent` as the
knowingly-unprotected alternative (ruling P2-R33). No `external_directory`
allow after the wildcard deny is exempt: any one reads as a widened agent and refuses the run
(ruling P2-R40). Before 4.19.0 the engine's own tool-output cache was exempt (ruling
P2-R42); it is not any more. Each council agent now also denies, by name, the folder pattern
the engine uses for that cache (`<data>/opencode/tool-output/*`, where `<data>` is
`$XDG_DATA_HOME` when set, else `<home>/.local/share`, spelled exactly as the engine spells it),
and the engine, measured, adds no allow of its own for a folder the agent already denies by that
exact pattern. If an allow for that folder comes back anyway, the launch check refuses the run
with its own sentence (`the engine re-added access to its tool-output folder, so the seat is not
confined; amicus refused the run`), which names both folder patterns: the one amicus denied and the
one the engine allowed. The same holds for a trusted project: its `opencode.json` can add
`external_directory` entries to a council agent (measured: a later entry that allows a folder
widens the seat), and any entry that allows or asks for a folder makes the launch check refuse the run,
with a sentence of its own: `an opencode.json the engine loaded gives amicus's <agent> agent an
external_directory entry that allows or asks (...), so that agent would not be confined to its folder,
and amicus refused the run`, naming the two places such a file can live and the remedies (remove the
entry, or `--no-trust-project-config` when it is the project's file). This applies to every run that
registers the council agents, `--no-tree` and task runs included; 4.18.0 silently ignored such an entry.
Unverifiable (no shared server to ask) REFUSES whenever
verification can run at all — a defaults-only run included, no more quiet degrade (ruling
P2-R38); it is skipped only when a caller supplies its own transport with no way to ask the
engine at all (test-only — production always VERIFIES and refuses when it has no server to ask).
When the run's own shared OpenCode server fails to start, that IS "no server to ask": a default
(non-`--agent`) run now refuses before any launch rather than falling back — the per-wave
fallback servers that used to absorb a shared-server failure for every run now serve only an
`--agent` run (a task run; a review run refuses `--agent`), whose verification is skipped by design
and so never has to ask at all (ruling P2-R43). On a task run, `--agent Plan` restores v4.9.7's
per-wave behaviour exactly.

**Run-directory placement when seats read the live folder.** This rule applies only when a seat
can read the **live** project folder, that is, when a local tool is opted in with `--tools`. Such
a seat must not be able to read this run's sibling sessions, so the run dir must sit **outside**
the live project folder (`--out-dir`), under your home, tmp or `AMICUS_PROJECT_ROOTS`; the seats
are then scoped to the project folder (`external_directory: deny`) while their metadata stays in
the run dir. The launch directory's pointer cannot reach a run
dir outside the project, so the run also writes its pointer into the run dir itself: `status`,
`abort`, `list` and `watch` find the run with `--cwd <out-dir>` (MCP: `project`); the CLI prints a
Notice with that command when the run starts, and its Workspace notice adds the same `--cwd` to `amicus watch <runId> --ui`. Over MCP the run dir stays inside the
project, so `--tools` with a local tool is refused there with the CLI named; tools that never touch
the project folder (`webfetch`, `websearch`, `todowrite`) over MCP are fine. A **tree run does not
need this**: its seats read a copy, not the live folder, so the run dir may stay inside the
project (the default `council-<runId>/`). The copy leaves out the run folder, so the seats cannot
read it there either.

**What the seat is told.** With no tools it gets the same no-tools sentence as the chair
(`Do NOT use any tools or read any files; …`), with `--tools` one line naming exactly them, and
under `--agent` (task runs only) a line saying it runs as the engine's named agent with its own tool set. On a
tree run it is told what its copy is and what the copy leaves out, in one of four sentences by
source (the sentence never gives the copy's path, because the seat's working folder is the copy):
- The default copy (tracked files only): `Your working folder is a copy of the files the project's git repository tracks, made for this review (their current content, uncommitted edits included); you can read it with read, glob and grep. It leaves out files git does not track (new files not yet added to git, and files git ignores such as build output and installed dependencies), secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.`
- Working tree (a typed `--tree`): `Your working folder is a copy of the project made for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, untracked files that git ignores (build output, installed dependencies), and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.`
- Ref: `Your working folder is a copy of the files git stores at the ref under review, made for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.`
- Folder: `Your working folder is a copy of a folder the user prepared for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.`


The config enforces; the sentence informs — study run E1 showed gemini makes zero tool calls when
told not to.

**Secrets.** With `read` opted in, the seat agent denies `.env`, `.env.*` and `.envrc` files at
the engine (the match is case-sensitive on Linux; no other spelling is fenced) — the seat gets a
refusal and the leg continues (the deny rules are measured to render after the seat's own
`read=allow`, and CI now models the engine's own evaluator — transcribed from its source — over
the real rendering, confirming `.env`/`.env.*`/`.envrc` deny and an ordinary file allows; the
refusal itself is exercised by the release ritual's live `--tools read` run, not by the probe).
The CLI prints a Notice for `read` too, naming those three fenced names and asking you to keep
other secrets out.
`grep`, `glob` and `bash` have no per-file fence: opting them in trusts every seat with
everything in the tree, `.env` included — grep returns its contents, glob lists its name — and
the CLI prints a Notice when you opt any of grep, glob or bash in. Keep secrets out of any tree
you point a `bash`, `grep` or `glob` seat at.
With a local tool the seat's engine session is rooted at the project tree, so the engine also
loads that tree's own opencode config, but only when the project is trusted (project-level
engine configuration is not loaded by default; see
[docs/configuration.md § Project-level engine configuration](./configuration.md#project-level-engine-configuration));
do not trust a project, and do not point a local-tools seat at a tree, you do not trust. On a tree run the copy holds
no `opencode.json`, `opencode.jsonc` or `.opencode` folder, so the copy brings no engine
configuration of its own.

`bash` is outside every fence: a bash seat runs commands as you — it can reach the run
directory outside the tree (this run's own records included: the label map that anonymizes the
bench and every review already on disk, so bench anonymity and independence do not hold under
bash), your home directory and the network, and the `webfetch` deny does not bind a shell. Opt
it in only where that is acceptable; the CLI prints a Notice when you do.

### Seats read a copy of the repository

A review run can give its stage-1 seats `read`, `glob` and `grep` on a **copy** of the repository,
so a seat can open the code a finding depends on instead of working from the briefing alone. The
copy is a temporary folder (a "tree snapshot"); a run that makes one is a **tree run**. The seats'
working folder is that copy and nothing else; they never read the live project folder.

**The flags.**

| Flag | The copy is made from |
|---|---|
| `--tree` | The working tree: tracked files, plus untracked files that git does not ignore. Files are read from disk as they are. (The untyped default copies tracked files only; see below.) |
| `--tree-ref <ref>` | The files of a git ref (branch, tag or commit). git objects are read; nothing is checked out. The commit id is recorded. |
| `--tree-from <dir>` | A prepared folder (resolved against the project folder), copied as it is. No git is needed. Each folder is checked again just before it is read; one swapped for a link during the copy is not followed (counted as `not regular files`). A folder the copy leaves out whole (`.git`, `.opencode`, `.ssh`, `.gnupg`, `.config/gcloud`, a record folder) is not entered and is counted once, so one that cannot be read does not stop the copy; any other folder that cannot be read stops it (`Error: --tree-from cannot read <folder> (<code>).`). |
| `--no-tree` (or `--tree=false`) | Nothing: a briefing-only run. `--no-tree` takes no value but a true word; `--no-tree=false` is refused (write `--tree` to require the copy, `--no-tree` alone to stay briefing-only, or drop `--no-tree` for the default). |

Give at most one of the three source flags. `--tree` takes no value: `--tree main` and
`--tree false` are refused (write `--tree=false`, or `--no-tree`), and `--tree-ref` and
`--tree-from` need one. `--no-tree` takes no value either: `--no-tree=<true word>` is
`--no-tree`, a false word is refused (`--no-tree does not take a false value (--no-tree=<word>):
write --tree to require the copy, --no-tree alone to stay briefing-only, or drop --no-tree for the default`), and any other inline value,
or a true or false word written after a space (`--no-tree false`), is refused. Any other word after
`--no-tree` (`--no-tree main`) is not read as its value: it is left as a stray word, and the run
goes ahead briefing-only, as the bare flag says.

**The default.** A **review** run started **from the CLI or the MCP server** inside a git repository gets a copy of
the files git **tracks**, with their working-tree content (uncommitted edits included); a tracked
file deleted from disk is skipped and counted. Files git does not track, ignored or not, are not in
it. The cost: **a new file you have not `git add`ed is invisible to the seats on a default run**;
type `--tree` to include untracked files git does not ignore, or `git add` the file first. This is
a behaviour change in 4.19.0: before it, such a run gave seats no tools. It does not apply to:

- task runs (`--intent task`);
- runs outside a git repository, or where git cannot be run or refuses the folder (one Notice,
  which says `not a git repository` in either case: `this folder is not a git repository, so seats see
  the briefing only; pass --tree-from <dir> to give them a folder to read.`);
- runs with a local `--tools` id (`read`, `grep`, `glob`, `bash`, ...), which
  keep what they had: their seats use local tools on the live project folder, and a copy cannot be
  combined with that. Inside a git repository such a run says so once, on stderr: `Notice: no
  read-only copy of this git repository was made for the seats: this run's seats use local tools on
  the live project folder (--tools read), and the two cannot be combined; pass --no-tree to silence
  this notice.` (naming the run's own `--tools` ids). A review run with `--agent` is refused before
  this point (see [Tool access](#tool-access-per-usage---tools));
- the Council Review GitHub Action. Its working folder is not a git repository, so the default copy
  is not made there; the workflow writes the PR head to a folder and passes `--tree-from` instead,
  unless its caller passes `tree: false` or the copy cannot be made (see [The Council Review GitHub Action reads a copy of the PR head](#the-council-review-github-action-reads-a-copy-of-the-pr-head)).

A `--tools webfetch`, `websearch` or `todowrite` review run is not exempt: it gains `read`,
`glob` and `grep` on the copy as well.

**Runs started through the MCP server.** A review started with `amicus_council_run` inside a git
repository makes the same default copy as the CLI: the files git tracks, current content. The files
a seat opens are sent to that seat's model provider, and the reviews that quote them go to the
judges and the chair.

- **The folder rule.** The copy is made only when the repository's top folder is at or below a
  folder the MCP client opened, a folder `AMICUS_PROJECT_ROOTS` lists, the project folder, or the
  system temp folder. The project folder counts only when it lies at or below one of those, `AMICUS_PROJECT_DIR` or the
  folder the server was started in. None of the folders named here counts when it is or holds your
  home folder. Example: a project that is a subfolder of the repository does not get the copy
  unless the repository's top folder is at or below a folder opened in the client or listed in
  `AMICUS_PROJECT_ROOTS`, or lies under the system temp folder (when that does not hold your home
  folder). The server passes the folders it
  reads from to the run as an internal `--tree-roots` flag; it is not a tool argument.
- **Outside the rule.** The default copy is skipped and the run goes ahead on the briefing alone.
  The recorded reason carries the remedy: `the repository's top folder (<folder>) is not inside a
  folder amicus reads over MCP; open that folder in the MCP client or add it to
  AMICUS_PROJECT_ROOTS`. The log Notice names the same reason and remedy. A typed copy
  (`tree: "working"` or `treeRef`) is refused instead: `the copy of the repository was refused:
  <that reason>; <that remedy>`.
- **A ref needs an ordinary repository.** A ref copy reads git objects, and git can be told to
  read them from another folder. So over MCP, `treeRef` works only in an ordinary repository: one
  whose `.git` is a real folder at the repository's top, with no shared, redirected or linked git
  data. A `.git` pointer file, a linked worktree, a submodule checkout, a clone that shares another
  repository's objects (`git clone --shared` or `--reference`), a `core.worktree` setting, and a
  `.git` folder whose `objects`, `refs`, `HEAD`, `config` or `packed-refs` is a link or whose object store holds one
  are refused, even when what they lead to is inside a folder amicus
  reads over MCP. The refusal is one sentence for every cause and names no folder: `the copy of the
  repository was refused: over MCP a git ref can be read only from an ordinary repository, one whose
  .git is a real folder at its top with no shared, redirected or linked git data; give tree:
  "working" or omit treeRef to review the files on disk, or run the review from the CLI`. The
  default copy and `tree: "working"` are not checked this way: they read the files on disk under
  the top folder. A CLI run has no such limit. The check runs once, before the copy: a process that
  changes the repository between the check and the copy is not caught.
- **Hard links.** Over MCP a working file that has a second name on disk (a hard link) is left out
  of the default copy and of `tree: "working"`, and counted as `not regular files`. A ref copy reads
  git objects, and an object file that is a hard link to another repository's cannot be told from an
  ordinary one (a local clone's objects are all hard links), so `treeRef` over MCP is not protected
  against it. A CLI run copies a hard-linked file as it copies any other.
- **The inputs.** `tree: "working"` also copies untracked files git does not ignore.
  `tree: "none"` sends the briefing alone (the CLI's `--no-tree`). `treeRef: "<ref>"` copies the
  files at a git ref (the CLI's `--tree-ref`). `tree` and `treeRef` are typed: the run fails if
  the copy cannot be made, and they are not accepted together. There is no prepared folder over MCP
  (no `--tree-from`). Task runs never get a copy. A review run with `agent` is refused before
  anything is started (see [Tool access](#tool-access-per-usage---tools)).
- **Where the caller sees the outcome.** `amicus_status` and `amicus_wait` return a `tree`
  field whose `state` is `copied` (with `source`, `files`, `bytes`, and `scope` or `ref`; and `notRegular`, a count,
  when files were left out as not regular files, for example a link, a tracked file deleted from disk
  or, over MCP, a hard-linked file), `skipped` (with
  `reason`), `none` (no copy was made and no skip was recorded, as with `tree: "none"` or a task run) or `pending` (the run has not decided yet). A
  `copied` field also carries `judges: true` when the judges were given the copy, and `judgesSkipped`
  (the reason) when they were meant to read it and did not, or lost it during the run; a run whose
  judges read and then lost the copy carries both. A
  refusal ends the run with status `error`; its reason names why (a folder-rule refusal is the sentence
  above), and the `tree` field's `state` reads `none`.
- **Measured.** The copy on an MCP-started run was measured on Windows by hand. A keyless canary
  repeats the measurement in CI on ubuntu. macOS and the environment a real desktop client gives
  the MCP server (its working folder and temp folder) are not measured.

**The copy is of the repository's top folder**, wherever in the repository the run starts, not of
the folder the run started in. `git rev-parse --show-toplevel` decides it, and
`GIT_CEILING_DIRECTORIES`, if you set it, is honoured. The default prints both Notices below on
stderr; a typed flag prints only the second. They are printed once the engine door has accepted the copy, never before: a default copy the engine
door drops prints only the skipped Notice (below), and a typed tree the engine door refuses prints only
its refusal. A later check of another input (an unknown `--intent`, say) can still refuse the run after
they are printed.

```
Notice: this review run is inside a git repository, so seats get a read-only copy of the files git tracks there by default (their current content, uncommitted edits included; more of the repository is sent to the model providers than the briefing alone). New files not yet added to git are not in the copy: pass --tree to include them, or --no-tree for a briefing-only run. Copied: <repository top> (<n> files).
Notice: seats can read a copy of <source> (<n> files, <n> bytes; withheld: <counts>) with read, glob and grep; it is removed when the run ends.
```

`<source>` is `the tracked files of the working tree` (the default), `the working tree (untracked
files included)` (a typed `--tree`), `<ref> (<first 12 characters of the commit>)` or `the folder
<dir>`. `<counts>` lists only the non-zero kinds, in this order and with these labels: `secret`,
`engine-config`, `instruction`, `git`, `amicus record` (or `amicus records`), `not regular files`,
`unreadable`, `unsafe names`, `missing from this clone (git has no content for them here)`; when
none is non-zero, `withheld: <counts>` reads `nothing withheld`. `run.json`, the coverage record and
the coverage line say which working-tree copy it was (`scope`: `tracked` or `all`; the line reads
`working tree, tracked files only` or `working tree, untracked files included`).

A `--tree-ref` copy of a **partial clone** can name committed files whose content the clone does
not have (git is told not to fetch them). They are not copied, the run goes ahead, and they are
counted as `missing`: in the notice, as `missing` in the `tree` record of `run.json` and the
coverage record, and on the coverage line (`<n> missing from the clone`). The seat sentence already
tells the seat to report what it could not see.

**When the default cannot be built, the run goes ahead without it.** An untyped default never
refuses a run that worked before. The run proceeds briefing-only and prints one Notice,
`the working-tree copy a review run makes by default was skipped (<reason>), so the seats have no read access this run and see the briefing only; pass --tree to make the copy a hard requirement, or --no-tree to silence this notice.`
The reasons include: the copy is over the caps (below); git is older than 2.45 and the repository
is a partial clone (that notice ends `; pass --no-tree to silence this notice.` with no `--tree` advice, because `--tree` would be refused for the same reason: the reason in its brackets already ends `use --tree-from <dir> on a prepared folder, or upgrade git to 2.45 or later`); git failed or timed out (60 seconds per git call); no temporary folder could be
made; the copy would hold no files; one of this run's own record paths (`--out-dir`,
`--claude-review`, `--coverage`) holds the whole repository; the source lies inside a folder the copy
leaves out whole (below); any other failure to build the copy
(the notice prints the reason); and, only for the default, that the repository's top folder is, or
contains, your home folder (a dotfiles repository would otherwise send personal files to every
provider), or that amicus could not determine your home folder (the system gave no home folder,
for example a container with no `HOME` and no user entry), so it cannot rule that out.
**A typed `--tree`, `--tree-ref` or `--tree-from` refuses for every reason above except the
two home-folder ones** (exit 1, `BAD_ARGS`, a message starting `Error: ` that names the flag), before
anything is launched or spent. A typed `--tree` in a repository that holds your home folder copies
it, subject to the caps: that is how a dotfiles user opts in.
The same holds at the engine door, for **any** refusal of a default copy there (its folder is
unusable, its source is unknown, the placement rule below, a `.git` above it, the engine cannot list
its tools or does not declare one of them, or the engine rendered the council agents differently
from what the run registered, for example because a project's `opencode.json` adds an
`external_directory` rule to them). The copy is removed and the same launch checks run once more for
the run with no copy. If they pass, the run goes on exactly as with `--no-tree` (no tree tools, no
tree sentence, coverage `briefing-only`), with the same skipped Notice naming the first refusal by a
short reason chosen for that refusal (for example `the engine re-added access to its tool-output
folder for amicus's council-seat agent, so that agent would not be confined to the copy`), never the
refusal's own sentence, which is written for a run that stops. If
they refuse too, the run stops with that refusal (the one a `--no-tree` run would get), and no tree
Notice is printed. This happens at most once per run. A typed tree is refused there, as below.

**What the copy leaves out, and why.** Each is counted and named in the notice.

| Left out | Why |
|---|---|
| Secret files: names matching `*.env`, `*.env.*`, `*.envrc`; and common credential files: `.npmrc`, `.netrc`, `_netrc`, `.pypirc`, `.git-credentials`, `.gitcookies`, `.dockercfg`, `.htpasswd`, `.terraformrc`, `.yarnrc`, `.yarnrc.yml`, `secrets.yml`, `secrets.yaml`, `secrets.json`, `credentials.json`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `id_ecdsa_sk`, `id_ed25519_sk` (their `.pub` halves are kept), any `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.tfvars`, `*.tfvars.json`, `*.tfstate`, `*.tfstate.backup`, `.aws/credentials`, `.docker/config.json`, `.kube/config`, `.claude/settings.local.json`, and the whole `.ssh/`, `.gnupg/` and `.config/gcloud/` folders | They hold credentials. Names are compared case-insensitively at every depth; a rule that names a parent folder (`.aws/credentials`, `.kube/config`, `.docker/config.json`, `.claude/settings.local.json`, `.config/gcloud/`) also matches when that parent is the source folder itself (`--tree-from ~/.aws` leaves `credentials` out). **Other secrets, such as a key or token written inside an ordinary source or config file, are not detected and are copied.** For example `gradle.properties` is copied: it is an ordinary build file in most projects, but it can hold signing keys or tokens. |
| Engine configuration: `opencode.json`, `opencode.jsonc`, any `.opencode` folder | A copy's own engine configuration would merge into the seat's agent. |
| Instruction files: `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md` | The engine would load them as instructions to the seat. |
| The `.git` folder (any path with a `.git` segment) | History and repository configuration are not the files under review. |
| Anything that is not a regular file: links, devices, sockets, submodule entries, a tracked file deleted from disk | No link is followed, so a link cannot point a seat outside the copy. |
| Untracked files that git ignores (working-tree copies only: build output, installed dependencies); on the default copy, every untracked file | They are not source; the default copies what git tracks. A `--tree-ref` copy holds the files of whatever commit the ref resolves to, a stash entry included (`stash^3` holds a stash's untracked files), and git's ignore rules are not applied to it. |
| amicus's own records (below) | A seat must not read another reviewer's opinion, an earlier verdict or the label map that anonymizes the bench. |
| Files that could not be read, files whose copy could not be written whole, and git paths whose names the platform cannot hold (a backslash, a colon, a NUL byte, bad UTF-8) | Skipped and counted as `unreadable` (the first two) and `unsafe names`. A copied file is whole or absent: a write that fails part-way removes what it wrote. |

amicus's own records are: this run's `--claude-review` file, `--out-dir` folder (or the default run
folder) and `--coverage` file (left out by path, even before they hold anything); `.claude/amicus_sessions/`;
and records found by what a folder holds, whatever it is called:

- a folder that directly holds an amicus `run.json` (a `type` of `council-run` and a `runId`) or
  `verdict.json` (an `overallVerdict` key, or the shape older releases wrote: `schemaVersion`,
  `runId`, `findings`, `streetCred`) is left out whole;
- a `*-council` or `*-council-<n>` folder that holds `review-*.md` files is left out whole;
- a folder named `council-` plus eight hexadecimal digits (the name amicus gives a run folder) that
  directly holds one of the files the council writers put there (the names listed for the top of the
  source, below; a `run.json` or `verdict.json` counts only with a record's content) is left out whole;
  the name alone leaves nothing out, so an empty `council-deadbeef/` or one holding only your notes
  is copied;
- at the **top of the source** only the record files are left out, plus, when one of them is
  confirmed as a record, the files amicus and the second-opinion skill write beside it:
  `spawn.pid`, `briefing.md`, `briefing-stage1.md`, `coverage.json`, `bundle-stage2.md`,
  `chair-packet.md`, `chair-output.md`, `tally-input.json`, `tally.json`, `tally-provisional.json`,
  `debate.json`, `revote-bundle.md`, `report.html`, `debug.log`, `events.jsonl`, `decisions.json`,
  `report.md`, `answer.md`, `crossreview-matrix.md`, `verdict.md`, files named `review-*.md`,
  `judge-*.md`, `rebuttal-*.md`, `revote-*.md` and `_tmp-*.md`, the leftovers `run.json.corrupt-*`
  and `.<name>.<pid>.<12 hex digits>.tmp`, and a `_scratch/` folder;
- a `run.json` or `verdict.json` that cannot be judged (a link, unreadable, over 8 MB, or a git
  object that is missing) is treated as a record (at the top of the source it leaves out only
  itself);
- record files that `.gitignore` hides are looked for on disk for a working-tree copy, at the top of
  the source and in every folder above a copied file, so a folder whose `run.json` git ignores is
  still left out, its subfolders included, and an ignored record at the top takes the writers' files
  and `_scratch/` with it even when every copied file is in a subfolder;
- the names `run.json` and `verdict.json` are matched in any case (`Run.json`, `VERDICT.JSON`) wherever
  the source's own listing names the file (every tracked or listed file, every file of a `--tree-ref`
  or `--tree-from` copy, and a council-named folder at or above the source). Two checks look a name up
  on disk instead, exactly as written: the ignored-file lookup just above and the folders-above check
  below. On Windows and on a default macOS volume (case-insensitive) they find any case; on a
  case-sensitive filesystem (Linux, say) a git-ignored marker, or one in a folder above the source,
  spelled in another case is not found;
- a `--tree-ref` copy reads each candidate `run.json` and `verdict.json` once; those bytes count
  against the byte cap and the files against the file cap, so a ref copy can be refused for that.

This can hide a file of your own that has one of those names and a record's content, or that sits
beside a record at the top of the source (a `report.html` of yours next to a run's); the notice
shows the count (`amicus records`). A folder you named `council-notes` is kept. **The briefing
file is not left out** (its text is already in every seat's prompt, and it may be the very file
under review), unless it sits inside a folder that is left out, such as the run folder or
`--out-dir`, or beside a confirmed record at the top of the source.

**A source inside a folder the copy leaves out whole is refused.** The rules above judge paths below
the source folder, so the source's own location is judged too, on its physical path (links resolved;
names compared case-insensitively): a `--tree-from` folder, or a repository top, that is or lies
inside a `.ssh`, `.gnupg`, `.git` or `.opencode` folder, `.config/gcloud`, `.claude/amicus_sessions`,
or a council record folder (a `council-<8 hex>` folder holding a writer's file or a record, or a
`*-council[-<n>]` folder holding a `review-*.md`) is refused: `the source folder <folder> is or lies
inside <folder> (<rule>), a folder amicus leaves out of every copy, so it will not copy from inside it;
choose a source folder outside it`. A record folder of any name counts too: every folder above the
source, up to the filesystem root, is checked for a `run.json` or `verdict.json` directly in it, judged
by its content as above (one that cannot be judged counts), and one that holds an amicus record refuses
a typed source with `the run.json in <folder> is an amicus record, so that folder is an amicus record
folder, which amicus leaves out of every copy, and the source folder <folder> lies inside it, so it will
not copy from inside it; choose a source folder outside it, or move that file away` (`verdict.json` the
same; a file that cannot be judged says `cannot be read, which counts as an amicus record`). The file's
name and folder come first, so the default's Notice, which cuts its reason at 400 characters, keeps them.
The default copy is skipped with the same sentence up to `lies inside it`, and its Notice ends
`...see the briefing only; move or delete that run.json, or pass --no-tree to silence this notice.`
(nobody chose the default's source, so choosing another is no remedy). So an amicus `run.json` left in your home folder refuses every source below it; an ordinary
`run.json` refuses nothing. A folder above the source that amicus cannot check (an error other than
"not there") refuses with `amicus cannot check whether <folder>, a folder above the source folder
<folder>, holds an amicus record (<error code>), so it will not copy from below it; choose a source
folder elsewhere` (a council-named folder at or above the source that cannot be listed gives a
sentence of the same kind); on the default the first of these stops at `below it` and the Notice ends `...make
that folder readable, or pass --no-tree to silence this notice.` A typed flag refuses with these; the
default is skipped with them in its Notice.
Record folders below the top of the source are left out by the rules above, and the rest of the
source copies as before. An ordinary folder whose path holds none of these copies as before.

**Caps.** The copy is refused when it would hold more than 20,000 files or 200 MB. Raise the caps
with `AMICUS_TREE_MAX_FILES` and `AMICUS_TREE_MAX_MB` (positive whole numbers; any other value is
ignored and the default kept). The refusal names the cap, the count found so far and both
variable names.

**Where the copy lives, and when it goes.** Under the system temporary folder, in a folder named
`amicus-tree-` plus six random characters, with a small owner file beside it
(`amicus-tree-<six>.owner.json`, holding the owning process id and start time; it sits outside the
folder, so no seat can read it). What keeps other local users out is the temporary folder's own
protection: on Linux and macOS the folder is made with mode 0700; on Windows it inherits the
temporary folder's access list, which on a per-user `%TEMP%` gives your account, SYSTEM and
Administrators access only (measured with `icacls`). A shared or world-readable temporary folder
removes that protection. Any process of your own account can read the copy. It is removed
when the run ends, on a normal exit, an error, or a forced exit of the process. A run killed hard
(power loss, `kill -9`) runs no cleanup and leaves its folder behind; the next run that makes a
copy removes such a folder only when its owner file is there and readable, its owning process is no
longer running, and it is more than 24 hours old. An owner file whose folder is already gone is
removed under the same three conditions. A folder with no owner file is never removed, and
neither is the copy of a run that is still going, however long it takes. A process id the system
has since given to a new process counts as running, so such a copy stays until that process exits. amicus does not write the copy's path
or its files into a prompt or a record itself. What a seat chooses to quote from a file it opened,
or a path its tool results showed it, can appear in its review, and so in what the judges and the
chair receive and in the report. The path may also appear in a stderr notice or refusal. The run
folder may stay inside the project on a tree run (the seats never read it; see the placement rule
above).

**What is sent to the model providers.** More than a hand-packed briefing sends. A seat chooses
which files to open. The file names and file contents its `read`, `glob` and `grep` calls return
are sent to the provider that seat's model runs on, under that provider's privacy policy (a local
model provider keeps them on your machine). A seat's review may quote what it opened, and the
reviews go to the judges and the chair, so quoted excerpts and file names can reach their
providers too, which can be other providers than the seat's. By default the judges and debate legs
also open files in the copy themselves, and what they open goes to their own providers (see
[Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy)). Secret-named files
are left out, but a secret inside any other file is not. To send the briefing alone, pass
`--no-tree`. See [PRIVACY.md](../PRIVACY.md).

**Run time and cost.** Seats that read take longer. In one pre-release probe, with seats reading
a clone through `--tools` before the snapshot existed, a run with a glm seat took 11 to 20
minutes against about 7 for a briefing-only run (eight runs), and the runs of a kimi arm took 11 to
42 minutes. Cost depended on the model: one tool-using seat leg cost $0.19 to $0.97 (glm) or $0.96
to $6.50 (kimi); the eight glm runs cost less in total than the briefing-only baseline, and the
kimi arm cost 2.9 times it. These are single-probe figures, not a promise for your repository or
models; the time to build the copy is not in them. A seat whose alias or model id starts with
`kimi`, or has `kimi` right after a `/` or `-`, also prints
`Notice: <alias> did poorly as a tool-using seat when measured (timeouts, lost seats, cost); consider another model for that seat, or --no-tree.` (`<alias>` is the seat as typed, and the run goes ahead).

**Refusals** (typed flags; each is raised before the run folder is written, with
`BAD_ARGS`):

- more than one of `--tree`, `--tree-ref`, `--tree-from`: `--tree, --tree-ref or --tree-from name one source for the seats to read; give at most one of them`;
- a tree flag with `--no-tree` or `--tree=false`: `--no-tree (or --tree=false) turns the copy off while <flags> asks for one: the two contradict; give one of them`;
- a tree flag with `--agent` (only a task run gets this far; a review run with `--agent` is refused first): `--tree, --tree-ref or --tree-from cannot be combined with --agent: the override runs every leg on the engine's own agent with that agent's own tool set, not on the copy; drop one of them`;
- a tree flag with a local `--tools` id: `a tree run already gives seats read, glob and grep on the copy, so --tools <ids> would also open the live project folder; drop it (webfetch, websearch and todowrite may stay)`;
- a tree flag with `--intent task`: `--tree, --tree-ref or --tree-from apply to a review only: a task run cannot read a copy; drop --intent task or the tree flag`;
- `--tree` given a value: `--tree=<value>` with anything but a true or false word gives `--tree takes no value (or true, false): name a ref with --tree-ref <ref> or a folder with --tree-from <dir>`; a boolean-looking word after it (`true false 1 0 yes no on off y n`) gives `--tree does not take a separate value: write --tree=false to turn it off, name a ref with --tree-ref <ref> or a folder with --tree-from <dir>`; any other word after it (`--tree main`) gives `--tree takes no value, but 'main' follows it: name a ref with --tree-ref <ref> or a folder with --tree-from <dir>`;
- `--no-tree` given a value: a false word gives `--no-tree does not take a false value (--no-tree=<value>): write --tree to require the copy, --no-tree alone to stay briefing-only, or drop --no-tree for the default`; any other inline value but a true word gives `--no-tree takes no value (or true): write --no-tree alone for a briefing-only run, or --tree to require the copy`; a true or false word after it (`--no-tree false`) gives `--no-tree does not take a separate value: write --no-tree alone for a briefing-only run, or --tree to require the copy` (any other word after it is left as a stray word, and the run goes ahead briefing-only);
- `--tree-ref` or `--tree-from` with no value, a value starting with `-`, or a `--tree-from` that is not a readable folder;
- a source that is not a git repository (`--tree`, `--tree-ref`), or a ref git cannot resolve;
- git older than 2.45 on a partial clone: `this git is older than 2.45 and the repository is a partial clone, so amicus cannot stop git fetching from its remote (which would run commands from the repository's own config); use --tree-from <dir> on a prepared folder, or upgrade git to 2.45 or later`. A partial clone could otherwise fetch from its remote and run the repository's transport commands; git 2.45 and later is told not to fetch. A partial clone here means the configuration git uses for this repository sets `extensions.partialClone` to any value but an empty one (the value names a remote, so `false` counts too), or sets a `remote.<name>.promisor` to true. amicus reads that configuration as a whole, and a value in any scope counts: the repository's own config, a file it includes (`include.path`, `includeIf`), and your global or system config, because git can use a promisor remote configured there for this repository. So on such a git a repository is refused when your global config alone sets one; `--tree-from`, or git 2.45 or later, is the way through. A config read that fails counts as one;
- a copy over the caps, or that would hold no files (`... would give the seats a copy with no files to read; name a source that holds files`), or whose source is held by one of this run's own record paths;
- a source that is or lies inside a folder the copy leaves out whole (`the source folder ... a folder amicus leaves out of every copy, so it will not copy from inside it; ...`, above).

The engine repeats the combination refusals and adds refusals for a tree whose folder is unusable
(not an existing folder given by an absolute path), a tree with no known source, and four
placement cases: the run folder inside the copy, the live project inside the copy, and the copy
inside the project or inside the run folder. It adds one more: a tree run whose engine cannot list its tools is refused
(`a tree run gives its seats read, glob and grep on the copy, but the run's engine did not list its tools ... nothing was launched`),
because seats promised read access that cannot be confirmed would fail silently. `--no-tree` is the
way through that one. These engine-door refusals, and the engine-rendered verification's, apply to a
typed tree; an untyped default copy refused there for any reason falls back to a briefing-only run
with the skipped Notice instead, when the same run with no copy passes those checks (see "When the
default cannot be built" above).

**git.** The only program amicus runs for a copy is `git`, found on `PATH` by absolute path and
never through a shell (a `.cmd` or `.bat` shim is refused). Every call carries
`-c core.fsmonitor=false -c core.hooksPath=` and `GIT_OPTIONAL_LOCKS=0` and
`GIT_TERMINAL_PROMPT=0`; GIT_* variables of your environment other than `GIT_CEILING_DIRECTORIES`
are not passed on. Submodule contents are not in the copy. Git LFS: a `--tree-ref` copy reads git
objects, so an LFS file is its pointer text; a working-tree copy holds whatever is on disk.

**Confinement, and what was measured.** On a tree run the seats read the copy and nothing else.
The engine refuses a seat's `read`, `glob` and `grep` aimed outside the copy (an absolute path, a
`..` path, a sibling folder, a file under your home folder, a skill folder). One engine folder was
an exception before 4.19.0: the engine's own tool-output folder
(`<data>/opencode/tool-output`, where it keeps cut-off tool results of your other sessions) stayed
readable because the engine adds an allow for it after the seat's deny. Every council seat now
denies that folder by name (see Engine-rendered verification above), so a seat can no longer read
it. A cost: a `webfetch` seat can no longer read back the saved full copy of a long page; it keeps
the first 2,000 lines or 50 KB it was shown. Limits of the measurement: it was made by hand on
Windows with opencode 1.18.15; on Linux the same checks run in this repository's CI canary
(`tests/seat-confinement-canary.integration.test.js`); on macOS they have not been run. It rests on
engine behaviour found by measurement, not on a documented engine guarantee. The launch check and
the canary watch only the mechanisms measured here (the `external_directory` rules and a `.git` above
the copy); a future engine could widen a seat's access through a mechanism they do not watch, such
as another permission key or a new way of choosing a seat's project folder. If a future engine
re-adds access to its tool-output folder, the launch check refuses the run (`the engine re-added access to its tool-output
folder, so the seat is not confined; amicus refused the run`), naming both folder patterns.

**The copy must not sit inside a git repository.** The engine walks up from a seat's folder for a
`.git`, takes the repository it finds as that seat's project, and treats every path inside it as
inside: the seat's deny never fires there. Measured with opencode 1.18.15 at zero spend
(`scripts/probe-seat-layouts.js`, pinned by the same canary): a copy under a folder holding a `.git`
let the seat read, list and search that whole folder and its other subfolders, while a copy directly
under the temporary folder with no `.git` above it was confined. So before any copy is made, amicus
checks the temporary folder and every folder above it for a `.git` (folder or file); if one is
there, a typed `--tree`, `--tree-ref` or `--tree-from` refuses (`the folder for the copy sits inside a
git repository (<folder> holds .git); the engine would treat that whole repository as the seats'
project, so the seats would not be confined to the copy`, with the hint to set `TMP` and `TEMP` on
Windows, or `TMPDIR`, to a folder outside any git repository for that run), and the default copy is
skipped with that reason in its Notice, which carries the same remedy in place of the `--tree` tip
(`...see the briefing only; for this run, set TMP and TEMP (Windows) or TMPDIR to a folder that is not inside any git repository, or pass --no-tree to silence this notice.`).
A folder amicus cannot read to check (a permissions error) counts as holding a `.git`, and is then
named honestly: `the folder for the copy sits under a folder amicus could not check for a .git
(<folder>), so it cannot show that the seats would be confined to the copy`. The engine side checks the copy's folder again before seats
launch; a `.git` created above the copy after that check, while the seats run, is not caught. Likewise
each source file is checked to be a regular file, not a link, then opened and checked again: the file
opened must be the one checked (the same identity on disk). A file swapped for a link or for another
file between that check and the read is left out and counted as `not regular files`, and so is a file
whose identity the file system reports as 0. The check rests on the file id the file system reports: on
a file system that gives distinct files the same non-zero id it cannot tell a swap; which file systems
do so was not measured (on NTFS, on Windows 11 on 2026-12-10, 50 of 50 replaced files got a different
id, which the check refuses). A folder above it swapped for a link between amicus's check of that
folder and its check of the file is still followed: someone who can write to the source folder while
the copy is made could put another file's content
into it. A home folder that is itself a git repository (a dotfiles repository) is the common case,
since the temporary folder often sits under it.

### Judges and debate legs read the copy

On a review run that gives its seats a copy, the Stage-2 judges and the debate defence and re-vote
legs work in the same copy with `read`, `glob` and `grep` (the `council-judge` agent, see
[Tool access](#tool-access-per-usage---tools)), so a judge can open the code a finding depends on
instead of taking the review's word for it. This is the default whenever the run has a copy, from
the CLI and over MCP. The chair, the repair legs (judge and debate repairs included) and every leg
of a run with no copy have no tools: they see the reviews and the briefing material only. The
reviews may quote what a seat opened.

**The flags.**

| Flag | Effect |
|---|---|
| none | Judges and debate legs read the copy when the run has one. A run with no copy is unchanged. |
| `--no-tree-judges` (or `--no-tree-judges=<true word>`, `--tree-judges=<false word>`; MCP `treeJudges: false`) | Judges and debate legs get no tools, as before #307 step 4. Never refused for want of a copy. |
| `--tree-judges` (MCP `treeJudges: true`) | Judge reading is a requirement. Refused before anything is launched or spent when the run has no copy: `Error: --tree-judges lets judges read the copy the seats read, but this run has no copy (<reason>); nothing was launched`, where `<reason>` is `--no-tree was given` (or `--tree=false was given`, naming the value typed), `a task run makes no copy`, `a local tool (<ids>) reads the live folder, not a copy`, or the reason the default copy was skipped. |

`--tree-judges` with `--no-tree-judges` is refused: `--tree-judges and --no-tree-judges contradict
each other; give one`, or, when `--tree-judges` was given a false word, `--tree-judges=<value> and
--no-tree-judges both turn judge reading off; give one of them`. Both flags read an inline value in
any case: a true word is `true`, `1`, `yes`, `on` or `y`; a false word is `false`, `0`, `no`, `off`
or `n`. `--tree-judges=<true word>` is `--tree-judges` and `--tree-judges=<false word>` is
`--no-tree-judges`. `--no-tree-judges=<true word>` is `--no-tree-judges`; a false word is refused:
`--no-tree-judges does not take a false value (--no-tree-judges=<word>): write --tree-judges to
require judge reading, or drop --no-tree-judges for the default`. Any other value is refused before
anything is launched (`--no-tree-judges takes no value (or true): write --no-tree-judges alone to
turn judge reading off, or --tree-judges to require it`), and so is a true or false word written
after a space (`--no-tree-judges does not take a separate value: write --no-tree-judges alone to
turn judge reading off, or --tree-judges to require it`); any other word after it is left as a
stray word, and judge reading is off, as the bare flag says. With a typed `--tree` on the same
command line, any word left over is refused instead, with `--tree`'s own sentence (`--tree takes
no value, but '<word>' follows it: ...`).
A saved pack cannot carry either flag, so a run from a pack reads by default.

**What is sent to the model providers.** The judges are the models that reviewed as seats, and a
judge may open files it did not open as a seat. The file names and file contents its tools return
go to the provider that judge runs on; a debate leg's go to the provider of the model it runs on. A
debate defence leg's written argument, which may quote a file it opened, goes to the judges that
re-vote on its finding (in `revote-bundle.md`), and a claim it amends also goes to the chair (in the
chair packet's debate outcomes), so that text can reach their providers too. What a judge writes with
its votes goes to the chair too, and so does the reason it gives for a re-vote, so a file it quotes
there can reach the chair's provider. A
judge or debate leg never has `webfetch` or `websearch`, whatever the seats were given. With
fallback on (`--fallback`, or `fallbacks.enabled`; off by default), a judge whose model fails on a
rate limit or an overload can be replaced by another model from its fallback chain. That model may
run on a provider no seat used, and its route is resolved under the run's gateway setting
(`--gateway direct` or `--gateway openrouter`, else `routing.prefer: "openrouter"`): under such a
setting a chain entry that cannot be routed is skipped for the next one, and with automatic
routing one that cannot be routed ends that judge's substitutions; either way the run's
`fallback-skipped` note names it. It opens the copy as the judge it replaces would have.
Debate legs are not substituted. To keep judges and debate legs off the copy, pass
`--no-tree-judges`. See [PRIVACY.md](../PRIVACY.md).

**What a reading leg is told.** A reading judge's bundle opens with `Your working folder is a copy of
the project under review. You may open files in it with read, glob and grep to check a claim, and
you have no other tools. Before you agree with a finding rated major or blocker, open the code it
depends on, unless the material the reviewers were given, when it is included at the end, settles
the claim (a diff that shows the change, for example): a claim the material settles needs no file.
If you can check a claim neither from that material nor in the copy, because the file is not in the
copy or you could not open it, vote unverifiable; a file missing from the copy is not proof that it
does not exist. When you have finished checking, write your answer, beginning with A1:` in place of
the no-tools preamble; the rest of the bundle, the capped briefing material included, is unchanged.
A reading debate leg gets the same first two sentences, then `If you cannot check a claim, say so in
your reason; a file missing from the copy is not proof that it does not exist. When you have finished
checking, answer with the JSON block.` A debate leg's message carries no material, only the claim,
the dispute reasons and the raiser's response, so it has no exemption: a raiser's quoted code is not
a check. Every leg that works in the copy, seats included, is told `Project: the folder
you are working in (a copy of the project under review)`; a seat that works in the live project (a
run with a local `--tools` id and no copy, review or task) is told `Project: the folder you are working
in (the project itself, not a copy)`; the copy's path is not put in any prompt or report.

**When the judges cannot read.**

- **The launch check cannot confirm the judge agent** (the engine did not register it, or rendered it
  differently). A run that typed neither flag keeps the seats' copy, runs its judges and debate legs
  with no tools, records `treeJudgesSkipped` in `run.json`, and prints one Notice: `Notice: judges
  could not be given read access to the copy (<reason>), so this run they see the reviews and the
  briefing material only; the seats still read the copy. Pass --tree-judges to make judge read access
  a hard requirement, or --no-tree-judges to silence this notice.` A typed `--tree-judges` is refused
  with the launch check's refusal, before anything is launched.
- **The copy is gone when a judge or debate leg starts** (a temporary-file cleaner removed it, for
  example). Judging, a judge relaunch and each debate launch check first. From that point the judge
  and debate legs run with no tools and the no-tools wording, and `run.json` records
  `treeJudgesSkipped`. If no judge wave was launched with read tools before the copy went, `run.json`
  drops `treeJudges` and the coverage record's judge tools are emptied; if one was, both stay as they
  were, because what those judges opened has already gone to their providers. One line on the
  `judge-tree-lost` channel says so, starting `judges could not read the copy —` and naming the stage,
  with `Try: run again; if a cleaner removes temporary files during long runs, exclude the amicus copy
  folder.` On a run that took the default it is a `Note:` (`kind: "info"`) and the exit code does not
  move; with a typed `--tree-judges` it is a `Notice:` and the run exits 2.
- **The copy is gone when a wave that read returns.** The run checks again after the judge wave,
  after a judge relaunch that read and after a debate round that read, before the run removes the
  copy itself at its end. Found gone, it is the same path with the reading kept on the record
  (`treeJudges` and the coverage record's judge tools stay, beside `treeJudgesSkipped`), and the line
  says the copy was gone when that wave ended and that some legs in it may not have been able to
  open files. Legs after it run with no tools.

**Where the outcome is recorded.** `run.json` carries `treeJudges: true` when the judges were given
the copy, and `treeJudgesSkipped` with a `reason` when they were meant to read it and were not, or
lost it. A run whose judge wave read the copy and then lost it carries both. The `tree` field of
`amicus_status` and `amicus_wait` carries the same as `judges: true`, `judgesSkipped`, or both. In
the `Coverage:` line the judges' part reads `judges: glob, grep, read` in place of `judges: no tools`.

**Unchecked can appear more often.** A reading judge is told to vote `unverifiable` when it can
check a claim neither from the material it was given nor in the copy, for example one that rests on
third-party code, facts outside the code or runtime behaviour, so such runs can put more findings in the Unchecked tier. Reading does not lift a
raiser's `unchecked` mark: two agreeing peers lift it only when the judges were given the whole
material (see the tier cascade under [`amicus council tally`](#amicus-council-tally)).

**Run time and cost.** Reading judges and debate legs take longer and cost more. Measured on one
repository on Windows on 2026-12-10: a reading judge leg cost about $0.15 and took about 5 minutes
with about 30 tool calls; a debate defence or re-vote leg cost about $0.04 and took 80 to 95
seconds; two whole runs with debate cost $1.04 and $1.44 and took 20 to 25 minutes. These are
figures from one measurement, not a promise for your repository or models.

**What reading does not do.** A judge that can open the code is not a check that a finding is true.
In that measurement a judge opened the file a false claim rested on and still agreed with it, and one
model opened no files when the briefing already carried the source it needed. The judge agent's
confinement to the copy rests on the same engine behaviour as the seat agent's. On Windows it was
measured by zero-spend probes (24 of 24 cases gave the same outcome for the judge agent as for the
seat agent) and two paid end-to-end runs on 2026-12-10; on Linux, the keyless canaries in CI
(`tests/seat-confinement-canary.integration.test.js`) run the judge agent through the same probes
as the seat agent; macOS runs the unit suite only.

### The Council Review GitHub Action reads a copy of the PR head

The Council Review workflow (`.github/workflows/council-review.yml`) gives its seats a copy of the
repository at the pull request's head commit, by default. Seats open files in it with `read`, `glob`
and `grep`, and the judges and debate legs read it too, as on any run with a copy (see
[Seats read a copy of the repository](#seats-read-a-copy-of-the-repository) and
[Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy)). The chair opens no
files.

**How the copy is made.**

- The job checks out nothing and runs nothing from the pull request. The briefing step fetches the
  base branch and the PR head into a bare git repository under the runner's temp folder. The next
  step writes the head commit out as plain files with `git archive`, from those git objects, into a
  fresh folder under the runner's temp folder, and the run step passes that folder to
  `amicus council run` with `--tree-from`. No PR file is written to the run folder, and none is
  executed.
- The pull request's own `.gitattributes` cannot hide, rewrite or re-encode a file in the copy: the
  step turns `export-ignore`, `export-subst`, `ident`, `text`, `filter` and `working-tree-encoding`
  off for every file before it writes the copy.
- Links are deleted after the files are written. A submodule is an empty folder. A Git LFS file is
  its pointer text.
- The size is checked from git's file listing before anything is written: a head of more than 20,000
  files or 200 MB is not written out.
- amicus then makes its own copy from that folder, as for any `--tree-from`, and leaves out what it
  leaves out of every copy: see the table under "What the copy leaves out, and why" in
  [Seats read a copy of the repository](#seats-read-a-copy-of-the-repository).

**What is sent to the model providers.** The file names and file contents a seat's, judge's or
debate leg's tools return go to the provider that model runs on, in addition to the briefing. See
[PRIVACY.md](../PRIVACY.md).

**Turning it off.** `tree` is a `workflow_call` input, default `true`. A caller that passes
`tree: false` gets the briefing-only review: no copy is made, and the council reads the briefing
(the pull request's title and description, its list of changed files, its diff, and context the
workflow adds: the env blocks of changed workflow files and, on a release pull request, recent
commit subjects). A caller that does not pass `tree` gets the copy once it runs a version of the
workflow that has it. This repository's own pull requests run the workflow through its
`pull_request` trigger, which passes no inputs, so the copy is always asked for; such a run is
briefing only when the copy cannot be made or is refused.

**When the copy cannot be made or used.** The run goes ahead briefing only and says so in three
places: a warning on the workflow run that names the cause, the coverage line (below), and
`tree-fallback.json` (`{"cause": "<the cause>"}`) in the run folder, which the evidence artifact
holds. The causes: the unpack folder is not outside the run's folders; the head is over the size
cap; it could not be read or unpacked; the pull request's head changed after this run started (the
head the job fetched is not the commit the check is published on, because the pull request was
pushed in between); the installed amicus has no `--tree-from`; or amicus refused
the first launch, for any reason, before starting anything, in which case the run is launched once
more without the copy, and the evidence artifact keeps the refused launch's output in
`refused-first-launch/cli-stdout.json` (if that file cannot be written, a notice on the workflow run
says so and the second launch goes ahead). The second launch passes `--no-tree` when the installed
amicus's help names that flag, and no tree flag otherwise; the job's folder is not a git
repository, so it makes no copy either way. The second launch happens only when the workflow can
confirm that nothing was dispatched or spent: both spend ledgers (the job's amicus configuration
folder's and the run folder's) are absent or empty, and the run record, if one was written, shows
status `error`, no stage and no cost. When a run record was written, it also needs that `run.json`
(and `events.jsonl`, if present) moved aside into `refused-first-launch/`. When any of that fails,
there is no second launch and the job fails with the first launch's refusal.

**The coverage line.** The PR comment's footer and the check summary carry one line saying what the
council could read. It is composed from the `coverage` record in `verdict.json` and from what the
unpack and run steps recorded:

- `coverage: seats and judges could read a copy of the repository at the PR head (<n> files, <n> MB)
  with glob, grep and read` when the judges were given the copy and the verdict's `runStats` shows at
  least one judge that completed; `coverage: seats could read ...; no judge completed` when the
  judges were given the copy but no judge completed; `coverage: seats could read ...; judges had no
  tools` when the judges were not given the copy;
- `coverage: briefing only`, followed by `: the council could not run with its copy, <cause>` when the run fell
  back;
- `coverage not known` when the record does not show either, or when the judges were given the copy
  and the verdict has no `runStats` list to say whether any of them completed.

When the verdict carries a `coverage` record, the first two forms end with how much of the diff was
shown (`· diff shown: <n> of <m> bytes, <n> of <m> files`, or `, diff totals not declared`). When
the judges' material was cut, the line also keeps the existing judge-material clause
(`, judge material: <n> of <m> characters`). A verdict with no `coverage` record, on a run that did
not fall back, adds no line.

**The changed-file list.** The briefing lists every file the pull request changes, with its status,
up to 300 entries or 20,000 bytes, and says how many more were left out. A reviewer then knows which
files exist even when the diff was cut to fit. The list is in the briefing with or without the copy.

### What the Council Review check reports

The check's conclusion follows `fail_on` and the chair's verdict. A run that ends with no verdict (the chair failed
or gave no parseable `VERDICT` line, or the cost ceiling was reached after the tally but before the chair ran) fails
the check under `fix` and `rethink`: a neutral conclusion counts as passing a required check, so a provider outage
would otherwise let an unreviewed pull request merge. Run the review again to clear it. A run that does not finish
(fewer than two seats reviewed, or the ceiling reached before cross-review) fails the job at its run step under every
`fail_on` and posts neither the check nor the comment.

| `fail_on` | `Ship it` | `Fix these first` | `Fundamental rethink` | no verdict |
| --- | --- | --- | --- | --- |
| `none` | success | success | success | success |
| `fix` | success | failure | failure | failure |
| `rethink` (default) | success | success | failure | failure |

When there is no verdict, the verdict line in the comment and the check summary (`**Chair verdict:** none — <cause>`)
and the check title (`VERDICT: none — <short cause> — Confirmed …`) quote the cause the run recorded. A run that
recorded none says `no cause was recorded`.

The comment's lost-seat section also lists seats that reviewed but whose findings did not reach the tally, with the
cause the run recorded, so a run with no findings is not mistaken for a clean one.

The OpenRouter credit preflight counts the key's whole remaining money for its own run, so runs started at the
same time share that money and can each pass the preflight and still run the key dry together; start council runs
one at a time when the key is low. The module ships in the package, so the Action shows the "share this money"
clause in the preflight message only once the release carrying it is published (the workflow installs the released
amicus).

### Debate mode

`--debate` adds a **Stage-2.5 rebuttal round** between cross-review and the final tally
(COUNCIL-DESIGN.md §12.3): **provisional tally → defense → re-vote → final tally**, exactly
one round.

1. **Provisional tally.** Immediately after Stage-2 cross-review, the engine tallies with
   `--no-ledger` and writes `tally-provisional.json`. If nothing landed Contested or Disputed,
   there is nothing to debate — the engine skips straight to the final tally
   (`debate.outcome: "nothing-to-debate"`).
2. **Defense.** Every Contested/Disputed finding goes back to the **seat** that raised it as one
   concurrent solo run — `rebuttal-<seat>.md` per raising seat — asking for exactly one of
   `DEFEND` / `AMEND` / `WITHDRAW` per finding. A dead or unparseable defense leg means the
   original claim stands undefended.
3. **Re-vote.** Defended/amended findings go back to the **seats** that disputed them, as ONE
   shared fanout wave — `revote-bundle.md` (the shared prompt, written to the run dir like
   Stage 2's `bundle-stage2.md`) + `revote-<seat>.md` per re-voting seat. A missing/unparseable
   re-vote line leaves that seat's original verdict standing.
4. **Final tally.** The engine reassembles the tally input with the defense/re-vote outcomes
   folded in and re-tallies — this final, post-rebuttal tally is the one that appends to the
   reliability ledger (a lens run is the only thing that suppresses the append — `council run` has no `--no-ledger` escape hatch; that flag is parsed only by `council tally`). Withdrawn findings stay
   in `findings[]` and are auto-recorded `denied` at Stage 4 — never presented for a user
   decision.

**Exactly one round** — there is no second defense/re-vote cycle; whatever remains unsettled
after the re-vote keeps its final tier. **Unchecked findings are not reopened** — only Contested
and Disputed findings go back for defense. A dispute always keeps a finding out of Unchecked, so a
finding with one dispute, no agree and an `unverifiable` vote is Contested and is reopened. A re-vote line may still say `unverifiable`, and the
final tally counts it as `basis.u`.

**On a run whose judges read the copy**, the defence leg and the re-vote legs read it too, with the
same three tools (see [Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy));
a debate repair has no tools. Whether the round read or not, a raiser's mark is lifted only if the
whole material was shown.

**Where it shows up:**
- `run.json`'s `debate` object summarizes the round: `{enabled, outcome, contested, disputed,
  defended, amended, withdrawn, noResponse, revoteJudges, revoteApplied, verdictChanges}`.
  `outcome` is `"nothing-to-debate"`, `"ran"`, or `"skipped-cost-ceiling"` (the whole-run cost
  ceiling was hit before a warranted re-vote).
- Every debated finding in `tally.json`/`verdict.json` carries a `findings[].debate` object —
  `{action: "defended"|"amended"|"withdrawn"|"no-response", previousTier}` — decorating the
  finding with what happened in the round and the tier it held before the re-vote.
- Extra run-dir artifacts, written only when a defense/re-vote actually ran:
  `tally-provisional.json`, `revote-bundle.md`, `debate.json` (the round's structured record),
  `rebuttal-<seat>.md` × (raising seats), `revote-<seat>.md` × (disputing seats).
- **Both waves are sized in seats, so a bench that repeats an alias costs more here.** Two seats
  sharing an alias that both raise a contested finding get two defense solos, and two that both
  dispute get two re-vote legs — up to two extra billed legs per duplicated pair per round, plus a
  bounded repair solo for either of them if its output does not parse. `revoteJudges` above counts
  the re-vote legs; nothing in `run.json`'s `debate` object counts the defense solos, though every
  one of them appends its own wave id to `stages[]` under `debate-defense`.
- `--claude-review <file>` enters Claude's own review (from a file, no leg launched) as a judged
  entry; per the reserved-seat rule, it is never asked to defend in the debate round — its
  Contested/Disputed findings simply stand, the same "originals stand" outcome as a dead defense
  leg.

---

## Council Workspace (GUI)

Watch a council think — not just tail a log:

```bash
amicus watch <councilRunId> --ui     # open one run
amicus watch --ui                    # open the run list for this project
```

This is a third Electron mode (`AMICUS_MODE=council-workspace`), opened by `amicus watch --ui`
itself — not a separate command or a separate launch surface (that's v4.5). One window per
launch:

- **Run list** (bare `--ui`, no id) — every council run in the current project, newest first,
  discovered from the sessions-dir pointer files (`council-<runId>.json`); each row shows status,
  the chair's `overallVerdict` chip once one exists, and cost. A run whose directory is outside the
  project shows as unreadable, with the same sentence: the `--cwd <out-dir>` address that opens it
  when the recorded path is a plain local path, otherwise a request for your own `--out-dir`. A run
  whose directory cannot be read shows `run dir unreadable (<code>)`, without the directory.
- **Run detail** (`--ui <runId>`) — header + status/verdict chips, a stage rail, a live **Seats**
  table (model, role, status, stage, messages, tokens, cost, last activity, and a trailing flag
  cell — `⏳ stalled` while live, or on a finished run `↻ retried once` marking a reviewing seat
  whose once-only Stage-1 retry didn't save it), the Stage-1 reviews, the **verbatim** anonymized
  Stage-2 packet (`bundle-stage2.md`, shown as-is —
  never re-rendered), judge prose, the **adjudication matrix** (finding × judge, tier-colored
  rows, `a/d/n` basis counts, a `thin` badge when `a+d<=1`, an override badge when a Stage-4
  decision changed a finding's tier, capped at 500 rows with a "showing N of M" note past that),
  dissent drill-in (click a ✗ cell to open that judge's prose with the finding id highlighted —
  the Stage-2 contract carries no structured reason field, so rationale lives in prose; on a
  `--debate` run, a re-voted cell instead opens `revote-<model>.md` and also surfaces the
  structured `reason` `debate.json` records for that re-vote), chair verdict + street-cred +
  Stage-4 decisions, and a cost-by-seat table with a `--max-cost` ceiling gauge. The Seats table
  also lists any seat the run announced dead as a muted, no-cost row, live — as soon as the run
  checkpoints the loss, no terminal wait required (a seat whose errored legs still occupy the
  active stage's roster paints once that stage completes).

**Historical runs** render entirely from the run directory — open any old `council-<runId>` at any
time; nothing here requires the run to still be live.

**Live updates.** While a run is in progress, the window polls the same v4.3 data layer `amicus
watch` reads from a terminal — every 1.5s while the window is visible and focused, every 5s
otherwise, stopping once the run reaches a terminal status. A stall (no leg activity for a while)
surfaces as a banner with an Abort shortcut next to it; if a live-data read itself fails, a
separate "live data unavailable" banner appears while the last-known panels stay on screen — the
poll keeps retrying rather than blanking anything.

**Blind mode** (toggle, top right): labels (`Review A`, `Review B`…) instead of model names —
**ON by default while a run is live, OFF once it reaches a terminal status**, flippable either way
at any time. This is a **reading aid against anchoring bias, not a security control** — the label
map is `run.json`'s own `labelMap` field, sitting in plaintext in the run directory like every
other artifact; nothing stops you opening it in a text editor.

**Masks the roster, not just the seat table** (amended 2026-07-25 — see §6 resolved-Q2 amendment
in the design spec). Blind mode covers *every* place a model id co-occurs with review authorship:
the header's bench/critic/chair chips, the currently-open run's own row in the run-list rail
(its chair chip), seat rows, cost rows, and revote titles — the same `display(pair, blind)`
formatter backs all of them, so there is one place to get this right instead of five. Best-effort
only for other rows in the run list: each row's chair can only be masked when a label happens to
be known for it (in practice, only the currently-open run's own row), so an unopened run's row
still shows its raw chair id — consistent with "reading aid," not a hard guarantee.

**Two verbs, nothing else:**

- **Abort** — confirm-gated, hidden once the run is terminal. It calls the same council-aware
  abort path `amicus abort` uses. This is the one place the workspace changes anything on disk,
  and it does so by delegating to the engine's own abort handling — not a direct write from the
  workspace code itself.
- **Fold** — writes the nonced `[SIDECAR_FOLD:…]` block plus the chair's verdict to the launching
  terminal's stdout (no model call — it reformats what's already on disk). Folding again after a
  successful fold just reports "already folded"; it doesn't write a second time.

Apart from Abort, the workspace is **read-only against the run directory**. `--ui` is
interactive-only — there is no `--json` for it, and passing both fails fast rather than silently
falling back to the terminal renderer. Closing the window never auto-folds — everything is
already on disk, so nothing is lost; reopen with `amicus watch <runId> --ui` and fold whenever
you're ready.

**Degraded states are rendered honestly, never hidden:** a run whose `run.json` can't be parsed at
all shows an "unreadable" banner with the error and the run directory path; a run written by a
different amicus schema version shows a schema-mismatch banner instead of guessing at a rendering;
a tally with fewer than 2 completed judges shows an explicit "tally is peers-reduced" note **above**
the adjudication matrix — the matrix still renders over the surviving judges, and the note is what
stops it being read as more authoritative than the underlying data supports; and a
chair-less verdict (retry + fallback promotion both failed, or the cost ceiling was hit before the
chair ran) shows "no chair verdict" plus the engine's own reason, never a blank panel.

**Posture, briefly** — this page renders another model's prose, so it's the most locked-down page
in the app: full `sandbox`/`contextIsolation`, a minimal preload exposing exactly one `invoke()`
gated by a 7-channel allowlist, a CSP with **no network directive at all** (`default-src 'none'`),
and every model-derived string reaches the DOM through `textContent`/`createTextNode` only —
never `innerHTML`, enforced by a static source scan in the test suite.

### Auto-open on `amicus_council_run` (v4.5)

The window above no longer needs a separate `amicus watch <runId> --ui` call every time. When the
**MCP tool** `amicus_council_run` is invoked from **Claude Code (local)**, Amicus launches this same
Council Workspace window automatically, detached, right after the run starts — the flagship v4.4
surface is no longer opt-in on the client best able to show it. The plain CLI `amicus council run`
is unaffected: `detectClient` (`src/utils/client-detect.js`) only resolves from the MCP `initialize`
handshake, so a terminal invocation has no client to detect and never auto-opens; use
`amicus watch <runId> --ui` there as before.

**Decision order** (`shouldAutoOpenWorkspace`, `src/sidecar/workspace-auto-open.js`) — read top to
bottom, first match wins:

1. The tool's `ui: false` param — **beats everything**, including every guard below.
2. The hard guards, which beat even an explicit `ui: true`: Electron is not installed (this path
   **never** installs it — that would be a surprise ~100 MB download on someone's first MCP council
   run) → does not open; on Linux, no `DISPLAY` in the environment → does not open.
3. The tool's `ui: true` param — overrides both the config key and the client check below (but
   never a hard guard above).
4. `workspace.autoOpen === false` in `config.json` (see
   [Configuration § Config file format](./configuration.md#config-file-format)) → does not open.
5. The caller isn't Claude Code (local) (i.e. `client !== 'code-local'` — Claude Desktop/Cowork and
   Claude Code web are deliberately excluded from the default) → does not open.
6. Otherwise → opens.

**Response fields.** `amicus_council_run`'s result always carries `workspaceOpened: boolean`, and,
**only when it did not open**, `workspaceOpenReason` — one of `param-suppressed`, `electron-absent`
(the electron package was never installed for this copy), an `electron-broken:` detail (the package
is present but its binary never arrived — interrupted download or AV quarantine; the reason names
the electron dir and points at `amicus doctor --fix`), `no-display`, `config-disabled`,
`client-not-code-local`, or a `spawn-failed:`/`auto-open-failed:`
detail if the decision said to open but the launch itself failed. The launch is fire-and-forget: it
never blocks the tool's response, and a launch failure never fails the council run itself — the run
proceeds exactly as it would with no Workspace at all, and `amicus watch <runId> --ui` still works
as the manual fallback.

**The `ui` param and the `workspace.autoOpen` config key are independent knobs, not aliases of each
other** — `ui` is a **per-call** override (either direction), while `workspace.autoOpen` sets the
**standing default** every call without an explicit `ui` falls back to. Turning the config default
off does not stop you from asking for the window on one particular run with `ui: true`, and leaving
the default on does not stop you from suppressing it on one noisy run with `ui: false`.

---

## `amicus council validate`

```
amicus council validate <file> [--json]
```

Validates a Stage-1 reviewer's saved output (`review-<model>.md`: prose + a trailing ` ```json `
fenced block) against the findings-block contract, without calling a model. Thin CLI wrapper over
`validateFindings` (`src/council/findings.js`).

**What it checks**, in order:
- A ` ```json ` fenced block exists (last one in the file wins if there are several) —
  `NO_FENCED_BLOCK` if not.
- It parses as JSON — `NOT_PARSEABLE` if not.
- `findings` is present and is an array — `EMPTY_FINDINGS` if it is missing or is some other
  type. **An array that is present and empty is valid**, provided `overall` is a non-empty
  string; `EMPTY_FINDINGS` if the array is empty *and* `overall` is missing, blank, or not a
  string. See "A clean review is a valid review" below.
- Every finding has a **sequential integer `id`** starting at 1 (`NON_SEQUENTIAL_ID` /
  `DUPLICATE_ID` otherwise), a `severity` in `{blocker, major, minor, nit}` (`BAD_SEVERITY`
  otherwise), and non-empty string `claim`, `location`, `rationale` (`MISSING_FIELD` otherwise).

**A clean review is a valid review.** A reviewer that read the material, found nothing wrong,
and said so passes validation with `"findings": []` — it is not sent to a repair re-prompt and
its seat is recorded `conformance: clean`, exactly like any other well-formed review. Three
things make that safe:

- A **broken** emit is a different outcome with its own code: no fenced block at all is
  `NO_FENCED_BLOCK`, and a block that does not parse is `NOT_PARSEABLE`. Both return before the
  empty-set rule is ever reached, so "my output broke" is never mistaken for "I found nothing".
- **`overall` is what carries the claim.** An empty findings array with a blank, missing, or
  non-string `overall` is a hollow shell, not a judgement, and stays `EMPTY_FINDINGS`. The
  Stage-1 briefing states the same rule to the model: `overall` is always required, `findings`
  may be `[]`, and a finding is never to be invented to fill it.
- A **missing** `findings` key is not a declaration of zero and stays an error. Only an array
  that is present and empty counts as "I found nothing" — the same line `countAttemptedFindings`
  draws when it checks a repair against the count the original declared.

**When the original carried no block at all there is nothing to check the repair against**, so
the repair is accepted and the seat's `runStats` row carries `findingsUnverified: true` — the
seat is counted as reviewed, its findings are tallied, and nothing verified them. Since v4.9.8
(#242) that fact is surfaced rather than merely recorded: `verdict.json`'s `seatsReviewed`
counts the seat under `unverified`, and the report's **What was lost** gains a row for it
(*seat X's findings came from a repair of a response with no findings block — nothing verified
them*). A repair that returned a **different number** of findings than the original declared is
refused instead — `repairRefused: {code, detail}` on the row, `conformance: unstructured`, no
findings tallied, the seat's own prose still reaching the judges — and gets a `repair-refused`
row naming the code. Since council #248 round 2 it is also counted under `seatsReviewed.refused`,
printed on the check title and sticky comment as `(N refused)`, and named on the end-of-run
stderr line.

**A repaired review shows the list that is counted** (#242). When a repair is accepted, the seat's
review keeps its own text, and a `--- FINDINGS AS COUNTED ---` section is added after it with the
repaired list (or a line saying the new list has no findings). The judges and the chair read that,
and `review-<seat>.md` is rewritten to match. When there was no original list to check against, the
section says nothing could check it. A refused or failed repair adds nothing.

**When every repair fails, or is skipped, the seat's findings are lost — and that is announced**
(#309, owner ruling 2026-12-05; `findings-lost-note.js`). The seat's own prose still reaches the
judges and the chair, but none of its findings reach the tally. One `Notice:` per such seat, on the
`findings-lost` channel, says so and names each repair's outcome:
`Notice: seat <seat>'s findings did not reach the tally — its review's findings block did not
validate (NO_FENCED_BLOCK) and both findings repairs failed: <run>-p1 ended 'complete' but its
findings block did not validate (NO_FENCED_BLOCK); <run>-p2 ended 'error': <reason>. its review was
read by the judges and the chair, but none of its findings were tallied: …`. A repair the cost
ceiling stopped reads `its findings repair was skipped: --max-cost had no room`, and so does one the
pre-launch estimate refused (`<run>-p1 was refused before launch: --max-cost had no room for its
estimate`, with `raise --max-cost` as the remedy). When the seat had
been healed by a retry earlier in the run, the note adds that the earlier `Recovered:` line no
longer holds. A seat healed at a doubled output budget has its repairs run at that budget too, on
one verified engine of their own (one per run, started only when needed), and the note says so (`its
review was retried and its repairs ran with 64000 output tokens requested, on an engine started at
that budget`); if that engine was refused, the repairs ran on the run's own engine and the note
names its budget and why (`… and its repairs ran on the run's own engine, started at 32000, because
the repair engine at 64000 did not start: …`, or `ran at the run's own budget` when that is not
known); if no repair ran, it says `and no findings repair ran`. A repair whose estimate at the
doubled budget `--max-cost` could not fit is launched once more at the run's own budget (a
`Note:` on the `budget-refusal` channel, kind `info`, says so), and the note names which
attempts ran where (`… ran on the run's own engine, started at 32000, because --max-cost had no
room for its estimate at 64000`). All are budgets requested. The record is in `run.json` and `verdict.json`
`degrades[]` (`data`: the seat, the repair wave ids, each repair's status and raw reason), the
report's **What was lost** lists it, the end-of-run stderr line adds `N of M seats' findings did not
reach the tally (<seats>)`, and the run exits degraded (2). It is not a lost seat — its review was
read — so the seat still counts in `seatsReviewed.reviewed` (no count field was added), and
`seatLoss` and the Workspace's dead-seat rows do not count it as a dead seat; the CI comment's lost-seat
section lists it separately, as lost findings. A repair
that succeeded (`unverified`) or was refused (`refused`) is not this outcome.

This closes a contradiction that used to be shipped in every run: the anti-sycophancy clause in
each Stage-1 briefing says "An empty severity category is a valid result", while the validator
rejected exactly that answer — so the only way for a reviewer to satisfy the schema was to
produce a finding. Downstream, an all-clean bench degrades cleanly rather than silently: Stage 2
still runs (the peer **ranking** — and therefore street-cred — is unaffected by an empty findings
pool, only the adjudication half is vacuous), the judge bundle and chair packet state the empty
findings index explicitly instead of rendering a heading over nothing, `tierCounts` comes out
all-zeros, per-model `confirmRate`/`factErrorRate` are `null` (no denominator to divide by), and
a `--debate` run records `debate.outcome: "nothing-to-debate"` on `run.json`.

**Exit codes are a tri-state contract, not the usual 0/1:**

| Exit | Meaning |
|---|---|
| `0` | `ok:true` — the findings block is well-formed. |
| `2` | `ok:false` — parsed as a *result*, but validation failed. A distinct, scriptable outcome — not a crash. |
| `1` | `BAD_ARGS` envelope — the file path is missing or unreadable. |

**Output** (`--json`): `{ok, findings, errors}`. `errors[]` is `{code, detail}[]` using the codes
above. Verified against the real binary:

```bash
$ amicus council validate review-deepseek.md --json
```
```json
{
  "ok": true,
  "findings": [
    { "id": 1, "severity": "major",
      "claim": "The three-tier pricing table omits a monthly/annual toggle.",
      "location": "pricing-page.html, .pricing-table section",
      "rationale": "Users can't compare annual savings without it, and competitors all show one." }
  ],
  "errors": []
}
```

A malformed file (no fenced block) returns exit `2`:

```json
{ "ok": false, "findings": [], "errors": [ { "code": "NO_FENCED_BLOCK", "detail": "no ```json block found" } ] }
```

---

## `amicus council tally`

```
amicus council tally <input.json> [--json] [--no-ledger]
```

Reads a **tally-input** JSON file, computes the deterministic tally **record**, prints it (human
summary, or the full record with `--json`), and — unless `--no-ledger` — appends one row per distinct
(`model`, `resolvedModel`) pair to the reliability ledger (v4.8 — see **Ledger append** below;
that is one row per model on an ordinary bench). Thin CLI wrapper over `tally()`
(`src/council/tally.js`).

### Tally-input schema

Claude assembles this file at the end of Stage 2 (the full assembly recipe is in
[SKILL.md](../skills/second-opinion/SKILL.md#the-engine-run--stages-13-plus-the-stage-5-artifacts),
under "Stage-2 → tally assembly recipe"). It needs **all five top-level keys** — `tally()` throws
`Cannot read properties of undefined (reading 'map')` if `meta` or `findings` is missing:

| Field | Type | Meaning |
|---|---|---|
| `meta.runId` | string | Run identifier (conventionally the run-folder stem). |
| `meta.models` | string[] | Every reviewed model id, including `"claude"` when "Claude in the council" is on — this is the street-cred universe: `streetCred[]` has exactly one row per `meta.models` entry, always (`streetCred.length === meta.models.length`, holds on any input — **v4.8 follow-up**, closing a case where a `meta.seats` table that disagreed with `meta.models` in count used to drop or invent a row), in `meta.models` order — the k-th occurrence of a repeated alias takes the k-th row, so a non-adjacent repeat (e.g. `["a","b","a"]`) is never grouped by alias. |
| `meta.chair` | string | The confirmed chair model id. |
| `meta.claudeInCouncil` | boolean | The Stage-0 toggle. |
| `meta.runType`, `meta.date` | string (optional) | Free-form labels carried through to `verdict.json`. |
| `meta.seats` | array (optional) | **v4.8** — the run's seat table, one `{id, alias, role, lens, position}` entry per **bench** seat in bench order. The engine emits it **only when the bench repeats an alias**: that is the one case where the `alias#N` ids on `findings[].raiserSeat`, `adjudications[].seat` and `runStats[].seat` resolve to nothing else in the document, since `meta.models` is the *alias* list. Bench-only — `claude` is never a seat, so never assume `meta.models.length === meta.seats.length`, and never join the two positionally. ⚠️ **Absence never means "the bench had no repeated alias."** Hand-assembled and MCP-assembled tally input reaches `tally()` with no seat machinery behind it at all; absence means only "no seat table available". |
| `findings[]` | array | One entry per finding across all reviews: `{id, raiser, severity}` (`claim` may ride along but isn't required by the tally engine). `id` is the run-global label (e.g. `A1`, `B2`) assigned during Stage-2 assembly, not the reviewer's local integer id. `raiserSeat?` (**v4.8**) — the raising **seat's** id (`deepseek#1`), emit-only-when-it-differs-from-the-alias, so a bench with no repeated alias never carries it. `raiser` stays the alias in every case. `unchecked?` (**#307**) — one sentence naming what the claim depends on that the seat was not shown; kept only when it is a non-empty string (control characters stripped, cut to 300 characters), and a finding that carries it lands in the `Unchecked` tier unless it is Disputed. |
| `adjudications[]` | array | One entry per (judge × finding): `{findingId, judge, verdict}`, `verdict ∈ {agree, dispute, neutral, unverifiable}` (**#307**: `unverifiable` = the claim depends on something the judge has not been shown, so it cannot tell whether it is true; it counts as neither agree nor dispute). `seat?` (**v4.8**) — the judging **seat's** id, on the same emit-when-different terms as `findings[].raiserSeat`; `judge` stays the alias. Include every judge's verdict on every finding, **including the raiser's own adjudication of its own finding** — the engine excludes it automatically when scoring (don't pre-filter it). ⚠️ **v4.8: that exclusion is seat-conditional.** When a vote *and* its finding both carry a seat id, the engine compares **seats** (`v.seat !== f.raiserSeat`), so on a bench that repeats an alias a twin's genuine vote on its twin's finding is now counted instead of discarded. When either side carries no seat id — a legacy document, a hand-assembled one, or a real run whose leg failed to bind to its seat — it falls back to comparing **aliases**, which is the pre-v4.8 behaviour and still drops that twin's vote. Never fill in a seat id you did not observe just to unlock the seat compare. ⚠️ **`""` is not a model id.** The schema accepts an empty string for `raiser` and for `judge`, but the engine cannot identify a vote it has no name for: when a finding's `raiser` is empty or missing, every vote whose `judge` is also empty or missing is excluded from `basis` and counted in `findings[].unattributedPeerDrops`. A **seat id on both sides overrides this** — it is a stronger identity than either name, so a seated vote is scored (or excluded as the raiser's own) regardless of what `raiser` and `judge` say. Send the real alias, or expect the vote not to be scored. |
| `rankings[]` | array | One entry per judge: `{judge, order}`. `order` is that judge's `FINAL RANKING:` block translated to model ids, e.g. `["gpt", "deepseek"]` (ties may use a nested array, e.g. `[["gpt","deepseek"], "mistral"]`). `seat?` (**v4.8**) — the judge's own seat id, on the same emit-when-different terms as `adjudications[].seat`; `judge` stays the alias. `orderSeats?` (**v4.8**) — the seat-valued parallel of `order`, slot for slot (a tied slot is a nested array there too): each slot is a seat id where the ranked model's seat is known, `null` where it is not, and the whole key is emitted only when at least one slot is non-null. **Two consumers read it.** Street cred keys on `orderSeats` when present and falls back to the alias otherwise — the mechanism that lets a twin bench's two street-cred rows diverge instead of collapsing into one. **v4.8** — the **chair packet** is the second: its peer-rankings block zips `orderSeats` onto `order` slot for slot, so the chair reads seat ids where the run knows them and the ranked alias where it does not. A tied slot is zipped element by element, and a `null` slot renders the alias rather than the word `null`. |
| `runStats[]` | array | One row per paid launch (v4.7 spec §5 D1/D2 — no longer capped at one row per model; see the role roster below): `{model, role, wasChair, conformance, status, durationMs, usage, waveId?, resolvedModel?, seat?}` — plus `findingsUnverified?: true` / `repairRefused?: {code, detail}` (the two halves of the repair contract's outcome, see the repair paragraph under `amicus council validate`) and `ttftMs?` (v4.9 W13), `promoted?: true` (**#257** — this row's leg answered only in its reasoning channel; emit-when-true) and `rescued?: true` (**#257 R-X45** — JUDGE rows only, and only beside `promoted?`: the judge's own leg answered only in its reasoning channel and its `relaunch` row rescued the seat, so the row's `promoted: true` is not a failure to review). Both are emitted by the one row builder, `rescued` in the slot immediately after `promoted` and immediately before `usage` — the same slot `tally.js`'s re-projection uses, so the tally-input row and the `tally.json`/`verdict.json` row are the same shape by construction; `lateError?` (**N-01** — an error the engine reported after this row's leg had produced its text, redacted and capped at 800 characters; emit-when-set) comes from the same builder, in the slot after `rescued` and before `usage`, on every row whose leg had one (a debate's rebuttal, re-vote, superseded and repair rows included). `ttftMs`, `promoted`, `rescued` and `lateError` are the four fields `schemas/council-tally.schema.json` declares on a runStats row. `seat?` (**v4.8**) is the row's seat **id**, emit-only-when-it-differs-from-that-seat's-own-alias — so only a bench that repeats an alias carries it. Only the two producers that *have* a seat pass one: the primary reviewing-seat rows and the dead-seat rows. A `judge`, `chair-attempt`, `repair`, `relaunch` or `superseded` row never carries it (all five are excluded from the ledger join, so a seat stamp there could never win it), and neither do the off-bench chair rows or the synthetic `claude` row, which have no seat at all. Two seats of one alias that **both** died usually get **two** rows: each carries its own `seat` id where the run bound that seat's leg, and **no** `seat` where it could not — an unidentified dead seat is counted but never named. They still collapse into a **single** row in two cases, both of them seats the run genuinely cannot tell apart: both legs missing a task id, and a run with no seat table behind it — the deliberate floor, since inventing an identity there would be a guess. A retry wave that came back with **fewer legs than it launched** was a third such case and is **no longer**: v4.8 T-A4 made the retry reconcile count a key's SLOTS rather than test its presence, so both twins get a row (measured end to end through `runStage1`: 1 primary dead-seat row before, 2 after, with the superseded rows unchanged at 2 — one of the two rows carries `usage: null`, and **which one is arbitrary**: neither row names a seat, so the alias's billed total is split across its anonymous rows by row ORDER, never by identity). ⚠️ **Corrected in v4.8** — this cell previously claimed the two *always* collapse into one row carrying no `seat`. That was already wrong for **bound** twins the day it was written (the two-row behaviour landed 2026-08-13, this sentence 2026-08-14), and v4.8 closed the unbound half for every retry outcome, the partial return included (that last one in T-A4). May be `[]`. Any leg with no run document gets `durationMs: null, usage: null` — never invent a value. `waveId` is emit-only-when-set. `resolvedModel?` (v4.7) — the executable id that actually served the row's leg, emit-only-when-set; leg-less rows (the give-up chair row, dead seats with no leg, the claude row) never carry it. `model` stays the council alias. ⚠️ **One row shape carries `usage` with NO `waveId`, `resolvedModel` or `durationMs` (v4.8)**: an unidentified dead seat on an alias the bench repeats, where the run holds a billed retry leg it cannot attribute to either twin. The cost is real and is counted in the run total, but every per-seat execution fact is withheld rather than guessed — so do **not** assume `usage` implies `waveId`, and do not treat a null `durationMs` as "this seat cost nothing". |

**`runStats[].role` roster (v4.7 row-per-launch).** Every leg the run budget counts gets exactly
one row, so a seat that needed a repair or lost a leg to a retry can now show up more than once.

*Primary rows* — exactly one per requested reviewing seat, unchanged in shape from pre-v4.7:
`seat`, `critic`, `lens:<slug>`, `judge`, `chair` (`wasChair: true`), synthetic `claude`, and the
legacy default `council` (pre-#83 rows, or hand-assembled tally input that never set a role). A
dead seat/critic/lens with no recovery, and a chair walk that gives up entirely, get an honest
primary **error** row too — the #83 judge treatment extended to every seat (`usage: null` on the
give-up chair; the dead leg's own usage on a dead seat/critic/lens).

*Non-primary rows* — `wasChair` always `false`: `chair-attempt` (a failed ch1–ch3 chair launch),
`repair` (a Stage-1 `-p`, Stage-2 `-q`, chair-ch4, or debate-born `-d<N>r`/`-rv-…r` solo — a
failed defense or re-vote repair), and `superseded` (a first leg a later attempt replaced — an
SL-2 retry or a debate repair) — all three new in v4.7's row-per-launch change — plus `rebuttal`
and `revote` (a `--debate` round's defense/re-vote legs; v4.1, pre-dating row-per-launch), and
`relaunch` (**#257 R-X45**, new — a follow-up ask that RE-asks a promoted seat with its original
briefing instead of correcting it: the attempt-1 `-q<N>` of a promoted Stage-2 judge — every one
of them, whether its adjudication was used in the end or not — and a promoted defence's or
re-vote's relaunch that produced nothing usable. A *debate* relaunch that succeeds is not one of
these rows: it becomes the `rebuttal`/`revote` row and supersedes the promoted first leg, exactly
as a successful repair does (a judge's relaunch always leaves a row, used or not). The `-q<N>` /
`…r` id space is unchanged — the id says "a follow-up ask
of this seat", the ROLE says which kind of ask it was). All
six still cost money and land in `runStats`, so they raise the run's totals everywhere those are
summed. In `council report`'s cost table only
`judge`/`chair-attempt`/`repair`/`relaunch`/`superseded` get a
suffixed label (`rebuttal`/`revote` render unsuffixed); `council tally` has no per-row cost table
at all, only an aggregate. A `relaunch` row never joins the model-keyed ledger row, exactly as a
`repair` row never does: that join is an ALLOWLIST (`ledger.js :: LEDGER_JOIN_ROLES`), so a role
it does not name is excluded by construction rather than by a skip-list being kept current. And
only `chair-attempt`/`repair`/`relaunch`/`superseded` are filtered out of the
Workspace seats panel — measured at
`electron/workspace-ui/live-seats.js :: seatsFromRunStats`, whose `SEATS_PANEL_EXCLUDED_ROLES`
names all four, `relaunch` added with the role so the same launch, renamed, does not become a
phantom seat row the panel never used to show — `rebuttal`/`revote` rows still render there.

`runStats[].waveId` names the exact wave/leg a row was built from, present **iff the row can
name a billed leg as its OWN** — e.g. the synthetic `claude` row, a give-up chair's error row, and a
leg-less dead-seat/critic/lens primary error row (the two SL-2 retry note-classes that never
produced a real leg for the seat at all) carry none. ⚠️ **Corrected in v4.8** — this read *"iff a
real billed leg backs the row"*, which stopped being true when unidentified dead twins gained the
row shape described in the `runStats[]` cell above: a real billed leg backs those rows (their
`usage` is on the record and in the run total) and they still carry no `waveId`, because the leg
belongs to a seat the row cannot claim to be. **So `waveId` is not a safe filter for "rows carrying
billed usage" — read `usage` for that.** It's the join key the leg–row bijection
invariant suite (`tests/council/run-cost-bijection.test.js`) uses to prove every budget-counted
leg lands on exactly one row. `resolvedModel` follows the same emit-only-when-set discipline and
the same never-invent rule — it is never derived from the alias.

**Ledger-join consequence.** `council stats`'s reliability aggregation (`ledger.js`) only reads
rows whose role is in the allowlist above (`seat`, `critic`, `lens:*`, `chair`, `claude`,
`council`, `redteam`) — everything else, including all three new non-primary roles and any
custom/free-form label a skill or caller invents, is fail-closed excluded and never contributes
role/wasChair/conformance to reliability stats, even though it still renders in the tally/report
artifact. Since v4.7 the ledger row copies the joined row's `resolvedModel` and `council stats`
groups by `resolvedModel || model` — see the stats section below.

### Tally-record schema (what `tally()` returns / prints)

```json
{
  "schemaVersion": 2,
  "type": "council-tally",
  "meta": { "...": "echoed from input" },
  "judged": true,
  "streetCred": [ { "model": "gpt", "withSelf": 1, "peersOnly": 1, "perJudgeRank": { "...": "..." }, "seat": "gpt#1" } ],
  "findings": [
    { "id": "A1", "raiser": "deepseek", "severity": "major", "tier": "Confirmed",
      "basis": { "a": 1, "d": 0, "n": 0 }, "confidence": "thin",
      "tierOverride": null, "adjudications": [ { "judge": "deepseek", "verdict": "agree" } ] }
  ],
  "runStats": [ { "...": "validated, echoed from input" } ],
  "tierCounts": { "Confirmed": 1, "Contested": 1, "Singleton": 1, "Disputed": 0 }
}
```

A finding with `unchecked` text or an `unverifiable` vote adds optional keys to its entry
(`unchecked`, `basis.u`) and `tierCounts` gains `Unchecked`; none of them is written otherwise.

| Field | Notes |
|---|---|
| `schemaVersion` | Tally-record schema version (currently `2`, council family v2 — see `type` below). This is a *separate* version line from the `--json` **error-envelope** schema version used by `BAD_ARGS` failures (also currently `2`) — the two happen to share a value right now but evolve independently; don't conflate them when scripting against output. |
| `type` | Document-type discriminator; always `"council-tally"` (council family v2 envelope). |
| `judged` | `true` only when `rankings.length >= 2`. `false` (1 or 0 rankings) means street-cred numbers exist but rest on thin cross-review. |
| `streetCred[].withSelf` | Mean rank position across **all** judges' rankings (lower = better). **v4.8: `streetCred[]` is now one row per SEAT, not one row per alias** — a bench that repeats an alias used to emit two byte-identical rows under that shared alias; each seat now gets its own row, with its own numbers. A unique-alias bench is unaffected: one alias is one seat there, so the row set and every number stay byte-identical to before. |
| `streetCred[].peersOnly` | Mean rank position excluding this row's own ranking of itself (lower = better). **v4.8: the exclusion is seat-conditional.** When this row and a judge both carry a seat id, the engine compares **seats** — so on a bench that repeats an alias, a twin's OTHER seat is a real peer and its ranking of this seat counts, even though it shares this row's alias. Only when either side lacks a seat id (a unique-alias bench, or a document with no seat channel) does it fall back to comparing **aliases**, which is the pre-v4.8 behaviour and the only case a document without seats can produce. This is the number used everywhere else (ledger, `stats`, bench recommendations). |
| `streetCred[].seat` | **v4.8**, optional. This row's own seat id, on the same emit-when-**different**-from-the-alias terms as the tally-input schema's `rankings[].seat` above. Absent unless the bench repeated an alias. |
| `findings[].tier` | One of `Confirmed \| Contested \| Singleton \| Disputed \| Unchecked` (`Unchecked`: **#307**) — see the cascade below. |
| `findings[].unchecked` | **#307**, optional — the raiser's one-sentence note of what it could not check, carried from the input finding; present only when non-empty. |
| `findings[].basis` | `{a, d, n}` (and `u`, **#307**, only when at least one peer voted `unverifiable`) = peer agree/dispute/neutral/unverifiable counts (the raiser's own vote is excluded when a raiser is known). **v4.8: the exclusion is seat-conditional.** When the vote *and* the finding both carry a seat id the engine excludes by **seat**, so a twin's real vote on its twin's finding now counts; otherwise it falls back to excluding by **alias**, exactly as before. Consequence on a bench that repeats an alias: findings move tier in **both** directions — a lone twin corroboration promotes `Singleton → Confirmed` and `thin → solid`, and a twin *dispute* can demote `Confirmed → Contested` or `Contested → Disputed`. ⚠️ **v4.8: the seat comparison decides first, and it no longer needs a known raiser.** When the vote *and* the finding both carry a seat id, that pair settles it however `raiser` reads: same seat means the raiser's own vote (excluded), different seats mean a real peer (counted). Only when the seats cannot decide does the raiser's name matter. ⚠️ **And when the raiser is *not* known, every vote whose `judge` is equally unidentifiable is excluded too.** An empty-string or missing `raiser` is not an identity, so a vote with an empty-string or missing `judge` cannot be told apart from the raiser's own and does not count as peer signal; every **named** judge still counts. Together these close the case where a finding's own raiser voted its finding up — a document with `raiser: ""` and a `judge: ""` vote used to score that vote into `basis`, and so did one whose vote carried the raiser's own seat id. Votes excluded because nobody could attribute them are announced in `unattributedPeerDrops` below; votes the seats attributed are not, because nothing about them is ambiguous. The tier can fall as a result — a finding whose only votes are unidentifiable is `Singleton`, not `Confirmed` or `Disputed`. |
| `findings[].confidence` | `"thin"` when `a + d <= 1` (only one peer engaged), else `"solid"`. Thin-confidence findings are the ones Claude may override before Stage 4. |
| `findings[].tierOverride` | `null` unless Claude recorded an override; shape `{from, to, reason}`. |
| `findings[].raiserSeat` | **v4.8**, optional — echoed verbatim from the input finding (see the tally-input schema above). Absent unless the bench repeats an alias. |
| `findings[].sameModelCorroboration` | **v4.8**, optional, `true` only — a warning stamp: after the seat-aware exclusion above, at least one *agreeing* peer of this finding shares the raiser's **alias**, i.e. the corroboration came from another seat of the same model and is not independent. Emitted only when true (never `false`), so a document without it is byte-identical to a pre-v4.8 one. ⚠️ **Alias-only, and it errs in both directions:** it *misses* `--models gpt-5,openai/gpt-5` (genuinely one model under two aliases — votes carry no `resolvedModel` to compare) and it *fires falsely* on a **split alias**, one alias whose two seats happened to resolve to different executables. The reliability ledger uses a different notion of identity for the same run — it treats `(alias, resolvedModel)` as the key — so the two documents can disagree about what "the same model" means. Treat the stamp as "worth a second look", never as proof. |
| `findings[].unattributedPeerDrops` | **v4.8**, optional, integer `> 0` only — a count of the votes excluded from `basis` that the engine could not attribute to anyone. **Two shapes produce it.** (1) *Raiser named:* the alias fallback excluded a vote while exactly one side of the pair (the finding's `raiserSeat` or the vote's `seat`) carried a seat id and the other did not — a seat-less vote sharing the raiser's alias cannot be told apart from the raiser's own, so excluding it is the safe call **and** may be discarding a real twin's signal. (2) *Raiser not named:* the finding's `raiser` is empty or missing and so is the vote's `judge`, so the vote may be the unnamed raiser's own. ⚠️ **Neither shape includes a vote the seat ids settled.** When the vote and the finding both carry a seat id the engine knows whose vote it is, so excluding it *attributes* it rather than losing it and nothing is announced — this count is for genuine ambiguity only. Emitted only when `> 0`, so a document with no unattributable drop is byte-identical to a pre-v4.8 one. ⚠️ **On shape (1) this field announces the drop; it does not change it.** That vote was already excluded from `basis` before v4.8 and still is — deliberately, by owner ruling R2. ⚠️ **And shape (1) records a POSSIBLE loss, not an established one.** A seat-less vote sharing the raiser's alias is *either* a real twin's signal being discarded *or* the raiser's own vote being correctly excluded — the shape is defined by the engine not being able to tell, so it cannot also be read as knowing. Not being able to tell is precisely why the drop is **announced** rather than silently taken. SI-22.1 / SI-22.2 track that possibility, which this release does not close; they do not record a loss anyone has established. ⚠️ **On shape (2) the exclusion *is* the change**, and `basis` moves: those votes used to be counted, which let an unnamed raiser corroborate its own finding. It is not yet rendered anywhere. As of v4.8 T2.3 the only **artifacts** it reaches are the tally documents — `tally.json`, and `tally-provisional.json` on a debate run, which is the same `tally()` record written as an audit artifact before any debate leg launches. `verdict.js`'s findings literal is closed and does not copy it, so it never reaches `verdict.json`; `debate.json`'s findings rows are built from a separate closed literal, so it never reaches those either; and no renderer (`council report`, the Workspace matrix, the defense brief) displays it. ⚠️ It **is** present in memory, on the `byRaiser` rows `debate.js`'s `debateTargets` hands to the defense brief — the brief simply never prints it. |
| `tierCounts` | Convenience totals across all findings — this is what `renderRecord`'s human-readable summary prints. The four older tiers are always present; `Unchecked` (**#307**) is added only when at least one finding is in it. |

**The peers-only tier cascade** (`assignTier(a, d, u, marked, liftable)` — rules are tried in this order):

| Condition | Tier | Confidence |
|---|---|---|
| `d >= 2 && d > a` | Disputed | solid |
| **#307.** `d === 0`, and one of: the raiser marked the finding `unchecked` and two agreeing peers did not lift the mark (see below); or `u >= 1 && u >= a`. With `d >= 1` such a finding is **Contested** instead. | Unchecked | thin if `a+d<=1`, else solid |
| `a >= 2 && a > d`, or `a === 1 && d === 0` | Confirmed | solid (≥2 agree) / thin (lone peer) |
| `d >= 1` (and not Disputed) | Contested | thin if `a+d<=1`, else solid |
| else (`a === 0 && d === 0`) | Singleton | thin |

Disputed is decided first, so a finding the raiser marked and two peers dispute is Disputed. A finding
that would be Unchecked but for a dispute is capped at Contested (the cascade does not run for it, so
one more dispute never moves a finding up): one dispute with no agree is Contested, so the debate round can reopen it. A raiser's mark is
**lifted** when at least two peers agree (`a >= 2`) and the judges were given the whole material
(`liftable`, which the engine takes from `meta.judgeMaterial`, set only when the judge bundle carried the whole non-empty briefing:
a briefing cut at the cap omits the key, so its marks stay, and the cut is disclosed separately). Judges that read the copy the seats read do not lift a mark. A lifted
finding is tiered by the ordinary rules, as if it had not been marked, and keeps its `unchecked` string in `tally.json` and `verdict.json`; the reports print it
under its tier as `Raiser's note (could not check at the time): <text>`, while under Unchecked it reads
`Could not check: <text>`. One agreeing peer does not lift a mark, and neither does a
hand-assembled tally input (CLI `council tally`, MCP `amicus_council_tally`) that omits
`meta.judgeMaterial` (a hand-assembled input sets it true only if every judge was given the whole material): there a marked finding with two agrees and no dispute is Unchecked. A run with no
mark and no `unverifiable` vote gets exactly the tiers the first, third, fourth and fifth rows give. Review judges are
shown the material the seats reviewed (the run's briefing, fenced as reference text, at the end of the
bundle) and are told to check each finding against it before voting; they vote `unverifiable` only
when a claim depends on something outside what they were shown. On a run whose judges read the copy
the seats read, they may also open files in it, and vote `unverifiable` when they can check a
claim neither there nor from the material, so such runs can show more Unchecked findings (see
[Judges and debate legs read the copy](#judges-and-debate-legs-read-the-copy)). A run whose seats saw only the
briefing may still show fewer Confirmed findings than before, for claims that rest on code outside
the briefing. The material is capped at 300,000 characters (`JUDGE_MATERIAL_CAP_CHARS`): a longer
briefing is cut at the last line break within 2,000 characters before the cap (else exactly at the cap, never inside a
surrogate pair), and the last line inside the fence says `[material cut to fit: <shown> of <total>
characters shown; the rest was not shown to you]`. A cut also raises one `Note:` on the `judge-material-cut` channel (`kind: "info"`, so the
exit code does not move) and the coverage line says how much the judges were shown. Below the cap the bundle carries the whole briefing, so a briefing near the cap still enlarges every
judge prompt by about its size; the `--max-cost` estimate is computed from the length of the prompt being launched, so it counts that.

**What the material exposes.** The material is the briefing, which in the review workflow holds the pull
request's title and description, its list of changed files, its diff, and context the workflow adds (the env
blocks of changed workflow files and, on a release pull request, recent commit subjects), much of it written by
the PR's author. On a run with a copy, seats and judges can also open files at the PR head, so the author-written
text a judge may meet is wider than the diff. The material is shown to judges inside a fence with a lead-in saying it is
reference material, but text inside it can still try to steer a judge's votes or imitate the bundle's own headings, and
nothing but the fence and the lead-in stops that. Seats and task-mode judges have the same exposure to
the briefing they are given.

A lone corroborating peer (`a=1, d=0`) ranks as **Confirmed (thin)** — it must not rank weaker than
a lone disputing peer (`a=0, d=1`, which is **Contested (thin)**). A 2-vs-2 split is **Contested**
(large-bench tie), not Disputed — `d > a` is required for Disputed, not just `d >= 2`.

**Ledger append.** Unless `--no-ledger`, `tally` writes one row per distinct
(`model`, `resolvedModel`) pair on the bench to `council-ledger.jsonl` (append-only, JSON Lines).
That is one row per `meta.models` entry on an ordinary bench, where every alias is unique and
contributed exactly one joinable `runStats` row — but **not** when one alias was served by one
executable across more than one seat (v4.8): `--models a,a` whose two seats resolved to the same
executable writes **one** row, not two, and a chair that is also a bench seat writes one row when
its chair leg and seat leg resolved to the **same** executable and **two** when they resolved to
different ones. An alias whose seats resolved *differently* writes one row per executable, so no leg
is erased. Two *distinct* aliases that share one resolution still write one row **each** — the
collapse is per alias; it is `council stats` that aggregates them into one executable-keyed group.
Use `--no-ledger` for a re-tally that shouldn't
double-count (e.g. re-running after fixing a malformed input): a re-tally appends a second full set
of rows, which **doubles the conformance histogram** in `council stats` (a tally — nothing divides
it). It does **not** move the lifetime averages: a duplicated set of rows has the same mean as the
original. Since v4.8 it no longer doubles `runs`/`low-N` either — those count distinct `meta.runId`
values, and a re-tally of the same input carries the same one — so a harness that writes a
**constant** `runId` across genuinely different runs will pin that group at `runs: 1` forever.
⚠️ That holds only when `meta.runId` is a **non-empty string**. `council-tally.schema.json` declares
it as a bare `string`, so `"runId": ""` is valid input, and an empty string is not an identity —
each such row counts individually, so re-tallying *that* file still inflates `runs` and `low-N`.
Measured on a one-model bench, three tallies of the same input: `runs` 1 → 2 → 3, with `low-N`
clearing on the third. A numeric `runId` behaves identically; a real string stays pinned at 1.
Two standing uses from the skill's
optional elements (v2.2.0): **debate mode** tallies provisionally with `--no-ledger` after Stage 2
and records only the final post-rebuttal tally, and **expert-lens runs** always pass `--no-ledger`
(lens reviews aren't comparable to standard reviews, so they must not feed `stats`). This is
best-effort: a ledger write failure prints a notice to stderr but does not fail the tally. **Rows written by 4.17.0 or later** (#257) also carry `promoted: true` when that (`model`, `resolvedModel`) ended the run with a bench seat lost because it answered only in its reasoning channel — the seat `seatsReviewed` does not count; a seat its retry rescued is not marked, and judge, chair, repair and superseded rows never mark a row. On a bench that repeats an alias (`--models gpt,gpt`) those seats share one row, which is marked when any of them was lost this way. The key is absent otherwise, and absent on every row written by 4.16.2 or earlier.

---

## `amicus council verdict`

```
amicus council verdict <tally.json> [--decisions <decisions.json>] [-o|--out <out.json>]
```

**Provenance — this is the answer to "where does verdict.json come from":** `verdict.json` is a
**pure merge** of two inputs, computed by `buildVerdict(record, decisions)`
(`src/council/verdict.js`) with **no recomputation of tiers or street-cred**:

1. `<tally.json>` — the tally **record** exactly as printed by `amicus council tally --json`
   (Claude saves it to disk after Stage 2; see the worked example below).
2. `--decisions <decisions.json>` — a **JSON array**, one object per finding, produced by Claude
   during Stage 4 (the accept/deny/modify pass): `{id, decision, applied?, duplicateOf?, tierOverride?}`.
   Optional — defaults to `[]`, which produces a verdict with every finding's `decision: null`.

For each finding, `buildVerdict` looks up the matching decision by `id` and folds in `decision`,
`applied` (default `false`), `duplicateOf` (default `null`), and `tierOverride` (decision's
override wins over the tally record's, if both are present — the effective `tier` becomes
`tierOverride.to` when an override exists). Everything else (`basis`, `confidence`,
`adjudications`, `raiserSeat`, `sameModelCorroboration`, `unchecked`, `streetCred`, `runStats`, `tierCounts`)
passes through from the tally record unchanged, and `meta.seats` is carried across as the
top-level `seats`.

⚠️ **`buildVerdict` is a closed projection, not a copy.** Both of its literals name every key they
emit — the top level renames `meta.models` to `council`, and each finding is rebuilt from a fixed
field list — so a key added to the tally record does **not** reach `verdict.json` until it is
named here. That is why the v4.8 keys below each needed their own line.

**Output schema** (`verdict.json`, schema v2 — independent of the tally record's own
`schemaVersion`):

```json
{
  "schemaVersion": 2,
  "type": "council-verdict",
  "overallVerdict": null,
  "runId": "...", "runType": "...", "date": "...", "chair": "...",
  "council": ["deepseek", "gpt"],
  "claudeInCouncil": false,
  "findings": [
    { "id": "A1", "raiser": "deepseek", "severity": "major", "tier": "Confirmed",
      "basis": { "a": 1, "d": 0, "n": 0 }, "confidence": "thin", "tierOverride": null,
      "duplicateOf": null, "adjudications": [ "..." ],
      "decision": "accepted", "applied": true }
  ],
  "streetCred": [ { "model": "gpt", "withSelf": 1, "peersOnly": 1, "seat": "gpt#1" } ],
  "runStats": [ "..." ],
  "tierCounts": { "Confirmed": 1, "Contested": 1, "Singleton": 1, "Disputed": 0 }
}
```

**Key notes:**
- `schemaVersion` — verdict-document schema version (currently `2`).
- `type` — document-type discriminator; always `"council-verdict"` (council family v2 envelope).
- `overallVerdict` — the chair's terminal-line outcome, on **one of two disjoint scales, chosen by the run's intent**. A review run (no `intent` key) carries a verdict-scale value — `"Ship it"`, `"Fix these first"`, `"Fundamental rethink"` — parsed from the chair's `VERDICT:` line. A **task run** (`intent: "task"`, v4.9) carries an answer-scale value — `"Converged"`, `"Split"`, `"Insufficient"` — parsed from the chair's `ANSWER:` line. The two scales share no value and no keyword, which is what lets each parser be blind to the other's line; a task run therefore never reports `"Ship it"`, and a review run never reports `"Converged"`. `null` on either scale when no chair terminal line was produced (populated by the headless engine during Stage 3; `null` for a plain `council verdict` merge without engine integration).
- `intent` — **v4.9**, optional, `"task"` only. Present exactly when the run was launched with `--intent task`; absent means review — the engine never writes `"review"` (emit-when-task, the same idiom as `tag`). It is the key every renderer forks on: the report's concurrence qualifier and header word, the fold's and the Workspace chip's `ANSWER:`/`VERDICT:` label, and the chair's own packet/parser upstream of this document.
- `seats` — **v4.8**, optional. The tally record's `meta.seats` (same `{id, alias, role, lens, position}` shape), promoted to the top level next to `seatLoss`. Present only when the tally record carried one, i.e. only when the bench repeated an alias. It is what makes the `alias#N` ids on `findings[].raiserSeat`, `adjudications[].seat` and `runStats[].seat` resolvable from the verdict **alone** — before v4.8 the verdict named seats it could not resolve. `council report` reads it to give each seat its own adjudication-matrix column; when it is absent, or is not an array of objects each carrying a string `id`, the **adjudication matrix** falls back to alias space whole and renders exactly as it did before v4.8. ⚠️ **That fallback is the matrix's alone — it is not a whole-document guarantee.** The street-cred table beside it labels each row from `streetCred[].seat` whenever the row carries one, a predicate independent of this key, so a verdict with seated `streetCred[]` rows and no usable `seats` renders seat ids in the street-cred table and aliases in the matrix (measured on an absent `seats`, a non-array `seats`, and an array-of-strings `seats`). In-process both fields come from the same twin bench and travel together; the split is reachable on a hand-assembled or externally-supplied record, which `buildVerdict`'s own docblock names. A verdict written before v4.8 carries no `streetCred[].seat` at all and is unaffected.
- `findings[].raiserSeat` — **v4.8**, optional. The raising seat's id, carried through from the tally record; absent unless the bench repeated an alias. `findings[].raiser` stays the alias.
- `findings[].sameModelCorroboration` — **v4.8**, optional, `true` only. Carried through from the tally record; see the tally-record notes above for the stamp's meaning **and for the two directions in which it is wrong** (it misses one model behind two aliases, and it fires falsely on one alias behind two executables).
- `findings[].unchecked`, `findings[].basis.u`, `tierCounts.Unchecked` — **#307**, optional. Carried through from the tally record when present (see the tally-record notes above); a verdict without an Unchecked finding has none of them.
- `coverage` — **#307**, optional: `{access, tools: {seats, judges}, parts: [{briefingBytes, shown?, total?}]}`, the record described under `--coverage` in [`amicus council run`](#amicus-council-run). Written by the engine to `run.json` and `verdict.json`; `shown` and `total` (each `{bytes, files}`) appear only when the caller declared them. A document built from inputs that carry none (a hand-assembled tally, an old run) omits it, and a rebuild with `amicus council verdict` or `amicus_verdict` keeps the run folder's existing block (MCP: pass it as `coverage`).
- `seatsReviewed` — **#202**, optional: `{reviewed, unverified, refused, of}`, derived from `runStats` at build time (never passed in) and emitted only when the record carries at least one bench-role row (`seat`, `critic`, `lens:<slug>`), so `0 of 0` is never written. `of` counts bench seats post-retry (a healed seat once — its first attempt is `role:'superseded'`), `reviewed` those whose leg completed, and `unverified` (**v4.9.8**, #242) those among them whose findings came from a repair of a response with no parseable findings block (`runStats[].findingsUnverified`); the tally scored those findings, nothing verified the repair, and the flag is not a stub detector (a real review whose trailing JSON block was malformed carries it too). `refused` (**v4.9.8**, council #248 round 2) counts those whose repair was refused (`runStats[].repairRefused`): the seat contributed no findings at all and would otherwise read as a full reviewer on every gate surface. Both are always written with the census and never more than `reviewed` — the census and the report share one predicate (a bench role, a completed leg, and the literal `true` or a plain-object `repairRefused`), so a flagged row that is not a completed bench seat is counted nowhere and rendered nowhere. The report's `unverified-repair` and `repair-refused` rows name such seats; the check title and sticky comment print `(N unverified)` and `(N refused)` only when non-zero; at the end of a run whose counts are non-zero the CLI prints one `Notice:` line on stderr naming the seats. A seat whose every findings repair failed or was skipped (#309) stays in `reviewed` and is counted in neither `unverified` nor `refused`: its `findings-lost` degrade is the record, it is named on the same end-of-run line, and the run exits 2.
- `sources` — **#379**, optional: one row per seat, `{seat, searches: {ok, failed, limited?}, pages: [{url, status, chars?, truncated?, type?, code?, by?, tried?}], cited: [{url, seen}], readerLimited?}`, where `status` is `opened` or `failed` and `seen` is `opened`, `failed`, `search`, `elsewhere` or `none`. `searches.limited` says how many of the `failed` searches were refused because there were too many, and is there only when some were. With the [page reader](#tool-access-per-usage---tools) on, `by` says what read an opened page (`webfetch`, `parallel` or `firecrawl`), `tried` marks a failed page that the page reader was asked for or whose address it did not send, and `readerLimited` (`{parallel?, firecrawl?}`) in how many calls that service refused because there were too many requests. Written by the engine to `run.json` and `verdict.json`, and omitted when no seat had web tools or made a web call. A rebuild with `amicus council verdict` or `amicus_verdict` keeps the run folder's existing rows. See [`amicus council report`](#amicus-council-report).
- All other keys (`runId`, `council`, `findings`, `streetCred`, `runStats`, `tierCounts`) are passed through unchanged from the tally record.

**Write path:** always atomic — a `<out>.tmp-<pid>` file is written first, then renamed over the
target (`writeVerdictAtomic`), matching the repo's `wave.json` convention. Default output path is
`./verdict.json`; override with `-o`/`--out`.

**Re-rendering after Stage 4 (`--render`).** `council verdict`'s `--render` flag refreshes
`report.html` next to the freshly-decided verdict in the same call — without it, `report.html`
stays the engine's undecided pre-Stage-4 render, and a user opening it would see decisions that
were never actually made. It calls the same renderer `amicus council report` uses
(`buildReport(..., {format: 'html'})`) and writes the HTML into the output path's directory; a
render failure after a successful verdict write reports the error but leaves `verdict.json` on
disk (re-run `amicus council report <verdict.json> --html` manually to recover — the verdict
itself is not lost). The MCP equivalent is `amicus_verdict`'s `render: true` + `outDir:
<run-folder>`. Because that tool is pure/stateless and writes nothing unless both are given, this
is a **second** call after the first: call once with `record`/`decisions` and no `render` to get
the decided verdict back as JSON and write it to `<run-folder>/verdict.json` yourself, then call
again with `render: true` and `outDir: <run-folder>` — this refreshes `<outDir>/report.html` on
disk and also returns the verdict's Markdown rendering (the Markdown the Claude-authored
`report.md` embeds — `src/` writes no such file); it still does not write `verdict.json` itself.

**Windows PowerShell 5.1 caveat** (also called out in SKILL.md): redirecting `council tally`'s
`--json` output with a bare `>` writes UTF-16 under legacy PowerShell 5.1, which then makes
`council verdict` fail to parse `tally.json` with a confusing `BAD_ARGS` — pipe through
`| Out-File -Encoding utf8` on 5.1, or run under pwsh 7+/bash.

---

## `amicus council report`

```
amicus council report <verdict.json> [--wave <wave.json>] [--md|--html]
```

Pure renderer — reads `verdict.json` (+ optional `wave.json`, used only to source the wave's total
cost) and produces **one self-contained string**: Markdown (default) or a self-contained HTML page
(`--html`). No scoring, no anonymization, no synthesis — those already happened upstream. Thin CLI
wrapper over `buildReport()` (`src/council/report.js`, which builds the neutral model and
dispatches to `report-md.js` / `report-html.js` — the two renderers that own the string formats).

**What it renders**, in this order: a header (run type, id, date, chair, council members, and the `Coverage:` line when the verdict carries a `coverage` record), a
tier-count summary table — headed **Verdict summary** on a review run and **Answer summary** on a
task run, since a task run produces an answer, not a verdict, and on a task run followed by the
one-line concurrence qualifier (*tiers report peer concurrence, never verification*) — a
**What was lost** section
when the run degraded — and, since v4.9.8 (#242), one row per seat whose findings came from a
repair of a response with no findings block (channel `unverified-repair`) and one per refused
repair (channel `repair-refused`, naming the code); since #309 the sink's own `findings-lost` record (a seat whose every findings repair failed or was skipped) lists there like any other degrade — and, since N-01, one per leg (any role, a debate's
rebuttal and re-vote legs included) whose `runStats` row carries `lateError` (channel `late-error`, quoting the error and saying whether the run used the leg's text; the run also prints it as one `Notice:`
line on stderr at the end, the seat still counts as reviewed and the exit code does not move) —
derived from `runStats[]` when the report is
built, so re-rendering an older `verdict.json` shows them too — plus a **Notes** list for
informational records (e.g. a task run's ledger-skipped announcement), the **adjudication
matrix** (finding × judge, `✓`/`✗`/`–`, `?` for `unverifiable` or any other verdict outside those three, and blank for no
vote, with `*` marking the raiser's own vote), the **peers-only street-cred table**, **findings grouped by
tier** (Disputed first; an Unchecked section, with each raiser's "Could not check" note, only when a finding is in that tier; a mark that was lifted prints under its own tier as "Raiser's note (could not check at the time)"), and a **cost table** (per-model status/duration/cost + wave total,
sourced from `runStats[].usage`). When the verdict carries `sources`, a **Sources each seat opened** section sits directly before the cost table.

**Sources each seat opened.** amicus records what every `webfetch` and `websearch` call of a seat
returned: the address, whether it opened, the HTTP code when it did not, and the length. The
record holds no page text. No model is asked, so the recording itself adds nothing to the run's
cost. The summary does make the judges' and the chair's prompts longer.
The section gives one line per seat that returned a review, such as `4 searches, 6 pages opened, 1 could not be opened;
cites 9 addresses: 6 opened, 2 seen only in search results, 1 not seen`, and then the addresses.
Failed searches are counted in the same line, such as `5 searches (2 failed, 1 of them refused for
too many requests)`. A search that Exa refused, or answered with an error, counts as failed.
The HTML report folds each seat's addresses away until you open them. Addresses are plain text,
never links. A page that opened with under 500 characters is marked nearly empty, and a PDF is
marked as possibly not readable. A page whose text came from the [page reader](#tool-access-per-usage---tools)
says so, such as `(read through Firecrawl, 5,200 characters, cited)`. A seat that had web tools and made no call is listed too. A run
whose seats had no web tools and made no web call has no section. If a seat's row in `verdict.json`
cannot be read, the section says how many were left out.

Each address a seat cites in its review gets one of five marks:

| Mark | What it means |
|---|---|
| opened | the seat fetched the page and got it |
| could not be opened | the seat tried, and the fetch failed |
| seen only in search results | the address came back from a search, and amicus has no record of it anywhere else |
| seen elsewhere | the seat did not open the address, but it was in the briefing, or in the output of a tool other than search (another page or a file) |
| not seen | amicus has no record that the seat saw it |

Read the marks with their limits in mind:

- A redirect can make an opened page look unseen. The engine reports the address that was asked
  for, not where it ended, so a seat that cites the final address shows as `not seen`.
- So can the same page under another address: a raw GitHub file, a mobile page, a DOI.
- Reserved example hosts, such as `example.com`, are not counted. Any other made-up address, in code
  for instance, counts as cited and usually shows as `not seen`.
- Addresses that differ only in letter case count as one page. So do addresses that differ only in
  `http` or `https`, a leading `www.`, a trailing slash, the part after `#`, or tracking parameters
  (`utm_source`, `gclid`).
- A web call that never finished is not counted.
- A source seen only in search results can still be right. A search returns text from the page.
- When the seat itself opens a page through a reader or archive site, the original address counts as
  `seen elsewhere`. With amicus's own page reader it counts as opened.
- Pages opened by a nested agent are not recorded. Neither are pages fetched by other means, such
  as a shell command.
- The marks say which addresses were opened. They do not say whether a claim is right, and quotes
  are not checked. An outside page reader tidies the text and can return a saved copy, so a quote from such a page
  can differ slightly from the page itself.

The judges get each seat's counts and addresses with review letters for names, and the chair gets
them with seat names. They get the list of pages a seat opened only when that seat cites an address
marked `not seen`, so that they can spot the same page under another address. Each list holds at
most 40 addresses. Both are told that a source seen only in search results can still be
right. So those addresses reach their providers too (see [PRIVACY.md](../PRIVACY.md)).
When the run includes a review from a file (`--claude-review`), the judges get none of this, because
amicus has no record for that review and its missing line would show them which one it is; the chair
and the report still list the seats, with no line for the review from the file.

In the summary, a value in an address is masked when its parameter's name says it is a secret or a
session id (`token`, `api_key`, `signature`, `sessionid` and the like). So is a key that amicus holds
or knows by its form, wherever it is in the address. Any other secret in the path, or under another
name, is not caught. The seat's own saved log keeps the address as the seat wrote it, keys included.
The same rows are in `run.json` and `verdict.json` under `sources`.

⚠️ **v4.8 — on a bench that repeats an alias, the matrix is keyed by SEAT.** When `verdict.json`
carries a `seats` table the columns are titled `deepseek#1` / `deepseek#2` rather than two
identical `deepseek` headers, the Raiser cell names the raising **seat**, and the `*` marks that
seat's column only — so exactly one of two same-alias columns carries it. This is a bug fix as
much as a rename: the old alias key was **last-wins**, so the second seat's vote overwrote the
first's and a finding whose `basis` was `a0/d1` could render as two agreements, both starred. Now
the rendered row and the finding's `basis` agree. **Benches with no repeated alias are
byte-identical to v4.7** — every seat id there *is* its alias, so nothing in the document differs
and nothing in the render does either. A verdict with no `seats` table renders its **matrix** in
alias space exactly as it always has — including anything written before v4.8, which carries no
seat fields at all. ⚠️ **The street-cred table below the matrix is not covered by that sentence.** Its row labels
come from `streetCred[].seat`, never from `seats`, so a hand-assembled verdict carrying seated
street-cred rows without a usable `seats` table shows `deepseek#1`/`deepseek#2` there while the
matrix stays in alias space. See the `seats` key note in the verdict-document schema above.

⚠️ **v4.8 — the `UNATTRIBUTED` column.** A vote the matrix cannot attribute to a column is no
longer dropped from the render. The vote→column join **refuses** a key that identifies nothing — an
empty string, a missing or non-string `judge`, or a seat id or alias that names no column on the
bench — and folds every such vote into one extra column, headed `UNATTRIBUTED` and placed last
among the judge columns. This closes the gap this section used to disclose: a judge whose Stage-2
leg never bound to its seat emits no `adjudications[].seat`, so in seat space its vote keys to a
bare alias no column reads. Before v4.8 that vote counted in `basis` and rendered nowhere; now it
counts in `basis` **and** renders.

- **`basis` does not move.** This is a rendering change only — such a vote was always counted and
  still is. It is the same property the seat re-key above exists for: what the row shows and what
  `basis` says now agree.
- **The column appears only when a vote actually folds.** A document in which every vote is
  attributable renders exactly as it did before — no extra column, and never an empty one.
- ⚠️ **Read the header as “no column on this bench”, not “nobody knows who voted”.** The rule the
  renderer applies is about the **column**, not the voter: a vote lands here when its key names no
  column on *this document's* bench. Usually that also means the voter is unidentifiable — but not
  always. A vote whose `judge` names a model the report deliberately keeps off the bench folds here
  too, with its `judge` field intact in the document. The column says *this vote had nowhere to go*.
- **Every folded vote on one finding shares one cell, last-wins.** One column is the deliberate
  design — it records a fact about the document, not one per voter — so two folded votes on the same
  finding collapse to the later one's verdict. What tells them apart is a seat id, and supplying one
  is a producer-side fix, not a rendering one.
- **The Council Workspace matrix applies the same refusal**, over the `tally.json` roster described
  in the paragraph below. The two are deliberately separate implementations rather than a shared
  module, and they are held in agreement by an exhaustive cross-product test rather than by
  construction. ⚠️ **One known exception, disclosed rather than fixed:** on a
  `--claude-review` run the report filters the reserved `claude` seat off its bench while the
  Workspace keeps it, so a hand-authored `judge: "claude"` vote folds to `UNATTRIBUTED` in the
  report and lands in the `claude` column in the Workspace. No engine run emits such a vote. The
  two rosters are built from different sources, and reconciling them is deliberately out of scope
  here.
- ⚠️ **One residual, disclosed rather than fixed:** if a bench seat is *literally* named
  `UNATTRIBUTED`, no extra column is added and folded votes land in that seat's own column. Nothing
  reserves the name, so this is reachable only by naming a seat that way on purpose.
- This is **not** the same thing as `findings[].unattributedPeerDrops` in the tally-record schema
  above. That field counts votes the *peer filter* excluded from `basis` on the raiser side, and
  ruling R2 deliberately leaves those excluded; this column renders a vote that
  **is** in `basis` but had no column to land in. Different mechanism, different document, opposite
  effect on `basis`.

In the Council Workspace the same matrix is built from `tally.json` (via `tally.meta.seats`) and
behaves identically, with one deliberate difference: it keeps rendering the blank `claude` column
that the report filters out. **Blind mode never renders a seat id** — a seat id contains its
alias, so both twins collapse to `Review A` there, exactly as before v4.8. Its legend is worded
`* raiser` where the report's reads `` `*` raiser's own vote ``; the two say the same thing, and
both now refer to the raiser's seat. The report's legend gains a **second** line the Workspace
matrix does not carry — `` `†` `` marks a finding corroborated only by another seat running the
same model — so from v4.8.0 the two legends are no longer interchangeable. That line, and the `†`
itself, appear only on a run that actually raised such a finding, which is a twin bench only.

⚠️ **v4.8 filed a SECOND report/Workspace divergence, in the street-cred table — CLOSED in v4.9.**
The sentence above is scoped to the **matrix**, and stays true. All three street-cred renderers now
label each row `seat || model`: `report-md.js` and `report-html.js` (v4.8), and the Workspace's own
(`electron/workspace-ui/workspace-matrix.js :: renderVerdict`, v4.9). A twin bench reads
`gemini#1` / `gemini#2` in every one of them, instead of the Workspace reading `gemini` twice with
different numbers under one identical name; on any bench with no repeated alias all three are
unchanged, because every seat id there *is* its alias. ⚠️ **Blind mode is the deliberate exception
and is unchanged**: the Workspace still shows the anonymised label, falls back to the model alias
when no label resolves, and renders a seat id in neither case — a seat id contains its alias, so
printing one would defeat blind mode (the same rule the matrix follows two paragraphs above).
`BACKLOG.md` filed this behind the gate *"`opts.labelOf` must accept a seat id"*, which the fix did
not need: `labelOf` stays alias-keyed, because the value blind mode has to show was never the seat.

This is the same renderer the `second-opinion` skill calls in Stage 5 to produce `report.html`.
**`report.md` and this renderer's output are two different files** — `report.md` is Claude-authored
prose that includes a copy of this renderer's Markdown as one section, not this renderer's own
output; see [Where artifacts live](#where-artifacts-live) for the exact contract.

**`--html` output** is a self-contained page (one file, inlined styles) — the default artifact to
hand a user, per the skill.

---

## `amicus council stats`

```
amicus council stats [--json]
```

Reads the **append-only ledger** (`council-ledger.jsonl`, written by every non-`--no-ledger`
`council tally` call) and aggregates per-model reliability across **all past council runs on this
machine** — this is historical, cross-run data, not anything from a single tally/verdict. Thin CLI
wrapper over `deriveReliability()` (`src/council/ledger.js`).

Since v4.0 (council schema v2), `--json` wraps the rows in the family envelope —
`{ "schemaVersion": 2, "type": "council-stats", "models": [ … ] }` — the per-model row
shape below is unchanged. (Pre-4.0 emitted the bare array.)

**Output**: one row per RESOLVED model (v4.7 — rows that carry `resolvedModel` group by the
executable id that served; rows without one group by alias and are marked `legacy`). Each row
also lists `aliases[]` — every alias observed for the group, most recent first; the chair
fallback promotion launches `aliases[0]`.

| Field | Meaning |
|---|---|
| `runs` | Number of ledger rows for this model (one per council run it participated in). |
| `lowN` | `true` when `runs < 3` — treat the numbers as noisy. |
| `avgStreetCredPeersOnly` | Mean of `streetCredPeersOnly` across all runs (`null` if the model was never judged). |
| `lifetimeConfirmRate` | Mean, across runs, of `(findings this model raised that landed Confirmed) / (findings this model raised)`. An Unchecked finding (**#307**) counts in the denominator and in neither rate's numerator, the same as a Singleton. `null` when `judged` was false for every run or the model raised nothing. |
| `lifetimeFactErrorRate` | Same shape, but for the `Disputed` tier — a proxy for how often the bench caught this model asserting something wrong. |
| `conformance` | Tally of `{clean, repaired, unstructured, none}` counts — how often this model's Stage-1 findings JSON needed a repair re-prompt. `none` counts the ledger rows whose deciding legs all produced nothing to check (a row's bench legs decide it, or its chair legs when it has no bench leg; a leg produces nothing when, for example, it dies or times out, or it is a Stage-1 seat that answers only in its reasoning channel); ledger rows written by earlier releases recorded those as `clean`. |
| `aliases` | Every alias (row-level `model` value) observed for this group, most recently observed first (v4.7). `aliases[0]` is the launch-preferred name. |
| `legacy` | `true` when every row in the group lacks `resolvedModel` — alias-keyed history from before resolved-id segmentation, or leg-less rows whose resolution is unknowable (v4.7). Omitted (not `false`) when the group has any resolved rows. |

This is the source of the reliability numbers that the `second-opinion` skill's Stage 0 model
recommendations use. The model notes hold no such numbers: **do not copy them there**.

**Task runs have a record of their own.** A task run adds no reliability row, because peers ranking answers is not
defect finding. When a task run reaches its verdict, each seat's facts are appended to `council-task-runs.jsonl`
in the config folder, one line per seat, with lens runs included. `council stats` sums them per model under the
heading `Task runs (what each seat did; no peer ranking, and not counted above)`, and `--json` and
`amicus_council_stats` carry the same rows as `taskRuns` (no key when there is nothing to show). Chair choice and
`amicus doctor` do not read the file.

| `taskRuns` field | Meaning |
|---|---|
| `runs` | Distinct task runs. `lowN` is `true` under 3. |
| `seats`, `delivered` | Seats the model filled, and how many delivered an answer (`delivered n/m` in the text table). |
| `retried` | Seats whose record is from a second attempt, after a failed first one by the same model. A second attempt that left no record of its own is not counted. When the bench repeats a name, one is also not counted if the last attempt of any seat with that name left no record, or if the record does not settle whose first attempt failed. |
| `conformance` | Tally of `{clean, repaired, unstructured, none}`: the worse of the seat's answer and its ranking of the others. `none` when nothing was checked, or when another model wrote the ranking. |
| `pagesOpened`, `cited`, `citedNotOpened` | Pages opened, addresses cited, and cited addresses with no record that the seat opened them. Summed over the seats that had a tool to open pages (under `--agent`: in runs where a seat opened one); `null` when none had. |

A seat whose model is not on record is listed under the name you gave it, and a model reached both directly and through
OpenRouter is listed once for each, so one model can have more than one row. If the file cannot be read, the
reliability numbers still show: `council stats` prints a `Notice:` and the JSON has `taskRunsError` in place of
`taskRuns`.

---

## Council presets: `save` / `list` / `show`

```
amicus council save <name> --models a,b,c
amicus council list [--json]
amicus council show <name> [--json]
```

A named preset is just a saved `--models`-style list that `--council <name>` (on `fanout` and the
`amicus_fanout` MCP tool) can run in one shot, instead of spelling out `--models` every time.

- **`save`** validates ≥2 members (each must resolve via the same alias/catalog logic
  `resolveCouncilMembers` uses — a known alias, or a raw `provider/model` id containing `/`) and
  writes them to `~/.config/amicus/config.json` under `councils.<name>`. Overwrites silently
  report `overwritten: true` in `--json` mode — this is also how you shadow a built-in bench.
- **`list`** shows your saved councils **plus** the three built-in benches (`free`, `budget`,
  `frontier`), each marked `builtin: true`. If a saved council shares a name with a built-in,
  **both** entries are listed — the saved one (`builtin: false`) is the one `--council <name>`
  actually resolves to; the built-in entry gets `shadowed: true`.
- **`show <name>`** resolves a name exactly like `--council` does (user config first, built-in
  fallback) and reports the raw members plus a `resolved`/`dropped` split — diagnostic-only, so it
  still reports even for a council currently below the 2-member usable minimum (unlike an actual
  run, which refuses below 2).
  A member counts as resolved when its own id is in the cached catalog, or when the router
  (`route-launch.js :: resolveRouteSync`, with the keys you hold and your default gateway
  mode) would launch it through a gateway whose row is listed. A member is dropped, with its
  reason, in two cases: an alias that no longer maps to a model ("alias no longer resolves to
  a known model"), or an id the catalog lists in neither way above ("resolved id is not
  present in the cached model catalog"); the second covers a member whose OpenRouter row is
  listed when you hold no OpenRouter key. A member whose own id is listed is seated without a
  key check, so it can still fail at launch. A local-provider member whose alias resolves is
  always seated, and an empty catalog never causes the second kind of drop.

**Built-in benches** (work with zero setup): `free` (zero-cost `:free`-suffixed OpenRouter models,
resolved dynamically from the live catalog), `budget` (cheap workhorses, one per vendor family),
`frontier` (premium flagships, one per vendor family).

---

## Worked example

Everything below was run against the real `amicus` binary while writing this page — no mocked
output. Two reviewers (`deepseek`, `gpt`) reviewed a pricing page; deepseek raised one finding,
gpt raised two.

**1. `tally-input.json`** — assembled by Claude at the end of Stage 2:

```json
{
  "meta": {
    "runId": "pricing-page-council",
    "runType": "design-review",
    "date": "2026-07-02T18:00:00Z",
    "models": ["deepseek", "gpt"],
    "chair": "deepseek",
    "claudeInCouncil": false
  },
  "findings": [
    { "id": "A1", "raiser": "deepseek", "severity": "major",
      "claim": "The three-tier pricing table omits a monthly/annual toggle." },
    { "id": "B1", "raiser": "gpt", "severity": "minor",
      "claim": "The 'Enterprise' tier has no visible CTA button." },
    { "id": "B2", "raiser": "gpt", "severity": "blocker",
      "claim": "Listed prices contradict the numbers in the FAQ section." }
  ],
  "adjudications": [
    { "findingId": "A1", "judge": "deepseek", "verdict": "agree" },
    { "findingId": "A1", "judge": "gpt",      "verdict": "agree" },
    { "findingId": "B1", "judge": "deepseek", "verdict": "neutral" },
    { "findingId": "B1", "judge": "gpt",      "verdict": "agree" },
    { "findingId": "B2", "judge": "deepseek", "verdict": "dispute" },
    { "findingId": "B2", "judge": "gpt",      "verdict": "agree" }
  ],
  "rankings": [
    { "judge": "deepseek", "order": ["gpt", "deepseek"] },
    { "judge": "gpt",      "order": ["gpt", "deepseek"] }
  ],
  "runStats": [
    { "model": "deepseek", "role": "council", "wasChair": true, "conformance": "clean",
      "status": "complete", "durationMs": 41230,
      "usage": { "cost": { "amount": 0.038, "source": "reported" } } },
    { "model": "gpt", "role": "council", "wasChair": false, "conformance": "clean",
      "status": "complete", "durationMs": 37810,
      "usage": { "cost": { "amount": 0.052, "source": "reported" } } }
  ]
}
```

**2. Tally** — note deepseek's `B2` dispute makes it Contested even though gpt agrees; `A1` gets
one uncontested peer agreement (Confirmed, thin); `B1` draws no agree/dispute at all (Singleton):

```bash
$ amicus council tally tally-input.json --json > tally.json
$ amicus council tally tally-input.json
Council tally (pricing-page-council)
  Confirmed 1  Contested 1  Singleton 1  Disputed 0
  Cost: $0.0900
```

**3. Stage 4 decisions** — Claude presents the three tiers, the user decides:

```json
[
  { "id": "A1", "decision": "accepted", "applied": true },
  { "id": "B1", "decision": "deferred" },
  { "id": "B2", "decision": "accepted", "applied": true }
]
```

**4. Verdict** — merges the tally record with the decisions above:

```bash
$ amicus council verdict tally.json --decisions decisions.json -o verdict.json
Verdict (schema v2, pricing-page-council) → verdict.json
  accepted 2  deferred 1
```

**5. Report** — deterministic rendering of `verdict.json` (`--md` shown; `--html` produces the
same content as a self-contained page):

```bash
$ amicus council report verdict.json --md
```
```
# Council Report — design-review (pricing-page-council)

_2026-07-02T18:00:00Z · chair: deepseek · council: deepseek, gpt_

## Verdict summary

| Tier | Count |
|---|---|
| Disputed | 0 |
| Contested | 1 |
| Confirmed | 1 |
| Singleton | 1 |

## Adjudication matrix

| Finding | Sev | Raiser | deepseek | gpt | Tier | Decision |
|---|---|---|---|---|---|---|
| A1 | major | deepseek | ✓* | ✓ | Confirmed | accepted |
| B1 | minor | gpt | – | ✓* | Singleton | deferred |
| B2 | blocker | gpt | ✗ | ✓* | Contested | accepted |

_Legend: ✓ agree · ✗ dispute · – neutral · `*` raiser's own vote_

## Street-cred (peers-only; lower = better)

| Model | peers-only | with-self |
|---|---|---|
| deepseek | 2.00 | 2.00 |
| gpt | 1.00 | 1.00 |

## Findings by tier

### Contested
- **B2** (blocker, raiser gpt) — a0/d1/n0 — accepted (applied)

### Confirmed
- **A1** (major, raiser deepseek) — a1/d0/n0 — accepted (applied)

### Singleton
- **B1** (minor, raiser gpt) — a0/d0/n1 — deferred

## Cost

| Model | Status | Duration | Cost |
|---|---|---|---|
| deepseek | complete | 41s | $0.0380 |
| gpt | complete | 38s | $0.0520 |
| **Wave total** | | | $0.0900 |
```

This bench's two aliases are distinct, so its matrix and legend are byte-for-byte what every
pre-v4.8 run produced. On a bench that **repeats** an alias the columns split by seat
(`deepseek#1` / `deepseek#2`) and the legend's `*` marks the raiser's **seat** — see "What it
renders" above.

**6. Stats** — after this run's `tally` call appended to the ledger:

```bash
$ amicus council stats
model            runs  avg-cred  confirm  fact-err  notes
deepseek            1  2.00     1.00    0.00   low-N   legacy
gpt                 1  1.00     0.00    0.00   low-N   legacy
```

(`low-N` because each model has only 1 recorded run — `runs < 3`. `legacy` because this
hand-assembled `tally-input.json` never sets `runStats[].resolvedModel` — v4.7 groups by
alias and marks the group `legacy` whenever none of its rows carry a resolved id; see
[`amicus council stats`](#amicus-council-stats) above.)

**7. Presets**, for reference (independent of the run above):

```bash
$ amicus council save my-bench --models deepseek,gpt,gemini
Saved council 'my-bench': deepseek, gpt, gemini

$ amicus council list
Councils:
  my-bench         deepseek, gpt, gemini
  free             [built-in]
  budget           [built-in]
  frontier         [built-in]

$ amicus council show my-bench
Council 'my-bench'
  members: deepseek, gpt, gemini
  resolved: deepseek, gpt, gemini
```

---

## Where artifacts live

Every run writes to a run folder — `output/<stem>-council/` (or `./second-opinion/<stem>-council/`
if no `output/` directory exists), or the next free numbered sibling (`<stem>-council-2/`, `-3/`,
…) when that folder already holds an earlier run's `run.json` or `verdict.json` (`council run`
refuses a folder holding another run's `run.json`, or a finished record under the same run id,
and a manual-orchestration run leaves a `verdict.json` but no `run.json`) — per the skill's
Stage 0. This section cross-checks against
[SKILL.md's "Output & naming"](../skills/second-opinion/SKILL.md#output--naming) — treat that
section as authoritative if the two ever drift; file an issue if they do.

| File | Written by | Contains |
|---|---|---|
| `review-<model>.md` × N | Claude, from each Stage-1 leg's output | Prose review + trailing findings JSON block (this is what `council validate` checks). |
| `crossreview-matrix.md` | Claude, after Stage 2 | De-anonymized adjudication grid + street-cred table (hand-assembled from the tally record, not this renderer). |
| `tally.json` | `amicus council tally --json`, redirected to disk | The tally record — input to `council verdict`. |
| `verdict.md` | Claude, saved from the Stage-3 chair call | The chair's raw synthesized verdict (prose, unedited by Claude). |
| `verdict.json` | `amicus council verdict` | Schema-stamped merge of the tally record + Stage-4 decisions. See [provenance](#amicus-council-verdict). |
| `decisions.json` | Claude, during Stage 4 | The array passed to `council verdict --decisions`. |
| `report.md` | **Claude**, in Stage 5 | The chair's synthesis + the full Stage-4 decision log + a run-stats table (stage/model/status/duration/cost per call). **This is Claude-authored prose, not this page's renderer output.** |
| `report.html` | `amicus council report verdict.json --html` | The **deterministic** rendering shown in the [worked example](#worked-example) above — adjudication matrix, street-cred table, findings-by-tier, cost. No chair prose, no decision-log narrative. This is the default artifact handed to the user. |
| `<stem>-reviewed.<ext>` | Claude, in Stage 5 | The source artifact with accepted findings applied (editable-source runs only). |

**The one thing worth over-stating:** `report.md` and `report.html` are **not** the same content in
two formats. `report.html` is `amicus council report`'s pure render of `verdict.json` — deterministic,
no model involved. `report.md` is Claude's own synthesis document, written by hand in Stage 5,
which *includes* a copy of the same renderer's Markdown output as one section but also carries the
chair's prose verdict and the full decision log that the renderer never sees. If you only need the
deterministic data, run `amicus council report` yourself against any `verdict.json` — you don't
need Claude or a live council run to regenerate it.

---

## Leg completion and `session.status`

A headless leg ends on the first of: the engine reporting `idle`; its last message
finalizing (two stable polls); the no-output backstop (which, since #251 item 1, asks
`session.status` at its deadline and extends once, doubled and clamped strictly below
`--timeout`, when the engine reports `busy` or `retry` — when the window has room below the
leg cap (the CI retry leg, already at 912 s, has none and records `at-cap`), when a `retry`'s
next attempt falls inside it, and only once per leg; the pre-send site never extends); the
tool-stall detector; the
tool-settle ceiling (when a tool call never settles); a retry the engine schedules
past the leg deadline (`RETRY_BEYOND_DEADLINE`); or the leg `--timeout`. The
flat-output heuristic that used to end a leg after 30 stable polls now runs only
when `session.status` reports anything other than a working engine (busy or retry)
— unavailable, unrecognised — **or** when a tool call is live (where the bounded
ceiling governs). A finalized message always ends on the stable-finished path, whatever
the status. A busy (or retrying) engine with no live tool is a model still answering
— the poller cannot see its text until the message finalizes — so the leg waits. A
busy-but-wedged session therefore ends by `--timeout`, and is named that. At debug
level the trace names the veto once per flat stretch (and again whenever a non-zero
count is reset) and the exit line records the last engine status. When the fallback
heuristic ends an unfinalized message, the leg logs a warning (warn level) naming the
status it saw. A retry whose next attempt lies beyond the leg deadline ends the leg
at once as `RETRY_BEYOND_DEADLINE` — unless the last message has already finalized (the
leg completes normally) or a tool call is live (the bounded tool-settle ceiling governs).

A leg can end `complete` and still deliver nothing a council can read. When the engine's last
message carries reasoning and **no text part**, the mirror promotes that reasoning into the leg's
output — the leg ends `status: complete`, no error, with a finish other than `'length'` (typically
`'stop'`, sometimes absent) — and its document carries
`promoted: true` (emit-when-true: a leg with real answer text has no such key). Since
4.14.0 that is not a review (#257): Stage 1 skips the leg instead of materializing it,
so the seat takes the same once-only retry an empty leg takes, and a retry that answers the same
way loses the seat — a dead-seat row keeping the leg's true `status: complete`, a `reviewed` count
that excludes it, a `Notice:`, exit 2, and `seatLoss` when `--critic` was requested. Every announcement names the cause
(`… with no usable output — it answered only in its reasoning channel (40332 reasoning / 1 output
tokens, finish 'stop'), which is not a review`) — and when the provider reported no usage for that
leg, the parenthetical reads `(token usage not reported)` instead of the numbers, never a
fabricated `(0 reasoning / 0 output tokens)`: a usage record with no positive count at all is an
absence of observation, not two reported zeros, since a promoted leg produced the reasoning it
promoted. The chair's `chairAttempts[].reason` reads that one parenthetical
(`promoted.js :: tokenSplit`) and follows it; the `OUTPUT_LENGTH` reason
(`utils/output-length.js`) and the `output-truncated` note
(`output-truncated-note.js :: truncatedReviewNote`) spell the same rule and the same literal
themselves — `— token usage not reported` in place of ` after <r> reasoning / <o> output tokens`
— and are pinned equal to it. All three homes also test each COUNT the same way (**#257 R-X50**):
one predicate, `Number.isInteger(v) && v >= 0` — a fractional or negative count is not a report
anywhere, rather than a number in one surface and `token usage not reported` in the other two.
The five-count rule above is unchanged: a usage record with no positive count at all is not a
report. A reported zero beside a positive count is still a reported zero.
A Stage-2 judge's retry is a relaunch: a promoted
judge is never used as it stands — its first `-q<N>` attempt re-asks the original bundle, a
relaunch that answers with real but unparseable text gets the one remaining repair, and a relaunch
that answers in its reasoning channel again (or dies) stands the judge down; a `Note:` on the
`judge-reasoning-only` channel records which, and when fewer than two judges remain usable the
thin-cross-review reason says `answered only in the reasoning channel and was not rescued`. The
stand-down cause is ONE explicit state, and it has seven values (plus `null`, which means the
judge was rescued): `relaunch-promoted`, `relaunch-died`, `relaunch-unparseable`,
`relaunch-repair-promoted`, `relaunch-unrepaired`, `not-relaunched`, and R-X36's
`repair-promoted` — the one whose subject is a judge whose own answer was real.
`relaunch-repair-promoted` is the newest of the seven, and it used to be
folded into `relaunch-unparseable` (**#257 R-X49**): the relaunch answered for REAL, its text did
not parse, and its one repair answered in ITS reasoning channel. That ending now says so, byte
for byte — the `why`'s cause reads `relaunched once with the original briefing, and the
relaunch's answer did not parse and its repair answered in its reasoning channel`, and the note's
`data.repairPromotedAttempt` is `2` (the same field R-X36's arm carries, so one key answers
"which ask answered in the reasoning channel" on either path). A model that cannot follow the
JSON schema and a model that produced no answer text block at all are different fixes, so they
are no longer one sentence; `relaunch-unparseable` keeps its own wording and carries no
`repairPromotedAttempt`. No
`judge-<seat>.md` is written from a promoted leg; the relaunch's real text is the judge artifact.
That relaunch is recorded as one (**#257 R-X45**): a `-q<N>` wave whose runStats row is
`role: 'relaunch'`, not `role: 'repair'` — every attempt-1 relaunch of a promoted judge leaves
one, whether its adjudication was used in the end or not. When the relaunch rescues the judge,
the judge's own row carries `rescued: true` beside `promoted: true` — the judge row is attributed
to the promoted `-s2` leg (#83), so without that marker a fully rescued judge would read as a
seat that delivered nothing — and `rescued` travels through `tally.js` into `tally.json` and
`verdict.json`, declared in `schemas/council-tally.schema.json` beside `promoted`. The
`judge-reasoning-only` `Note:`'s `data` names `relaunchWaveId` (the `-q<N>` that was asked) and
`usedWaveId` (the ask whose text was adjudicated — the two differ when the relaunch's own answer
needed its one repair); its `what` and `why` are unchanged. `conformance` is the
ASKS-TO-PARSE axis and nothing else: `clean` = the first ask parsed, `repaired` = a later ask
parsed, `unstructured` = no ask parsed, `none` = no ask was checked at all (#244: a seat, judge
or chair row whose leg did not complete, or a Stage-1 leg or chair attempt whose output was
never used — a dead seat, a first attempt its retry superseded, a judge that never returned, a
failed chair attempt, the chair give-up row; earlier releases stamped such a row `clean` by
default; a dead repair, relaunch or debate row and a judge that answered empty keep
`unstructured`). So a relaunch-rescued judge is `repaired` because a later
ask parsed, and a stood-down promoted judge is `unstructured` because none did; the CAUSE lives
on the row's `role`/`promoted` and in the note, never on `conformance`. The record therefore tells a relaunch from a repair on its own — the `Note:`'s prose
is no longer the only thing that does. A promoted `-q<N>` *repair* is still a `role: 'repair'`
row carrying `promoted: true`: that is attempt 2, the one repair of a relaunch's real text, or
an ordinary (non-promoted) judge's single repair. Only a relaunch row is `role: 'relaunch'`, and
it carries `promoted: true` as well when the relaunch itself answered in its reasoning channel.
A judge whose own answer was real but unparseable and whose repair comes back in the reasoning
channel gets the same `Note:`, worded for the repair (`judge <alias>'s repair answered in its
reasoning channel`).

A reasoning-only leg whose provider reported an error at or after its reasoning is a different case
(#372). Unless it was aborted or timed out, it ends `error` with the provider's text as its reason, no
summary and no `promoted` key, and the council treats it like any other dead leg: the seat's note
quotes the provider's error, a Stage-1 seat still gets its one retry, and a judge, a debate defence or a
re-vote is not asked again. With fallback on (`--fallback`, off by default), a seat or a judge that failed
this way on a rate limit or an overload can still be replaced by another model from its fallback chain; a
debate leg cannot. The reasoning stays in the leg's `conversation.jsonl`.

Every council reader of a promoted leg stands it down the same way (#257). A promoted Stage-1
`-p<N>` or Stage-2 `-q<N>` repair solo is a failed repair attempt inside the existing bound: its
reasoning is never validated as findings nor parsed as a judgement, nothing extra is announced,
and its `role: 'repair'` row carries `promoted: true` — `repair`, because a *repair* solo is what
this is: the attempt-1 `-q<N>` of a promoted judge is a relaunch and its row says `relaunch`
instead (see the roster above), while attempt 2 and an ordinary judge's one repair stay `repair`.
A promoted chair leg is no synthesis, so
the chair-failure walk above runs exactly as for a chair that produced nothing — one retry of the
same chair, then the street-cred promotion, then give up with `overallVerdict: null` and exit 2 —
and that attempt is recorded with `outcome: 'no-output'` and a `chairAttempts[].reason` of
`answered only in its reasoning channel (…); no synthesis to read`, which the `chair-failed`
announcement prints per attempt when the whole walk gives up. The chair's own ch4 verdict-line
repair is gated the same way: a promoted repair leg supplies no `VERDICT:` line, so the existing
no-parseable-line arm of `chair-failed` fires instead —
`the chair ran but its output carried no parseable VERDICT: line`, or `ANSWER:` on a task run —
and that repair's row carries `promoted: true`. A promoted debate defence or re-vote is
unparseable rather than applied: a defence leaves every one of its bundled findings' originals
standing (`action: 'no-response'`), a re-vote leaves the judge's provisional verdict standing,
both record `conformance: 'unstructured'`, and the one bounded repair — for a promoted leg, a
relaunch with its original briefing — is the retry (a relaunch that is promoted again is
unparseable the same way) — unless the repair parses, in which case it is `repaired` and applied.
A promoted leg's reasoning is never fed back to be corrected: the relaunch re-asks the original
defence brief or the shared re-vote bundle, and only a relaunch's real text is ever repaired.
A promoted **repair** never supersedes real text (**#257 R-X46**). When a defence or re-vote
answered with real but unparseable text and its one repair came back promoted, the wave-1 text
stays the kept leg — `conformance: 'unstructured'`, and its `rebuttal-<seat>.md` /
`revote-<seat>.md` written as before — while the promoted repair is a `repair` row carrying
`promoted: true`, not a `superseded` row over real text the reader would then never see. The
round's one `debate-degraded` `Note:` names every affected seat — the raiser on a defence retry,
the judge on a re-vote retry — and what kind of retry it was,
by appending to the existing `why` (`one or more defense or re-vote legs died or returned
unstructured output`):

- one seat — `; <alias>'s repair answered only in its reasoning channel`
- several — `; the repairs of <a> and <b> answered only in their reasoning channels`
  (Oxford-free `a, b and c` beyond two)
- a retry of a *promoted* defence or re-vote is a relaunch, so it reads
  `; <alias>'s relaunch answered only in its reasoning channel again` and
  `; the relaunches of <a> and <b> answered only in their reasoning channels again`

Kinds are grouped, the groups follow the round's own first-appearance order, and with no promoted
retry at all the clause is empty and the `why` is byte-identical to any other degraded round.
Membership is decided by the RETRY, not by the row it happens to leave (**#257 R-X48**):
`runDefenseSolo` and `repairRevoteLeg` mint an explicit `promotedRetry` marker — the retrying
seat's alias beside the kind, `relaunch` when the wave-1 leg was promoted and `repair` otherwise —
whenever the retry leg is promoted, and the note is built from those markers. (That alias is the
DEFENCE's raiser on a defence retry and the JUDGE on a re-vote retry — the seat whose retry
answered in its reasoning channel, whichever side of the debate it sat on.) A promoted defence
or re-vote whose relaunch comes back promoted **and complete** supersedes its first leg under
R-X46 and therefore leaves no retry row at all; it is named all the same. Until R-X48 that one
case was silent while its timed-out sibling was named, because the clause was derived from the
rows. The four forms above are unchanged and so are the rows — only the SOURCE of the aliases
moved.
The promoted leg still gets its own row — `rebuttal`/`revote`, or `superseded` when the repair came
back with a leg of its own — carrying `promoted: true`, but no `rebuttal-<seat>.md` or
`revote-<seat>.md` of its own: `materializeDebate` skips a promoted leg as `materializeReviews`
does, and the reasoning stays in the leg's session `summary.md` and in `wave.json`. The
fallback-substitution chain is unchanged: a reasoning-only answer is not a capacity signal, so it
earns no substitute — the council rejects the leg one layer up.

A solo `amicus start`, `continue` or `resume` still prints the promoted reasoning as the answer, and follows it with one `Note:` line on stderr that says it is the model's reasoning. See
[Troubleshooting § A Seat Answered Only in Its Reasoning Channel](./troubleshooting.md#a-seat-answered-only-in-its-reasoning-channel).

---

## See also

- **[skills/second-opinion/SKILL.md](../skills/second-opinion/SKILL.md)** — the orchestration
  recipe that drives an actual council run (model selection, briefings, anonymization, the Stage-2
  tally assembly recipe, Stage 4 decision presentation).
- **[skills/second-opinion/COUNCIL-DESIGN.md](../skills/second-opinion/COUNCIL-DESIGN.md)** — the
  design spec behind the tier cascade and scoring model.
- **[docs/usage.md](./usage.md)** — full CLI/MCP flag reference for every command, including
  `council`.
- **[README "The Council"](../README.md#the-council)** — the narrative overview and cost framing.
