# Local Execution & End-to-End Certification Runbook

AI Studio's hosted preview container does not include Docker Engine, `harbor==0.25.0`, or `pytest`. Run the authoritative workflow below on a local machine (or Linux CI runner with Docker) to verify the `pallets/click` baseline, synthesize 5 diverse feature tasks, run Harbor `0.25.0` NOP/Oracle + Mutation + Reproducibility validation, and certify the collection—or import verified local evidence bundles back into the dashboard via `/api/evidence/import`.

---

## 1. Local Prerequisites

- **Node.js**: `22+`
- **Git**: `2.34+`
- **Python**: `3.12+` (`python3 --version`)
- **Docker**: Active Docker Engine / Desktop daemon (`docker info` exits `0`)
- **Harbor `0.25.0` & `pytest`**:
  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  pip install --upgrade pip
  pip install "harbor==0.25.0" pytest
  harbor --version
  ```

---

## 2. Environment Configuration

```bash
cp .env.example .env
# Set GEMINI_API_KEY, GEMINI_MODEL (e.g. gemini-3.1-flash-lite), BENCHFORGE_WORKSPACE=./workspace
```

Check full system readiness before starting:
```bash
npm run doctor
npm run harbor:check
npm run gemini:check
```

---

## 3. Phase 1 — Clean Baseline Verification

```bash
npm run repo:prepare -- --release 8.5.1
.venv/bin/pip install -e ./workspace/repository/click
npm run baseline:verify
npm run repo:analyze
```
Verify `workspace/evidence/baseline-manifest.json` shows `acquisitionMode: "LOCAL_GIT_CLONE"`, `workingTreeClean: true`, `testResult.status: "PASSED"`, and `verificationStatus: "VERIFIED"`.

---

## 4. Phase 2 — Authoritative Task Synthesis & Static Checks

```bash
npm run factory:generate -- --count 5 --model gemini-3.1-flash-lite
npm run factory:status
npm run tasks:check
npm run factory:export
```
*(If a run is interrupted due to process restart or API quota, inspect `npm run factory:status` and resume from its persisted checkpoint via the UI or `POST /api/generation/runs/:runId/resume`.)*

---

## 5. Phase 3 — Harbor Validation, Mutation & Certification

1. **Validate individual or batch tasks end-to-end (`PREFLIGHT` -> `NOP` -> `ORACLE` -> `REGRESSION` -> `MUTATION` -> `ALT_IMPL` -> `REPRODUCIBILITY` -> `QUALITY_EVALUATION` -> `PASSPORT_ISSUANCE`)**:
   ```bash
   npm run validate:batch
   # Or single task:
   npm run validate:task -- --task <taskId>
   ```
2. **Run or construct AST mutants standalone**:
   ```bash
   # Non-executing static AST construction (works anywhere with Python 3.11+):
   npm run mutation:run -- --task <taskId> --construct-only --budget 8

   # Full containerized Docker mutation kill analysis (requires Docker + baseline):
   npm run mutation:run -- --task <taskId> --budget 8
   ```
3. **Evaluate 15 Quality Gates & Quality Passports**:
   ```bash
   npm run quality:assess
   npm run passport:verify
   ```
4. **Verify 5-Task Certified Collection Readiness & Export Evidence**:
   ```bash
   npm run collection:check
   npm run evidence:export
   ```

---

## 6. Importing Verified Local Evidence Into Hosted Preview

If you run Phase 3 validation on a local Docker machine and want to inspect/certify the results inside a hosted UI session:
1. Package your local execution results as either:
   - A JSON payload matching `RawJsonEvidenceImportPayload`, or
   - A ZIP bundle containing `import-manifest.json` (plus optional `trial-record` `feature_junit.xml` and `regression_junit.xml` files).
2. Upload via the **Validation Center** UI or `POST /api/evidence/import` (`Content-Type: application/zip` or `application/json`).
3. `EvidenceImportService` strictly enforces matching `taskId`, `baselineCommitSha`, and `packageSha256` against the registered task before recomputing deterministic rewards, Quality Index, and `QualityPassport` with `validationProvenance: "IMPORTED"`. Any hash mismatch is rejected with HTTP `409`.
