# BENCHFORGE AI — Production Release Checklist

Run and verify every gate below before cutting a release or exporting final submission deliverables.

## 1. Source, Build & Dependency Hygiene

- [ ] `/.npmrc` sets `legacy-peer-deps=true` and `npm ci --dry-run` exits `0`.
- [ ] `package-lock.json` is present and matches `package.json`.
- [ ] `npm run typecheck` (`tsc --noEmit`) passes with `0` errors.
- [ ] `npm run lint` passes with `0` errors or warnings.
- [ ] `npm run build` succeeds and populates `dist/index.html` and `dist/assets/`.
- [ ] `npm test` (Vitest) passes 100% of test cases across Phases 1–4.
- [ ] `python3 -m unittest discover -s tests -v` passes 100% of AST analyzer & mutator tests.
- [ ] `npm audit --json` shows zero critical/high actionable runtime vulnerabilities (`0` vulnerabilities target).

## 2. Security & Runtime Honesty

- [ ] `ReleaseReadinessService` secret scan reports zero credential literals in source, scripts, config, or docs.
- [ ] `isConfiguredSecretValue()` rejects all `.env.example` placeholder strings.
- [ ] No fake tasks, fabricated trials, or `LOCAL_EXECUTION` claims exist in hosted preview snapshots.
- [ ] `/api/health` responds HTTP `200` with `phase: "PHASE_4"` and zero error traces.
- [ ] `WorkspaceSnapshotService` refuses restoring over non-empty `tasks/` or `runs/` unless `forceOverwrite: true` (`409 SNAPSHOT_OVERWRITE_DENIED`).

## 3. Authoritative Benchmark Collection Gates (Local Execution)

- [ ] `npm run doctor` confirms local execution with Docker + `harbor==0.25.0` + `GEMINI_API_KEY`.
- [ ] `npm run repo:prepare -- --release 8.5.1` and `npm run baseline:verify` confirm `VERIFIED` baseline commit `cf19179e8e2fd54c601378cec9e0d21bb12b6fb1`.
- [ ] `npm run collection:check` reports **5 / 5** tasks passing Official Harbor Acceptance (`NOP=0.0`, `Oracle=1.0`, `Regression=PASSED`, `BaselineIntegrity=PASSED`).
- [ ] `npm run collection:check` reports **`COMPLETE`** internal certification (**5 / 5** `INTERNALLY_CERTIFIED` tasks with `Mutation >= 80%`, `Quality Index >= 85`, reproducible trials, non-stale `QualityPassport`s, and Diversity `< 0.55`).
- [ ] `npm run submission:check` reports `submissionReady: true` with `blockers: []`.
- [ ] `npm run submission:export` produces `submission/` and `sha256sum -c submission/checksums.sha256` passes cleanly.
