// src/utils/remediation-hints.js
'use strict';

/**
 * Shared, copy-paste remediation hint strings.
 *
 * One source of truth for the fix commands surfaced by `amicus doctor` and by
 * failure messages across the CLI, so the guidance never drifts. Consumed by
 * src/cli-handlers-doctor.js (per-check hints) and reused by sweep'd failure
 * sites (#32) and the MCP recovery surface (#43).
 *
 * The object is frozen — these are a stable copy-paste contract; callers read
 * fields, they do not mutate them.
 */
const REMEDIATION_HINTS = Object.freeze({
  /** Canonical global (re)install. */
  reinstall: 'npm install -g amicus',

  /** `npm cache clean --force` — clears a corrupt npm cache before reinstalling. */
  cacheClean: 'npm cache clean --force',

  /**
   * Engine binaries missing/rolled back. A transient install error can roll
   * back the platform engine packages; re-run, or clean the cache and reinstall.
   */
  reinstallEngine:
    'npm install -g amicus  (a transient install error can roll back the engine binaries — re-run, or: npm cache clean --force && npm install -g amicus)',

  /**
   * Engine binary missing/rolled back AND possibly AV-quarantined. The doctor
   * opencode-bin hint: combines the transient-rollback reinstall guidance with
   * the Windows-Defender allow-list note, matching the electron avHint contract.
   */
  reinstallEngineAv:
    'npm install -g amicus  (a transient install error can roll back the engine binaries — re-run, or: npm cache clean --force && npm install -g amicus). '
    + 'If your antivirus (e.g. Windows Defender) quarantined opencode.exe — unverified, but a known cause — allow-list it first, then reinstall.',

  /**
   * Runtime server-start failure when the opencode engine binary does not
   * resolve on disk. One clear, actionable message replacing the opaque
   * spawn ENOENT — surfaced by startServer (the missing-binary boundary).
   */
  engineMissing:
    'OpenCode engine binary not found — the cause was not verified. Common causes (unverified): '
    + 'an install that skipped or rolled back the engine packages, or antivirus quarantine of opencode.exe. '
    + 'Run "amicus doctor" to check the actual install, reinstall with "npm i -g amicus", '
    + 'and allow-list opencode.exe in your antivirus if quarantine was the cause.',

  /** Electron absent — reinstall to add the interactive GUI (headless still works). */
  reinstallElectron: 'npm install -g amicus  (reinstall to add Electron)',

  /** Point the user at the single recovery hub. */
  runDoctor: 'run: amicus doctor  (diagnoses config, keys, engine & MCP, with copy-paste fixes)',

  /**
   * Self-heal the optional Electron GUI in place (#56). The convergence target
   * for the "reinstall to fix Electron" hints — it provisions the binary from
   * cache (or downloads on demand) WITHOUT a global reinstall, so it can't
   * loop the way `npm install -g amicus` could when the rollback recurs.
   * (`rebuildElectron`, the manual rm-rf-and-reinstall variant, was deleted
   * 2026-08-03 by owner ruling: no live call site once this hint became the
   * target, and its prose asserted unverified causes. A reintroduction must
   * use the unverified-cause voice — absence-pinned in
   * tests/remediation-hints.test.js.)
   */
  doctorFix: 'amicus doctor --fix  (self-heal the Electron GUI in place — provisions the binary; no reinstall, so it can\'t loop)',

  /**
   * D-02: the fix for an npx-cache copy whose repair was REFUSED as `unlisted` (the
   * checksums.json this amicus trusts has no sha256 for that copy's Electron). `doctorFix`
   * would re-run the command that just refused; the copy the MCP launches, run by its own
   * amicus, checks itself against the table it shipped with. The same command
   * `electron-refuse.js :: refuseUnlistedArtifact` names in its skew reason. It repairs the `@latest` copy only,
   * so `doctor-electron-mcp-check.js :: evaluateElectronMcp` uses it only when every refused copy shares one
   * Electron dir, and lists the dirs instead when they differ.
   */
  mcpCopyDoctorFix: 'npx -y amicus@latest doctor --fix  (repairs the copy the MCP launches with its own amicus, against the checksums.json it shipped with; the @latest copy only)',

  /**
   * Duplicate legacy 'sidecar' MCP registration (Phase 4 de-bloat): pre-1.8
   * postinstalls registered the same server twice. `doctor --fix` removes the
   * twin only when it points at amicus; a customized entry is never touched.
   */
  removeLegacySidecar:
    "amicus doctor --fix  (removes the duplicate legacy 'sidecar' MCP entry — same server registered twice; the 'amicus' entry stays)",

  /**
   * Orphaned sessions-index.json.*.tmp files (15a.1/B15): a kill between the
   * atomic tmp-write and rename leaves a stray temp file in the config dir
   * forever. `doctor --fix` sweeps files older than 60s (never a live writer's
   * ms-lived tmp).
   *
   * Voice ruling (Christian, 2026-08-03): this hint keeps its confident cause.
   * "Left by an interrupted write" is definitional, not a guess — the atomic
   * write pattern admits no other producer, and the age gate excludes live
   * writers — so the Plan 3 unverified-cause voice deliberately does NOT
   * apply. Do not re-file it against that criterion.
   */
  sweepSessionIndexTmp:
    'amicus doctor --fix  (sweeps orphaned .sessions-index.json.*.tmp files left by an interrupted write)',

  /**
   * Engine version skew (#133 R-A): a PRESENT engine can still be the WRONG
   * one — the npx-cache copy `npx -y amicus@latest mcp` launches and the
   * global install resolve independently and at different times, and two
   * engine versions writing one shared opencode.db is what produced #133's
   * SQLiteError (since issue 364, two copies that both have it share amicus.db;
   * a copy from before it writes opencode.db). Unlike reinstallEngineAv (antivirus quarantine — a MISSING
   * binary), this is a WRONG-VERSION binary, so the remedy has to touch both
   * sides: reinstall the global copy (which re-resolves to the exact pinned
   * opencode-ai/@opencode-ai/sdk version amicus pins as of 4.7.1), and clear
   * the npx-cache tree so the npx copy re-resolves fresh next time it
   * launches instead of replaying a stale cached one.
   *
   * Review round 2, finding 3: the first cut of this hint said
   * `npm cache clean --force`, which does NOT touch the npx tree — verified
   * against npm's own lib/commands/cache.js (npm 11.16.0): `cache clean`
   * removes `flatOptions.cache` (the registry-metadata cache, `<cache
   * dir>/_cacache`), while npx installs live at the SEPARATE
   * `flatOptions.npxCache` (`<cache dir>/_npx`). That command would have left
   * the skewed npx copy byte-for-byte in place. The correct command is npm's
   * own npx-cache subcommand: `npm cache npx rm` with no keys and `--force`
   * empties the whole npx cache (cache.js's `npxRm`: no keys + force →
   * `fs.rm(npxCache, {recursive:true, force:true})`). Since `doctor --fix`
   * has no dedicated skew branch (WARN only — see doctor-engine-check.js),
   * this hint is the ONLY remedy the user gets — it must actually work.
   */
  engineVersionSkew:
    'npm install -g amicus && npm cache npx rm --force  (reinstalls the global engine to the exact pinned opencode-ai version — amicus pins it exactly as of 4.7.1 — '
    + 'and empties the npx cache, the SEPARATE directory `npm cache clean` does not touch, so the npx-cache copy `npx -y amicus@latest mcp` launches re-resolves fresh to that same pinned version instead of replaying a stale one)',

  /**
   * Orphaned per-session metadata.json.*.tmp files (v4.6.3 PR3 Task 3 / D8):
   * same producer shape as sweepSessionIndexTmp above, one level down — a
   * kill between an atomic write's tmp-write and rename leaves a stray temp
   * file in a session directory forever. `doctor --fix` sweeps files older
   * than 60s (never a live writer's ms-lived tmp).
   *
   * Voice ruling (Christian, 2026-08-03, sweepSessionIndexTmp above): applies
   * verbatim here — the cause is definitional, not a guess, so this hint also
   * keeps its confident voice rather than the unverified-cause voice.
   */
  sweepSessionMetadataTmp:
    'amicus doctor --fix  (sweeps orphaned .metadata.json.*.tmp files left by an interrupted write)',

  /**
   * Stale sessions-index.json entries (R16): session-index.js :: recordSession
   * never removes a row, so a project that is deleted, renamed or moved
   * leaves its taskId -> path entries behind forever, and every
   * recordSession call pays for rewriting the WHOLE index — the per-start
   * cost grows with total sessions ever, not live ones. `doctor --fix`
   * removes only entries whose project path no longer exists on disk
   * (liveness, never age — R16-2): a five-year-old entry for a project that
   * still exists is left alone.
   */
  pruneSessionIndex:
    'amicus doctor --fix  (removes sessions-index.json entries whose project no longer exists on disk — liveness-based, never by age)',

  /**
   * Fabricated bare alias (B3, council review of PR 198 / issue 195): v4.8.0
   * could persist a `<vendor>/<model>` id no catalog row carries. `doctor
   * --fix` rewrites ONLY the narrow, mechanically-unambiguous class -- an
   * alias that classifies `invalid` on the `direct` gateway AND has an
   * unambiguous OpenRouter twin (`pairAcrossGateways`, alias-audit.js's
   * `findFabricatedAliasRepairs`) -- to that twin. Every other stale/drifted
   * alias (typo, retired model, user-invented id) is left for `amicus
   * models --check` instead, never guessed at.
   */
  repairFabricatedAlias:
    'amicus doctor --fix  (rewrites a fabricated bare alias to its catalog-confirmed OpenRouter id — safe only for the narrow class doctor can prove; use `amicus models --check` for anything else)',

  /**
   * A3 (council review of PR 198): same repairable class as
   * `repairFabricatedAlias` above, but the cached catalog `evaluateAliasesCheck`
   * would repair FROM is itself stale (older than doctor's own `catalog`
   * check's freshness window) -- a stale catalog can be missing rows that
   * would make a "fabricated" id look repairable when it is merely unfetched,
   * so the repair declines rather than write on unverified evidence.
   */
  repairFabricatedAliasStaleCatalog:
    'amicus models --refresh, then amicus doctor --fix  (the alias looks fabricated but the cached catalog is stale — refresh it first so the repair rests on current data, not a possibly-incomplete snapshot)',
});

module.exports = REMEDIATION_HINTS;
