"""Extensible pre-flight environment validation checks."""

from __future__ import annotations

import csv
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from backend.models import ExperimentConfigModel, PreflightCheckResult
from backend.repositories import ConfigRepository
from backend.settings import WorkspaceSettings


@dataclass(frozen=True)
class PreflightContext:
    """Snapshot passed to each pre-flight check."""

    settings: WorkspaceSettings
    config: ExperimentConfigModel

    @property
    def input_dir(self) -> Path:
        return Path(self.config.input_dir) if self.config.input_dir else Path()


class PreflightCheck(Protocol):
    """Contract for an individual pre-flight validation check."""

    def run(self, ctx: PreflightContext) -> PreflightCheckResult: ...


def _expand_nf_path(raw: str, ctx: PreflightContext) -> Path:
    expanded = (
        raw.replace("${projectDir}", str(ctx.settings.pipeline_dir))
        .replace("${launchDir}", str(ctx.settings.workspace_dir))
    )
    return Path(expanded).expanduser()


class InputDirectoryCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if ctx.config.input_dir and ctx.input_dir.exists():
            return PreflightCheckResult(name="Input Directory", status="ok", detail=str(ctx.input_dir))
        return PreflightCheckResult(
            name="Input Directory",
            status="failed",
            detail=f"Path does not exist: {ctx.config.input_dir or '(unset)'}",
        )


class BamFilesCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if not (ctx.config.input_dir and ctx.input_dir.exists()):
            return PreflightCheckResult(
                name="Input BAMs (05_mapq_filter)",
                status="warning",
                detail="No *_mapqfilter.bam files found (input_dir unset or missing)",
            )

        bam_files = sorted(ctx.input_dir.glob("05_mapq_filter/*_mapqfilter.bam"))
        if bam_files:
            indexed = sum(
                1
                for bam in bam_files
                if Path(f"{bam}.bai").is_file() or bam.with_suffix(".bai").is_file()
            )
            if indexed < len(bam_files):
                return PreflightCheckResult(
                    name="Input BAMs (05_mapq_filter)",
                    status="warning",
                    detail=(
                        f"Found {len(bam_files)} BAM file(s) in 05_mapq_filter/, "
                        f"but only {indexed} have .bai index files"
                    ),
                )
            return PreflightCheckResult(
                name="Input BAMs (05_mapq_filter)",
                status="ok",
                detail=f"Found {len(bam_files)} indexed BAM file(s) in 05_mapq_filter/",
            )

        legacy_bams = list(ctx.input_dir.glob("08_deeptools/bam_index/*.bam"))
        if legacy_bams:
            return PreflightCheckResult(
                name="Input BAMs (05_mapq_filter)",
                status="warning",
                detail=(
                    f"No *_mapqfilter.bam in 05_mapq_filter/ "
                    f"(found {len(legacy_bams)} legacy BAM(s) in 08_deeptools/bam_index/)"
                ),
            )

        return PreflightCheckResult(
            name="Input BAMs (05_mapq_filter)",
            status="warning",
            detail="No *_mapqfilter.bam files found in 05_mapq_filter/",
        )


class BigWigFilesCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        active_dir = ctx.config.active_bigwig_dir or f"08_bigwig/{ctx.config.bigwig_source}"
        bw_files: list[Path] = []
        if ctx.config.input_dir and ctx.input_dir.exists():
            bw_files = list(ctx.input_dir.glob(f"{active_dir}/*.bw"))
            if not bw_files:
                # Fallback check for legacy 08_bigwig/<bigwig_source>/*.bw
                bw_files = list(ctx.input_dir.glob(f"08_bigwig/{ctx.config.bigwig_source}/*.bw"))
        if bw_files:
            return PreflightCheckResult(
                name=f"BigWigs ({active_dir})",
                status="ok",
                detail=f"Found {len(bw_files)} BigWig file(s)",
            )
        return PreflightCheckResult(
            name=f"BigWigs ({active_dir})",
            status="warning",
            detail=f"No BigWig files found in {active_dir}",
        )


class HomerTagDirsCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        tag_dir_root = ctx.input_dir / "07_homer" / "tag_dir"
        tag_dirs = (
            [p for p in tag_dir_root.glob("*") if p.is_dir()]
            if ctx.config.input_dir and tag_dir_root.exists()
            else []
        )
        if tag_dirs:
            return PreflightCheckResult(
                name="HOMER Tag Dirs (07_homer/tag_dir)",
                status="ok",
                detail=f"Found {len(tag_dirs)} tag directory(ies)",
            )
        return PreflightCheckResult(
            name="HOMER Tag Dirs (07_homer/tag_dir)",
            status="warning",
            detail="No tag directories found in 07_homer/tag_dir",
        )


class StepTogglesCheck:
    _TOGGLE_FIELDS = (
        "run_macs2_callpeak",
        "run_homer_findpeaks",
        "run_seacr_callpeak",
        "run_epic2_callpeak",
        "run_filter_peaks",
        "run_merge_replicate_peaks",
        "run_merge_master_peaks",
        "run_homer_annotatepeaks",
        "run_homer_diffpeaks",
        "run_deeptools_metapeak",
        "run_homer_findmotifs",
        "run_meme_streme",
        "run_summary_plots",
    )

    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        enabled = sum(1 for field in self._TOGGLE_FIELDS if getattr(ctx.config, field, False))
        if enabled == 0:
            return PreflightCheckResult(
                name="Pipeline Step Toggles",
                status="failed",
                detail="All 13 run_* step toggles are false; enable at least one step before running.",
            )
        return PreflightCheckResult(
            name="Pipeline Step Toggles",
            status="ok",
            detail=f"{enabled} of {len(self._TOGGLE_FIELDS)} step(s) enabled",
        )


class ActivePeakCallerCheck:
    _CALLER_TOGGLES: dict[str, str] = {
        "macs2": "run_macs2_callpeak",
        "homer": "run_homer_findpeaks",
        "seacr": "run_seacr_callpeak",
        "epic2": "run_epic2_callpeak",
    }

    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        caller = ctx.config.active_peak_caller
        toggle_name = self._CALLER_TOGGLES[caller]
        downstream_enabled = any(
            (
                ctx.config.run_filter_peaks,
                ctx.config.run_merge_replicate_peaks,
                ctx.config.run_merge_master_peaks,
                ctx.config.run_homer_annotatepeaks,
                ctx.config.run_homer_diffpeaks,
                ctx.config.run_deeptools_metapeak,
                ctx.config.run_homer_findmotifs,
                ctx.config.run_meme_streme,
            )
        )
        if downstream_enabled and not ctx.config.reuse_from and not getattr(ctx.config, toggle_name, False):
            return PreflightCheckResult(
                name="Active Peak Caller",
                status="warning",
                detail=(
                    f"active_peak_caller='{caller}', but {toggle_name}=false and reuse_from is unset. "
                    f"Enable {toggle_name} or set reuse_from."
                ),
            )
        return PreflightCheckResult(
            name="Active Peak Caller",
            status="ok",
            detail=f"Using '{caller}' ({toggle_name}={getattr(ctx.config, toggle_name, False)})",
        )


class BlacklistBedCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if not ctx.config.run_filter_peaks:
            return PreflightCheckResult(
                name="Blacklist BED",
                status="ok",
                detail="Skipped (run_filter_peaks = false)",
            )
        if not ctx.config.blacklist_bed:
            return PreflightCheckResult(
                name="Blacklist BED",
                status="ok",
                detail="Skipped (blacklist_bed = null)",
            )
        resolved = _expand_nf_path(ctx.config.blacklist_bed, ctx)
        if resolved.is_file():
            return PreflightCheckResult(
                name="Blacklist BED",
                status="ok",
                detail=str(resolved),
            )
        return PreflightCheckResult(
            name="Blacklist BED",
            status="failed",
            detail=f"Blacklist BED file not found: {resolved}",
        )


class ReuseFromCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if not ctx.config.reuse_from:
            return PreflightCheckResult(
                name="Reuse Prior Results (reuse_from)",
                status="ok",
                detail="Not set (using Nextflow -resume)",
            )
        resolved = _expand_nf_path(ctx.config.reuse_from, ctx)
        if resolved.is_dir():
            return PreflightCheckResult(
                name="Reuse Prior Results (reuse_from)",
                status="ok",
                detail=str(resolved),
            )
        return PreflightCheckResult(
            name="Reuse Prior Results (reuse_from)",
            status="failed",
            detail=f"reuse_from directory does not exist: {resolved}",
        )


class GeneBedCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if not ctx.config.gene_bed:
            return PreflightCheckResult(
                name="Gene Annotation BED (gene_bed)",
                status="ok",
                detail="Auto-derived from HOMER <genome>.rna",
            )
        resolved = _expand_nf_path(ctx.config.gene_bed, ctx)
        if resolved.is_file():
            return PreflightCheckResult(
                name="Gene Annotation BED (gene_bed)",
                status="ok",
                detail=str(resolved),
            )
        return PreflightCheckResult(
            name="Gene Annotation BED (gene_bed)",
            status="failed",
            detail=f"gene_bed file not found: {resolved}",
        )


class UnreplicatedDiffCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        if not ctx.config.run_homer_diffpeaks or not ctx.config.diff_contrasts:
            return PreflightCheckResult(
                name="Differential Contrast Replicates",
                status="ok",
                detail="Skipped (Step f disabled or no contrasts configured)",
            )
        ss_path = ctx.settings.samplesheet_path
        if not ss_path.is_file():
            return PreflightCheckResult(
                name="Differential Contrast Replicates",
                status="warning",
                detail=f"samplesheet.csv not found at {ss_path}; cannot verify replicate counts",
            )

        cond_counts: dict[str, int] = {}
        try:
            with open(ss_path, encoding="utf-8-sig") as handle:
                for row in csv.DictReader(handle):
                    cond = (row.get("condition") or "").strip()
                    if cond:
                        cond_counts[cond] = cond_counts.get(cond, 0) + 1
        except OSError as exc:
            return PreflightCheckResult(
                name="Differential Contrast Replicates",
                status="warning",
                detail=f"Could not read samplesheet.csv: {exc}",
            )

        unreplicated: list[str] = []
        for contrast in ctx.config.diff_contrasts:
            treat_n = cond_counts.get(contrast.treatment, 0)
            bg_n = cond_counts.get(contrast.background, 0)
            if treat_n < 2 or bg_n < 2:
                unreplicated.append(
                    f"{contrast.id} ({contrast.treatment} n={treat_n} vs {contrast.background} n={bg_n})"
                )

        if not unreplicated:
            return PreflightCheckResult(
                name="Differential Contrast Replicates",
                status="ok",
                detail=f"All {len(ctx.config.diff_contrasts)} contrast(s) have >= 2 replicates per group",
            )

        summary = "; ".join(unreplicated)
        if ctx.config.allow_unreplicated_diff:
            return PreflightCheckResult(
                name="Differential Contrast Replicates",
                status="warning",
                detail=f"Exploratory unreplicated mode active (allow_unreplicated_diff=true): {summary}",
            )
        return PreflightCheckResult(
            name="Differential Contrast Replicates",
            status="failed",
            detail=(
                f"Unreplicated contrast(s) detected with allow_unreplicated_diff=false: {summary}. "
                "Add replicates, disable Step f, or set allow_unreplicated_diff=true."
            ),
        )


class RunScriptCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        run_sh = ctx.settings.run_sh_path
        if run_sh.is_file():
            return PreflightCheckResult(
                name="Launch Script (run.sh)",
                status="ok",
                detail=f"Found {run_sh}",
            )
        return PreflightCheckResult(
            name="Launch Script (run.sh)",
            status="failed",
            detail=f"Missing run.sh in {ctx.settings.workspace_dir}",
        )


class NextflowBinaryCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        nf_path = shutil.which("nextflow")
        if nf_path:
            return PreflightCheckResult(
                name="Nextflow Engine",
                status="ok",
                detail=f"Nextflow executable found at {nf_path}",
            )
        return PreflightCheckResult(
            name="Nextflow Engine",
            status="failed",
            detail="Nextflow not found in PATH",
        )


class NextflowLockCheck:
    def run(self, ctx: PreflightContext) -> PreflightCheckResult:
        cache_dir = ctx.settings.workspace_dir / ".nextflow" / "cache"
        locks = list(cache_dir.glob("*/db/LOCK")) if cache_dir.exists() else []
        if locks:
            return PreflightCheckResult(
                name="Nextflow Session Lock",
                status="warning",
                detail=f"{len(locks)} active/stale lock file(s) in .nextflow/cache/",
            )
        return PreflightCheckResult(
            name="Nextflow Session Lock",
            status="ok",
            detail="No active locks found",
        )


DEFAULT_PREFLIGHT_CHECKS: tuple[PreflightCheck, ...] = (
    InputDirectoryCheck(),
    BamFilesCheck(),
    BigWigFilesCheck(),
    HomerTagDirsCheck(),
    StepTogglesCheck(),
    ActivePeakCallerCheck(),
    BlacklistBedCheck(),
    ReuseFromCheck(),
    GeneBedCheck(),
    UnreplicatedDiffCheck(),
    RunScriptCheck(),
    NextflowBinaryCheck(),
    NextflowLockCheck(),
)


class PreflightService:
    """Runs registered pre-flight checks against workspace settings and config."""

    def __init__(
        self,
        settings: WorkspaceSettings,
        config_repo: ConfigRepository,
        checks: tuple[PreflightCheck, ...] = DEFAULT_PREFLIGHT_CHECKS,
    ) -> None:
        self._settings = settings
        self._config_repo = config_repo
        self._checks = checks

    def run_checks(self) -> dict[str, object]:
        if not self._config_repo.exists():
            return {
                "ready": False,
                "checks": [
                    PreflightCheckResult(
                        name="Config file exists",
                        status="failed",
                        detail="experiment.config missing",
                    ).model_dump()
                ],
                "workspace": str(self._settings.workspace_dir),
            }

        cfg, _ = self._config_repo.load()
        ctx = PreflightContext(settings=self._settings, config=cfg)
        results = [check.run(ctx).model_dump() for check in self._checks]
        ready = all(item["status"] != "failed" for item in results)
        return {
            "ready": ready,
            "checks": results,
            "workspace": str(self._settings.workspace_dir),
        }
