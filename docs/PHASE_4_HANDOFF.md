# BENCHFORGE AI — Phase 4 Handoff & Hackathon Submission Guide

BENCHFORGE AI Phases 1–3 provide the complete source implementation, automated tests (`42` Vitest + `3` Python `unittest`), CLI tools, and dashboard for baseline verification, feature-task synthesis, Harbor `0.25.0` validation, AST mutation testing, Quality Passports, and collection gating. Phase 4 covers local execution to produce and package the certified 5-task collection for submission.

---

## 1. Authoritative Local Execution Checklist

Execute on a local workstation or Docker-enabled Linux runner:

```bash
# 1. Verify environment prerequisites (Docker, harbor==0.25.0, Python 3.12+, pytest, GEMINI_API_KEY)
npm run doctor
npm run harbor:check
npm run gemini:check

# 2. Prepare and verify clean pallets/click baseline
npm run repo:prepare -- --release 8.5.1
.venv/bin/pip install -e ./workspace/repository/click
npm run baseline:verify
npm run repo:analyze

# 3. Synthesize 5 substantively diverse feature tasks
npm run factory:generate -- --count 5 --model gemini-3.1-flash-lite
npm run tasks:check

# 4. Run Phase 3 Harbor NOP/Oracle + Regression + Mutation + Reproducibility + Quality Passports
npm run validate:batch
npm run passport:verify
npm run collection:check
```

Confirm `npm run collection:check` reports **`COMPLETE`** (`Certified Count: 5 / 5`, `Diversity Verified: true`, `Baseline Verified: true`).

---

## 2. Final Submission Bundle Exports

```bash
npm run factory:export     # Exports verified Harbor 0.25.0 task ZIPs + batch archive
npm run evidence:export    # Exports all machine-verifiable JSON evidence bundles
```

Optional preview-UI synchronization: Upload local validation ZIP/JSON bundles into any hosted instance via **Validation Center -> Import Local Evidence** (`POST /api/evidence/import`) to reflect `IMPORTED` trial reports, certified Quality Passports, and `COMPLETE` collection manifests cleanly with cryptographic hash verification.
