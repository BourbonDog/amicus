# JSON output schemas

Every JSON document Amicus emits carries a versioned envelope: `{ "schemaVersion": <n>, "type": "<doc-type>", … }`.
Published JSON Schemas (draft 2020-12) live in [`schemas/`](../schemas/) at the repo root and ship in the npm tarball —
validate any `--json` output with them (e.g. `ajv validate -s node_modules/amicus/schemas/run.schema.json -d out.json`).

**Stability contract:** within a `schemaVersion`, fields are only ever ADDED. Any rename/removal bumps the family's version.
Schemas leave `additionalProperties` open for exactly this reason — a doc with extra fields still validates.

**Leg riders.** A run document (and each `wave.json` leg) may also carry emit-when-set riders that `run.schema.json` declares: `ttftMs`, `finish`, `variant`, `variantUnverified`, `backstop`, `promoted`, since N-01 `lateError` — an error the engine reported after the leg had produced usable output, stored redacted and capped at 800 characters, and, since issue 379, `sources` — for a leg that used the web tools, or that read a file showing an address it cites, the pages it opened, on a council run with the page reader on also what read each of them (`by`) and how often a reader refused (`readerLimited`), and where it saw each address it cites (addresses only, no page text; see [council.md](./council.md#amicus-council-report)). A council copies `lateError` onto that leg's `runStats` row in `tally.json` and `verdict.json`.

**Notices.** A `start`, `continue`, `resume` or `council run` document on stdout, and the error envelope of any `--json` refusal (`error.schema.json`), carry a top-level `notices` array of sentences (no `Notice: ` prefix) when the command wrote a notice a reader of stdout would otherwise miss, such as the project-level engine configuration notice; absent means none. A wave document's `notices` array (always present) carries the same.

## Families

| Family | schemaVersion | Types |
|---|---|---|
| result | 2 | `run`, `wave`, `abort`, `error`, `spend`, `model-catalog`, `alias-audit`, `doctor` |
| council | 2 (v4.0 bumped 1→2) | `council-tally`, `council-verdict`, `council-stats`, `council-validate`, `council-run` |
| observability | 1 | `event`, `progress` (v4.3, spec §4.2 — the events stream and the progress snapshot) |

`wave-live` and `run-live` are not a new family: they're the existing **result family (v2)** `wave`/`run` docs, composed at read time with an additive `view:'live'` marker — `amicus_status` stamps `schemaVersion: 2` (`stampEnvelope`) exactly as the durable `wave.json`/per-leg `run` docs do. `council-run-live` is the composed council live status payload (`buildCouncilStatusPayload`) — a point-in-time `amicus_status` snapshot like the other live/ack payloads in [Documented exclusions](#documented-exclusions), not a versioned result doc — and carries **no `schemaVersion` key at all**.

## Files

| Schema | Emitted by |
|---|---|
| [`run.schema.json`](../schemas/run.schema.json) | `start`/`read`/`resume`/`continue --json`; every wave leg |
| [`wave.schema.json`](../schemas/wave.schema.json) | `fanout --json`; `wave.json` |
| [`abort.schema.json`](../schemas/abort.schema.json) | `abort <id|--all> --json` |
| [`error.schema.json`](../schemas/error.schema.json) | every `--json` pre-flight/validation/route failure (stdout, exit 1) and every MCP error tool-text |
| [`spend.schema.json`](../schemas/spend.schema.json) | `spend --json` |
| [`model-catalog.schema.json`](../schemas/model-catalog.schema.json) | `models --json` |
| [`pack.schema.json`](../schemas/pack.schema.json) | policy pack configuration files (council, fanout, or solo) |
| [`alias-audit.schema.json`](../schemas/alias-audit.schema.json) | `models --check --json` |
| [`doctor.schema.json`](../schemas/doctor.schema.json) | `doctor --json` |
| [`council-tally.schema.json`](../schemas/council-tally.schema.json) | `council tally --json`; `amicus_council_tally` |
| [`council-verdict.schema.json`](../schemas/council-verdict.schema.json) | `council verdict --json`; `amicus_verdict`; `verdict.json` |
| [`council-stats.schema.json`](../schemas/council-stats.schema.json) | `council stats --json`; `amicus_council_stats` |
| [`council-validate.schema.json`](../schemas/council-validate.schema.json) | `council validate --json` |
| [`council-run.schema.json`](../schemas/council-run.schema.json) | the headless council engine's `run.json` manifest, written by `amicus council run` and `amicus_council_run` (open at its top level to fields it does not name) |
| [`event.schema.json`](../schemas/event.schema.json) | `events.jsonl` lines — one append-only file per wave dir / council-run dir, milestone events appended by fan-out waves and council runs (wave/leg/run/stage lifecycle) |
| [`progress.schema.json`](../schemas/progress.schema.json) | `progress.json` — a leg/solo session's lifecycle stage + raw per-leg usage snapshot |
| [`wave-live.schema.json`](../schemas/wave-live.schema.json) | `amicus_status` on a running wave — the composed doc, `view:'live'` + per-leg read-time usage |
| [`run-live.schema.json`](../schemas/run-live.schema.json) | `amicus_status` on a running single session — the composed doc, `view:'live'` + read-time usage |
| [`council-run-live.schema.json`](../schemas/council-run-live.schema.json) | `amicus_status` on a running council run (`buildCouncilStatusPayload`) — the composed doc, `view:'live'` + read-time usage |

## Breaking change at v4.0 — `council stats --json`

Pre-4.0, `council stats --json` (and the `amicus_council_stats` MCP tool) emitted a **bare array** of per-model rows.
v4.0 wraps it: `{ "schemaVersion": 2, "type": "council-stats", "models": [ … ] }`. The row shape is unchanged.
This is the one non-additive shape change in the envelope unification; migrate `doc[0]` → `doc.models[0]`.

A `taskRuns` list is added beside `models` when task runs have been recorded (see [council.md](./council.md#amicus-council-stats)).

## Documented exclusions

- **The JSONL files** (`council-ledger.jsonl`, `council-task-runs.jsonl`, `spend-ledger.jsonl`): internal
  append-only storage, not emitted/published docs. `spend-ledger.jsonl` stays at its own v1
  row format (`SPEND_LEDGER_SCHEMA_VERSION` is 1, unrelated to the envelope versions above).
  `council-ledger.jsonl` is at `LEDGER_SCHEMA_VERSION` **2** (v4.7 GOA-7): v2 rows may carry
  `resolvedModel` — the executable id that actually served. **Legacy-read, no migration:**
  readers never inspect a row's schemaVersion; a row without `resolvedModel` (all pre-v2
  history, plus leg-less rows whose resolution is unknowable) simply aggregates under its
  alias — a group is marked `legacy` in `council stats` output only when EVERY row in it
  lacks `resolvedModel`. `spend.schema.json` (above) is still the published doc built from
  `spend-ledger.jsonl` rows — neither ledger's row shape itself is published.
- **`amicus_list`** (MCP): returns a bare JSON array of session rows; a wrap would be a second breaking change and is deliberately not taken.
- **`setup` / `update` / `key`**: interactive-only commands with no `--json` mode.
- **MCP acks and live-status snapshots** (start/resume/continue/abort acks, `amicus_status`/`amicus_wait` bodies): carry the envelope keys with subject-family types (`run`/`wave`/`abort`) but are point-in-time snapshots, not the durable result docs the published schemas describe. A session's body may carry `resumeFailed` (declared in `run-live.schema.json`): a sentence saying that the last `amicus_resume` did not start and that the status and result shown are from an earlier run, not from this resume. A wave's body carries `reason` when the wave ended `error` or `crashed`, and each failed leg's row carries its own `reason` when one was recorded (#373); `wave-live.schema.json` declares both as optional strings.
- **Fencing:** MCP council tool text arrives wrapped in the `<untrusted_sidecar_output>` fence with the JSON intact inside; CLI `--json` stdout is never fenced. Inside the fence, the `<` that opens a tag of the fence's own name reads `&lt;` (a model quoting `</untrusted_sidecar_output>` reads `&lt;/untrusted_sidecar_output>`). The tag is recognised as a normalizing reader would see it: invisible characters (Unicode control, format, nonspacing and enclosing marks, separators, unassigned and private-use code points, every default-ignorable code point such as the Hangul fillers, and the braille blank U+2800) around the `/` or between the name's letters, and full-width or other NFKC-equivalent forms of `<` (U+FE64, U+FF1C), `/` and the letters, still make a tag, and its opener reads `&lt;`. A character that renders as a visible glyph (a letter of any script, a spacing mark, a digit, punctuation, a symbol) between the `<` and the name means a reader sees no tag, so it is left alone. A name spelled with look-alike letters of another script (for example a Cyrillic letter for its Latin twin) is not recognised and stays unescaped: an accepted residual. No other character is changed, so the JSON still parses and only the values holding such a tag differ.
