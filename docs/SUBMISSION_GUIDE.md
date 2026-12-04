# BENCHFORGE AI — Hackathon Submission Guide

## 1. Two Export Classifications

BENCHFORGE AI enforces strict honesty in `SUBMISSION_MANIFEST.json`:

1. **`COMPLETE_COLLECTION`** — Issued only when all 5+ tasks match the verified `pallets/click` baseline commit (`8.5.1`), pass Official Harbor `0.25.0` NOP (`0.0`) + Oracle (`1.0`) + regression acceptance, and hold non-stale internal Quality Passports (`Quality Index >= 85`, `Mutation >= 80%`, deterministic reproducibility).
2. **`INCOMPLETE_COLLECTION_SOURCE_BUNDLE`** — Issued when exporting from a sandbox or partial workspace where source build, lockfile, documentation, and secret scans pass, but live local Docker/Harbor trials have not yet produced all 5 certified tasks. Notice how every missing gate is itemized explicitly under `limitations`.

---

## 2. Check Submission Readiness

```bash
npm run submission:check
```

This writes `workspace/evidence/submission-check.json` and evaluates:
- Secret hygiene scan (`src/`, `scripts/`, `config/`, `docs/`, `README.md`, `.env.example`, `package.json`)
- Compiled production bundle (`dist/index.html`) + `package-lock.json` + required release documentation
- Verified `pallets/click` baseline manifest
- Official Harbor acceptance count (`officialValidatedCount / requiredTaskCount`)
- Internal certified passport count (`certifiedCount / requiredTaskCount`)

---

## 3. Export the Submission Package

```bash
npm run submission:export
# Optional strict gate requiring COMPLETE_COLLECTION:
npm run submission:export -- --require-complete
# Optional custom output directory:
npm run submission:export -- --out ./dist-submission
```

### Generated Directory Layout

```text
submission/
├── README.md
├── SUBMISSION_MANIFEST.json
├── checksums.sha256
├── reports/
│   ├── collection-summary.json
│   ├── validation-matrix.csv
│   └── technical-summary.md
├── evidence/
│   ├── baseline-manifest.json
│   ├── environment-diagnostics.json
│   ├── harbor-compatibility.json
│   ├── collection-manifest.json
│   ├── release-readiness.json
│   ├── submission-check.json
│   ├── passports/
│   └── mutations/
└── tasks/
    └── <task-id>/...
```

---

## 4. Verify Integrity & Sync Hosted Preview

Verify every file in the exported bundle:

```bash
(cd submission && sha256sum -c checksums.sha256)
```

To share or archive full workspace state cleanly (excluding `.env*`, `node_modules/`, `.venv/`, and repository clones):

```bash
npm run workspace:snapshot
# Restore into another environment:
npm run workspace:restore -- workspace/exports/snapshots/<snapshot-file>.zip
```
