# BENCHFORGE AI — Harbor 0.25.0 Validation Pipeline

BENCHFORGE AI integrates `harbor==0.25.0` directly via `HarborCompatibilityService`, `HarborRunner`, `DeterministicRewardEngine`, `RegressionIntegrityService`, and `ValidationOrchestrator`.

---

## 1. CLI Contract & Compatibility Verification

`HarborCompatibilityService` probes `harbor --version` and `harbor --help` (and `docker info`) via shell-free `execFile` and writes `workspace/evidence/harbor-compatibility.json`.
Pinned execution templates:
- **NOP Trial**: `harbor run -p <task_dir> -a nop -k 1 -o <out_dir> --no-delete -y`
- **Oracle Trial**: `harbor run -p <task_dir> -a oracle -k 1 -o <out_dir> --no-delete -y`

Any hosted preview missing `harbor==0.25.0` or Docker Engine accurately marks `overallCompatible: false` and `localExecutionAllowed: false`.

---

## 2. 17-Stage Validation Pipeline (`VALIDATION_STAGES`)

1. `VALIDATION_PREFLIGHT` — Probe environment, baseline status, and Harbor compatibility.
2. `BASELINE_INTEGRITY` — Verify baseline manifest integrity and clean commit anchor.
3. `HARBOR_COMPATIBILITY` — Confirm pinned `0.25.0` CLI flags and active Docker daemon.
4. `PACKAGE_INTEGRITY` — Confirm all 9 Harbor package files pass static validation & hashes.
5. `PATCH_APPLICABILITY` — Verify `solution/reference.patch` applies cleanly to pinned Click commit.
6. `TEST_COLLECTION` — Validate test manifest IDs and AST test isolation rules.
7. `ENVIRONMENT_BUILD` — Build or prepare the isolated Harbor container image.
8. `NOP_EXECUTION` — Execute Harbor `--agent nop` against unmodified Click baseline.
9. `NOP_RESULT_ANALYSIS` — Parse JUnit XML + `reward.txt` (`nopReward === 0`, feature tests FAIL, regression PASS).
10. `ORACLE_EXECUTION` — Execute Harbor `--agent oracle` (applies `solution/solve.sh`).
11. `ORACLE_RESULT_ANALYSIS` — Parse JUnit XML + `reward.txt` (`oracleReward === 1`, feature + regression PASS).
12. `REGRESSION_INTEGRITY` — Confirm zero skipped/missing regression IDs and unchanged upstream test digests.
13. `MUTATION_GENERATION` — Construct AST mutants strictly on lines modified by `reference.patch`.
14. `MUTATION_EXECUTION` — Execute mutants inside isolated `--network=none` Docker containers.
15. `ALTERNATIVE_IMPLEMENTATION_CHECK` — Optional secondary valid implementation sensitivity probe.
16. `REPRODUCIBILITY_CHECK` — Confirm deterministic repeat NOP (`>= 2`) and Oracle (`>= 2`) outcomes.
17. `QUALITY_EVALUATION`, `PASSPORT_GENERATION`, `CERTIFICATION_DECISION` — Score Quality Index (`>= 85`), evaluate all 15 mandatory gates, sign `quality_passport.json`, and update collection certification status.

---

## 3. Deterministic Reward Semantics (`DeterministicRewardEngine`)

- Reads `feature_junit.xml`, `regression_junit.xml`, `pytest` exit codes, and `reward.txt`.
- Normalizes parameterized pytest node names (`test_foo[a]` -> `test_foo`).
- Classifies exit codes `2`, `3`, `4` or missing JUnit reports as **`INFRA_ERROR`** (distinct from legitimate test failures `0.0`).
- Rejects duplicated JUnit test IDs or mismatches where `reward.txt == 1` despite failed feature/regression cases, recording integrity consistency violations.
