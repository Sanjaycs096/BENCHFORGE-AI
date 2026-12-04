# BENCHFORGE AI — Determinism & Reproducibility Controls

BENCHFORGE AI enforces reproducibility across baseline acquisition, multi-agent task synthesis, Harbor validation trials, and quality assessment:

1. **Immutable Commit Pinning**: Tasks bind strictly to a dereferenced 40-character commit SHA of `https://github.com/pallets/click`, preventing moving-branch drift across generation, local validation, and imported evidence verification.
2. **Deterministic Packaging & Hashing**: `HarborTaskPackager`, `TraceabilityService`, and `QualityPassportService` use deterministic file ordering, Myers/LCS diffs, normalized JUnit parsing, and canonical sorted-key SHA-256 digests (`canonicalDigestSha256`, `contractSha256`, `packageSha256`).
3. **Seeded Generation Config**: `GenerationConfig.randomSeed` (default `20261201`), `aiModel`, and `PROMPT_VERSIONS` (`2.0.0`) are persisted in `GenerationRunManifest` and `QualityPassport.modelsAndPromptVersions`.
4. **Repeated Paired Harbor Trials (`ReproducibilityService`)**:
   - Executes `reproducibilityTrials` (default `2`) independent `NOP` runs and `2` independent `ORACLE` runs per task.
   - Verifies zero variance in `reward` (`0.0` for all NOP, `1.0` for all Oracle), passed/failed feature test counts, and regression test integrity (`consistent: true`).
   - Any flaky discrepancy fails Gate `G13_REPRODUCIBILITY_CONSISTENT` and deducts points from the Reproducibility & Integrity component (`20%` weight).
5. **Hash-Pinned Evidence Import (`EvidenceImportService`)**: Imported local validation ZIP/JSON bundles must match both `baselineCommitSha` and `packageSha256` against the registered task package; mismatched imports fail with HTTP `409`.
