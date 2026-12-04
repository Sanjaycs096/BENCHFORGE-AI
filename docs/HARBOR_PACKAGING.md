# BENCHFORGE AI — Harbor 0.25.0 Package Generator & Static Validator

Phase 2 deterministically packages each accepted candidate into an inspectable **Harbor `0.25.0`** task bundle under `workspace/tasks/<task-id>/` via `src/core/generation/HarborTaskPackager.ts` and validates it via `src/core/validation/StaticTaskValidator.ts`.

## 1. Harbor Package Directory Layout

Every generated task writes all 9 required Harbor files plus internal BENCHFORGE evidence sidecars (`evidence/`):

```text
workspace/tasks/<task-id>/
  instruction.md             # Agent-facing task specification (ZERO patch/test leakage)
  task.toml                  # Harbor 0.25.0 configuration ([metadata], [verifier], [agent], [environment])
  environment/
    Dockerfile               # Trusted Python 3.12-slim image pinned to exact 40-char base commit
  solution/
    solve.sh                 # Applies solution/reference.patch via git apply --check && git apply
    reference.patch          # Unified diff targeting src/click/*.py only
  tests/
    test.sh                  # Runs pytest on feature tests + baseline regression tests & writes reward.txt
    test_feature.py          # Independent pytest suite authored by Role C from FrozenContract
    fail_to_pass.json        # Expected failing-on-NOP / passing-on-Oracle test node IDs
    pass_to_pass.json        # Baseline regression test node IDs selected from RepositoryAnalysis
  evidence/                  # BENCHFORGE evaluator artifacts (excluded from agent container runtime)
    contract.json
    novelty.json
    test-manifest.json
    solution-proposal.json
    traceability.json
    static-validation.json
    artifact-manifest.json
```

## 2. Trusted Template Policy

AI models **never** generate raw shell scripts or Dockerfiles directly. `HarborTaskPackager` renders `Dockerfile`, `solve.sh`, `test.sh`, and `task.toml` deterministically from hardened server-side templates:

- **`environment/Dockerfile`**: Based on `python:3.12-slim`, clones `https://github.com/pallets/click.git`, runs `git -C /app checkout --detach <exact_40_char_sha>`, installs `pytest` + Click editable package, sets `WORKDIR /app`. No `--privileged` flags or credentials.
- **`solution/solve.sh`**: Strict `set -euo pipefail`, applies `/solution/reference.patch` (or `./solution/reference.patch`) with `git apply --check` followed by `git apply`. Never touches `tests/`.
- **`tests/test.sh`**: Copies `/tests/test_feature.py`, runs `pytest` separately for `test_feature.py` and the `pass_to_pass.json` regression list, captures exit codes and node pass/fail counts cleanly, and writes `/logs/verifier/reward.txt` (`1.0` only when all feature tests and regression tests pass; `0.0` on any regression or feature failure; infrastructure/collection errors handled via `computeHarborReward()` semantics).
- **`task.toml`**: Includes `[metadata]`, `[verifier]`, `[agent]`, and `[environment]` sections pinning `harbor_version = "0.25.0"`, `repository = "https://github.com/pallets/click"`, `base_commit = "<40_char_sha>"`, `feature_development_only = true`, timeouts, and resource limits. Validated structurally by `validateTomlSyntaxAndSchema()`.

## 3. Agent-Facing Anti-Leakage Boundary

`instruction.md` contains only:
- Task title, ID, domain, repository URL, pinned baseline commit, and release tag.
- Problem statement, existing baseline behavior, target behavioral specification, public API expectations, functional requirements (`REQ-001`, ...), acceptance criteria, edge cases, negative cases, backward-compatibility guarantees, and out-of-scope boundaries.

`instruction.md` and `environment/Dockerfile` **never** include:
- `solution/reference.patch`, code hunks, or solution author rationale
- `tests/test_feature.py`, assertions, or test names
- `solve.sh` or `API` keys

All individual and batch ZIP downloads served by `ZipExporter.ts` attach the HTTP header:
`X-Artifact-Audience: EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT`.

## 4. Static Validation Gates (`StaticTaskValidator.ts`)

Every task executes 16 static/integrity checks before registration:

1. `VALID_TASK_ID` (`BLOCKING`)
2. `APPROVED_REPOSITORY_AND_COMMIT` (`BLOCKING`)
3. `REQUIRED_FILES_PRESENT` — all 9 Harbor files present (`BLOCKING`)
4. `NO_SYMLINK_ESCAPES` — `lstat` confirms regular confined files (`BLOCKING`)
5. `TOML_VALID_AND_PINNED` — valid TOML sections & exact `base_commit` (`BLOCKING`)
6. `JSON_CONTRACTS_VALID` — `fail_to_pass.json`, `pass_to_pass.json`, and `StructuredFeatureContract` valid (`BLOCKING`)
7. `CONTRACT_HASH_MATCH` — contract SHA-256 matches `TestManifest` & `SolutionProposal` (`BLOCKING`)
8. `PATCH_PATHS_SAFE` — edits touch `src/click/*.py` only; `tests/` and `solution/` untouched (`BLOCKING`)
9. `FEATURE_TEST_IDS_PRESENT` — every node ID in `fail_to_pass.json` exists in `tests/test_feature.py` (`BLOCKING`)
10. `TRACEABILITY_COMPLETE` — `coverageRatio >= 1.0` and zero unmapped requirements (`BLOCKING`)
11. `AGENT_ARTIFACT_ISOLATION` — no patch/test leakage in `instruction.md` or `Dockerfile` (`BLOCKING`)
12. `TRUSTED_TEMPLATES_AND_SECURITY` — Docker/shell templates match hardened patterns (`BLOCKING`)
13. `NO_CREDENTIALS_EXPOSED` — regex scan across all 9 package files (`BLOCKING`)
14. `NOVELTY_CLEARED` — `NoveltyEvidence.outcome === 'NO_MATCH_FOUND'` (`BLOCKING`)
15. `DIVERSITY_CLEARED` — `DiversityMatrix` decision `ACCEPTED` (`BLOCKING`)
16. `PYTHON_TEST_AST_SYNTAX` — `python3` non-executing `ast.parse` on `tests/test_feature.py` (`BLOCKING` when `python3` is available, `INFO`/`NOT_PERFORMED` otherwise)

Two runtime checks are explicitly recorded as `NOT_PERFORMED` in Hosted Preview mode (with `PATCH_APPLICABILITY_CHECK` becoming `PASSED`/`FAILED` `BLOCKING` in Local Verified mode when `git apply --check` executes on a disposable checkout):
- `PATCH_APPLICABILITY_CHECK`
- `HARBOR_RUNTIME_EXECUTION` (always `NOT_PERFORMED` until Phase 3)

## 5. Lifecycle States (`deriveTaskCertificationState`)

- `HOSTED_PREVIEW_DRAFT` generation registers packages strictly as **`DRAFT_UNVERIFIED_BASELINE`**.
- `LOCAL_VERIFIED` generation (with `baselineVerificationStatus === 'VERIFIED'` and `git apply --check` passing) registers packages as **`AWAITING_HARBOR_VALIDATION`**.
- **`CERTIFIED`**, `HARBOR_NOP_PASS`, and `HARBOR_ORACLE_PASS` remain strictly locked until Phase 3 runs real Harbor `0.25.0` NOP, Oracle, and mutation gates.
