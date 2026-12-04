# BENCHFORGE AI — System Architecture (Phases 1–3)

BENCHFORGE AI uses a layered, contract-driven TypeScript architecture where **one canonical service container** (`src/core/BenchforgeContainer.ts`) powers the Express HTTP API, the 9-page Vanilla TypeScript web application, and all standalone CLI utilities (`scripts/*.ts`).

---

## 1. Shared Contracts Layer (`src/shared/`)

- **`constants/index.ts`**: Approved repository (`https://github.com/pallets/click`, `BSD-3-Clause`), pinned Harbor CLI version (`0.25.0`), `PROMPT_VERSIONS` (`2.0.0`), 15 `PIPELINE_STAGES`, 10 `VALIDATION_STAGES`, 10 `CLICK_BEHAVIOR_DOMAINS`, 8 AST `MUTATION_OPERATORS`, `QUALITY_POLICY_DEFAULTS` (target `5` tasks, mutation budget `8`, mutation threshold `0.80`, repair budget `2`, reproducibility trials `2` NOP + `2` Oracle, Quality Index threshold `85`, weights `20/25/25/20/10`), and forbidden patch target lists.
- **`types/index.ts`**: Versioned interfaces (`schemaVersion: "1.0.0"`) spanning Phase 1 baseline/diagnostics, Phase 2 generation/contracts/novelty/diversity/packaging, and Phase 3 Harbor trials/rewards/regression/mutation/reproducibility/quality/passports/collection/imports.
- **`schemas/index.ts`**: Ajv + `ajv-formats` schemas (`validateContract`, `assertValidContract`), `deriveTaskCertificationState()`, and `validateBaselineVerificationIntegrity()`.

---

## 2. Core Services Layer (`src/core/`)

### Phase 1 — Infrastructure, Repository & Gemini
- **`storage/AtomicStorage.ts`**: Atomic temp-file write + `rename`, SHA-256 digest calculation (`sha256Hex`), and `resolveSafePath()` boundary + `realpathSync` symlink confinement.
- **`config/FactoryConfigService.ts`**: Loads defaults and `workspace/config/factory.config.json`; locks `featureDevelopmentOnly: true`; validates approved repo URL; redacts API keys/tokens via `redactSecrets()`.
- **`environment/EnvironmentDetector.ts`**: Probes `node`, `git`, `python3`, `pytest`, `docker`, `harbor`, disk space, `GEMINI_API_KEY`, and `HOSTED_PREVIEW` vs `LOCAL_NODE` execution policy.
- **`repository/RepositoryManager.ts`**: Dual-mode baseline acquisition (GitHub REST API metadata & annotated tag dereferencing vs local clean detached-HEAD `git clone` + `pytest` baseline verification) protected by a repository mutation lock.
- **`repository/RepositoryAnalyzer.ts`**: Executes `scripts/analyze_repository.py` (`ast` module, non-executing) with `PARTIAL_TREE_ONLY` fallback if Python is unavailable.
- **`gemini/GeminiProvider.ts`**: Server-side `@google/genai` integration with `models.list()`, text/Ajv structured probes, error taxonomy, retries/fallback routing, `AsyncSemaphore` concurrency limits, and persistent request/token budget enforcement.

### Phase 2 — Multi-Agent Feature Synthesis & Packaging
- **`generation/RepositoryContextBuilder.ts`**: Extracts bounded (`<= 32 KB`) per-domain source/test/doc bundles with `sourceRefId` and SHA-256 anchors.
- **`generation/NoveltyGuard.ts`**: Checks baseline AST symbols, existing pytest IDs, Click docs, upstream `main` `CHANGES.rst`, GitHub issues/PRs, prior accepted candidates, and optional AI semantic similarity.
- **`generation/DiversityEngine.ts`**: Normalizes `BehavioralSignature` vectors and computes pairwise composite similarity (`0.30*signature + 0.30*tfidf + 0.25*apiModule + 0.15*behavioralRules` + anti-cosmetic rename guard).
- **`generation/AiRolesService.ts`**: Enforces isolated prompts across Roles A (`FeatureArchitect`), B (`RequirementCritic`), C (`IndependentTestAuthor`), D (`IndependentSolutionAuthor`), and E (`QualityCritic`).
- **`generation/TestGenerationService.ts` & `SolutionGenerationService.ts`**: AST validates generated feature tests (banning skips/xfails/source-inspection gaming) and builds `src/click/*.py` patches via unique verbatim search/replace hunks, AST syntax checks, LCS diffs, and local disposable worktree `git apply --check`.
- **`generation/TraceabilityService.ts` & `HarborTaskPackager.ts`**: Maps every `REQ-*` requirement to test IDs and source edits, and emits the canonical 9-file Harbor `0.25.0` package using immutable server-side templates (`Dockerfile`, `solve.sh`, `test.sh`, `task.toml`).
- **`validation/StaticTaskValidator.ts` & `generation/ZipExporter.ts`**: Audits 16 static/anti-leakage/template checks and provides path-confined ZIP export and safe ZIP buffer parsing (`parseZipBuffer()`).
- **`generation/GenerationOrchestrator.ts`**: Coordinates `PRE_FLIGHT` through `GENERATION_COMPLETE`, single-run `409` locking, dead-owner stale `RUNNING` -> `INTERRUPTED` checkpoint reconciliation, cooperative cancel/resume, and bounded repair loops.

### Phase 3 — Validation, Mutation, Repair & Certification
- **`validation/HarborCompatibilityService.ts`**: Probes installed `harbor --version` / `--help`, verifies pinned `0.25.0` compatibility flags (`run`, `-p`, `-a`, `-o`), and checks Docker daemon availability.
- **`validation/HarborRunner.ts`**: Invokes real `harbor run` CLI processes (`execFile`, zero shell interpolation) for `NOP` (`--agent nop`) and `ORACLE` (`--agent oracle`) modes under strict timeouts and persists per-trial artifacts under `workspace/evidence/validations/`.
- **`validation/DeterministicRewardEngine.ts`**: Parses JUnit XML (`feature_junit.xml`, `regression_junit.xml` — handling parameterized, multi-line, self-closing, duplicate, and error cases), validates pytest exit codes, enforces feature/regression parity with `reward.txt`, and flags collection errors (`INFRA_ERROR`) or tampered reward mismatches.
- **`validation/RegressionIntegrityService.ts`**: Snapshots upstream test SHA-256 hashes before trials, verifies expected `pass_to_pass` test IDs actually executed without `pytest.skip` suppression, and verifies post-trial file hashes remain unchanged.
- **`validation/MutationEngine.ts` + `scripts/mutate_python.py`**: Uses Python `ast` solely on `reference.patch`-modified lines to construct up to 8 semantic mutants across 8 operator categories (`CONSTRUCTED_ONLY` in preview). Locally executes each mutant inside isolated `--network=none` Docker containers (`mutated` -> `test_feature.py` + `pass_to_pass` subset) classifying `KILLED`, `SURVIVED`, `INVALID`, `EQUIVALENT`, `TIMEOUT`, or `UNRESOLVED`, computing score = `killed / (killed + survived)`.
- **`validation/AlternativeImplementationEvaluator.ts`**: Evaluates secondary valid implementation sketches in isolated containers when enabled to detect implementation-overfitted tests.
- **`validation/RepairOrchestrator.ts`**: Bounded (`repairBudget = 2`), failure-classified (`CONTRACT_AMBIGUOUS`, `TEST_IMPLEMENTATION_BUG`, `SOLUTION_IMPLEMENTATION_BUG`, `REGRESSION_BREAKAGE`, `ENVIRONMENT_ERROR`, etc.) repair loop that never loosens tests or alters `task.toml`/`Dockerfile` gates.
- **`validation/ReproducibilityService.ts`**: Runs repeated paired `NOP` + `ORACLE` trials (`>= 2` each by default) to confirm deterministic `0.0` / `1.0` rewards and test counts.
- **`validation/QualityEvaluationService.ts`**: Evaluates **15 mandatory binary gates** and computes the weighted **Quality Index (`0–100`)** (`Novelty 20%`, `Mutation 25%`, `Traceability 25%`, `Reproducibility 20%`, `Diversity 10%`).
- **`validation/QualityPassportService.ts`**: Issues canonical-JSON SHA-256 `quality_passport.json` (`CERTIFICATION_PASSPORT` when certified, `ASSESSMENT_REPORT` otherwise) and detects post-issuance tampering or file drift (`STALE`).
- **`validation/CollectionValidator.ts`**: Evaluates the 5-task collection certification target, verified baseline alignment, diversity matrix pass, and active passports (`COMPLETE` vs `INCOMPLETE`).
- **`evidence/EvidenceImportService.ts`**: Imports externally executed local Docker/Harbor ZIP or JSON bundles (`POST /api/evidence/import`), enforces path/zip safety and `packageSha256` + `baselineCommitSha` pinning, recomputes deterministic rewards & quality scores, and updates task certification state cleanly with `validationProvenance: "IMPORTED"`.
- **`validation/ValidationOrchestrator.ts`**: Orchestrates the 10-stage Phase 3 pipeline per task (`VALIDATION_PREFLIGHT` through `PASSPORT_ISSUANCE`), handles `409`/`412`/`404` typed `ValidationOrchestratorError` guards, checkpoint persistence, and stale `RUNNING` -> `INTERRUPTED` recovery.

---

## 3. Transport & Presentation Layers (`src/server/` & `src/client/`)

- **Express Server (`src/server/app.ts`, `routes/api.ts`, `middleware/security.ts`)**: Enforces `Origin` checks on mutations, loopback-only local privileged routes, `15mb` raw ZIP limit on `/api/evidence/import`, and secret-redacting `safeErrorHandler` JSON error envelopes.
- **Vanilla TypeScript SPA (`src/client/`)**: History-API router across 9 operational views (`/`, `/repository`, `/generation`, `/tasks`, `/validation`, `/mutation`, `/activity`, `/evidence`, `/settings`) consuming typed `apiClient.ts` endpoints.
