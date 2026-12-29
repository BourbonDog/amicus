# Troubleshooting (Extended)

> Quick reference is in the [README Troubleshooting table](../README.md#troubleshooting).
> This document covers the same symptoms with more diagnostic depth.

## First: run `amicus doctor`

Before working through any symptom below, run `amicus doctor` (plugin-only installs: `npx -y amicus@latest doctor`). It checks, in order: Node version, config directory, the empty folder amicus starts programs in (it reports, and never empties, a folder that holds something), API keys, default model, catalog freshness, alias staleness and drift, the ANTHROPIC_BASE_URL form, the web search service and whether it has a key, the same for the page reader, the OpenCode binary, the OpenCode engine's MCP launch path, Electron, installed skills, MCP registration, the legacy sidecar MCP entry, session index and session metadata tmp files, OpenRouter credit, local providers, and the project root — and prints a targeted fix hint for every failing check. `amicus doctor --fix` self-heals what it can (e.g. re-installs a broken Electron in place); `--json` gives machine-readable output.

Amicus starts the programs it depends on from their installed locations. If it prints `Notice: a file in this folder is named like a program amicus uses`, it started the installed program, not that file; check that the file is one you expect. On Windows amicus does not start the engine when the folder it is run from holds a file named like the engine program (`opencode`, alone or followed by a dot and an extension such as `opencode.cmd`; the configuration files `opencode.json` and `opencode.jsonc` are fine): it says so and stops. That folder is the process's own working folder, not `--cwd` or an MCP `project` (under the MCP server, the folder the server runs in or `AMICUS_PROJECT_DIR`). Run amicus from another folder or rename the file. A PATH entry inside the folder amicus is run from is not used to find the programs amicus uses (unless the folder is a filesystem root or your home folder or above it), and amicus says so once. Programs that do not need the project (npm, `claude`, `netstat`, `lsof`, the background catalog refresh) start in `empty-workdir` inside the amicus config folder; if that folder holds anything, amicus does not start them there, says once on stderr what it does instead (for example `amicus update` does not run), and never empties it: delete its contents. `amicus update` also stops with a message when npm cannot be found on PATH; run `npm install -g amicus@latest` yourself. These protections apply once amicus itself is running; how another application starts amicus is outside them.

---

## MCP run fails with "budget gate refused the run"

**Symptom:** An `amicus_start` call over MCP returns an error with `message: "Error: budget gate
refused the run"` (`ERROR_CODES.BUDGET_EXCEEDED`).

**Cause:** v4.7 made the `amicus_start` shared-server budget gate unconditional
(`src/mcp-server.js:442-467`) — it used to run only when a pack forwarded `maxCost`, so a no-pack
MCP start that worked on 4.6.x can now refuse. The gate has two independent guards; when both fire,
raising only one will not clear the run.

**Fix:** the error text names which guard fired — raise that one, or choose a cheaper model. **If
both fired, you must raise both**; clearing one leaves the other refusing. See
[Cost gate](./configuration.md#cost-gate).

- **`maxCostPerMtok`** (the per-$/Mtok guard) lives only in `config.json`. No pack and no MCP param
  can override it.
- **`maxCost`** (the total-$ ceiling) is whichever value is *in effect*: **the pack's if this run
  used a pack that set one, otherwise the config's.** Editing the loser of that pair changes
  nothing.

`amicus_start` has **no per-call override** — it takes neither a `maxCost` nor a `noCostGate` param,
and nothing can turn the gate off on that path. (`amicus_council_run` is different: it does take
both, and they forward to its child exactly like the CLI flags.)

---

## Install Fails with `EEXIST: … claude-sidecar`

**Symptom:** `npm install -g amicus` fails with `npm error code EEXIST` naming a `claude-sidecar` (or `sidecar`) file under your global npm bin directory.

**Cause:** The old upstream `claude-sidecar` package is still installed globally. Through v1.x, Amicus shipped `sidecar`/`claude-sidecar` as deprecated bin aliases, which could also collide here — v2.0.0 no longer ships those aliases at all (removed in #19), so on a current install this is purely leftover from the old package.

**Fix:**

```bash
npm uninstall -g claude-sidecar
npm install -g amicus
```

Your keys and past sessions are not deleted by this swap, but v2.0.0 no longer reads them from the old locations automatically: config data was auto-migrated forward on every v1.x run, but if you're jumping straight from a pre-rebrand install, copy `~/.config/sidecar/` to `~/.config/amicus/` and rename any `.claude/sidecar_sessions/` dirs to `.claude/amicus_sessions/` by hand. See [docs/SHIMS.md](./SHIMS.md) for the full removal record.

---

## Preparing the engine

On its first start the OpenCode engine installs one package, `@opencode-ai/plugin`, into its configuration folders, with npm running inside the engine. A session that starts then waits on it, and the engine says nothing (measured: about 51 s). Amicus now does that install itself, once, before the engine starts, and says so. The install runs `npm install`, with `--ignore-scripts`, in each engine folder that lacks that package: npm installs it at the engine's own version, and with it any other package the folder's `package.json` names. Before npm runs, amicus adds `@opencode-ai/plugin` to the folder's `package.json` `dependencies`, at the engine's version, and removes it from `devDependencies`, `peerDependencies` and `optionalDependencies`, so an `.npmrc` save setting cannot move it. Every other key and value is kept, in order, with the file's indent, line-ending style, leading BOM and trailing newline, and on Linux and macOS its permission bits (on Windows the rewritten file takes its folder's permissions); amicus writes the file out again as JSON, so a non-empty array or object written on one line is spread over several, and mixed line endings all take the first one's style. `--ignore-scripts` is deliberate: the engine's own installer skips install scripts too, so amicus installs exactly what the engine itself would, and a dependency that needs an install script was never built by the engine either. A folder counts as prepared, as the engine itself counts it, when it holds `node_modules` and a `package-lock.json` whose root entry lists, by name, the package and every dependency the folder's `package.json` names. So a dependency you add to that `package.json` yourself (a plugin of your own, for example) without running `npm install` in the folder makes it unprepared: `amicus doctor` warns, and the next preparation runs npm there. A folder another amicus is installing into right now (a live process holds its preparation lock) is not prepared either, even when it already looks prepared, because npm makes `node_modules` before it finishes: an engine start waits for that install, then checks the folder again. Nor is a folder where an earlier preparation stopped before it finished, even when it looks prepared (see "A preparation that stopped before it finished" below). This one rule decides "prepared" everywhere: for a preparation, for an engine start under MCP, for the `amicus doctor` row and for the MCP server's failed line. A preparation's lock is refreshed every 30 s, and another amicus takes it over once it has gone 2 minutes without a refresh, even if the old process id is alive again.

The folders are `$XDG_CONFIG_HOME/opencode` (`~/.config/opencode` when that is unset), `~/.opencode` when it exists, and `$OPENCODE_CONFIG_DIR` when it is set. A folder amicus cannot write to is skipped, as the engine skips it: no line is printed for it, and `amicus doctor` names it as skipped instead of warning.

**The lines.** Each is printed as `Notice: <line>`; where it goes depends on what prepares:

- An engine start (any command that starts the engine): stderr.
- `amicus doctor --fix`: stderr, while it prepares; stdout keeps the report, or the JSON with `--json`.
- `amicus init`: stdout, indented (`  Notice: <line>`), before the step list. With `--json` they are not printed: stdout is the JSON, and the `engine` step carries the result.
- The MCP server: the server's stderr (the client's MCP log).

- Start of the install, once per folder:
  `Preparing the engine (one time): installing its plugin package into <folder>.`
- Another amicus is already preparing that folder; this one waits, then goes on:
  `Waiting for another amicus to finish preparing the engine (<folder>).`
- The install finished:
  `Engine prepared in <seconds> s.`
- The install failed (the cause is `npm exited with code <code>: <line>`, where `<line>` is the last line of npm's error before the line that names npm's log file, cut to 200 characters, left out with its `: ` when npm printed none; when npm was ended by a signal that is not a stop (see below), such as the out-of-memory killer's SIGKILL, the cause begins `npm ended on signal <SIGNAL>` instead; when npm reports success but the folder is still not prepared, or holds no `node_modules/@opencode-ai/plugin/package.json`, it is `npm finished but <folder> is still not prepared (the plugin package is not in its lock file or its node_modules)`; when the folder could not be marked just before npm (see "A preparation that stopped before it finished" below), it is `the folder <folder> could not be marked as being prepared (<error code>)`, and npm did not start):
  `Could not prepare the engine (<cause>). The engine will install its plugin itself, so its first request may wait about a minute.`
  When the folder already passes the engine's own check, the engine will not install there, so the line says so instead:
  `Could not prepare the engine (<cause>). <folder> is not finished, and the engine will not install its plugin there itself; run amicus doctor --fix to try again.`
- The folder's `package.json` could not be prepared, so npm did not start. The engine's own installer reads the same file, so it cannot install there either. The cause is one of `the folder's package.json (<file>) is not valid JSON`, `the folder's package.json (<file>) is not a JSON object`, `the folder's package.json (<file>) has a dependencies field that is not an object`, `the folder's package.json (<file>) could not be read (<error code>)` or `the folder's package.json (<file>) could not be written (<error code>)`. This failure is recorded like the others:
  `Could not prepare the engine (<cause>). The engine cannot install its plugin there either until that is fixed; fix it, then run amicus doctor --fix.`
- A failure from the last 24 hours is on record for a folder, so that folder is not tried; any other folder that needs it is still prepared, before this line (`<when>` is a date such as `2026-12-12 09:30 UTC`):
  `The engine is not prepared (last attempt failed <when>: <cause>); run amicus doctor --fix to try again.`
  When a folder still to prepare already passes the engine's own check, the line names the first such folder:
  `The engine is not prepared (last attempt failed <when>: <cause>); <folder> is not finished, and the engine will not install its plugin there itself; run amicus doctor --fix to try again.`

A failed install never stops the run. The engine then installs the package itself, as it always did, unless the folder already passes the engine's own check (the `is not finished` lines above) or its `package.json` was refused (the `cannot install its plugin there either` line). One folder that fails does not stop the others: a run tries every folder that needs it and that the 24-hour back-off does not name, and its failure line speaks for the first folder that failed. A stop (below) is different: it ends the preparation at once, and no folder after it is tried. When two folders fail and the second already passes the engine's own check, the line's "the engine will install its plugin itself" is not true for the second folder: the engine skips its install there. Amicus does not try a folder that failed again for 24 hours: the failure is recorded in `engine-prepare-failure.json` in the amicus config folder, with the folders that failed, and also those the run skipped for an earlier record still in force, and each process that meets it says so once. The record keeps only the first folder's cause, so inside those 24 hours the `is not finished` line that names another folder gives the first folder's cause, not its own. A run inside those 24 hours still prepares any folder the record does not name. A run that waited on another amicus's install and finds that it failed meanwhile does not retry; it shows the last line once.

**The time limit.** One limit of 300 s bounds the whole preparation: every folder's wait for another amicus and every folder's npm, together (`src/utils/engine-prepare.js :: context`, its `deadline`). Each wait gets only the time that is left. npm gets it in whole seconds, rounded down, so npm's own limit ends by the preparation's deadline. Stopping an npm that reaches its limit can take a few seconds more: amicus checks that limit once a second, and on Windows stopping npm's whole process tree may take up to 5 s. With less than a second left, npm is not started. An npm that runs out of its time is recorded like any other failure, with npm's own limit in the cause: `npm did not finish within <N> s`, where `<N>` is the whole seconds npm was given (at most 300, and often 299, as a moment passes before npm starts). The one exception is in the list below: this preparation first spent part of its 300 s on something else.

The four failures below write nothing to the record, so they do not start the 24-hour wait. Each still prints the `Could not prepare the engine (<cause>)` line. (An npm that is stopped prints no line and writes no record. Stopped means that amicus stopped npm, because amicus was interrupted or the MCP server is shutting down, or that npm ended on SIGINT, SIGTERM, SIGHUP or SIGBREAK, with exit code 130 or with a Windows Ctrl+C. Any other signal that ends npm, such as the out-of-memory killer's SIGKILL, is a failure: it prints the line, with the cause `npm ended on signal <SIGNAL>`, and is recorded.) A failure that is already on record still stands, whether another amicus recorded it or it is an older one from the last 24 hours.

- The wait for another amicus ran out: `another amicus was still preparing <folder> when this preparation's 300 s ran out`, also when the folder already looks prepared but that amicus still holds it. That amicus records its own outcome (`src/utils/engine-prepare-lock.js :: takeLock`).
- The time ran out before this amicus ran npm on a folder: `the preparation did not finish within 300 s`. No npm ran there, so nothing shows that npm cannot prepare it (`src/utils/engine-prepare.js :: prepareFolder`).
- npm ran out of its time after this preparation had first spent part of its 300 s waiting for another amicus or preparing another folder: `npm did not finish within <N> s`. npm did not have the 300 s to itself, so this shows nothing either (`src/utils/engine-prepare.js :: prepareFolder`).
- A lock this amicus left behind earlier could not be removed: `the lock this amicus left behind for <folder> could not be removed (<lock file>: <error>)` (`src/utils/engine-prepare-lock.js :: takeFolderLock`).

**A preparation that stopped before it finished.** Just before npm starts in a folder, amicus writes a marker file into it, `.amicus-prepare-unfinished` (it records amicus's process id and the time). It means: npm started here and has not been seen to finish. Amicus removes it only after npm exits successfully and the folder is then prepared, the plugin's own files included (`src/utils/engine-prepare-marker.js`). An npm that is stopped (amicus interrupted, the MCP server shutting down, a Ctrl+C), that runs out of its time, that fails, or that another signal ends leaves the marker. Such an npm can leave a folder that the engine's own check counts as prepared (an older `package-lock.json` beside a partial `node_modules`), and the engine then does not install its plugin there itself. So a folder that holds the marker is not counted as prepared (with the one exception in the last point):

- The next preparation runs npm there again, unless the 24-hour back-off names that folder (`amicus doctor --fix` does at once), and the marker goes when that npm succeeds.
- Inside the 24 hours after a recorded failure, a run does not try again in a folder the record names (any other folder is still prepared). When the folder passes the engine's own check, the run says so with the `is not finished` line above, which names the folder and `amicus doctor --fix`. `amicus doctor --fix` tries again at once.
- When a later complete install, amicus's own included, has finished in the folder, so that the folder passes the engine's own check, holds the plugin's own `node_modules/@opencode-ai/plugin/package.json`, and its `package-lock.json` is newer than the marker, amicus ignores the marker: the folder counts as prepared. Newer means strictly newer: equal times (a file system that keeps coarse times) still count as unfinished, so npm runs again rather than trust an install amicus cannot date. The marker stays in the folder until amicus's next successful npm there.

**Check or retry.**

- `amicus doctor` has an "Engine prepared" row. It is `warn` when a folder amicus can write is unprepared, with the last failure and the hint to run `amicus doctor --fix`; a folder another amicus is installing into right now reads `not prepared: <folder> (another amicus is preparing it now)`, and a folder an earlier preparation left unfinished (it holds the marker and no later install has finished there) reads `not prepared: <folder> (an earlier preparation stopped before it finished)`, each followed by the last failure when one is on record. A folder amicus cannot write is never a warning: the row is `ok` and says `skipped: amicus cannot write <folder> (the engine skips it too)`. Plain `amicus doctor` creates no folder: one that does not exist yet counts as a folder amicus can write (so unprepared) unless a file stands in its path.
- `amicus doctor --fix` prepares at once, even inside the 24 hours, and prints the lines above while it does.
- `amicus init` has an `engine` step: `already prepared`, `prepared in <N> s`, `turned off` or `failed: <cause>`. When a folder was skipped because amicus cannot write it, the step names it in the doctor row's words: in place of `already prepared`, or after `prepared in <N> s`. Within 24 hours of a failure it does not retry the folders the record names, prepares any other folder that needs it, and reports `failed: <cause>` while a folder the record names is still not prepared. It never changes whether `init` succeeded.

**Turn it off.** `AMICUS_ENGINE_PREPARE=0` turns all of it off: nothing is checked, written or printed, and the engine installs the package itself on its first request. The one exception is a folder an earlier preparation left unfinished that already passes the engine's own check (see "A preparation that stopped before it finished" above): the engine skips its install there, so finish that folder with `amicus doctor --fix` before turning preparation off (with it off, `--fix` prepares nothing). See [Configuration](./configuration.md).

**Under MCP.** The MCP server prepares in the background when it starts. No tool call waits for it: while the engine is not prepared, `amicus_start` uses its child-process route, which returns at once, and that child waits for the install. `amicus_status` and `amicus_wait` show `enginePreparation` while it runs, and every tool result carries `Notice: amicus is preparing its engine (one time); runs started now begin when it finishes.`. After a failure the failed line shows only while some engine folder amicus can write is still unprepared, by the same rule as above: a folder another amicus is still installing into, or one an earlier preparation left unfinished (it holds the marker and no later install has finished there), keeps it. It goes once every such folder is prepared (the engine installed its plugin itself, or a later preparation did). A child that prepares by itself, because the folder was emptied after the server started, shows it only in its `debug.log`.

**A trusted project.** Preparation covers the engine's own folders only. A trusted project's `.opencode/` directory (see [Project-level engine configuration](./configuration.md#project-level-engine-configuration)) is still installed into by the engine itself, on the first start that loads it.

---

## Auth / 401 Errors

**Symptom:** `401 Unauthorized`, `invalid_api_key`, or `OPENROUTER_API_KEY is not set`.

**Key resolution order** (highest priority first, implemented in `src/utils/env-loader.js`):
1. `process.env` — environment variables already set in the shell at launch. Never overwritten.
2. `~/.config/amicus/.env` — keys saved via `amicus setup`. The legacy `~/.config/sidecar/.env` fallback was removed in v2.0.0 — see [docs/SHIMS.md](./SHIMS.md). If you're migrating a pre-rebrand install directly to v2.0.0, copy the file over by hand.
3. `~/.local/share/opencode/auth.json` — OpenCode SDK credential store (lowest priority; Amicus only reads, never writes here).

**Diagnostic steps:**
- `amicus setup` — re-enters the wizard and writes the key to `~/.config/amicus/.env`.
- Check the model prefix matches the key: `openrouter/…` requires `OPENROUTER_API_KEY`; `google/…` requires `GOOGLE_GENERATIVE_AI_API_KEY`; `openai/…` requires `OPENAI_API_KEY`; `anthropic/…` requires `ANTHROPIC_API_KEY`.
- `LOG_LEVEL=debug amicus start …` will log which source each key was loaded from.
- Under MCP, a key you replace in `~/.config/amicus/.env` is used from the next tool call, without a restart (#374). If the old key is still used, the MCP server most likely got it from its own environment (the `env` block of the MCP client's configuration, for example): change it there and restart the server. See [Changing a key while the MCP server runs](./configuration.md#changing-a-key-while-the-mcp-server-runs).

---

## Every Direct Anthropic Model Fails with `"Not Found"`

**Symptom:** Any model on the `anthropic/…` **direct** route — `haiku`, `sonnet`, `claude`, `opus`,
or an explicit `anthropic/claude-…` id — errors with exactly `Not Found` after ~2 s, with **zero
tokens** and no cost. The same model reached through OpenRouter
(`openrouter/anthropic/claude-haiku-4.5`) works normally. `amicus models --check` reports the alias
as valid, and `amicus doctor` reports the Anthropic key as valid, because both of those talk to
`api.anthropic.com` themselves rather than through the engine.

In a council this is worse than a plain failure: **a dead seat does not stop a run, it shrinks
one.** The council degrades around the missing model — the chair silently falls back, the bench
collapses from 3 seats to 2, and every finding comes back `confidence: "thin"` because it only ever
had one peer corroborator. Nothing in `verdict.json` records that the roster changed.

**Cause:** an `ANTHROPIC_BASE_URL` environment variable in **host-form** — missing the `/v1` path
segment. That's the Anthropic-SDK convention (the SDK appends `/v1` itself), not OpenCode's — its
provider layer treats the value as the already-complete prefix and appends only `/messages`, so
`https://api.anthropic.com` (no `/v1`) posts to `https://api.anthropic.com/messages` instead of
`https://api.anthropic.com/v1/messages`. That URL returns HTTP **404 with an empty body**, so the AI
SDK has no error payload to report and surfaces the bare HTTP status text — `Not Found`. Some hosts
set this variable for you: notably, a shell spawned by Claude Code inherits
`ANTHROPIC_BASE_URL=https://api.anthropic.com` (no `/v1`) from the host process. The model id, the
alias, and the API key are never the problem; only the URL is wrong.

**Since v4.6.2, this self-heals by default.** Amicus classifies `ANTHROPIC_BASE_URL` on every
engine start; when it's host-form, it carries a normalized `<value>/v1` into the engine as a
provider-config override (no env var is rewritten) and prints one
`Notice: ANTHROPIC_BASE_URL is host-form (…); passing …/v1 to the engine …` line to stderr, once per
process. `amicus doctor` also gained an `anthropic-base-url` row that always prints the exact value
it sees and how it's being treated. So on a current install, this failure should be rare — if
you're seeing it anyway, it's one of:
- **`AMICUS_BASE_URL_NORMALIZE=0` is set**, the deliberate escape hatch — it disables the fix
  entirely. Easy to hit by accident if you set it while chasing something unrelated.
- **`ANTHROPIC_BASE_URL` carries a nonstandard path** — anything other than blank/`/` (host-form)
  or an already-correct `/v1` — which amicus passes through untouched rather than guessing (an
  exotic proxy serving `/messages` at a custom root stays possible).
- You're running a **pre-v4.6.2** amicus, where none of the above exists yet.

**Confirm it in one command** (no key needed for the first three lines):

```bash
amicus doctor                        # anthropic-base-url row: the value seen + how it's treated
echo "$ANTHROPIC_BASE_URL"           # host-form (no /v1 suffix) is the underlying condition
echo "$AMICUS_BASE_URL_NORMALIZE"    # "0" here is what disables the automatic fix
amicus start --model haiku --prompt hi --no-ui   # should complete; stderr shows the Notice line
                                                  # the first time normalization actually fires
```

**Fix** — pick one:
- Unset `AMICUS_BASE_URL_NORMALIZE` (or set it to anything other than `0`) to restore the default
  self-heal.
- Still failing with normalization on? Add the missing segment yourself:
  `export ANTHROPIC_BASE_URL=https://api.anthropic.com/v1` (PowerShell:
  `$env:ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1'`), or unset the variable entirely:
  `unset ANTHROPIC_BASE_URL` (PowerShell: `Remove-Item Env:\ANTHROPIC_BASE_URL`).
- Or route Anthropic models through OpenRouter for the run: `--gateway openrouter`.

Any of these gets `amicus start --model haiku …` completing normally again. **Before spending
money on a council, run one throwaway `amicus start` against each configured seat** — a
`Not Found` there costs nothing, whereas discovering it mid-council costs a degraded verdict.

---

## `Model 'X' is unverified against the direct catalog; attempting anyway`

**Symptom:** a launch-time notice on stderr naming a model that really does exist, e.g.
`Model 'deepseek/deepseek-v4-pro' is unverified against the direct catalog; attempting anyway.`
The run proceeds and may even succeed, so the notice is easy to scroll past.

**Cause:** the notice is not a claim that the model is wrong — it means amicus **could not check**.
`classifyModel()` is tri-state: `valid` / `invalid` / `unknown`, and `unknown` never blocks a
launch. It returns `unknown` when the cached catalog holds **no rows at all** for that vendor's
direct namespace, which happens when the direct fetch for that provider failed — most often because
the key amicus has stored for it is stale, truncated, or simply a different key from the one the
engine uses.

That split is the trap. Amicus resolves keys in the order listed under
[Auth / 401 Errors](#auth--401-errors), and the OpenCode engine keeps its own credential store in
`~/.local/share/opencode/auth.json`. If `~/.config/amicus/.env` holds a **bad** key for a provider
while `auth.json` holds a **good** one, amicus's catalog fetch 401s (→ empty namespace → the
notice) while the engine still runs the model successfully with the other key. You get a permanent
warning about a model that works, and no warning at all that one of your two stored keys is dead.

**Diagnose:**
```bash
amicus key                 # lists configured providers
amicus models --refresh    # re-fetches every keyed provider; watch for a provider that stays empty
amicus models --check      # audits every pinned alias route against the catalog
```
Then check the provider's own listing endpoint with the stored key (DeepSeek:
`GET https://api.deepseek.com/models`; Anthropic: `GET https://api.anthropic.com/v1/models`).
A `401` identifies the bad key.

**Fix:** re-save the working key so both stores agree — `amicus key <provider> <apikey>` (or
`amicus setup`) — then `amicus models --refresh`. The notice disappears once the vendor's direct
namespace has live rows again.

**If the model genuinely is retired,** the notice is the only warning you get before the launch
attempt: verify against the vendor's catalog and update the model id or drop the seat.

---

## OpenRouter 402 / "Payment Required" on First Call

**Symptom:** `amicus setup` and `amicus key openrouter <key>` both report the key as valid, but the first council review / `start` / `fanout` call against an OpenRouter model fails with `402 Payment Required`. (The `amicus council` subcommand itself is deterministic math and never calls a model, so it can't trigger this.)

**Cause:** Key save only checks that the key **authenticates** (`validateApiKey` — a `GET` against `openrouter.ai/api/v1/key`, which succeeds for any real key regardless of balance and answers 401 to a fake one). It does not check credit; a zero-credit or free-tier-only key saves cleanly and only fails later, on the first paid-model call. `amicus doctor` DOES probe credit (the "OpenRouter credit" check, non-blocking) and the interactive `amicus setup` wizard prints a warning at the end if it detects zero credit or free-tier — but neither runs automatically after `amicus key`.

**Fix:**
- Run `amicus doctor` to confirm: it reports `openrouter-credit` as `warn` with the remaining-balance message if the key is zero-credit or free-tier-only.
- Add credit at [openrouter.ai/credits](https://openrouter.ai/credits), **or**
- Build a zero-cost council instead: `amicus setup` → option 2 (Free OpenRouter council) detects live `:free`-suffixed models and saves them as `councils.free`; then run `amicus fanout --council free …` (or let the `second-opinion` skill pick it up automatically).

---

## Session Not Found

**Symptom:** `Session <id> not found`, `Error: no recent session`.

**Causes and fixes:**
- **Explicit ID mismatch:** Run `amicus list` to see available sessions, then pass `--session-id <id>` explicitly.
- **Wrong project directory:** Amicus looks for sessions under `<project>/.claude/amicus_sessions/`. If you run from a different cwd, the session won't be found. Pass `--project <path>` to override.
- **Pre-rebrand sessions:** Sessions created before the Amicus rebrand live under `.claude/sidecar_sessions/`. The dual-read shim that used to resolve those automatically was removed in v2.0.0 — Amicus now only reads `.claude/amicus_sessions/`. Rename the directory to make old sessions visible again. See [docs/SHIMS.md](./SHIMS.md).

---

## Where the Engine Keeps Its Sessions

Every engine Amicus starts keeps its sessions in its own database file, `amicus.db`, in the engine's data folder: `$XDG_DATA_HOME/opencode/` when that variable is set, otherwise `~/.local/share/opencode/` (Windows included). The one exception is the engine an interactive resume starts for a session made before this change (below). Before this change they shared `opencode.db`, in the same folder, with every other OpenCode on the machine, your own included. OpenCode 2 converts that shared file to its own format in place, and a 1.x engine, the one Amicus runs, then fails on it. With its own file, Amicus keeps working when you install OpenCode 2 (measured with a stand-in for a file the engine cannot open: `scripts/probe-engine-db.js`).

- **What is still shared:** the engine's `log/` folder, tool output and snapshots, and `auth.json`, all in that same data folder.
- **`amicus doctor`** shows the database's path (the `Engine database` row) and flags that file (an error, since no run can start) or the shared one (a warning) when it is not a SQLite database. It reads the file's header only: a file OpenCode 2 has converted is still SQLite, so it reads as fine.
- **OpenCode 2 `permissions` in your OpenCode config** stops the engine, and `amicus doctor` names the file (the `OpenCode config` row). In the global config folder (`config.json`, `opencode.json`, `opencode.jsonc`) the engine does not start; in `~/.opencode`, `OPENCODE_CONFIG_DIR`, an `OPENCODE_CONFIG` file or a [trusted project's](./configuration.md) config (up to the repository root) it starts and then fails to create a session. An untrusted project's config is ignored: `doctor` names those files without reading them. A config file in any of those places that is not valid JSON (one holding only a comment or blank space included; an empty file is fine) stops runs the same way, and the row reports it as an error. `amicus doctor --cwd <path>` checks another project. Rewrite the rules as 1.x `permission` rules.
- **An `OPENCODE_DB` you set yourself** keeps applying to your own OpenCode. Amicus overrides it only for the engines it starts.
- **Sessions made before the change:** `amicus continue` and a headless `amicus resume` rebuild the conversation from Amicus's own session files, so they work as before. An interactive `amicus resume` reconnects to the engine's own session, so for a session made before the change Amicus starts that one engine on the shared file, where the session is: `opencode.db` in the data folder above, or the file your `OPENCODE_DB` names when you resume (Amicus records no older value, as before this change; if you have changed `OPENCODE_DB` since the session was made, set it back to resume interactively). A session with an engine session to reconnect to records the file that engine session is in (`engineDb` in its `metadata.json`), fan-out and council legs included; one with an engine session and no such record was made on the shared file. A session `amicus continue` makes keeps no engine session to reconnect to, as before, so it has no record and needs none.
- **An old session's interactive resume fails with "Failed to start server" and a database error** (for example "file is not a database"): the engine failed on the shared file that session lives in. OpenCode 2, for one, converts that file in place into a form the 1.x engine Amicus runs may not read, and then the engine's copy of the session is out of reach. Amicus's own copy is not: `amicus continue <id> --prompt "<your next message>"` starts a new session from it, and `amicus resume <id> --no-ui` resumes headless from it. A start failure that is not about the database file (a missing engine, a rejected config) is reported as it is.
- **An older Amicus copy, such as an MCP server's npx copy that has not updated yet, cannot resume interactively a session this version made:** it does not read `engineDb`, so it opens the shared file, where that session is not. Keep the copies on the same version: `amicus doctor` warns when the MCP server's npx copy runs a different engine version from your global install, which an older copy from before this change does.
- **Your own OpenCode's sessions** no longer appear in the engine view an interactive Amicus session opens, and Amicus's sessions no longer appear in your OpenCode.

---

## No Conversation History Found

**Symptom:** `No conversation history found` or empty context injected into the Amicus run.

**Cause:** Amicus reads Claude Code's session JSONL files from `~/.claude/projects/<encoded-path>/`. The project path is encoded by replacing `/`, `\`, `:`, and `_` with `-` (implemented in `src/session.js` `encodeProjectPath()`).

**Common encoding gotchas:**
- On Windows, `C:\Users\alice\myproject` encodes to `C--Users-alice-myproject` (the drive-letter colon becomes a dash, backslashes become dashes).
- Underscores in the path also become dashes, which can make two different paths collide.

**Diagnostic steps:**
- Run `ls ~/.claude/projects/` (or `dir` on Windows) to see what encoded directories exist.
- Compare the encoded name to `encodeProjectPath(process.cwd())` output: `node -e "console.log(require('./src/session').encodeProjectPath(process.cwd()))"` from the project root.
- If the directory is missing, Claude Code may not have run in that project yet — open a Claude Code session first.

---

## Headless Run Never Finishes / Timeout

**Symptom:** `amicus start --no-ui` hangs or exits with `timedOut: true`.

**Primary knob:** `--timeout <minutes>` (default 15). Example: `--timeout 30`.

**Poller tuning** (env vars, all in `src/headless.js`):

| Variable | Default | Effect |
|----------|---------|--------|
| `AMICUS_POLL_INTERVAL_MS` | `2000` | Poll cadence in ms |
| `AMICUS_STABLE_FINISHED_POLLS` | `2` | Polls to wait after `time.completed` is set |
| `AMICUS_STABLE_IDLE_POLLS` | `30` | Polls to wait when no `time.completed` signal (~60 s) |
| `AMICUS_POLL_CALL_TIMEOUT_MS` | `30000` | Per `getMessages` call timeout |
| `AMICUS_MAX_CONSECUTIVE_POLL_FAILURES` | `15` | Bail out after N consecutive poll errors (~30 s) |

For full headless configuration, see [docs/configuration.md](./configuration.md).

---

## A Seat Answered Only in Its Reasoning Channel

**Symptom:** a run artifact opens in the first person (`Let me carefully analyze this PR diff…`), reads as deliberation rather than a review and carries no fenced block — often enormous, and often ending mid-thought. **On 4.13.0 and earlier** that artifact is a Stage-1 `review-<seat>.md`. **Since #257** no Stage-1 review file is written for such a leg at all — `materializeReviews` skips it — and the seat is announced instead with `… with no usable output — it answered only in its reasoning channel (40332 reasoning / 1 output tokens, finish 'stop'), which is not a review` — and where the provider reported no token usage for that leg the parenthetical reads `(token usage not reported)` instead of the counts, never a fabricated `(0 reasoning / 0 output tokens)`: a usage record with no positive count at all is an absence of observation, not two reported zeros. The same rule governs the `OUTPUT_LENGTH` reason (`… and no answer text arrived — token usage not reported; outputBudget …` where it would have said `arrived — 32000 reasoning / 0 output tokens;`) and the `output-truncated` `Note:` (`(finish 'length') — token usage not reported` in place of ` after <r> reasoning / <o> output tokens`); a reported zero beside a positive count is still a reported zero, and a leg on which no message showed a positive token count (the provider reported nothing, or the engine left its all-zero placeholder) records `usage.tokens: null` in its leg document and its spend-ledger row, never a row of zeros (`pricing.js :: sumPerMessageUsage`). Its reasoning still lives in the leg's session `summary.md` and in that leg's `summary` inside the wave's `wave.json`, and no `judge-<seat>.md` opens this way either — none is written from a promoted leg, and when its relaunch answers with real text that text is the judge file. A `--debate` round writes no `rebuttal-<seat>.md` or `revote-<seat>.md` for a promoted defence or re-vote at all — `materializeDebate` skips it as `materializeReviews` does — so a missing rebuttal file beside a `rebuttal`/`revote` row in `runStats` carrying `promoted: true` and `conformance: 'unstructured'` is that seat answering in its reasoning channel, not a materializer fault; what it said is in the leg's session `summary.md` and in `wave.json`. On a solo `amicus start`, `amicus continue` or `amicus resume` the same shape still prints as the answer on stdout, and one line follows it on stderr: `Note: the text shown is the model's reasoning — it answered only in its reasoning channel (40332 reasoning / 1 output tokens, finish 'stop').` — `(token usage not reported)` in place of the counts when the provider reported none. A `--json` run prints no note; its document carries `promoted: true`. Over MCP, `amicus_read` in `summary` mode carries the same line inside its fenced text, after the model header. `amicus fanout`, `amicus fanout --retry-failed` and `amicus read <waveId>` print the same line inside that leg's own section, right after its text; a wave's `--json` carries `promoted: true` on the leg.

**Cause:** the engine's last assistant message carried a reasoning part and **no text part**. The conversation mirror promotes that reasoning into the leg's output so a solo session still has an answer to show — a designed behaviour, not a failure — and the leg completes normally, with a finish other than `'length'` (typically `'stop'`, sometimes absent), `status: complete` and no error. What the leg holds is the model's deliberation, not its answer. Until #257 a council adjudicated that deliberation as the seat's review. The measured case is PR #254 round 1: a retry leg with 40,332 reasoning tokens and 1 output token produced a `review-qwen.md` with 0 fenced blocks, which the Stage-2 bundle then embedded: `bundle-stage2.md` was 179,289 chars, of which that one review's section was ≈ 164,700 — 92 % of the whole bundle. Three of the four judges died on it.

**Confirm:** the leg's `metadata.json` says `promoted: true`, and so does its leg entry in the wave's `wave.json` (a council run's `run.json` has no leg entries at all, so there the fact lives in the announcement prose, in each Stage-1 dead-leg record's `data.promoted` — `{ reasoning, output, finish }`; the Stage-2 `judge-reasoning-only` note carries `reasoningTokens`/`outputTokens` instead — and, for a lost critic, in `verdict.json`'s `seatLoss.reason`). The key is emit-when-true: a leg that delivered real answer text carries no `promoted` key at all. Those counts are `null` — and the prose reads `token usage not reported` — when the provider reported no usage; they are never floored to `0`. **For a Stage-2 judge, read `promoted` together with `rescued`:** a judge row is attributed to its original `-s2` leg, so a judge that answered only in its reasoning channel and was then rescued by its relaunch carries `promoted: true` *and* `rescued: true` in `verdict.json`'s (and `tally.json`'s) `runStats` — it delivered an adjudication, and only the missing `rescued` marks a judge that delivered nothing. The relaunch itself is a separate row, `role: 'relaunch'`; the matching `judge-reasoning-only` note's `data` names `relaunchWaveId` (the `-q<N>` that was asked) and `usedWaveId` (the ask whose text was adjudicated).

**What to expect (since 4.14.0, #257):** Stage 1 no longer materializes such a leg as a review, so the seat enters the same once-only retry an empty leg gets. If the retry comes back with a real review, a `Recovered:` line names the first attempt's cause and nothing else changes. If the retry answers the same way, the seat is lost: its dead-seat row keeps the leg's true `status: complete` and carries `promoted: true`, the census's `reviewed` count excludes it ("3 of 4 seats reviewed"), a `Notice:` records it, the run exits 2, and `seatLoss` records it too when `--critic` was requested (`deriveSeatLoss` returns null without one, so a CI verdict never carries the key). A Stage-2 judge's retry is a relaunch: the judge is never used as it stands — its first `-q<N>` attempt re-asks the original bundle; a relaunch that answers with real but unparseable text gets the one remaining repair; a relaunch that answers in its reasoning channel again (or dies) stands the judge down. Either way a `Note:` on the `judge-reasoning-only` channel says which (its `why` names the relaunch's outcome) and records that the deliberation itself was read by nobody. Read the ENDING, not just the fact: the `why` distinguishes a relaunch whose answer never parsed from one whose repair refused to write an answer at all. When the relaunch answered for real, its text did not parse, and its one repair then answered in ITS reasoning channel, the stand-down state is `relaunch-repair-promoted` and the cause reads `relaunched once with the original briefing, and the relaunch's answer did not parse and its repair answered in its reasoning channel`, with `data.repairPromotedAttempt: 2` (#257 R-X49) — a model that cannot follow the JSON schema and a model that produced no answer text block at all need different fixes, so they no longer share a sentence. When the repair's own answer was real and merely unparseable, the state stays `relaunch-unparseable`, the cause reads `relaunched once with the original briefing, and the relaunch's answer did not parse after its one repair`, and no `repairPromotedAttempt` is on the record — its absence is the discriminator from the other side. When that leaves fewer than two usable judges, the thin-cross-review reason says `<n> answered only in the reasoning channel and was not rescued`. The same channel also announces the other way round: a judge whose own answer was real but unparseable and whose `-q<N>` repair comes back in the reasoning channel gets a `Note:` whose `what` names the repair (`judge <alias>'s repair answered in its reasoning channel`) and whose `data.repairPromotedAttempt` is the attempt that did it. Every other reader stands the leg down too, each on its own existing not-ok path. A promoted Stage-1 `-p<N>` repair solo is a failed repair attempt inside the existing bound — the attempt itself is silent at run time, like every failed repair attempt, with its `role: 'repair'` row carrying `promoted: true`, and when the seat's last repair fails too its `findings-lost` `Notice:` names every attempt, this one as `ended 'complete' and answered only in its reasoning channel` (see [A Seat's Findings Did Not Reach the Tally](#a-seats-findings-did-not-reach-the-tally)); a promoted Stage-2 `-q<N>` repair is a failed attempt too, and when the judge then ends unusable it is announced (the `judge-reasoning-only` `Note:` worded for the repair, above). Read the ROLE when you are telling those rows apart: a promoted judge's attempt-1 `-q<N>` is a relaunch, so its row is `role: 'relaunch'` and not `role: 'repair'` — only attempt 2 (the one repair of a relaunch's real text) and an ordinary judge's single repair are `repair` rows. `relaunch` rows never join the model-keyed ledger row, are suffixed `(relaunch)` in `council report`'s cost table, and are filtered out of the Workspace seats panel exactly as `repair` rows are. A promoted chair leg is no synthesis, so the chair walk retries and falls back exactly as for a chair with no output: `run.json`'s `chairAttempts[]` shows that attempt as `outcome: 'no-output'` with `reason` `answered only in its reasoning channel (…); no synthesis to read` — the walk continued past it, and if the whole walk gives up the `chair-failed` `why` prints that reason per attempt (`ch1 <model>: <reason>`). The chair's own ch4 verdict-line repair is gated the same way, so a promoted ch4 leg supplies no `VERDICT:` line and `chair-failed` reports `the chair ran but its output carried no parseable VERDICT: line` instead. A promoted debate defence or re-vote is unparseable rather than applied: a defence's bundled findings keep their originals (`action: 'no-response'` in `debate.json`), a re-vote leaves the judge's provisional verdict standing, the one bounded repair runs as for any unparseable defence, which for a promoted leg is a relaunch with the original briefing (its reasoning is never fed back to be corrected), and the promoted leg's own row — `rebuttal`/`revote`, or `superseded` when the repair came back with a leg of its own — carries `promoted: true` with `conformance: 'unstructured'`. The reverse case is the one to know about when a rebuttal file *is* written but did not parse: a defence or re-vote that answered with REAL but unparseable text and whose one repair came back promoted keeps its wave-1 text as the kept leg (its artifact written as before), and the promoted repair is a `repair` row carrying `promoted: true` rather than a `superseded` row over it. The round's `debate-degraded` `Note:` then names whose it was, appended to `one or more defense or re-vote legs died or returned unstructured output`: `; <alias>'s repair answered only in its reasoning channel` for one, `; the repairs of <a> and <b> answered only in their reasoning channels` for several — or, when the retry was of a *promoted* defence or re-vote and is therefore a relaunch, `; <alias>'s relaunch answered only in its reasoning channel again` and `; the relaunches of <a> and <b> answered only in their reasoning channels again`. That clause names a promoted retry whichever branch its leg took (#257 R-X48): a promoted defence or re-vote whose relaunch came back promoted **and complete** supersedes its first leg, so it leaves no retry row at all, and it is named anyway — the note is built from an explicit `promotedRetry` marker minted at the retry, never derived from the rows. So do not read the absence of a `repair` row as "no promoted retry this round"; read the clause. The four forms above and every row are unchanged.

**Fix:** for a one-off there is nothing to do — the retry is the fix, and it is automatic. For a seat that does it repeatedly, the lever is the seat, not a timeout: the leg finished promptly and successfully, so neither `--timeout` nor `AMICUS_NO_OUTPUT_BACKSTOP_MS` can help. Re-seat the model, or, on a solo or fanout leg, lower `--thinking` (it reaches the engine since #218 PR 4) — a council seat has no effort knob (filed). `amicus doctor`'s `seat-promotion` row warns before the next council when an alias had a seat lost this way in 2 of its last 3 council runs; it cannot fire until two council runs have been recorded by 4.17.0 or later, nor where the config directory starts empty on every run, as in amicus's own council-review workflow (a CI job that keeps its config directory between runs has the history and can fire it). Do not confuse this with `OUTPUT_LENGTH`: a leg that stopped at the max_tokens reservation carries `finish: 'length'` and dies as that death, unchanged (see the `OUTPUT_LENGTH` section below); a promoted leg carries a finish other than `'length'` (typically `'stop'`, sometimes absent) and is never announced as `OUTPUT_LENGTH`. Nor with a leg whose provider reported an error at or after its reasoning: that one ends `error` with the provider's text and carries no `promoted` key (#372; see [A Leg Completed but the Engine Reported an Error After Its Text](#a-leg-completed-but-the-engine-reported-an-error-after-its-text)).

---

## A Seat's Findings Did Not Reach the Tally

**Symptom:** a council run exits 2 and prints `Notice: seat <seat>'s findings did not reach the tally — its review's findings block did not validate (NO_FENCED_BLOCK) and both findings repairs failed: <run>-p1 ended …; <run>-p2 ended …. its review was read by the judges and the chair, but none of its findings were tallied: the tiers and the verdict rest on the other seats' findings; the seat still counts as reviewed, and the run will exit degraded (2).` At the end of the run, the summary line adds `N of M seats' findings did not reach the tally (<seats>)`. The report's **What was lost** carries the same record (channel `findings-lost`).

**Cause:** the seat's Stage-1 review came back without a valid findings block, and the up-to-two findings repairs (`-p<N>` solos) either failed — each attempt's outcome is in the `why`, a provider's error bounded to one line — or were skipped because `--max-cost` had no room (`its findings repair was skipped: --max-cost had no room`). The seat's prose still reached the judges and the chair; only its findings are missing. If the seat had been healed by a retry earlier in the run, the note says so, because the earlier `Recovered: … nothing was lost` line no longer holds; for a seat healed at a doubled output budget it says where its repairs ran: normally at that doubled budget on a verified engine of their own (`its review was retried and its repairs ran with 64000 output tokens requested, on an engine started at that budget`), or, when that engine did not start or could not be verified, on the run's own engine (`… its repairs ran on the run's own engine, started at 32000, because the repair engine at 64000 did not start: …`); `and no findings repair ran` when none launched. All are budgets requested, which the engine may clamp. A repair whose estimate at the doubled budget did not fit `--max-cost` was launched once more on the run's own engine (a `Note:` says so, and the clause reads `… ran on the run's own engine, started at 32000, because --max-cost had no room for its estimate at 64000`). A repair the pre-launch estimate refused reads `<run>-p<N> was refused before launch: --max-cost had no room for its estimate`. Only the attempt that was refused at the doubled budget and then again at the run's own adds `, at 64000 output tokens or at the run's own budget`; a later attempt of the same seat, launched straight at the run's budget and refused there, reads the plain text. That case is the likeliest one since #309: a review healed at double the budget is often itself cut. Before #309 this outcome was silent and exited 0.

**Confirm:** `run.json` and `verdict.json` `degrades[]` carry a `findings-lost` record whose `data` names the seat, the repair wave ids (`repairWaveIds`), each repair's `status` and raw `reason` (`repairs[]`; `refused: 'max-cost'` on one the pre-launch estimate refused), and `skipped: 'max-cost'` when the cost ceiling stopped or refused a repair. For a seat healed at a doubled budget, `outputBudget` is the retry's budget and `repairOutputBudget` the budget its repairs ran at (absent when none ran, or when its repairs ran at different budgets: then each `repairs[]` entry carries its own `outputBudget`, and `costFallback: true` on one that ran at the run's own budget because the doubled estimate did not fit); `repairEngineRefused` (`engine-failed`, `engine-unverified`, or `no-engine` when no repair engine was available) and `repairEngineDetail` (absent for `no-engine`) say why they fell back to the run's own engine. The seat's `runStats` row has `conformance: 'unstructured'` and its `repair` rows carry each attempt. `seatsReviewed` still counts the seat in `reviewed`, and `seatLoss` does not name it: it is not a lost seat.

**Fix:** follow the note's `Try:` when it has one — the output-budget lever when a repair died `OUTPUT_LENGTH`, `raise --max-cost` when a repair was skipped or refused before launch. Otherwise the model did not follow the findings format; re-run, or seat a model that does.

---

## A Leg Completed but the Engine Reported an Error After Its Text

**Symptom:** a solo run prints its answer, then on stderr `Note: the engine reported an error after this leg's text was produced: <the error>`. In `amicus fanout` (and `amicus read <waveId>`) the same line follows that leg's text inside its section. A council prints `Notice: seat <name>'s leg got an error from the engine after its text was produced — <the error>. its text was kept as it arrived; the seat still counts as reviewed.` at the end of the run (a judge, chair or debate leg reads `the <role> leg for <name> …` and does not claim a seat count; for a superseded or chair-attempt leg, or a judge, repair, relaunch or re-vote leg none of whose asks parsed, the closing clause reads `the run did not use its text, which stays in the leg's own record`), lists the same row under **What was lost** in its report, and the Workspace cost panel marks that leg's status `· engine error after output`.

**Cause:** the provider refused or failed a request after the leg had already streamed usable text — measured with OpenRouter's `Key limit exceeded (monthly limit)` arriving on a later step of a leg. The leg keeps the status it would have had (usually `complete`) and its text. Before N-01 the error was dropped and the leg looked like a clean success. The field is set only when no text or reasoning followed the error: the error is on the leg's last message with text or reasoning, or on a later one. A leg whose only output was its reasoning is not this case (#372): with an error at or after that reasoning it ends `error`, the error is its reason, and it has no summary; the reasoning stays in the session's `conversation.jsonl`. If such a leg was aborted or timed out, it keeps that status and its text and carries `lateError`. In 4.23.2 and earlier it ended `complete` with the reasoning as its text. A leg that produced more text or reasoning after an error (text, error, more text included), or that was refused at the client boundary and then streamed text, records no `lateError`, exactly as before N-01; that error is then only in amicus's log line `Session error detected in assistant message`.

**Confirm:** the leg's `metadata.json` carries `lateError`, as do its `--json` run document and, for a fanout leg, its entry in `wave.json`. The text is redacted (a key identifier reads `<redacted>`) and collapsed to one line of at most 800 characters. An engine error whose message is blank reads as the error's name (for example `APIError`; no status code is added), or `Unknown model error` when it has no name; a message that is left empty once control characters are removed reads `(no message)`. The spend ledger records nothing new. Over MCP, `amicus_status` shows the field on the session and on each wave leg, `amicus_read` in `metadata` mode returns it, and `amicus_read` in `summary` mode carries the note inside its fenced text. Not covered yet: an interactive (GUI) session does not detect this case; human `amicus read <taskId>` and `amicus status` do not print the note; the CI sticky comment does not list it (it is in the uploaded `verdict.json`).

**Fix:** read the error. A key or credit limit (`Key limit exceeded`, `can only afford …`) is lifted at the provider. If the text above the note looks like it stops short, re-run the leg after the limit is lifted.

---

## Headless Leg Fails with `NO_OUTPUT_BACKSTOP`

**Symptom:** A headless leg (`amicus start --no-ui`, or one leg of a `fanout`/council run) fails with an error starting `NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in Ns — the AMICUS_NO_OUTPUT_BACKSTOP_MS window (0 disables)`. You may instead see `...in Ns — a caller-set window overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default` — this covers two different cases with the same wording: a Stage-1 retry (its window is the resolved `AMICUS_NO_OUTPUT_BACKSTOP_MS` value **doubled**, so a 300 s default reads `600s` on the retry) and the `amicus models --check --live` probe (`30s`, which the env var cannot touch — and which one `busy` answer can extend once to `60s`, #251 item 1; see below). Both are "caller-set" in the sense that the specific window wasn't read live from the env var at that call, but only the retry case is actually governed by it. A doubled number in `in Ns` is therefore no longer proof that you are reading a retry: since #251 item 1 a first attempt the engine reported `busy` for can also be extended once. What separates them is the **window phrase**, which is always present: `the AMICUS_NO_OUTPUT_BACKSTOP_MS window (0 disables)` is a first attempt on the env-resolved window, while `a caller-set window overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default` is a retry or the probe. An extension is named in the phrase itself, which then carries **both** numbers — `…in 912s — the AMICUS_NO_OUTPUT_BACKSTOP_MS window (0 disables) of 480s, extended once`, or `…in 60s — a caller-set window of 30s overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default, extended once` — so the figure in `in Ns` is never mistaken for the value your env var holds. The trailing ` — window extended once …` clause says the same thing a second way, adding when the first window ran out and what the session was doing.

**Cause:** The mechanism only knows that the deadline passed with no substantive activity — no output, reasoning, or tool calls — for the backstop window (300 s by default for an ordinary leg). It does **not** know *why*. Do not read this as "the endpoint is dead" or "the model isn't being served" — the message deliberately stops short of that claim, because at one of its two firing sites the backstop can win the race before the prompt send even resolves, so acceptance itself was never observed. Treat `NO_OUTPUT_BACKSTOP` as "silence past the deadline," not a diagnosis.

Four trailing clauses are the exceptions, and none is the mechanism's inference:

- ` — engine log: <excerpt>` (since v4.9) is the OpenCode engine's own ERROR line for this exact session, quoted verbatim from the engine's log. That clause is the engine speaking. "For this exact session" is strict: the line must name your session in one of the engine's own session fields (`session.id=`, `id=`, …), so a neighbouring session's failure is never quoted at you — and when nothing on disk meets that bar, the clause is simply absent rather than approximate.
- ` (engine skew: server <a> ≠ installed <b>)` (since v4.9) means the engine serving **this** run reported a different version than the `opencode-ai` sitting in the install that launched it — two facts, both published by the software itself, neither guessed. It names the server this leg actually talked to, as of this leg's most recent session: a skew seen on some other server in the same process, or one that was fixed part-way through, never rides along on a report it does not belong to. This is #133's own shape; see the Lesson below.

- ` (session: <status>)` (since v4.9.2) is the engine's answer to one short, bounded question asked at the moment of the kill: what does it think this session is doing? `busy` means it is still waiting on the provider; `idle` means it believes it is done having produced nothing (the #133 shape); `retry attempt N — <message>` means it is re-attempting and quotes the upstream reason. Those three are the engine speaking. ` (session: unknown — probe <arm>: <detail>)` is **amicus speaking about its own probe**, never about your session: `probe skipped` (nobody asked — no session id, no status reader, the probe window was set to 0, or, at the backstop's DECISION read, no leg time was left to spend on it — #251 item 1 bounds that read by the time remaining), `probe failed` (the read threw or timed out — the detail says which), `probe no-status` (the engine answered, but not with a status this leg can use — the detail says which: *an empty status* when the answer had nothing in it, *an unrenderable status type* when it named a `type` that is blank or not a string, *a status map with no entry for this session* when it answered about other sessions only). A probe that timed out on a loaded engine is **not** evidence that the session was dead, which is why none of those three ever renders as `idle` or `busy`. Until the `unknown` arm was added (#251 item 3), all four of those cases rendered as no clause at all — so the absence of a session clause in an older artifact means nothing in particular, and ten kills on PR #254 said nothing at all about the engine.
- ` — window extended once from 480s to 912s at 481s on session busy`, ` — not extended: the window is already at its clamp below the leg cap`, ` — not extended: the engine schedules its next attempt at <ISO instant>, past the extended window`, or ` — not extended: the extended window had already passed when the decision ran` (since 4.13.0, #251 item 1) says what the backstop DID with that answer: a `busy` or `retry` session gets one more window (doubled, clamped strictly below the leg `--timeout`), and this clause appears only when there was a decision to report — a kill on `idle`, on an engine arm this code does not know, or on a probe that could not answer carries no such clause at all, byte for byte the string 4.12.0 built. The last of the four is rare and means the leg got nothing: the poll that fired the backstop took so long that the extended deadline had already passed by the time the decision ran, so the extension was refused rather than granted-and-immediately-spent. The head of the message names the window **in force at the kill**, so after an extension it reads the extended number (`912s`, not `480s`) — and, since that number is not what `AMICUS_NO_OUTPUT_BACKSTOP_MS` holds, the window phrase beside it names the base (`… (0 disables) of 480s, extended once`). This clause then says when the first window ran out and what the session was doing at that moment. When the two window figures round to the same second — which the clamp itself can produce — both are printed in milliseconds instead (` — window extended once from 2800ms to 2850ms at 3s on session busy`), so an extension is never reported as `from 3s to 3s`; the elapsed figure stays in seconds. The leg's document carries the same fact as a `backstop` record — on the leg's `metadata.json`, and on its leg entry in the wave's `wave.json` (present only when the backstop fired); a council run's `run.json` has no leg entries at all and carries the death report only as text, inside `degrades[]`.

The first three clauses are independent — any can appear without the others, and the skew clause is **not** conditional on the log read succeeding. The fourth appears only when there was a decision to report. At the FIRST firing, `idle` or an unanswered probe kills at once and the report carries no fourth clause. After an extension, the kill's `(session: …)` clause is the status read at the SECOND firing — which may differ from the first — and the fourth clause says what the first firing saw (`… on session busy`). Everything before them is still only "silence past the deadline".

**Lesson from #133:** an earlier version of this message *did* guess a cause ("likely a listed-but-not-serving model or a dead endpoint"), and that guess sent 30 minutes of debugging at model ids and API keys on a real incident. The actual cause was an OpenCode engine version skew between the npx-cached copy and the global install — sitting in the engine's own log the whole time, at the exact timestamp of every dead session. **Both halves are now surfaced for you** (v4.9): the log line becomes the ` — engine log:` clause, and the skew itself is detected at session-create time — announced on stderr as `[amicus] engine version skew: …` (once per standing skew per server, not once per session) and repeated in the ` (engine skew: …)` clause above. The remedy is to make the two copies the same version — update whichever is behind (`npm i -g amicus`, or re-run the installer for the surface that failed). `amicus doctor` will **not** confirm this one: its engine check compares npx-cached copies against the global install and is structurally blind to the copy the running server loaded, so it can report clean while this notice is firing. One related line can also appear, once per process: `[amicus] server identity unavailable — skew attribution is process-wide; SDK shape may have changed`. It means amicus could not read which server a client is talking to, so skew records stop being kept per server and share one bucket — the skew detection still works, but a clause could in principle be attributed to the wrong server when a run talks to more than one. It is a report about amicus itself, not about your models; if you see it, the OpenCode SDK has probably changed shape and amicus needs an update. If neither clause is present, read the log yourself before chasing model/endpoint theories — see the fix below for where it lives.

**Confirm:** `amicus models --check` — audits your configured aliases against the live catalog and flags drift/staleness. A model that still resolves locally but has quietly been retired upstream is one possible explanation, but a static audit only compares against the catalog's *listing* — it can't tell you whether a still-listed model actually answers. For that, run `amicus models --check --live` on demand: it sends one tiny real request to every stored alias and reports `SERVED` / `SILENT` / `ERROR` per alias, where `SILENT` (`accepted-but-silent`) is this exact `NO_OUTPUT_BACKSTOP` failure, caught deliberately instead of by accident. It spends real money (one tiny leg per stored alias) — see [docs/usage.md § `amicus models`](./usage.md#amicus-models--the-model-catalog) for cost, scope, and exit-code details.

**Fix:** Read the ` — engine log: …` clause on the failure message first, if it has one — that is the engine's own account of this session (see #133 above). If it has none, look yourself: OpenCode writes its logs to `$XDG_DATA_HOME/opencode/log` when that variable is set, otherwise `~/.local/share/opencode/log` (that path holds on Windows too) — check **both** when `XDG_DATA_HOME` is set, since a leftover value can point at a directory the running engine never writes to (amicus searches all of them, newest file first, and answers from the most recently written line that both is an ERROR and names your session). Current engine builds write **one timestamped file per process** there, e.g. `2026-08-25T185532.log`; older ones append to a single `opencode.log` in the same directory, and both layouts turn up on real machines — so check the newest files by modification time, not one fixed filename. The session's `ses_…` id is the correlation key. Then check the alias's target (`amicus models --search <term>` to find the current id, then re-point the alias) — a stale alias is a common case, but not the only one. If the failing leg was a Stage-1 retry, or a first attempt the engine's `busy`/`retry` answer bought one extension (the trailing clause names it), `AMICUS_NO_OUTPUT_BACKSTOP_MS` **is** the lever — raising it raises all three windows at once, because the first attempt's window **is** the resolved value while the retry's window and the one extension are that value **doubled** (each clamped to 95 % of the leg `--timeout` when your `--timeout` is low enough to bind). Raise it when the report says the model was still working — `(session: busy)`, and most of all a kill that already carries ` — window extended once …`, where even the doubled window ran out; if that seat's retry then healed, the retry leg's `ttftMs` is the measurement of how much window the first attempt actually needed. Do not raise it for a kill on `(session: idle)` (the engine believes it is done, having produced nothing) or `(session: unknown — probe …)` (amicus could not ask) — neither is evidence that more time would have helped. On an ordinary first attempt that died at its plain window, no retry and no extension, raise it only if a model legitimately needs more than 300 s to produce its first token. The live probe's 30 s window — 60 s when one `busy` answer extends it — is the one case the env var genuinely cannot touch. See [docs/configuration.md § Headless Poller Tuning](./configuration.md#headless-poller-tuning).

---

## Headless Leg Fails with `OUTPUT_LENGTH`

**Symptom:** A headless leg (`amicus start --no-ui`, or one leg of a `fanout`/council run) ends `error` with a reason starting `OUTPUT_LENGTH: the provider stopped at the max_tokens reservation (finish 'length') and no answer text arrived — 32000 reasoning / 0 output tokens; outputBudget is unset — the engine's 32000 default reservation governs — raise outputBudget …`. The middle clause may instead read `and only reasoning was streamed, no answer text` — the provider showed its reasoning and nothing else. On a council run, a Stage-1 seat that dies this way is relaunched once, on one verified engine of its own, at **double** the output budget it ran at, never requested at the same budget, though the engine's own per-model ceiling can still clamp the doubled request (#309; see [When a seat runs out of room](./configuration.md#when-a-seat-runs-out-of-room)). If the retry heals, a `Recovered:` line says `... and was relaunched once at 64000 output tokens`; if the healed review then has no valid findings block and its findings repairs fail as well, a later `findings-lost` `Notice:` corrects that line and the run exits 2 (see [A Seat's Findings Did Not Reach the Tally](#a-seats-findings-did-not-reach-the-tally)). If the retry ran and died too, the seat is a lost seat like any other: `Notice: seat … did not review — the leg ended 'error': OUTPUT_LENGTH: … with no usable output; its once-only retry at 64000 output tokens also ended 'error': OUTPUT_LENGTH: … outputBudget is 64000 …`. The `at 64000 output tokens` clause (and the note's `data.outputBudget`) names the reservation whatever the retry died of — a provider credit refusal at the larger reservation names no budget of its own, so the clause is what says the retry asked for double. If the retry could not run, the seat is announced with the first reason and one of six endings: `; its retry at a larger output budget was skipped: the budget its first attempt ran at is not known`, `; its retry at a larger output budget was skipped: the budget in force is already at or above this model's output ceiling`, `; its retry at a larger output budget was skipped: this model's output ceiling is less than double the budget in force`, `; its retry at a larger output budget was skipped: --max-cost has no room left for it` (the run was already at its ceiling, or the pre-launch estimate, taken at the doubled budget, did not fit what was left; nothing was launched or billed, and a refused launch also prints the ordinary budget-refusal notice), `; its retry at a larger output budget was skipped: the retry's engine did not start`, or `; its retry at a larger output budget was skipped: the retry's engine could not be verified`. The retry runs on one engine of its own, verified like the run's own before any seat is launched on it; for the last two endings a separate `Notice: the retry at … output tokens did not run for seat …` quotes the engine's own error. 4.14.2 to 4.17.0 never retried such a seat, and 4.9.3 counted the promoted-thinking shape as a review.

**Cause:** The model spent its whole output reservation reasoning and never started the answer. Every clause is an observation, not a guess: `finish 'length'` is the engine's record of the provider's own stop reason; the two counts are the engine's token record for that message (on OpenAI-compatible routes reasoning and output are split; on the direct Anthropic route everything lands in `output` and reasoning reads 0 — the message still says `finish 'length'`); the budget clause is the value the engine serving the leg was started with — read once at spawn and carried on the server handle (`config.json` at that moment; a later edit does not change what the leg reserved); with no budget set it names the ambient `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` the engine was started with when there was one (a plain positive integer is honoured; anything else falls back to 32,000 — measured, D1/D2) and the engine's 32,000 default otherwise. That quoted value is bounded to 96 characters before it is interpolated (#257 R-X43, `utils/text-sanitize.js :: safeFragment` — a longer value is shown truncated with an ellipsis, and the raw bytes stay in `data.reason` and in the engine's own environment), while the plain-integer test that chooses the arm reads the RAW bytes the engine saw; `amicus doctor`'s `output-budget` row quotes it the same bounded way so the two agree. With every input bounded, the longest reason amicus can mint is a computable worst case: a measured 620 characters on the pinned rows and 660 over all legal inputs, leaving 140 under the 800-character prose cap. (The supremum was re-measured at council round 5: a token count must be a non-negative integer to be a report at all, #257 R-X50, so the widest LEGAL count is `Number.MAX_VALUE`'s 23-character exponential form — the round-4 figures of 627 and 173 came from a negative count that was never a report.) Note that the bound collapses whitespace, so a flag set to `' 64000 '` is quoted as `64000` while still taking the "not a plain positive integer" arm — the arm is the truth about the engine's fallback, not about the quote. A server handle amicus did not start carries no spawn value; then `config.json` is read when the death is named. The reservation is 32,000 by default (see [Output budget](./configuration.md#output-budget-outputbudget)). The likeliest driver is reasoning effort — OpenRouter applies a model's default effort when none is sent, and `--thinking` is not available on a council seat (on a solo or fanout leg it reaches the engine as its `variant` field since #218 PR 4) — so raising the budget gives the reasoning room, and the leg still bills for it.

**Confirm:** `finish: 'length'` is on the leg's `metadata.json` and on its row in `~/.config/amicus/spend-ledger.jsonl` (the `finish` field, present only when the engine recorded one), beside the token counts. In a council run it is on the leg's entry in the wave document (`wave.json`); the council `run.json` carries only the reason string. Such a leg has no summary when its only output was its reasoning (#372); the reasoning is in the session's `conversation.jsonl`.

**Fix:** Raise `outputBudget` in `config.json` (the reservation is `min(outputBudget, the model's ceiling)`; see the five bullets in [Output budget](./configuration.md#output-budget-outputbudget)), or seat a model whose default effort fits the reservation. A council retries such a Stage-1 seat once at double the budget (#309), never at the same budget: a same-budget retry delivered nothing on the record and billed the reservation a second time. The retry is skipped, and the seat's note says so, when the catalog knows the model's output ceiling and it is less than double the budget in force (the note ends `this model's output ceiling is less than double the budget in force`); a model whose ceiling the catalog does not know (no catalog entry, or any CI runner, which has no catalog) is still retried as requested, and that retry can be wasted and is billed. The check reads Amicus's catalog only: the engine applies its own ceiling for the model too, so even a retry the check lets through can be reserved below the doubled figure; the notes and the ledger name the budget requested. If that retry also dies, raise the budget or drop the seat; a council seat has no effort knob (filed); on a solo or fanout leg, lower `--thinking` (it reaches the engine since #218 PR 4). A leg that took longer than `AMICUS_NO_OUTPUT_BACKSTOP_MS` to reason with nothing visible dies as `NO_OUTPUT_BACKSTOP` first, not as this — see that section above.

---

## `--thinking` Refused Before Anything Is Sent (`VARIANT_UNDECLARED`, `VARIANT_OVER_BUDGET`)

**Symptom:** A solo run (`amicus start --no-ui`) or a fanout leg ends `error` with a reason starting
`VARIANT_UNDECLARED: openrouter/moonshotai/kimi-k3 does not declare a
'medium' variant — the engine's catalogue lists low, high, max for it …` or `VARIANT_OVER_BUDGET:
the 'high' variant on anthropic/claude-haiku-4-5 carries a 16000-token thinking budget that the
engine adds ON TOP of the reservation on this route … with outputBudget 24000 this leg would
reserve 40000 …` (an interactive `amicus start` ends the same way with the reason prefixed
`Session setup failed: `). Nothing was billed: the request was never sent. On a fanout the other
legs run.

**Cause:** Since #218 PR 4, `--thinking` is sent as the engine's `variant` field and checked first
against what the engine's own catalogue declares for that model (`/config/providers`). A level the
model does not declare would be a silent no-op the engine still echoes on the artifact (probe
F3/M7), so it is refused. The declared set is read from the engine's catalogue at that moment: on a
cold `~/.cache/opencode` (first engine start after an install or a cleared cache) the bundled
catalogue can declare a different set than the live one for the same model (PR 4 record:
`openrouter/anthropic/claude-haiku-4.5` `high`/`max` cold, `low`/`medium`/`high` warm), so a level
refused on one run can be accepted on the next; the reason lists the set in force, or says the row
declares none at all. The dump says whose row it is: Amicus writes exactly one cell into a model's
entry (`limit`, at `src/utils/config.js:406`), so a row that also carries a release
date, family, display name, pricing or capabilities reads as a declaration, and an empty
`variants` there is a real answer (record M23). That dump is the engine's MERGED view of its own
catalogue and your `opencode.json` (the global one; a project's own only when the project is trusted, see [Configuration](./configuration.md#project-level-engine-configuration)), so declaring model metadata there (a display name, family,
release date, pricing or capabilities) makes Amicus read the row as declared: a model you add that
way with no `variants` block is refused rather than waited for — add the block, or omit
`--thinking`. A declared
level whose entry carries a thinking budget the engine adds on top of the reservation (direct
Anthropic Haiku 4.5 — M2; Opus 4.5 declares the same shape, M0) is refused when `outputBudget`
is below the model's ceiling — or when no ceiling is declared anywhere, since nothing then clamps
the sum — because the leg would reserve more than the budget promises. The
reason names the model, the level, what the catalogue lists (or that it lists nothing at all), and
— for the budget case — the exact reservation, the budget and the ceiling.

**Confirm:** The reason is on the session's `metadata.json` (`reason`) and, for a fanout, on the
leg document in `wave.json`; the ledger row for it reads `status: "error"` with `tokens: null` (no
settled token count reaches that path) and no `variant` (nothing was spent, but the run is still attributed — its `cost.source` is `unknown`,
not a price). `amicus models` does not list variants; the declared set is in the reason itself.

**Fix:** Pick a level the reason lists, or omit `--thinking` to run at the provider's own default.
For `VARIANT_OVER_BUDGET`: raise `outputBudget` to at least the ceiling the reason names (the sum is
then clamped to the ceiling — the number the reason names is Amicus's own catalog's ceiling for the
model, which is what the fit can read once a budget is set, M3; for a model Amicus's catalog has no
row for it is instead the engine's own ceiling, straight from the dump, K5/K12). When neither
Amicus's catalog nor the dump declares a ceiling, the reason names none and says so: declare a
`limit` for the model in your `opencode.json` instead — its `output` has to leave room for the
thinking budget the engine adds on top, so at most `outputBudget` minus that budget (a value at or
above `outputBudget` silences the check without shrinking what the leg reserves, and declaring one
never clamps the sum — only the model's real ceiling does that, K3/K9/K10) — or clear
`outputBudget`. You can also route the model
through OpenRouter (a variant leaves the reservation at the budget there — M1, M9), or use an
adaptive-thinking model such as `claude-sonnet-5`. When the reason says to refresh first, the
ceiling it named came from Amicus's catalog rather than the engine, and the two can disagree. A
model the engine's catalogue does not know yet (a custom or local model, or one newer than the
engine's bundled list before its startup refresh lands) is never refused: the level is sent after a
bounded wait, the run logs `Variant sent unverified`, and the same note is printed as a `Notice:`
line on stderr — the structured log alone is dropped at the shipped default log level, so stderr
is where you will actually see it. A budget changes none of that: whether the level is declared is
decided identically with and without one, and `VARIANT_OVER_BUDGET` above is the only refusal a
budget can add. A model the engine's catalogue does not know yet still waits and is still sent
unverified, with `variantUnverified: true` on the leg document.

---

## Web Search Is Off, or a Search Is Refused

**Symptom:** `Notice: web search is off for this run: …`, a `--tools websearch: web search is off (…)`
refusal, `Note: 3 web searches were refused for too many requests — …`, or a council task run that does
not search and prints nothing about it.

**Cause:** The notice or refusal names what turned search off: `"webSearch"` in
`~/.config/amicus/config.json` (set to `"off"`, set to a value amicus does not know, or a file that is
empty or that it cannot read), or your engine's search variables. amicus itself writes `"off"` when it
has to replace an empty or broken config file. The `Note:` means that the search service declined
searches (HTTP 429). The seats worked without those results, and the exit code does not change. amicus
does not switch to the other service.

If nothing is printed, `"webSearch"` or an engine variable may simply be set to off, or no model in the
run (bench, critic or chair) counts as hosted: an all-local run does not search by default. A provider
you added yourself counts as local wherever its server is, and a model whose provider amicus does not
recognize does not count as hosted.

**Fix:** Correct the config file, or set `"webSearch"` to `"parallel"` or `"exa"`. For refused searches:

- **Parallel, without a key:** save [your own key](./configuration.md#a-parallel-key), which raises the
  limit: `amicus key parallel <key>`, or the setup window. Your searches are then billed to your Parallel account.
- **Parallel, with your key:** your Parallel account reached its limit. Check it at
  [platform.parallel.ai](https://platform.parallel.ai).
- **Exa:** wait, or switch to Parallel with `"webSearch": "parallel"`.

To search on an all-local run anyway, set `"webSearch"` to a
service, turn on one of the engine's search variables (for example `OPENCODE_ENABLE_PARALLEL=1`), or pass
`--tools websearch`. See
[Web search](./configuration.md#web-search-websearch).

---

## A Page Could Not Be Read, or the Page Reader Did Not Run

When a page a council seat opens fails, is nearly empty or is a PDF, amicus asks an outside
[page reader](./configuration.md#page-reader-pagereader) for its text. When that fails too, the seat gets the error
with the reason after it. You see that reason only if the seat repeats it: the report and the seat's saved log say
just `could not be opened`, with the code when there was one.

**`…; page reader: Parallel: <reason>; Firecrawl: <reason>`**: the address was sent, and no service returned
the text. Often the page is really gone or closed to robots.

| Reason | What it means |
|---|---|
| `the page answered 404` (or another code), `could not reach the page`, `could not read the page` | The service could not open the page either. |
| `too little text` | It returned less than 200 characters. |
| `timed out` | No answer within 20 seconds. |
| `the key was refused` | Test the key again: `amicus key parallel <key>` or `amicus key firecrawl <key>`. |
| `refused for too many requests` | See the `Note:` below. |
| `the service answered 500` (or another code), `no usable answer`, `the answer was too large` | The service failed. Try again later. |

`page reader: the limit of 8 pages for one seat was reached` means that this page was not sent.

**`…; not sent to a page reader: <reason>`**: amicus did not send the address. The reason is one of these:

- `the address holds a password or an access token`: this goes by the names of the address's parameters, so an
  ordinary one, such as `sessionId=3`, can be refused too.
- `the address is private or local`: this is also said when the page redirects to such an address.
- `the host name does not resolve`: your machine could not look up the host. On a network where only the proxy
  looks up names, this is so for every page, and the page reader then sends nothing. The same can happen on a
  network that has only IPv6 and translates the addresses of IPv4 sites: there the reason is
  `the address is private or local`.
- `only http and https addresses are sent`.

**`Note: Firecrawl refused 2 page reader calls for too many requests — …`** (or Parallel): without a key, each
service takes only so many. Save [your own key](./configuration.md#a-firecrawl-key), with
`amicus key firecrawl <key>` or `amicus key parallel <key>`; the pages then use that account's credits. If you
have a key, that account reached its limit. The exit code does not change.

**`Note: The page reader did not run — …`**: the engine ran without amicus's plugin, so seats got only what
`webfetch` gives. Two causes are known:

- An OpenCode config folder is not prepared, for example because npm could not be reached. With a plugin the engine
  would then wait for npm and might not start, so amicus leaves the page reader off. If the "Engine prepared" row of
  `amicus doctor` warns, run `amicus doctor --fix`. If the "Page reader" row warns, the folder it names is one that amicus
  does not prepare: a trusted project's `.opencode/`, or any folder with `AMICUS_ENGINE_PREPARE=0`. The engine installs
  into it by itself during a run without the page reader, so a later run has the page reader. Run doctor in the folder
  you started the run in; it does not see trust given with `--trust-project-config`.
- `OPENCODE_PURE` is in your environment, which turns plugins off. The "Page reader" row says so too. Unset it and run
  again.

**`Notice: the page reader is off for this run: …`**: `"pageReader"` in `~/.config/amicus/config.json` has a
value amicus does not know. Use `"auto"`, `"parallel"`, `"firecrawl"` or `"off"`.

**A quote differs slightly from the page.** A page marked `read through Parallel` or `read through Firecrawl` in the
report came as the service's tidied text, possibly from a saved copy. Compare the quote with the page itself.

`amicus doctor` shows which services are in use, whether each has a key, or why the page reader is off.

---

## An Error Says `<redacted>`, or Leaves Out What a File Says

**Symptom:** A word in an error is replaced by `<redacted>`, or an engine that would not start says
`(what the file says is left out here, because it can hold keys)`.

**Cause:** amicus takes keys out of the errors and log lines it prints and saves. It masks every key it
holds that has 12 or more characters, wherever it appears. If the key of a local provider is an ordinary
word, such as `litellm-proxy`, that word is masked too. And when the engine cannot read its
configuration file it prints the whole file, keys included, so amicus leaves that part out.

**Fix:** Usually none is needed. For a configuration file, the error still names the file and gives the
line and column of each mistake, or the setting with the wrong value: open the file there. To stop an
ordinary word from being masked, give the local provider a key that is not a word, on its server and with
`amicus key <id> <token>`.

---

## Multiple Active Sessions / Wrong Session Picked Up

**Symptom:** Amicus resumes or reads from the wrong session.

**Fix:** Pass `--session-id <id>` explicitly. When multiple sessions exist and no ID is specified, Amicus picks the most recent one by creation time. Run `amicus list` to inspect what's available.

---

## Fold Summary Looks Corrupted

**Symptom:** The summary output contains debug log lines, JSON blobs, or other non-summary text.

**Cause:** `LOG_LEVEL` is set to a verbose level (`debug` or `info`) and those log lines are reaching stdout instead of stderr.

**Fix:** Re-run with `LOG_LEVEL=debug amicus start …` to confirm what is leaking, then check that no `console.log` or `logger.*` call in the hot path writes to stdout. All Amicus log output should go to stderr. The summary is captured from stdout only.

---

## "Council Review This" Does Nothing

**Symptom:** Typing `council review this` (or similar) in Claude Code produces no response or an error about the skill not being found.

**Cause:** The `second-opinion` skill is not installed in `~/.claude/skills/`.

**Fix:**
1. Check whether the skill file exists: `~/.claude/skills/second-opinion/SKILL.md`.
2. If absent, re-run `npm install -g amicus` — the postinstall script installs both the `sidecar` chat skill and the `second-opinion` council skill automatically.
3. If the file exists but Claude Code still ignores it, verify that `~/.claude/skills/` is on Claude Code's skill search path (check your `~/.claude/settings.json`).

---

## Model Fails Catalog Validation

**Symptom:** `Error: model 'xyz' not found in catalog` on `amicus start` or `amicus fanout`.

**Cause:** The model name isn't in the locally cached catalog (`~/.config/amicus/model-catalog.json`), either because the catalog is stale or the model was renamed upstream.

**Fix:**
- `amicus models --refresh` — fetches the current catalog from the OpenRouter API and updates the cache.
- `amicus models --search <term>` — search the catalog for the correct model ID.
- `--no-validate-model` — bypass catalog validation for this run (the model is still validated by the OpenCode server at prompt time).

---

## No Seat of an MCP Council Produced Anything

**Symptom:** a council started through the MCP tools times out with no output from any seat. An amicus tool result carries `Amicus was upgraded on disk (running vX, on-disk vY). Restart your MCP client to load vY.`

**Cause:** the MCP server is still running the old version while the files on disk are the new one. A server in that state has lost a whole wave this way. A model or provider failure usually leaves some output or an error on at least one seat.

**Fix:** restart your MCP client, then run the council again. If you cannot restart it now, start the council from a terminal with `amicus council run`, which always loads the version on disk.

---

## A Model Refuses to Work Under `--agent Plan`

**Symptom:** an `amicus start` or `amicus fanout` leg with `--agent Plan` ends with a very short answer, such as "Plan mode active, cannot execute", instead of the review you asked for.

**Cause:** some models read the read-only mode as an order not to do the task. Changing the wording of the prompt has not fixed it.

**Fix:** put all the material in the prompt and run that model again with `--agent Build`. Build can change files and run commands without asking, so do this only when the prompt needs no files, and say in it that the model must not use tools. Otherwise use another model.

---

## Fanout Exits 2 (Partial Wave)

**Symptom:** `amicus fanout` exits with code 2.

**Meaning:** Exit code 2 means `partial` — at least one leg completed successfully and at least one did not. Exit code 1 means all legs failed (`error` or `aborted`). Exit code 0 means all legs completed.

**Diagnostic steps:**
1. Read the wave document: `amicus read <waveId> --json` or inspect `<project>/.claude/amicus_sessions/<waveId>/wave.json`.
2. Find legs with `status !== "complete"` in the `legs[]` array.
3. Read the individual leg: `amicus read <legId> --json` for the `error` field and the summary.
4. Re-run the failed leg independently: `amicus start --model <model> --prompt "…" --no-ui`.

---

## Electron Download Fails Behind a Corporate Proxy

**Symptom:** The first interactive `amicus start` (or `amicus doctor --fix`) hangs or errors while "provisioning Electron", on a network that requires an HTTP/HTTPS proxy.

**Cause:** Amicus downloads the Electron binary via `@electron/get`. As of `@electron/get` 5.x (shipped with the Electron 43 upgrade), the downloader uses Node's native `fetch`, which — unlike the older `got`-based path — does **not** honor `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` automatically. Proxied and authenticated-proxy environments are therefore not auto-detected.

**Fix:**
- **Manual install (most reliable):** on a machine/network with direct access, run any `amicus start` once to populate the Electron cache, then copy the cache directory to the target machine — `%LOCALAPPDATA%\electron\Cache` (Windows), `~/Library/Caches/electron` (macOS), `$XDG_CACHE_HOME/electron` or `~/.cache/electron` (Linux). Amicus reuses a valid cached binary without re-downloading.
- **Point at your own mirror:** set `ELECTRON_MIRROR` (and `ELECTRON_CUSTOM_DIR` if needed) to an internal Electron mirror that is reachable without a proxy.
- Headless runs and the full council never need Electron — use `--no-ui` if the GUI is not required.
- Run `npx -y amicus@latest` from a directory you trust. `npx` inherits the `.npmrc` and `package.json` of whatever directory you are standing in, so an untrusted clone can point package downloads at a host of its choosing.

---

## Electron Artifact REFUSED (digest mismatch)

**Symptom:** provisioning stops and stderr carries a block like:

```
[amicus] Electron artifact REFUSED: electron-v43.1.1-win32-x64.zip
[amicus]   C:\Users\me\AppData\Local\electron\Cache\<sha>\electron-v43.1.1-win32-x64.zip
[amicus]   sha256 3f2a... does not match the published b4e9...
[amicus] This is what a swapped mirror or a planted cache file looks like. It is ALSO
[amicus] what a truncated download, a failing disk, or a mirror serving a REBUILT
[amicus] electron looks like — amicus cannot tell them apart.
[amicus] If you deliberately run a REBUILT electron, set
[amicus] AMICUS_ALLOW_UNVERIFIED_ELECTRON=1 BEFORE provisioning again — ...
[amicus]   The file has been removed: re-copy it from the machine that downloaded it ...
```

The refused bytes are never extracted, so no Electron is installed *from them*. What you see afterwards depends on which path hit the refusal:

- **`npm install` (offline by design)** repeats the refusal reason in its notice and stops there — it never downloads.
- **`amicus doctor --fix` and first GUI use** re-download the artifact with the digest pinned, so a one-off bad file self-heals and is reported as installed. Only when that retry cannot rescue it — no network, or the fresh download fails too — does `doctor` repeat the refusal reason instead of its generic "not provisioned".

**Cause:** the bytes do not match the sha256 Electron itself publishes for that artifact (`node_modules/electron/checksums.json`). Amicus reads the artifact **once**, into its own memory, and everything after that — the sha256, the extraction — acts on those bytes and never on the file again: one `open`, one buffer, no second look at any path. So bytes that *contradict* a published digest never become an Electron install, and nothing on disk can be swapped between the hash and the extract, because after the read there is no path in play at all. Both routes work this way, the cached artifact and the fresh download. Where no published digest exists at all — an Electron package that ships no `checksums.json` amicus can read (none, or one that is unparseable, empty, or holds no well-formed sha256 row) — there is nothing to contradict and nothing to pin a download to: those bytes are extracted and the outcome is marked `unverified` rather than refused, because refusing would strand such an Electron in a re-download loop. A `checksums.json` amicus can read that lists no sha256 for the requested file is different: it is refused before anything is read or downloaded (`REFUSED (no published sha256)`, below). That mark is not decorative: `npm install` prints a note when it installs one, the GUI says so on the launch that provisions it, and `amicus doctor --fix` names it in its self-heal line. **The mark covers the other unverified case too** — an artifact whose sha256 *contradicts* the published one and was installed anyway because `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` is set. That is the more alarming of the two, and both provision routes mark it: the only verdict that reports a clean repair is one where amicus's own hash matched a digest it anchored. Both routes say so on stderr as they do it — a cached artifact reports `no published sha256 for …, so its bytes could not be verified`, and a download reports `… could not be pinned`, meaning the bytes were checked only against the `SHASUMS256.txt` the mirror itself served. The gate is an integrity check against a digest amicus can obtain, not a promise that every artifact was vouched for.

That is what a swapped mirror or a planted cache file looks like. It is **also** what a truncated download, a failing disk, or a corporate mirror serving a *rebuilt* Electron looks like — amicus cannot tell them apart, and says so rather than guessing.

**Fix:**
- **Let it retry.** Online, amicus removes the offending cache entry — only when its filename and its resolved location both say it really is that cache entry — and downloads again with the digest pinned. A one-off truncated download heals itself.
- **Air-gapped / hand-seeded cache:** the refused file is deleted, so re-copy the cache directory from the machine that downloaded it. A partial copy is the usual cause. If the bytes are deliberately different (below), set the variable *before* you re-copy — the next refusal would remove the fresh copy too.
- **You deliberately run a rebuilt Electron:** set `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` (see [configuration.md](./configuration.md#gui-and-debug)). It accepts a cached artifact that contradicts the published digest, and drops the digest pin on a download so a rebuilt artifact can be fetched from your own `ELECTRON_MIRROR` at all. Everything it lets through is marked `unverified`, on both routes, and reported everywhere that mark is read. It widens **two** further things, and both are worth knowing before you set it. The first is the [native-extractor rescue](#amicus-could-not-read-this-electron-archive): with this variable set, an archive amicus's own extractor cannot read is written to a path and handed to your OS's extractor — which spends the custody property everything else on this page rests on, that amicus only ever writes bytes it hashed. The second is a residual on the environment strip. Every `npm_config_electron_*` / `npm_package_config_electron_*` name is stripped from the environment while amicus works out **where the artifact comes from**, so the zip still comes from the official `github.com/electron/electron/releases/download/…` even in a repository whose `.npmrc` names a mirror. But an unpinned download is exactly what this variable produces, and an unpinned download makes `@electron/get` fetch a `SHASUMS256.txt` of its own *after* those names are restored — so a repo-planted mirror **is** read again for that one fetch (measured on every test run by `tests/electron-env-scrub-get5-contract.test.js`). It cannot change which bytes you get, because the artifact's URL was already settled; it can only serve a checksum file that disagrees with the official artifact, which makes the download **fail**. If an unpinned download fails checksum validation on a machine whose `.npmrc` names an Electron mirror, unset the planted names. [configuration.md](./configuration.md#gui-and-debug) states the same residual with the measurement behind it.
- **Otherwise treat it as real.** Check what `ELECTRON_MIRROR` is set to, and whether the directory you ran `npx -y amicus@latest` in is one you trust.
- Headless runs and the full council work without the GUI in every one of these cases.

**A second, rarer refusal:** `Electron artifact REFUSED (unsafe archive)` means entries inside the zip tried to write *outside* the destination directory. That one is terminal by design — amicus does not retry it with a different extractor, does not delete the file (it is the evidence), and `AMICUS_ALLOW_UNVERIFIED_ELECTRON` does not apply to it, nor does the native-extractor rescue below. Report the mirror or cache the archive came from.

**A third refusal:** `Electron artifact REFUSED (no published sha256)` means the `checksums.json` amicus trusts can be read but has no sha256 for the artifact being provisioned. That is the table shipped with the Electron amicus itself was installed with or, when that Electron ships none amicus can read, the table in the copy being repaired; the refusal's second line prints its path. Nothing is read, downloaded or extracted, and no download could help: what is missing is the table's entry, not the bytes. The usual cause is `amicus doctor --fix` repairing an npx-cache copy that was installed with a different Electron release than the amicus running the repair (both follow `^43`, but npm resolves the newest release at install time); a planted `package.json` version, or a file planted in the Electron cache for the version such a copy holds, looks identical. **Fix:** repair that copy with its own amicus — for the copy the MCP launches, `npx -y amicus@latest doctor --fix` checks it against its own table — and if it is amicus's own Electron, reinstall amicus. `npx -y amicus@latest doctor --fix` repairs the `@latest` copy only: when `amicus doctor --fix` refuses several different npx-cache copies it says "repair each copy with its own amicus" and lists their Electron directories (the first three, then "+N more"). To repair a copy other than `@latest`, run that copy's own amicus from the amicus directory doctor printed for it (the path before "binary missing"): `node <that directory>/bin/amicus.js doctor --fix` (no single `npx` command reaches an arbitrary `_npx/<hash>` copy, since `npx -y amicus@latest` always runs the `@latest` one). Which npx copy your running MCP server resolved is not something doctor can see. If you accept bytes amicus cannot verify, `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` lets the artifact through, marked `unverified`, with a warning on stderr. When the refusal says the table has no valid `<platform>-<arch>` entry for the version, that build could not be verified: if Electron publishes it for your platform, the table is damaged or incomplete, so reinstall amicus; otherwise the GUI is unavailable here. Headless runs and the council are unaffected either way.

---

## amicus could not read this Electron archive

**Symptom:** provisioning stops with

```
[amicus] amicus could not read this Electron archive: could not read the archive: ...
[amicus] There is ONE rescue for that, and it is OFF. With
[amicus] AMICUS_ALLOW_UNVERIFIED_ELECTRON=1 set BEFORE provisioning, amicus writes the bytes
[amicus] it hashed into a private directory inside the electron package and hands that PATH
[amicus] to a native extractor (tar / Expand-Archive / ditto / unzip) — ...
```

**Cause:** amicus extracts the artifact **in memory**, from the buffer it hashed, so that the bytes it writes are always the bytes it verified. This message means that extractor could not read the archive at all — a truncated or malformed zip, or a shape it does not handle. The bytes are not written anywhere and no Electron is installed from them. A *cached* artifact identified this way is normally discarded, because a positively-unreadable archive is the one failure that says the cached file is worthless — but **not on the run that prints this message**, which leaves it exactly where it is. The rescue below is the reason: an offer that tells you to set a variable and provision again cannot delete the only copy that re-run could act on. Amicus discards the artifact once the rescue has actually been tried and every native extractor has failed on it too.

**Fix, in order:**

- **Online, do nothing.** Amicus downloads the artifact again with the digest pinned. A truncated download
  heals itself. The exception is an archive amicus refuses outright for path traversal — that is terminal
  by design and is not re-fetched, because the problem is what the archive *contains*, not that it arrived
  incomplete.
- **Air-gapped, re-copy first.** Copy the cache directory again from the machine that downloaded it. A partial copy is the usual cause, and a fresh copy costs you nothing.
- **Only if you cannot obtain another copy: the native-extractor rescue.** Set `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` and provision again. You do not have to have set it in advance: the run that printed the message above left the archive in place precisely so this one has something to work on. Amicus then writes the bytes it hashed to a path inside the Electron package and hands that path to your OS's own extractor (`tar` / `Expand-Archive` / `ditto` / `unzip`) — the same tools that handled the archive before amicus extracted in memory at all. **This is not a safe operation, and it is not described as one.** Between amicus writing the file and the child process opening it, anything running as your user can substitute it, and what that child extracts is promoted into `dist/` without being hashed again. Amicus prints the whole trade on stderr before it spawns anything, and the result is reported `unverified` even when the artifact's own sha256 matched. Unset the variable afterwards: it also downgrades a digest-mismatch refusal to a warning ([configuration.md](./configuration.md#gui-and-debug)).
- **What the rescue will *not* do,** whatever this variable is set to: retry an archive refused for path traversal (`REFUSED (unsafe archive)` — terminal by design), retry an extraction that *stalled* (the timeout exists to stop work, not to hand it to a child process), rescue bytes that contradict the published digest (they are known wrong), or paper over a full or unwritable disk. Each of those says something different from "this archive cannot be read", and only the last of those is a rescue amicus was given. Before it hands anything over, amicus also reads the archive's *entry names* and refuses any that would write outside the destination — because an archive can break the extractor early enough that its own traversal check never ran. It reads them in **both** tables a zip declares them in, so cutting the tail off an archive no longer hides its names, and the two tables disagreeing does not let one through. It still cannot see a symlink target, and an archive that defeats both walks still reaches the extractor — the notice printed before the spawn says which names were checked; [configuration.md](./configuration.md#gui-and-debug) states every residual and names which extractors were measured to refuse a `..` entry themselves.
- Headless runs and the full council work without the GUI throughout.

---

## Electron artifact NOT extracted (could not be read)

**Symptom:** provisioning stops with

```
[amicus] Electron artifact NOT extracted: electron-v43.1.1-win32-x64.zip
[amicus]   C:\Users\me\AppData\Local\electron\Cache\<sha>\electron-v43.1.1-win32-x64.zip
[amicus]   could not be opened or read at all (EACCES: permission denied, open '...')
[amicus] amicus reads an artifact ONCE, into memory, and hashes and extracts THOSE
[amicus] bytes. It could not read these, so it has nothing it could vouch for and
[amicus] has extracted nothing. The file was left exactly where it is.
```

**Cause:** amicus reads an Electron artifact exactly once, through a single file descriptor, into a
buffer of its own. The sha256 and the extraction both act on that buffer. Anything that can write the
download cache — which, on your own machine, includes anything running as you — can change the file
afterwards, and it changes nothing: the bytes amicus hashed are already the bytes it is going to
write. When the read itself cannot be completed there is nothing to vouch for, so amicus refuses
rather than extracting something it never saw whole.

The third line names which way the read failed:

| line | what happened |
|---|---|
| `could not be opened or read at all` | permissions, a broken path, a disconnected drive — the fs error is quoted |
| `is not a regular file` | the cache entry is a directory, a fifo, or a device node |
| `is empty` | a zero-byte file, usually an interrupted download |
| `is far larger than any electron artifact` | above the 1 GiB ceiling; a real artifact is ~140–160 MB |
| `ended early while amicus was reading it` | the file is shorter than it said it was |
| `changed size while amicus was reading it` | it grew under the read — what an active swap looks like |

**Fix:**
- Delete the cache entry the message names and provision again; amicus re-downloads it.
- Check the permissions on the cache root (`ELECTRON_CACHE`, or `%LOCALAPPDATA%\electron\Cache` /
  `~/Library/Caches/electron` / `~/.cache/electron`).
- Headless runs and the full council work without the GUI meanwhile.

**Notes:**
- **Your cached artifact is never moved, copied, or deleted by this refusal.** The download cache is
  exactly as it was, whether the repair succeeded, was refused, or was interrupted — which matters
  most on an air-gapped machine whose cache was hand-seeded. Nothing is written to the temp directory
  either: earlier versions staged a ~170 MB copy there, and no longer do.
- **A killed run can leave one directory behind, and the next provision sweeps it.** Extraction
  happens in `<electron package>/.amicus-incoming-<hex>/`, which is promoted into `dist/` by a single
  rename at the end and removed afterwards — but that removal is an in-process `finally`, and a kill
  does not run it. Ctrl-C during `npm install`, a lid close or an AV kill can therefore leave one
  behind, as can the sibling `.amicus-retired-<hex>` when an Electron is running off the tree being
  replaced (Windows refuses to delete it). Both live inside the Electron package directory, where no
  OS temp cleaner reaches them, so **amicus sweeps them itself: every provision removes any
  `.amicus-incoming-*` or `.amicus-retired-*` in that directory that is more than a day old.** The
  age rule is deliberate — it cannot take a tree another run may still be writing. What is still
  guaranteed either way: a half-written tree is never what `dist/` contains, and a kill mid-extract
  leaves the previous `dist/` exactly where it was.
- **A promote never removes a working `dist/` to make room.** If the old tree cannot be renamed out of
  the way (a handle held on it, or an AV filter denying the move) and it holds a usable executable —
  the one `path.txt` names, or this platform's default when `path.txt` is absent, unreadable or blank
  — the repair refuses and leaves it untouched rather than deleting it with no way back. That covers
  a package cross-installed for another platform through `npm_config_platform`, whose `path.txt` names
  an executable this platform never looks for; through v4.9.6 the guard asked only about this
  platform's default name, so such a tree was read as "not an install" and a promote that FAILED
  deleted it. If it holds neither, it is not an install, and it is replaced. In the one case where the
  tree was renamed away and neither the swap nor the rollback could run, the previous `dist/` is
  intact at `.amicus-retired-<hex>` and the error names it — rename it back to `dist/` to restore it.
- **A `path.txt` that points outside `dist/` is never launched.** `path.txt` holds the executable's
  name relative to `dist/` (or to `ELECTRON_OVERRIDE_DIST_PATH` when that is set). A name that climbs
  out of it (`..`, `.`, `../anything`) is refused before any spawn: the GUI launch prints `path.txt
  points outside its own directory` and re-provisions Electron. A repair that succeeds rewrites
  `path.txt`; one that is refused or fails leaves it as it was and says why. Through v4.14.1 such a
  name read as installed whenever the file it pointed at existed, so the self-heal never ran and that
  file was what the GUI tried to launch.
- **A related refusal**, `Refusing to provision electron: … is not a usable artifact name`, means the
  `version` in the Electron package's own `package.json` is not a plausible version string. Amicus
  builds the artifact filename from it and refuses to use anything that is not a plain filename, since
  it would otherwise be joined into a path. Reinstall the `electron` package.
- **`Cached electron artifact … was NOT extracted (…); it was LEFT IN PLACE`** is the other half of
  the same rule: the archive was fine and the *destination* was not (no space, an unwritable `dist/`,
  a path too long). A cached artifact is only ever evicted when the archive itself is bad.

---

## GUI Load Failsafe

**Symptom:** Interactive Amicus window shows a load-error page instead of the OpenCode UI, with a message about the UI not responding.

**Cause:** The OpenCode web UI did not load within the allowed window (default 15 000 ms). This can happen if the Go server is still cold-starting, or if the port is already in use.

**Fix:**
- Increase the timeout: `AMICUS_GUI_LOAD_TIMEOUT_MS=30000 amicus start …`
- Check whether another process is already using the target port: `netstat -ano | findstr <port>` (Windows) or `lsof -i :<port>` (macOS/Linux). (`amicus list --status running` shows running *sessions*, which may still hold a server — it does not list ports.)
- `AMICUS_SHARED_SERVER=0` forces a fresh per-process server if the shared server is in a bad state.

---

## Shared Server Crash Loop

**Symptom:** `amicus start` fails repeatedly; logs show `Shared server crashed` followed by restart attempts.

**Cause:** The OpenCode Go binary is crashing on startup or shortly after. The `SharedServerManager` allows up to 3 restarts in a 5-minute window, then stops retrying.

**Fix:**
- `LOG_LEVEL=debug amicus start …` to capture the crash output from the Go process.
- `AMICUS_SHARED_SERVER=0` to fall back to per-process mode (bypasses the shared server entirely).
- Reinstall: `npm install -g amicus` to ensure the bundled `opencode-ai` binary is intact.

---

## Amicus Process Not Self-Terminating

**Symptom:** `amicus start --no-ui` keeps running after the task completes.

**Cause:** The idle watchdog is disabled or has a very long timeout.

**Diagnostic steps:**
- Check per-mode overrides first: `AMICUS_IDLE_TIMEOUT_HEADLESS`, `AMICUS_IDLE_TIMEOUT_INTERACTIVE`, `AMICUS_IDLE_TIMEOUT_SERVER` (in minutes).
- The blanket `AMICUS_IDLE_TIMEOUT` overrides all modes.
- Setting any of these to `0` disables self-termination for that mode.
- `LOG_LEVEL=debug amicus start …` traces watchdog state transitions (`IdleWatchdog`).
