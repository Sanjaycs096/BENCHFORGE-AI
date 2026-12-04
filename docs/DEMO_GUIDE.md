# BENCHFORGE AI — Demo & Judge Walkthrough Guide

## 1. Live Local Execution Demo (~5 Minutes)

1. **System & Environment Check**:
   - Start UI server: `npm run dev` and open `http://127.0.0.1:3000`.
   - On **Overview**, review the 4-phase factory architecture and live **Release Readiness & Submission Gate** panel (`SOURCE_IMPLEMENTATION_COMPLETE`, `RELEASE_SOURCE_READY`, or `SUBMISSION_READY`).
2. **Baseline Verification (Phase 1)**:
   - Open **Repository**, verify target `https://github.com/pallets/click` (`8.5.1`, commit `cf19179e8e2fd54c601378cec9e0d21bb12b6fb1`), and show clean-tree `pytest` baseline verification (`VERIFIED`) plus AST symbol & test indexing.
3. **Multi-Agent Synthesis & Isolation (Phase 2)**:
   - Open **Generation**, point out separate Role A–E execution (Test Author vs. Solution Author isolation, `<untrusted_repo_data>` fencing), NoveltyGuard (`NO_MATCH_FOUND`), Diversity Matrix (`< 0.55`), and 16 static integrity gates.
4. **Harbor `0.25.0` Validation & Mutation Laboratory (Phase 3)**:
   - Open **Validation** and **Mutation**: show deterministic NOP (`0.0`) vs. Oracle (`1.0`) JUnit reward reconciliation, upstream regression integrity hashes, AST mutant kills (`>= 80%`), reproducibility consistency, Quality Index (`>= 85`), and canonical SHA-256 `QualityPassport` verification (`VERIFIED`).
5. **Release & Submission Package (Phase 4)**:
   - Click **Export Submission Bundle** on **Evidence** (or run `npm run submission:export`) and demonstrate `submission/SUBMISSION_MANIFEST.json`, `reports/validation-matrix.csv`, and `checksums.sha256`.

---

## 2. Hosted Preview Evidence Sync Flow

In a cloud preview container without Docker/Harbor, demonstrate runtime honesty and portable snapshot sync:
1. Observe the amber hosted-preview diagnostic banner on **Overview** and **Evidence** (`0` tasks, `LOCAL_EXECUTION_REQUIRED`).
2. Either import signed local execution bundles via **Validation -> Import Local Evidence** (`POST /api/evidence/import`) or restore a local workspace ZIP via **Evidence -> Restore Workspace Snapshot (ZIP)** (`POST /api/workspace/restore`).
3. Verify cryptographic digests update counts cleanly with `IMPORTED` provenance preserved.
