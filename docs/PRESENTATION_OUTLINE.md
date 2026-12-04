# BENCHFORGE AI — Hackathon Presentation Outline

1. **Problem Statement**: Coding benchmarks suffer from data contamination, requirement-solution leakage, flaky tests, and weak test suites that reward trivial implementations.
2. **Design Philosophy**: *Don't just benchmark AI. Benchmark the benchmark.* Isolate agent inputs from evaluator assertions, measure test strength via AST mutations, and refuse to override failed Harbor acceptance with synthetic scores.
3. **Architecture (4 Phases)**:
   - **Phase 1**: Clean `pallets/click` `8.5.1` baseline verification + deterministic Python AST index.
   - **Phase 2**: Role-separated multi-agent generation (Roles A–E), NoveltyGuard (`NO_MATCH_FOUND`), pairwise Diversity matrix (`< 0.55`), and 16 static integrity gates.
   - **Phase 3**: Harbor `0.25.0` NOP (`0.0`) / Oracle (`1.0`) container trials, JUnit reward parsing, regression SHA-256 verification, AST Mutation Laboratory (`>= 80%`), reproducibility trials, 15-gate Quality Index (`>= 85`), and tamper-evident `QualityPassport`s.
   - **Phase 4**: `pipeline:full` orchestration with checkpoint resume, release readiness gate, signed ZIP workspace snapshots, and checksummed submission export.
4. **Honesty & Security-by-Design**: Zero mocked tasks in hosted preview, explicit separation between official Harbor acceptance and internal certification, server-side-only AI keys with placeholder rejection, zero shell interpolation, and symlink/traversal-safe ZIP handling.
5. **Live Demo & Deliverables**: Control center walkthrough + `submission/` bundle verified via `sha256sum -c checksums.sha256`.
