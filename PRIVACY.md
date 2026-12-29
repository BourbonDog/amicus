# Privacy Policy

**Effective date: December 29, 2026**

Amicus is an open-source, local-first developer tool — a CLI, an MCP server, and
a Claude Code plugin — that runs on your own machine. Its Council Review GitHub
Action is the exception: it runs on GitHub's runners and keeps its results on
GitHub (see "What the Council Review GitHub Action stores on GitHub" below). This
policy explains what happens to your data when you use it.

## TL;DR

- Amicus does **not** collect, transmit, or store any of your data on servers
  operated by the author. There is **no telemetry, analytics, or tracking** of
  any kind.
- Everything Amicus stores when you run it stays **on your machine**. The Council
  Review GitHub Action runs on GitHub instead, and stores its results there.
- When you run a council or fork a conversation, Amicus sends your prompts and
  context (and, for a council review inside a git repository or a review by the
  Council Review GitHub Action, the repository files a review seat, judge or debate
  leg opens) to the **third-party AI model providers you
  choose**, using **your own API keys**. That data is then handled under *those providers'* privacy
  policies — not this one.
- Council **task** runs with a hosted model can search the web by default, through **Parallel**.
  Search queries, which can quote your briefing or files a seat read, go to it. To turn it off, set
  `"webSearch": "off"` in `~/.config/amicus/config.json` (see "Web search" below).
- When a web page a council seat opens fails, is nearly empty or is a PDF, the page's address goes to
  **Parallel** or **Firecrawl**, which return its text. Both have a free tier that needs no account. By default
  this is on wherever web search is. To turn it off, set `"pageReader": "off"` in the same file (see "Page reader"
  below).

## Who operates Amicus

Amicus is maintained by Christian Wagner as an open-source project, distributed
via npm and GitHub. You install and run it locally. There is **no**
Amicus-operated server, account system, login, or backend.

## What Amicus does NOT do

- No telemetry, usage analytics, or crash reporting.
- No tracking or advertising identifiers.
- No collection of personal information.
- No transmission of your prompts, code, files, or conversations to the author
  or to any Amicus-operated service (there is none).

## Data stored locally on your machine

Amicus writes the following to your local filesystem **only**. None of it is
transmitted to the author.

- **Session transcripts and metadata** — saved under `.claude/amicus_sessions/`
  in your working directory so you can resume, read, and fold conversations.
- **The engine's session data** — the OpenCode engine that runs the models keeps each session's
  prompts, replies and tool results in a database, `amicus.db`, in the engine's data folder
  (`$XDG_DATA_HOME/opencode/` when that variable is set, otherwise `~/.local/share/opencode/`,
  Windows included), and writes its log, tool output and snapshots in the same folder. Sessions made
  before 4.23.0 are in `opencode.db` there, which any other OpenCode on your machine also uses, or in
  the file your `OPENCODE_DB` named when the session was made.
- **Configuration** — your model preferences and settings.
- **API keys** — the provider keys you supply are stored locally (for example in
  a `.env` file or your local config) and are used only to authenticate your
  requests to the providers you selected. They are never sent anywhere except
  the corresponding provider's own API. A Parallel or Firecrawl key, if you save one, is
  stored in the same place (see "Web search" and "Page reader" below).
- **Run records and your model notes**, in the amicus config folder (`~/.config/amicus/` by default).
  `council-ledger.jsonl` has, for council reviews, the run's id, date and type and, for each model, its role and
  numbers about its findings and its ranking. `council-task-runs.jsonl` has, for each seat of a council task run, the
  run's id and date, the model, its name on the bench and its seat, whether it delivered and was retried, whether its
  answer had the required form, and counts of its web searches, the searches refused, the pages it opened, the
  addresses it cited and those of them it did not open.
  `spend-ledger.jsonl` has, for each run of a model, its id, time, model, status, tokens and cost, and the council,
  project folder and tag it belonged to when these are known. None of the three holds a prompt, a review, an answer or a
  web address. `model-notes.md` (then `model-notes-2.md`, and so on) holds your own notes
  about models: written by you, by your agent after you agree, or copied by an install from a `MODEL-NOTES.md` you had
  edited.
- **A temporary copy of your repository** — for a council review whose seats read
  a copy (by default, a review inside a git repository), the files they may read, kept in your system
  temporary folder with a small `amicus-tree-<id>.owner.json` file beside it,
  and deleted when the run ends (see "Council reviews can read a copy of your
  repository" below).

You can delete this data at any time by removing the relevant files. The Council
Review GitHub Action writes none of this to your machine: see "What the Council
Review GitHub Action stores on GitHub" below.

## Third-party AI providers (where your content goes)

Amicus's core purpose is to route your prompts and context to AI models. When
you run a council, a fork, or a fan-out, the content you provide — which may
include prompts, source code, documents, and prior conversation — is sent, using
**your** API keys, to whichever providers you have configured. A council review
inside a git repository also sends the repository files its review seats, judges
and debate legs choose to open (see "Council reviews can read a copy of your
repository" below), and so does a review by the Council Review GitHub Action (see "The Council
Review GitHub Action reads a copy of the pull request" below). That
content is then subject to each provider's own privacy policy and data-usage
terms.

Common providers and their policies:

- **OpenAI** (GPT) — <https://openai.com/policies/privacy-policy>
- **Google** (Gemini) — <https://policies.google.com/privacy>
- **Anthropic** (Claude) — <https://www.anthropic.com/legal/privacy>
- **DeepSeek** — <https://www.deepseek.com/>
- **OpenRouter** (gateway to many models) — <https://openrouter.ai/privacy>
- **Any other provider you configure** — refer to that provider's policy.

**Council reviews can read a copy of your repository.** From 4.19.0, an
`amicus council run` review started from the command line, or through the MCP server (`amicus_council_run`), inside a git repository lets each review
seat read a temporary copy of the files git tracks in the repository (their working-tree content,
uncommitted edits included; files git does not track are not in it) with `read`, `glob` and `grep`
tools. A typed `--tree` adds the untracked files git does not ignore. A seat chooses which files to open. The
file names and file contents its tools return are sent to the provider that seat runs on, in
addition to the briefing. A seat's review may quote what it opened, and the reviews go to the judges
and the chair, so quoted text and file names can reach their providers too. On every council
run, what a judge writes with its votes, and the reason it gives for a re-vote in a debate, go to the
chair too, so anything it quotes from the reviews, the material or a file it opened can reach the
chair's provider. A seat that also has
`webfetch` or `websearch` (when the run opts in) can put what it read into a web address or a search
query, which then reaches that web host or search provider, and a web address can also reach a page
reader (see "Page reader" below). On a council run whose seats use the
web, the addresses each seat opened or cited are listed in the report, and can go to the providers
of the judges and the chair, including what is in their query part (what follows `?`). In that
summary, a value is masked when its parameter's name says it is a secret or a session id (`token`,
`api_key`, `signature`, `sessionid` and the like). So is a key that amicus holds or knows by its
form, wherever it is in the address. Any other secret in the path of the address, or under another
name, is not masked. The seat's own saved log keeps the address as the seat wrote it, keys included, and so does its review. By default, on a review run with a copy, the judges and
the debate legs can also open files in the copy, with `read`, `glob` and `grep` and no other tools: a
judge or debate leg never has `webfetch` or `websearch`. The judges are the models that reviewed as
seats, and a judge may open files it did not open as a seat. The file names and file contents
their tools return are sent to the provider each judge or debate leg runs on. A debate defence
leg's written argument, which may quote a file it opened, goes to the judges that re-vote on its
finding, and a claim it amends also goes to the chair, so that text can reach their providers too.
With fallback on (`--fallback`, or
`fallbacks.enabled` in your configuration; off by default), a judge whose model fails on a rate
limit or an overload can be replaced by another model, which may run on a provider no seat used,
is routed under the run's `--gateway` setting, and can open the copy too. To keep the
judges and debate legs off the copy, pass `--no-tree-judges` (over MCP: `treeJudges: false`). The
chair cannot open the copy. The copy leaves out `*.env`, `*.env.*` and `*.envrc` files, common
credential files (`.npmrc`, `.netrc`, `.pypirc`, `.git-credentials`, `.gitcookies`, `.dockercfg`,
`.htpasswd`, `.yarnrc`/`.yarnrc.yml`, `secrets.yml`/`.yaml`/`.json`, `credentials.json`, Terraform variable and state
files, SSH private keys under their standard names (`id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`
and their `_sk` forms), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`,
`.aws/credentials`, `.docker/config.json`, `.kube/config`, `.claude/settings.local.json`, the
`.ssh/`, `.gnupg/` and `.config/gcloud/` folders), engine configuration, `AGENTS.md`,
`CLAUDE.md`, `CONTEXT.md`, the `.git` folder, links (over MCP also a file on disk that has a
second name, a hard link; a `treeRef` copy reads git objects and is not checked for this), untracked files git ignores (a
`--tree-ref` or `treeRef` copy holds whatever the ref stores, which for a stash entry can include
ignored files), and amicus's own run
records, and it refuses to copy from a folder that is or lies inside one of those folders it leaves out
whole, or that lies below a folder holding an earlier amicus record. It does not detect secrets written inside other files (a `gradle.properties` holding a
signing key, for example, is copied), or a private key saved under a name of your own
(`id_rsa_github`, `deploy_key`). The copy sits in your system temporary folder, protected only
by that folder's own permissions (on Linux and macOS the copy's folder is private to your account;
on Windows it inherits the temporary folder's access list, which on a per-user temporary folder
admits your account, SYSTEM and Administrators), and is deleted when the run ends; a run killed hard
leaves it until a later run that makes a copy removes it, once its owning process is gone and it is
more than 24 hours old. To send the briefing alone, pass `--no-tree` (over MCP: `tree: "none"`).
A review started through the MCP server makes the copy by default only when the repository's top
folder is at or below a folder the MCP client opened, a folder
`AMICUS_PROJECT_ROOTS` lists, the project folder, or the system temp folder. The project folder
counts only when it lies at or below one of those, `AMICUS_PROJECT_DIR` or the folder the server
was started in. None of the folders named here counts when it is or holds your home folder.
Otherwise it sends the briefing alone. Task
runs and runs with a local `--tools` id (`read`, `grep`, `glob`, `bash`) never make the copy (a
review run with `--agent` is refused), and runs outside a git repository do not make it by default. Details: [docs/council.md](./docs/council.md#seats-read-a-copy-of-the-repository).

**The Council Review GitHub Action reads a copy of the pull request.** By default, the Council
Review workflow (`.github/workflows/council-review.yml`) writes every file git tracks at the pull
request's head commit to a folder on the GitHub Actions runner. amicus then makes its own copy from
that folder, and its review seats, judges and debate legs can open the files in that copy with
`read`, `glob` and `grep`. The chair cannot. Reviews that quote those files go
to the judges and the chair too, and so do judges' notes to the chair. The copy is made from the git
objects the job has already fetched: nothing is checked out, and nothing from the pull request is
run. The file names and file contents those tools return are sent to the provider each model runs
on, using the `OPENROUTER_API_KEY` secret the workflow is given, in addition to the briefing (the
pull request's title and description, its list of changed files, its diff, and context the workflow
adds: the env blocks of changed workflow files and, on a release pull request, recent commit
subjects). amicus's copy leaves out what every copy leaves out (listed above), so a tracked file
such as a `.env` file is written to the runner's folder but is not in the copy the models can open.
The briefing's diff is not filtered this way: a pull request that changes such a file sends that
file's diff (all of it, for a new file) to the providers and keeps it in the evidence artifact,
unless the diff's size limit cuts it. In the runner's folder, links are removed, a submodule is an empty folder, and a Git LFS file is
its pointer text. That folder is private to the job and sits in the runner's temporary folder,
which GitHub empties when the job ends; the git objects the job fetched for the briefing hold the
same files. A repository that calls the workflow gets
the copy unless it passes `tree: false`, which sends the briefing alone. This repository's own pull
requests always ask for the copy. When the copy cannot be made, the review uses the briefing alone and says
so in a warning on the workflow run, in the coverage line of the pull request comment and the check
summary, and in a `tree-fallback.json` file in the run's evidence artifact. Details:
[docs/council.md](./docs/council.md#the-council-review-github-action-reads-a-copy-of-the-pr-head).

**What the Council Review GitHub Action stores on GitHub.** The workflow runs on a GitHub-hosted
runner, not on your machine, and leaves its results in the repository that runs it:

- a check run and a comment on the pull request, with the verdict and the findings, which may quote
  files the models opened;
- an evidence artifact named `council-run` holding the whole run folder: the briefing (the pull
  request's title, description, list of changed files and diff), every review and judge output
  (which may quote files the models opened), the verdict, the run record and the spend ledger;
- on a cancelled run, the spend ledger alone, as an artifact named `spend-ledger`.

The copy of the pull request's files is not uploaded. GitHub keeps artifacts for the repository's
artifact retention period (90 days unless the repository or its organization sets another), and
anyone signed in to GitHub who can read the repository can download them: for a public repository,
any signed-in GitHub user. Nothing goes to the author.

If you use a **local** model provider (for example, Ollama), what is sent to
that model stays on your own machine. Web tools are separate: in a task run a
local seat can fetch web pages, and can search when search is on (see "Web
search" below). A local seat's review or work, and the other legs' text, also go
to whichever hosted models the council includes.

You are responsible for reviewing and accepting the terms of the providers you
enable, and for not sending a provider data you are not permitted to share.

## Web search

Stage-1 seats of a council task run (`--intent task`) can search the web by default. A review run's
seats can only when you pass `--tools websearch`. Judges and the chair never can, except on a task
run with `--agent`, where every leg uses the engine's own agent (see the last paragraph).

A task run whose models are all local (bench, critic and chair) does not search by default. It
searches only if you set `"webSearch"` to a service, turn on one of the engine's search variables, or
pass `--tools websearch`; its seats still have `webfetch`. With at least one hosted model the run
searches by default, and its local seats can search too.

- **To whom:** [Parallel](https://parallel.ai) (`search.parallel.ai`) by default, or
  [Exa](https://exa.ai) (`mcp.exa.ai`) if you choose it. You need no key or account for either. Without a key,
  Parallel searches use its free tier.
- **With your own Parallel key** (optional): the key goes to Parallel with each search, so your searches
  are tied to your Parallel account. It goes to nobody else. When amicus tests the key, as it does when
  you save it, it sends Parallel one request with the key and amicus's name and version, and no search.
  All this is also true of a `PARALLEL_API_KEY` that is already in your environment for other work: searches
  use it, and are billed to its account.
- **With an Exa key** that you set yourself (`EXA_API_KEY`; amicus does not save one): the key is part of
  the address of each request to Exa. If a connection drops, the error with the whole key goes to the
  provider of the model that searched, and stays in amicus's own database (`amicus.db`) on your machine.
- **When:** each time a seat calls its search tool.
- **What:** the search query, which can quote your briefing or, on a run given local `--tools` or a
  review run with a copy of your repository, files the seat read. Parallel also gets a session id and
  the model's name. Exa gets the query and result options.
- **Their policies:** Parallel, <https://parallel.ai/privacy-policy>; Exa,
  <https://exa.ai/privacy-policy>. Exa's policy (as of June 29, 2026) says it uses query data to
  improve its products, including to train models, and asks people not to put personal information in
  queries.
- **To stop it:** set `"webSearch": "off"` in `~/.config/amicus/config.json`. It covers
  council seats, from the CLI and the MCP server, but not the runs named below. An upgrade does
  not change it. A run reads the setting once, when it starts: to stop searches in a run already going,
  abort it (`amicus abort <run id>`). Task seats keep `webfetch`, which fetches web addresses, and
  an address a seat writes can carry what it read.

`amicus start`, `amicus fanout` and a task run with `--agent` are outside this setting. amicus sets
no search variable for them: the engine's own search variables and its `OPENCODE_EXPERIMENTAL`
switch decide, and models on the engine's own `opencode` and `opencode-go` providers are offered
search without any variable. The variables and other rules are in
[docs/configuration.md § Web search](./docs/configuration.md#web-search-websearch).

## Page reader

Sometimes a page that a council seat opens with `webfetch` cannot be read: the site refuses or fails, the
page comes back nearly empty, or it is a PDF. amicus then asks an outside service for the page's text and
gives that to the seat.

- **When it is on:** by default, wherever the web search setting is on, also when that setting is Exa. A
  review run with `--tools webfetch` gets it too, even if its seats cannot search. It is off when web search
  is off and, by default, for a council whose models are all local. The `pageReader` setting overrides
  all of this. Only council seats that have `webfetch` use it: never the judges, the chair,
  `amicus start`, `amicus fanout` or a run with `--agent`.
- **Which pages:** one that gives an error, does not arrive in time, is over 5 MB, is a PDF, or is a web page
  (HTML, or of no stated type) with less than 200 characters of text. A page that opens normally is not sent
  to anyone. Neither is a short file of another type, or a page that asks for a sign-in (HTTP 401 or 407).
- **To whom:** [Parallel](https://parallel.ai) (`search.parallel.ai`) and
  [Firecrawl](https://www.firecrawl.dev) (`mcp.firecrawl.dev`). For a web page Parallel is asked first, for a
  PDF Firecrawl. The other one is asked only when the first gives no usable text or, for a nearly empty page,
  no more text than the page itself had. You need no key or account for either.
- **Free use:** each service has a free tier that needs no account, and amicus uses it when you have no key
  for that service. Nothing is billed for it. Each service sets the limits of its free tier and can change
  them; past them it refuses more pages for a while. With an account, each also gives some free use every
  month, and what comes after that depends on your plan there. Their prices: Parallel,
  <https://parallel.ai/pricing>; Firecrawl, <https://www.firecrawl.dev/pricing>.
- **What:** the page's address, without the part after `#`, and your key for that service if there is one.
  The request goes from your machine to the service, which then fetches the page itself and can keep a
  saved copy of it. Your briefing, your files, the model's name and a session id are not sent. But an
  address can itself say something about your question, and the seat writes it, so it can carry what the
  seat read.
- **What is never sent:** an address that holds a user name or a password; one that holds a key whose form
  amicus knows, or your own key for OpenRouter, Google, OpenAI, Anthropic, DeepSeek, Parallel, Exa or
  Firecrawl; one with a parameter whose name says it is a secret or a session id (`token`, `api_key`,
  `signature`, `sessionid` and the like); and one on your own machine or a private network, or whose host
  name your machine cannot look up. When the page redirects, this is also checked for
  every address amicus opens on the way. The service opens the page itself, though: a site can redirect it to
  another address, which amicus does not see and cannot check.
- **The limit of that check:** other secrets are recognized only by the name beside them. A secret in the path
  itself, as in some private share links, or under a name like `code` or `ticket`, is still sent. So is a local provider's
  key there, unless amicus knows its form.
- **With your own key** (optional): a Parallel or Firecrawl key goes to its own service with each page, so
  those pages are tied to that account and billed to it. This is also true of a `PARALLEL_API_KEY` or
  `FIRECRAWL_API_KEY` that is already in your environment for other work. When amicus tests a Firecrawl
  key, as it does when you save it, it asks Firecrawl (`api.firecrawl.dev`) for the account's credit balance
  and sends no page.
- **Their policies:** Parallel, <https://parallel.ai/privacy-policy>; Firecrawl,
  <https://www.firecrawl.dev/privacy-policy>.
- **To stop it:** set `"pageReader": "off"` in `~/.config/amicus/config.json`. `"webSearch": "off"` stops it
  too, unless you have set `pageReader`. A run reads the setting once, when it starts: to stop it in a run
  already going, abort the run (`amicus abort <run id>`).

The setting, the keys and the limits are in
[docs/configuration.md § Page reader](./docs/configuration.md#page-reader-pagereader).

## Update checks

Amicus uses the `update-notifier` library to check the public **npm registry**
for a newer released version. That request goes to npm — not to the author — and
does not include your prompts or personal data. You can disable it by setting the
environment variable `NO_UPDATE_NOTIFIER=1`.

## Engine preparation

The first time the OpenCode engine starts, it installs one package, `@opencode-ai/plugin`, into
its configuration folders. Amicus does this install itself, once, before the engine starts: in each
engine configuration folder that lacks the package, it adds the package, at the engine's own
version, to the folder's `package.json` and runs `npm install` there. The request for the package
goes to the **npm registry your npm is configured to use** (the public one by default; a company
mirror, for example, when your npm config names one) — not to the author — and is the request npm
makes for any package install. It carries the registry credentials your npm config holds, if any,
as any npm install does, but not your prompts, your AI provider keys or personal data. If that
folder's `package.json` already names other packages, npm installs them too, from wherever it names
them, as the engine's own install would. Without amicus's install, the engine makes the same request
itself on its first start. You can turn off amicus's own install by setting the environment variable
`AMICUS_ENGINE_PREPARE=0`; the engine then installs the package itself in each folder its own check
finds unprepared.

## Children's privacy

Amicus is a developer tool, is not directed to children under 13, and does not
knowingly collect information from anyone.

## Changes to this policy

This policy may be updated as Amicus evolves. Changes are published in this file
in the repository, and the effective date above is updated accordingly.

## Contact

Questions or concerns? Open an issue at
<https://github.com/BourbonDog/amicus/issues>.
