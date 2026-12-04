# BENCHFORGE AI — Quality Passport Specification (`quality_passport.json`)

Every evaluated task emits a schema-validated JSON passport stored at `workspace/evidence/passports/<taskId>/quality_passport.json`.

---

## 1. Report Kinds & Statuses

- **`reportKind`**:
  - `CERTIFICATION_PASSPORT`: Issued strictly when `deriveTaskCertificationState()` equals `CERTIFIED` (all 15 mandatory gates + Quality Index `>= 85` + real local or hash-verified imported evidence).
  - `ASSESSMENT_REPORT`: Issued for incomplete, unexecuted, blocked, or failed tasks; explicitly populates `rejectionReasons` and `limitations` (`issuedAt: null`).
- **`status`**: `'CERTIFIED' | 'UNVERIFIED' | 'REJECTED' | 'STALE'`
- **`provenance`**: `'LOCAL_EXECUTION' | 'IMPORTED'`

---

## 2. Cryptographic & Tamper-Detection Guarantees (`QualityPassportService`)

1. **Canonical SHA-256 Digest (`canonicalDigestSha256`)**: Computed over recursively key-sorted JSON (`canonicalJson()`) covering repository commit SHA, `contractSha256`, NOP/Oracle/regression verdicts, mutation summary, traceability ratio, Quality Index, reproducibility counts, scoring weights/threshold, provenance, and package hashes.
2. **Live Package Artifact Digests (`packageArtifactHashes` & `artifactSha256`)**: Hashes all 9 Harbor package files (`instruction.md`, `task.toml`, `environment/Dockerfile`, `solution/solve.sh`, `solution/reference.patch`, `tests/test.sh`, `tests/test_feature.py`, `tests/fail_to_pass.json`, `tests/pass_to_pass.json`).
3. **Verification (`verifyPassport()` / `npm run passport:verify`)**:
   - Recomputes live hashes of all 9 package files on disk.
   - Recomputes `canonicalDigestSha256` against the passport payload.
   - Checks `contractSha256` alignment with `workspace/tasks/<taskId>/task-artifact.json`.
   - If any file on disk or digest mismatches after issuance, automatically flips passport `status` to **`STALE`**, marks `valid: false`, and exits non-zero in `npm run passport:verify`.
