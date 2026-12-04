# BENCHFORGE AI — Phase 3 Handoff Guide (Docker, Harbor 0.25.0 & Mutation Certification)

Phase 2 produces complete, schema-validated, statically checked Harbor `0.25.0` feature-task packages (`DRAFT_UNVERIFIED_BASELINE` in Hosted Preview mode or `AWAITING_HARBOR_VALIDATION` after Local Verified baseline + `git apply --check`). Phase 3 will promote eligible packages through runtime Harbor execution, mutation testing, and certification.

## 1. Prerequisites for Phase 3 Execution

Phase 3 **must** run in a local/Linux execution environment with:
- Clean `LOCAL_GIT_CLONE` baseline (`verificationStatus === 'VERIFIED'`, baseline `pytest` exit code 0)
- Active Docker daemon (`docker info` passing)
- `harbor==0.25.0` CLI (`harbor --version`)
- Authoritative `LOCAL_VERIFIED` generation run (if prior packages were generated in `HOSTED_PREVIEW_DRAFT`, regenerate or run local `git apply --check` & AST/pytest verification against the verified clone)

## 2. Phase 3 Validation Gates to Implement

1. **NOP Baseline Trial (`harbor run` without solution)**:
   - Execute inside Docker image built from `environment/Dockerfile`.
   - Expected outcome:
     - All `tests/pass_to_pass.json` regression tests **PASS** (`exit 0`).
     - All `tests/fail_to_pass.json` feature tests **FAIL** (non-collecting failures only).
     - `reward.txt` evaluates to `0.0` (classification `PASS_ALL` blocked because feature tests fail; regression passed).
   - Failure modes requiring repair/rejection:
     - Any feature test already passes on NOP -> feature test is trivial or feature already exists in Click.
     - Any pytest collection error or infra error -> classify as `INFRA_ERROR`, not `0.0` reward.

2. **Oracle Solution Trial (`harbor run` with `solution/solve.sh`)**:
   - Container applies `solution/reference.patch` via `solution/solve.sh` and runs `tests/test.sh`.
   - Expected outcome:
     - All `tests/fail_to_pass.json` feature tests **PASS**.
     - All `tests/pass_to_pass.json` regression tests **PASS**.
     - `reward.txt` evaluates to `1.0`.
   - Note from Phase 2 smoke inspection: `DRAFT_UNVERIFIED_BASELINE` packages synthesized without runtime execution can contain plausible-looking Python API assumptions (e.g., enum member names or option setup details) that only live `pytest` execution inside the pinned baseline exposes and feeds into bounded Phase 2/3 repair loops.

3. **Mutation Laboratory Execution**:
   - Apply targeted semantic mutations to the code modified by `solution/reference.patch`.
   - Verify generated `tests/test_feature.py` detects and kills mutants (`mutationScore` above configured threshold) rather than passing vacuously.
   - Do **not** compute synthetic mutation scores ahead of real mutant runs.

4. **Certification State Promotion (`deriveTaskCertificationState`)**:
   - Promote state sequentially through:
     - `AWAITING_HARBOR_VALIDATION`
     - `HARBOR_NOP_PASS`
     - `HARBOR_ORACLE_PASS`
     - `MUTATION_VERIFIED`
     - `CERTIFIED` (only when `baselineVerificationStatus === 'VERIFIED'`, `staticValidationPassed === true`, `harborNopReward === 0`, `harborOracleReward === 1`, and real `mutationScore` passes).
