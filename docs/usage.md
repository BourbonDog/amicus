# CLI & MCP Usage Reference

## CLI Commands

The `am` alias is interchangeable with `amicus` everywhere.

```bash
# Core workflow
amicus start --model <model> --prompt "<task>"
amicus start --model <model> --prompt-file briefing.md --no-ui --json
amicus fanout --models "gemini,deepseek,gpt" --prompt "Review this" --json
amicus list [--status <filter>] [--all] [--search <q>] [--limit <n>] [--json]
amicus resume <task_id> [--no-ui --json]
amicus continue <task_id> --prompt "Next step..." [--no-ui --json]
amicus read <task_id> [--conversation|--metadata|--json]
amicus status <task_id> [--json]          # One-shot status for a session or wave
amicus watch <task_id> [--plain|--json] [--interval <sec>] [--ui]  # Live-render a run from any terminal, or open it in the Council Workspace window
amicus abort <task_id> [--json]
amicus abort --all [--json]

# Setup & maintenance
amicus setup                              # Full wizard: keys, default model, aliases
amicus setup --api-keys                   # Open just the API-key step
amicus aliases                      # your aliases: following (shipped pin) / pinned (yours)
amicus aliases --review             # walk the proposals — no copy-paste
amicus setup --add-alias fast=google/gemini-3.1-flash-lite-preview  # bare canonical, direct-first
amicus models                             # List the live catalog
amicus models --search gemini             # Filter by substring
amicus models --refresh                   # Force-fetch from provider APIs (+ ceilings from models.dev)
amicus models --check                     # Audit aliases against catalog
amicus mcp                                # Start MCP server (stdio transport)
amicus update                             # Update to latest version
amicus doctor [--json] [--fix]            # Diagnose setup; --fix self-heals (e.g. Electron)
amicus spend [--since 7d] [--wave <id>] [--group-by <dim>] [--rows] [--json]  # Cost rollup + attribution query
amicus key <provider> <key>               # Validate + save one API key (also: --remove / bare list)
amicus key parallel <key>                 # Save your own Parallel key, for web search and the page reader
amicus key firecrawl <key>                # Save your own Firecrawl key, for the page reader
amicus provider add|list|test|remove      # Local / OpenAI-compatible servers ($0): Ollama, LM Studio, vLLM
amicus init [--claude] [--desktop]        # Register skills + MCP on demand (postinstall re-run)
amicus council tally <input.json> --json  # Deterministic tiers + street-cred (+ ledger append)
amicus council stats [--json]             # Reviewer reliability from the ledger; also lists task runs
amicus council report <verdict.json> [--md|--html]   # Render the council run report
amicus council validate <file> [--json]   # Validate a Stage-1 findings block (exit 0/2/1)
amicus council verdict <tally.json> [--decisions <d.json>] [-o <out.json>] [--render]  # Build + write verdict.json
amicus council run --prompt-file <b.md> --models a,b,c --chair <m> [--json]  # Headless engine: reviews, cross-review, tally, chair verdict
amicus council save <name> --models a,b,c # Save a named council preset (>=2 resolvable members)
amicus council list [--json]              # List saved councils + built-ins (free/budget/frontier)
amicus council show <name> [--json]       # Resolve a council (saved or built-in) and show its members
amicus template list [--json]              # List briefing templates (built-ins marked)
amicus template show <name|path> [--json]  # Print a template's raw text
amicus pack save <name> --kind council|fanout|solo [flags]  # Save a full run config (bench/options/template)
amicus pack save <name> --from-run <id>    # ...or build one from an existing run/wave/session
amicus pack list [--json]                  # List saved packs
amicus pack show <name|path> [--json]      # Print a pack + its validation report
amicus pack rm <name> [--json]             # Remove a saved pack
```

---

## `amicus start` — Launch a Session

```bash
amicus start --model gemini --prompt "Fact-check the auth approach"
amicus start --model opus --prompt-file briefing.md --no-ui --json
amicus start --model deepseek --prompt "Generate tests" --no-ui --timeout 30
```

**All options:**

| Option | Description | Default |
|--------|-------------|---------|
| `--model <model>` | Alias, or a full id: bare `provider/model` (canonical, direct-first) or `openrouter/provider/model` (explicit force-OpenRouter). | config default |
| `--prompt <text>` | Task description. | *(required unless `--prompt-file`)* |
| `--prompt-file <path>` | Read the prompt from a UTF-8 file (XOR `--prompt`). | |
| `--agent <agent>` | OpenCode agent: `Chat`, `Build`, `Plan`. | `Chat` interactive / `Build` headless |
| `--no-ui` | Run headless (autonomous, no window). | off |
| `--json` | Emit the run result as stable JSON (requires `--no-ui`). | off |
| `--timeout <minutes>` | Headless timeout, in minutes: `0.5` is 30 seconds, and `1h` is refused. | 15 |
| `--context-turns <N>` | Max conversation turns to include. | 50 |
| `--context-since <duration>` | Time filter (e.g. `2h`); overrides turns. | |
| `--context-max-tokens <N>` | Max context tokens. | 80000 |
| `--no-context` | Skip parent conversation history. | off |
| `--thinking <level>` | Reasoning effort: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. A level the model does not declare is refused before anything is sent. A model the engine's catalogue does not know in time is sent the level unverified (`variantUnverified: true` on the record, and a `Notice:` line on stderr). Whether the level is declared does not depend on `outputBudget`; the one refusal a budget can add is `VARIANT_OVER_BUDGET`, when a declared level's own thinking budget would push the reservation past the budget. A model whose row the engine's own catalogue supplied is judged on that row: an empty variants set is a refusal, never an unverified send. Only a model the engine has no row for — its `/config/providers` entry is nothing but the descriptor Amicus registered — waits and is then sent unverified. `continue` and `resume` do not take a level — it belongs to the run that starts a session, and both reject `--thinking` rather than ignore it. | provider default (nothing sent) |
| `--summary-length <length>` | Fold summary verbosity: `brief`, `normal`, `verbose`. | `normal` |
| `--mcp <spec>` | Add an MCP server (`name=url` or `name=command`). | |
| `--mcp-config <path>` | Path to an `opencode.json` with MCP config. | |
| `--no-mcp` | Don't inherit MCP servers from the parent. | off |
| `--trust-project-config` | Load the project's own engine configuration (`opencode.json`, `opencode.jsonc`, `.opencode/`), which is otherwise not loaded. CLI only; `=false`, `=0` or `--no-trust-project-config` is an explicit no that overrides the environment and the config. Accepted by `start`, `continue`, `resume`, `fanout`, `council run` and `models --check --live`. See [Configuration](configuration.md#project-level-engine-configuration). | off |
| `--exclude-mcp <name>` | Exclude a specific inherited MCP server (repeatable). | |
| `--session-id <id\|current>` | Session to pull context from. | `current` |
| `--cwd <path>` | Project directory. | cwd |
| `--client <type>` | Client context: `code-local`, `code-web`, `cowork`. | `code-local` |
| `--position <pos>` | Window position: `right`, `left`, `center`. | `right` |
| `--fold-shortcut <key>` | Customize the fold keyboard shortcut. | `Cmd/Ctrl+Shift+F` |
| `--opencode-port <port>` | Port override for the OpenCode server. Takes effect only for a headless (`--no-ui`) start; `0` picks a free port. A port already in use is refused; the message names the process holding it, which is left running. | |
| `--session-dir <path>` | Explicit session-data directory. | |
| `--setup` | Force-open configuration before launching. Does **not** relax the `--prompt`/`--prompt-file` requirement — `start --setup` still fails fast with "Error: --prompt or --prompt-file is required" if neither is given. | |
| `--no-validate-model` | Skip model-catalog validation before launch. | validation on |
| `--gateway <mode>` | Routing override for this launch: `auto` (direct-first), `direct` (require a direct provider key), or `openrouter` (force OpenRouter). Overrides `routing.prefer` for one call. | `auto` |
| `--pack <name\|path>` | Load a saved [policy pack](#policy-packs) — its `model`/options/template fill in for anything you didn't type explicitly. | |
| `--template <name\|path>` | Render a [briefing template](#briefing-templates) (`{{prompt}}`, `{{artifact}}`, `{{artifact_path}}`, `{{date}}`, `{{project}}`, `{{var.*}}`). | |
| `--artifact <file>` | File whose content fills `{{artifact}}`/`{{artifact_path}}` (256 KB cap). Requires `--template`. | |
| `--var <k=v>` | Set `{{var.<key>}}`; repeatable. Requires `--template`. | |
| `--tag <t>` | Label this session for `list`/`--search`/`spend --group-by tag` (1-64 chars, `[A-Za-z0-9_-]`; invalid values are rejected, never silently cleaned). | *(none)* |

> Agents: **Chat** auto-approves reads and asks before writes/bash (interactive default); **Build** has full tool access (headless default); **Plan** denies edits (reads, searches and shell allowed). `--agent Chat` is interactive-only and incompatible with `--no-ui`.

**Catalog validation.** For an explicit `--model`, the model is checked against the live catalog before launch — a typo'd name fails fast with same-vendor suggestions. For a model inherited from a previous session (`continue`/`resume` without `--model`), validation is **advisory**: a warning is printed but the session starts anyway. Skip with `--no-validate-model`.

**The fold handoff.** In interactive mode, clicking **FOLD** (or headless completion) is a one-way summary handoff, not a live handback. Mechanically: the model is asked for a structured summary, which is written to the sidecar process's stdout as a `[SIDECAR_FOLD]`-tagged block; the runner that spawned the sidecar captures that stdout and persists it to the session's `summary.md` under the session directory. Your orchestrating agent retrieves it on request — `amicus read <taskId>` (CLI) or the `amicus_read` MCP tool — and the result comes back wrapped in an `<untrusted_sidecar_output>` fence (it's another model's prose entering your context, treated as data, not instructions).

---

## `amicus fanout` — Same Prompt, Many Models

Fanout runs one headless wave: every leg receives the **same** prompt concurrently (this is the shared-prompt model that the council's review stages are built on). When all legs settle, Amicus emits a single JSON wave document on stdout.

```bash
amicus fanout --models "gemini,deepseek,gpt" --prompt "Review this design" --json
amicus fanout --models "gemini,opus" --prompt-file briefing.md --json --wave-id my-wave-1
amicus fanout --council free --prompt "Review this design" --json
```

**Key options:**

| Option | Description |
|--------|-------------|
| `--models <a,b,c>` | Comma-separated aliases or full model IDs (bare `provider/model` routes direct-first; `openrouter/provider/model` forces OpenRouter). Required unless `--council` is given; mutually exclusive with `--council`. |
| `--council <name>` | Run a saved council, or one of the built-in benches `free` \| `budget` \| `frontier`, instead of `--models`; mutually exclusive with `--models`. A saved council of the same name as a built-in always takes precedence (see `amicus council list`/`show`). |
| `--prompt <text>` | Shared briefing (mutually exclusive with `--prompt-file`). |
| `--prompt-file <path>` | Read the shared briefing from a file. Preferred for long briefs and required on Windows when content exceeds ~32 KB. |
| `--wave-id <id>` | Set the wave ID explicitly; leg IDs become `<wave-id>-1` … `<wave-id>-N`. |
| `--session-id <id\|"current">` | Session ID to pull shared context from (default `current`). Same semantics as on `start`. |
| `--json` | Emit the wave document on stdout. |
| `--quiet` | Suppress per-leg progress ticks and the final wave-result summary (preflight errors are suppressed too). |
| `--max-cost <$>` | Refuse the wave if the estimated total exceeds `$` (soft ceiling). |
| `--no-cost-gate` | Disable the budget gate (per-$/Mtok threshold + ceiling) for this run. |
| `--no-validate-model` | Skip catalog validation. |
| `--gateway <mode>` | Routing override applied to every leg: `auto` (direct-first), `direct`, or `openrouter`. |
| `--pack <name\|path>` | Load a saved [policy pack](#policy-packs) — its bench/options/template fill in for anything you didn't type explicitly. |
| `--template <name\|path>` | Render a [briefing template](#briefing-templates) (`{{prompt}}`, `{{artifact}}`, `{{artifact_path}}`, `{{date}}`, `{{project}}`, `{{var.*}}`), shared by every leg. |
| `--artifact <file>` | File whose content fills `{{artifact}}`/`{{artifact_path}}` (256 KB cap). Requires `--template`. |
| `--var <k=v>` | Set `{{var.<key>}}`; repeatable. Requires `--template`. |
| `--tag <t>` | Label this wave (and every leg's spend row) for `list`/`--search`/`spend --group-by tag` (1-64 chars, `[A-Za-z0-9_-]`; rejected, not cleaned). Mutually exclusive with `--retry-failed` (`BAD_ARGS`). |

**Shared per-leg knobs.** Every leg in the wave also accepts the same per-leg options as `start`:
`--agent`, `--thinking`, `--timeout`, `--summary-length`, `--no-context`, `--context-*`, `--mcp*`,
`--no-validate-model`, `--gateway`, `--cwd`.

**Exit codes:** `0` all legs complete · `2` partial wave (at least one leg failed) · `1` none complete / hard failure · `130` SIGINT · `143` SIGTERM.

**Wave document shape:**

```json
{
  "schemaVersion": 1,
  "waveId": "...",
  "status": "complete",
  "counts": { "total": 2, "complete": 2, "error": 0, "timeout": 0, "aborted": 0 },
  "legs": [
    {
      "taskId": "...", "model": "...", "modelInput": "...", "agent": "...",
      "status": "complete", "summary": "...", "error": null,
      "createdAt": "...", "completedAt": "...", "durationMs": 0
    }
  ]
}
```

`status` is `complete | partial | error | aborted`. Each leg's `summary` is that model's full response.
`legs[]` come in `--models` order (or preset-membership order for `--council`), not completion order.

**Fanout vs. N parallel starts.** Use `fanout` when every leg should receive the **same prompt** — this is what the council's independent review waves use. Use N separate `start` calls when each leg needs a **different prompt**.

---

## `amicus council run` — Headless Council Engine

Runs the **entire adjudicated council pipeline in one command with no Claude runtime** (v4.0):
Stage-1 independent reviews → anonymized peer cross-review (with bounded repair re-prompts) →
deterministic tally → non-Claude chair verdict → `verdict.json` + `report.html`, all written to a
durable run directory. Stage-4 accept/deny decisions stay human — the engine is report-only.

```bash
amicus council run --prompt-file briefing.md --models gemini,glm --chair deepseek \
  --out-dir council-run --json --max-cost 2.00 --timeout 10
```

**Key options:**

| Option | Description |
|--------|-------------|
| `--prompt-file <path>` | The council briefing. **Required** — there is no inline `--prompt` for councils. |
| `--models <a,b,c>` \| `--council <name>` | The bench (≥2 seats); mutually exclusive, same semantics as `fanout`. |
| `--chair <model>` | Verdict synthesizer. Default `deepseek`; must **not** be a bench seat (pre-flight error). |
| `--critic <model>` | Optional adversarial seat; must **be** a bench seat. Mutually exclusive with `--lenses`. |
| `--lenses <s1,s2,...>` | Expert lenses, one per seat (count must equal seat count); forces `--no-ledger` semantics. |
| `--out-dir <dir>` | Run directory. Default `./council-<runId>/`. Must resolve inside the project directory — a path that escapes it is rejected with `BAD_ARGS` — except for a run whose seats can read the live project folder (a local `--tools` id), which must put it outside the project; a tree run (below) reads a copy, so its run folder may stay inside the project. An out-of-project `--out-dir` typed in a short (8.3) spelling is refused: type the folder's full name. A directory that already holds another run's `run.json`, or a finished record under the same run id, is refused with `BAD_ARGS` too, naming that run; a folder holding other files but no `run.json` (a briefing, say) is fine. Pick a fresh folder, or move the old run's folder aside; for a reused `--run-id`, pass a fresh one, or none. Make it a dedicated folder (an empty one, or one only amicus writes to): an existing folder that holds any link, even an unrelated one such as a `node_modules` junction when the out-dir is `.`, is refused, and so is a run file that has a second name on disk (a hard link). |
| `--json` | Emit the council-run document on stdout (error envelope + documented exit codes on failure). |
| `--max-cost <$>` | **Whole-run** ceiling on **known** spend, checked before each paid stage launch. A leg whose cost cannot be determined does not count against it and never halts the run; when the total is inexact and a ceiling is set, the run exits `2`. |
| `--timeout <min>` | **Per-leg** timeout (fanout semantics); bound the aggregate with your CI job timeout. |
| `--gateway <mode>` / `--no-validate-model` | Same routing/validation semantics as `start`/`fanout`. |
| `--debate` | Adds a Stage-2.5 rebuttal round (provisional tally → defense → re-vote → final tally) between cross-review and the final tally. |
| `--claude-review <file>` | Enters Claude's own review from a file as judged review N+1 — no leg is ever launched for it; `claude` is a reserved seat name and may not also appear in `--models`, `--chair`, or `--critic` (pre-flight error). |
| `--coverage <file.json>` | Declares what the council was shown: a JSON file `{"bytesShown": 239995, "bytesTotal": 2853750, "filesShown": 60, "filesTotal": 521}` of four non-negative whole numbers, each shown no larger than its total. The engine checks the file before any model is launched (a bad file is refused as `BAD_ARGS` with a message starting `council_coverage_invalid`, exit 1) and records it as `coverage` in `run.json` and `verdict.json`; reports and the Workspace print it as a `Coverage:` line. amicus does not measure the numbers. Without the flag the record still says what amicus knows (the briefing's size, the seat tools) and that the totals were not declared. |
| `--tree` | A **tree run** is a run whose seats read a copy. Seats read a copy of the repository's working tree (tracked files and untracked files git does not ignore) with `read`, `glob` and `grep`; the copy is removed when the run ends. The copy is of the repository's **top** folder, wherever the run starts. Review mode only; at most one of the three tree flags; cannot be combined with a local `--tools` id (`--agent` is refused on any review run). **A review run started from the CLI or the MCP server inside a git repository makes a copy by default** (a change in 4.19.0), but of the files git **tracks** only (their working-tree content, uncommitted edits included): a new file you have not `git add`ed is invisible to the seats on a default run; type `--tree` to include untracked files. Left out of the copy: secret files (`*.env`, `*.env.*`, `*.envrc`), engine configuration, `AGENTS.md`/`CLAUDE.md`/`CONTEXT.md`, `.git`, links, git-ignored files and amicus's own records. More of the repository is sent to the model providers than a briefing alone sends. By default the judges and debate legs can open files in the same copy too (see `--tree-judges`); the chair cannot. Full reference: [docs/council.md § Seats read a copy of the repository](./council.md#seats-read-a-copy-of-the-repository). |
| `--tree-ref <ref>` | The same, from the files of a git ref (branch, tag or commit): git objects are read and nothing is checked out. On git older than 2.45 a partial clone is refused. |
| `--tree-from <dir>` | The same, from a prepared folder, copied as it is; no git is needed. A relative `<dir>` is resolved against the project folder (`--cwd`, else the current directory), while `--claude-review` and `--coverage` are resolved against the current directory, as the run itself resolves them. A folder that is or lies inside one the copy leaves out whole (`.ssh`, `.gnupg`, `.git`, `.opencode`, `.config/gcloud`, `.claude/amicus_sessions`, a council record folder), or that lies below a folder of any name holding an amicus `run.json` or `verdict.json`, is refused; so is the default copy of a repository whose top lies there (skipped, with a Notice). |
| `--no-tree` (or `--tree=false`) | Briefing only: no copy. Takes no value but a true word; `--no-tree=false` is refused. Turns the default off. Refused together with any tree flag. Runs outside a git repository, task runs, and runs with a local `--tools` id (inside a git repository these say so in one Notice) get no copy by default. A review started through the MCP server makes the default copy under the folder rule in [docs/council.md § Seats read a copy of the repository](./council.md#seats-read-a-copy-of-the-repository); its `tree: "none"` input is this flag. The Council Review GitHub Action's working folder is not a git repository, so it gets no default copy; it passes `--tree-from` with a copy of the pull request's head instead, unless its caller passes `tree: false` or the copy cannot be made (see [docs/council.md § The Council Review GitHub Action reads a copy of the PR head](./council.md#the-council-review-github-action-reads-a-copy-of-the-pr-head)). Where the default copy cannot be built (over the caps of 20,000 files or 200 MB, set with `AMICUS_TREE_MAX_FILES` and `AMICUS_TREE_MAX_MB`; a partial clone on old git; a git error; an empty copy), the run goes ahead without it and prints one Notice; a typed tree flag refuses instead. A default copy the engine refuses before launch, for any reason (for example when the engine cannot list its tools, or renders the council agents differently from what the run registered), also falls back to a briefing-only run with that Notice when the same run with no copy passes the engine's launch checks; if it does not, the run stops with that no-copy refusal. The default is also skipped, with a Notice, when the repository's top folder is or contains your home folder, or when amicus cannot determine your home folder; a typed `--tree` copies it. |
| `--tree-judges` / `--no-tree-judges` | On a run with a copy, the Stage-2 judges and the debate defence and re-vote legs open files in that copy with `read`, `glob` and `grep` and no other tool (never `webfetch` or `websearch`), by default. What their tools return goes to the provider each judge or debate leg runs on; the judges are the models that reviewed as seats, and, with fallback on, a substituted judge may run on a provider no seat used. The chair and repair legs have no tools. `--no-tree-judges` (or `--tree-judges=false`) gives judges and debate legs no tools, as before. `--tree-judges` makes judge reading a requirement: refused before anything is launched when the run has no copy (`--no-tree`, a task run, a local `--tools` id, or a skipped default copy, named in the refusal). A run with no copy is unchanged. Over MCP: the `treeJudges` param. See [docs/council.md § Judges and debate legs read the copy](./council.md#judges-and-debate-legs-read-the-copy). |
| `--no-cost-gate` | Disable the per-leg price gate for the whole run (repairs + chair). |
| `--pack <name\|path>` | Load a saved [policy pack](#policy-packs) — its bench/chair/critic/lenses/options/template fill in for anything you didn't type explicitly. |
| `--template <name\|path>` | Render a [briefing template](#briefing-templates) (`{{prompt}}`, `{{artifact}}`, `{{artifact_path}}`, `{{date}}`, `{{project}}`, `{{var.*}}`). |
| `--artifact <file>` | File whose content fills `{{artifact}}`/`{{artifact_path}}` (256 KB cap). Requires `--template`. |
| `--var <k=v>` | Set `{{var.<key>}}`; repeatable. Requires `--template`. |
| `--tag <t>` | Label this run for `list`/`--search`/`spend --group-by tag` (1-64 chars, `[A-Za-z0-9_-]`; rejected, not cleaned). Every stage's sub-waves (Stage-1, critic/lens solos, Stage-2, chair, debate) carry the same tag on their wave metadata. |
| `--intent <review\|task>` | The run's intent (v4.9). `review` — the default — is never stored; `task` marks a task-mode run, recorded as `intent: "task"` on `run.json`/`verdict.json` and kept out of the reliability ledger. Over MCP: the `intent` param on `amicus_council_run`, and a hand-assembled `amicus_council_tally` input may carry `meta.intent` the same emit-when-`task` way. What forks stage by stage — and what stays byte-identical — is in [docs/council.md § Task mode](./council.md#task-mode---intent-task). |
| `--tools <a,b,c>` | Tool ids stage-1 seats may use, by the engine's own ids (v4.9.8). Task mode defaults to `webfetch` and `websearch` (when web search is on) (see [Web search](configuration.md#web-search-websearch) for what is sent and how to turn it off; `websearch` typed while search is off is refused); a page `webfetch` cannot read can go to the [page reader](configuration.md#page-reader-pagereader); review defaults to `read`/`glob`/`grep` on a copy of the repository when started from the CLI or the MCP server inside a git repository (see `--tree`), else to none; `task`/`skill`/`edit`/`write`/`apply_patch`/`question`/`invalid` are refused; anything else is validated against the engine before launch. A local tool (anything that is not `webfetch`/`websearch`/`todowrite` — `read`, `grep`, `glob`, `bash`, …) opens the **live** project folder to the seats, needs `--out-dir` outside the project tree, and turns the default copy off; `status`, `abort`, `list` and `watch` then find the run with `--cwd <out-dir>`. With `read` opted in, `.env`, `.env.*` and `.envrc` files are denied at the engine (case-sensitive on Linux; no other spelling is fenced), and the CLI prints a Notice for `read` too, naming those three fenced names and asking you to keep other secrets out; `grep`, `glob` and `bash` have no such per-file fence (grep returns `.env` contents, glob lists `.env` names) and the CLI prints a Notice when you opt any of them in. `bash` is outside every fence (run directory, home, network — including this run's own records: the label map and every review already on disk, so bench anonymity and independence do not hold under bash). Cannot be combined with `--agent` (task runs only). Over MCP: the `tools` param (tools that never touch local files — `webfetch`, `websearch`, `todowrite` — only). See [docs/council.md § Tool access](./council.md#tool-access-per-usage---tools). |
| `--agent <Plan\|Build>` | Task runs only (`--intent task`): an escape hatch that runs every leg on the engine's own agent instead of the council agents (no allowlist). **Refused on a review run** before anything is launched or spent: `Error: --agent is not available on a review run`, with a hint naming `--tools`, `--no-tree-judges` and `--intent task`. Its legs run with the run directory (inside the project) as their working directory, so a seat can read the run's own records, the label map included — use it only where that is acceptable. `Build` is edit-capable — it can edit files and run commands there, and the CLI prints a Notice when you opt into it; `Plan` denies edits but allows reads, searches and the shell — the pre-4.9.8 default, so it restores v4.9.7's behaviour, and the CLI prints a Notice for it too (every leg, judges and the chair included, can run commands). Cannot be combined with `--tools` or a tree flag. 4.19.0 accepted it on a review run with a deprecation Notice. Over MCP: the `agent` param. |

**Exit codes:** `0` full run · `2` degraded but reportable (fewer than 2 judges, chair failure —
`overallVerdict: null` — a cost ceiling hit after the tally, or a `--max-cost` ceiling set over a
total the run knows is only a floor) · `1` quorum/pre-tally failure
(error doc) · `130`/`143` signals. `amicus status|abort <councilRunId>` work on council runs
via the sessions-dir pointer file (for a run whose `--out-dir` is outside the project, pass
`--cwd <out-dir>`). There is no CLI `wait` — to block until a council run
finishes, use the MCP `amicus_wait` tool instead.

Field-by-field run-directory contents, the degradation table, and `verdict.json`'s
`overallVerdict` are documented in **[docs/council.md](./council.md#amicus-council-run)**. This is
the command the repo's Council Review GitHub Action (v2) runs on labeled PRs.

**Auto-open the Council Workspace (v4.5).** When this run is launched through the `amicus_council_run`
**MCP tool** from Claude Code (local), the same Council Workspace window that `amicus watch <runId>
--ui` opens by hand also opens automatically, detached, right after the run starts — no extra call
needed to watch it live. The plain CLI invocation above is unaffected either way: there is no MCP client to
detect on that path. Full decision order (the `ui` MCP param, the `workspace.autoOpen` config key,
and the four guards) is in **[docs/council.md's Council Workspace
section](./council.md#council-workspace-gui)**.

---

## `amicus council save|list|show` — Council Presets

A council preset is a named list of `--models`-style members (aliases or full `provider/model` IDs) that `--council <name>` (on `fanout` and the `amicus_fanout` MCP tool) can run in one shot.

```bash
amicus council save my-bench --models opus,gpt,deepseek   # Save (or overwrite) a preset
amicus council list [--json]                               # Saved presets + built-ins
amicus council show my-bench [--json]                       # Members + resolution (resolved/dropped)
amicus council show budget [--json]                         # Works on built-ins too
```

**Built-in benches.** Three names resolve even with no saved config — `resolveCouncilMembers` (the same function `--council` uses everywhere) checks user-saved councils first, and falls back to these only when the name isn't saved:

| Name | Members | Resolution |
|------|---------|------------|
| `free` | Zero-cost `:free`-suffixed OpenRouter models, one per vendor | Dynamic — resolved from the live catalog at use time (same logic as the setup wizard's free-council picker), with a small offline pinned fallback when the catalog is empty |
| `budget` | 3 cheap workhorse aliases across 3 distinct vendor families | Static — fixed aliases from the default alias table |
| `frontier` | 3 premium flagship aliases across 3 distinct vendor families | Static — fixed aliases from the default alias table |

**Which members seat.** A member is seated when its own resolved id is in the cached catalog, or when the router (the same alias and key decision a launch makes, under your default gateway mode, `routing.prefer`) would launch it through a gateway whose row IS listed: with an OpenRouter key `gemini-pro` and `deepseek` seat through `openrouter/…` even though your catalog lists no direct `google/…` or `deepseek/…` row. A member listed in neither form is dropped with its reason ("resolved id is not present in the cached model catalog"), and an alias that no longer maps to a model is dropped with "alias no longer resolves to a known model". A local-provider member whose alias resolves is always seated, and an empty catalog never causes the catalog drop (an alias that no longer resolves is still dropped). A member whose own id is listed is seated without a key check, so it can still fail at launch. The check cannot see a per-run `--gateway`: with `--gateway direct`, a member seated through OpenRouter fails at launch with the router's own error (`no_direct_key` when you hold no key for that vendor's direct API), reported as a lost seat. With `--no-validate-model`, a user alias seated through catalog pairing (an Anthropic id whose OpenRouter row uses a different spelling) launches under its unpaired `openrouter/…` spelling, with the "Model availability not validated" notice. `amicus council show` and `council run` apply the same check.

**Precedence: user config always shadows a built-in of the same name.** If you `amicus setup` the wizard's free-OpenRouter-council flow, it seeds `councils.free` in your config — that saved list then wins over the built-in `free` bench (this is the pre-existing behavior, unchanged). The same shadowing applies if you `amicus council save budget --models ...`. `amicus council list` marks a built-in `shadowed: true` when a saved council of the same name exists.

---

## Briefing templates

Render a `{{variable}}` briefing before it's sent — for `start`, `fanout`, and `council run` alike.

```bash
amicus template list [--json]              # Built-ins marked [built-in]; a same-named user file shadows one
amicus template show review                # Print a template's raw text
amicus start --model gemini --template review --artifact plan.md --var focus=performance --no-ui --json
```

A template is a built-in name, a name in your template store, or a local file path (relative or absolute). A path that names a network share or device location (`\\server\share\…`, `//server/share/…`, `\\?\…`, `\\.\…`, or `/net/…` on macOS) is refused before anything is read, whether it came from `--template`, a pack file or a run: a template value can arrive from files you did not write, and no template is worth contacting another machine for. Copy such a template to a local file instead.

**Known variables** (`src/template/render.js`): `{{prompt}}`, `{{artifact}}`, `{{artifact_path}}`, `{{date}}` (`YYYY-MM-DD`), `{{project}}`, `{{var.<key>}}` (from repeatable `--var key=value`). There is no `{{input}}` in v4.5 — that chaining variable, and the `critique`/`refine` built-ins that need it, arrive with composable waves (`--input-from`) in a future release.

**Strict by design — a typo fails loudly instead of silently dropping text:**

| Situation | Result |
|---|---|
| Template uses `{{var.foo}}`, no `--var foo=...` given | Error (`TEMPLATE_RENDER`) |
| `--var foo=...` given, template never uses `{{var.foo}}` | Notice (not an error) — printed to stderr |
| Template uses `{{prompt}}`, no `--prompt`/`--prompt-file` given | Error |
| `--prompt`/`--prompt-file` given, template has no `{{prompt}}` slot | Error — the text would be silently dropped |
| Template uses `{{artifact}}`/`{{artifact_path}}`, no `--artifact` given | Error |
| `--artifact` given, template has no `{{artifact}}`/`{{artifact_path}}` slot | Error |
| An unrecognized `{{name}}` appears anywhere in the template | Error — lists the known variables |

**Where templates live.** Markdown files in `~/.config/amicus/templates/<name>.md` — the name is the filename minus `.md`. A user file **shadows** a built-in of the same name (`amicus template list` marks it `[shadows built-in]`); there is no `template save`/`rm` — your editor is the manager. v4.5 ships one built-in, `review` (asks for a severity-tagged, artifact-grounded review ending in a one-paragraph verdict).

**`--artifact <file>`** reads a file (256 KB cap) into `{{artifact}}` (its content) and `{{artifact_path}}` (its resolved path) — pass the plan/diff/design you want reviewed as a file instead of pasting it into `--prompt`.

**MCP.** None of the three run tools (`amicus_start`, `amicus_fanout`, `amicus_council_run`) have a `template` param of their own — a [policy pack](#policy-packs)'s `briefing.template` is the only way a template reaches an MCP-invoked run, rendered against that call's own briefing text at the same single application point a typed `--template` would use.

---

## Policy packs

Save a full run configuration — bench, chair/critic/lenses, options, briefing template — and invoke it by name instead of re-typing every flag.

```bash
amicus pack save <name> --kind council|fanout|solo [flags]   # build from flags
amicus pack save <name> --from-run <id>                       # build from an existing run/wave/session
amicus pack list [--json]
amicus pack show <name|path> [--json]
amicus pack rm <name> [--json]
```

Then invoke it with `--pack <name|path>` on `start` / `fanout` / `council run` — or the `pack` param on the `amicus_start` / `amicus_fanout` / `amicus_council_run` MCP tools.

**What a pack can hold, per `kind`:**

| Kind | Bench field | Kind-specific fields | Allowed `options.*` |
|---|---|---|---|
| `council` | `bench` (a saved council name, or an array of ≥2 members) | `chair`, `critic`, `lenses` | `timeout`, `maxCost`, `gateway`, `debate` |
| `fanout` | `bench` (a saved council name, or an array of ≥2 members) | — | `timeout`, `maxCost`, `gateway`, `agent`, `thinking`, `summaryLength`, `noContext`, `contextTurns`, `contextMaxTokens` |
| `solo` | `model` | — | `timeout`, `maxCost`, `gateway`, `agent`, `thinking`, `summaryLength`, `noUi`, `noContext`, `contextTurns`, `contextMaxTokens` |

`council` packs do **not** accept `agent`, `thinking`, or `summaryLength` — they were inert on every surface (no council code path, CLI or MCP, ever reads a pack-filled one; `--agent` / the MCP `agent` param are the only way to set a council run's agent — v4.9.8 — and summaryLength is hardcoded `verbose`), so they were dropped before release rather than shipped as dead weight a pack author would reasonably expect to work. A `council` pack that still sets one fails `pack save` with `PACK_INVALID`, naming the key. They remain valid, and functional, on `fanout`/`solo` packs. Those releases recorded `medium` on EVERY session's metadata, **a fanout leg's included**, whether or not the flag was typed (a level nothing ever sent), so a pack saved with `pack save --from-run` on 4.9.3 or earlier copied it into `options.thinking` on **fanout packs as well as solo ones** — where it then applies to every seat of the bench at once. Such a pack now SENDS it: refused on every model that does not declare `medium` (kimi-k3, Haiku 4.5, deepseek-v4-pro among the curated routes), and on a model that DOES declare it the level really goes out — so a pack that was inert can now change a run's cost and behaviour. Delete the key or re-save the pack from a run that requested a level.

Every kind may also carry `description`, `version` (semver, default `1.0.0`), and `briefing.template` (a template **reference**, not rendered text — a pack never captures briefing prose).

The `version` field is set with **`--pack-version <semver>`**, not `--version` — the latter is amicus's own global "print the version" flag, which is intercepted before command dispatch and so can never carry a pack's version. `pack save --version` is rejected with `BAD_ARGS` naming the right spelling.

**Precedence: flag > pack > config default > built-in default.** A pack only fills in values you didn't type explicitly on the command line — anything you do pass always wins, and the pack is recorded on the run either way (see below), so a hand-tuned invocation of a saved pack is never ambiguous about what actually ran.

**`--from-run <id>`** builds a pack from an existing council run, fanout wave, or solo session instead of flags — resolution order is council pointer → wave `metadata.json` → solo `metadata.json`; the council pointer goes through the same fence as `status` and `list`, so one naming a directory outside the project (or a network path) is reported as not found. The run's own files are not trusted for paths: a recorded template is kept only when it is a plain template name. It captures the bench/model, chair/critic/lenses, and the run options that were actually used; **briefing text is never captured**, only a template *reference* when the source run recorded one.

**Where packs live.** One JSON file per pack, `~/.config/amicus/packs/<name>.json`. Re-saving an unchanged pack is a no-op; saving a changed pack under an unchanged version string auto-bumps its patch version instead of silently overwriting history. Every pack also carries a content hash (sha256 of its canonical, sorted-key JSON form, first 12 hex chars) computed fresh on every read — a hand-edited pack whose `version` field you forgot to bump still gets a distinct hash on any run that used it.

**Recorded on every run, whether or not any value was actually overridden:** `pack: {name, version, hash, source}` lands on the resulting solo session `metadata.json`, wave `metadata.json`/`wave.json`, or council `run.json` — `source` is `"dir"` for a saved pack invoked by name, `"path"` for one loaded by file path.

**Error codes**, all through the standard `--json` error envelope:

| Situation | Code |
|---|---|
| `pack show <missing>` | `PACK_NOT_FOUND` |
| `pack rm <missing>` | `PACK_NOT_FOUND` |
| `pack save` fails validation | `PACK_INVALID` (hard-fail; non-fatal warnings still print to stderr) |
| `--pack <name>` at run time is the wrong `kind` (e.g. a `solo` pack passed to `council run`) | `PACK_KIND_MISMATCH` |
| `pack save --from-run <unknown id>` | `BAD_SESSION` |

**Over MCP, pack resolution happens entirely in-process** — `amicus_start`/`amicus_fanout`/`amicus_council_run` never spawn a child with `--pack`; the pack's values are merged onto that call's own input before validation, exactly as they would be for a typed param. Two knobs get special handling for CLI parity: a pack's `options.maxCost` and `briefing.template` have no schema param of their own on `amicus_start`/`amicus_fanout` (neither tool exposes either directly), but they still apply — forwarded to the spawned CLI child's argv as `--max-cost`/`--template` (`amicus_fanout` always spawns; `amicus_start`'s spawn-fallback path does the same), or, on `amicus_start`'s in-process shared-server path, applied via the same budget-gate/template-render code the CLI itself uses, before any session is created. (`amicus_council_run` already has real MCP params for both, so this forwarding never triggers there.) Any *other* pack knob with nowhere to land in a given tool's own MCP schema is never silently dropped either — it comes back as an explicit `Notice: pack '<name>' sets <key>, which <tool> does not support over MCP — ignored.` content block, naming the pack's own camelCase option key (e.g. `contextTurns`, never the CLI's `context-turns`). Concretely, `amicus_fanout` has no MCP destination for `options.contextTurns`/`options.contextMaxTokens` (both notice); `amicus_start` has real `contextTurns`/`contextMaxTokens` params, so no notice there. `council` packs cannot carry `agent`/`thinking`/`summaryLength` at all (see above), so there is nothing left to orphan on that surface.

### Worked example — save, inspect, invoke

Run end to end against the real CLI (a scratch config dir, so paths below are shown in their normal
`~/.config/amicus` form rather than the test scratch path):

```bash
$ amicus pack save review-bench --kind council \
    --bench gemini,deepseek,gpt --chair opus \
    --timeout 20 --max-cost 2 --description "Standard 3-model review bench"
Saved pack 'review-bench' v1.0.0 → ~/.config/amicus/packs/review-bench.json
```

```bash
$ amicus pack show review-bench
Pack 'review-bench' v1.0.0 [council] (dir: ~/.config/amicus/packs/review-bench.json)
  hash: da084ba56162
  description: Standard 3-model review bench
  bench: gemini, deepseek, gpt
  chair: opus
  options: {"timeout":20,"maxCost":2}
  validation: ok
```

```bash
$ amicus council run --pack review-bench --prompt-file briefing.md --out-dir council-run --json
```

No `--models`/`--chair`/`--timeout`/`--max-cost` needed on that last line — they all came from the
pack. Confirmed against the run's own `run.json` for this exact invocation (irrelevant keys elided):

```json
{
  "bench": ["gemini", "deepseek", "gpt"],
  "chair": "opus",
  "pack": { "name": "review-bench", "version": "1.0.0", "hash": "da084ba56162", "source": "dir" },
  "options": { "timeout": 20, "maxCost": 2, "gateway": "auto", "outDir": "..." }
}
```

Adding an explicit flag overrides just that one value — `... --pack review-bench --chair gpt-pro`
keeps the pack's bench and cost/timeout options but chairs with `gpt-pro` instead of `opus`, and the
pack is still recorded on the run either way.

---

## `amicus models` — The Model Catalog

Amicus does **not** ship a frozen table of model names. Aliases and validation resolve against a **live catalog** fetched from provider APIs and cached at `~/.config/amicus/model-catalog.json` (24-hour TTL; the fetch works without an API key).

```bash
amicus models                  # List the catalog
amicus models --search gemini  # Filter by substring over id and name
amicus models --refresh        # Force-fetch from provider APIs (+ ceilings from models.dev)
amicus models --check          # Audit your aliases against the catalog
amicus models --check --strict # + exit non-zero on curated per-gateway drift too
amicus models --check --live   # + probe every stored alias with a real leg (spends)
```

`amicus models --check` exits with the **number of stale aliases** (capped at 100) and prints same-vendor replacement suggestions for each, so it drops cleanly into CI.

**Gateway-only routes.** A curated alias whose direct form is *derived* from its OpenRouter route (rather than
authored) is not reported STALE when that direct form is missing from the vendor's
direct namespace while the OpenRouter route still serves — a gateway-only route with
no direct sibling is a routing choice, not staleness. Deliberately gateway-only
entries (e.g. `gpt-pro`) are annotated as such (`gatewayOnly`) and have no direct form at all, authored or derived: the default alias is the pin's own `openrouter/...` id, so a launch goes through OpenRouter, `--gateway direct` on it stops with `gateway_conflict`, and no missing direct form is ever reported STALE or offered a retarget. If that OpenRouter route itself is delisted, `models --check` reports it STALE like any other alias, with a `fix: amicus setup --add-alias ...` line when the catalog has a same-vendor candidate.

### Aliases: following vs pinned

A curated alias (`gemini`, `gpt`, `opus`, `deepseek`, …) absent from `config.aliases` **follows** the pin Amicus ships and moves to the new target on every release; a present key **pins** it to that exact id and makes it reviewable.

```bash
amicus aliases            # every alias: following (shipped pin) / pinned (yours), by vendor
amicus aliases --review   # walk outdated pins in a numbered picker — no copy-paste
amicus aliases --unpin <name>   # remove a pin: a curated name goes back to following, a custom name is deleted
amicus aliases --ui       # the same editor in the setup window, landing on the Routing step (Electron)
amicus aliases --json     # the same document, for scripts
amicus aliases --review --owner   # maintainers: the same picker over the SHIPPED pins — writes src/utils/curated-pins.json
```

`--review` offers, per outdated pin: accept a newer same-tier sibling, follow the shipped pin again, choose another catalog id, skip, or never ask again for that pairing — it needs a terminal (without one it prints the list and exits 1). Picking "follow the shipped pin" removes the key from `config.aliases`, and typing that SAME shipped id into "choose another" follows too — unconditionally, whether or not the catalog carries it or is fresh, since it is the same `follow` action either way. A newer same-tier sibling is judged by vendor path, prefix and suffix around the version number; a size or variant token glued to a number (`20b`, `8x22b`) is never read as part of that version, so a differently-sized variant of a model is never offered as a "newer" sibling of it. `amicus setup` no longer seeds all 21 curated ids — it pins only the default alias you chose, and only when its live flagship differs from the shipped pin, and says so. The Electron wizard does the same: the Models step's write-preview says `follows the shipped recommendation` or `live flagship differs from the shipped <id> — pinned` for the card you pick, a default merely restored from your config on reopen is not re-written, and the Review step names every write before Finish. When the Routing step has staged anything for the alias your default names (an unpin, an accepted proposal, an edit), Finish keeps that and does not apply the Models step's pick over it — the Routing step is the last word on an alias.

Accepting a catalog-vouched id needs a catalog fresher than 24 hours — the picker refreshes it inline first (an authenticated model-list call to each provider you hold a key for, the same call `amicus models --refresh` makes); `follow` never needs the catalog.

**Staying current without running anything.** After any command that ran in a terminal (other than `amicus aliases` itself, whose footer already shows the count), Amicus prints one line on stderr when updates are waiting — `2 alias updates available — amicus aliases --review` — at most once a day, computed from the cached catalog and never from the network; a proposal you *never ask again* stops counting. Once a week at most — after a command that exits 0 and finds the cached catalog older than seven days — it starts the same keyed refresh `amicus models --refresh` performs, detached in the background, so it can neither slow nor fail the command (an authenticated model-list call to each provider you hold a key for — the same cost as the picker's inline refresh; at most one is started per day — the start is recorded first in `alias-notice-state/` beside the catalog cache, and if it cannot be, none starts — and a failed attempt is retried a day later, not on every command). Both stay silent when stdin is not a terminal, under `--json` or `--quiet`, in `amicus mcp` or `amicus update`, in CI (`CI`, `CONTINUOUS_INTEGRATION` or any `CI_*` variable, unless `CI=0`/`false`), with `AMICUS_NO_NETWORK_PROBES=1`, or with `"aliasReview": { "autoRefresh": false }` in `config.json` — no new environment variable. `amicus aliases` shows the standing state in its footer — `background catalog refresh: on (weekly) — catalog is 3 days old`, or `off (aliasReview.autoRefresh: false)` / `off (AMICUS_NO_NETWORK_PROBES=1)` / `off (CI)` — with the `amicus models --refresh` hint only when nothing else will refresh it (the background refresh off and the catalog older than a day), and `--json` carries it as `backgroundRefresh: { enabled, disabledBy }`. The notice never writes your `config.json`: its timestamps live in `alias-notice-state/` (safe to delete), and if a stamp cannot be written there the notice stays silent rather than repeating on every command; the refresh's own output lands in `alias-notice-state/last-refresh.log`.

`--unpin <name>` refuses instead of writing when `name` is also your `config.default` and is not a curated alias — deleting it would leave the default pointing at a key that no longer resolves, so pick a new default first (`amicus setup`) or unpin a different alias. A curated default is unaffected: it keeps resolving from the shipped table after the unpin, same as any other curated unpin.

**Retired aliases.** A pin that names an alias the package has retired (`devstral`, dropped 2026-08-04 when OpenRouter delisted the family) is flagged `⚠ retired <date>` with the ruling on the next line, and nothing is proposed for it — no served model is its successor. Pick a replacement yourself (`amicus setup --add-alias`) or `--unpin` it. `--json` carries the `retired` map.

**Owner mode (`--review --owner`).** For maintainers of Amicus itself: the same picker walks the SHIPPED pins — every route of every pin, one pass per gateway namespace (`openrouter`, then `google`, `anthropic`, `deepseek`), judged against the live catalog you hold keys for; a namespace you have no key for is announced and skipped. Accepting writes that route into `src/utils/curated-pins.json` (validated, atomic, canonical format) and stamps `verifiedOn` with today's UTC date; a route must name a concrete release, so OpenRouter's `~vendor/…-latest` floating pointers are refused by name rather than pinned. After the walk you are asked for an optional one-line ruling per changed pin. There is no *follow* (the shipped set has nothing to follow) and no *never ask again* (the shipped set carries no dismissals). It refuses unless you run it from the amicus source checkout (not an installed copy), with a clean working tree, in a terminal — because `git diff src/utils/curated-pins.json` is the review surface, and nothing ships until you commit. The pins, the retired list and the notable list live in that JSON file; the match rules (`idPattern`, divergent vendors) stay in `src/utils/curated-models.js`.

**The notable list.** `curated-pins.json`'s `notable` array is the editorial half of discovery: a model no sibling rule can reach — a new vendor or a new family, not a new version of something already pinned. An entry qualifies when it is (1) a concrete release the catalog lists as served (not a `-preview`, `-latest` or `:free` variant), (2) from a vendor or family no shipped pin covers, (3) worth a standing alias — you would seat it in a council today — and (4) carries a one-line `note` saying why. It is hand-edited (`{ "id": "provider/model", "suggestedAlias": "name", "note": "…" }`; `npm test` validates the shape and the rule's mechanical half — the id needs a `/`, the alias must not be a pin or a retired name, the note is required, no `:free`/`-latest`/preview id, no id a pin already names); owner mode has no verb for it. Every user sees each entry as an `add <alias> → <id>` proposal — in the list count, both pickers and the once-a-day notice — until they accept or dismiss it, so an entry is a nag by design: keep the list short, and delete an entry once a shipped pin covers the family or the model is superseded.

**In the setup window (`--ui`, or `amicus setup` → Model Routing).** The Routing step lists every alias with its state — `following` (the value is the shipped pin) or `pinned` — and the right remove control: `unpin` on a curated pin (the row then shows the shipped id it follows), `×` on a custom alias. Above the list, a **Needs review** section shows the same proposals `amicus aliases --review` walks, each with the picker's choices as buttons — `✓ accept <id>` (newer same-tier sibling), `↩ follow the shipped pin (<id>)`, `✓ use <id>` (a replacement for an id gone from the catalog), `✓ add <alias> → <id>` (a notable model) — plus `⌄ choose…` (the Routing list's picker for that alias — its keyword matches, or every model when none match — narrowed to the catalog ids the review engine vouches for, plus the proposal's own candidates) and `× dismiss` (never ask again for that pairing). Nothing is written until **Finish**: every choice is staged, the Review step lists it (`glm → openrouter/z-ai/glm-5.4`, `gemini → (now follows google/gemini-4-hydrogen)`, `1 proposal(s) dismissed`), and closing the window discards it. When the catalog is older than 24 hours and could not be refreshed, the catalog-vouched buttons are disabled and the section says why (`↻` retries); *follow* never needs the catalog. An unavailable catalog shows a banner rather than an empty section. `--ui` combines with none of `--json`, `--review`, `--owner`, `--unpin`; it prints `Aliases saved.` on Finish and exits 1 with the reason (and the terminal alternative, `amicus aliases --review`) if the window closes without saving.

**Drifted aliases.** `--check` (and the `doctor` aliases row) also flags **`DRIFTED:`** stored aliases — a stored alias whose target is still catalog-listed but no longer matches any route its family currently resolves to (the v4.6.1 `gemini` release-gate class, where `doctor` stayed green while the model behind it had moved on). Each drift line points at `amicus aliases --review`. Drift is informational only by default and does not change the exit code — pass `--strict` alongside `--check` to make curated per-gateway drift (stale or divergent direct/OpenRouter forms) exit non-zero too.

**Shipped-pin drift (informational).** `--check` also prints a `Pinned fallback drift:` block about the pins the PACKAGE ships: a family (`gemini`, `gpt`, …) whose pinned OpenRouter fallback is behind the catalog's current flagship, and a cardless pin (`glm`, `qwen`, `grok`, …) with a strictly newer same-tier sibling listed — `newer sibling: glm → openrouter/z-ai/glm-5.3 (catalog: openrouter/z-ai/glm-5.4)`. Both point at `amicus aliases --review --owner`, the maintainer flow that moves a shipped pin; neither changes the exit code, with or without `--strict`. The weekly `model-drift.yml` run shows them in its log. A family line comes from the family's own match rule (its `idPattern`), which can name a preview or a bare-version id the picker's same-tier sibling rule will not offer — when `--review --owner` shows nothing for that pin, the retarget is a hand edit of `src/utils/curated-pins.json`.

**Live probe (`--check --live`).** Presence in the catalog is not proof of service — a stored alias can point at a model id the catalog still lists but the provider has quietly stopped serving (the v4.6.1 `gemini` incident). `--check` alone can't see that; `--live` can, by actually asking. Scope is **stored aliases only** (`amicus setup --add-alias`) — curated defaults follow the catalog by construction and have no "was it actually served" question for a live probe to answer. **This spends real money — one tiny leg per stored alias** — every probed alias gets one ordinary engine leg on a single quiet fan-out wave, with a real session dir and a real spend-ledger row, exactly as if you'd run it yourself.

Each stored alias resolves to one of three outcomes:

| Outcome | Example line | Meaning |
|---------|--------------|---------|
| `SERVED` | `SERVED: gemini -> openrouter/google/gemini-4-hydrogen ($0.0004)` | The model answered; cost shown in parens. |
| `SILENT` (`accepted-but-silent`) | `SILENT: probetest -> anthropic/claude-opus-4-8 — NO_OUTPUT_BACKSTOP: … (no output within the probe window)` | Nothing arrived at all within the probe's 30 s backstop window — shorter than the ordinary 300 s leg default, and not tunable. Since #251 item 1 that window may run once to 60 s when the engine reports the session busy at its deadline: the probe's window is `src/sidecar/models-probe.js :: PROBE_WINDOW_MS` (30 s) and its leg cap is the same file's `timeout: 2` (2 minutes), so the doubled window clears the clamp. ⚠️ `accepted-but-silent` is the CLASSIFICATION's name, not a proven fact about the endpoint: a fired backstop shows only that no output, reasoning or tool call arrived in the window, which a stalled gateway or a dropped connection produces just as readily as a model that accepted and then said nothing. Either way it is the "listed but not actually serving" failure this check exists to catch. |
| `ERROR` | `ERROR:  gpt -> openai/gpt-5.6-terra — 402 Payment Required` | Routing, auth, or provider failure; the raw error is printed. |

**Exit code.** The probe's non-served count folds into the same exit code as the static audit — `max(existing exit, min(nonServedCount, 100))` — so a single `SILENT` or `ERROR` fails the check even when every alias is otherwise catalog-fresh. No stored aliases prints `Live probe: no stored aliases to probe` and never affects the exit code. `--json` adds `probe` (the per-alias array) and `probeCount` (its length) to the `alias-audit` document — both additive, `[]`/`0` when `--live` wasn't passed.

**Cap.** The probe is one fan-out leg per stored alias, so it's bound by the same fan-out leg cap as everything else — 10 by default, raise it with `AMICUS_FANOUT_MAX_LEGS`. More stored aliases than the cap fails fast with a one-line error and probes nothing, so a doomed wave never spends a token.

**When it doesn't run.** `--live` requires `--check` (a bare `--live` errors immediately). If the catalog itself is unavailable, or `--refresh` is also on the command line (which returns before `--check` ever runs), the probe is skipped — Amicus says so instead of silently dropping the flag: `--live skipped: <reason> — nothing was probed`. The `--json` signal differs by path: for catalog-unavailable, the `alias-audit` document carries an additive `probeSkipped` field (a reason slug, e.g. `"catalog-unavailable"`; `null` once the probe actually ran or wasn't requested); for the `--refresh` case, `--json`'s stdout document is a `model-catalog` doc instead, which never carries `probeSkipped` — the announcement goes to stderr there so stdout stays valid JSON.

**Validation on launch.** `start` and `fanout` validate the model against the catalog before launching. For an explicit `--model` on `continue`/`resume` this is **blocking** (a typo'd model fails fast with suggestions); for a model *inherited* from a prior session it's **advisory**. Skip it any time with `--no-validate-model`, or fix the catalog with `amicus models --refresh`.

**Curated aliases follow the shipped pins unless you pin them.** The curated aliases (`gemini`, `gpt`, `opus`, …) are shipped and follow the package's pins unless you pin them — pin one, or add an entirely new one, with `amicus setup --add-alias name=provider/model`. To see exactly what resolves on *your* machine, run `amicus aliases` — that is the source of truth.

**Full-id passthrough.** You can always bypass aliases and name a model directly. Bare `provider/model` is the canonical, policy-routed form; `openrouter/provider/model` is an explicit override. See [Routing](../README.md#routing) for the full explanation — summary:

| Format | Example | Routing | Credentials |
|--------|---------|---------|-------------|
| `provider/model` (bare, canonical) | `google/gemini-2.5-flash`, `openai/gpt-5`, `anthropic/claude-opus-4` (the `opus` alias resolves here by default) | Direct-first (`auto`) | That vendor's direct key if configured, else `OPENROUTER_API_KEY` |
| `openrouter/provider/model` | `openrouter/google/gemini-2.5-flash` | Always OpenRouter | `OPENROUTER_API_KEY` |

---

## Other Commands

```bash
amicus list                          # Current project
amicus list --status running         # Filter: running, complete, error, timed-out,
                                      #         aborted, crashed, idle-timeout
amicus list --all                    # All projects (cross-project, via the session index)
amicus list --search foo             # Substring match: id, tag, briefing material (case-insensitive)
amicus list --limit 20               # Only the 20 newest rows (0 = unlimited); pairs well with --all
amicus list --json                   # Machine-readable

amicus read <id>                     # Fold summary (default)
amicus read <id> --conversation      # Full conversation
amicus read <id> --metadata          # Session metadata
amicus read <id> --json              # Stable JSON run or wave document

amicus status <id>                   # One-shot status for a session or wave
amicus status --wave <id>            # Alternative spelling for a wave ID
amicus status <id> --json            # Machine-readable output

amicus resume <id>                   # Reopen session (with --no-ui: about its newest 80,000 tokens are sent)
amicus resume <id> --no-ui --json    # Headless resume; stable run document on stdout
amicus continue <id> --prompt "..."  # New session; previous one as read-only context
amicus continue <id> --prompt "..." --no-ui --json   # Headless continue; run doc carries the NEW task id

amicus abort <id>                    # Stop one running session
amicus abort <id> --json             # Machine-readable abort result
amicus abort --all                   # Stop all running sessions in this project
amicus abort --all --json            # Machine-readable abort result (scope: "all")
```

**`amicus read <id>` of a failed session.** For one that ended `error` or `crashed` it prints the status and
the reason first. When the session also has text, it then says that the text below was saved before the
failure and may be from an earlier run (a failed resume leaves the earlier run's summary in place), and
prints it. `amicus read <waveId>` and `amicus fanout` start the section of such a leg that left text with
`[error: <reason>]` or `[crashed: <reason>]`.

**How `amicus abort` stops a process.** It marks the run aborted first; a running session, wave or
council run sees the mark within a few seconds and stops itself. Only if the process is still running
after the grace window (5 s, `AMICUS_ABORT_GRACE_MS`) does amicus send it a stop signal, and only to a
process amicus recorded itself when it started that run. `amicus abort <waveId>` now also waits out
that grace window and then stops the wave's recorded process and the engine the wave started, as
`amicus_abort` already did. The record lives in the user-level amicus folder (`process-records`, next to
the session index; `AMICUS_CONFIG_DIR` moves both), one small file per process, holding the process id,
this machine's token, the identity of this start of the machine, and on Linux the process's start time.
The machine token is a random id amicus creates once per machine and user, in a local folder that file
sync and roaming do not normally carry (`%LOCALAPPDATA%\amicus\` on Windows,
`~/Library/Application Support/amicus/` on macOS, `$XDG_STATE_HOME/amicus/` or `~/.local/state/amicus/`
elsewhere; `AMICUS_MACHINE_TOKEN_DIR` moves it, `AMICUS_CONFIG_DIR` does not). Copying or syncing that
folder between machines defeats the check. If no token can be created, runs start with a warning that
`abort` cannot stop their process. The start of the machine is identified on Linux by the kernel's boot
id, and elsewhere by the boot time amicus derives from the clock and the system uptime. The host name is
recorded for diagnostics only. The process that owns a record refreshes it every few minutes while it
runs. A process id written in a run's own files is never signalled.
Immediately before each signal amicus reads the record again. No signal is sent, and the result says
why in one sentence, when:

- there is no record of the run's process on this machine (for example, the run was started by an
  earlier version, on another machine, or with another `AMICUS_CONFIG_DIR`);
- the recorded process has exited;
- a process with the recorded id is running, but amicus cannot confirm it is the one it started,
  because the record was made during an earlier start of this machine or on another machine (another
  machine token, or no token);
- the record was made during an earlier start of this machine or on another machine, and no process
  with that id is running here;
- on Linux, the recorded process id now belongs to a different process;
- the record has not been refreshed for more than 24 hours (the run is still marked aborted and stops
  itself at its next check);
- the record names the process running the abort;
- the record folder or file cannot be read safely.

A record from an earlier start of this machine or from another machine (for example, a configuration
folder synced between machines) is kept until it is 24 hours old, and is never signalled. Outside Linux,
setting the clock by more than a minute makes amicus unable to confirm a record made before the change;
changing the host name has no effect. On Windows, turning the machine off with Fast Startup on resumes the
same start of the machine, so a record left by a process that ended in that shutdown still counts as
this start until it is checked or 24 hours old.

When the MCP server starts an amicus process (`amicus_start`, `amicus_resume`, `amicus_continue`,
`amicus_fanout`, `amicus_council_run`), it records that process in its own launch record, which never
replaces another record. The server removes it when the process exits, and the process removes it once
it has recorded itself, which it does only once it owns the session or run (a started, resumed or
continued session: once it holds the session's lock). While the process runs, the server refreshes its
launch record; a launch record that is not refreshed is not used after ten minutes, and the server's own
exit removes the ones it still holds. An abort stops every process amicus has confirmed for the id, and
lists each one once (at most 16 in a result). A record for the id that cannot be used safely is reported,
not passed over. So a resume of a
session that is still running leaves the original's record alone: if the resumed process cannot take
the lock it exits and its launch record goes, and an abort stops the original; if it can, both are
recorded and an abort stops both. A continued session is recorded like a started one.

If a process amicus did not stop is still running, end it yourself (Task Manager on Windows, Activity
Monitor or `kill` on macOS and Linux). If amicus cannot write a record when a run starts, it says so then
(a warning line on stderr, or a notice on the MCP result): `abort` can mark that run but not stop its
process. On macOS and Linux amicus checks that the record folder is a real folder owned by you and closed
to other users; it does not check the folders above it (`~/.config/amicus`, `~/.config`), so keep those
writable only by you.

```bash
amicus setup --api-keys              # Open just the API-key window
amicus setup --add-alias fast=google/gemini-2.5-flash   # Add/override one alias (bare canonical)
```

**`amicus list` flags.** The CLI and the MCP `amicus_list` tool share one enumeration
(`src/sidecar/read.js`'s `enumerateSessions`) for ordinary start/fanout rows, so those rows carry
the same core fields everywhere: `id`, `model`, `status`, `mode` (`interactive`/`headless`),
`type` (`run` by default), `parentWave` (`null` unless the row is a fan-out leg), `legCount`
(`null` unless the row is a wave), and `tag` — the one field that's omitted, not `null`, when the
session has none. The human-readable CLI table adds a `TAG` column. Council-run rows join the
listing on **both surfaces** through a separate merge (`src/sidecar/list-council.js`): the
directory scan itself still skips their `council-<runId>.json` pointer files (a pointer's
filename fails the session-ID pattern every other row's directory name must match), which is
exactly why the merge exists. Each merged row carries `type: 'council-run'`, a fixed
`mode: 'headless'`, and its own 80-char sanitized `briefing` preview plus a `stage` field naming
whichever stage is currently running; the CLI table renders `council(<stage>)` in its MODEL
column and re-truncates that 80-char preview to its usual 30-char slice. That merge is scoped
to the CURRENT project on both surfaces — `--all` included, so under `--all` the session rows
span every known project while the council rows do not: council runs are found through
per-project pointer files and there is no cross-project council index to walk. The CLI says
so at runtime rather than only here — every human-readable `--all` listing ends with
`council runs: current project only (no cross-project index).`, under the table or right after
`No amicus sessions found.` when there is no table, and after the `--limit` elision notice when
one is printed. That line is human-surface only: `--json`
keeps its shape, on stdout and stderr alike, because no flag can widen the scope it reports.
If the merge itself cannot run — an unreadable or corrupt council pointer, say — the listing
still prints the sessions it already had and adds `council runs: unavailable (<reason>)`,
rather than dropping every council row in silence. It appears with or without `--all` (under
`--all` it sits just above the scope note), and the reason is the underlying error message,
sanitised and capped to one line. Under `--json` it goes to **stderr**, after the `--limit`
notice when one is printed, so stdout stays exactly the document (or the `No amicus sessions
found.` line) it was, and a `--json` caller can still tell "no council runs" from "enumeration
failed".
The MCP tool
also re-sanitizes every other row's `briefing` to that same 80-char cap and, for any row still
`status: 'running'`, adds live-progress fields (`phase`, `messageCount`, `lastActivityAt`,
`latestPreview`) — enrichments the CLI table doesn't apply, since it prints the raw 30-char slice
in-line instead. `--all` (CLI only) enumerates every project the global, advisory sessions-index
knows about, deduped by canonical project identity, and stamps each row's `project` field (the
CLI table adds a trailing `PROJECT` column whenever `--all` is set); a stale index entry pointing
at a missing or unreadable project is skipped rather than surfaced as an error. `--search <q>`
(both surfaces) is a case-insensitive substring filter over `id`, `tag`, and briefing material: a
fan-out wave row reads its full `briefing.md` off disk (falling back to the row's 200-char excerpt
if that file isn't readable), and a leg row (one spawned by a wave) matches on `id`/`tag` only —
its briefing is the parent wave's, and matching it there would surface the same wave once per leg
it spawned. A council-run row's search material (both surfaces, now that the CLI merges council
rows too) is `briefing.md` written at MCP launch time, or falls back to the portion of
`briefing-stage1.md` after `--- MATERIAL / BRIEFING ---` (CLI-launched runs only ever have the
latter file). A bare `--search`
with no value is a usage error on the CLI. Tag itself is set at launch with `--tag <t>` on
`start`/`fanout`/`council run` (see those sections above), and is also a dimension for
`amicus spend --group-by tag`. `amicus continue` and `amicus resume` don't take a `--tag` of
their own — they automatically inherit the parent session's tag (see below).

**Tag inheritance.** `amicus continue` and `amicus resume` carry the parent session's tag forward
onto the new/reopened session's metadata and spend row, with no `--tag` flag needed — resume reuses
the parent's own session directory, and continue copies the tag onto the new session it creates, so
a multi-hop `continue` chain keeps the same tag at every depth. A `fanout --retry-failed` wave
likewise replays the original wave's tag automatically. Because the tag in each of these cases
comes from the session/wave being reopened rather than a fresh launch, `--tag` is rejected as a
usage error when combined with `continue`, `resume`, or `--retry-failed` — there is nothing new to
set. An untagged parent still leaves the key absent (not `null`) on the new metadata, and its spend
row still groups under `(unattributed)`, exactly as an untagged `start`/`fanout` would.

**Effort level on a reopen.** Neither `continue` nor `resume` sends an effort level — both reject `--thinking` outright and a level is not carried across a reopen — so when the session being reopened recorded one, each prints a `Notice:` on stderr naming the level it is dropping and saying the leg runs at the provider's default. That line reports what the session's metadata RECORDS, not what was typed: 4.9.3 and earlier stamped `thinking: medium` on every session whether or not the flag was given (and never sent it), so on a session from those releases the Notice names that stamp and says so in the same breath.

**`amicus status <id>` output.** Human-readable:

```
$ amicus status demo123
Task:     demo123
Status:   complete (terminal)
Elapsed:  5m 0s
Model:    google/gemini-2.5-flash
```

`--json`:

```
$ amicus status demo123 --json
{
  "taskId": "demo123",
  "status": "complete",
  "elapsed": "5m 0s",
  "version": "4.26.0",
  "model": "google/gemini-2.5-flash",
  "phase": "terminal"
}
```

A running session additionally reports `messages`, `lastActivity`/`latest`, and (if stalled) a `STALLED` line with recovery guidance in `--json`. A wave ID (`amicus status <waveId>` / `--wave <waveId>`) instead reports `legsComplete`/`legsTotal` and a per-leg breakdown. For a failed wave, `--json` also gives the wave's `reason` and the `reason` of each failed leg; the plain listing does not.

---

## Keys, Health & Spend

Five commands for day-to-day account and cost hygiene: manage keys (cloud or local), check your setup, run local models at $0, and see what you've spent.

### `amicus key`

```bash
amicus key                        # List every configured provider (cloud + local)
amicus key openrouter <key>       # Validate + save a cloud vendor key
amicus key openrouter --remove    # Remove a saved cloud vendor key
amicus key my-ollama <token>      # Save/validate a bearer for a LOCAL provider
amicus key my-ollama --remove     # Remove a local provider's bearer
amicus key parallel <key>         # Test + save your own Parallel key, for web search and the page reader (also: --remove)
amicus key firecrawl <key>        # Test + save your own Firecrawl key, for the page reader (also: --remove)
```

Bare `amicus key` lists both kinds of provider, and the web search and page reader keys:

- **Cloud vendors** (`openrouter`, `google`, `openai`, `anthropic`, `deepseek`) — `✓` with a masked key hint, or `✗ not set`.
- **Local providers** (anything added with `amicus provider add`, below) — `no key required` when the entry has no `apiKeyEnv`, else `✓` with a masked hint or `✗ not set`.
- **Web search and page reader** (`parallel`, `firecrawl`) — `✓` with a masked hint, or `✗ not set`. Both work without a key.

`amicus key <provider> <key>` behaves differently depending on which kind `<provider>` is:

| Kind | What happens |
|---|---|
| Cloud vendor (one of the 5 above) | `<key>` is validated live against the vendor's API, then saved to `~/.config/amicus/.env` (`0600`). A failed validation aborts the save. |
| Local provider (an id in `config.providers`) | `<key>` is a **bearer token**, not a vendor API key. Amicus probes the endpoint *with* the bearer attached (2s timeout) and saves it to `.env` either way — the probe result only changes the confirmation message, it never blocks the save. If the entry had no `apiKeyEnv` yet, one is derived and stamped onto `config.providers.<id>` so the router picks it up. |
| `parallel` or `firecrawl` (unless a local provider has that id) | `<key>` is your own Parallel key, for web search and the page reader, or your own Firecrawl key, for the page reader. It is tested with one free request. A key the service refuses is not saved; one that could not be tested is saved, with a warning. Amicus then says what uses it. See [A Parallel key](configuration.md#a-parallel-key) and [A Firecrawl key](configuration.md#a-firecrawl-key). |

After a successful **cloud**-vendor save (not a local-provider bearer save), Amicus offers the cost-aware default picker — a short list of that vendor's models, recommended one flagged, that becomes `aliases.<provider>` and optionally `config.default`. Non-interactively (`--json`, `--quiet`, or no TTY) it silently takes the recommended pick and prints a one-line summary instead of prompting.

`amicus key exa` saves nothing and explains why: see [A Parallel key](configuration.md#a-parallel-key).

`--remove` deletes a saved key/bearer; every subcommand supports `--json`.

### `amicus doctor`

```bash
amicus doctor              # Human-readable checklist
amicus doctor --json       # Machine-readable (versioned doc)
amicus doctor --fix        # Self-heal what can be self-healed, then re-report
```

Runs every check below, in order, and prints a ✓/⚠/✗ line for each plus a targeted fix hint for anything not `ok`:

| Check | What it verifies | Can fail as |
|---|---|---|
| `node` | Node.js ≥ 22.12 | error |
| `config-dir` | The resolved config directory | *(always ok)* |
| `keys` | At least one cloud-vendor key configured | error |
| `key-auth` **(#210)** | Every stored key is still accepted by its provider (skipped — reports `ok` — when no keys are stored) | error on a 401/403, warn when the probe can't reach the provider |
| `default-model` | Your default model alias resolves | error |
| `catalog` | Model-catalog cache present and within the 24h TTL | warn |
| `aliases` | Your configured aliases still resolve against the catalog | warn |
| `output-budget` **(#218)** | `outputBudget` is a positive integer and says which alias routes have a known catalog ceiling; whether an ambient `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` is honoured or overridden; flags a malformed `outputBudget`, and a malformed ambient flag whenever it would govern — beside a valid budget the ambient value is only reported as overridden (only a plain positive integer is measured to be honoured; `64000abc` and `0` fell back to 32,000 without a word) — and a budget that takes at least half of a route's context window; lists `openai/` alias routes apart (no output reservation on a leg that resolves direct, and which gateway a leg takes is a launch-time decision the row cannot read) | warn |
| `curated-pins` **(#238)** | The pins the package ships — count, newest `verifiedOn`, how many sit behind the catalog cache (the same drift/newer-sibling lines `models --check` prints). In the amicus source checkout the row carries the reset command, `node bin/amicus.js aliases --review --owner`; an installed copy gets the facts only | warn (checkout only) |
| `seat-promotion` **(#257)** | No alias (with the model it resolved to) had a council seat lost in 2 of its last 3 council runs because it answered only in its reasoning channel. Reads `council-ledger.jsonl`; cannot fire until two council runs are recorded by 4.17.0 or later, nor where the config directory starts empty on every run (amicus's council-review workflow) | warn — never error |
| `anthropic-base-url` | `ANTHROPIC_BASE_URL` isn't host-form (host-form 404s every direct-Anthropic leg unless normalized) | warn |
| `web-search` | Which service council searches use now (Parallel or Exa) and whether it has a key, or why search is off. Asks nothing of the network and never shows a key | warn, when a problem turned search off; `ok` when you did |
| `page-reader` | Which services read the pages a council seat cannot (Parallel, Firecrawl) and whether each has a key, or why the page reader is off. Asks nothing of the network and never shows a key | warn, when a problem turned it off; `ok` when you did, or when it follows a web search that you turned off |
| `opencode-bin` | The OpenCode engine binary is on `PATH` | error |
| `engine-mcp` | The engine copy `npx -y amicus@latest mcp` would actually launch (catches a broken npx-cache copy a healthy local install would hide, and a version-skewed one — present but the wrong opencode-ai release vs. the global install, #133) | warn (error only if there's exactly one npx-cache copy and it's broken; also warns, never errors, on engine version skew between the npx copies and the global install) |
| `electron` | Electron (the interactive GUI) is installed | warn — headless still works |
| `skills` | Both skills exist under `~/.claude/skills/` | warn |
| `mcp` | Amicus is registered as an MCP server in Claude Code | warn |
| `mcp-legacy` | No duplicate legacy `sidecar` MCP entry survives alongside `amicus` | warn |
| `sessions-index-tmp` | No orphaned `sessions-index.json.*.tmp` files | warn |
| `session-metadata-tmp` | No orphaned per-session `.metadata.json.*.tmp` files (the B09 class) | warn |
| `openrouter-credit` | Remaining OpenRouter credit (skipped — reports `ok` — when no OpenRouter key is set) | warn |
| `local-providers` **(v4.2)** | Every provider in `config.providers` is reachable | warn |
| `project-root` | Your cwd looks like a real project, not an app/install dir | warn |

**`key-auth`** re-validates stored keys against each provider's own endpoint, because `keys` above tests **presence** only — a key that rots *after* it was entered was previously never re-checked, so `doctor` could report ✓ while a provider returned 401 and the catalog silently served zero rows for it. All stored keys are probed in parallel (sequential 10s timeouts would add up to ~50s to every run). Only a **401/403** is treated as a definitive rejection and fails the check; a timeout, DNS/socket failure, 5xx or unexpected status is reported as `warn` — being offline is not a rotted key, and a false error would send you to re-enter a perfectly good one. Only provider names and a sanitized reason are ever printed; no key material or request URL reaches the output or the `--json` artifact.

**`local-providers`** probes every configured local provider (2s timeout each) the same way `amicus provider test` does, and reports per-id reachability in one line, e.g. `ollama: 3 models @ http://127.0.0.1:11434/v1; my-vllm: unreachable @ http://127.0.0.1:8000/v1`. No providers configured at all is a plain `ok` ("none configured") — this check can never fail your doctor run outright, only warn: a napping `ollama serve` isn't treated as broken setup.

**`output-budget`** reads the stored `outputBudget` and the `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` this process sees, and reports what the value reaches (see [Output budget](configuration.md#output-budget-outputbudget)): how many alias routes have a known catalog ceiling and which do not (the engine clamps those its own catalog knows; a model neither knows receives the budget as-is and may be refused by a provider that enforces its ceiling — a warning, with the remedy of lowering the budget, only when the budget is above the engine's 32,000 default, since below it the flag never raises what goes out; the same rule decides whether a missing catalog cache is a warning), and whether a budget takes at least half of a route's context window. An `openai/` alias route is listed apart from both counts: on a leg that resolves **direct** to that provider the engine drives it through the Responses API, whose request carries no output-limit field at all (probe M5/M13/M22), so neither the stored budget nor the ambient flag reaches it. Which gateway a leg takes is a launch-time decision this row cannot read (`--gateway`, `routing.prefer`, key presence), and the `openrouter/openai/…` form of the same model does carry the reservation (M1/M9). The malformed cases are the ones worth the row: only a plain decimal integer is measured to be honoured — `64000abc` and `0` were ignored *silently* and sent 32,000 (probe rows D1/D2) — so any other form is reported as unmeasured rather than healthy, and `doctor` is where that surfaces — including a malformed `outputBudget` sitting next to an ambient flag, where the row says which value actually governs and — if the ambient value is valid — gives it the same route analysis a budget gets.

**`seat-promotion`** reads the council ledger (`council-ledger.jsonl` in the config directory) and warns when an alias — with the model it resolved to — had a seat lost in 2 of its last 3 council runs because it answered only in its reasoning channel, so the council did not count it as a review; it names the alias and the count and says to re-seat it. "Its last 3 runs" are the runs that recorded a ledger row for that seat, newest by append order. It only warns, so the exit code never moves. On a bench that repeats an alias (`--models gpt,gpt`) those seats share one ledger row, which is marked when any of them was lost. It reads a `promoted` field that ledger rows carry only from 4.17.0, so it **cannot fire until two council runs have been recorded by 4.17.0 or later**. It also **cannot fire where the config directory starts empty on every run**, as in amicus's own council-review workflow; a CI job that keeps its config directory between runs has ledger history and can fire it.

`--fix` self-heals five of the checks above in place: reprovisions Electron, copies the OpenCode engine into a broken npx-cache install, removes a duplicate legacy MCP entry, sweeps orphaned session-index tmp files, and sweeps orphaned per-session metadata tmp files (both tmp sweeps only ones older than 60s). It does **not** start a local server for you — `local-providers` stays a warning until you start the server yourself.

Exit code is `1` if anything is `error`, else `0` (same rule drives `--json`'s `ok` field).

### `amicus spend`

```bash
amicus spend                 # All-time rollup, human-readable
amicus spend --since 7d      # Restrict to the last 7 days
amicus spend --json          # Machine-readable (versioned doc)
```

Reads `~/.config/amicus/spend-ledger.jsonl` (one row per completed run/leg) and prints a most-expensive-model-first table: runs, input/output tokens, cost, and a **source mix** `r<N>/e<N>/u<N>` — how many of that model's runs were `reported` (billed cost from the provider), `estimated` (tokens × cached catalog pricing), or `unknown` (neither available). A trailing total line sums everything, plus your remaining OpenRouter credit when a key is configured.

**Cost markers** — the shared convention behind every dollar figure Amicus prints, not just `spend`'s table: a bare `$1.23` (no `~`) is a provider-reported cost; `~$1.23` is estimated from tokens × cached pricing; `?`/`—` mark a cost Amicus has no data for at all. A model whose rows are *all* unpriced shows `?` in the cost column rather than a measured-looking `$0.0000`, and whenever any row is unpriced the table adds an explicit `N unpriced row(s) — cost unknown and NOT in the total; real spend is at least this much.` line under the total. Unknown is never silently folded into the number: `amicus spend --json` carries `unpricedRows` on `total`, each `byModel` entry, each `group`, and `wasted`. The token column follows the same rule: a bucket in which no row reported a token count prints `—` instead of `0/0`, and its `tokens` is `null` in `--json` and in `amicus_spend` (on `total`, each `byModel` entry, each `group` and `wasted`); a bucket sums the rows that reported. Ledger rows written before this change that hold all-zero tokens are treated as not reported, since a completed call cannot have used zero tokens; no ledger column or schema version changed.

**A priced row can still understate.** A leg whose own cost resolved perfectly but which spawned a subagent whose child-session spend could not be determined writes a **priced** row — it lands in the `r` bucket and contributes to the total, so `unpricedRows` cannot see it. Those rows carry `subtreeUnknown: true` in the ledger and are counted as `unattributedSubtreeRows` everywhere `unpricedRows` lives, and the table adds a second, differently-worded line: `N row(s) spawned a subagent whose CHILD session spend could NOT be determined — real spend is HIGHER than this total.` The distinction matters — "we could not see this leg at all" and "we saw this leg but not what it spawned" are different facts, and a row can be counted in both. This is the same money `council run` reports as `costExact: false` / `subtreeUnknownLegs`; before v4.4.1 the two surfaces disagreed about it.

**`unknown` means "we observed nothing we can price", not "it was free".** A run whose captured **input/output** token totals are both zero resolves to `{amount: null, source: 'unknown'}` — never to `$0` — because pricing a zero-token total as `0 × catalog` would assert a bill we cannot support and would silently under-count the `--max-cost` ceiling. That holds even when the run *did* report cache or reasoning tokens: the estimate prices input and output and nothing else, so a leg observed only in those currencies is genuinely unpriceable, and calling it $0 would be the same fabrication one corner over. (Pricing them properly needs catalog fields that may not exist; when they do, the predicate and the estimate widen together.) Councils surface the same distinction: `run.json`'s `usage` block carries `unknownLegs` and `costExact`, the human summary appends `+ N leg(s) unknown — real spend is at least this much`, and the workspace's budget gauge switches to an indeterminate (hatched) band with a `≥` readout instead of claiming a percentage it cannot know. A leg on which no message showed a single positive token count (the provider reported nothing, or the engine left its all-zero placeholder; a completed call cannot have used zero input and zero output) records `usage.tokens: null` rather than zeros: in its `metadata.json`, the `--json` documents, a council's `runStats`, and its spend-ledger row. Any positive count, cache-only included, keeps the summed numbers. Its cost resolves to `unknown` exactly as above.

**Subagent (child-session) spend is attributed to the leg that spawned it.** A leg that calls the `task` tool spawns a *child* OpenCode session that OpenCode bills separately and does **not** roll into the parent session's cost. Amicus walks those sessions when the leg finishes and adds their measured spend to the run total, reporting how much came from them as `cost.subtreeCost` / `cost.subtreeSessions`. The child's price comes from OpenCode's own billing, never from a catalog estimate — the SDK's session record carries no model id, so an estimate would be a guess. Where a subtree cannot be fully accounted for (the walk failed, a bound was hit, or a child reported work with no cost), the run carries `subtreeUnknownLegs` and `costExact: false` instead of a number: `costExact: true` means "this is the whole bill", not merely "every leg reported tokens".

`amicus spend` and `amicus_spend` count the same dollars. A ledger row holds them in an optional `subtree` (`{sessions, tokens, cost}`), apart from the row's own `cost`; the total, each `byModel` entry, each `group` and `wasted` include them in `amount` and state that part as `subtreeCost`, and the table adds `$X of the total was spent by subagents (child sessions).` when there is any. They are listed under the model of the run that spawned them, and the token columns stay the runs' own. Rows written before `subtree` was recorded total as they did: what those runs' subagents spent is not in the ledger.

**Requests the engine makes on its own are outside the ledger.** The ledger reads usage off each leg's assistant message, so a provider request the engine sends for itself, which produces no assistant message, is never counted or priced. The known case was session-title generation: an untitled session made the engine send the leg's full prompt to a small model to name the session, at the leg's own output reservation (#267). Amicus now names every session it creates (`amicus <task id>`), and measured keyless on opencode-ai 1.18.15 that stops the request (`scripts/probe-session-title.js`). An engine release that adds another request of its own would be just as invisible here, so your provider's dashboard stays the authority on total billed spend.

**Local provider runs are a real, explicit `$0` tier.** `amicus provider`'s default pricing is `{prompt: 0, completion: 0}`, and a local seat still reports real token counts — so it resolves to an *estimated* (not unknown) cost, renders as `~$0.0000`, is counted in `e`, and sits right alongside your paid runs in the same rollup. The `unknown` label above keys on observed **input/output tokens**, never on the price, precisely so this `$0` tier stays `$0` — a real local leg reports thousands of input tokens even when it bills nothing. (A local run that returned no such tokens at all did nothing, and reports `unknown` like any other — that is the honest reading.)

**Query & attribution flags (v4.3).** `continue`/`resume`/council rows are now recorded in the ledger too, not just `start`/`fanout` legs, and every row carries attribution — `op`, `status`, `waveId`, `councilRunId`/`councilName`, `project`, `gateway`, plus fallback/retry linkage when applicable. A headless `amicus_start` that the MCP server runs in its own process is a `start` row like any other, and an interactive resume does not count or log the session's earlier messages again. Three cases differ. When the run that started the session may still be going (an `amicus_start` inside an MCP server whose engine still runs), that run records its own cost when it ends, so the resume leaves its messages out and prints a notice. (Such a run holds its session's lock, so a resume is normally refused while it goes; this is for a run whose lock was lost, or one started by an older amicus.) The same happens when that run was cut off but the engine's process id is unknown: its cost is left out of the first resume, with the same notice. When no earlier run recorded its cost (for example, an `amicus_start` whose MCP server was shut down mid-run), that cost is counted once, in the resume's row. When an earlier run did record a cost but the last one was cut off before it could, the resume cannot tell the two apart: it leaves the earlier messages out and prints a notice that the cut-off run's cost is not in the totals. If the engine returns no earlier messages at all, the resume goes on and a notice says that any there are may be logged, and unless their cost was never recorded also counted, again. Slice and filter with:

| Flag | Filters to |
|---|---|
| `--wave <id>` | rows from one fan-out wave |
| `--council <runId\|name>` | rows from one council run — matches either the run id or a saved council name |
| `--project <path\|.>` | rows recorded against one project (`.` expands to cwd) |
| `--model <id-or-prefix>` | rows whose model id starts with the given string |
| `--op <op>` | rows for one operation (`start`, `leg`, `continue`, `resume`, …) |
| `--failed` | rows with an explicit non-`complete` status (see the caveat below) |
| `--group-by <dim>` | bucket totals by `model` (default) \| `wave` \| `council` \| `project` \| `op` \| `day` \| `tag` (untagged rows group under `(unattributed)`) |
| `--rows` | also emit the raw filtered rows (capped at 1000; `--json` sets `rowsTruncated: true` past the cap) |

All filters compose, e.g. `amicus spend --project . --group-by model --since 7d`.

**`--failed` and the `--json` `wasted` block both exclude rows with no recorded status at all.** A ledger row written before v4.3 (or any row that never reached a terminal-status write) isn't counted as "wasted money" — it's just unattributed, and counting it would fabricate a failure that was never actually recorded, so it's dropped rather than bucketed either way.

The read-only `amicus_spend` MCP tool (see [MCP Server](#mcp-server)) mirrors every one of these flags for MCP-only hosts.

### `amicus provider`

Configure a local, self-hosted, OpenAI-compatible server — LM Studio, Ollama, vLLM, or anything else that speaks the `/v1/models` + chat-completions shape — as a first-class model source. Local providers cost **$0** marginal: no cloud key, no per-token bill.

```bash
amicus provider add lmstudio --preset lmstudio               # LM Studio, default port
amicus provider add ollama --preset ollama                   # Ollama, default port
amicus provider add vllm --preset vllm                       # vLLM, default port
amicus provider add my-remote --url http://127.0.0.1:9000/v1 --bearer <token>
amicus provider list
amicus provider test lmstudio
amicus provider remove lmstudio
```

| Option | Description |
|---|---|
| `provider add <id> --preset ollama\|lmstudio\|vllm` | Add from a built-in preset. |
| `provider add <id> --url <baseURL>` | Add a custom endpoint instead of (or overriding) a preset. |
| `--bearer-env <VAR>` | Point at an env var that already holds the bearer (never written by this command). Not `PARALLEL_API_KEY`, `EXA_API_KEY` or `FIRECRAWL_API_KEY`: those are web search and page reader keys. |
| `--bearer <token>` | Save `<token>` immediately, under a derived env-var name (e.g. `vllm-lab` → `VLLM_LAB_API_KEY`). Mutually exclusive with `--bearer-env`. |
| `--pricing-in <$/tok> --pricing-out <$/tok>` | Override the default `$0`/`$0` pricing (e.g. a metered self-host you actually pay for). |
| `provider list` | List configured providers: id, base URL, flavor, whether a bearer is set. |
| `provider test <id>` | Re-probe one provider; exit `0` if reachable, `1` if not. |
| `provider remove <id>` | Delete the config entry and its bearer (kept if another provider shares the same `--bearer-env`). |
| `--json` | Every subcommand supports it. |

**Presets** (always `127.0.0.1`, never `localhost` — some resolvers try `::1` first, which most local servers don't bind):

| Preset | Default base URL |
|---|---|
| `lmstudio` | `http://127.0.0.1:1234/v1` |
| `ollama` | `http://127.0.0.1:11434/v1` |
| `vllm` | `http://127.0.0.1:8000/v1` |

**`add` never fails just because the server is offline.** It validates and saves the config entry (and the bearer, if given) first, then does a best-effort 2s reachability probe: reachable prints the model count and offers the cost-aware default picker (see `amicus key` above); unreachable just warns and points you at `amicus provider test <id>` — the entry is saved either way, so starting the server later and re-testing is enough to pick it up. A provider id may not be `openrouter`, `google`, `openai`, `anthropic`, or `deepseek` (reserved for the built-in vendors), and must match `^[a-z][a-z0-9_-]{1,31}$`. If you also pass a plain `http://` `--url` to a non-loopback host with a bearer, `add` warns that the token would cross the network in cleartext.

`amicus setup`'s interactive wizard (readline and Electron) also offers to add a local server as one step of the normal setup flow — `amicus provider add` is the same feature from the command line.

**Running local models.** Two things cloud models don't require:

- **Load the model with enough context.** Amicus's agent prompt is ~26k tokens; a model loaded
  with too small a context window will reject it. LM Studio's default (~16k) is not enough — load
  with a larger context first, e.g. `lms load <model> --context-length 32768`, or set it in the
  GUI before use. Ollama: set the model's context via a Modelfile (`num_ctx`).
- **The first token is slow.** The model has to prefill that ~26k-token prompt before it can
  respond — 30–90s to first token on a cold local model is normal, not a hang. Amicus's
  per-request timeout for local providers is 5 minutes to give this room.

### `amicus init`

```bash
amicus init                    # Register both Claude Code and Claude Desktop
amicus init --claude           # Claude Code only
amicus init --desktop          # Claude Desktop only
amicus init --json             # Per-step status as JSON
```

Re-runs the **same registration core** `npm install`'s postinstall runs: install both skills (`sidecar`, `second-opinion`) into `~/.claude/skills/`, register the `amicus` MCP server in Claude Code and/or Claude Desktop, and clean up any leftover legacy `sidecar` MCP entry. Useful when:

- A **plugin-channel install** (or any `--ignore-scripts` npm install) never ran the postinstall in the first place.
- The postinstall failed partway through.
- You deleted `~/.claude` state and want it rebuilt without reinstalling.

It then prepares the engine, as an engine start would: in each engine folder that needs it, npm runs once and installs the engine's plugin package from the npm registry your npm is configured to use (a folder whose preparation failed in the last 24 hours is not retried). That step is `engine`; it reports `already prepared`, `prepared in <N> s`, `turned off` (`AMICUS_ENGINE_PREPARE=0`) or `failed: <cause>`. See [Preparing the engine](./troubleshooting.md#preparing-the-engine) and [PRIVACY.md](../PRIVACY.md#engine-preparation).

It never touches API keys, your default model, or Electron provisioning — that's `amicus setup` and `amicus doctor --fix`. Each step (`skills`, `claudeCode`, `claudeDesktop`, `legacyMigration`, `engine`) reports its own status independently — a broken Claude Desktop registration doesn't stop the Claude Code one from completing — and the command ends with a compact doctor summary. Exit code is `1` if any step other than `engine` genuinely failed, `0` otherwise: the `engine` step never changes it.

---

## Observability (v4.3)

Every fan-out wave, council run, and session already writes durable JSON to disk
(`metadata.json`/`progress.json`/`wave.json`/council `run.json` — all additively
extended, never a breaking rename). v4.3 adds two more file-based surfaces on top
of that — no push, no IPC, no `fs.watch` anywhere, just polling, so behavior is
identical on Windows/macOS/Linux and over a network mount:

- an append-only **`events.jsonl`** milestone stream, one per wave dir / council-run
  dir (`wave-started`, `leg-started`, `leg-fallback`, `leg-terminal`,
  `wave-terminal`, and the council equivalents `run-started`/`stage-started`/
  `stage-terminal`/`run-terminal`);
- the composed **live doc** — the same `amicus_status` rollup, stamped
  `view:'live'` with per-leg read-time `usage`, while the run is still going.

### Watch a run live from any terminal

```bash
amicus watch <waveId|councilRunId|sessionId>     # in-place refresh table on a TTY
amicus watch <id> --plain                        # milestone log lines (pipes/CI)
amicus watch <id> --json                         # NDJSON events + composed doc on change
amicus watch <id> --interval 0.5                 # faster refresh (floor 0.5s; default 2s)
amicus watch <id> --project <path>                # id lives in a different project
```

`watch` reads only the data layer above — no attach, works from any process, on a
live or already-finished run — and resolves `<id>` with the same canonical
resolution the rest of the CLI uses (council pointer file first, else session
metadata: `type:'wave'` → wave, else solo). Exit code maps the run's terminal
state: `complete`→`0`, `partial`→`2`, else `1` — so `amicus watch <id> &&
next-step` works as a poor-man's wait. `--ui` opens the Council Workspace window
instead of the terminal renderer (`--json` is rejected) — see the next section.

### Watch a council in a window (v4.4)

```bash
amicus watch 1a2b3c4d --ui      # Council Workspace window for that run
amicus watch --ui               # run list for the current project
```

Interactive-only (no `--json`; the terminal renderer above keeps `--json`) —
passing both fails fast rather than silently falling back to the render loop.
The window's **Fold** button writes the chair verdict back to this terminal's
output exactly like an interactive sidecar fold; closing without folding exits
`0`. Field-by-field detail — the run list, the live Seats table, the
adjudication matrix, dissent drill-in, blind mode, and the two verbs (Abort /
Fold) — is documented in **[docs/council.md's Council Workspace
section](./council.md#council-workspace-gui)**.

### Stream a launching run (`--follow`)

```bash
amicus fanout --models a,b,c --prompt-file p.md --follow
amicus council run --models a,b,c --prompt-file p.md --follow
amicus fanout ... --json --follow 2>progress.ndjson   # machine-consumable events
```

Milestone events stream to **stderr** as they happen; stdout's existing
`--json`/human contracts are byte-identical to a non-`--follow` run. On `fanout`,
`--follow` streams every leg's own start/fallback/terminal events alongside the
wave's own. **On `council run`, `--follow` streams the run's own lifecycle
(`run-started`, each stage's `stage-started`/`stage-terminal`, `run-terminal`) but
not the per-leg events inside a stage's internal fan-out sub-wave** — Stage-1's
review wave and Stage-2's judge wave launch through the same fan-out transport
internally, but the council engine doesn't thread `--follow` down into those
calls, so you see stage boundaries during a council run, not individual leg
starts/finishes within a stage.

### Run a command / notify when a run finishes (`--on-complete`)

```bash
amicus fanout ... --on-complete "notify-send 'council done'"   # CLI: exec
```

The command is user-authored on this invocation's own command line — the same
trust level as typing it into your shell; Amicus never sources hook commands from
config, briefings, or model output. The payload rides via **environment only**,
and it's ids/paths — never model-generated text — exactly these 8 variables:

| Variable | Value |
|---|---|
| `AMICUS_TASK_ID` | the wave / council-run id |
| `AMICUS_TYPE` | `wave` or `council-run` |
| `AMICUS_STATUS` | the run's terminal status |
| `AMICUS_EXIT_CODE` | the run's exit code |
| `AMICUS_RESULT_FILE` | path to the durable `wave.json`/`run.json` |
| `AMICUS_EVENTS_FILE` | path to that run's `events.jsonl` |
| `AMICUS_COST` | formatted total cost |
| `AMICUS_PROJECT` | the project directory |

A hook that wants model text reads the result file itself. The hook can never
change the run's own exit code, docs, or events — a non-zero exit or a timeout
(60s default, `AMICUS_HOOK_TIMEOUT_MS`) is logged as a warning only, never
propagated. **Over MCP, only `onComplete: "mcp-notify"` is accepted** — a
best-effort advisory notification through the MCP connection; `exec` is not
exposed to MCP callers at all. `amicus_wait` remains the reliable way to block
until a run finishes over MCP.

### Never waste a run

```bash
amicus fanout --retry-failed <waveId>               # relaunch only the dead legs
amicus fanout --retry-failed <waveId> --models qwen  # only retry that model's leg(s)
amicus fanout ... --fallback                         # opt-in fallback to a cheaper tier
amicus fanout ... --no-fallback                      # force it off even if config enables it
```

`--retry-failed <waveId>` relaunches only that wave's terminal, non-complete legs
(`error`/`timeout`/`crashed`/`aborted`/`idle-timeout`) as a **new, linked wave**,
replaying each failed leg's own saved initial context for a byte-identical retry.
The original `wave.json` is never touched — linkage lives in `metadata.json`
(`retryOf` on the new wave, `retriedBy` on the original). It refuses while the
original wave is still running; `--models` filters which failed legs get retried.
It also refuses any wave a council run launched, whether the run was started from
the command line, over MCP or by the workflow: relaunched here, its legs would run
without the council agents. Run the council again instead.

`--fallback` substitutes the next model in the leg's fallback chain, but **only when a
leg fails on a capacity signal — rate-limit or overload — never on timeout or auth
failure** (a slow model isn't a capacity problem, and `--retry-failed` already
covers it; auth/validation failures never substitute). The chain amicus derives
itself only ever moves to a cheaper tier of the same vendor. A model whose id
names no single tier gets no derived chain, so its leg fails as it would without
`--fallback`, and the run says so (below): a Google variant (`-customtools`,
`:batch`, `-tts`), a bare deepseek id (it names two tiers), or a non-flagship
model of a gateway-only vendor such as a MiniMax M3 pin or `qwen-coder`. A chain
you set yourself in `fallbacks.chains` is used as it is, in your order, for any
model, and amicus does not check that its entries are cheaper. **Its key is the
model's full routed id, or its vendor, never an alias:** for `qwen-coder`, the
key is `openrouter/qwen/qwen3-coder-next` (for example
`"chains": {"openrouter/qwen/qwen3-coder-next": ["qwen"]}`), or `qwen`. A vendor
key applies to every model of that vendor that has no key of its own, the
flagship included; a full-id key wins over it. A chain set under an alias such
as `qwen-coder` is never read. Off by default;
`--fallback`/`--no-fallback` override the config's `fallbacks.enabled` for one
run. Substitution is per-leg, capped (2 attempts by default), and never silent: a
`leg-fallback` event lands in `events.jsonl`, the leg's doc gains an `attempts[]`
array, and the final doc gains a `fallback: {from, reason, attempts}` block.
A substitute priced over the run's per-$/Mtok cap (`maxCostPerMtok` in your
configuration, $60 per million tokens when it is unset or not a positive number)
is skipped for the next chain entry; `--no-cost-gate` lifts that cap for
substitutes as it does for the run. A substitute is routed under the run's
gateway setting: `--gateway direct` or `--gateway openrouter`, else
`routing.prefer: "openrouter"` in your configuration (`routing.prefer: "direct"`,
the default, is automatic routing). One that cannot be
routed under a gateway setting is not launched, and the next chain entry is
tried in its place (a skipped entry does not count against the substitution
cap); with automatic routing, one that cannot be routed ends the leg's
substitutions, as before. Every skipped entry is recorded:
the leg's doc gains
`fallbackSkipped: {gateway, candidates: [{model, skip, reason}], cap, notice}`
(`gateway` is `auto` under automatic routing; `skip` is `not-routed` or
`over-cap`; `reason` is the router's own, or null; `cap`, present when an entry
was over it, is the cap in dollars per million tokens), and its one notice,
which names each skipped entry, why it was skipped and the substitute that ran
if one did, joins the wave's `notices`. A leg that fails on a rate limit or an
overload with fallback on but has no chain at all is recorded the same way, with
no `candidates` and a `noChain: {model, why, keys}` block; its notice says why
and names the keys that would give it a chain, for example
`no fallback chain for leg <legId> (openrouter/qwen/qwen3-coder-next, failed on rate-limit): its id names no single tier; set one in fallbacks.chains under "openrouter/qwen/qwen3-coder-next", or under "qwen" for every qwen model without its own key`.
On a council run (CLI or MCP) the same
outcome is one `Note:` per leg on the `fallback-skipped` channel, kept in
`run.json` with the run's other notes; it is `kind: "info"`, since the leg's
own loss is reported on its own line.

### See where every dollar went

`amicus spend` grew a full query and attribution surface in v4.3 — `--wave`,
`--council`, `--project`, `--model`, `--op`, `--failed`, `--group-by <dim>`,
`--rows` — see [`amicus spend`](#amicus-spend) above for the full flag table and
the wasted-view caveat. The read-only `amicus_spend` MCP tool mirrors the same
flags for MCP-only hosts.

---

## MCP Server

```bash
# Auto-registered on npm install. Manual registration:
claude mcp add-json amicus '{"command":"npx","args":["-y","amicus@latest","mcp"]}' --scope user
```

The MCP registrations amicus manages (Claude Code, Claude Desktop) are updated the next time registration runs: an install, an upgrade or `amicus init`. When the `claude` launcher found on PATH is a script (such as `claude.cmd`), amicus registers through the Claude Code configuration file instead of running it.

MCP tools: `amicus_start`, `amicus_status`, `amicus_wait`, `amicus_read`, `amicus_list`, `amicus_resume`, `amicus_continue`, `amicus_abort`, `amicus_setup`, `amicus_guide`, `amicus_fanout`, `amicus_council_tally`, `amicus_council_stats`, `amicus_verdict`, `amicus_council_run`, `amicus_spend`

The async pattern is **start → status → read**: `amicus_start` (or `amicus_fanout`) returns immediately, you poll `amicus_status`, then call `amicus_read` once the status is terminal.

`amicus_spend` is the read-only exception to that pattern: it's synchronous, takes the same filters as the [`amicus spend`](#amicus-spend) CLI command (`since`, `wave`, `council`, `filterProject`, `model`, `op`, `failed`, `groupBy`, `rows`), and returns the same versioned spend doc — unfenced, since spend docs are ids/numbers/paths only, never model-generated text. `since` takes the same `<N>d` format as the CLI's `--since` (e.g. `'7d'`). `filterProject` (not `project`) names the ledger row filter, since `project` is reserved on every MCP tool for the working-directory selector and the spend ledger is global, not per-project. Unlike the CLI, this tool never fetches the OpenRouter credit footer (`credit` is always `null`) — that's the one network-bound piece of `amicus spend`, deliberately excluded so a read-only MCP query never waits on the network.

Session statuses: `running`, `complete`, `aborted`, `crashed`, `error`, `timed-out`, `idle-timeout`

### MCP tool parameters

Every tool below also takes an optional `project` — an absolute path naming the working directory the call resolves against, auto-detected from the caller's cwd when omitted. A `project` you pass must lie, by its real location, in a folder the MCP client opened, the folder the MCP server was started in, a folder listed in `AMICUS_PROJECT_ROOTS` (or `AMICUS_PROJECT_DIR`), or the temp folder; the home folder as such does not count. To use another folder, add it to `AMICUS_PROJECT_ROOTS` in the MCP server's environment. None of these sources counts when it is a filesystem root (`/`, a drive root such as `C:\`, a network share root), judged by its real location as Node's native realpath reports it: a link to a root is a root, and a drive whose real location is a folder (a `subst` drive, when realpath reports the folder it stands for) is that folder. A volume mounted on a folder (`/Volumes/USB`, a Linux mount point, an NTFS mounted folder) is not a filesystem root to amicus: it counts like any other folder, so list a folder inside it rather than the mount point. A source left out is named once in the server's log and on the tool result. With no `project`, the default is the first of `AMICUS_PROJECT_DIR`, the client's folder, the server's folder and the home folder that is not a filesystem root; when all of them are roots the call is refused and says to set `AMICUS_PROJECT_DIR`. The same rule applies to a session, wave or leg that is not in the call's project and is found by id through the session index (`sessions-index.json`): over MCP it is used only when the project the index names lies in one of those folders, and otherwise the tool answers as for an id that does not exist. Everything the MCP server starts inherits its marker (`AMICUS_UNDER_MCP_SERVER=1`): the amicus processes it launches, the Workspace window it opens, the engine those processes start, and any shell or `amicus` command a model runs there; none of them uses the index. In your own terminal the command line still reaches any indexed session by id. `amicus_setup` and `amicus_guide` take no parameters at all; `amicus_council_stats` takes only `project`; and `amicus_spend`'s nine filters are described in the paragraph above. A handful of parameters not listed here are filled in by the calling agent from facts only it can see (the Cowork VM process name, the parent session UUID) rather than chosen by you — they are documented in the tool schema the agent reads, and pinned as such in `tests/mcp-tool-params-docs.test.js`. Every value a tool passes on to the amicus process it starts travels as one `--flag=value` argument and must match that parameter's format; a value that does not (a `tag`, `taskId` or session id that starts with `-`, for example) is refused and nothing is launched. Values a `pack` supplies meet the same rules as values you pass directly: a pack value of the wrong type (a string where a boolean or a number belongs) is refused, naming the argument.

**`amicus_start`** — spawn a session with another model.

- `model` — short alias (`gemini`, `gpt`, `opus`, `deepseek`, …) or a full `provider/model` id. Omitted uses your configured default.
- `gateway` — routing preference: `auto` (direct-first, the default), `direct`, or `openrouter`.
- `prompt` — the task briefing: objective, background, files of interest, success criteria.
- `agent` — OpenCode agent mode (`Chat`, `Plan`, `Build`); see [OpenCode Agent Types](#opencode-agent-types) below.
- `noUi` — run headless instead of opening the Electron window. Default `false`.
- `thinking` — reasoning effort (`none` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`). Omitted: nothing is sent and the provider's own default effort governs. A level the model does not declare is refused before anything is sent. A model the engine's catalogue does not know in time is sent the level unverified (`variantUnverified: true` on the record, and a `Notice:` line on stderr). Whether the level is declared does not depend on `outputBudget`; the one refusal a budget can add is `VARIANT_OVER_BUDGET`, when a declared level's own thinking budget would push the reservation past the budget. A model whose row the engine's own catalogue supplied is judged on that row: an empty variants set is a refusal, never an unverified send. Only a model the engine has no row for — its `/config/providers` entry is nothing but the descriptor Amicus registered — waits and is then sent unverified.
- `timeout` — headless timeout in minutes (default 15); applies only when `noUi` is true.
- `contextTurns` — max parent-conversation turns to include. Default 50; the MCP twin of `--context-turns`.
- `contextSince` — time window for parent context (`30m`, `2h`, `1d`); overrides `contextTurns` when set. The MCP twin of `--context-since`.
- `contextMaxTokens` — cap on the included context, in tokens. Default 80000.
- `includeContext` — include the parent conversation at all. Default `true`; set `false` for a self-contained briefing (the MCP twin of `--no-context`).
- `summaryLength` — fold-summary verbosity: `brief`, `normal` (default), or `verbose`.
- `windowPosition` — where the interactive window lands: `right` (default), `left`, or `center`.
- `pack` — [policy pack](#policy-packs) name or path supplying defaults; explicit params still win.
- `tag` — a 1-64 character label (letters, digits, `_`, `-`; not starting with `-`) for `list`/`search`/`spend` grouping.

**`amicus_status`** — one-shot status. Takes `taskId` (a session or wave id). A session, and each leg of a wave, shows `lateError` when the engine reported an error after its text. A wave that ended `error` or `crashed` carries `reason`: its own when it recorded one, else one built from its legs (`all 3 legs failed: …`, with each reason after the models that gave it when they differ). Each failed leg that recorded a reason shows it as `reason` on its row. The wave says `Unknown error` only when no leg recorded a reason either. After `amicus_resume` or `amicus_continue` the session reads as `running` at once. If a resume ends before it took the session over (another process was still running the session, say), the session keeps its earlier status and `resumeFailed` says that the status and result shown are from an earlier run, not from this resume, and where the log is; a later resume that starts clears it. Over MCP every string in the documents of `amicus_status`, `amicus_wait`, `amicus_list` and `amicus_abort` comes back as one sanitized line (redacted, no escape or control characters, every `<` written `&lt;`, at most 800 characters), and a `status`, `mode` or `phase` outside its fixed list reads `(a status that cannot be shown)` (or `mode`, `phase`). `amicus status`, `amicus watch` and the Council Workspace read the same records unchanged, except that the `reason` on a wave's leg row is redacted there too. While the MCP server prepares the engine for the first time (see [Preparing the engine](./troubleshooting.md#preparing-the-engine)), the status carries `enginePreparation: "preparing the engine (one time)"`. A run that started since the preparation began carries no stall fields, because it waits for the preparation and its silence is not a stall; a run that started earlier keeps them. After a failed preparation it carries the failure line instead, while some engine folder amicus can write is still unprepared: a folder another amicus is still installing into (it holds that folder's lock), or one an earlier preparation left unfinished (it holds the marker and no later install has finished there), keeps it. It disappears once every such folder is prepared (the engine installed its plugin itself, or a later preparation did). `amicus_wait` shows the same field, and every tool result carries a one-line notice while the engine is preparing.

**`amicus_abort`** — stop a running session. Takes `taskId`. It signals only a process amicus recorded itself when it started the run (see "How `amicus abort` stops a process" above); its `message` says a stop is planned only when one is, `processes` lists each recorded process a stop is planned for (`kind`, `pid`), and a `notice` says when nothing was signalled and why. An id a wave or council run records but the session store refuses is skipped and listed, with the reason, in `refused` (the id itself only when it is a valid task id; otherwise `(an id that cannot be shown)`). For an id whose council run directory is outside the project, the not-found answer of `amicus_status`, `amicus_read` and `amicus_abort` says where to ask instead (pass that directory as `project`).

**`amicus_wait`** — block until a run reaches a terminal state, replacing a sleep+poll loop.

- `taskId` — the session or wave id to wait on.
- `waveId` — alias for `taskId` when waiting on a fan-out wave.
- `timeoutMs` — max wait in milliseconds. Default 50000, capped at 110000 so the call returns before typical MCP client kill windows; on expiry you get `{timedOut: true}`, not an error, and re-call.

**`amicus_read`** — read a finished session. Every mode is capped at ~50KB.

- `taskId` — the task to read.
- `mode` — `summary` (default), `conversation`, or `metadata`. Paging is ignored in `metadata`. In `summary` mode a run that answered only in its reasoning channel, or that got an engine error after its text, carries the same `Note:` line a solo run prints on stderr, after the model header. A session that ended `error` or `crashed` gives its status and the reason first; when it has text, one sentence then says that the text was saved before the failure and may be from an earlier run (a failed resume leaves the earlier run's summary in place). The header, the reason and the notes are one sanitized line each and, like that sentence, come first on a read without `offset` (or with `offset` 0, `tail` included); `offset`/`limit`/`tail` page the summary text itself, so a later page omits them. In `metadata` mode every key and string of the record is sanitized the same way (a record that needs no change comes back as it is on disk) and the record is returned inside the untrusted-output fence, like the summary (parse the text between the notice and the closing tag); a file that is not a JSON object is answered with one fixed sentence, fenced too.
- `offset` — byte offset to start from (0-based). Suppresses the cap and the truncation notice, and takes precedence over `tail`.
- `limit` — max bytes to return (1-51200). Defaults to the cap.
- `tail` — return the LAST `limit` bytes instead of the first. Ignored when `offset` is given; it is also the implicit behaviour when content exceeds the cap and neither is set.

**`amicus_list`** — list sessions.

- `status` — filter by status (`all`, `running`, `complete`, `error`, `aborted`, …). Default: everything.
- `search` — case-insensitive substring filter over id, tag, and briefing material.

**`amicus_resume`** — reopen a finished session. Takes `taskId`, plus `noUi` and `timeout` with the same meanings as on `amicus_start`. With `noUi` the model is sent only about the newest 80,000 tokens of the earlier conversation, counted as 4 characters a token. A session that this MCP server is still running in its own process (a headless `amicus_start`) is refused at once, and nothing is started: wait for it with `amicus_wait`, or stop it with `amicus_abort` and try again shortly.

**`amicus_continue`** — send a follow-up turn into a previous session. It refuses a session that this MCP server is still running in its own process, as `amicus_resume` does.

- `taskId` — the session to continue from; `prompt` — the new task description.
- `model` / `gateway` — override the model or routing for the continuation.
- `noUi` / `timeout` — headless mode and its timeout, as on `amicus_start`.
- `contextTurns` / `contextMaxTokens` — how much of the previous session's conversation rides along.

**`amicus_fanout`** — same briefing, many models, one wave.

- `models` — 1-10 aliases or full ids (2+ for a genuine fan-out). Mutually exclusive with `council`.
- `council` — a saved council or a built-in bench (`free`, `budget`, `frontier`) instead of `models`.
- `prompt` — the briefing every leg receives; `agent`, `thinking`, `timeout`, `summaryLength`, `gateway`, `includeContext`, `pack` and `tag` all mean what they do on `amicus_start`, applied to every leg (`timeout` is per-leg).
- `onComplete` — `mcp-notify`: send an MCP info notification carrying the terminal event doc when the wave finishes. Advisory and best-effort — `amicus_wait` stays the reliable completion mechanism, and exec commands are never accepted over MCP.

**`amicus_council_tally`** — deterministic tiers + street-cred from an assembled council record.

- `meta` — run metadata; `meta.models` lists every reviewed model, `meta.intent` marks a task run, and `meta.judgeMaterial: true` says the run gave its judges the whole material (not a cut one; set it true only if every judge was given all of it), so a raiser's `unchecked` mark is lifted when two peers agree (without it a marked finding with two agrees and no dispute is Unchecked; judges that read the copy do not lift a mark).
- `findings` — the run-global findings, ids already `A1`/`B2`/`C3`-prefixed.
- `adjudications` — one row per (judge × finding): `judge`, `findingId`, `verdict`.
- `rankings` — each judge's preference order over the reviews; ties are a nested array.
- `runStats` — optional per-model run stats (status/duration/usage).

**`amicus_verdict`** — merge a tally record with Stage-4 decisions into `verdict.json`.

- `record` — a tally output record (from `amicus_council_tally`).
- `decisions` — per-finding Stage-4 decisions; defaults to `[]`.
- `overallVerdict` — the chair's terminal line, carried through from the engine-written `verdict.json`. It is the only copy; omit it when the chair was skipped, and never author one yourself.
- `seatLoss` / `degrades` — the engine-written critic-seating block and the "what was lost" list, carried through the same way. Omitted means absent, never fabricated.
- `coverage` — the engine-written coverage block (what the council was shown), carried through the same way. A valid value wins over the coverage read from the prior `verdict.json` in `outDir`. An invalid value is dropped, and the run folder's record, if any, is used instead; with neither, the rebuilt verdict carries none.
- `render` — also return the markdown rendering of the decided verdict.
- `outDir` — where to refresh `report.html` when `render` is true; rejected if it escapes the project dir. Omit to write nothing.

**`amicus_council_run`** — the full headless council engine, no orchestrating agent required.

- `briefingFile` — path to the briefing (self-contained material + criteria). Councils always brief via file; the file is copied into the run dir. Over MCP it must lie, by its real location, inside a root the MCP client declared, a folder listed in `AMICUS_PROJECT_ROOTS`, or the temp folder; the call's project counts too when it lies in one of those, in `AMICUS_PROJECT_DIR`, or in the folder the MCP server was started in (none of these counts when it is the home folder or holds it). A host that declares no folders and starts the server outside the project needs these files in the temp folder or a listed folder, and so does a host that starts the server in the home folder (a source that is the home folder, or holds it, does not count for these files). The folder the server was started in is a trust source: when it is a folder under home, such as Documents, every project below it counts. The file must be a regular file with one name on disk, reached with no link or junction on the way below that folder (the file itself included): pass the real path of a file kept behind a link. The same applies to `claudeReviewFile`, to a `pack` given as a path, and to a template path named inside that pack. The command line is unchanged.
- `models` — 2-10 bench seats, or `council` to name a saved council or a built-in bench instead.
- `chair` — the synthesizing model (default `deepseek`). Must NOT be a bench seat.
- `critic` — swap one bench seat to an adversarial brief. Must BE a bench seat; mutually exclusive with `lenses`.
- `lenses` — one expert lens per seat (count must equal seat count). Forces no-ledger; mutually exclusive with `critic`.
- `outDir` — the run directory. Default `<project>/council-<runId>/`. Refused, before anything is written, when it already holds another run's `run.json` (the error names that run), when a folder the run writes in (the run directory, its `_scratch`, or the `.claude` and sessions folders below them) holds a link, or when it leads outside the project through one.
- `maxCost` — whole-run USD ceiling, checked before each paid stage launch.
- `noCostGate` — disable the per-leg price gate for the WHOLE run, repairs and chair included. Independent of `maxCost`, which still caps the total. See [Cost gate](configuration.md#cost-gate).
- `timeoutMinutes` — per-leg timeout in minutes (fanout semantics). Default 15.
- `gateway` — routing preference, as on `amicus_start`.
- `debate` — add a Stage-2.5 rebuttal round before the chair synthesizes.
- `claudeReviewFile` — path to Claude's own review, included as a judged entry. Claude is reviewed and ranked like a seat, but never judges or chairs.
- `coverage` — what the council was shown, declared by you: an object `{bytesShown, bytesTotal, filesShown, filesTotal}` of four non-negative whole numbers, each shown no larger than its total (anything else is refused with `council_coverage_invalid` before a run folder is made). Recorded as `coverage` in `run.json` and `verdict.json` and printed in the report; amicus does not measure it. The server writes it to `coverage.json` in the run folder and passes that path to the child, so no path you supply is read. Omit it and the report says the totals were not declared.
- `intent` — `task` marks a task-mode run (recorded on `run.json`/`verdict.json`, kept out of the reliability ledger): seats produce the deliverable and the chair closes with `ANSWER:` on a disjoint scale. `review` is the default and is never stored. See [docs/council.md § Task mode](./council.md#task-mode---intent-task).
- `tools` — tool ids stage-1 seats may use, by the engine's own ids (task mode defaults to `webfetch` and `websearch` (when web search is on), review to `read`, `glob` and `grep` on a copy of the repository when it runs inside a git repository, see `tree`, else to none). Over MCP the only tools you can add are ones that never touch local files (`webfetch`, `websearch`, `todowrite`): the MCP run directory stays inside the project, so a seat with a local tool (`read`, `grep`, `glob`, `bash`, …) on the live project folder is refused with a message naming the CLI's `--tools` + `--out-dir` (outside the project) instead. `task`, `skill`, `question`, `invalid`, `edit`, `write` and `apply_patch` are always refused. Cannot be combined with `agent` (task runs only).
- `tree` — omit it, and a review run inside a git repository gives each seat a temporary read-only copy of the files git tracks in that repository's top folder (current content, uncommitted edits included). The files a seat opens are sent to that seat's model provider, and the reviews that quote them go to the judges and the chair; by default the judges and debate legs can also open files in the copy (see `treeJudges`). The copy is made only when the repository's top folder is at or below a folder the MCP client opened, a folder `AMICUS_PROJECT_ROOTS` lists, the project folder, or the system temp folder. The project folder counts only when it lies at or below one of those, `AMICUS_PROJECT_DIR` or the folder the server was started in. None of the folders named here counts when it is or holds your home folder. Otherwise the run goes ahead on the briefing alone. `working` also copies untracked files git does not ignore and fails the run if the copy cannot be made; `none` sends the briefing only. Task runs never get a copy, and a review run with `agent` is refused. Full reference: [docs/council.md § Seats read a copy of the repository](./council.md#seats-read-a-copy-of-the-repository).
- `treeRef` — give the seats a copy of the files at a git ref (branch, tag or commit) instead of the working tree; git objects are read and nothing is checked out. The run fails if the ref does not resolve or the copy cannot be made. Over MCP, `treeRef` works only in an ordinary repository: one whose `.git` is a real folder at its top, with no shared, redirected or linked git data. A linked worktree, a submodule checkout and a clone that shares another repository's objects (`git clone --shared` or `--reference`) are refused; use `tree: "working"` there. Not together with `tree`.
- `treeJudges` — Judges and debate legs open files in the copy the seats read (`read`, `glob`, `grep`, never `webfetch` or `websearch`). On by default when the run has a copy; what their tools return goes to the provider each of them runs on, and the chair cannot open the copy. `false` turns it off. `true` makes it a requirement and is refused when the run has no copy (tree `"none"`, a task run, or a default copy that was skipped). The CLI's `--tree-judges` / `--no-tree-judges`; see [docs/council.md § Judges and debate legs read the copy](./council.md#judges-and-debate-legs-read-the-copy).
- The `tree` field of `amicus_status` and `amicus_wait` says what the seats could read. `state` is `copied` (with `source`, `files`, `bytes`, and `scope` or `ref`; and `notRegular`, a count, when files were left out as not regular files, for example a link, a tracked file deleted from disk or, over MCP, a hard-linked file), `skipped` (with `reason`: the default copy was not made and the run went ahead on the briefing alone; for the folder rule the reason ends with the remedy), `none` (no copy was made and no skip was recorded, as with `tree: "none"` or a task run) or `pending` (the run has not decided yet). A `copied` field also carries `judges: true` when the judges were given the copy, and `judgesSkipped` (the reason) when they were meant to read it and did not, or lost it during the run; a run whose judges read and then lost the copy carries both. A typed copy that cannot be made ends the run with status `error`; its reason names why, and the `tree` field's `state` reads `none`.
- The tool answers before the `council run` command it starts has judged the run. If that command then refuses it, the run ends with status `error`, and `reason` in `amicus_status` and `amicus_wait` is the command's own message, followed by ` → ` and its advice when it gives any (`error.hint` in `run.json`); both can name command-line flags (#328). A refusal made before that command starts, such as an unsupported Node version, is not recorded: the reason then says only that the engine process exited unexpectedly, and `debug.log` in the run folder may say more.
- `agent` — task runs only (`intent: "task"`): run every leg on the engine's own agent instead of the council agents, with no tool allowlist. Refused on a review run, naming `tools`, `treeJudges: false` and `intent: "task"`. `Plan` or `Build` only — unlike `amicus_start`'s `agent`, `Chat` is not accepted here. Cannot be combined with `tools`.
- `ui` — auto-open the Council Workspace window for this run. Default: opens under Claude Code (local) when Electron and a display exist and `workspace.autoOpen` is not `false`.
- `onComplete`, `pack`, `tag` — as on `amicus_fanout`.

> Legacy `sidecar_*` tool names were removed entirely in v2.0.0 — the tool surface is `amicus_*` only, always. `AMICUS_LEGACY_ALIASES=1` (the v1.8.0 opt-in switch that used to restore the `sidecar_*` twins) is now a no-op: setting it on the MCP server entry changes nothing. See [docs/SHIMS.md](./SHIMS.md) for the removal record.

> The MCP server auto-detects whether it's running under Claude Code or Claude Desktop/Cowork (from the MCP `initialize` handshake) and passes the right `--client` value downstream — this drives context inclusion, MCP discovery, and session-dir resolution. If detection ever picks the wrong one, force it with `"env": {"AMICUS_MCP_CLIENT": "code-local"}` (or `code-web` / `cowork`) on the MCP server entry.

---

## OpenCode Agent Types

The `--agent` option controls which OpenCode agent drives the session:

| Agent | Description | Tool Access |
|-------|-------------|-------------|
| **Chat** | Interactive conversation | Reads freely, asks before writes/bash |
| **Build** | Full-access primary agent (headless default) | Read, write, bash, task |
| **Plan** | Analysis without edits | Read, search, bash; no edits |

`--agent Chat` is interactive-only and incompatible with `--no-ui`. Custom agents defined in `~/.config/opencode/agents/` are also supported, and a project's own `.opencode/agents/` when the project is trusted ([Project-level engine configuration](configuration.md#project-level-engine-configuration)).

---

## Context Sharing

When you `start` or `fanout`, Amicus automatically includes your recent Claude Code conversation history as context. Tune it:

- `--context-turns <N>` — max conversation turns to include (default 50).
- `--context-since <duration>` — time window (e.g. `2h`); overrides turns.
- `--context-max-tokens <N>` — cap the context size (default 80000).
- `--no-context` — skip parent history entirely (useful for `fanout` with a self-contained briefing).

---

## Process Self-Termination

Amicus processes automatically shut down after a period of inactivity. Default idle timeouts:

- **Headless mode**: 15 minutes
- **Interactive mode**: 60 minutes
- **Shared server**: 30 minutes

Set `AMICUS_IDLE_TIMEOUT=0` to disable self-termination entirely. For per-mode control use `AMICUS_IDLE_TIMEOUT_HEADLESS`, `AMICUS_IDLE_TIMEOUT_INTERACTIVE`, or `AMICUS_IDLE_TIMEOUT_SERVER` (all in minutes). See [docs/configuration.md](configuration.md#process-lifecycle) for the full table.

Legacy `SIDECAR_IDLE_TIMEOUT*` names were removed in v2.0.0 — use the `AMICUS_IDLE_TIMEOUT*` names above. See [docs/SHIMS.md](./SHIMS.md).

---

## JSON Output

With `--json`, Amicus emits stable, versioned documents on stdout.

**Run document** (single session):

```json
{
  "taskId": "...", "model": "...", "modelInput": "...", "agent": "...",
  "status": "complete", "summary": "...", "error": null,
  "createdAt": "...", "completedAt": "...", "durationMs": 0
}
```

`modelInput` is the alias you passed; `model` is the resolved id. `status` is one of `complete | error | timeout | aborted | crashed | idle-timeout`.

**Exit codes:** `0` success · `2` partial wave · `1` error / hard failure · `130` SIGINT · `143` SIGTERM.

---

## Agentic Evals

```bash
node evals/run_eval.js --eval-id 1          # Single eval
node evals/run_eval.js --all                # All evals
node evals/run_eval.js --all --dry-run      # Print commands only
node evals/run_eval.js --eval-id 1 --model opus  # Override model
```

See [evals/README.md](../evals/README.md) for the full eval system documentation.
