# Configuration Reference

`amicus setup` is the recommended way to configure Amicus. It opens a graphical wizard that validates your API keys live, lets you pick a default model from the live catalog — down to a specific model per provider, not just the family default — and saves everything to `~/.config/amicus/.env` (permissions `0600`). The environment variables below are for overrides and advanced tuning — most users only need the API keys section.

---

## API Keys

Amicus reads API keys from `~/.config/amicus/.env` and from `process.env`. Environment variables already set in your shell win; the `.env` file fills in anything unset; `auth.json` is the last fallback. Keys written by `amicus setup` are never silently overridden by something with higher priority.

| Variable | Purpose |
|----------|---------|
| `OPENROUTER_API_KEY` | OpenRouter — routes to any provider from a single key. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Direct Google Gemini access (bypasses OpenRouter). |
| `OPENAI_API_KEY` | Direct OpenAI access. |
| `ANTHROPIC_API_KEY` | Direct Anthropic access. |
| `DEEPSEEK_API_KEY` | Direct DeepSeek access. |
| `PARALLEL_API_KEY` | Optional, and not for a model: your own Parallel key for web search and the page reader (see [A Parallel key](#a-parallel-key)). |
| `FIRECRAWL_API_KEY` | Optional, and not for a model: your own Firecrawl key for the page reader (see [A Firecrawl key](#a-firecrawl-key)). |

**Running models locally?** None of the above are required — `amicus provider` configures Ollama, LM Studio, vLLM, or any other OpenAI-compatible endpoint as an additional provider at $0 marginal cost, no entry in this table needed. See [docs/usage.md § `amicus provider`](./usage.md#amicus-provider) and the `providers` key under [Config file format](#config-file-format) below. Local models also need to be loaded with enough context to fit Amicus's ~26k-token agent prompt (~32k is a safe target) — see **Running local models** in the same `amicus provider` section for the exact commands.

**Bare `provider/model` is the canonical, policy-routed form.** Amicus routes it **direct-first**:
your direct provider key when one is configured, falling back to `OPENROUTER_API_KEY`
automatically when it isn't. `openrouter/provider/model` is an **explicit override** that always
forces OpenRouter, even when a direct key exists — reach for it deliberately, or for gateway-only
vendors with no direct integration (Qwen, Grok, Mistral, GLM, …), which require this form. See
[Routing](#routing) below for the full picture (`routing.prefer`, `--gateway`, the migration
notice).

| Model prefix | Credential consumed |
|-------------|-------------------|
| `provider/model` (bare, canonical) | Direct key for that vendor if configured, else `OPENROUTER_API_KEY` |
| `openrouter/provider/model` | `OPENROUTER_API_KEY`, always |

Per vendor, the bare form's direct key is: `google/...` → `GOOGLE_GENERATIVE_AI_API_KEY`,
`openai/...` → `OPENAI_API_KEY`, `anthropic/...` → `ANTHROPIC_API_KEY`, `deepseek/...` →
`DEEPSEEK_API_KEY`.

**Inherited provider base URLs.** Amicus does not define or read `*_BASE_URL` variables for the
hosted vendors above, and it still passes the whole environment through to the OpenCode engine,
which hands them to the underlying provider SDK. `ANTHROPIC_BASE_URL` gets one extra treatment:
the SDK appends only `/messages` to it, so it must include the `/v1` path segment, and some hosts
set the `/v1`-less host-form for you — a shell spawned by Claude Code inherits it. **Since v4.6.2,
amicus detects that host-form value and carries a normalized `<value>/v1` into the engine as a
provider-config override by default** (no env var is rewritten) — see `AMICUS_BASE_URL_NORMALIZE`
above to disable it, and `amicus doctor`'s `anthropic-base-url` row to see how your current value
is being treated. Any other path (including an already-correct `/v1`) passes through unchanged.
See [troubleshooting § Every Direct Anthropic Model Fails with `"Not Found"`](./troubleshooting.md#every-direct-anthropic-model-fails-with-not-found)
for the pre-normalization failure mode and the manual fix if you've disabled the knob.

### Changing a key while the MCP server runs

The MCP server reads `~/.config/amicus/.env` and `auth.json` again at every tool call, so a key you add,
replace or remove there is used by the next run it starts, without a restart (#374). Runs already going
keep the key they started with.

- **A key from the server's own environment is not refreshed.** The `env` block of the MCP client's
  configuration, or a variable set where the client was started, wins over both files. Change it there
  and restart the MCP server.
- **The shared engine reads its keys only when it starts.** If it is idle when a headless run finds new
  keys, it is closed and a new one starts. While it is busy with runs that use the old keys, new headless
  runs start a process of their own.
- **A key removed from `.env` falls back to the one in `auth.json`**, when there is one there.
- If either file exists but cannot be read, the keys stay as they are and the next tool call tries again.

---

## Output budget (`outputBudget`)

Each council leg reserves a `max_tokens` allowance before the model runs. Amicus previously handed
OpenCode no per-model limit at all, so OpenCode's own fixed default — **32,000** — governed every
leg regardless of the model's real ceiling.

That reservation is not free. OpenRouter validates it against your remaining credit *before* serving,
so a leg that would have emitted 800 tokens gets refused outright for asking to reserve 32,000:

```
This request requires more credits, or fewer max_tokens.
You requested up to 32000 tokens, but can only afford 354
```

`outputBudget` sets the reservation, in either direction. Every leg reserves
`min(outputBudget, that model's real ceiling)` wherever a ceiling is known — by the Amicus catalog
(a per-model `limit` descriptor) or, failing that, by the engine's own catalog (every engine Amicus
starts gets `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` set to the budget) — except on the direct
`openai` route, which carries no reservation field at all (M5/M13/M22). A model neither catalog
knows receives the budget itself, exactly as it received the raw 32,000 before.

If you set `outputBudget` on 4.9.3, one thing changes on upgrade: a budget below 32,000 now also
reaches routes the catalog cannot clamp — an unrefreshed direct row (other than `openai`, which no
budget reaches — M13/M22), a local-provider model, anything the catalog lacks — which 4.9.3 left at
the engine's 32,000. Those legs reserve `min(budget, the ceiling the engine's own catalog knows)`
(K12: 8,000 on a bare kimi row), or the budget as-is where the engine knows the model no better
(K13).

Setting `outputBudget` can only make the `--thinking` guard stricter or leave it unchanged, never
looser: the guard reads the engine's own row for the model, not the descriptor a budget makes Amicus
write, so whether a level is declared is decided identically with and without a budget. The one
refusal a budget can add is `VARIANT_OVER_BUDGET` — a declared level whose own thinking budget would
push the reservation past the budget — and that check exists only because a budget was set (council
#235 r3).

| Setting | Values | Default | Effect |
|---------|--------|---------|--------|
| `outputBudget` (config.json, top-level) | positive integer | *unset* | Per-leg output reservation, clamped to each model's real ceiling wherever one is known. Unset means no limit is sent and no engine flag is set — OpenCode's 32,000 default applies, exactly as before. |
| `modelsDevCeilings` (config.json, top-level) | `true` / `false` | `true` | Fill direct-provider context/ceiling numbers from models.dev at refresh. Set `false` to never contact models.dev; the anthropic / deepseek direct rows then carry no ceiling in the Amicus catalog and are clamped by the engine's own catalog instead (Google publishes its own ceiling and OpenRouter rows keep OpenRouter's); the direct `openai` rows send no output reservation at all regardless (#218 PR 4). |

`modelsDevCeilings` is the opt-out for the one third-party lookup a refresh makes. Only a literal
`false` turns it off; the key being absent means it runs. Even with it on, the call is **skipped
automatically when no candidate row is missing a number** — a refresh with nothing to fill never
contacts models.dev at all. `amicus models --refresh` names whichever of those happened on its
`Ceilings:` line.

Set it by hand-editing `~/.config/amicus/config.json`:

```json
{ "outputBudget": 8000 }
```

`amicus doctor`'s `output-budget` row then says what the value reaches: how many of your alias
routes the catalog can clamp it to, whether an `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` you exported
yourself is being honoured or overridden, and a malformed value in either place — the engine falls
back to 32,000 *silently* on those (measured), so the doctor row is where it surfaces. Both that
row and the `OUTPUT_LENGTH` death reason quote your ambient value **bounded to 96 characters**
(#257 R-X43 — a longer one is shown truncated with an ellipsis), while the plain-positive-integer
check that decides which arm they report reads the raw bytes the engine actually saw.

Five things worth knowing before you set it. Every number below was measured on the wire by
`scripts/probe-max-tokens.js` against the pinned engine, or read in the pinned binary where it says
so; the row ids refer to the four probe tables filed in `BACKLOG.md` under "v4.9.4 records" (#218
P1, PR 2, PR 3 and PR 4).

- **Above 32,000 it is the engine flag doing the work.** OpenCode computes
  `Math.min(limit.output, OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX)` with the flag defaulting to
  32,000 (read in the pinned binary; the rows below are its wire effects), so Amicus sets that
  flag to your budget for every engine it starts — around the spawn only. It never lands in
  your shell, and a value you exported yourself is honoured untouched when `outputBudget` is
  unset and overridden (for Amicus-started engines only) when it is set. A budget of 100,000 on a
  model with a 943,718 ceiling reserves 100,000 (K6); on a model whose ceiling is 64,000 it
  reserves 64,000 (K5). The flag is experimental on the engine's side, and a malformed value is
  ignored without a word (D1/D2): CI runs the probe's flag rows on every push, and the full matrix
  is re-run and re-filed after every engine bump. An SDK bump is covered by a test that drives the
  real SDK against a fake engine and checks the flag reached the spawn.
- **It clamps best with a catalog that knows each model's ceiling.** Run `amicus models --refresh`
  after setting it. OpenRouter rows carry OpenRouter's own ceiling and Google rows carry Google's;
  the direct `openai` / `anthropic` / `deepseek` rows — and any other row whose number the provider
  left empty or unusable — are filled from [models.dev](https://models.dev) at refresh. models.dev
  fills a field only where the provider gave no usable positive integer (a null, a zero, a negative
  or a malformed number), and never overwrites a usable provider value; the `openrouter/openrouter/*`
  meta-routers and local-provider rows are never filled at all. The refresh output says how many
  rows were filled or why none could be. One route no budget reaches: the direct `openai` provider —
  the engine drives it through the Responses API, whose request carries no output-limit field at all
  (M5 bare; M13 with the descriptor and the flag both at 8,000; M22 for gpt-4o), so neither lever
  changes what goes out there; `doctor` lists those routes apart from the clamped and unclamped
  counts. A route the Amicus catalog cannot clamp still gets the budget through the engine flag,
  clamped by the engine's own catalog where it knows the model (K5: 100,000 → 64,000 on a bare haiku
  row; K12: 8,000 on a bare kimi row, passed through under its ceiling); a model neither knows
  receives the budget as-is (K13). That is the one way a raised budget can fail where the 32,000
  default did not: a custom or local model neither catalog knows is asked for the full budget, and a
  provider that enforces its ceiling refuses the request — loudly, with the provider's own error on
  the leg, never silently. `amicus doctor` names such routes; lower the budget if you have one, or
  give the model a catalog entry.
- **A thinking variant leaves the budget alone on every route but one.** `--thinking` now reaches
  the engine (#218 PR 4) as its `variant` field, and the probe measured the reservation with a
  variant in play on each provider whose request carries one (the direct openai route carries
  none — M5/M13/M22): OpenRouter (M1: 8,000 stays 8,000 under `low`; M9: OpenRouter's Anthropic
  row sends 32,000 with `high` on both of the engine's catalogues — a variant adds nothing there),
  direct Google (M15: 8,000), direct DeepSeek (M16: 8,000) and an adaptive-thinking Anthropic model
  (M10b: `claude-sonnet-5` at 8,000) all hold it. The one shape that does not is a direct
  Anthropic variant declared as `thinking: {type: 'enabled', budgetTokens: N}` — today Haiku 4.5
  (`high` 16,000, `max` 31,999) and Opus 4.5 (16,000 for `low`, `medium` and `high`) — where the
  engine adds N on top (M2, measured on Haiku: 24,000 + 16,000 = 40,000; K2 — Opus 4.5 declares
  the same `enabled` + `budgetTokens` shape, M0, and is refused under the same condition) and clamps the sum
  to the model's ceiling (K3/K4/K10). Amicus cannot lower the descriptor by N before the spawn (N
  is the engine's own number, read only from a running engine, and nothing changes a descriptor
  afterwards — a runtime `PATCH /config` is accepted, changes nothing the engine serves, and
  writes a `config.json` into the engine's working directory, M3/M4/M11), so with a budget below
  that model's ceiling such a leg is **refused before anything is sent**, with the reservation it
  would have made and three ways out: raise the budget to at least the ceiling (the sum is then
  clamped to it, K4), route the model through OpenRouter (M1, M9), or use an adaptive-thinking
  model (M10b). With no budget set the engine's own behaviour applies (32,000 + N, H3/H4). The
  exact fit — a descriptor lowered by N lands the sum exactly on the budget (M17: 8,000 + 16,000
  = 24,000) — is filed in the BACKLOG as the follow-up it would take.
- **The reservation comes out of the context window.** Input plus `max_tokens` has to fit the
  window, and the engine subtracts this same reservation from the window before it decides to
  compact (read in the pinned binary's `SessionCompaction.isOverflow`, not wire-measured: that is
  the branch for a model without `limit.input`; a model with one loses at most 20,000, and a
  `compaction.reserved` config overrides both). A budget of 100,000 leaves a 131,072-context
  model 31,072 tokens for the prompt. `amicus doctor` warns when a budget takes at least half of
  any alias route's window.
- **When a leg hits it, the run says so.** The engine records `finish: 'length'` on the leg's
  assistant message whenever the provider stopped at the reservation (A, H1, L1–L4 — both provider
  families). A leg whose finalized message carries **no answer text** — the whole reservation went
  to reasoning, the #218 "Mode 2" rows (32,000 reasoning, 0–2 output, $0.63 billed) — now ends
  `error` with a reason starting `OUTPUT_LENGTH:` that carries the engine's reasoning/output counts
  for the leg and the budget in force (or the ambient `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` the
  engine was started with, when no budget is set); it used to end `complete` with an empty summary
  or, when the provider streamed the reasoning, with its *thinking* promoted to the review (L2/L4).
  A council gives such a Stage-1 seat one retry at double the budget (see
  [When a seat runs out of room](#when-a-seat-runs-out-of-room) below); a retry at the same budget
  is never requested, though the engine's own ceiling can still clamp the doubled one (same
  section). This key is the lever for a seat the retry cannot help.
  A message with reasoning, no text and a finish other than `'length'` (typically `'stop'`, sometimes
  absent) is a different shape — it completes with its reasoning promoted to output, and since
  4.14.0 a council treats that leg as no deliverable (#257): the once-only retry
  fires and the leg document carries `promoted: true`.
  A leg whose finalized message carries answer text keeps its review — the answer text (a tool
  loop's earlier answer text included; reasoning an earlier message promoted as a stand-in is
  dropped the moment real answer text arrives) — and a council prints a `Note:` on the
  `output-truncated` channel — informational, the exit code does not move — and marks the review as
  cut in the chair packet's header. The counts are reported, never decided on: on OpenAI-compatible
  routes the engine subtracts reasoning from completion (L3: 8 = 40 − 32); on the direct Anthropic
  route it reports no split (L4: 24,000 output / 0 reasoning). Two limits: a leg whose hidden
  reasoning outlasts the no-output backstop window dies under `NO_OUTPUT_BACKSTOP` first (the
  message has not finalized yet), and the Note is Stage-1 only — a judge, chair or debate leg cut at
  its reservation gets the death name but no Note. Separately, L5 settles the catalog question PR 2
  parked: a descriptor above the engine's own ceiling is clamped to that ceiling with a thinking
  variant (K10: 70,000 + 31,999 → 64,000) and without one (L5: 70,000 + flag 100,000 → 64,000 on
  haiku), so a catalog row whose ceiling exceeds the engine's is harmless on the
  wire. It is not harmless to #218 PR 4's `VARIANT_OVER_BUDGET` fit, which judges against the
  ceiling **Amicus's own catalog** carries for the model — its row's `maxOutputTokens`, the
  number a budget-derived descriptor is clamped TO, not the value that descriptor carries —
  because once a budget is set `/config/providers` echoes that descriptor back (M3) and the
  engine's own ceiling is no longer readable there. (With no row for the model the fit falls back
  to the dump's own value, which is then the engine's own ceiling — the descriptor was bare,
  K5/K12.) A divergence therefore costs something in BOTH directions. A row ABOVE the engine's
  ceiling can refuse a leg the engine would have run: a haiku row of 100,000 with `outputBudget`
  70,000 refuses `high` on an 86,000 reservation it would never have made, where K10 just above
  measures the engine clamping that same 70,000 descriptor — under a LARGER 31,999-token
  variant — to 64,000, comfortably under the budget. A row BELOW it goes silent for any budget
  between the two: the guard is `budget < ceiling`, so no fit runs; the descriptor Amicus writes
  is the row itself (`min(ceiling, budget)`) and the engine adds N on top of THAT, so the leg
  overshoots the budget whenever N exceeds the gap. The two catalogs can disagree without either
  being stale in the ordinary sense: the engine serves its bundled catalogue until its startup
  models.dev fetch lands, which moved a measured ceiling by 104,858 tokens (kimi 1,048,576 cold
  vs 943,718 warm), so `amicus models --refresh` can open the gap rather than close it. No
  `doctor` row detects either direction: `output-budget` compares no ceiling against the engine's
  (it counts the routes with a known catalog ceiling, and warns only on starvation or a route
  without one), and `catalog` is an age heuristic that compares no numbers.

This addresses reservation *rejections* and *clips*. It does **not** stop a reasoning-heavy model
from spending its whole allowance on reasoning and emitting nothing — that is governed by reasoning
effort — which `--thinking` now delivers to the engine as its `variant` field (#218 PR 4), checked
against what the model declares before anything is sent, on solo and fanout legs; a council seat has
no effort knob yet (filed).
Lowering the budget makes such a leg fail faster and cheaper; raising it gives the reasoning more
room; neither makes it produce output — but since #218 PR 3 the failure is at least *named*: the leg
ends `error` with an `OUTPUT_LENGTH:` reason instead of `complete` with nothing, or with its thinking
as the review (see [Troubleshooting](./troubleshooting.md#headless-leg-fails-with-output_length)).

### When a seat runs out of room

A council seat that dies `OUTPUT_LENGTH` (it spent its whole output reservation and returned no
answer) is relaunched once, at **double** the budget it ran at. This covers a Stage-1 bench seat, the
critic and a lens. Judges and the chair get no larger-budget retry (a promoted judge still gets its
own once-only relaunch, at the same budget).

- **The budget it doubles** is the one the seat's engine was started with: your `outputBudget`;
  failing that, an `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` you exported yourself, if it is a plain
  whole number; failing that, the engine's 32,000. So 32,000 becomes 64,000. Where Amicus's model
  catalog knows the model's output ceiling, the retry runs only if that ceiling is at least double
  the budget in force. That rule reads Amicus's catalog. The engine applies its own ceiling for the
  model as well, taken from its own copy of the models.dev catalog, which can differ from Amicus's
  and can change once the engine's live fetch of it lands (measured: probes K10 and L5 in
  `scripts/probe-max-tokens.js`, and the cold and warm engine ceilings recorded in the `$comment` of
  `.github/amicus-ci-aliases.json`). So a retry the rule lets through can still be reserved below the
  doubled figure, down to near the original budget, and die again. Where the ceiling is unknown
  (no catalog entry for the model, or a CI runner, which has no catalog at all), Amicus requests the
  doubled figure as it is: that retry can be clamped the same way, so it can be wasted, and it is
  billed either way. In every case the seat's note, its `data.outputBudget` and its spend-ledger row
  name the budget Amicus requested, not the one the engine reserved.
- **The retry runs on one engine of its own**, started with the doubled budget for the whole retry
  (every seat it retries shares it) and closed afterwards. Before any seat is launched on it, that
  engine is verified exactly as the run's own engine is: the council agents must be rendered as
  registered, and the seat tools are checked against the tools it declares. The run's other legs keep their
  reservation. It runs after the ordinary retries, with the seat's own briefing. Its wave id ends
  `-s1o1` (bench), `-c1o1` (critic) or `-l<i>o1` (lens).
- **It does not run**, and the seat's note says which of these applies, when the budget the seat ran
  at is not known (the run's shared engine never started); when that budget is at or above the model's
  known output ceiling, so doubling cannot help; when the model's known output ceiling is above that
  budget but less than double it (the note ends `this model's output ceiling is less than double the
  budget in force`); when `--max-cost` has no room left for it; when the
  retry's engine did not start; or when the retry's engine could not be verified. In the last two
  cases nothing is launched on it, and one more `Notice:` gives the engine's own error. The
  `--max-cost` case covers both a run already at its ceiling and a retry the pre-launch estimate
  refuses, which is the usual way it shows up because that estimate is taken at the doubled budget:
  either way the seat's note ends `its retry at a larger output budget was skipped: --max-cost has
  no room left for it`, nothing was launched or billed for it, and a refused launch also prints the
  run's ordinary budget-refusal notice.
- **If it works**, the seat is healed like any other retried seat and the `Recovered:` line says
  how: `... and was relaunched once at 64000 output tokens`. The run exits 0, unless the healed
  review has no valid findings block and its findings repairs fail too. Those repairs (`-p<N>`) run
  at the same doubled budget, on one more engine of their own, started at that budget and verified
  exactly as the retry's was. It is started only when such a seat is about to launch a repair, is
  shared by every such seat in the run, and is closed after the last repair; the pre-launch cost
  estimate and each repair's spend-ledger row use the doubled budget too. The engine is started
  before that estimate is taken, so it can be started with nothing launched on it and nothing
  billed. When `--max-cost` has no room for a repair's estimate at the doubled budget, that repair
  is not lost: nothing was launched or billed at the doubled budget, and the same repair (same wave
  id) is launched once more on the run's own engine at its budget, exactly as any other seat's
  repair is. A `Note:` says so (`seat <seat>'s findings repair <run>-p<N> ran at the run's own
  budget, not at 64000 output tokens — --max-cost had no room for its estimate at 64000 output
  tokens …`); it does not change the exit code. The seat's later repair goes straight to the run's
  budget, since the doubled estimate would only be refused again. Only if `--max-cost` has no room
  at the run's budget either is the repair refused before launch, as any repair can be, with the
  `raise --max-cost` remedy. The attempt refused at both budgets reads `<run>-p<N> was refused
  before launch: --max-cost had no room for its estimate, at 64000 output tokens or at the run's
  own budget`; a later attempt that went straight to the run's budget and was refused there reads
  the plain `<run>-p<N> was refused before launch: --max-cost had no room for its estimate`. If that engine does not start or cannot
  be verified, the repairs run on the run's own engine at its budget instead, as before, and the
  run's log carries a warning with the engine's error (`Findings-repair engine did not start — the
  repairs run on the run's own engine`, or `Findings-repair engine failed verification — closed, the
  repairs run on the run's own engine`). Repairs of every other seat are unchanged. Then a later `Notice: seat <seat>'s findings did not reach the tally — …` corrects the
  `Recovered:` line and says where the repairs ran: `its review was retried and its repairs ran with
  64000 output tokens requested, on an engine started at that budget`; or, after a refused repair
  engine, `its review was retried with 64000 output tokens requested and its repairs ran on the
  run's own engine, started at 32000, because the repair engine at 64000 did not start: …` (`ran at
  the run's own budget` when that is not known); or `… and no findings repair ran` when `--max-cost`
  left room for none. All are budgets requested, which the engine may clamp. The run exits 2. See
  [A Seat's Findings Did Not Reach the Tally](./troubleshooting.md#a-seats-findings-did-not-reach-the-tally).
- **If it dies too**, the seat is lost like any other dead seat. There is no third attempt. The
  first attempt keeps its `superseded` row in the run's records. Whatever the retry died of, the
  seat's note names the reservation it was retried at (`its once-only retry at 64000 output tokens
  also ended ...`) and its `data.outputBudget` carries the number.

If you have already set `outputBudget`, the retry doubles that number: with 64,000 set, the retry
asks for 128,000. OpenRouter checks the reservation against your remaining credit before it serves,
so a retry can be refused for credit even where the first attempt was not. A refused retry is a lost
seat, with the provider's refusal as its reason and the reservation it asked for named beside it.
The first attempt is paid for either way. A council or fanout leg's row in the spend ledger
(`amicus spend --rows`) records the budget its engine was started with as `outputBudget`, so the
retry's `-s1o1` row shows the doubled figure. The field is absent when the engine stated no budget
(no `outputBudget` configured, so the engine's 32,000 default or an exported
`OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` governed), on rows written before this change, and on
`start`, `continue` and `resume` rows.

---

## Routing

`routing.prefer` in `config.json` sets the global default gateway policy; `--gateway` (CLI) or the
MCP `gateway` param overrides it per call.

| Setting | Values | Default | Effect |
|---------|--------|---------|--------|
| `routing.prefer` (config.json) | `"direct"` \| `"openrouter"` | `"direct"` | Global default: prefer the direct provider key when one exists, or always prefer OpenRouter. |
| `--gateway <mode>` (CLI, all commands that resolve a model) | `auto` \| `direct` \| `openrouter` | `auto` | Per-call override. `auto` means direct-first (honors `routing.prefer`); `direct`/`openrouter` force a specific gateway for this call and error if the required key is missing. |
| `gateway` (MCP: `amicus_start`, `amicus_continue`, `amicus_fanout`) | `"auto"` \| `"direct"` \| `"openrouter"` | `"auto"` | Same semantics as `--gateway`, for MCP callers. |

There is no `amicus setup` wizard step for `routing.prefer` yet — set it by hand-editing
`~/.config/amicus/config.json`'s top-level `routing.prefer` field (see the config.json example
below).

**One-time migration notice.** If you hold both an OpenRouter key and a direct key for a vendor,
the first launch that resolves a bare canonical id to that vendor via direct-first auto-routing
prints a one-time notice, e.g.:

```
Routing openai via direct API (previously OpenRouter).
Set routing.prefer: "openrouter" (or use --gateway openrouter) to restore.
```

The notice fires once per vendor (tracked in `config.json`'s `routing.migration_notified` map) —
not on every launch, and not when you explicitly chose the gateway with `--gateway`. Set
`routing.prefer: "openrouter"` (or pass `--gateway openrouter` per call) to keep routing everything
through OpenRouter as before.

### Cost tier

`routing.tier` is your standing answer to "when a vendor offers several models, which end of its
range do you want by default?" It lives under `routing` for filing reasons only — **it does not
change how a call is routed**, and it is not a gateway knob. Its one and only effect is which row
the **cost-aware default picker** preselects (`src/utils/provider-default-picker.js`).

| Tier | Means | Example (Anthropic) |
|---|---|---|
| `"frontier"` | the most capable / most expensive of the vendor's line | `claude-opus-*` |
| `"balanced"` | the middle of the range — **the default** | `claude-sonnet-*` |
| `"economy"` | the cheapest of the line | `claude-haiku-*` |

Absent, misspelled or set to anything outside those three, the tier **coerces silently to
`"balanced"`** — a junk value never errors and never blocks a launch. Per-vendor tier resolution
lives in `src/utils/model-tiers.js`; when a vendor's catalog has no model matching the tier, the
picker falls back to the cheapest priced row, then the first row.

**`routing.tier` is hand-edited only.** No wizard step, CLI command or GUI control writes it — set
it yourself in `~/.config/amicus/config.json` (the same rule as [`maxCostPerMtok`](#cost-gate)
below):

```jsonc
{ "routing": { "prefer": "direct", "tier": "economy" } }
```

**Where the picker actually runs.** It offers you that vendor's models, priced, with the tier's pick
flagged as recommended, and writes your choice to `aliases.<vendor>` (seeding `config.default` when
that is still unset). Three surfaces reach it:

- `amicus key <provider> <key>` — after a successful **cloud**-vendor key save (local-provider
  bearer saves skip it).
- `amicus setup` — the readline wizard runs it once per keyed provider, in detection order.
- The **Electron setup window** — the same picker, with a family → model drill-down.

Non-interactively (`--json`, `--quiet`, or no TTY) the picker takes the recommended pick silently and
prints a one-line summary instead of prompting. It is also a graceful no-op for `openrouter`, which
is a gateway rather than a model vendor.

**`routing.tier_onboarded`** is bookkeeping, not a setting: a boolean written automatically the
first time `amicus start` prints the one-time tip pointing existing users at the picker
(`src/utils/start-helpers.js`). The tip only fires on an interactive run that already has a direct
provider key and has not used the picker yet, and the flag is set only when the line actually
printed — so a `--json` run never burns it. Don't hand-edit it; delete it if you want the tip once
more.

---

## Behavior

| Variable | Purpose | Default |
|----------|---------|---------|
| `LOG_LEVEL` | Log verbosity: `error` \| `warn` \| `info` \| `debug`. Keep `error` (the default) for clean LLM consumption; use `debug` to diagnose poll issues. | `error` |
| `AMICUS_CONFIG_DIR` | Override the config directory — aliases, model catalog, session index, run records. Not the saved keys: `AMICUS_ENV_DIR` moves those. Useful for isolated test environments. Use an absolute path: with a relative one an install cannot copy an edited `MODEL-NOTES.md` there, so it leaves that file as it was, without the new notes. | `~/.config/amicus` |
| `AMICUS_MACHINE_TOKEN_DIR` | Where amicus keeps this machine's token, which tells its own process records from another machine's. A local folder on purpose: `AMICUS_CONFIG_DIR` does not move it, and copying or syncing it between machines defeats the check. | `%LOCALAPPDATA%\amicus` (Windows), `~/Library/Application Support/amicus` (macOS), `$XDG_STATE_HOME/amicus` or `~/.local/state/amicus` |
| `AMICUS_ENGINE_PREPARE` | Set `0` to turn off amicus's own one-time preparation of the engine (it installs the engine's `@opencode-ai/plugin` package into its config folders before the first start). Nothing is written, nothing is printed, and `amicus doctor` reports the row as off; the engine then installs the package itself on its first request, except in a folder an earlier preparation left unfinished that already passes the engine's own check, which the engine skips (finish it with `amicus doctor --fix` before turning preparation off). Only the literal `0` counts. See [Preparing the engine](./troubleshooting.md#preparing-the-engine). | *(unset)* |
| `AMICUS_ENV_DIR` | Override just the `.env` file directory (keys only). The legacy `SIDECAR_ENV_DIR` name was removed in v2.0.0 — only `AMICUS_ENV_DIR` is read now. | `~/.config/amicus` |
| `AMICUS_FANOUT_MAX_LEGS` | Cap the number of concurrent legs in a single fanout wave. Protects against accidental runaway costs when `--models` is a long list. Non-positive or non-integer values fall back to the default. | `10` |
| `AMICUS_MCP_CLIENT` | Force the MCP server's `--client` value (`code-local`, `code-web`, or `cowork`) instead of auto-detecting it from the caller's MCP `initialize` handshake (`clientInfo.name`). Invalid values are ignored (with a warning) and detection proceeds normally. Note: `code-web` requires an explicit `--session-dir` and is not usable for MCP-spawned sessions. | auto-detected |
| `AMICUS_MAX_SESSIONS` | Maximum number of concurrent sessions the shared OpenCode server (`src/utils/shared-server.js`) will track before rejecting new ones. Renamed from `SIDECAR_MAX_SESSIONS` in v2.0.0. | `20` |
| `AMICUS_BASE_URL_NORMALIZE` | Set `0` to stop amicus from carrying a host-form `ANTHROPIC_BASE_URL` into the engine as `<value>/v1`. Host-form is the Anthropic-SDK convention (the SDK appends `/v1`); OpenCode treats the value as a full prefix, so unnormalized host-form 404s every direct-Anthropic leg. | `1` |
| `AMICUS_NO_NETWORK_PROBES` | Set `1` to turn off the live provider probes `amicus doctor` runs AND the weekly background catalog refresh + the once-a-day alias notice (#238 D5). Only the literal `1` counts. | *(unset)* |
| `AMICUS_TREE_MAX_FILES` | Most files a seat tree copy (`council run --tree`, `--tree-ref`, `--tree-from`, or the review default inside a git repository) may hold before it is refused (a typed flag) or skipped with a Notice (the review default). Positive whole numbers only; any other value is ignored and the default kept. | `20000` |
| `AMICUS_TREE_MAX_MB` | Most megabytes a seat tree copy may hold, with the same rules. See [docs/council.md § Seats read a copy of the repository](./council.md#seats-read-a-copy-of-the-repository). | `200` |
| `AMICUS_TRUST_PROJECT_CONFIG` | Trust project-level engine configuration (see below). `1` or `true` trusts; `0`, `false` or empty does not; any other value is treated as not trusted. | *(unset)* |

### Project-level engine configuration

Project-level engine configuration is no longer loaded unless trusted. "Project-level" means an
`opencode.json`, `opencode.jsonc` or `.opencode/` directory in the project directory or in any
parent up to the repository root. Your global configuration (`~/.config/opencode/`) still loads,
and so does a file you name with `--mcp-config <path>`.

- Untrusted (the default): Amicus starts the engine with `OPENCODE_DISABLE_PROJECT_CONFIG=1`, and
  does not read MCP servers from the project's `opencode.json`.
- Project instruction files: when a project is not trusted, its instruction files (`AGENTS.md`,
  `CLAUDE.md`, `CONTEXT.md`) at the project root and in its parents are not loaded by the engine
  either (the engine's behaviour, read in its source; Amicus does not verify it), and Amicus prints
  no notice for these files. Instruction files in subdirectories are different: the
  engine still attaches a subdirectory's `AGENTS.md` when a file in that directory is read, trusted
  or not, so that text from the project still reaches the model.
  Measured: with project configuration not loaded, a relative `instructions` entry in your global
  engine configuration no longer resolves against the project directory; use an absolute path
  (or trust the project) if you relied on that.
- Council seats: a trusted project's `opencode.json` can add `external_directory` entries to a
  council seat's agent (measured: a later entry that allows a folder widens the seat). Any entry
  that allows or asks for a folder makes `council run`'s launch check refuse the run before any seat starts.
  A seat tree copy (`council run --tree`) holds no engine configuration at all: `opencode.json`,
  `opencode.jsonc` and `.opencode` are left out of it.
- To trust a project, use one of these (the first one that is set decides):
  1. `--trust-project-config` on the command line (CLI only). The bare flag, `=true` and `=1`
     trust. `=false`, `=0` and `--no-trust-project-config` are an explicit no: an explicit false
     on the command line overrides the environment and the config. Any other value is a usage
     error, and so is giving the flag twice with one trust and one no (whatever the order). The
     flag is accepted only by the commands that start the engine (`start`, `continue`, `resume`,
     `fanout`, `council run`, `models --check --live`); on any other command it is a usage error;
  2. `AMICUS_TRUST_PROJECT_CONFIG`: `1` or `true` trusts; `0`, `false` or empty does not; any other
     value is treated as not trusted;
  3. `"trustProjectConfig": true` in `config.json`; `false` does not trust, and any non-boolean
     value is treated as not trusted.

  The environment variable and the config key trust every project, including any directory an MCP
  tool call names as its project.
- The MCP server honours only the environment variable (in the server's own environment) and the
  config key; a flag on a command an MCP tool starts is not honoured.
- If your own environment already sets `OPENCODE_DISABLE_PROJECT_CONFIG` (to `1` or `true`), that
  setting is respected: project-level configuration stays ignored even when you trust the project,
  and the notice says so.
- When project-level configuration was present and ignored, a one-line `Notice:` on stderr names
  what was ignored (file kinds only) and how to trust the project. When a trust setting was present
  but could not be applied, the notice says why, even when there was nothing to ignore. Nothing is
  printed when there was nothing to ignore and no trust setting failed to apply.
- Under `--json`, the same sentence (without its `Notice: ` prefix) is also an entry of the
  top-level `notices` array of the document on stdout: the run, wave or council-run document, or
  the error envelope when the command is refused.
- Under the MCP server the notice says that project-level configuration was not loaded and that
  the person running Amicus can choose to trust the project (pointing here); it names no flag,
  variable or key. The result of `amicus_start` (on the shared engine or a CLI child),
  `amicus_resume`, `amicus_continue`, `amicus_fanout` and `amicus_council_run` carries it once: as
  the one entry of a `notices` array in the tool's JSON and as one text line. A tool that runs a
  CLI child also writes it to that run's `debug.log`, and on the shared engine a trust setting that
  could not be applied is also written once per distinct reason to the MCP server's own stderr,
  which your MCP client keeps in its server log.
- The MCP shared server reads the setting when it starts: restart the MCP server after changing it.
  Until then, an `amicus_start` result served by that engine describes what the engine does (for
  example that project-level configuration is loaded for the call) and says that restarting the MCP
  server applies the current setting.

---

## Web search (`webSearch`)

Stage-1 seats of a council **task** run (`--intent task`) can search the web by default, through
[Parallel](https://parallel.ai). No search key is needed; [your own](#a-parallel-key) raises the
limit. Review runs do not get search unless you
pass `--tools websearch`. Judges and the chair never get it, except on a task run with `--agent`,
where every leg uses the engine's own agent (below). A run whose seats can search says so in one
`Notice:`.

A task run whose models are all local (bench, critic and chair) gets no search from the default. It
searches only if you set `webSearch` to a service, turn on one of the engine's search variables, or
pass `--tools websearch`. With at least one hosted model the run searches by default, and its local
seats can search too. A provider you added yourself counts as local wherever its server is, and a
model whose provider amicus does not recognize does not count as hosted.

**What is sent.** The seat writes the search queries, and they can quote your briefing or, on a run
given local `--tools` or a review run with a copy of the repository, files the seat read. Parallel
also gets a session id and the model's name. Exa gets the query and result options. Each service's
privacy policy is linked from [PRIVACY.md](../PRIVACY.md#web-search).

**To turn it off**, put this in `~/.config/amicus/config.json`:

```json
{ "webSearch": "off" }
```

It covers council seats, from the CLI and the MCP server, but not `amicus start`, `amicus fanout` or a
task run with `--agent` (below). An upgrade does not change it. It also turns off the
[page reader](#page-reader-pagereader), unless you have set `pageReader`. Task seats keep `webfetch`, which
fetches web addresses. A run reads the setting once, when it starts:
to stop searches in a run already going, abort it (`amicus abort <run id>`).

| `webSearch` | Effect |
|---|---|
| not set | Parallel (none for an all-local run), unless your engine variables say otherwise (below). |
| `"parallel"` or `"exa"` | That service. |
| `"off"` or `false` | No search. |
| any other value, or a config file that is empty or that amicus cannot read | No search, and a `Notice:` says so. |

When amicus has to replace an empty or broken config file, it cannot tell whether that file had search
off, so the new file has `"webSearch": "off"` and a `Notice:` says so. Remove that line to search
again.

The engine's search variables are `OPENCODE_ENABLE_PARALLEL`, `OPENCODE_ENABLE_EXA`, and the legacy
`OPENCODE_EXPERIMENTAL_PARALLEL` and `OPENCODE_EXPERIMENTAL_EXA`. With no `webSearch` setting, they
count:

- Once you set one of these four, search is on only if a variable turns a service on.
- `OPENCODE_EXPERIMENTAL=1`, the engine's broad switch for experimental features, turns a service on too
  (Exa). It is not a choice of search, so an all-local run still gets none from it.
- `OPENCODE_ENABLE_EXA=1` keeps Exa.
- `OPENCODE_ENABLE_PARALLEL=0` turns search off, unless another of these variables turns a service on.
- While search is on, `OPENCODE_WEBSEARCH_PROVIDER` (`exa` or `parallel`) picks the service. It is not
  one of the search variables: with none of them set, `exa` there only moves the default to Exa.
- Do not leave a search variable or `OPENCODE_EXPERIMENTAL` empty, and write the value in lower case
  (`off`, not `OFF`): otherwise the engine will not start. The one exception is an empty
  `OPENCODE_ENABLE_PARALLEL`, which counts as not set when a council run searches by default.

The `webSearch` setting wins over these variables. They must be real environment variables (for the
MCP server, for example, the `env` block of the MCP client's configuration):
`~/.config/amicus/.env` holds keys only and does not carry them.

The setting governs council seats. `amicus start`, `amicus fanout` and a task run with `--agent` use
the engine's own agents. amicus sets no search variable for them: the engine's search variables
and `OPENCODE_EXPERIMENTAL` decide, and models on the engine's own `opencode` and `opencode-go`
providers are offered search without any variable.

`--tools websearch` while search is off is refused before anything is launched. A search the service
refuses because there were too many (HTTP 429) is reported to the seat that asked, and the run prints
one `Note:` with the count; amicus does not switch to the other service.

### A Parallel key

Without a key, Parallel takes only so many searches. A key of your own raises that limit, and your
searches are then billed to your Parallel account: $1 to $5 per 1,000 searches when checked on
2026-12-27. The [page reader](#page-reader-pagereader) uses the same key, at $1 to $5 per 1,000 pages when
checked on 2026-12-28. amicus does not count that money: it is not in a run's cost, and `--max-cost` does not
limit it.

Get a key at [platform.parallel.ai](https://platform.parallel.ai), then:

```bash
amicus key parallel <key>        # test it and save it
amicus key parallel --remove     # remove it
```

The setup window (`amicus setup`) takes the key too, under "Web search and page reader (optional)". Use the window if
you have a local provider named `parallel`, because `amicus key parallel` is then about that provider's key.

- **The test is free.** amicus sends Parallel one request with the key and no search. A key Parallel
  refuses is not saved. A key that could not be tested, because you are offline or Parallel gave no
  answer within 10 seconds for example, is saved, and amicus says so.
- **Where it goes.** The key is kept in `~/.config/amicus/.env` beside your provider keys, and is sent
  to `search.parallel.ai` with each search that goes there, from any amicus command, with each page the page
  reader asks Parallel for, and to nobody else.
- **It changes no setting.** Saving a key turns nothing on and does not change the service. amicus says
  what uses the key now and, when nothing does, what to set.
- **Your environment wins.** If `PARALLEL_API_KEY` is set there, that key is used, not the saved one.
  This includes a key you set there for other work: searches and the page reader use it and are billed to its
  account.
- **A local provider can hold the name.** One named `parallel` that you set up with an earlier version keeps
  its own key under `PARALLEL_API_KEY`. amicus does not send that key to Parallel. If you also set
  `PARALLEL_API_KEY` in your environment, that value goes to the provider, even if you meant it for search;
  `amicus doctor` says so. While the provider holds the name, a
  search key can be neither saved nor removed, and amicus says which provider holds the name. To free the name, run `amicus key <id> --remove`, then
  `amicus key <id> <its key>`. While `config.json` cannot be read, amicus cannot tell whose key it is, so it
  does not save, remove, show or use a Parallel key, and says that the config could not be read.
- **A leftover line counts as a search key.** If `~/.config/amicus/.env` still has a local provider's
  old key as `PARALLEL_API_KEY=` and no provider uses that name any more, for example because you edited
  `config.json` by hand, amicus takes it for a search key and sends it to Parallel. `amicus key` shows it
  under "Web search and page reader:", and `amicus key parallel --remove` removes it.

amicus does not save an Exa key. The engine puts that key in the address of each request, so when a
connection drops, the error shows the whole key to the model. An `EXA_API_KEY` that you set in your own
environment is still used for Exa searches, with that risk.

---

## Page reader (`pageReader`)

When a page that a council seat opens with `webfetch` fails, is nearly empty or is a PDF, amicus gets its
text from an outside service: [Parallel](https://parallel.ai) or [Firecrawl](https://www.firecrawl.dev). No
key is needed: each has a free tier, with limits. For a web page Parallel is asked first, for a PDF Firecrawl, and the other one only when the
first gives no usable text, or no more than a nearly empty page already had. Pages that open normally are not sent anywhere. A run that can use the page
reader says so in one `Notice:`.

**What is sent.** The page's address, without the part after `#`, and your key for that service if there
is one. An address that holds a password or a secret that amicus recognizes, or that is on your own machine
or a private network, is not sent. [PRIVACY.md](../PRIVACY.md#page-reader) has the details, the limit of that
check and each service's privacy policy.

**To turn it off**, put this in `~/.config/amicus/config.json`:

```json
{ "pageReader": "off" }
```

| `pageReader` | Effect |
|---|---|
| not set | It follows [web search](#web-search-websearch): both services where that setting is on, also when it is `"exa"`; none where it is off, and none for a council whose models are all local, unless you chose search for it. |
| `"auto"` | Both services, also with web search off and for an all-local council. |
| `"parallel"` or `"firecrawl"` | Only that service, for web pages and PDFs alike. Otherwise as `"auto"`. |
| `"off"` or `false` | No page reader. |
| any other value | No page reader, and a `Notice:` says so. |

A config file that is empty or that amicus cannot read also means no page reader.

It covers council seats that have `webfetch`, from the CLI and the MCP server: task runs by default, and
review runs with `--tools webfetch`. It never covers judges, the chair, `amicus start`, `amicus fanout` or a
run with `--agent`. A run reads the setting once, when it starts.

It also needs OpenCode's config folders to be prepared (the "Engine prepared" row of `amicus doctor`). Where that
could not be done, for example without access to npm, the council runs without the page reader and a `Note:` says so.

**Limits:**

- A seat can ask for 8 pages. After that it gets what `webfetch` gives.
- Each service has 20 seconds for a page.
- Firecrawl reads the first 30 pages of a PDF. When that cuts it short, a line at the end of the text says so.
- amicus does not count what the page reader costs: it is not in a run's cost, and `--max-cost` does not
  limit it.

What seats get and what the report shows: [docs/council.md § Tool access](./council.md#tool-access-per-usage---tools).

### A Firecrawl key

Without a key, Firecrawl reads only so many pages a day, and it does not publish how many. Parallel has a
limit too. A Firecrawl key of your own raises Firecrawl's, and the pages then use your Firecrawl credits: 1 credit
for a web page, and 1 for each page of a PDF, so at most 30 for one PDF. When checked on 2026-12-28, a free
Firecrawl account had 1,000 credits a month, and more cost about $2 per 1,000 pages.

Get a key at [firecrawl.dev](https://www.firecrawl.dev/app/api-keys), then:

```bash
amicus key firecrawl <key>        # test it and save it
amicus key firecrawl --remove     # remove it
```

The setup window takes it too, in the same place as the Parallel key.

- **The test is free.** amicus asks Firecrawl for the account's credit balance, which uses no page credit. As
  with a Parallel key, a key Firecrawl refuses is not saved, and one that could not be tested is saved with a
  warning.
- **Where it goes.** It is kept in `~/.config/amicus/.env`, and is sent to `mcp.firecrawl.dev` with each page
  the page reader asks Firecrawl for, to `api.firecrawl.dev` for the test, and to nobody else.
- **Everything else is as for [a Parallel key](#a-parallel-key).** Saving it changes no setting. A
  `FIRECRAWL_API_KEY` in your environment is used first, also one you set there for other work, and spends that
  account's credits. A local provider can hold the name.

---

## Headless Poller Tuning

These variables control the polling loop that drives headless sessions. The defaults are conservative and work for almost all workloads. You only need them if you are running against unusually slow or fast model endpoints, or if you are building tooling on top of Amicus and need tighter completion detection.

**Which of these accept `0`, and which ignore it.** Five knobs in this table — the four `SETTLE` knobs (`AMICUS_USAGE_SETTLE_POLLS`, `AMICUS_USAGE_SETTLE_INTERVAL_MS`, `AMICUS_USAGE_SETTLE_CALL_TIMEOUT_MS`, `AMICUS_TOOL_SETTLE_GRACE_MS`) plus `AMICUS_NO_OUTPUT_BACKSTOP_MS` — read through `envNumber()` (`src/utils/env-num.js`), which honours an explicit, finite `0` — for those, `0` is a documented escape hatch and each row below says what it switches off (`AMICUS_NO_OUTPUT_BACKSTOP_MS` treats any negative value the same as `0`). **Every other variable in this table reads through `Number(env) || default`, so `0` is falsy and silently falls back to the default** — there is no way to set them to zero, and that is deliberate: a `0` poll interval would busy-loop and a `0` stall threshold would kill every leg on its first poll. In both families a blank, missing or non-finite value falls back to the default.

| Variable | Purpose | Default |
|----------|---------|---------|
| `AMICUS_POLL_INTERVAL_MS` | Delay between poll cycles in milliseconds. Lower values detect completion faster but add more API calls; raise it if you see rate-limit warnings from the OpenCode server. | `2000` |
| `AMICUS_POLL_CALL_TIMEOUT_MS` | Per-poll `getMessages` call timeout in milliseconds. If a poll call hangs longer than this, it is abandoned and counted as a consecutive failure. | `30000` |
| `AMICUS_STABLE_FINISHED_POLLS` | Number of consecutive idle polls required after the SDK reports the session as `completed` before the headless runner exits. A small number (2) guards against a race where the assistant message is flagged complete but trailing content is still streaming. | `2` |
| `AMICUS_STABLE_IDLE_POLLS` | Number of consecutive idle polls required when no explicit completion signal is received (approximately 60 s at the 2 s default). This is the fallback heuristic for models or SDK versions that don't emit a clean completion event. | `30` |
| `AMICUS_MAX_CONSECUTIVE_POLL_FAILURES` | Consecutive poll failures before the headless runner bails. At the 2 s interval this is approximately 30 s. Prevents a dead server from burning the full session timeout on futile polls. | `15` |
| `AMICUS_TOOL_CALL_STALL_MS` | How long a tool call may sit pending with **no** result and no output growth before the leg is failed with `Tool call stalled: <tool>` and its OpenCode session aborted. This is the wedge guard: it targets a leg producing nothing at all, and it is skipped while a tool-settle deferral is active (`AMICUS_TOOL_SETTLE_GRACE_MS` owns that decision instead, and ends in a completion rather than a failure). **`0` is ignored** — it falls back to the default rather than disabling the guard, because a `0` threshold would kill every leg on its first poll. There is no way to switch this off; raise it if you legitimately run very long single tool calls. | `180000` |
| `AMICUS_NO_OUTPUT_BACKSTOP_MS` | Fail a headless leg fast when the model has produced no output, reasoning, or tool calls for this long — the "accepted but not serving" class. Disarms permanently on the first sign of activity, so slow cold-prefill local models are unaffected. At the deadline the engine is asked once whether the session is busy; `busy`/`retry` buys exactly one more window (doubled, clamped strictly below the leg `--timeout`) — when the window has room below the leg cap (the CI retry leg, already at 912 s, has none and records `at-cap`), when a `retry`'s next attempt falls inside it, and only once per leg; the pre-send site never extends — and `idle` or an unanswered probe does not (#251 item 1). **Set `0` (or negative) to disable the backstop entirely** — silent legs then run to the ordinary timeout. A window that fires while a `--thinking` leg is still inside its declaration wait (#218 PR 4; bounded at five seconds — one `/config/providers` read on a warm, declared model, the full wait only on a cold or unknown one) cuts that wait short: the leg dies `NO_OUTPUT_BACKSTOP` before the level is validated and nothing is sent. Each individual read carries its own deadline — two seconds, or whatever is left of the five, whichever is shorter — so a catalogue endpoint that accepts and never answers cannot stretch that wait past it (council #235 r2, r4). A request already in flight when the backstop fires may still reach the provider — the backstop has never been able to recall a send (the v4.6.2 orphaned-promise design) — and the record then omits the `variant` it cannot vouch for. | `300000` |
| `AMICUS_USAGE_SETTLE_POLLS` | How many extra `getMessages` reads run **after** a leg has already finished, to catch provider usage/cost that lands milliseconds after the completion signal (measured: real paid legs losing their cost by 29 ms and 155 ms). The loop breaks early as soon as every assistant message carries usage, so the common case is one extra read. **Set to `0` to disable the reconciliation entirely** — legs then report whatever usage was present at completion, which can be `$0` on a leg that really did cost money. | `3` |
| `AMICUS_USAGE_SETTLE_INTERVAL_MS` | Delay between those settle reads. **`0` is honoured and means no delay** — the reads run back to back. It does **not** disable the reconciliation (that is `AMICUS_USAGE_SETTLE_POLLS=0`); it only removes the gap between attempts. | `400` |
| `AMICUS_USAGE_SETTLE_CALL_TIMEOUT_MS` | Per-call deadline for a settle read and for the child-session (subagent) spend walk. Deliberately much tighter than `AMICUS_POLL_CALL_TIMEOUT_MS`: the leg is already finished, so a hung read must not add 30 s × 3 to a run's wall time. The effective value is the **smaller** of this and `AMICUS_POLL_CALL_TIMEOUT_MS`, so raising it above that has no effect. **`0` is honoured and means no timer is armed at all** — a hung settle read or subtree walk would then wait indefinitely. | `5000` |
| `AMICUS_TOOL_SETTLE_GRACE_MS` | How long a completion signal may be deferred while a tool call has not reached a terminal status, so a leg is not declared complete while its session is still working and billing. On exceeding the grace the leg **completes anyway** — its partial output is kept and it is never failed — carrying `toolSettleTimedOut` on its result, its `metadata.json` and its terminal `progress.json`; its OpenCode session is then **aborted** so it stops billing for output nobody will read, and whether that abort landed is recorded as `toolSettleAborted`. Set to `0` to disable the deferral entirely (and with it the abort) — pre-v4.4 behaviour. | `300000` |

---

## GUI and Debug

| Variable | Purpose | Default |
|----------|---------|---------|
| `AMICUS_GUI_LOAD_TIMEOUT_MS` | Maximum wait in milliseconds for the Electron UI to load before the load-failsafe fires. If the OpenCode web UI fails to respond within this window, Amicus shows a load-error page instead of hanging invisibly. | `15000` |
| `AMICUS_DEBUG_PORT` | Opt-in Chrome DevTools Protocol port for the Electron windows. Unset = no DevTools port is opened (any local process could drive an open one). Set it only for CDP testing, e.g. `9223` to avoid a running Chrome on 9222. | unset (disabled) |
| `AMICUS_MOCK_UPDATE` | Mock the update-notification state for UI development. Values: `available` \| `updating` \| `success` \| `error`. Has no effect outside development. | *(unset)* |
| `AMICUS_ALLOW_UNVERIFIED_ELECTRON` | Accept an Electron artifact whose sha256 does **not** match the digest Electron publishes for it, with a loud warning on every use instead of a refusal, **and** arm the native-extractor rescue for an archive amicus cannot read (below). On a **cached** artifact it downgrades the refusal to a warning; on a **download** it also drops the published-digest pin, so `@electron/get` falls back to the `SHASUMS256.txt` of whatever mirror you pointed it at — without that, a legitimately rebuilt Electron could never be fetched at all, only accepted if it was already in a cache root. It also accepts an artifact that the `checksums.json` amicus trusts lists **no** sha256 for (an npx-cache copy installed with a different Electron than the amicus repairing it, say), marked `unverified`; without it, that artifact is refused before anything is downloaded. For three cases only: you deliberately run a **rebuilt** Electron whose bytes legitimately differ, amicus cannot read an archive at all and you have no other copy of it, or the trusted table lists no sha256 for an artifact and repairing that copy with its own amicus is not an option. True for the exact string `1` — `true`, `yes` and ` 1` are all false, because a hatch that fails open on a typo is not a hatch. | *(unset)* |

> **What `AMICUS_ALLOW_UNVERIFIED_ELECTRON` does not do.** It arms exactly the two
> things this page describes — the digest relaxation in the table above, and the
> native-extractor rescue in the blockquote below — and re-enables nothing beyond
> them. `npm_config_electron_mirror`, `npm_package_config_electron_*`
> and `npm_config_electron_use_remote_checksums` are stripped from the
> environment while amicus works out **where the artifact comes from**, whether
> this variable is set or not — those are the names a *repository* can plant
> through its own `.npmrc` or `package.json`, which is why this variable is a
> plain environment variable read
> under that exact bare spelling only: a repo-planted
> `npm_config_amicus_allow_unverified_electron` reads back as unset. (`platform`
> and `arch` are no longer scrubbed anywhere, because there is no longer a child
> installer to hand an environment to: amicus's downloader takes them as
> arguments, so no environment name can choose which artifact is fetched.) It also does not change where the download comes from — a real
> `ELECTRON_MIRROR` environment variable is honoured exactly as before, set or
> unset. What it *does* relax, deliberately and on both routes, is the digest:
> with it set, a cached artifact that contradicts Electron's published sha256 is
> accepted with a warning, an artifact the trusted `checksums.json` lists no
> sha256 for is accepted (marked `unverified`) instead of refused, and a download
> is no longer pinned to that sha256 (`@electron/get` then trusts the
> `SHASUMS256.txt` served alongside the artifact). Leave it unset and the
> published digest is enforced on both routes.

> **The second thing it arms: the native-extractor rescue, and the window that
> opens.** Amicus extracts the Electron archive **in memory**, from the buffer it
> hashed — nothing is written to a path and handed to anything else, which is what
> makes "amicus only ever writes bytes it hashed" true. The cost is that an
> archive its own extractor cannot read has nowhere else to go: normally that is a
> failed repair and a re-download, and on an air-gapped machine there is no
> re-download, so it is the end of the road. With this variable set, that one
> failure gets a rescue: amicus writes the bytes it hashed into a private
> directory inside the Electron package and hands **that path** to a native
> extractor (`tar` / `Expand-Archive` on Windows, `ditto` / `unzip` on macOS,
> `unzip` / `tar` on Linux). **Between amicus writing that file and the child
> process opening it, anything running as your user can replace it, and whatever
> the child extracts is promoted into `dist/` without being hashed again.** That
> is not a safe operation; it is the trade this variable buys, and amicus prints
> the whole of it on stderr before it spawns anything. A rescued install is always
> reported `unverified`, even when the artifact's own sha256 matched, because what
> reached `dist/` is no longer what amicus hashed.
>
> The rescue is deliberately narrow. It fires **only** when amicus's extractor
> positively identified the archive as unreadable — the same verdict that lets it
> discard a corrupt cached artifact, which is why that discard now waits: with
> this variable unset, amicus prints the offer of this rescue and **keeps** the
> cached archive, and only discards it once the rescue has run and every native
> extractor has failed on it too. A **path-traversal refusal** (`REFUSED
> (unsafe archive)`) is terminal and this variable does not apply to it, a
> **stall** is not a rescue trigger (the timeout exists to stop work, not to hand
> it to a child process), a **digest mismatch** is not one either (the bytes are
> known wrong, so there is nothing to rescue — even though this same variable let
> them reach the extractor), and neither is a destination failure such as a full
> disk. With the variable unset, an unreadable archive fails with a message that
> names this variable and says what it would do, so you do not have to read the
> source to find it.
>
> **What "path-traversal refusals are excluded" does and does not buy you.** That
> exclusion keys on the refusal amicus's extractor *formed*, and an archive can
> stop it forming one: yauzl checks an entry's size before its name, so one bad
> entry early in the archive ends the walk before any later name is looked at.
> Measured — the same three-entry archive, one flag bit apart — that moves it out
> of the terminal class and into the rescuable one. Amicus therefore also **reads
> the entry names the archive declares and refuses any that yauzl would have
> refused**, before it hands anything to a native extractor — and it reads them in
> **both of the tables a zip declares them in**, the central directory and the
> local file headers. That second walk is not belt-and-braces. An archive can
> blind the central directory while leaving every local header whole — a
> truncation does it by accident, and four one-field edits to a complete
> end-of-central-directory record do it on purpose — and measured, seven such
> archives carrying a `../../../` entry reached a native extractor before this
> was added, two of them running to completion. The tables can also **disagree**,
> and the tools do not agree on which one to believe: measured, `tar.exe` wrote
> the name from the LOCAL header and `Expand-Archive` the one from the CENTRAL
> directory. A refusal in either table refuses the archive.
>
> Residuals survive, and none is engineered away:
>
> - An archive that defeats **both** walks still reaches the native extractor.
>   That is rarer than it was — a truncated zip, the commonest thing this rescue
>   exists for, still yields all of its local names — but it is not impossible,
>   and the notice printed before the spawn now tells you **which** names were
>   checked rather than letting you assume they all were.
> - A **symlink whose target escapes** the extraction root is a payload, not a
>   name, so no name scan can see it. Amicus's own in-memory extractor refuses
>   those; a native extractor is not asked to.
> - The name walk trusts a local header's declared size to find the next one, and
>   a wrong size is a property of exactly the corrupt archives this rescue is for.
>   A desynchronised walk can read a "name" out of payload bytes. It fails toward
>   **refusing**, so it can cost a rescue and never grant one.
>
> When a name check cannot see it, the remaining check is the extractor's own, and
> those are measured on every CI run rather than asserted here
> (`tests/sidecar/native-extractor-containment.test.js`, 12 escape shapes per
> strategy). At the time of writing: `tar.exe` refuses `..` (`Path contains '..'`,
> exit 1) and strips absolute and drive-letter names into the destination;
> `Expand-Archive` refuses `..` (`Can not process invalid archive entry '…'`) and
> errors out on drive-letter and `\\?\` shapes with an empty destination; Info-ZIP
> `unzip` contains by stripping the escaping components and writing the entry
> inside the destination under a mangled name (its own `-hh` text documents this
> as the default, with `-:` as the opt-out, which amicus does not pass); GNU `tar`
> cannot read a zip at all. **`ditto`, the first macOS strategy, is the one that
> remains unmeasured.**
>
> Everything amicus writes for a rescue goes under a private incoming directory
> that is deleted unconditionally afterwards, and the child is run with that
> directory as its working directory, so a relative write lands where the cleanup
> reaches. What amicus cannot clean up is a write a native tool makes to an
> absolute path outside that tree. This is the concrete shape of "not a safe
> operation": if the archive came from somewhere you do not trust, do not set this
> variable — get another copy.
>
> **The one thing the strip does not cover, stated precisely** (measured against
> `@electron/get` 5.0.0, and re-measured by
> `tests/electron-env-scrub-get5-contract.test.js` on every test run). Every read
> that decides the artifact's URL happens while those names are stripped — with a
> mirror planted, the download still goes to the official
> `github.com/electron/electron/releases/download/…`. But when **no digest is
> pinned** — either this variable is set, or your Electron package ships no
> `checksums.json` at all — `@electron/get` fetches a `SHASUMS256.txt` of its own,
> *after* the names have been restored, and a planted mirror is read again for
> that one fetch. It cannot change which bytes you get, because the artifact's
> URL was already settled: it can only serve a checksum file that disagrees with
> the official artifact, which makes the download **fail**. Unset the planted
> names (or the variable) if an unpinned download fails checksum validation on a
> machine whose `.npmrc` names an Electron mirror.

---

## Process Lifecycle

Amicus processes self-terminate after a configurable idle period. The idle watchdog is active in all modes — headless, interactive, and shared-server.

| Variable | Purpose | Default |
|----------|---------|---------|
| `AMICUS_IDLE_TIMEOUT` | Blanket override for all modes (minutes; `0` = disabled). | *(mode default)* |
| `AMICUS_IDLE_TIMEOUT_HEADLESS` | Per-mode override for headless sessions (minutes). | `15` |
| `AMICUS_IDLE_TIMEOUT_INTERACTIVE` | Per-mode override for interactive sessions (minutes). | `60` |
| `AMICUS_IDLE_TIMEOUT_SERVER` | Per-mode override for shared-server sessions (minutes). | `30` |

Legacy `SIDECAR_IDLE_TIMEOUT*` names were removed in v2.0.0 — rename to the `AMICUS_IDLE_TIMEOUT*` forms above. See [docs/SHIMS.md](./SHIMS.md).

Set `AMICUS_IDLE_TIMEOUT=0` to disable self-termination entirely.

### Server startup

| Variable | Purpose | Default |
|----------|---------|---------|
| `AMICUS_SERVER_START_TIMEOUT_MS` | How long to wait for OpenCode to report it is listening before treating the start as failed. | `30000` on Windows, `15000` elsewhere |

A start that exceeds this window is treated as **transient** and retried on the same bounded schedule as an OpenCode database lock race (5 attempts, 250/500/1000/2000 ms), because retrying costs nothing but the backoff while a failed start costs a whole review seat.

Raise it if you see `Timeout waiting for server to start` on a slow box — a project directory on a sync-backed volume (OneDrive, Dropbox) with an antivirus scanner attached can push a cold OpenCode/SQLite start well past the default. Values of `0` or below are ignored rather than honored, since a zero start timeout fails every start instantly.

To see how much headroom you actually have, run with `LOG_LEVEL=debug` and look for the `OpenCode server started` line — it reports both `startMs` (what the start took) and `timeoutMs` (the ceiling it ran against):

```json
{"level":"debug","msg":"OpenCode server started","startMs":561,"timeoutMs":30000}
```

### Shared server

The shared-server mode (`AMICUS_SHARED_SERVER=1`, which is the default) lets multiple Amicus sessions reuse a single OpenCode Go binary process rather than spawning one per invocation, eliminating cold-start latency on the second and subsequent calls. Disable it with `AMICUS_SHARED_SERVER=0` if you need per-process isolation or are diagnosing a crash loop. After a key changes, an idle shared server is replaced and a busy one is left to finish: see [Changing a key while the MCP server runs](#changing-a-key-while-the-mcp-server-runs).

---

## Model Names Reference

Amicus does **not** ship a frozen model list. Aliases and validation resolve against a live catalog fetched from provider APIs and cached at `~/.config/amicus/model-catalog.json`.

```bash
amicus models                   # list the full catalog
amicus models --search gemini   # filter by substring (id + display name)
amicus models --refresh         # force-fetch from provider APIs (bypasses the 24h TTL)
amicus models --check           # audit your configured aliases against the catalog
```

**Catalog mechanics:**

- **24-hour TTL.** The catalog is fetched at most once per 24 hours. `amicus models --refresh` bypasses the TTL immediately.
- **Keyless fetch.** The initial catalog fetch works without an API key — provider model lists are public. Keys are only needed when you actually launch a session.
- **A failed refresh keeps what you had.** If no provider returns network rows, the existing cache stands unchanged. If only some providers fail, each failed provider keeps its previously cached models while the others are updated, and the failure is recorded (`amicus models --check` reports it). A provider that was not asked, for example because you removed its key, is dropped.
- **Catalog location.** `~/.config/amicus/model-catalog.json` — human-readable JSON; safe to inspect or delete (it rebuilds on next use).

**Spend ledger.** Every completed run/leg appends one row to `~/.config/amicus/spend-ledger.jsonl` (tokens + resolved cost). `amicus spend` reads it for a cross-run rollup; safe to delete (starts fresh, loses history only).

**Validation on launch.** `amicus start` and `amicus fanout` validate the model against the catalog before launching. For an explicit `--model` this is **blocking** (a typo'd model name fails fast with same-vendor suggestions); for a model inherited from a previous session via `continue`/`resume` it is **advisory** (a warning is printed but the session still starts). Skip catalog validation with `--no-validate-model`, or refresh the catalog with `amicus models --refresh`.

**`amicus models --check` in CI.** The command exits with the **number of stale aliases** (capped at 100) and prints replacement suggestions for each, so it integrates cleanly into a CI gate:

```bash
amicus models --check && echo "aliases ok"
```

---

## Model Aliases

Aliases are short names that resolve to full provider-prefixed model IDs. Amicus ships a curated set (`gemini`, `gpt`, `opus`, `deepseek`, `claude`, `glm`, …) that resolves to the pins the package ships — an alias you have not pinned FOLLOWS those pins and moves with each release. `amicus setup` no longer copies them into your config; it pins only the default alias you chose, and only when its live flagship differs from the shipped pin. See `amicus aliases` for what resolves on your machine. Amicus tells you once a day, after any command, when the cached catalog shows updates waiting, and refreshes that catalog in the background once a week — see [usage.md § Aliases](./usage.md#aliases-following-vs-pinned) for the notice, the refresh and the two ways to turn them off. You add or override aliases with:

```bash
amicus setup --add-alias fast=google/gemini-3.1-flash-lite-preview
```

Aliases are stored in `~/.config/amicus/config.json`. The source of truth for what resolves on your machine is `amicus models`, not this document.

**Full-id passthrough.** You can always bypass aliases and specify a model by its full ID — bare `provider/model` (canonical, direct-first) or `openrouter/provider/model` (explicit force-OpenRouter override):

```bash
amicus start --model google/gemini-3-pro-preview --prompt "..."       # bare canonical, direct-first
amicus start --model anthropic/claude-opus-4 --prompt "..."           # bare canonical, direct-first
amicus start --model openrouter/google/gemini-3.1-flash-lite-preview --prompt "..."  # explicit override
```

---

## Where things live

New to Amicus's disk footprint? This section maps everything it reads and writes, verified against
the source that actually writes it — not aspirational. If a claim here and the code ever disagree,
the code wins; file an issue.

### The config tree

Everything lives under `~/.config/amicus/` (`getConfigDir()` in `src/utils/config.js`):

- **Override:** set `AMICUS_CONFIG_DIR` to relocate the tree (not `.env`: that is `AMICUS_ENV_DIR`) — catalog, session index,
  both ledgers. Useful for isolated test environments.
- **Legacy fallback — removed in v2.0.0:** `getConfigDir()` no longer falls back to
  `~/.config/sidecar/` at all. Through v1.x, config data was auto-migrated forward on every run
  (a one-time, non-destructive copy into `~/.config/amicus/` the first time it didn't exist yet),
  so most installs already have everything in the new location. If you jumped straight from a
  pre-rebrand install to v2.0.0 without ever running a v1.x build, copy `~/.config/sidecar/` to
  `~/.config/amicus/` by hand. See [docs/SHIMS.md](./SHIMS.md).

| File | Written by | Contains |
|---|---|---|
| `config.json` | `amicus setup` / `saveConfig()` (`src/utils/config.js`) | Top-level keys: `default` (your default model alias), `aliases` (your alias → `provider/model` map), `councils` (saved council presets, e.g. `councils.free`), `providers` (user-defined local / OpenAI-compatible providers added via `amicus provider add`, or by hand — id → `{type, baseURL, flavor, name?, apiKeyEnv?, pricing}`; see [`amicus provider`](./usage.md#amicus-provider)), `webSearch` (see [Web search](#web-search-websearch)), `pageReader` (see [Page reader](#page-reader-pagereader)), `routing` (`prefer`: `"direct"` \| `"openrouter"`; `migration_notified`: per-vendor flags for the one-time direct-migration notice — see [Routing](#routing)). `0600` permissions. |
| `.env` | `amicus setup` / `amicus key` | API keys (`OPENROUTER_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `PARALLEL_API_KEY` for web search and the page reader, and `FIRECRAWL_API_KEY` for the page reader). `0600` permissions. |
| `model-catalog.json` | `refreshCatalog()` (`src/utils/model-catalog.js`) | The cached provider model list, schema-versioned, with a **24-hour TTL**. Also carries refresh-outcome fields — `lastRefreshAttempt` and `lastRefreshError` — stamped on a *failed* refresh without touching the last-good `models`/`fetchedAt` (a bad fetch never clobbers a good cache). Human-readable JSON; safe to delete, it rebuilds on next use. |
| `alias-notice-state/` | the exit hook (`src/utils/alias-notice.js`, via `alias-notice-state.js`) | one file per stamp — `last-notified.json`, `last-refresh-spawned.json` (each `{ "at": <epoch ms> }`, written atomically) — and `last-refresh.log`, the last background refresh's own output. Never touches `config.json`. Safe to delete — the notice may fire once more and a refresh may start once more. |
| `sessions-index.json` | `session-index.js` (`recordSession`, written at session start) | A **global** map of `taskId → project path`, consulted only when a per-project session lookup misses (e.g. an MCP server whose cwd differs from where the session was created). Over MCP a row is used only when the project it names passes the same project rule as a `project` argument (a folder the client opened, `AMICUS_PROJECT_DIR`, the folder the server was started in, `AMICUS_PROJECT_ROOTS`, or the temp folder; `src/mcp-index-door.js`), and nothing the MCP server starts (it inherits `AMICUS_UNDER_MCP_SERVER=1`: amicus processes, the Workspace window, the engine, a shell a model runs) consults the index; the command line in your own terminal uses every row. Navigation aid only, never authoritative — a corrupt index degrades to "no entry," never a crash. A project is stored as an absolute path (a relative one is resolved against the cwd when the session starts); a relative row written by an older version is left alone by `doctor --fix`, never pruned. |
| `council-ledger.jsonl` | `src/council/ledger.js` (`appendRun`), on every `council tally` | One row per distinct (council model, resolved executable) pair per run — findings raised, severity breakdown, street-cred, conformance, and `promoted: true` for a seat lost because it answered only in its reasoning channel (#257). On an ordinary bench that is one row per council model; where **one alias** was served by one executable across more than one seat (a repeated alias, or a chair that is also a bench seat *when its chair and seat legs resolved to the same executable*) those seats collapse into a single row (v4.8), and an alias whose seats resolved differently gets one row per executable. Two *distinct* aliases sharing one resolution still write **two** rows — one per alias — which `amicus council stats` then aggregates into a single executable-keyed group. `runs` in `amicus council stats` counts distinct `meta.runId` values, not rows. At `LEDGER_SCHEMA_VERSION` **2** (v4.7 GOA-7), rows may also carry `resolvedModel` (the executable id that served); legacy-read, no migration — a row without one (all pre-v2 history, plus leg-less rows) aggregates under its alias, and a group is marked `legacy` only when every row in it lacks `resolvedModel`. Read back by `amicus council stats`. |
| `council-task-runs.jsonl` | `src/council/task-record.js` (`appendTaskRows`), when a task run reaches its verdict | One row per seat: the run and its date, the model that ran (`model`, or the name on the bench when that is not on record), the name on the bench (`alias`), whether it delivered or was retried, how its answer parsed, and, where known, its web searches, pages opened and addresses cited. Read only by `amicus council stats` and `amicus_council_stats`. Kept on this machine; safe to delete (starts fresh, loses history only). |
| `model-notes.md` | The council skill, for each lesson you approve (Stage 6), or you by hand. An npm install or `amicus init` writes it when it finds a `MODEL-NOTES.md` you had edited in `~/.claude/skills/second-opinion/` | Your own notes about models. Upgrades never change it. If the file already exists and differs, the copy goes to `model-notes-2.md` (then `-3`, and so on) beside it. |
| `spend-ledger.jsonl` | `src/utils/spend-ledger.js` (`appendSpend`), new in Phase 16 | One row per completed run/leg — tokens + resolved cost. Read back by `amicus spend` for the cross-run rollup. Append is best-effort and can never fail the run it's recording; safe to delete (starts fresh, loses history only). |
| `packs/<name>.json` (v4.5) | `amicus pack save` (`src/pack/pack-store.js`) | One JSON file per saved policy pack — bench/model, chair/critic/lenses, options, and a briefing-template *reference*. Peer directory of `templates/` below. Safe to inspect, hand-edit, or delete individually; see [Policy packs](./usage.md#policy-packs). |
| `templates/<name>.md` (v4.5) | You, by hand (your editor is the manager) | User-authored briefing templates; a file here shadows a built-in of the same name. Amicus itself never writes into this directory — there is no `template save`/`rm`. See [Briefing templates](./usage.md#briefing-templates). |

**Tmp-file pattern.** Several writers (`model-catalog.json`, `sessions-index.json`, session
metadata) use an atomic write: a temp file named `.<target>.<pid>.<random>.tmp` is written
alongside the target, then renamed into place. A process killed between the write and the rename
leaves an orphaned `.tmp` file behind forever — harmless, but it accumulates. `amicus doctor --fix`
sweeps orphaned `sessions-index.json.*.tmp` files and, per-session, orphaned `.metadata.json.*.tmp`
files (the B09 class, ~30 write sites — both `<taskId>/` and `<taskId>/subagents/<id>/` levels
under the current project's `.claude/amicus_sessions/`); both sweeps only remove files older than
60 seconds, so a live writer's in-flight tmp file is never touched. `amicus doctor` (without
`--fix`) just reports the counts.

### Session storage

Session data is split across two different roots — don't confuse them:

**1. The session root** (`buildContext()` in `src/sidecar/context-builder.js`) — resolved per client,
relevant for how Amicus discovers *your current conversation's* context to share. An explicit
`--session-dir` always wins:

| Client | Root |
|---|---|
| `code-local` (the default) | `~/.claude/projects/<encoded-cwd>` (`getSessionDirectory()` in `src/session.js`) — the cwd is encoded by replacing `/`, `\`, the drive-letter colon, and `_` with `-` (matches Claude Code's own scheme). |
| `cowork` | `~/Library/Application Support/Claude/local-agent-mode-sessions` (Claude Desktop's macOS location). |
| `code-web` | No default — `--session-dir` is **required**; there's nothing to resolve. |

**2. Amicus's own per-session directories** — where the actual session data (metadata, conversation,
summaries) is written. These live **project-scoped**, under `.claude/amicus_sessions/<taskId>/` in
the project directory (`SESSIONS_DIR` in `src/session-manager.js`; not under the session root
above). The legacy `.claude/sidecar_sessions/` dual-read was removed in v2.0.0 — that directory is
no longer read at all. If you have session history there, rename `.claude/sidecar_sessions/` to
`.claude/amicus_sessions/` to make it visible to `amicus list`/`amicus read` again. See
[docs/SHIMS.md](./SHIMS.md).

Per-session directory contents:

| File | Written by | Notes |
|---|---|---|
| `metadata.json` | `createSession()` | Model, project, briefing, mode, thinking level, status. Atomic write. |
| `conversation.jsonl` | Appended as the session runs | One JSON line per message. |
| `progress.json` | Headless polling | Live progress snapshot (message count, latest activity, stage) — read by `amicus status` and the fanout wave heartbeat. |
| `summary.md` | `saveSummary()`, on fold/completion | The fold output — what `amicus read <id>` returns by default. |
| `subagents/<subagentId>/` | Sub-agent sessions | Same shape as a top-level session (its own `metadata.json` + `conversation.jsonl`). |

**Fanout waves.** A wave (`amicus fanout`) gets its own session dir at `<waveId>` (same
`amicus_sessions/` root); each leg is a full sibling session dir named `<waveId>-1` through
`<waveId>-N` (`deriveLegIds()` in `src/sidecar/fanout.js`). The wave-heartbeat display reads each
leg's `progress.json`/`conversation.jsonl` directly. The wave dir itself holds:

```
<waveId>/
  metadata.json   # type "wave", legs: [...], plus a 200-char rendered briefing excerpt
  wave.json       # written on completion
  briefing.md     # the RENDERED prompt — the corpus `amicus list --search` matches against.
                  # Written by mcp-server.js BEFORE the child spawns (so an aborted wave
                  # stays searchable), and again by fanout.js:145 once the child runs
```

One more file appears only for an `amicus_fanout` wave whose prompt came from a **template**: a
sibling `briefing-input.md` holding the raw pre-render prompt handed to the spawned child, so the
child's own re-render stays byte-identical and `promptMeta.template` provenance survives.

### Log location + LOG_LEVEL

**Logs go to stderr only — there is no log file, anywhere, ever.** `src/utils/logger.js` writes every
entry as one JSON line via `console.error(...)`; stdout is reserved for command output (summaries,
`--json` documents). Setting `LOG_LEVEL=debug` does **not** create a file or a new destination — it
only lowers the filter threshold so `debug`-level entries (which are dropped by default) start
printing to the same stderr stream. If you want debug output captured, redirect it yourself:

```bash
LOG_LEVEL=debug amicus start --model gemini --prompt "test" --no-ui 2> debug.log
```

Levels, in order of decreasing verbosity: `debug` > `info` > `warn` > `error` (the default). Each
level includes everything above it.

### Config file format

`config.json`, commented (comments added for illustration — real JSON has none):

```jsonc
{
  // Default alias, resolved via `aliases` below when --model is omitted.
  "default": "gemini",

  // Short name -> full model id, for the aliases YOU pinned. A curated alias
  // (gemini, gpt, opus, …) that is ABSENT here FOLLOWS the pin amicus ships and
  // moves with each release; a present key is pinned and reviewable with
  // `amicus aliases --review`. A key equal to the shipped pin is dropped on save
  // (with a Notice) — it is the same as following.
  "aliases": {
    "glm": "openrouter/z-ai/glm-5.4",
    "fast": "google/gemini-3.6-flash-lite"
  },

  // Named council member lists, e.g. seeded by the Free OpenRouter council
  // wizard step. Run with `amicus fanout --council <name>`.
  "councils": {
    "free": ["free-gemini", "free-deepseek", "free-llama"]
  },

  // Council seats' web search: "parallel", "exa" or "off" (see Web search above).
  // Leave it out for the default. A value here overrides your engine variables.
  // "webSearch": "off",

  // Who reads a page a seat cannot: "auto", "parallel", "firecrawl" or "off" (see Page reader
  // above). Leave it out to follow webSearch.
  // "pageReader": "off",

  // Gateway routing policy (see Routing above). `prefer` defaults to "direct"
  // when this key is absent entirely. `tier` is the cost-tier preference the
  // model picker preselects on ("frontier" | "balanced" | "economy"; anything
  // else coerces to "balanced") — hand-edited only, see Cost tier above.
  // `migration_notified` and `tier_onboarded` are both written automatically
  // when their one-time notices fire — don't hand-edit either.
  "routing": {
    "prefer": "direct",
    "tier": "balanced",
    "migration_notified": { "openai": true },
    "tier_onboarded": true
  },

  // `dismissed` is written by `amicus aliases --review`'s "never ask again" —
  // keyed `alias@proposedId`; hand-delete a key here to be asked again.
  // `autoRefresh: false` turns off the weekly background catalog refresh AND
  // the once-a-day "N alias updates available" notice (#238 D5) — only a
  // literal false does; `AMICUS_NO_NETWORK_PROBES=1` or a CI environment
  // (`CI`, `CONTINUOUS_INTEGRATION` or any `CI_*` variable; `CI=0` or
  // `CI=false` reads as not-CI, as `is-in-ci` does) turns both off without
  // a config file. The notice's own timestamps (last notified, last
  // background refresh started) live in `alias-notice-state/` beside the
  // catalog cache — never here.
  "aliasReview": {
    "autoRefresh": true,
    "dismissed": { "glm@openrouter/z-ai/glm-5.4": "2026-09-14T00:00:00.000Z" }
  },

  // User-defined local / OpenAI-compatible providers (v4.2) — written by
  // `amicus provider add`, or hand-edited. id -> normalized entry; `pricing`
  // defaults to {prompt: 0, completion: 0} (the $0 tier) when omitted.
  "providers": {
    "lmstudio": { "type": "openai-compatible", "baseURL": "http://127.0.0.1:1234/v1", "flavor": "lmstudio" },
    "ollama": { "type": "openai-compatible", "baseURL": "http://127.0.0.1:11434/v1", "flavor": "ollama" },
    "vllm-lab": {
      "type": "openai-compatible",
      "baseURL": "http://127.0.0.1:8000/v1",
      "flavor": "vllm",
      "apiKeyEnv": "VLLM_LAB_API_KEY",
      "pricing": { "prompt": 0.0000005, "completion": 0.0000015 }
    }
  },

  // v4.5: opt out of auto-opening the Council Workspace window on an
  // MCP-invoked `amicus_council_run` from Claude Code (local). Absent, null,
  // or anything other than a literal `false` leaves auto-open ON — only an
  // explicit `false` here disables it. See docs/council.md's Council
  // Workspace section for the full decision order (the `ui` MCP param and
  // the hard guards both take precedence over this key either way).
  "workspace": {
    "autoOpen": false
  },

  // Project-level engine configuration is not loaded unless trusted. `true` trusts every project
  // (prefer AMICUS_TRUST_PROJECT_CONFIG=1 per run). See "Project-level engine configuration".
  "trustProjectConfig": false
}
```

A provider id may not shadow one of the five built-in vendors — `openrouter`, `google`, `openai`, `anthropic`, `deepseek` are rejected. `apiKeyEnv` names an env var — the token itself is never written to `config.json`, only to `.env` (`0600`), by `amicus provider add --bearer` or `amicus key <id> <token>`.

An alias whose value is missing, `null`, or not a string is stripped on the next `saveConfig()`
call, with a notice printed to stderr — `config.json` never accumulates dead aliases silently.

**Policy pack precedence.** A saved [policy pack](./usage.md#policy-packs) sits between your flags
and whatever this repo's existing default logic already was for a given knob — the resolution
order everywhere a pack applies is **flag > pack > config default > built-in default.** A pack only
fills in a value you did not type explicitly on the command line; everything below that layer is
unchanged from before packs existed. `--gateway` is the clearest example with all four tiers live
today: an explicit `--gateway` wins, then a pack's `options.gateway`, then `routing.prefer` in
`config.json` (this section, above), then the hard-coded `"auto"` fallback. Most other pack-fillable
options (`timeout`, `maxCost`, `agent`, `thinking`, …) have no `config.json`-level default yet — just
a hard-coded built-in (`DEFAULTS` in `src/cli.js`) — so for those the chain is effectively **flag >
pack > built-in** today. See [Policy packs](./usage.md#policy-packs) for the full per-kind field
reference.

### Cost gate

Two independent pre-flight guards run before a paid model call, both set via top-level
`config.json` keys that are **hand-edited only** — no wizard or CLI command writes them
(`src/sidecar/budget.js`):

- **`maxCostPerMtok`** — hard per-$/Mtok refusal threshold. Refuses any leg whose catalog
  price-per-Mtok exceeds the cap. Defaults to **60**; a non-positive value falls back to that
  default.
- **`maxCost`** — soft ceiling on the estimated total $ for the call. Absent, zero or negative all
  mean no ceiling.

> ⚠️ **`0` means the opposite thing on each key.** `maxCostPerMtok: 0` falls back to the default 60,
> so that guard stays **on**; `maxCost: 0` disables the ceiling entirely. Neither key is turned off
> by setting it to zero in the way you might expect — use `--no-cost-gate` (CLI) or
> `noCostGate` (`amicus_council_run`) to actually disable them.

```jsonc
{
  "maxCostPerMtok": 60,
  "maxCost": 5
}
```

On the CLI, `--max-cost <$>` overrides `maxCost` for that call, and `--no-cost-gate` disables both
guards (e.g. for an intentional o3 run).

Over MCP the per-call override depends on the tool. `amicus_council_run` takes its own `maxCost`
and `noCostGate` params, which forward to the spawned child exactly as the CLI flags do.
**`amicus_start` takes neither.** On that path `maxCostPerMtok` is config-only and nothing can turn
the gate off at all; the soft ceiling is the **effective** `maxCost` — the pack's if the run used a
pack that set one, otherwise the config's (`mcp-server.js:454`). Only one of those two values is in
effect, so raising the other one changes nothing. See
[Troubleshooting: MCP run fails with "budget gate refused the
run"](./troubleshooting.md#mcp-run-fails-with-budget-gate-refused-the-run).

### Uninstall instructions

`npm uninstall -g amicus` removes the package and its bin shims. It does **not** clean up everything
`amicus` and its postinstall left behind — remove these by hand if you want a full uninstall:

| What | Where | Left behind because |
|---|---|---|
| MCP registration in Claude Code | `~/.claude.json` → `mcpServers.amicus` | Written by `scripts/postinstall.js`'s `registerClaudeCode()`; npm has no hook into another app's config file. Remove the `amicus` key under `mcpServers`, or run `claude mcp remove amicus`. |
| MCP registration in Claude Desktop / Cowork | `claude_desktop_config.json` → `mcpServers.amicus` (macOS: `~/Library/Application Support/Claude/`; Windows: `%APPDATA%\Claude\`; Linux: `~/.config/claude/`) | Written by `registerClaudeDesktop()`, same reasoning. Remove the `amicus` key under `mcpServers` by hand. |
| The chat skill | `~/.claude/skills/sidecar/` | Copied by `installSkill()`. Delete the directory. |
| The council skill | `~/.claude/skills/second-opinion/` | Copied by `installCouncilSkill()`. Delete the directory. Every install replaces the files in it, `MODEL-NOTES.md` included; if you had edited that one, the install first copies it to `model-notes.md` in the config folder (`model-notes-2.md`, then `-3`, and so on, if that file already holds something else). |
| The entire config tree | `~/.config/amicus/` (keys, config, catalog cache, both ledgers, your model notes, session index) | Never touched by npm at all — it's outside the package's install footprint by design (so an uninstall doesn't silently delete your API keys, model notes or history). Delete the directory yourself: `rm -rf ~/.config/amicus` (macOS/Linux) or `Remove-Item -Recurse -Force $HOME\.config\amicus` (PowerShell). |
| Per-project session data | `<project>/.claude/amicus_sessions/` in every project you ran Amicus from | Also outside npm's footprint — it lives inside *your* project directories, not the package. Delete per-project if you want it gone. |

If you plan to reinstall later, leaving `~/.config/amicus/` in place is the point — your keys,
aliases, council presets, and model notes carry over untouched.

---

## Dependencies

| Package | Purpose |
|---------|---------|
| `electron` ^43.1.1 | Interactive Amicus window |
| `jest` ^29.0.0 | Testing framework |
| `eslint` ^8.0.0 | Code linting |
| `lint-staged` ^16.3.2 | Run linters on staged files |

The bundled **`opencode-ai`** engine (pinned to `1.19.6`, matched by `@opencode-ai/sdk`) installs automatically as a normal dependency — you don't install it separately. Its own postinstall lays down the per-platform binaries.

> **Legacy names.** Pre-rebrand `SIDECAR_*` environment variables were removed entirely in v2.0.0 — they are no longer read, with no warning. Rename to the `AMICUS_*` equivalents documented above. See [docs/SHIMS.md](./SHIMS.md) for the full removal record and rename table.
