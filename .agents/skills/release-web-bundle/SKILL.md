---
name: release-web-bundle
description: >-
  Pre-release verification, frontend bundle sync, and single-port smoke-test
  runbook for Cut_And_Run_Web. Use before committing or shipping changes so
  macOS users running ./start.command without Node/npm get an up-to-date,
  verified backend/static/ SPA bundle.
---

# Release & Web Bundle Verification (`Cut_And_Run_Web`)

## 1. Run Full Lint & Test Gate
```bash
make lint
make test
```
Do not proceed if `ruff`, `mypy`, `tsc --noEmit`, `pytest`, or `vitest` reports any errors.

## 2. Rebuild & Audit the Tracked SPA Bundle (`backend/static/`)
`backend/static/` is intentionally tracked in git so `./start.command` runs without Node/npm.
```bash
make build
/bin/bash -n start.command
git status -s
```
Confirm:
- Whenever `frontend/src/` changed, `backend/static/index.html` and `backend/static/assets/*` are freshly built and clean (Vite's `emptyOutDir: true` removes stale hashed bundles).
- No local runtime artifacts (`server.log`, `.DS_Store`, temporary workspaces, or files from `~/.config/cutandrun_web/`) are staged or tracked.

## 3. Single-Port Production Smoke Test
Start the production FastAPI app on a temporary port using an isolated config directory so user state in `~/.config/cutandrun_web/` is untouched:
```bash
TMP_CFG="$(mktemp -d)"
CUTANDRUN_WEB_CONFIG_DIR="$TMP_CFG" uv run --no-dev uvicorn backend.app:app --host 127.0.0.1 --port 8099 &
SERVER_PID=$!
```
Verify core HTTP & static serving contracts:
1. `curl -fsS http://127.0.0.1:8099/api/health` returns HTTP 200 with `"status": "ok"`.
2. `curl -fsSI http://127.0.0.1:8099/` and `curl -fsSI http://127.0.0.1:8099/admin` return HTTP 200, security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`), and `Cache-Control: no-store`.
3. Every `/assets/*.js` referenced in `backend/static/index.html` returns HTTP 200.
4. For UI or SSE changes, inspect `http://127.0.0.1:8099/` and `http://127.0.0.1:8099/admin` using `chrome-devtools` / `browser-testing-with-devtools`: confirm zero console/page errors, clean MUI layout, and a live `200 text/event-stream` connection to `/api/pipeline/stream`.

## 4. Clean Up & Report
```bash
kill "$SERVER_PID" && wait "$SERVER_PID" 2>/dev/null || true
rm -rf "$TMP_CFG"
```
Report every command executed and its pass/fail outcome.
