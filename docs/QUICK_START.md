# BENCHFORGE AI — Quick Start Guide

## 1. Prerequisites (Local Full-Factory Workstation)

- **Node.js**: `>= 20` with `npm`
- **Python**: `3.12+` recommended (`>= 3.10` supported for host scripts) with `pip` and `pytest`
- **Git**: `>= 2.30`
- **Docker Engine**: Running daemon with non-root permissions (`docker info`)
- **Harbor CLI**: Pinned exact version **`harbor==0.25.0`**
- **Gemini API Key**: Server-side `GEMINI_API_KEY` from Google AI Studio

---

## 2. Install & Configure

```bash
npm ci
cp .env.example .env
```

Edit `.env` on your local machine (never commit `.env`):

```ini
GEMINI_API_KEY=<paste_live_key_here>
GEMINI_MODEL=gemini-3.1-flash-lite
```

Create a Python virtual environment and install Harbor `0.25.0` and `pytest`:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install "harbor==0.25.0" pytest
```

---

## 3. Preflight Checks

```bash
npm run doctor
npm run harbor:check
npm run gemini:check
```

Expected: `doctor` shows local Node mode with Docker, Harbor `0.25.0`, Git, Python, and `GEMINI_API_KEY` green; `gemini:check` passes model discovery, text probe, and Ajv schema probe.

---

## 4. Run the Full End-to-End Pipeline

Execute Phases 1–4 in one reproducible command:

```bash
npm run pipeline:full -- --count 5 --release 8.5.1 --export
```

Or resume an interrupted run from saved checkpoints:

```bash
npm run pipeline:full -- --count 5 --resume --export
```

---

## 5. Launch the Web Control Plane

```bash
npm run dev
```

Open `http://127.0.0.1:3000` in your browser to inspect:
- **Overview**: 4-phase factory architecture, live baseline status, official vs. certified counts, and **Release Readiness & Submission Gate**.
- **Repository & Generation**: `pallets/click` `8.5.1` AST index, candidate contracts, novelty checks, and diversity matrix.
- **Validation & Mutation**: Live Harbor `0.25.0` NOP/Oracle rewards, AST mutant kill logs, Quality Index breakdowns, and Quality Passports.
- **Evidence**: Categorized downloads, **Restore Workspace Snapshot (ZIP)**, **Export Submission Bundle**, and ZIP/JSON evidence import.
