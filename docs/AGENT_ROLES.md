# BENCHFORGE AI — Multi-Agent Roles & Information Boundaries

BENCHFORGE AI Phase 2 decomposes autonomous feature-task synthesis into specialized, schema-validated AI roles in `src/core/generation/AiRolesService.ts` (and `NoveltyGuard.ts` for `NoveltyReviewer`). Every role uses structured JSON output validated against `@google/genai` response schemas and server-side Ajv contracts.

## Role Inventory & Prompt Versions

All prompts are versioned via `PROMPT_VERSIONS` (`2.0.0`) in `src/shared/constants/index.ts`.

| Role | Code Name | Primary Inputs Allowed | Explicitly Isolated / Forbidden Inputs | Primary Output Artifact |
| :--- | :--- | :--- | :--- | :--- |
| **Role A** | `FeatureArchitect` | `RepositoryContextBundle` (`src/click/*.py` bounded excerpts, public AST symbols, doc excerpts, existing test IDs), selected `CLICK_BEHAVIOR_DOMAINS` entry, previously accepted/rejected titles & domains | Never receives other candidates' reference patches, never executes Python code, never receives credentials | `ProposedFeatureIdea` (behavior, requirements, acceptance criteria, edge/negative cases, `BehavioralSignature`, `sourceRefIds`) |
| **Role B** | `RequirementCritic` | Candidate `ProposedFeatureIdea`, baseline commit metadata, `featureDevelopmentOnly: true` rule | Never generates tests or solution patches; cannot weaken baseline compatibility or convert to bug-fix | `RequirementCriticReview` (`APPROVED`, `REFINED_AND_APPROVED`, or `REJECTED`, plus refined `functionalRequirements`, `edgeCases`, `negativeCases`, `backwardCompatibility`) |
| **Novelty Auditor** | `NoveltyReviewer` | Candidate title, proposed behavior, target modules, public APIs, bounded baseline symbols, test sample, preliminary heuristic matches (`BASELINE_SOURCE`, `BASELINE_TESTS`, `UPSTREAM_CHANGELOG`, `GITHUB_ISSUES_PRS`) | Never sees reference solution or generated tests; bounded passive `<untrusted_repo_data>` tags only | Semantic verdict (`NOVEL_INCREMENT`, `POSSIBLE_OVERLAP`, `ALREADY_EXISTS`) fused into `NoveltyEvidence` |
| **Role C** | `IndependentTestAuthor` | **Frozen `StructuredFeatureContract` ONLY** (`contractSha256`), Click test conventions (`CliRunner`, `pytest`), `RepositoryAnalysis` regression test IDs | **Strictly isolated from `SolutionProposal`, `reference.patch`, `edits`, and solution author outputs** | `tests/test_feature.py`, `tests/fail_to_pass.json`, `tests/pass_to_pass.json`, `TestManifest` |
| **Role D** | `IndependentSolutionAuthor` | **Frozen `StructuredFeatureContract` ONLY**, exact target source files from the pinned `pallets/click` baseline commit with SHA-256 hashes | **Strictly isolated from `tests/test_feature.py`, `fail_to_pass.json`, `pass_to_pass.json`, and `TestManifest`** | `SolutionProposal`, `edits` (`hunks` / `updatedContent`), `solution/reference.patch`, `solution/solve.sh` |
| **Role E** | `QualityCritic` | Frozen `StructuredFeatureContract`, `TestManifest` (`test_feature.py`), `SolutionProposal` (`reference.patch` diff), deterministic `RequirementTraceability` | Cannot directly overwrite files or override security/validation rules; issues structured repair instructions when `NEEDS_REPAIR` | `QualityCriticOutput` (`PASS`, `NEEDS_REPAIR`, `REJECT`, `repairInstructions`) |

## Why Independent Isolation Matters

1. **Preventing Test-to-Patch Leakage**: If `IndependentSolutionAuthor` could read `tests/test_feature.py`, the solution could hardcode test inputs or match test-specific helper expectations instead of implementing the `StructuredFeatureContract`.
2. **Preventing Patch-to-Test Circularity**: If `IndependentTestAuthor` could read `solution/reference.patch`, tests could overfit private helper names, internal attributes, or implementation details instead of public CLI/Python behaviors specified in the contract.
3. **Auditability via Contract Freezing**: Between `CONTRACT_REVIEW` and `TEST_GENERATION` / `SOLUTION_GENERATION`, the contract is hashed (`computeContractDigest()` in `StaticTaskValidator.ts`) and persisted as `contract.json`. Both `TestManifest.contractSha256` and `SolutionProposal.contractSha256` must match the frozen `contractSha256`.

## Role D Patch Construction Strategy (`hunks` vs `updatedContent`)

Because `pallets/click` contains large core modules (for example, `src/click/core.py` is 149,005 bytes / 3,826 lines in release `8.5.1`), asking an LLM to regenerate an entire file frequently causes token truncation or timeouts. `IndependentSolutionAuthor` therefore requests verbatim search-and-replace `hunks` (`searchBlock`, `replaceBlock`) as the primary edit representation, with fallback support for full-file `updatedContent` on smaller modules:

- Every `searchBlock` must match verbatim and uniquely (`indexOf === lastIndexOf`) against the baseline source file at the pinned commit.
- `SolutionGenerationService` verifies exact `expectedOriginalSha256`, enforces `src/click/*.py` path allowlisting, blocks forbidden prefixes (`tests/`, `solution/`, `environment/`, `.git/`), rejects null bytes and oversized files (>250 KB), runs non-executing `python3 -c "ast.parse(...)"`, and builds Git-compatible unified diffs (`solution/reference.patch`) deterministically using Myers/LCS line matching.

## Prompt-Injection Defenses Across Roles

- All repository excerpts, docstrings, comments, issues, and changelogs embedded in prompts are wrapped inside `<untrusted_repo_data>...</untrusted_repo_data>` fences with explicit system instructions treating repository text as passive data only.
- Model outputs are parsed as strict JSON and validated by JSON Schema before any downstream artifact is constructed.
- Models never generate or override trusted `environment/Dockerfile`, `solution/solve.sh`, or `tests/test.sh` templates.
