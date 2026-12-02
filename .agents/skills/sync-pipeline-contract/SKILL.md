---
name: sync-pipeline-contract
description: >-
  Audit and synchronize Cut_And_Run_Web with updates in the sibling
  ../Cut_And_Run_Analysis Nextflow pipeline (nextflow.config, main.nf,
  lib/samplesheet.nf, docs/Example_Run/). Use when bringing the web UI,
  experiment.config parser/serializer, samplesheet validator, pre-flight checks,
  run.sh template, or results categories into parity with pipeline changes.
---

# Sync Pipeline Contract (`Cut_And_Run_Web` ↔ `Cut_And_Run_Analysis`)

## 1. Diff the Pipeline Source of Truth
Inspect the sibling pipeline repository (`../Cut_And_Run_Analysis` or `$PIPELINE_DIR`):
- `nextflow.config` and `conf/modules.config` (parameter names, types, defaults, enum values, `publishDir` folders)
- `main.nf` (startup fail-fast checks, input BAM/BigWig/HOMER globs, `reuse_from` rules)
- `lib/samplesheet.nf` (required/optional columns, strict fail-fast rules, non-blocking warnings)
- `docs/Example_Run/config/experiment.config`, `docs/Example_Run/config/samplesheet.csv`, and `docs/Example_Run/run.sh`

Build a concise delta matrix (added/changed/deprecated parameters, validation rules, defaults, and output directories). **Confirm biological/statistical default changes and launcher (`DEFAULT_RUN_SH`) edits with the user before coding.**

## 2. Sync `experiment.config` Backend & Frontend
For each added or modified parameter, follow `.agents/skills/add-config-parameter/SKILL.md`:
- Update `backend/models.py` (section sub-models + `ExperimentConfigModel` + validators) and `backend/config_parser.py` (parser + serializer).
- Ensure backward compatibility: older `experiment.config` files missing new keys, containing legacy keys, or setting `email = null` must still load cleanly via `GET /api/config`.
- Serialize nullable string parameters as bare `null` (never `""`) and preserve whitelisted interpolations (`_ALLOWED_NF_INTERPOLATIONS`).
- Update `frontend/src/types/api.ts` and the matching config cards/accordions under `frontend/src/features/config/`.

## 3. Sync Samplesheet Contract & Validation
- `backend/repositories.py` (`SAMPLESHEET_FIELDNAMES`, `FileSamplesheetRepository`) and `backend/routes/templates.py`: preserve optional pipeline columns (such as `batch`) when present without altering standard 7-column sheets unnecessarily.
- `frontend/src/types/api.ts` (`SamplesheetRow`) and `frontend/src/features/samplesheet/SamplesheetPage.tsx`: mirror `lib/samplesheet.nf` fail-fast errors and non-blocking scientific warnings (e.g., batch/lane mismatch, mixed IgG controls, unreplicated contrasts).

## 4. Sync Preflight, Templates & Results Categories
- `backend/services/preflight.py`: align input globs (BAM/BigWig/HOMER tag dirs), toggle fail-fast rules, and reference path checks using `.agents/skills/add-preflight-check/SKILL.md`.
- `backend/services/template_manager.py`: align `DEFAULT_RUN_SH` and `default_ce11` metadata (note: `ensure_defaults()` will not overwrite an existing `~/.config/cutandrun_web/templates/default_ce11` on user machines).
- `frontend/src/features/results/ResultsPage.tsx` (`CATEGORIES`) and `backend/repositories.py` (`RESULTS_GLOBS`): ensure newly published result folders and file extensions appear in the Results tab.

## 5. Tests & Verification Gate
- Add a full round-trip fixture test matching `docs/Example_Run/config/experiment.config` plus backward-compatibility and injection tests in `backend/tests/test_app.py`.
- Extend samplesheet/contrast unit tests in `frontend/src/App.test.ts`.
- Run and report exact outcomes:
  ```bash
  make lint
  make test
  make build
  ```
- When `nextflow` is available, verify a serialized `experiment.config` resolves cleanly against `../Cut_And_Run_Analysis`:
  ```bash
  nextflow -c <generated_experiment.config> config -flat ../Cut_And_Run_Analysis
  ```
