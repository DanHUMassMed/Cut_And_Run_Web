# AGENTS.md — `Cut_And_Run_Web`

Project-specific rules, architectural invariants, and intentional SDLC harness for Antigravity and CLI agents working in this repository.

## 1. Project Overview & Work Modes

- **Application:** `CUT&RUN Control Center` (`v2.0.0`) — single-port local web app with a FastAPI + Pydantic v2 backend (`backend/`, Python 3.12+, `uv`) serving `/api/*` and a pre-built Vite + React 18 + TypeScript + Material UI v6 SPA (`frontend/` → `backend/static/`).
- **Sibling Pipeline Coupling:** Manages Nextflow analysis workspaces for `../Cut_And_Run_Analysis` (auto-discovered via `PIPELINE_DIR` or sibling directory). Keeps `experiment.config`, `samplesheet.csv`, `run.sh`, pre-flight checks, and `results/` categories aligned with that pipeline contract.
- **UI Entrypoints (`frontend/src/main.tsx`):**
  - `/` — Main Control Center (`App.tsx`: Config, Samplesheet, Pipeline, Results tabs).
  - `/admin` — Unauthenticated Template Admin Portal (`AdminPage.tsx`).
- **External User State:** Project history (`projects.json`), templates (`templates/`), and BigWig tool mappings (`bigwig_tools.json`) live outside the repo in `$HOME/.config/cutandrun_web/` (override via `CUTANDRUN_WEB_CONFIG_DIR`). Never commit user runtime state or `server.log`.
- **Work Mode Boundary:**
  - *Planning / Scratch* (`update_web_plan.md`, spike notes): exploratory design and diff tracking.
  - *Production Code* (`backend/`, `frontend/src/`, `backend/static/`, `start.command`, `Makefile`, `pyproject.toml`, `frontend/package.json`): full verification and human sign-off on contract changes.

## 2. Intentional SDLC Protocol

1. **Specify & Align (before multi-file or contract changes):** State intent, affected backend/frontend files, edge cases (nullability, backward compatibility, dirty state), and acceptance criteria before editing.
2. **Implement within Guardrails:** Follow all backend, security, frontend, and pipeline-parity invariants below.
3. **Verify Deterministically:** Run all applicable checks in Section 6 and report exact commands and outcomes.
4. **Sync Build & Docs:** Rebuild `backend/static/` via `make build` after any `frontend/` edit, and keep `README.md` / built-in templates aligned.
5. **Harness Maintenance:** Whenever a recurring bug or environment gotcha is discovered, add a concise 1-line guardrail here instead of repeating one-off fixes.

### Human vs. Agent Ownership
- **Requires explicit human approval:** Biological/pipeline parameter defaults synced from `Cut_And_Run_Analysis`, breaking `/api/*` schema changes, changes to `start.command` or `DEFAULT_RUN_SH`, destructive workspace/results actions (`pipeline/reset`, file deletion), new Python or npm dependencies.
- **Autonomous execution (once scoped):** Isolated bug fixes, unit/integration tests, pre-flight checks, lint/typecheck fixes, UI polish within existing MUI patterns, rebuilding `backend/static/`.

## 3. Backend Architecture & Security Invariants

- **DI & Protocol Boundaries:** Routes in `backend/routes/` must obtain services/repositories via `Depends(...)` from `backend/dependencies.py` (`AppContainer`) and depend on `Protocol` interfaces (`ConfigRepository`, `SamplesheetRepository`, `RunScriptRepository`, `ResultsRepository`, `TemplateStore`, `WorkspaceRegistry`, `PipelineRunner`). Never hardcode global paths; workspace switching replaces `app.state.container` via `WorkspaceService`.
- **Groovy `experiment.config` Safety (`backend/models.py`, `backend/config_parser.py`):**
  - Validate all user strings with `_reject_control_chars` and escape with `_escape_groovy_double_quoted` / `_escape_groovy_single_quoted`. Only preserve whitelisted Nextflow interpolations in `_ALLOWED_NF_INTERPOLATIONS`.
  - Serialize nullable Groovy parameters as bare `null` (never `""`) and round-trip cleanly to `None`.
  - Maintain backward compatibility: older `experiment.config` files missing newer keys (or containing legacy keys or `email = null`) must load via `GET /api/config` without failing validation.
- **Safe Persistence & Backups (`backend/repositories.py`):** Always write `.bak` backups before overwriting `experiment.config`, `samplesheet.csv`, or `run.sh`; keep `run.sh` executable (`0o755`). Use atomic `os.replace` writes for JSON registries (`FileWorkspaceRegistry`).
- **Path Sandboxing & Local OS Security:**
  - Results listing/serving/deletion (`FileResultsRepository`) and static SPA serving (`backend/app.py`) must enforce `Path.resolve().is_relative_to(...)` against their root directory.
  - Execute subprocesses (`NextflowSubprocessRunner`, macOS `open`/`osascript`) with `asyncio.create_subprocess_exec` and explicit argument lists (never `shell=True`). Escape AppleScript strings cleanly, guard macOS-only endpoints with `sys.platform == "darwin"` (HTTP 501 elsewhere), and keep Nextflow isolated in its own process group (`start_new_session=True`, `os.killpg` on stop).
  - Preserve HTTP security headers middleware (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) and `no-store` cache headers on `index.html`.
- **Async & Real-Time Pipeline Monitoring:** Offload blocking filesystem/preflight/trace I/O with `asyncio.to_thread`. Preserve the 3-source task reconciliation in `PipelineService` / `TaskTracker` (`nf-weblog` webhook `/api/pipeline/webhook`, subprocess stream regex, and `pipeline_info/` trace file) pushed over SSE (`/api/pipeline/stream`).

## 4. Frontend & Contract Invariants

- **Single API & Type Contract:** Route all HTTP requests through `frontend/src/api/client.ts` (`requestJson` / `ApiError`) and define all payload/response types in `frontend/src/types/api.ts`. Keep `ExperimentConfig` and `SamplesheetRow` strictly synchronized with `backend/models.py` and `Cut_And_Run_Analysis`.
- **MUI v6 & Shared UI Primitives:** Reuse `appTheme`, `MONOSPACE_FONT_FAMILY`, and `CODE_SURFACE_TOKENS` (`frontend/src/theme/theme.ts`) plus shared components in `frontend/src/components/common/` (`AppShell`, `CodeSurface`, `ConfirmDialog`, `EmptyState`, `PageHeader`). Verify MUI v6 APIs via `mui-mcp` rather than guessing.
- **Dirty-State & Form Input Safety:**
  - Preserve unsaved-change confirmation guards (`isConfigDirty`, `isSamplesheetDirty`) across tab switches and project modal actions.
  - Preserve numeric `0` inputs without falling back to defaults (`parseNumericInput`). Send `null` (not `""`) when clearing nullable config string fields.
- **Tracked Pre-Built Bundle:** `backend/static/` is intentionally tracked in git so macOS users can run `./start.command` without Node/npm. Always run `make build` after modifying `frontend/`.

## 5. Dynamic Skill & Tool Routing

Load specialized procedures on demand rather than duplicating them here:

| Task | Skill / Tool |
| :--- | :--- |
| Full parity sync with `../Cut_And_Run_Analysis` | `sync-pipeline-contract` (`.agents/skills/sync-pipeline-contract`) |
| Adding or modifying an `experiment.config` parameter | `add-config-parameter` (`.agents/skills/add-config-parameter`) |
| Adding or updating a workspace pre-flight check | `add-preflight-check` (`.agents/skills/add-preflight-check`) |
| Pre-release bundle sync & single-port smoke test | `release-web-bundle` (`.agents/skills/release-web-bundle`) |
| FastAPI, Pydantic v2, SOLID protocols, `uv` / `Makefile` | `python-backend-solid` |
| React 18, TypeScript, Vite, Material UI v6 | `vite-react-mui` (+ `mui-mcp`) |
| HTML/CSS, forms, accessibility, SSE/client web APIs | `modern-web-guidance` |
| Live DOM, console, network & SSE inspection (`/`, `/admin`) | `browser-testing-with-devtools` / `chrome-devtools` |
| Nextflow config/samplesheet/`nf-weblog` semantics | `seqera-cli-agent` |
| Groovy escaping, path sandboxing, subprocess hardening | `security-and-hardening` |
| Multi-file feature or parity planning | `spec-driven-development` (or `/plan`) |
| Test-first changes or regression coverage | `test-driven-development` |
| Pre-merge code review | `code-review-and-quality` / `code-reviewer` subagent |
| Root-cause debugging | `debugging-and-error-recovery` |
| Commit message formatting | `git-commit-formatter` |

## 6. Commands & Definition of Done (Required Verification)

Drive all workflows via the root `Makefile` (`make install`, `make dev`, `make start`, `make build`, `make lint`, `make test`, `make clean`). Before completing changes, run all applicable checks and report exact commands + outcomes:

- **Lint & Typecheck:** `make lint` — runs `uv run ruff check backend`, `uv run mypy backend`, and `cd frontend && npm run typecheck && npm run lint` (both run `tsc --noEmit`).
- **Tests:** `make test` — runs `uv run pytest` (`backend/tests/`) and `cd frontend && npm run test` (`vitest run`).
- **Frontend Bundle Sync** (required after any `frontend/` edit): `make build` — compiles `frontend/` into `backend/static/`.
- **Launcher Script** (after editing `start.command`): `/bin/bash -n start.command`.
- **Pipeline Config Parity** (after changing `config_parser.py` serialization): validate serialized output against `../Cut_And_Run_Analysis` (`nextflow -c <config> config -flat`) when `nextflow` is available.
