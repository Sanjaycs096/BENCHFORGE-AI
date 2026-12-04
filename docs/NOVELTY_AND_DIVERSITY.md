# BENCHFORGE AI — Novelty Screening & Behavioral Diversity Engine

To prevent the factory from generating tasks that duplicate existing `pallets/click` functionality or producing 5 disguised variants of the same feature, every candidate passes two mandatory pre-generation gates: **NoveltyGuard** and **DiversityEngine**.

## 1. Multi-Source Novelty Screening (`src/core/generation/NoveltyGuard.ts`)

`NoveltyGuard.screenCandidate()` inspects a proposed feature before expensive contract refinement, test synthesis, and patch construction run:

1. **Keyword & API Token Extraction (`extractSearchTerms`)**:
   - Extracts up to 14 significant tokens (length >= 4, excluding domain stopwords like `click`, `command`, `option`, `argument`, `parameter`, `support`) from `title`, `proposedBehavior`, `publicApiExpectations`, and `behavioralSignature.userVisibleOperation`.
2. **Baseline AST Symbol Comparison (`BASELINE_SOURCE`)**:
   - Computes Jaccard similarity against `RepositoryAnalysis.symbols` (`qualifiedName`, `signature`, `docstring`) in `targetModules` and `src/click/core.py`.
   - Checks exact matches for proposed public API identifiers against existing symbols in target modules (recording `similarityScore: 0.65` overlap warnings when extending existing classes/functions).
3. **Baseline Test Identifier Screening (`BASELINE_TESTS`)**:
   - Compares candidate terms against all discovered test node identifiers (`analysis.discoveredTestIdentifiers`). Overlap >= 0.5 is recorded; >= 0.72 forces `EXISTING_FEATURE` rejection.
4. **Baseline Documentation Check (`BASELINE_DOCS`)**:
   - Checks `contextBundle.documentationExcerpts`; flags hits when >= 75% of candidate search terms already appear in baseline docs.
5. **Best-Effort Upstream `main` Changelog & GitHub Issues/PRs (`UPSTREAM_CHANGELOG`, `GITHUB_ISSUES_PRS`)**:
   - Fetches `https://api.github.com/repos/pallets/click/commits/main` and inspects `CHANGES.rst` at `main` plus `https://api.github.com/search/issues?q=repo:pallets/click+...` (cached 30 minutes under `workspace/cache/`).
   - If offline or rate-limited, honestly appends the limitation to `NoveltyEvidence.limitations` without fabricating clearance.
6. **Prior Accepted Candidates (`PRIOR_ACCEPTED_TASKS`)**:
   - Checks title token Jaccard overlap >= 0.65 against previously accepted tasks in the active run/registry.
7. **Optional AI Semantic Novelty Review (`NoveltyReviewer`)**:
   - Evaluates `NOVEL_INCREMENT`, `POSSIBLE_OVERLAP`, or `ALREADY_EXISTS` against relevant symbols and test samples inside `<untrusted_repo_data>`.

### Novelty Outcomes & Rejection Thresholds

| Outcome | Trigger Condition | Pipeline Decision |
| :--- | :--- | :--- |
| `NO_MATCH_FOUND` | `maxScore < 0.58` and `aiSemanticAssessment.overlapsExistingBehavior === false` and non-empty source context | Cleared to proceed |
| `POSSIBLE_OVERLAP` | `maxScore >= 0.58` or `aiSemanticAssessment.overlapsExistingBehavior === true` | Quarantined / Rejected |
| `EXISTING_FEATURE` | `maxScore >= 0.80`, AI `ALREADY_EXISTS`, or `BASELINE_TESTS` match >= 0.72 | Rejected |
| `INSUFFICIENT_EVIDENCE` | Empty baseline source excerpts or AST symbols | Rejected |

## 2. Behavioral Diversity Matrix (`src/core/generation/DiversityEngine.ts`)

`DiversityEngine` enforces substantive differentiation across all accepted tasks in a batch rather than relying on title string uniqueness.

### Behavioral Signature Schema

Each candidate defines a normalized `BehavioralSignature`:
- `behavioralDomain` (e.g., `parameter-source-policies`, `option-argument-interactions`, `shell-completion-behavior`, `structured-usage-errors`, etc.)
- `affectedModules`
- `affectedPublicApis`
- `userVisibleOperation`
- `inputConditions`
- `stateTransitions`
- `expectedOutputs`
- `interactionConstraints`
- `acceptanceCategories`

### Composite Similarity Formula

For candidate pair `(A, B)`, `comparePair()` computes four component scores in `[0, 1]`:

1. `signatureOverlapScore` (**weight `0.30`**): Arithmetic mean of `{ sameDomain (0|1), jaccard(operationTokens), jaccard(inputConditions), jaccard(stateTransitions), jaccard(expectedOutputs), jaccard(interactionConstraints), jaccard(acceptanceCategories) }`.
2. `lexicalSimilarityScore` (**weight `0.30`**): Corpus-normalized TF-IDF cosine similarity over `title + summary + userVisibleOperation + requirementTexts`.
3. `apiModuleOverlapScore` (**weight `0.25`**): `0.45 * jaccard(affectedModules) + 0.55 * jaccard(affectedPublicApis)`.
4. `behavioralRuleOverlapScore` (**weight `0.15`**): Token-level Jaccard across all `inputConditions`, `stateTransitions`, `expectedOutputs`, and `interactionConstraints`.

```text
compositeSimilarityScore =
  0.30 * signatureOverlapScore +
  0.30 * lexicalSimilarityScore +
  0.25 * apiModuleOverlapScore +
  0.15 * behavioralRuleOverlapScore
```

**Anti-Cosmetic Override**: If `apiOverlap >= 0.70` and either `lexicalSimilarityScore >= 0.55` or `behavioralRuleOverlapScore >= 0.55`, `compositeSimilarityScore` is raised to `max(composite, threshold + 0.02)` so renamed variants targeting the exact same API and rules cannot slip below `diversityThreshold` (default `0.72`).

### Batch Diversity Guidance

During generation, `GenerationOrchestrator` rotates candidate selection across the 10 `CLICK_BEHAVIOR_DOMAINS` in a seed-shuffled order (`seededDomainOrder(randomSeed)`), passes previously covered domains/titles into `FeatureArchitect`, and rejects any candidate with `compositeSimilarityScore >= diversityThreshold`.
