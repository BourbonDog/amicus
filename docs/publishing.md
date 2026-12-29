# npm Publishing

**Package**: `amicus` on npm (public)
**Repo**: `github.com/BourbonDog/amicus`

## How to Publish a New Version

```bash
npm version patch   # or minor/major (bumps version + creates git tag)
git push origin main --tags
```

The `.github/workflows/publish.yml` workflow triggers on `v*` tags and publishes automatically.

## What the Workflow Does

1. `npm ci` — install dependencies
2. `npm publish --access public --provenance` — publish with Sigstore attestation (requires `id-token: write` permission)
3. Create a GitHub Release with auto-generated notes
4. Call the Anthropic API to write richer release notes and update the release

**Publish auth: npm Trusted Publishing (OIDC).** Configured on npm for
`BourbonDog/amicus` + `publish.yml` (2026-06-11). The workflow authenticates via
GitHub's OIDC token (`id-token: write`) — no npm token is used. The runner
upgrades npm first (OIDC publishing needs npm ≥ 11.5; Node 22 bundles 10.x).
Provenance is implied under trusted publishing.

**Secrets:**
| Secret | Purpose |
|--------|---------|
| `ANTHROPIC_API_KEY` | Used in the "Generate release notes with Claude" step (direct `/v1/messages` call). Without it the step exits 0 with a warning and keeps the default GitHub release notes. **As of v1.0.0 this secret exists but is empty — set a real key to get Claude-written notes.** |
| `NPM_TOKEN` | **Legacy — no longer read by the workflow.** Kept only until the first successful OIDC publish confirms trusted publishing end-to-end; then delete the secret and revoke the token on npmjs.com. |

## Publishing history / notes

- v1.0.0 (2026-06-11) was published with `NPM_TOKEN` (granular, bypass-2FA). First
  attempt failed `EOTP` because the original token lacked 2FA bypass.
- Trusted Publishing was configured immediately after launch; the next tagged
  release is the first OIDC publish. If it fails, re-add a bypass-2FA granular
  token as `NPM_TOKEN` and restore the `NODE_AUTH_TOKEN` env on the publish step
  (see git history of `publish.yml`).
- After the first successful OIDC publish, optionally tighten the package's
  publishing access on npmjs.com to require trusted publishing.
- The upstream `jrenaldi79/sidecar` repo had its own npm trusted-publisher
  config; it never applied to this repository.

## Release checklist

Run top-to-bottom before `npm version`:

1. **Model notes:** compare your own notes (`~/.config/amicus/model-notes.md`, and `model-notes-2.md` and so on if they exist) with the shipped page (`skills/second-opinion/MODEL-NOTES.md`). Bring over only measured facts about a named model ID, each with its date and number of runs. No advice, no project material, and no reliability numbers: those come from `amicus council stats`. The page may hold at most 4,500 characters (`tests/model-notes-shipped-docs.test.js` checks it); make room by dropping the oldest facts. The installer knows the shipped page by its first line, so after editing the page refresh the `sha256=` value there: `npx jest tests/model-notes-shipped-docs.test.js` fails and prints the right value. Change nothing else in that line. The PR that changes the page gets a council review (the `council-review` label) like any other.
2. `npm test` green; `npm run lint` clean.
3. **Integration tier, both rails:**
   - `npm run test:integration` (keyless) — must be **0 failures**. This is the same thing the `integration` job in `ci.yml` runs on every push, so it should already be green.
   - `npm run test:integration:live` **with real keys** — must be **0 failures**. This is the only step in the whole release that exercises the paid E2E suites (real CLI/MCP sessions against a real LLM), so it is the only thing that catches a break in the spawn/session/MCP lifecycle or a dead model alias. **It spends money — expect that, and do not skip it because the keyless run was green:** keyless *skips* those suites entirely, so a green keyless run says nothing about them. Locally: `npm run test:integration:live` with `OPENROUTER_API_KEY` set (or a key in `~/.config/amicus/.env`). In CI: dispatch `.github/workflows/integration-live.yml` from the Actions tab. The script carries `--runInBand` as of v4.4.1 (REL-1) and the CI job runs the same script, so **no extra flag is needed on either surface** — if you find an older note telling you to append `-- --runInBand`, it is stale. Expect ~2 minutes rather than ~40 s; that is the serialization, not a hang (see [testing.md](testing.md#which-gate-runs-which-tier)).
   - A suite that reports *skipped* here means the key was not picked up. That is a misconfigured run, not a pass — fix it and re-run.
4. `npm run generate-docs:check` passes (docs/architecture-map.md markers; cross-links in CLAUDE.md, README.md and top-level docs/*.md).
5. **Window sweep:** diff `git log <lasttag>..main --no-merges` against the `[Unreleased]` section and rule on every commit it does not mention — logged, or deliberately left out (a docs-only or CI-only change is a legitimate omission, but the decision has to be made, not fall out of which PR happened to touch `CHANGELOG.md`). Do this before the version pin.
6. Bump `.claude-plugin/plugin.json` `version` to the release version: the `<x.y.z>` that step 9 passes to `npm version`, since `package.json` itself changes only at step 9 (no script syncs it). Also bump `server.json` — both `.version` and `.packages[0].version` — to the same value (no script syncs this either). Also bump the `status --json` **example blocks** in `README.md` and `docs/usage.md` (`"version": "x.y.z"`) — they are drift-test-pinned to `package.json` by `tests/docs-quick-sync.test.js` and have now missed the cut twice (v2.1.0 and v2.2.0). Also bump `packaging/chocolatey/amicus.nuspec`'s `<version>` to the same value — `tests/scripts/package-manifest.test.js` pins it to `package.json`, as it pins `server.json`, so a forgotten bump fails the suite once step 9 bumps `package.json`. **From here until step 9 the suite reads red, by design:** every one of these pins compares against `package.json`, which keeps the old version until step 9's `npm version` (measured: five pin tests fail across `tests/scripts/package-manifest.test.js`, `tests/plugin-manifest.test.js` and `tests/docs-quick-sync.test.js`). Don't chase that red; step 9 turns it green.
7. Update `CHANGELOG.md` (move Unreleased → the new version).
8. **Audit every statement in the release's section of what it does not fix or cover** — a `Known limitations…` bullet, a `### Known limits…` heading, a `**Known limitation:**` entry, or a `…does NOT cover…` bullet — **clause by clause against the entries above it in the same section.** Key the audit to that class, not to any one title: the only bullet ever titled "Known limitations after this release" was retitled at the 4.8.0 cut. It is a rot magnet: measured 2026-08-23, two clauses had already been falsified by entries higher in the same `[Unreleased]` section before the release shipped (BACKLOG-ARCHIVE.md's SI-25 rider).
9. `npm version <x.y.z> --no-git-tag-version` + plugin.json lockstep + server.json lockstep (`.version` and `.packages[0].version`) + amicus.nuspec `<version>` lockstep. **Then run `npm test`:** `npm version` is what turns the version pins green, so this is the run in which every one must pass, and a pin still red here is a site you did not bump. Then a single `chore(release): vX.Y.Z` commit, then push main + tag (publish.yml does the rest); the pre-push hook runs the suite again for the release commit unless it already passed for that exact commit. If you forget the server.json or nuspec bump, `tests/scripts/package-manifest.test.js` fails the suite (`server.json versions stay in lockstep with package.json`; `packaging/chocolatey/amicus.nuspec <version> stays in lockstep with package.json`) — that's your safety net, but don't rely on it; do the bump.
10. **After publish.yml finishes, verify the MCP Registry publish by version, not by search.** Read `s.server.version` from the per-version endpoint, `https://registry.modelcontextprotocol.io/v0/servers/io.github.BourbonDog%2Famicus/versions/<v>`, where `<v>` is the version without the leading `v` (`4.14.1`, not the tag `v4.14.1`) — never `s.version` (the field moved under `server`; the old path silently reads `undefined`). The `/` in the server name must be URL-encoded as `%2F`, as in that URL: an unencoded `/` returns 404, which reads like "not published". A 404 on the encoded URL after the workflow finishes usually means its registry step failed, most often on npm propagation lag, rather than that the publish never happened: check the run, and recover with `docs/DISTRIBUTION.md` §3's re-run path (`gh run rerun --failed`). Prefer the per-version endpoint over `?search=`, which is paginated and can itself hang or answer 504 under load — a 504 from `?search=` is not evidence the publish failed.

- [ ] **Bring the website's privacy page in line.** If `git diff <lasttag> -- PRIVACY.md` shows a change to what is sent where, make the same change in `site/privacy.html`, look for other `site/` pages it makes untrue, and move the effective date in both files and in `tests/privacy-policy-pages.test.js`. A merge publishes `site/` at once, so merge this with the release, not before it. The test compares the dates and two sections only.
- [ ] **Prune the rev's plan docs.** Delete `docs/superpowers/plans/*` belonging to this release in the release-cut commit. Specs in `docs/superpowers/specs/` are permanent and stay. Plans are working documents — they are committed on-branch so they cannot be silently rewritten mid-build, and removed at the cut so `main` never accumulates prescriptions that are false the moment they ship. Git history remains the audit trail. **Keep the parked GoA adoption notes:** the 2026-08-05 plan titled "GoA paper review — adoption notes & design inputs (GOA-1…GOA-8)" belongs to no release; it is the design record of the GoA family, which D-07 parked, and the closed GOA rows in `BACKLOG.md` cite it, so it is not pruned at a cut while the family stays parked. **Keep any plan an open `BACKLOG.md` row cites** (`git grep -n "superpowers/plans/" -- BACKLOG.md`, rows still marked `- [ ]`); it goes at the first cut after the row is closed. `npx jest tests/docs-plan-refs.test.js` fails if anything still cites a specific plan.
