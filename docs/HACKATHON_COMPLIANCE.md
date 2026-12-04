# Hackathon Compliance Matrix (Innodata AI Hackathon — Coding Task Factory)

This matrix maps every challenge rule for the **Coding Task Factory** track (`https://github.com/pallets/click`) to concrete enforcement code across Phases 1–3.

| Challenge Requirement | Status | Concrete Enforcement in BENCHFORGE AI |
| :--- | :--- | :--- |
| **Approved Repository Only** (`https://github.com/pallets/click`) | Enforced | `APPROVED_REPOSITORY` constant, `assertApprovedRepositoryUrl()`, Ajv `const`, `StaticTaskValidator` (`APPROVED_REPOSITORY_AND_COMMIT`), `QualityEvaluationService` (`G01_APPROVED_REPO_PINNED_COMMIT`). |
| **Feature-Development Tasks Only** (no bug fixes, no synthetic upstream bugs) | Enforced | `GenerationConfig.featureDevelopmentOnly` locked `true`; Role A/B prompt constraints rejecting bug fixes; `G03_FEATURE_DEVELOPMENT_ONLY` mandatory gate. |
| **Immutable Verified Baseline Commit** | Enforced | 40-char `FULL_COMMIT_SHA_REGEX`; GitHub `/git/tags/:sha` annotated-tag dereferencing; `LOCAL_GIT_CLONE` clean tree + `pytest` exit `0` verification (`G02_VERIFIED_BASELINE`). |
| **Harbor `0.25.0` Compatibility & Layout** | Enforced | `HARBOR_PINNED_VERSION = '0.25.0'`; deterministic 9-file Harbor generator; TOML & structure validation; `HarborCompatibilityService` CLI flag verification. |
| **Independent Test & Solution Authoring** | Enforced | SHA-256 frozen `contract.json` separates Role C (`IndependentTestAuthor`) and Role D (`IndependentSolutionAuthor`); neither sees the other's implementation. |
| **Anti-Leakage & Agent Isolation** | Enforced | `instruction.md` & `Dockerfile` audited by `AGENT_ARTIFACT_ISOLATION` (zero test names/solution hints); `X-Artifact-Audience: EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT` on ZIP exports. |
| **Novelty & Substantive Diversity (5 Tasks)** | Enforced | `NoveltyGuard` (baseline AST, pytest IDs, docs, upstream `main` `CHANGES.rst`, GitHub issues/PRs) + `DiversityEngine` composite matrix + `CollectionValidator` (`targetCount = 5`, max pairwise similarity). |
| **Real Harbor NOP (`0.0`) & Oracle (`1.0`) Gates** | Enforced | `HarborRunner` + `DeterministicRewardEngine` parse raw JUnit XML + `reward.txt` parity, enforcing `G08_NOP_REWARD_ZERO` and `G09_ORACLE_REWARD_ONE` with `INFRA_ERROR` distinct from `0.0`. |
| **Regression Suite Integrity** | Enforced | `RegressionIntegrityService` snapshots upstream test hashes pre-trial, checks expected `pass_to_pass` execution without skips, and verifies post-trial file integrity (`G10_REGRESSION_INTEGRITY`). |
| **Mutation Testing Adequacy** | Enforced | `MutationEngine` + `scripts/mutate_python.py` generate targeted AST mutants on reference-patch lines and execute them in isolated Docker containers (`G12_MUTATION_THRESHOLD` >= `80%`, `0` unresolved/timeouts). |
| **Reproducibility & Bounded Repair** | Enforced | `ReproducibilityService` (`>= 2` NOP + `>= 2` Oracle trials, `G13`) and `RepairOrchestrator` (max `2` bounded attempts without loosening requirements/tests). |
| **Certification & Provenance Honesty** | Enforced | `deriveTaskCertificationState()` requires all 15 mandatory gates + Quality Index `>= 85` + real executed (`LOCAL_EXECUTION` or hash-verified `IMPORTED`) trials. `CONSTRUCTED_ONLY` or preview drafts can never reach `CERTIFIED`. |
| **Server-Side Secret Hygiene** | Enforced | `GEMINI_API_KEY` and `GITHUB_TOKEN` never leave server `process.env`; redacted in logs/errors; scanned in Harbor packages (`NO_CREDENTIALS_EXPOSED`). |
| **Full Headless CLI Parity** | Enforced | Every Phase 1–3 operation runs cleanly via `npm run ...` CLI commands backed by `BenchforgeContainer`. |
