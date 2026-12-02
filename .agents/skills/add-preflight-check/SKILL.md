---
name: add-preflight-check
description: >-
  Checklist for adding or modifying a workspace pre-flight readiness check in
  backend/services/preflight.py. Use whenever adding environment, input-file,
  reference-path, step-toggle, or samplesheet validation before Nextflow launch.
---

# Add / Update Pre-Flight Check (`Cut_And_Run_Web`)

## 1. Align Severity With Pipeline Behavior
Check `../Cut_And_Run_Analysis/main.nf` and `lib/samplesheet.nf` to choose the right `PreflightCheckResult.status`:
- `"failed"` (`ready = False`): conditions that cause Nextflow to fail immediately at startup (e.g., missing `input_dir`, missing `run.sh`, all `run_*` toggles disabled, missing explicit `blacklist_bed`/`reuse_from`/`gene_bed`, unreplicated contrasts when `allow_unreplicated_diff` is `false`).
- `"warning"` (`ready = True`): non-blocking caveats (e.g., stale `.nextflow/cache/*/db/LOCK`, optional inputs not found, exploratory unreplicated mode enabled).
- `"ok"`: check passed with a concise summary (count or resolved path).

## 2. Implement the `PreflightCheck` Class (`backend/services/preflight.py`)
- Implement `def run(self, ctx: PreflightContext) -> PreflightCheckResult:` conforming to the `PreflightCheck` protocol.
- Keep the check **synchronous, read-only, and side-effect-free** (`/api/preflight` executes `PreflightService.run_checks()` via `asyncio.to_thread`).
- Expand Nextflow path variables safely before checking disk existence:
  - `${projectDir}` → `str(ctx.settings.pipeline_dir)`
  - `${launchDir}` → `str(ctx.settings.workspace_dir)`
- Handle unset/blank/`None` config fields and missing directories gracefully without raising unhandled `OSError`s.
- If a check needs `samplesheet.csv`, read from `ctx.settings.samplesheet_path` cleanly (return a `"warning"`/`"failed"` result if missing or unreadable).

## 3. Register in `DEFAULT_PREFLIGHT_CHECKS`
- Add an instance of the new check to `DEFAULT_PREFLIGHT_CHECKS` in `backend/services/preflight.py` in logical order (workspace/inputs → reference files → config/samplesheet consistency → runtime/Nextflow).
- Do not hardcode checks inside `PreflightService.run_checks()` so `PreflightService` remains open for extension and easy to unit test with custom `checks=(...)`.

## 4. Add Tests & Verify
- Add isolated unit tests in `backend/tests/test_app.py` covering:
  - `"ok"` path (including `${projectDir}` / `${launchDir}` expansion where applicable)
  - `"failed"` and/or `"warning"` paths
  - Unset / `None` / disabled-step bypass behavior
- Run verification:
  ```bash
  make lint
  uv run pytest
  ```
