# BENCHFORGE AI — Quality Policy, 15 Mandatory Gates & Quality Index Rubric

Certification in BENCHFORGE AI requires passing **every mandatory binary gate** AND achieving a minimum composite **Quality Index** score (`>= 85 / 100` by default).

---

## 1. Default Policy Thresholds (`QUALITY_POLICY_DEFAULTS`)

- **Target Certified Collection Size**: `5` diverse tasks
- **Mutation Budget / Threshold**: `8` mutants max (`5–10` target), minimum `0.80` (`80%`) kill rate, `0` unresolved/timeout mutants
- **Bounded Repair Budget**: `2` repair iterations max per task
- **Reproducibility Trials**: `>= 2` NOP trials + `>= 2` Oracle trials
- **Quality Index Threshold**: `>= 85 / 100`

---

## 2. All 15 Mandatory Binary Certification Gates (`QualityEvaluationService`)

| Gate ID | Requirement Verified |
| :--- | :--- |
| `G01_APPROVED_REPO_PINNED_COMMIT` | Repository equals `pallets/click` and `baselineCommitSha` is a valid 40-char hex SHA |
| `G02_VERIFIED_BASELINE` | Baseline clone passed local clean-tree check + `pytest` (`VERIFIED`) |
| `G03_FEATURE_DEVELOPMENT_ONLY` | Category is `feature-development` with `>= 2` structured requirements |
| `G04_NOVELTY_GUARD_PASSED` | `NoveltyGuard` outcome equals `NO_MATCH_FOUND` |
| `G05_DIVERSITY_THRESHOLD_PASSED` | Pairwise batch behavioral similarity within diversity threshold |
| `G06_STATIC_VALIDATION_PASSED` | All 16 `StaticTaskValidator` structural/anti-leakage/template checks passed |
| `G07_PATCH_APPLICABILITY` | `reference.patch` targets `src/click/*.py` only and applies cleanly (`APPLICABLE` or Oracle pass) |
| `G08_NOP_REWARD_ZERO` | Executed Harbor NOP trial status `PASSED` with `nopReward === 0` |
| `G09_ORACLE_REWARD_ONE` | Executed Harbor Oracle trial status `PASSED` with `oracleReward === 1` |
| `G10_REGRESSION_INTEGRITY` | Upstream `pass_to_pass` tests executed completely with unmodified hashes |
| `G11_TRACEABILITY_COMPLETE` | `100%` requirement coverage (`coverageRatio >= 1.0`) and `0` unmapped `REQ-*` IDs |
| `G12_MUTATION_THRESHOLD` | `mutation.evaluationState === 'EXECUTED'`, score `>= 0.80`, `0` unresolved & `0` timeouts |
| `G13_REPRODUCIBILITY_CONSISTENT` | Deterministic `consistent === true` across `>= 2` NOP and `>= 2` Oracle trials |
| `G14_ZERO_UNRESOLVED_INFRA` | Zero unresolved environment/verifier failures and baseline integrity passed |
| `G15_QUALITY_THRESHOLD` | Composite Quality Index evaluable and `>= 85 / 100` |

---

## 3. Weighted Composite Quality Index (`0–100`)

| Component | Weight | Formula |
| :--- | :---: | :--- |
| **Novelty Confidence** | `20%` | `round((1 - duplicateRiskScore) * 100)` |
| **AST Mutation Kill Score** | `25%` | `round(mutationScore * 100)` (requires `EXECUTED`) |
| **Traceability & Spec Coverage** | `25%` | `max(0, round(coverageRatio * 100) - 5*unjustifiedTests - 5*superficialWarnings)` |
| **Harbor Reproducibility & Integrity** | `20%` | `100` if deterministic, `40` otherwise, minus penalties for failed NOP/Oracle/regression integrity |
| **Behavioral Diversity Distance** | `10%` | `round((1 - maxSimilarity) * 100)` (`85` single-task pre-batch estimate) |

If any of the core evidence components (`novelty`, `executed mutation`, `traceability`, `reproducibility`) is missing, `qualityIndex` remains `null` and certification is blocked (`CERTIFICATION_DISQUALIFIED` / incomplete).

---

## 4. Certification State Machine (`deriveTaskCertificationState`)

`DRAFT_UNVERIFIED_BASELINE` -> `AWAITING_HARBOR_VALIDATION` -> `HARBOR_NOP_PASS` -> `HARBOR_ORACLE_PASS` -> `MUTATION_VERIFIED` -> `CERTIFIED` (or `REJECTED` on disqualifying static/infra/repair failures).
