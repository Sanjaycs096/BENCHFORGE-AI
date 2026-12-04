# BENCHFORGE AI — Phase 2 Autonomous Generation Pipeline

`GenerationOrchestrator` (`src/core/generation/GenerationOrchestrator.ts`) coordinates deterministic repository grounding, novelty/diversity gating, contract freezing, independent test/patch synthesis, traceability auditing, Harbor `0.25.0` packaging, and static validation.

## 1. Pipeline Stages (`PIPELINE_STAGES`)

1. **`PRE_FLIGHT`**: Acquire single-run lock, validate `GenerationConfig` via Ajv, verify Gemini configuration & remaining request/token budget, verify `BaselineManifest` exists, and enforce `LOCAL_VERIFIED` preconditions (HTTP `412` if `localExecutionAllowed` is false or `verificationStatus !== 'VERIFIED'`).
2. **`BASELINE_CONTEXT`**: Load `RepositoryAnalysis` (running AST analyzer if absent) and construct bounded per-domain `RepositoryContextBundle` via `RepositoryContextBuilder` (<=32 KB total per bundle, <=180 lines/5,500 chars per source excerpt, SHA-256 file hashes recorded).
3. **`FEATURE_DISCOVERY`**: Select target behavior domain in seed-rotated order across `CLICK_BEHAVIOR_DOMAINS`; invoke Role A (`FeatureArchitect`) to propose a `ProposedFeatureIdea` grounded in explicit `sourceRefIds` and `BehavioralSignature`.
4. **`NOVELTY_SCREENING`**: Run `NoveltyGuard.screenCandidate()` across baseline AST symbols, baseline tests, baseline docs, upstream `main` `CHANGES.rst`, GitHub issues/PRs, prior accepted candidates, and optional `NoveltyReviewer`. Non-`NO_MATCH_FOUND` candidates are recorded in `rejected-candidates.json` and dropped.
5. **`DIVERSITY_SCREENING`**: Run `DiversityEngine.evaluateAgainstAccepted()` against all previously accepted candidates using composite signature/TF-IDF/API/rule similarity (`threshold = config.diversityThreshold`, default `0.72`). Too-similar proposals are rejected cleanly.
6. **`CONTRACT_GENERATION` & `CONTRACT_REVIEW`**: Build initial `StructuredFeatureContract`, invoke Role B (`RequirementCritic`) to tighten requirements, edge cases, negative cases, and backward compatibility (or reject bug fixes/ambiguous specs), then compute canonical `contractSha256` and **freeze** `contract.json`.
7. **`TEST_GENERATION`**: Invoke Role C (`IndependentTestAuthor`) seeing **only** the frozen contract + Click test conventions. `TestGenerationService` checks `pytest.skip`/`xfail`/introspection bans, validates requirement IDs, parses Python AST (`ast.parse`), and builds `tests/test_feature.py`, `fail_to_pass.json`, `pass_to_pass.json`, and `TestManifest`.
8. **`SOLUTION_GENERATION` & `PATCH_CONSTRUCTION`**: Invoke Role D (`IndependentSolutionAuthor`) seeing **only** the frozen contract + pinned `src/click/*.py` baseline files + SHA-256 digests. `SolutionGenerationService` validates paths, SHA-256 hashes, verbatim `hunks` (or full content), Python AST, Myers/LCS unified diff (`solution/reference.patch`), and (in `LOCAL_VERIFIED` mode only) executes disposable `git apply --check`.
9. **`TRACEABILITY_REVIEW`**: `TraceabilityService` maps every `REQ-*` ID to positive/negative tests and modified `src/click/*.py` files. Role E (`QualityCritic`) reviews contract + tests + patch + traceability; if `NEEDS_REPAIR` and `repairAttempts < maxRepairAttempts`, bounded repair loops run on Role C / Role D up to `maxRepairAttempts`.
10. **`PACKAGE_BUILD` & `STATIC_VALIDATION`**: `HarborTaskPackager` writes all 9 Harbor `0.25.0` files + evidence sidecars cleanly to `workspace/tasks/<task-id>/`. `StaticTaskValidator` runs all 16 structural/security/isolation checks (`PATCH_APPLICABILITY_CHECK` and `HARBOR_RUNTIME_EXECUTION` recorded honestly).
11. **`CANDIDATE_REGISTRATION` & `GENERATION_COMPLETE`**: Registers candidate into `workspace/registry/tasks.json`, writes `diversity-matrix.json`, `generation-summary.json`, and `rejected-candidates.json`.

## 2. Resilience, Cancellation & Resume

- **Active Run Lock**: Concurrent `startRun()` calls while a run is active throw `409 GENERATION_RUN_ACTIVE`.
- **Cooperative Cancellation**: `POST /api/generation/runs/:runId/cancel` triggers the run's `AbortController`, stops pending Gemini dispatches (`GEMINI_CANCELLED`), marks the run `CANCELLED` with `resumable: true`, and preserves already accepted candidates.
- **Orphaned Run Reconciliation**: On `listRuns()` / `getRun()`, `reconcileStaleRun()` detects manifests left `RUNNING` or `QUEUED` from a prior server process restart and marks them `CANCELLED` (`resumable: true`) so the UI never remains stuck.
- **Resume**: `POST /api/generation/runs/:runId/resume` resumes `CANCELLED` or `PARTIAL_SUCCESS` runs toward `targetTaskCount`, skipping previously rejected/accepted attempt slots and preserving existing accepted tasks.
