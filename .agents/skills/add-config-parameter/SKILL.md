---
name: add-config-parameter
description: >-
  End-to-end checklist for adding, renaming, or updating an experiment.config
  parameter across backend Pydantic models, Groovy parser/serializer, TypeScript
  types, MUI config forms, and tests in Cut_And_Run_Web. Use whenever introducing
  or modifying any params.* field.
---

# Add / Update `experiment.config` Parameter (`Cut_And_Run_Web`)

## 1. Confirm Parameter Contract Before Editing
Verify against `../Cut_And_Run_Analysis/nextflow.config` and `docs/Example_Run/config/experiment.config`:
- Exact Groovy key name, type, valid bounds/enum options, and default value.
- Nullability: whether empty/unset must serialize as bare `null` (Nextflow truthiness checks) vs. `""`.
- Nextflow interpolations: whether `${projectDir}`, `${launchDir}`, or `${params.*}` must remain unescaped (confirm presence in `_ALLOWED_NF_INTERPOLATIONS`).
- Target UI home under `frontend/src/features/config/`.

## 2. Backend Domain Models (`backend/models.py`)
- Add the field to the matching section sub-model (`PathSettings`, `StepToggles`, `PeakMergingSettings`, `ReferenceSettings`, `Macs2Settings`, `HomerSettings`, `MetapeakSettings`, `MotifSettings`, `SummaryPlotSettings`, or a new sub-model wired into `ConfigSections` and `ExperimentConfigModel.to_sections()`).
- Add the same field and constraints (`Field(ge=..., gt=..., le=...)`, `Literal[...]`, or `| None`) to `ExperimentConfigModel`.
- Validate all string inputs with `_reject_control_chars`; for nullable strings, strip whitespace and coerce `""` → `None`.

## 3. Groovy Parser & Serializer (`backend/config_parser.py`)
- Confirm `parse_experiment_config()` handles both single- and double-quoted Groovy strings, numbers/scientific notation, booleans, and bare `null`.
- Update `serialize_experiment_config()` to emit the parameter in its logical pipeline section:
  - Escape strings via `_escape_groovy_double_quoted` (or `_escape_groovy_single_quoted` inside Groovy maps).
  - Emit bare `null` (never `""`) for `None` values.

## 4. Frontend Type Contract & Config UI
- `frontend/src/types/api.ts`: add/update the field on `ExperimentConfig` (matching exact JSON key and nullability).
- `frontend/src/features/config/`:
  - Wire the control in `IdentityPathsCard.tsx`, `StepTogglesCard.tsx`, `ContrastsCard.tsx`, or `AdvancedParamsAccordion.tsx` (verify MUI v6 props via `mui-mcp` when unsure).
  - Preserve numeric `0` via `parseNumericInput` — never treat `0` as falsy/blank.
  - Send `null` (not `""`) when clearing nullable string inputs.
  - Confirm edits mark `isConfigDirty` in `ConfigPage.tsx`.

## 5. Tests & Verification Gate
- `backend/tests/test_app.py`: add tests covering (a) serialize → parse round-trip equality, (b) bounds/enum validation errors, (c) Groovy injection escaping / `_reject_control_chars`, (d) `null` round-tripping if nullable, and (e) backward compatibility with an older `experiment.config` omitting the key.
- `frontend/src/App.test.ts`: add/update pure helper tests if parsing or validation logic changed.
- Run all required checks:
  ```bash
  make lint
  make test
  make build
  ```
