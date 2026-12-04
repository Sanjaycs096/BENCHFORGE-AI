# Phase 2 & Phase 3 Contracts

Phase 2 upgrades the Phase 1 contracts into active, Ajv-enforced schemas (`src/shared/schemas/index.ts`, `src/shared/types/index.ts`, `src/core/contracts/Phase2Contracts.ts`) validated on every generation run, Gemini probe, task package build, and static report.

## 1. Active Phase 2 Contracts (`schemaVersion: "1.0.0"`)

| Contract | File / Producer | Purpose |
| :--- | :--- | :--- |
| `GeminiModelDiscoveryResult` | `GeminiProvider.discoverModels()` | Lists live `@google/genai` `models.list()` metadata alongside probed text/structured access states and fallback catalog disclosure. |
| `GeminiStructuredTestResult` | `GeminiProvider.testStructuredConnection()` | Records real structured JSON output verified by Ajv, actual model used, fallback flag, and latency. |
| `RepositoryContextBundle` | `RepositoryContextBuilder` | Bounded per-domain baseline context (`<=32 KB`), public AST symbols, source excerpts (`sourceRefId`, SHA-256), existing test IDs, and doc excerpts. |
| `BehavioralSignature` | `FeatureArchitect` / `DiversityEngine` | Normalized structural representation (`behavioralDomain`, `affectedModules`, `affectedPublicApis`, `userVisibleOperation`, `inputConditions`, `stateTransitions`, `expectedOutputs`, `interactionConstraints`, `acceptanceCategories`). |
| `NoveltyEvidence` | `NoveltyGuard` | Records searched sources, heuristic/GitHub/AI matches, `duplicateRiskScore`, `outcome`, and explicit limitations. |
| `DiversityMatrix` | `DiversityEngine` | Records pairwise similarity vectors (`signatureOverlapScore`, `lexicalSimilarityScore`, `apiModuleOverlapScore`, `behavioralRuleOverlapScore`, `compositeSimilarityScore`) and batch acceptance/rejection decisions. |
| `StructuredFeatureContract` | `GenerationOrchestrator` + `RequirementCritic` | Frozen, SHA-256 hashed (`contractSha256`) behavioral contract isolating Role C and Role D. |
| `TestManifest` | `TestGenerationService` | Tracks `testCases` mapped to `REQ-*` IDs, `fail_to_pass.json`, `pass_to_pass.json`, AST syntax validity, and `contractSha256`. |
| `SolutionProposal` | `SolutionGenerationService` | Records `src/click/*.py` edits, original/new SHA-256 digests, unified diff (`patchSha256`), and honest `patchApplicability` (`UNVERIFIED`, `APPLICABLE`, `FAILED`). |
| `RequirementTraceability` | `TraceabilityService` | Maps every `REQ-*` ID to positive/negative test IDs and modified `src/click/*.py` files (`coverageRatio`, `unmappedRequirements`, `unjustifiedTests`). |
| `StaticValidationReport` | `StaticTaskValidator` | Records 16 blocking/info checks plus explicit `notPerformedChecks` (`PATCH_APPLICABILITY_CHECK`, `HARBOR_RUNTIME_EXECUTION`). |
| `CandidateArtifactManifest` | `HarborTaskPackager` | Indexes all 9 Harbor files + sidecar evidence files, lifecycle state, `contractSha256`, and `packageFilesSha256`. |
| `GenerationRunManifest` & `RunStageEvent` | `GenerationOrchestrator` | Tracks run configuration, stage transitions, active/accepted/rejected/failed candidates, request/token usage, `resumable` flag, and failure diagnostics. |

## 2. Reserved Phase 3 Contracts

`HarborRunResult` (`NOP` / `ORACLE` container execution outcomes), `MutationRunResult`, and `QualityPassport` (`CERTIFIED` issuance) remain strictly reserved for Phase 3 Docker + `harbor==0.25.0` execution and are enforced as uncertified (`DRAFT_UNVERIFIED_BASELINE` or `AWAITING_HARBOR_VALIDATION`) by `deriveTaskCertificationState()`.

## 3. Verified Harbor `0.25.0` Package Layout

```text
workspace/tasks/<task-id>/
  instruction.md
  task.toml
  environment/
    Dockerfile
  solution/
    solve.sh
    reference.patch
  tests/
    test.sh
    test_feature.py
    fail_to_pass.json
    pass_to_pass.json
```
