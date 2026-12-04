# BENCHFORGE AI

**Autonomous Quality-Gated Feature Task Factory for Reliable AI Coding Evaluation**

> *Don't just benchmark AI. Benchmark the benchmark.*

BENCHFORGE AI is an end-to-end engineering platform built for the Innodata AI Hackathon (**Coding Task Factory** challenge) targeting **`https://github.com/pallets/click`** (release `8.5.1`, commit `cf19179e8e2fd54c601378cec9e0d21bb12b6fb1`, `BSD-3-Clause`, pinned Harbor CLI `0.25.0`). It unifies Phase 1 (Baseline Verification & Repository Intelligence), Phase 2 (Independent Multi-Agent Feature Task Synthesis, Novelty & Diversity Gating, and Harbor Packaging), Phase 3 (Harbor `0.25.0` NOP/Oracle Validation, Deterministic JUnit Reward Verification, AST Mutation Laboratory, Bounded Auto-Repair, Reproducibility Trials, Composite Quality Scoring, and Cryptographic Quality Passports), and Phase 4 (Full Pipeline Orchestration, Release Readiness, Portable Workspace Snapshots, and Submission Bundle Export).

---

## Architecture Overview (Phases 1–4)

```mermaid
flowchart LR
  P1[Phase 1: pallets/click Baseline & AST Index] --> P2[Phase 2: Multi-Agent Feature Task Synthesis]
  P2 --> G1{Novelty, Diversity & 16 Static Gates}
  G1 -->|Accepted| P3[Phase 3: Harbor 0.25.0 NOP/Oracle Validation]
  P3 --> G2{NOP=0.0, Oracle=1.0, Regression Pass}
  G2 -->|Official Validated| P3B[AST Mutation >=80%, Reproducibility & Quality Index >=85]
  P3B -->|Internally Certified| P4[Phase 4: Release Readiness, Snapshots & Submission Bundle]
```

---

## Hackathon Challenge & Two-Tier Quality Policy

- **Challenge**: Coding Task Factory
- **Approved Repository**: `https://github.com/pallets/click` (enforced across config, schemas, orchestrators, Dockerfiles, and validators)
- **Task Scope**: Feature-development tasks only (`featureDevelopmentOnly: true`; bug-fix tasks and synthetic upstream bugs prohibited)
- **Target Collection**: **Five** substantively diverse, Harbor `0.25.0`-compatible, feature-development tasks
- **Tier 1 — Official Harbor Acceptance (`HARBOR_VALIDATED` / `QUALITY_ASSESSED`)**:
  1. Verified clean local `pallets/click` clone baseline (`pytest` exit code `0`)
  2. NoveltyGuard `NO_MATCH_FOUND` and batch Diversity matrix acceptance (`< 0.55` composite similarity)
  3. All 16 static integrity & anti-leakage checks passing (`StaticTaskValidator`)
  4. Real Docker + `harbor==0.25.0` execution: **NOP reward `0.0`** (with `pass_to_pass` passing and `fail_to_pass` failing cleanly) and **Oracle reward `1.0`** (with all feature and regression tests passing)
  5. Upstream regression suite integrity verified (`RegressionIntegrityService`)
- **Tier 2 — Internal BENCHFORGE Certification (`INTERNALLY_CERTIFIED`)**:
  6. AST Mutation score `>= 80%` with zero `UNRESOLVED` or `TIMEOUT` mutants (`MutationEngine`)
  7. Reproducibility trials deterministic across repeated runs (`>= 2` NOP + `>= 2` Oracle trials)
  8. All **15 mandatory quality gates** passed and Composite Quality Index **`>= 85 / 100`** (`QualityEvaluationService`)
  9. Verified `QualityPassport` canonical SHA-256 integrity (`QualityPassportService`)

> High Quality Index **never** overrides failed official Harbor NOP, Oracle, or regression acceptance (`deriveOfficialTaskLifecycleState`).

---

## Hosted Preview vs. Local Execution Modes

| Mode | Capabilities | Authoritative Status |
| :--- | :--- | :--- |
| **Hosted Preview (`HOSTED_PREVIEW`)** | GitHub API inspection, static AST repository analysis, pure-AST mutant construction (`CONSTRUCTED_ONLY`), static 16-gate package audit, `QualityPassport` verification, Evidence Import (`POST /api/evidence/import`), Portable Snapshot Download/Restore (`GET/POST /api/workspace/snapshot|restore`), and Release Readiness evaluation | `LOCAL_EXECUTION_REQUIRED` for live Docker/Harbor runs |
| **Local Node (`LOCAL_NODE`)** | Clean detached-HEAD `git clone` (`8.5.1`), `pytest` baseline verification (`VERIFIED`), `LOCAL_VERIFIED` generation, `harbor==0.25.0` Docker NOP/Oracle trials, containerized mutation kills, bounded auto-repair, reproducibility runs, `INTERNALLY_CERTIFIED` issuance, and `COMPLETE_COLLECTION` export | `VERIFIED` / `SUBMISSION_READY` upon passing local runs |

---

## Quick Local Setup & Commands

```bash
npm ci
cp .env.example .env
# Set GEMINI_API_KEY and GEMINI_MODEL in .env

python3 -m venv .venv && source .venv/bin/activate
pip install --upgrade pip
pip install "harbor==0.25.0" pytest
```

### CLI Reference

| Command | Purpose |
| :--- | :--- |
| `npm run dev` / `npm run start` | Run Express + Vite UI & API server on port `3000` |
| `npm run build` / `npm run lint` / `npm run typecheck` | Build production assets and run strict `tsc --noEmit` |
| `npm run test` | Run Vitest automated test suite across Phases 1–4 |
| `python3 -m unittest discover -s tests -v` | Run Python AST analyzer and mutator `unittest` suite |
| `npm run doctor` | Probe Node, Git, Python, pytest, Docker, Harbor `0.25.0`, disk, and Gemini key |
| `npm run repo:prepare -- --release 8.5.1` | Clone clean detached-HEAD `pallets/click` baseline |
| `npm run repo:analyze` | Run deterministic Python AST symbol/test analyzer |
| `npm run baseline:verify` | Verify clean Git tree + run `pytest` baseline -> `VERIFIED` |
| `npm run gemini:check` | Test live `@google/genai` discovery, text probe, and Ajv schema probe |
| `npm run factory:generate -- --count 5` | Synthesize diverse Harbor `0.25.0` feature tasks (`--resume` supported) |
| `npm run factory:status` | Inspect generation runs, candidate progress, and checkpoints |
| `npm run tasks:check` | Run 16 static, AST, isolation, and patch applicability checks |
| `npm run factory:export` | Export individual and batch Harbor ZIP packages |
| `npm run harbor:check` | Check local Harbor `0.25.0` CLI flags and runtime compatibility |
| `npm run validate:task -- --task <id>` | Execute full Phase 3 validation pipeline on one task |
| `npm run validate:batch` | Execute batch validation, mutation, repair, scoring, and passports |
| `npm run mutation:run -- --task <id>` | Construct AST mutants (`--construct-only`) or run containerized mutation kill analysis |
| `npm run quality:assess` | Evaluate 15 mandatory gates + weighted Quality Index and emit passports |
| `npm run passport:verify` | Cryptographically verify `quality_passport.json` against live package files |
| `npm run collection:check` | Validate 5-task official and certified collection readiness (`COMPLETE` vs `INCOMPLETE`) |
| `npm run evidence:export` | Export all generated JSON evidence artifacts to `workspace/evidence/exports/` |
| `npm run pipeline:full -- --count 5` | Run Phases 1–4 end-to-end (with optional `--resume` and `--export`) |
| `npm run workspace:snapshot` | Create portable SHA-256-verified workspace ZIP snapshot |
| `npm run workspace:restore -- <zip> [--force]` | Verify digests and restore workspace ZIP snapshot safely |
| `npm run submission:check` | Evaluate 5-gate submission readiness and write `evidence/submission-check.json` |
| `npm run submission:export` | Export `submission/` bundle with reports, tasks, evidence, and `checksums.sha256` |

---

## Documentation Index

- [`docs/QUICK_START.md`](docs/QUICK_START.md) — Local environment bring-up and first run
- [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) — Pre-release build, security, and collection gates
- [`docs/SUBMISSION_GUIDE.md`](docs/SUBMISSION_GUIDE.md) — Generating and verifying hackathon submission deliverables
- [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md) — Judge walkthrough script and evidence-import preview flow
- [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) — Common environment, Docker, Harbor, and Gemini recovery steps
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) — Threat model and implemented Phase 1–4 security controls
- [`docs/PHASE_4_REPORT.md`](docs/PHASE_4_REPORT.md) & [`docs/FINAL_EXECUTION_REPORT.md`](docs/FINAL_EXECUTION_REPORT.md) — Production hardening report and factual environment disclosures

---

## Current Runtime & Sandbox Disclosure

- **Source & Build Status**: `SOURCE_IMPLEMENTATION_COMPLETE` / `RELEASE_SOURCE_READY` (`dist/` compiled, `package-lock.json` verified, automated Vitest & Python tests passing, secret hygiene clean).
- **Hosted Preview Sandbox**: Runs in `HOSTED_PREVIEW` mode with Python `3.11.2`, no Docker daemon, no `harbor==0.25.0`, no `pytest`, and `GEMINI_API_KEY` unset; `workspace/tasks` contains `0` tasks (`Certified Count: 0 / 5`). Running the full task factory locally on a Docker-enabled workstation produces live Harbor validation trials and certified packages cleanly.
