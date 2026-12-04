# BENCHFORGE AI — Troubleshooting Guide

## 1. Hosted Preview Blocks Local Clone / Validation (`501 LOCAL_EXECUTION_DISABLED_IN_HOSTED_PREVIEW`)

- **Cause**: The web app is running inside a hosted sandbox container where Docker, `harbor==0.25.0`, and `pytest` are unavailable.
- **Resolution**: Clone the repository locally (`npm ci`), install Python + `harbor==0.25.0` + Docker, and execute `npm run pipeline:full -- --count 5`. Optionally import the resulting evidence or restore a workspace snapshot into the preview UI.

## 2. Gemini Preflight Reports Missing or Placeholder Credential

- **Cause**: `GEMINI_API_KEY` is unset or still uses the `.env.example` template placeholder (`isConfiguredSecretValue()` returns `false`).
- **Resolution**: Copy `.env.example` to `.env`, set a valid live key in your local environment, and verify with `npm run gemini:check`.

## 3. Offline Docker Build Fails During Harbor Package Install

- **Cause**: Installing `pallets/click` under `--network=none` or isolated containers without preinstalled `flit_core` attempts a PEP 517 build backend download.
- **Resolution**: Regenerate task packages using `HarborTaskPackager.renderDockerfile()`, which explicitly preinstalls `"pip==25.0.1"`, `"flit_core>=3.11,<4"`, `"pytest==8.3.5"` and runs `python -m pip install --no-build-isolation --no-deps -e .`.

## 4. Generation Run Interrupted Mid-Batch

- **Cause**: Network interruption, API quota limit, or manual cancellation left partial candidate artifacts on disk under `workspace/runs/<runId>`.
- **Resolution**: Re-run with `--resume` (`npm run pipeline:full -- --count 5 --resume` or `npm run factory:generate -- --resume`) to recover completed candidates and continue from the saved checkpoint stage.

## 5. Workspace Snapshot Restore Returns `409 SNAPSHOT_OVERWRITE_DENIED`

- **Cause**: `workspace/tasks` or `workspace/runs` already contains active data, and overwrite confirmation was omitted.
- **Resolution**: Pass `--force` to `npm run workspace:restore -- <zip> --force` or check **Confirm overwrite** in the **Evidence** panel before restoring.

## 6. Quality Passport Shows `STALE`

- **Cause**: One or more files inside `workspace/tasks/<taskId>/package` changed after the passport was issued, changing live file SHA-256 hashes.
- **Resolution**: Re-run `npm run validate:task -- --task <taskId>` (locally) or `npm run quality:assess` to revalidate and issue a fresh signed passport.
