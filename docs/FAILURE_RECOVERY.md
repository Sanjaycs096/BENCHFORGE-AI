# BENCHFORGE AI — Failure Classification, Auto-Repair & Checkpoint Recovery

## 1. Deterministic Validation Failure Taxonomy (`FailureClassification`)

| Classification | Root Trigger | Auto-Repair Target |
| :--- | :--- | :--- |
| `ENVIRONMENT_CONFIGURATION` | Missing Docker/Harbor/baseline or container build error | `CONFIGURATION` (halts / blocks certification) |
| `INFRA_ERROR` | Pytest collection exit code `2`/`3`/`4`, missing JUnit XML, reward mismatch | `CONFIGURATION` |
| `REGRESSION_FAILURE` | Upstream `pass_to_pass` Click test failed or skipped | `SOLUTION` (patch broke upstream behavior) |
| `INVALID_GENERATED_TEST` | NOP trial returned reward `> 0` (feature already works / test trivial) | `TEST` |
| `INCORRECT_REFERENCE_IMPLEMENTATION` | NOP clean (`0.0`), but Oracle trial failed (`< 1.0`) | `SOLUTION` |
| `WEAK_MUTATION_DETECTION` | Mutants survived above threshold (`< 80%`) | `TEST` (strengthen assertions without loosening contract) |

---

## 2. Bounded Auto-Repair Rules (`RepairOrchestrator`)

- Maximum `repairBudget = 2` attempts per task (`settings.repairBudget`).
- Every repair writes a persisted `RepairRecord` recording `attemptNumber`, `failureCategory`, `targetArtifact`, `reason`, `revalidationStages`, `outcome`, and `timestamp`.
- **Forbidden Repair Shortcuts**: Never weakens `task.toml`, removes `REQ-*` items, weakens assertions to pass a broken patch, or injects `pytest.skip` / `xfail`.
- Re-runs targeted validation stages (`determineTargetAndRevalidation`) after any patch/test update; if budget is exhausted without passing, rejects task cleanly with documented diagnostic history.

---

## 3. Process Restart & Stale Run Checkpoint Recovery

Both Phase 2 (`GenerationOrchestrator`) and Phase 3 (`ValidationOrchestrator`) persist durable manifests and JSONL stage event streams with `ownerId` (`<hostname>-pid-<pid>`) and `heartbeatAt` timestamps:
- **Stale Run Reconciliation**: Whenever `listRuns()` or `getRun()` reads a `RUNNING` / `QUEUED` manifest whose `ownerId` does not match the live server PID or whose `heartbeatAt` exceeds `STALE_RUN_HEARTBEAT_MS`, it deterministically transitions the manifest to `INTERRUPTED` (`resumable: true`, `ownerId: null`) instead of hanging behind a phantom active lock.
- **Checkpoint Resume**:
  - Generation `resumeRun()` restores accepted tasks, candidate counters, and diversity pools, continuing cleanly toward `targetTaskCount`.
  - Validation `resumeValidationRun()` skips tasks/stages already recorded as `COMPLETED` in `completedStagesByTask` and resumes from the interrupted stage.
- **Empty Registry Guard**: Starting validation when `workspace/tasks` contains zero tasks returns HTTP `412 Precondition Failed` (`NO_TASKS_TO_VALIDATE`) cleanly rather than a generic `500`.
