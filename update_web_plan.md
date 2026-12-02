# Cut_And_Run_Web Update Plan — Alignment with Updated `Cut_And_Run_Analysis` Config & Samplesheet

## 1. Objective & Scope

Bring `Cut_And_Run_Web` into full parity with the updated `Cut_And_Run_Analysis` pipeline configuration and samplesheet contract reviewed from:

- `/Users/dan/Code/NextFlow/Arjamand/Cut_And_Run_Analysis/docs/Example_Run/config/experiment.config`
- `/Users/dan/Code/NextFlow/Arjamand/Cut_And_Run_Analysis/docs/Example_Run/config/samplesheet.csv`
- Cross-checked against `Cut_And_Run_Analysis/nextflow.config`, `main.nf`, `conf/modules.config`, `lib/samplesheet.nf`, and `docs/Example_Run/run.sh`.

### Summary of Findings

1. **`experiment.config` Gap (32 new parameters, 1 expanded enum, 2 default mismatches):**
   - **Breaking validation gap:** `active_peak_caller` currently only accepts `"macs2" | "homer"`. Loading any config using `'seacr'` or `'epic2'` fails Pydantic validation on `GET /api/config`.
   - **Missing step toggles (3):** `run_seacr_callpeak`, `run_epic2_callpeak`, `run_filter_peaks`.
   - **Missing path / label params (2):** `reuse_from`, `bigwig_norm_label`.
   - **Missing peak filtering params (2):** `filter_chrm`, `blacklist_bed`.
   - **Missing SEACR params (4):** `seacr_threshold`, `seacr_norm`, `seacr_narrow_mode`, `seacr_broad_mode`.
   - **Missing epic2 params (7):** `epic2_guess_bampe`, `epic2_effective_genome_fraction`, `epic2_narrow_bin_size`, `epic2_narrow_gaps_allowed`, `epic2_broad_bin_size`, `epic2_broad_gaps_allowed`, `epic2_fdr`.
   - **Missing differential safeguard (1):** `allow_unreplicated_diff`.
   - **Missing broad metapeak & gene-level metaplot params (9):** `metapeak_broad_upstream`, `metapeak_broad_downstream`, `metapeak_broad_body_length`, `gene_bed`, `gene_tss_upstream`, `gene_tss_downstream`, `gene_body_upstream`, `gene_body_downstream`, `gene_body_length`.
   - **Missing deepTools QC / fingerprint params (4):** `qc_bin_size`, `qc_cor_method`, `fingerprint_bin_size`, `fingerprint_num_samples`.
   - **Default mismatches:** `homer_broad_fold` (`1.5` in web vs `3` in pipeline) and `homer_broad_local_fold` (`1.0` in web vs `1.5` in pipeline).
   - **Parser null-safety edge case:** `email = null` (the `nextflow.config` default) currently causes a validation error because `ExperimentConfigModel.email` only accepts `str`.
   - **Legacy dead fields in web models:** `macs2_qvalue`, `macs2_broad`, `homer_peak_style` are no longer emitted by `serialize_experiment_config` or used by the pipeline.

2. **`samplesheet.csv` Gap (Schema matches; validation & optional `batch` column lag behind `lib/samplesheet.nf`):**
   - The 7 required columns (`sample_id,sample_name,condition,target,peak_mode,replicate,control_id`) already match `SAMPLESHEET_FIELDNAMES`.
   - `lib/samplesheet.nf` now enforces strict fail-fast rules (safe ID regex, reserved `'default'` names, positive integer `replicate`, unique `(condition, replicate)`, unique `(target, sample_name)`, single `target` per `condition`, consistent `peak_mode` per `target`, `control_id` must target an `IgG` row and cannot be set on `IgG` rows or self-reference, at least one non-IgG row) plus non-blocking warnings for batch/lane mismatch and unreplicated contrasts (`n < 2`).
   - `lib/samplesheet.nf` also supports an optional `batch` column (`inferSampleBatch`); `FileSamplesheetRepository.save()` currently strips any column outside the 7 fixed fieldnames.

3. **Adjacent Pipeline Integration Drift (recommended to align in the same update):**
   - `backend/services/preflight.py` checks `08_deeptools/bam_index/*.bam` instead of `05_mapq_filter/*_mapqfilter.bam` (with `.bai`), and does not validate `reuse_from`, `blacklist_bed`, `gene_bed`, `active_peak_caller` toggle consistency, or unreplicated contrast fail-fast conditions.
   - `backend/services/template_manager.py` `DEFAULT_RUN_SH` passes `-N "${email}"` unconditionally (fails when `email` is blank) and lacks `PIPELINE` / `PIPELINE_REVISION` / `PROFILE` overrides added in `docs/Example_Run/run.sh`.
   - `frontend/src/features/results/ResultsPage.tsx` quick-filter tabs omit `10_merged_peaks` (which now publishes caller-scoped `replicates/` and `master/` subdirectories).

---

## 2. Complete Parameter Delta Matrix (`experiment.config`)

| Group | Parameter | Pipeline Type & Default (`nextflow.config` / `Example_Run`) | Validation Constraints | Web Action |
|---|---|---|---|---|
| **Paths / IO** | `reuse_from` | `str \| null` (`null`) | Nullable safe string; blank -> `None`; serialize `null` | **Add** to models, parser/serializer, TS, `IdentityPathsCard` |
| **Paths / IO** | `bigwig_norm_label` | `str \| null` (`null`) | Nullable safe string; blank -> `None`; serialize `null` | **Add** to models, parser/serializer, TS, `IdentityPathsCard` |
| **Paths / IO** | `email` | `str \| null` (`null` / `""`) | Coerce `None` -> `""` before email regex check | **Harden** null parsing |
| **Step Toggles** | `run_seacr_callpeak` | `bool` (`false`) | Boolean | **Add** to models, parser/serializer, TS, `StepTogglesCard` |
| **Step Toggles** | `run_epic2_callpeak` | `bool` (`false`) | Boolean | **Add** to models, parser/serializer, TS, `StepTogglesCard` |
| **Step Toggles** | `run_filter_peaks` | `bool` (`false` / `true` in Example_Run) | Boolean (default `True` in web template model) | **Add** to models, parser/serializer, TS, `StepTogglesCard` |
| **Step Toggles** | `run_homer_findpeaks` | `bool` (`false` in both) | Boolean | **Align** built-in default (`False`) in `ExperimentConfigModel` & `StepToggles` |
| **Peak Filtering** | `filter_chrm` | `bool` (`true`) | Boolean | **Add** to models, parser/serializer, TS, `AdvancedParamsAccordion` |
| **Peak Filtering** | `blacklist_bed` | `str \| null` (`"${projectDir}/assets/ce11-blacklist.v2.bed"`) | Nullable safe string; allow `${projectDir}`; blank -> `None`; serialize `null` | **Add** to models, parser/serializer, TS, `AdvancedParamsAccordion` |
| **Peak Merging** | `active_peak_caller` | `'macs2' \| 'homer' \| 'seacr' \| 'epic2'` (`'macs2'`) | `Literal["macs2", "homer", "seacr", "epic2"]` | **Expand** enum in models, TS, `AdvancedParamsAccordion` |
| **IgG Control** | `use_igg_control` | `bool` (`false` in both) | Boolean | **Align** built-in default (`False`); update helper text to mention all 4 callers |
| **HOMER** | `homer_broad_fold` | `float` (`3`) | `gt=0.0` | **Update** default `1.5` -> `3.0` (backend & frontend fallback) |
| **HOMER** | `homer_broad_local_fold` | `float \| null` (`1.5`) | `ge=0.0` | **Update** default `1.0` -> `1.5` |
| **SEACR** | `seacr_threshold` | `float` (`0.01`) | `gt=0.0, le=1.0` | **Add** to new `SeacrSettings`, `ExperimentConfigModel`, parser/serializer, TS, UI |
| **SEACR** | `seacr_norm` | `'norm' \| 'non'` (`'norm'`) | `Literal["norm", "non"]` | **Add** |
| **SEACR** | `seacr_narrow_mode` | `'stringent' \| 'relaxed'` (`'stringent'`) | `Literal["stringent", "relaxed"]` | **Add** |
| **SEACR** | `seacr_broad_mode` | `'stringent' \| 'relaxed'` (`'relaxed'`) | `Literal["stringent", "relaxed"]` | **Add** |
| **epic2** | `epic2_guess_bampe` | `bool` (`true`) | Boolean | **Add** to new `Epic2Settings`, `ExperimentConfigModel`, parser/serializer, TS, UI |
| **epic2** | `epic2_effective_genome_fraction` | `float` (`0.95`) | `gt=0.0, le=1.0` | **Add** |
| **epic2** | `epic2_narrow_bin_size` | `int` (`200`) | `ge=1` | **Add** |
| **epic2** | `epic2_narrow_gaps_allowed` | `int` (`1`) | `ge=0` | **Add** |
| **epic2** | `epic2_broad_bin_size` | `int` (`1000`) | `ge=1` | **Add** |
| **epic2** | `epic2_broad_gaps_allowed` | `int` (`3`) | `ge=0` | **Add** |
| **epic2** | `epic2_fdr` | `float` (`0.05`) | `gt=0.0, le=1.0` | **Add** |
| **Diff Peaks** | `allow_unreplicated_diff` | `bool` (`false` in `nextflow.config`; `true` in `Example_Run`) | Boolean (default `False` to preserve fail-fast safety) | **Add** to models, parser/serializer, TS, `ContrastsCard` |
| **Broad Metapeaks** | `metapeak_broad_upstream` | `int` (`2000`) | `ge=0` | **Add** to `MetapeakSettings`, `ExperimentConfigModel`, parser/serializer, TS, UI |
| **Broad Metapeaks** | `metapeak_broad_downstream` | `int` (`2000`) | `ge=0` | **Add** |
| **Broad Metapeaks** | `metapeak_broad_body_length` | `int` (`3000`) | `ge=1` | **Add** |
| **Gene Metaplots** | `gene_bed` | `str \| null` (`null`) | Nullable safe string; blank -> `None`; serialize `null` | **Add** to `GeneMetaplotSettings` (or `MetapeakSettings`), `ExperimentConfigModel`, parser/serializer, TS, UI |
| **Gene Metaplots** | `gene_tss_upstream` | `int` (`2000`) | `ge=0` | **Add** |
| **Gene Metaplots** | `gene_tss_downstream` | `int` (`2000`) | `ge=0` | **Add** |
| **Gene Metaplots** | `gene_body_upstream` | `int` (`2000`) | `ge=0` | **Add** |
| **Gene Metaplots** | `gene_body_downstream` | `int` (`2000`) | `ge=0` | **Add** |
| **Gene Metaplots** | `gene_body_length` | `int` (`3000`) | `ge=1` | **Add** |
| **QC & Summary** | `qc_bin_size` | `int` (`5000`) | `ge=1` | **Add** to `SummaryPlotSettings`, `ExperimentConfigModel`, parser/serializer, TS, UI |
| **QC & Summary** | `qc_cor_method` | `'spearman' \| 'pearson'` (`'spearman'`) | `Literal["spearman", "pearson"]` | **Add** |
| **QC & Summary** | `fingerprint_bin_size` | `int` (`500`) | `ge=1` | **Add** |
| **QC & Summary** | `fingerprint_num_samples` | `int` (`500000`) | `ge=1` | **Add** |

---

## 3. Phased Implementation Plan

### Phase 1 — Backend Domain Models, Parser & Serializer

**Affected Files:**
- `backend/models.py`
- `backend/config_parser.py`

**Changes:**
1. **`backend/models.py`:**
   - Update `PathSettings`: add `reuse_from: str | None = None`, `bigwig_norm_label: str | None = None`.
   - Update `StepToggles`: add `run_seacr_callpeak: bool = False`, `run_epic2_callpeak: bool = False`, `run_filter_peaks: bool = True`; align `run_homer_findpeaks: bool = False` and `use_igg_control: bool = False` with pipeline defaults.
   - Add `PeakFilteringSettings`: `filter_chrm: bool = True`, `blacklist_bed: str | None = "${projectDir}/assets/ce11-blacklist.v2.bed"`.
   - Update `PeakMergingSettings`: expand `active_peak_caller: Literal["macs2", "homer", "seacr", "epic2"] = "macs2"`.
   - Update `HomerSettings`: change defaults `homer_broad_fold = 3.0`, `homer_broad_local_fold = 1.5`.
   - Add `SeacrSettings`: `seacr_threshold`, `seacr_norm`, `seacr_narrow_mode`, `seacr_broad_mode`.
   - Add `Epic2Settings`: `epic2_guess_bampe`, `epic2_effective_genome_fraction`, `epic2_narrow_bin_size`, `epic2_narrow_gaps_allowed`, `epic2_broad_bin_size`, `epic2_broad_gaps_allowed`, `epic2_fdr`.
   - Update `MetapeakSettings`: add `metapeak_broad_upstream`, `metapeak_broad_downstream`, `metapeak_broad_body_length`.
   - Add `GeneMetaplotSettings`: `gene_bed`, `gene_tss_upstream`, `gene_tss_downstream`, `gene_body_upstream`, `gene_body_downstream`, `gene_body_length`.
   - Update `SummaryPlotSettings`: add `qc_bin_size`, `qc_cor_method`, `fingerprint_bin_size`, `fingerprint_num_samples`.
   - Update `ConfigSections` & `ExperimentConfigModel.to_sections()` to include `filtering`, `seacr`, `epic2`, `gene_metaplot`, and `allow_unreplicated_diff` (either on `ConfigSections` or in a `DiffPeakSettings` sub-model alongside `diff_contrasts`).
   - Add all 32 new fields and expanded `active_peak_caller` to `ExperimentConfigModel`.
   - Add validators on `ExperimentConfigModel`:
     - Normalize `email = None` -> `""` before email format validation.
     - Normalize nullable string fields (`reuse_from`, `bigwig_norm_label`, `blacklist_bed`, `gene_bed`): strip whitespace, coerce `""` -> `None`, reject control characters (`_reject_control_chars`).
     - Validate `ContrastModel` fields with safe ID pattern check or preserve existing non-control-char validation while surfacing strict checks in samplesheet/preflight validation (avoid breaking existing projects on load).
   - Decide on legacy unused fields (`macs2_qvalue`, `macs2_broad`, `homer_peak_style`): keep as deprecated optional fields on `ExperimentConfigModel` (or remove if no external API consumers rely on them — note `parse_experiment_config` ignores unknown keys only when Pydantic `extra="ignore"`, which is already Pydantic v2's default, so removing them won't break parsing old configs!).
2. **`backend/config_parser.py`:**
   - Add a helper `_format_nullable_groovy_string(value: str | None) -> str` returning `"null"` when `value is None or not value.strip()`, else `f'"{_escape_groovy_double_quoted(value)}"'`.
   - Confirm `_ALLOWED_NF_INTERPOLATIONS` already contains `${projectDir}`, `${launchDir}`, `${params.experiment}`, `${params.input_dir}`, `${params.active_peak_caller}`, `${params.active_bigwig_dir}`, `${params.outdir}` (already true; covers `blacklist_bed = "${projectDir}/assets/ce11-blacklist.v2.bed"`).
   - Update `serialize_experiment_config(model)` to emit all 32 new parameters in clean, grouped sections matching `docs/Example_Run/config/experiment.config`:
     - Paths (`email`, `experiment`, `input_dir`, `outdir`, `samplesheet`, `reuse_from`)
     - Step Toggles (all 13 `run_*` flags)
     - Step c (3): Blacklist & chrM peak filtering (`filter_chrm`, `blacklist_bed`)
     - Step d: Replicate & condition peak merging (`active_peak_caller`, `min_replicate_overlap`)
     - Input Globs / BigWig (`active_bigwig_dir`, `bigwig_norm_label`)
     - Genome Reference Settings (`genome_name`, `homer_dir`, `genome_fasta`, `chrom_sizes`)
     - Step c: IgG Negative Control Settings (`use_igg_control`, `macs2_scale_to`)
     - Step c: MACS2, HOMER, SEACR, and epic2 sections
     - Step e: `annotatepeaks_size`
     - Step f: `allow_unreplicated_diff` and `diff_contrasts`
     - Step g: deepTools Peak Metaplots (narrow + broad) & Step g (2): Gene-Level Metaplots
     - Step h: Motif discovery
     - Step i: Summary plots & deepTools QC / fingerprint
     - `process { resourceLimits = [ ... ] }`
   - Verify round-trip parsing of the actual `Cut_And_Run_Analysis/docs/Example_Run/config/experiment.config` preserves every value identically.

---

### Phase 2 — Frontend TypeScript Contract & Config UI

**Affected Files:**
- `frontend/src/types/api.ts`
- `frontend/src/features/config/ConfigPage.tsx`
- `frontend/src/features/config/IdentityPathsCard.tsx`
- `frontend/src/features/config/StepTogglesCard.tsx`
- `frontend/src/features/config/ContrastsCard.tsx`
- `frontend/src/features/config/AdvancedParamsAccordion.tsx`

**Changes:**
1. **`frontend/src/types/api.ts`:**
   - Update `ExperimentConfig` interface with all 32 new fields and expand `active_peak_caller` to `"macs2" | "homer" | "seacr" | "epic2"`.
   - Add optional `batch?: string` on `SamplesheetRow` (if optional `batch` preservation is enabled in Phase 3).
2. **`IdentityPathsCard.tsx` & `ConfigPage.tsx`:**
   - Update `input_dir` helper text to reflect actual upstream folders (`05_mapq_filter/`, `07_homer/`, and BigWig subfolders).
   - Add **Reuse Prior Results Directory (`params.reuse_from`)** optional text field with a **Browse** button (reusing `DirectoryBrowserDialog` via a second browser state or mode prop in `ConfigPage.tsx`) and clearable empty -> `null` handling. Helper text: `"Optional prior results dir to reuse peaks/tables (leave blank to use -resume)"`.
   - Add **BigWig Normalization Label (`params.bigwig_norm_label`)** optional text field next to `active_bigwig_dir`. Placeholder: `Auto-inferred from BigWig tool`; helper text: `e.g. "HOMER per-10M tags", "deepTools RPKM", or "Spike-in scaled"`.
   - Update `use_igg_control` helper text to mention `MACS2 / HOMER / SEACR / epic2`.
3. **`StepTogglesCard.tsx`:**
   - Add the 3 new toggle cards to `STEP_TOGGLES` (now 13 toggles total):
     - `run_seacr_callpeak` — **SEACR Peak Calling** (`Step c`) — `"CUT&RUN sparse bedGraph-based peak calling"`
     - `run_epic2_callpeak` — **epic2 Broad-Domain Calling** (`Step c`) — `"SICER-based broad-domain peak caller directly on BAMs"`
     - `run_filter_peaks` — **Filter chrM & Blacklist Peaks** (`Step c`) — `"Remove mitochondrial and blacklist regions before merging/quantification"`
   - Align step badges across all 13 toggles with `experiment.config` / `main.nf` (`Step c`, `Step d`, `Step e`, `Step f`, `Step g`, `Step h`, `Step i`) so UI step labels match pipeline docs.
   - Optional helpful UX: show a subtle warning banner if all 13 toggles are disabled (`main.nf` fails fast when all `run_*` toggles are false) or if `active_peak_caller` does not match an enabled caller (when `reuse_from` is empty).
4. **`ContrastsCard.tsx` & `ConfigPage.tsx`:**
   - Pass `allowUnreplicatedDiff: boolean`, `onToggleAllowUnreplicatedDiff`, and `samples: SamplesheetRow[]` into `ContrastsCard`.
   - Add an **`allow_unreplicated_diff`** switch control in `ContrastsCard` header/toolbar with clear description: `"Allow unreplicated contrasts (n < 2 replicates; exploratory fold-change only)"`.
   - Compute per-condition replicate counts and batch/lane sets from `samples` (mirroring `lib/samplesheet.nf`):
     - Display a **warning/error Alert** when `diffPeaksEnabled` is true and any configured contrast has `treatment_n < 2` or `background_n < 2`:
       - If `allow_unreplicated_diff` is `false`: error-styled notice stating Nextflow will fail fast unless replicates are added, Step f is disabled, or `allow_unreplicated_diff` is enabled.
       - If `allow_unreplicated_diff` is `true`: warning-styled notice noting exploratory fold-change-only mode is active.
     - Surface inline contrast validation warnings (duplicate contrast `id`, `treatment === background`, condition target mismatch, or batch/lane confounding).
   - Update the disabled-step info alert text from `"Step c"` to `"Step f"`.
5. **`AdvancedParamsAccordion.tsx`:**
   - **Section 4 — Peak Calling, Filtering & Merging Parameters (MACS2, HOMER, SEACR & epic2):**
     - Update summary chips (`Caller`, `Filter: ON/OFF`, `Min Overlap`).
     - Expand `ToggleButtonGroup` for `active_peak_caller` to 4 options: **MACS2**, **HOMER**, **SEACR**, **epic2**.
     - Add a **Peak Filtering (Step c)** subsection:
       - Switch: `Filter Mitochondrial Peaks (filter_chrm)`
       - TextField: `Blacklist BED Path (blacklist_bed)` (blank = `null` / skip blacklist intersection; helper text shows default `${projectDir}/assets/ce11-blacklist.v2.bed`).
     - Keep **MACS2 Settings** subsection intact.
     - Update **HOMER findPeaks & annotatePeaks Settings** subsection fallback defaults (`homer_broad_fold` fallback `3.0`, `homer_broad_local_fold` fallback `1.5`).
     - Add **SEACR Settings** subsection (with docs link to `https://github.com/FredHutch/SEACR`):
       - `seacr_threshold` (`NumericField`, fallback `0.01`, helper: `"Top-fraction threshold when running control-free"`)
       - `seacr_norm` (`Select`: `norm`, `non`, helper: `"Forced to 'non' without IgG control"`)
       - `seacr_narrow_mode` (`Select`: `stringent`, `relaxed`)
       - `seacr_broad_mode` (`Select`: `relaxed`, `stringent`)
     - Add **epic2 Settings** subsection (with docs link to `https://github.com/biocore-ntnu/epic2`):
       - `epic2_guess_bampe` (`Switch`)
       - `epic2_effective_genome_fraction` (`NumericField`, fallback `0.95`)
       - `epic2_fdr` (`NumericField`, fallback `0.05`)
       - `epic2_narrow_bin_size` (`NumericField`, unit `bp`, fallback `200`)
       - `epic2_narrow_gaps_allowed` (`NumericField`, fallback `1`)
       - `epic2_broad_bin_size` (`NumericField`, unit `bp`, fallback `1000`)
       - `epic2_broad_gaps_allowed` (`NumericField`, fallback `3`)
   - **Section 5 — Downstream Plots, Gene Metaplots, Motifs & QC:**
     - **deepTools Peak Metaplots (Step g):**
       - Label narrow parameters clearly (`Narrow Upstream`, `Narrow Downstream`, `Reference Point`) and add the 3 broad scale-regions fields (`metapeak_broad_upstream`, `metapeak_broad_downstream`, `metapeak_broad_body_length` with `bp` adornments) alongside `heatmap_colormap` and `heatmap_interpolation`.
     - **deepTools Gene-Level Metaplots (Step g-2):**
       - `gene_bed` (`TextField`, blank = `null`, helper: `"Leave blank to auto-derive from HOMER <genome>.rna"`)
       - `gene_tss_upstream`, `gene_tss_downstream` (`bp`)
       - `gene_body_upstream`, `gene_body_downstream`, `gene_body_length` (`bp`)
     - **Motif Discovery (Step h):** unchanged (`homer_motif_size`, `meme_slop_left`, `meme_slop_right`, `meme_streme_nmotifs`).
     - **Summary Plots & deepTools QC (Step i):**
       - Keep volcano thresholds (`volcano_fdr_threshold`, `volcano_log2fc_threshold`, `volcano_top_n_labels`).
       - Add deepTools QC fields: `qc_bin_size` (`bp`, fallback `5000`), `qc_cor_method` (`Select`: `spearman`, `pearson`), `fingerprint_bin_size` (`bp`, fallback `500`), `fingerprint_num_samples` (fallback `500000`).
   - **Section 6 — Process Resource Limits:** unchanged.

---

### Phase 3 — Samplesheet Parity & Validation Alignment

**Affected Files:**
- `backend/repositories.py`
- `backend/routes/templates.py`
- `frontend/src/types/api.ts`
- `frontend/src/features/samplesheet/SamplesheetPage.tsx`

**Changes:**
1. **Validation Parity with `Cut_And_Run_Analysis/lib/samplesheet.nf`:**
   - Extend `validateSamplesheetRows()` in `SamplesheetPage.tsx` (and optionally add a shared validation check in backend `preflight.py`) to catch all pipeline fail-fast errors before launch:
     - Required fields: `sample_id`, `sample_name`, `condition`, `target`, `replicate`, and `peak_mode` (required when `target.toLowerCase() !== "igg"`).
     - Safe identifier regex `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` on `sample_id`, `condition`, `target`; no whitespace in `sample_name`.
     - Reserved names: reject `condition` or `target` equal to `"default"` (case-insensitive).
     - `replicate`: must be a positive integer (`>= 1`).
     - `peak_mode`: must be `narrow` or `broad` for non-IgG rows; must be empty (or `control`) for IgG rows.
     - Uniqueness: flag duplicate `(condition, replicate)` pairs and duplicate `(target, sample_name)` pairs.
     - Consistency: flag if one `condition` maps to multiple `target`s, or one `target` maps to conflicting `peak_mode`s.
     - Experimental presence: warn/error if all rows are `IgG` controls.
     - `control_id` rules:
       - IgG rows must not specify `control_id`.
       - Self-reference (`control_id === sample_id`) is invalid.
       - Referenced `control_id` must exist AND have `target.toLowerCase() === "igg"`.
     - **Non-blocking scientific notices:**
       - Batch/lane mismatch warning when a sample's `batch` (or `_L(\d{3})` suffix inferred from `sample_id`) differs from its `control_id`'s batch/lane (mirrors `lib/samplesheet.nf` line 276).
       - Mixed controlled/uncontrolled notice when `config.use_igg_control` is `true` and some non-IgG rows have `control_id` while others are empty (exact pattern in `Example_Run/config/samplesheet.csv`).
2. **Optional `batch` Column Preservation:**
   - In `backend/repositories.py`, if incoming rows contain any non-empty `batch` value (or if the existing CSV header includes `batch`), include `"batch"` in the written CSV columns instead of silently dropping it; otherwise keep the standard 7-column header `sample_id,sample_name,condition,target,peak_mode,replicate,control_id`.
   - In `SamplesheetPage.tsx`, preserve `batch` in `parseSamplesheetCsv` and row state (optionally expose an expandable/optional `Batch` column toggle so power users can edit it without cluttering standard 7-column sheets).

---

### Phase 4 — Preflight Checks, Built-in Template, `run.sh`, and Results Categories

**Affected Files:**
- `backend/services/preflight.py`
- `backend/services/template_manager.py`
- `frontend/src/features/results/ResultsPage.tsx`
- `frontend/src/features/admin/AdminPage.tsx` (optional reset button for built-in template)

**Changes:**
1. **`backend/services/preflight.py`:**
   - **Fix stale BAM path in `BamFilesCheck`:** check `05_mapq_filter/*_mapqfilter.bam` (matching `main.nf:54`, also checking `.bai` index presence), with fallback/warning note if only legacy directories exist.
   - **Add `StepTogglesCheck`:** fail if all 13 `run_*` toggles are `false` (matches `main.nf:49`).
   - **Add `BlacklistBedCheck`:** when `run_filter_peaks` is `true` and `blacklist_bed` is set, expand `${projectDir}` -> `ctx.settings.pipeline_dir` and `${launchDir}` -> `ctx.settings.workspace_dir` and verify the file exists.
   - **Add `ReuseFromCheck`:** when `reuse_from` is set, verify directory exists.
   - **Add `GeneBedCheck`:** when `gene_bed` is set, verify file exists.
   - **Add `ActivePeakCallerCheck`:** warn if merging/downstream steps are enabled, `reuse_from` is unset, and `run_<active_peak_caller>_callpeak` is `false`.
   - **Add `UnreplicatedDiffCheck`:** when `run_homer_diffpeaks` is `true` and `diff_contrasts` is non-empty, inspect `samplesheet.csv` replicate counts per condition; fail if any contrast has `n < 2` and `allow_unreplicated_diff` is `false`, or warn if `allow_unreplicated_diff` is `true`.
2. **`backend/services/template_manager.py`:**
   - Update `DEFAULT_RUN_SH` to align with `Cut_And_Run_Analysis/docs/Example_Run/run.sh`:
     - Support `PIPELINE` (plus existing `PIPELINE_DIR` / `resolve_pipeline_dir`), `PIPELINE_REVISION` (`-r`), and `PROFILE` (default `docker,arm64`).
     - Only pass `-N "${email}"` when `email` is non-empty (fixes failures when `email = ""` or `null`).
   - Update `default_ce11` template description to mention MACS2/HOMER/SEACR/epic2 + blacklist filtering + deepTools + STREME.
   - **Migration note for existing installations:** Because `ensure_defaults()` skips overwriting an existing `~/.config/cutandrun_web/templates/default_ce11/template.json`, existing users keep their saved `default_ce11` until they edit/reset it. Opening and saving any project created from an older template will automatically hydrate all 32 new fields with defaults via `parse_experiment_config` -> `ExperimentConfigModel` -> `serialize_experiment_config`. Optionally add a `"Reset Built-in Default"` action in `/admin` (`POST /api/templates/default_ce11/reset`) so users can refresh `default_ce11` on demand without deleting `~/.config/cutandrun_web`.
3. **`frontend/src/features/results/ResultsPage.tsx`:**
   - Add `{ id: "10_merged_peaks", label: "Merged Peaks" }` to `CATEGORIES` (and optionally `{ id: "pipeline_info", label: "Pipeline Reports" }`) so caller-scoped merged replicate/master peaks are one click away.

---

## 4. Edge Cases & Backward Compatibility

1. **Existing `experiment.config` files (pre-update):**
   - Missing new keys must seamlessly populate from `ExperimentConfigModel` defaults without throwing validation errors.
   - Legacy keys (`macs2_qvalue`, `macs2_broad`, `homer_peak_style`) present in older files must not fail parsing.
   - `email = null` in hand-edited configs must parse cleanly to `""`.
   - Single-quoted and double-quoted Groovy strings (e.g., `active_peak_caller = 'seacr'`, `qc_cor_method = "spearman"`) must both parse cleanly.
2. **Nullable string fields vs blank inputs in React:**
   - Clearing `reuse_from`, `bigwig_norm_label`, `blacklist_bed`, or `gene_bed` in the UI must send `null` (not `""`) and serialize as bare `null` in `experiment.config`, never `""`, because Nextflow checks truthiness/nullability (`params.blacklist_bed ? ...`, `params.reuse_from ? ...`, `params.gene_bed ? ...`).
   - Note: Clearing `blacklist_bed` explicitly sets `blacklist_bed = null` (skipping blacklist intersection while still allowing `filter_chrm = true`).
3. **Groovy injection safety:**
   - All new string fields (`reuse_from`, `bigwig_norm_label`, `blacklist_bed`, `gene_bed`) must pass `_reject_control_chars` and `_escape_groovy_double_quoted` while preserving whitelisted Nextflow interpolations (`${projectDir}`, `${launchDir}`, etc.).
4. **Static frontend bundle (`backend/static/`):**
   - `start.command` serves the pre-built SPA from `backend/static/`. Any frontend implementation PR must finish with `make build` so `backend/static/` stays in sync.

---

## 5. Testing & Verification Plan

### Backend Tests (`backend/tests/test_app.py`)
1. **Real `Example_Run` round-trip test:** Parse `/Users/dan/Code/NextFlow/Arjamand/Cut_And_Run_Analysis/docs/Example_Run/config/experiment.config` (or an identical fixture in `test_app.py`), assert every single one of the 80+ fields matches, serialize with `serialize_experiment_config`, re-parse, and assert deep equality (`reparsed == model`).
2. **Active peak caller enum coverage:** Verify `active_peak_caller` accepts `"macs2"`, `"homer"`, `"seacr"`, `"epic2"` and rejects invalid callers (e.g., `"sicer"`).
3. **Nullable string serialization:** Verify `reuse_from = None`, `bigwig_norm_label = None`, `blacklist_bed = None`, `gene_bed = None` serialize as `= null` and round-trip to `None`; verify `${projectDir}/assets/ce11-blacklist.v2.bed` is NOT escaped (`\${projectDir}`).
4. **Numeric bounds & enum validation:** Test invalid bounds for `seacr_threshold`, `epic2_effective_genome_fraction`, `epic2_fdr`, `epic2_narrow_bin_size`, `qc_cor_method`, `metapeak_broad_body_length`, `gene_body_length`, `fingerprint_num_samples`.
5. **Groovy injection safety:** Verify injection payloads in `reuse_from`, `bigwig_norm_label`, `blacklist_bed`, and `gene_bed` are escaped/rejected.
6. **Backward compatibility:** Verify parsing the older `SAMPLE_CONFIG` (lacking all 32 new fields) still succeeds with expected defaults and `email = null` parses cleanly.
7. **Samplesheet optional `batch` preservation:** Verify 7-column CSV stays 7 columns, and CSV with a `batch` column preserves `batch` across load/save.
8. **Preflight checks:** Test `BamFilesCheck` against `05_mapq_filter/*_mapqfilter.bam`, `BlacklistBedCheck` with `${projectDir}`, `StepTogglesCheck` when all toggles are `false`, and `UnreplicatedDiffCheck` for both `allow_unreplicated_diff = False` (fail) and `True` (warning).

### Frontend Tests (`frontend/src/App.test.ts`)
1. Extend `validateSamplesheetRows` tests to cover:
   - Missing required columns (`sample_name`, `condition`, `target`, `replicate`, non-IgG `peak_mode`)
   - Invalid characters / whitespace / reserved `'default'`
   - Duplicate `(condition, replicate)` and `(target, sample_name)`
   - Condition mapped to multiple targets and target with conflicting `peak_mode`
   - IgG row with `control_id`, self-referencing `control_id`, non-IgG `control_id`
   - Batch/lane mismatch warning (`_L004` vs `_L008`)
2. Add tests for `parseSamplesheetCsv` handling an optional `batch` column.
3. Add unit tests for contrast validation helper (unreplicated contrast detection and `allow_unreplicated_diff` messaging).

### Deterministic Verification Commands
Run all checks after implementation and confirm zero errors:

```bash
make lint    # uv run ruff check backend && uv run mypy backend && cd frontend && npm run typecheck && npm run lint
make test    # uv run pytest && cd frontend && npm run test
make build   # cd frontend && npm run build (updates backend/static/)
```

---

## 6. Acceptance Criteria

- [ ] Loading `Cut_And_Run_Analysis/docs/Example_Run/config/experiment.config` via `GET /api/config` succeeds with HTTP 200 and preserves all parameters (including `active_peak_caller` values `'seacr'` and `'epic2'`, `null` values, and `${projectDir}` paths).
- [ ] Saving via `PUT /api/config` produces a valid Nextflow config accepted by `nextflow -c config/experiment.config config -flat` against `Cut_And_Run_Analysis`.
- [ ] All 13 step toggles, 4 peak callers (MACS2, HOMER, SEACR, epic2), peak filtering (`filter_chrm`, `blacklist_bed`), `reuse_from`, `bigwig_norm_label`, `allow_unreplicated_diff`, broad metapeaks, gene-level metaplots, and deepTools QC/fingerprint parameters are editable in the UI without manual raw-file editing.
- [ ] `SamplesheetPage` flags all `lib/samplesheet.nf` fail-fast errors and batch/unreplicated warnings prior to pipeline execution, and preserves optional `batch` metadata.
- [ ] `PreflightService` checks `05_mapq_filter/*_mapqfilter.bam`, `blacklist_bed`, `reuse_from`, `gene_bed`, step toggles, and unreplicated contrasts accurately.
- [ ] `make lint`, `make test`, and `make build` all pass cleanly.
