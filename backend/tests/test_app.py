"""Unit and integration tests for CUT&RUN Control Center backend."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config_parser import (
    ContrastModel,
    ExperimentConfigModel,
    parse_experiment_config,
    serialize_experiment_config,
)
from backend.services.pipeline_runner import SubprocessHandle
from backend.services.preflight import (
    ActivePeakCallerCheck,
    BamFilesCheck,
    BlacklistBedCheck,
    GeneBedCheck,
    PreflightContext,
    ReuseFromCheck,
    StepTogglesCheck,
    UnreplicatedDiffCheck,
)
from backend.services.task_tracker import PROCESS_STREAM_RE, TaskTracker
from backend.settings import WorkspaceSettings

SAMPLE_CONFIG = """
params {
    email                          = "test.user@umassmed.edu"
    experiment                     = "exp_test_01"
    input_dir                      = "/path/to/dropbox"
    active_bigwig_dir              = "08_deeptools/bw"
    outdir                         = "${launchDir}/results/${params.experiment}"
    samplesheet                    = "${launchDir}/config/samplesheet.csv"

    run_macs2_callpeak             = true
    run_homer_findpeaks            = false
    use_igg_control                = true
    run_merge_replicate_peaks      = true
    run_merge_master_peaks         = true
    run_homer_annotatepeaks        = true
    run_homer_diffpeaks            = true
    run_deeptools_metapeak         = false
    run_homer_findmotifs           = false
    run_meme_streme                = false
    run_summary_plots              = true

    active_peak_caller             = "macs2"
    min_replicate_overlap          = 3

    genome_name                    = "ce11"
    homer_dir                      = "${projectDir}/assets/homer_ce11"
    genome_fasta                   = "${projectDir}/assets/homer_ce11/data/genomes/ce11"
    chrom_sizes                    = "${projectDir}/assets/homer_ce11/data/genomes/ce11/chrom.sizes"

    macs2_gsize                    = "ce"
    macs2_format                   = "BAMPE"
    macs2_nomodel                  = false
    macs2_extsize                  = 147
    macs2_narrow_pvalue            = 1e-5
    macs2_narrow_qvalue            = 0.05
    macs2_broad_qvalue             = 0.01
    macs2_broad_cutoff             = 0.05

    homer_narrow_style             = "factor"
    homer_narrow_fold              = 2
    homer_narrow_local_fold        = 3
    homer_broad_style              = "histone"
    homer_broad_fold               = 3
    homer_broad_local_fold         = 1.5
    homer_broad_min_dist           = 1000
    annotatepeaks_size             = "given"

    diff_contrasts                 = [
        [ id: 'C1', treatment: 'T1', background: 'B1', target: 'H3K4me3' ],
        [ id: 'C2', treatment: 'T2', background: 'B2', target: 'H3K27me3' ]
    ]

    metapeak_upstream              = 1500
    metapeak_downstream            = 1500
    metapeak_reference_point       = "center"
    heatmap_colormap               = "viridis"
    heatmap_interpolation          = "bilinear"

    homer_motif_size               = "150"
    meme_slop_left                 = 60
    meme_slop_right                = 59
    meme_streme_nmotifs            = 15

    volcano_fdr_threshold          = 0.01
    volcano_log2fc_threshold       = 1.5
    volcano_top_n_labels           = 10
}
"""


class FakeRunner:
    """In-memory PipelineRunner stub for testing start/stop without spawning OS processes."""

    def __init__(self, return_code: int = 0) -> None:
        self.commands: list[list[str]] = []
        self.cwds: list[Path] = []
        self.interrupted: list[int] = []
        self.return_code = return_code
        self.release_event = asyncio.Event()

    async def spawn(self, cmd: list[str], cwd: Path) -> SubprocessHandle:
        self.commands.append(cmd)
        self.cwds.append(cwd)

        mock_proc = MagicMock()
        mock_proc.pid = 99999
        mock_proc.stdout = AsyncMock()
        mock_proc.stdout.readline = AsyncMock(return_value=b"")
        mock_proc.stderr = AsyncMock()
        mock_proc.stderr.readline = AsyncMock(return_value=b"")

        async def _wait() -> int:
            await self.release_event.wait()
            return self.return_code

        mock_proc.wait = _wait
        return mock_proc  # type: ignore[no-any-return]

    def interrupt(self, process: SubprocessHandle) -> None:
        self.interrupted.append(process.pid)
        self.release_event.set()


def make_test_settings(tmp_path: Path, port: int | None = 8000) -> WorkspaceSettings:
    workspace = tmp_path / "Analysis_Run"
    (workspace / "config").mkdir(parents=True, exist_ok=True)
    static_dir = tmp_path / "static"
    static_dir.mkdir(parents=True, exist_ok=True)
    (static_dir / "index.html").write_text("<!doctype html><html><body>SPA</body></html>", encoding="utf-8")
    return WorkspaceSettings(
        pipeline_dir=tmp_path / "Cut_And_Run_Analysis",
        workspace_dir=workspace,
        static_dir=static_dir,
        port=port,
        user_config_dir=tmp_path / ".config" / "cutandrun_web",
    )


def test_parse_experiment_config() -> None:
    model = parse_experiment_config(SAMPLE_CONFIG)
    assert model.email == "test.user@umassmed.edu"
    assert model.experiment == "exp_test_01"
    assert model.active_bigwig_dir == "08_deeptools/bw"
    assert model.bigwig_source == "deepTools"
    assert model.run_homer_findpeaks is False
    assert model.run_macs2_callpeak is True
    assert model.use_igg_control is True
    assert model.macs2_format == "BAMPE"
    assert model.macs2_narrow_pvalue == 1e-5
    assert model.macs2_broad_qvalue == 0.01
    assert model.macs2_broad_cutoff == 0.05
    assert model.homer_narrow_style == "factor"
    assert model.homer_narrow_fold == 2.0
    assert model.homer_narrow_local_fold == 3.0
    assert model.homer_broad_style == "histone"
    assert model.homer_broad_fold == 3.0
    assert model.homer_broad_local_fold == 1.5
    assert model.homer_broad_min_dist == 1000
    assert model.min_replicate_overlap == 3
    assert len(model.diff_contrasts) == 2
    assert model.diff_contrasts[0].id == "C1"
    assert model.diff_contrasts[1].target == "H3K27me3"


def test_parse_and_roundtrip_resource_limits() -> None:
    cfg_text = SAMPLE_CONFIG + """
process {
    resourceLimits = [
        cpus: 12, // max cores
        memory: '32 GB',
        time: 48.h
    ]
}
"""
    model = parse_experiment_config(cfg_text)
    assert model.resource_cpus == 12
    assert model.resource_memory == "32.GB"
    assert model.resource_time == "48.h"

    serialized = serialize_experiment_config(model)
    assert "process {" in serialized
    assert "cpus: 12," in serialized
    assert "memory: 32.GB," in serialized
    assert "time: 48.h" in serialized

    reparsed = parse_experiment_config(serialized)
    assert reparsed.resource_cpus == 12
    assert reparsed.resource_memory == "32.GB"
    assert reparsed.resource_time == "48.h"


def test_resource_limits_validation_rejects_injection_and_zero() -> None:
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_ok", resource_cpus=0)
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_ok", resource_memory="16.GB; System.exit(0)")
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_ok", resource_memory="0.GB")
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_ok", resource_time="72.h\nprintln 'hi'")
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_ok", resource_time="0.h")


def test_custom_homer_styles_roundtrip() -> None:
    model = ExperimentConfigModel(
        experiment="exp_custom_homer",
        homer_narrow_style="dnase",
        homer_broad_style="groseq",
    )
    serialized = serialize_experiment_config(model)
    reparsed = parse_experiment_config(serialized)
    assert reparsed.homer_narrow_style == "dnase"
    assert reparsed.homer_broad_style == "groseq"
    assert reparsed.to_sections().homer.homer_narrow_style == "dnase"
    assert reparsed.to_sections().homer.homer_broad_style == "groseq"


def test_roundtrip_serialization() -> None:
    model = parse_experiment_config(SAMPLE_CONFIG)
    serialized = serialize_experiment_config(model)
    reparsed = parse_experiment_config(serialized)
    assert reparsed.email == model.email
    assert reparsed.experiment == model.experiment
    assert reparsed.active_bigwig_dir == model.active_bigwig_dir
    assert reparsed.diff_contrasts == model.diff_contrasts
    assert reparsed.macs2_format == model.macs2_format
    assert reparsed.macs2_narrow_pvalue == model.macs2_narrow_pvalue
    assert reparsed.macs2_broad_qvalue == model.macs2_broad_qvalue
    assert reparsed.macs2_broad_cutoff == model.macs2_broad_cutoff
    assert reparsed.homer_narrow_local_fold == model.homer_narrow_local_fold
    assert reparsed.homer_broad_fold == model.homer_broad_fold
    assert reparsed.homer_broad_min_dist == model.homer_broad_min_dist


def test_serializer_escapes_groovy_injection_and_validates_experiment() -> None:
    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="../escape")

    model = ExperimentConfigModel(
        experiment="safe_exp_01",
        input_dir='/data/"quoted"/${System.exit(0)}',
        diff_contrasts=[ContrastModel(id="A'B", treatment="T1", background="B1", target="H3K4me3")],
    )
    serialized = serialize_experiment_config(model)
    assert '\\"quoted\\"' in serialized
    assert "\\${System.exit(0)}" in serialized
    assert "id: 'A\\'B'" in serialized
    assert "${launchDir}/results/${params.experiment}" in serialized


def test_task_tracker_instances_do_not_share_state() -> None:
    t1 = TaskTracker()
    t2 = TaskTracker()
    t1.upsert_from_stream_line("[ab/123456] Submitted process > CUTANDRUN:FASTQC (s1)")
    assert len(t1.tasks) == 1
    assert len(t2.tasks) == 0


def test_pipeline_webhook_and_status(tmp_path: Path) -> None:
    app = create_app(settings=make_test_settings(tmp_path), runner=FakeRunner())
    service = app.state.container.pipeline_service

    asyncio.run(service.handle_webhook({"event": "started", "runName": "clever_curie"}))
    assert service.tracker.run_name == "clever_curie"

    asyncio.run(
        service.handle_webhook(
            {
                "event": "process_submitted",
                "runName": "clever_curie",
                "trace": {
                    "task_id": 1,
                    "name": "CUTANDRUN:PLOT_PEAK_COUNTS (summary)",
                    "process": "CUTANDRUN:PLOT_PEAK_COUNTS",
                    "tag": "summary",
                    "hash": "ab/123456",
                    "status": "SUBMITTED",
                },
            }
        )
    )
    assert "ab/123456" in service.tracker.tasks
    assert service.tracker.tasks["ab/123456"]["process_short"] == "PLOT_PEAK_COUNTS"
    assert service.tracker.stats["total"] == 1
    assert service.tracker.stats["submitted"] == 1

    asyncio.run(
        service.handle_webhook(
            {
                "event": "process_completed",
                "runName": "clever_curie",
                "trace": {
                    "task_id": 1,
                    "name": "CUTANDRUN:PLOT_PEAK_COUNTS (summary)",
                    "process": "CUTANDRUN:PLOT_PEAK_COUNTS",
                    "tag": "summary",
                    "hash": "ab/123456",
                    "status": "COMPLETED",
                    "exit": 0,
                    "realtime": 1500,
                },
            }
        )
    )
    status_resp = service.get_status()
    assert status_resp["run_name"] == "clever_curie"
    assert len(status_resp["tasks"]) == 1
    assert status_resp["stats"]["completed"] == 1
    assert status_resp["stats"]["percent"] == 100.0


def test_templates_and_project_creation_flow(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    settings.config_path.write_text(SAMPLE_CONFIG, encoding="utf-8")
    settings.run_sh_path.write_text("#!/usr/bin/env bash\necho 'custom run'\n", encoding="utf-8")
    settings.samplesheet_path.write_text(
        "sample_id,sample_name,condition,target,peak_mode,replicate,control_id\n"
        "S1,S1_name,WT,H3K4me3,narrow,1,\n",
        encoding="utf-8",
    )

    app = create_app(settings=settings, runner=FakeRunner())
    with TestClient(app) as client:
        # 1. List templates (default_ce11 is auto-seeded in ~/.config/cutandrun_web/templates)
        tpl_list = client.get("/api/templates")
        assert tpl_list.status_code == 200
        templates = tpl_list.json()["templates"]
        assert any(t["id"] == "default_ce11" and t["built_in"] is True for t in templates)

        # 2. Save current project as a new template
        save_tpl = client.post(
            "/api/templates/from-project",
            json={
                "name": "Custom Worm Template",
                "description": "Saved from active project",
                "genome": "ce11",
                "include_samplesheet_rows": True,
            },
        )
        assert save_tpl.status_code == 200
        custom_tpl = save_tpl.json()["template"]
        assert custom_tpl["id"] == "custom_worm_template"
        assert "S1,S1_name,WT" in custom_tpl["samplesheet_csv"]

        # 3. Create a brand-new project from the saved template
        new_proj_dir = tmp_path / "Experiment_2026" / "Analysis_Run"
        created = client.post(
            "/api/projects/create",
            json={
                "target_dir": str(new_proj_dir),
                "experiment_name": "exp_from_template",
                "template_id": "custom_worm_template",
                "email": "new.researcher@umassmed.edu",
                "input_dir": "/data/cutrun_2026",
            },
        )
        assert created.status_code == 200
        proj_state = created.json()
        assert proj_state["current"]["path"] == str(new_proj_dir.resolve())
        assert proj_state["current"]["experiment"] == "exp_from_template"
        assert proj_state["current"]["has_config"] is True
        assert proj_state["current"]["has_samplesheet"] is True
        assert proj_state["current"]["has_run_sh"] is True

        # 4. Verify active config and run.sh in the new project
        cfg = client.get("/api/config").json()["config"]
        assert cfg["experiment"] == "exp_from_template"
        assert cfg["email"] == "new.researcher@umassmed.edu"
        assert cfg["input_dir"] == "/data/cutrun_2026"

        run_sh = client.get("/api/run-script").json()
        assert run_sh["exists"] is True
        assert "custom run" in run_sh["content"]

        # 5. Update and reset run.sh
        updated_sh = client.put("/api/run-script", json={"content": "#!/usr/bin/env bash\necho 'edited'\n"})
        assert updated_sh.status_code == 200
        assert "edited" in updated_sh.json()["content"]

        reset_sh = client.post("/api/run-script/reset", json={"template_id": "default_ce11"})
        assert reset_sh.status_code == 200
        assert "resolve_pipeline_dir" in reset_sh.json()["content"]

        # 6. Delete custom template (built-in cannot be deleted)
        assert client.delete("/api/templates/default_ce11").status_code == 400
        assert client.delete("/api/templates/custom_worm_template").status_code == 200

        # 7. Directory listing shortcuts & folder creation
        dirs_resp = client.get("/api/projects/list-dirs", params={"path": str(tmp_path)})
        assert dirs_resp.status_code == 200
        dirs_data = dirs_resp.json()
        assert any(s["label"] == "Projects Root" for s in dirs_data["shortcuts"])

        mkdir_resp = client.post(
            "/api/projects/mkdir",
            json={"parent_dir": str(tmp_path), "name": "New_Folder_2026"},
        )
        assert mkdir_resp.status_code == 200
        assert (tmp_path / "New_Folder_2026").is_dir()


def test_http_endpoints_config_samplesheet_preflight_and_results_sandbox(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    settings.config_path.write_text(SAMPLE_CONFIG, encoding="utf-8")
    settings.run_sh_path.write_text("#!/usr/bin/env bash\necho ok\n", encoding="utf-8")

    input_dir = tmp_path / "dropbox_input"
    bam_dir = input_dir / "06_index_bam"
    bam_dir.mkdir(parents=True)
    (bam_dir / "sample_A.bam").write_text("bam", encoding="utf-8")

    exp_results = settings.results_base_dir / "exp_test_01" / "15_summary_plots"
    exp_results.mkdir(parents=True)
    (exp_results / "01_peak_counts.png").write_bytes(b"\x89PNG\r\n")

    sibling_secret_dir = settings.results_base_dir / "exp_test_01_secret"
    sibling_secret_dir.mkdir(parents=True)
    (sibling_secret_dir / "leak.txt").write_text("secret", encoding="utf-8")

    app = create_app(settings=settings, runner=FakeRunner())
    client = TestClient(app)

    idx = client.get("/")
    assert idx.status_code == 200
    assert "no-store" in idx.headers.get("cache-control", "")
    assert idx.headers.get("x-content-type-options") == "nosniff"

    cfg_resp = client.get("/api/config")
    assert cfg_resp.status_code == 200
    assert cfg_resp.json()["bigwig_tools"] == {
        "HOMER": "07_homer/ucsc_bw",
        "deepTools": "08_deeptools/bw",
    }
    assert settings.bigwig_tools_path.is_file()
    cfg = cfg_resp.json()["config"]
    cfg["input_dir"] = str(input_dir)
    cfg["active_bigwig_dir"] = "HOMER"
    cfg["resource_cpus"] = 16
    cfg["resource_memory"] = "64.GB"
    cfg["resource_time"] = "24.h"
    put_resp = client.put("/api/config", json=cfg)
    assert put_resp.status_code == 200
    assert put_resp.json()["config"]["active_bigwig_dir"] == "07_homer/ucsc_bw"
    assert settings.config_path.with_suffix(".config.bak").exists()

    patch_resp = client.patch(
        "/api/config/contrasts",
        json={"diff_contrasts": [{"id": "C_new", "treatment": "T", "background": "B", "target": "H3K4me3"}]},
    )
    assert patch_resp.status_code == 200
    assert len(patch_resp.json()["diff_contrasts"]) == 1

    ss_put = client.put(
        "/api/samplesheet",
        json={
            "rows": [
                {
                    "sample_id": "sample_A",
                    "sample_name": "Sample_A",
                    "condition": "WT",
                    "target": "H3K4me3",
                    "peak_mode": "narrow",
                    "replicate": "1",
                    "control_id": "",
                }
            ]
        },
    )
    assert ss_put.status_code == 200
    saved_row = client.get("/api/samplesheet").json()["rows"][0]
    assert saved_row["sample_id"] == "sample_A"

    pf_resp = client.post("/api/preflight")
    assert pf_resp.status_code == 200
    assert any(c["name"] == "Input Directory" and c["status"] == "ok" for c in pf_resp.json()["checks"])

    files_resp = client.get("/api/results/files")
    assert files_resp.status_code == 200
    assert files_resp.json()["exists"] is True
    assert files_resp.json()["files"][0]["name"] == "01_peak_counts.png"

    ok_file = client.get("/api/results/file/15_summary_plots/01_peak_counts.png")
    assert ok_file.status_code == 200

    traversal_attempt = client.get("/api/results/file/../exp_test_01_secret/leak.txt")
    assert traversal_attempt.status_code == 404

    del_resp = client.delete("/api/results/file/15_summary_plots/01_peak_counts.png")
    assert del_resp.status_code == 200
    assert client.get("/api/results/file/15_summary_plots/01_peak_counts.png").status_code == 404


def test_health_lifespan_and_shutdown_endpoints(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    runner = FakeRunner()
    shutdown_calls: list[str] = []
    app = create_app(
        settings=settings,
        runner=runner,
        shutdown_callback=lambda: shutdown_calls.append("shutdown"),
    )

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        start_resp = client.post("/api/pipeline/start", json={"resume": True})
        assert start_resp.status_code == 200

        blocked = client.post("/api/server/shutdown")
        assert blocked.status_code == 409
        assert shutdown_calls == []

    assert runner.interrupted == [99999]

    runner2 = FakeRunner()
    shutdown_calls2: list[str] = []
    app2 = create_app(
        settings=settings,
        runner=runner2,
        shutdown_callback=lambda: shutdown_calls2.append("shutdown"),
    )
    with TestClient(app2) as client2:
        assert client2.post("/api/pipeline/start", json={"resume": False}).status_code == 200
        forced = client2.post("/api/server/shutdown", json={"force": True})
        assert forced.status_code == 200
        time.sleep(0.25)

    assert runner2.interrupted == [99999]
    assert shutdown_calls2 == ["shutdown"]


def test_process_stream_regex() -> None:
    log_line = "[d0/96014c] Cached process > CUTANDRUN:PLOT_PEAK_COUNTS (peak_counts_summary)"
    m = PROCESS_STREAM_RE.search(log_line)
    assert m is not None
    task_hash, action, proc_full, tag = m.groups()
    assert task_hash == "d0/96014c"
    assert action == "Cached"
    assert proc_full == "CUTANDRUN:PLOT_PEAK_COUNTS"
    assert tag == "peak_counts_summary"


def test_built_react_spa_served_from_single_port(tmp_path: Path) -> None:
    real_static_dir = Path(__file__).resolve().parent.parent / "static"
    workspace = tmp_path / "Analysis_Run"
    (workspace / "config").mkdir(parents=True)
    (workspace / "config" / "experiment.config").write_text(SAMPLE_CONFIG, encoding="utf-8")

    settings = WorkspaceSettings(
        pipeline_dir=tmp_path / "Cut_And_Run_Analysis",
        workspace_dir=workspace,
        static_dir=real_static_dir,
        port=8000,
        user_config_dir=tmp_path / ".config" / "cutandrun_web",
    )
    app = create_app(settings=settings, runner=FakeRunner())
    client = TestClient(app)

    root_resp = client.get("/")
    assert root_resp.status_code == 200
    assert '<div id="root"></div>' in root_resp.text

    admin_resp = client.get("/admin")
    assert admin_resp.status_code == 200
    assert '<div id="root"></div>' in admin_resp.text

    # Asset bundle under /assets/... is served directly by the single-port app
    assets = list((real_static_dir / "assets").glob("*.js"))
    assert len(assets) >= 1
    asset_resp = client.get(f"/assets/{assets[0].name}")
    assert asset_resp.status_code == 200


def test_pipeline_reset_deletes_work_and_nextflow_dirs(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    settings.config_path.write_text(SAMPLE_CONFIG, encoding="utf-8")
    settings.run_sh_path.write_text("#!/usr/bin/env bash\necho ok\n", encoding="utf-8")

    # Populate work/ and .nextflow/ directories plus an unrelated results file
    work_subdir = settings.work_dir / "ab" / "123456"
    work_subdir.mkdir(parents=True)
    (work_subdir / ".command.sh").write_text("echo hi\n", encoding="utf-8")

    nf_cache = settings.nextflow_dir / "cache"
    nf_cache.mkdir(parents=True)
    (nf_cache / "index").write_text("cached", encoding="utf-8")

    keep_file = settings.workspace_dir / "keep.txt"
    keep_file.write_text("preserve me", encoding="utf-8")

    app = create_app(settings=settings, runner=FakeRunner())
    with TestClient(app) as client:
        # Reset deletes work and .nextflow and resets tracker state
        resp = client.post("/api/pipeline/reset")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "reset"
        assert set(data["deleted"]) == {"work", ".nextflow"}
        assert not settings.work_dir.exists()
        assert not settings.nextflow_dir.exists()
        assert keep_file.exists()
        assert settings.config_path.exists()

        # Idempotent when directories are already absent
        resp_again = client.post("/api/pipeline/reset")
        assert resp_again.status_code == 200
        assert resp_again.json()["deleted"] == []

        # Refused with 409 while pipeline is running
        assert client.post("/api/pipeline/start", json={"resume": True}).status_code == 200
        conflict = client.post("/api/pipeline/reset")
        assert conflict.status_code == 409
        assert "active" in conflict.json()["detail"].lower()


EXAMPLE_RUN_CONFIG = """
params {
    email                          = "daniel.higgins@umassmed.edu"
    experiment                     = "cut_run103026N"
    input_dir                      = "/path/to/cut_run103026N"
    outdir                         = "${launchDir}/results/${params.experiment}"
    samplesheet                    = "${launchDir}/config/samplesheet.csv"
    reuse_from                     = null

    run_macs2_callpeak             = true
    run_homer_findpeaks            = false
    run_seacr_callpeak             = false
    run_epic2_callpeak             = true
    run_filter_peaks               = true
    run_merge_replicate_peaks      = true
    run_merge_master_peaks         = true
    run_homer_annotatepeaks        = true
    run_homer_diffpeaks            = true
    run_deeptools_metapeak         = true
    run_homer_findmotifs           = true
    run_meme_streme                = true
    run_summary_plots              = true

    filter_chrm                    = true
    blacklist_bed                  = "${projectDir}/assets/ce11-blacklist.v2.bed"

    active_peak_caller             = 'seacr'
    min_replicate_overlap          = 1

    active_bigwig_dir              = "07_homer/ucsc_bw"
    bigwig_norm_label              = null

    use_igg_control                = false
    macs2_scale_to                 = null

    macs2_gsize                    = "ce"
    macs2_format                   = "BAMPE"
    macs2_nomodel                  = false
    macs2_extsize                  = 147
    macs2_narrow_pvalue            = 1e-5
    macs2_narrow_qvalue            = 0.01
    macs2_broad_qvalue             = 0.01
    macs2_broad_cutoff             = 0.05

    homer_narrow_style             = "factor"
    homer_narrow_fold              = 2
    homer_narrow_local_fold        = 3
    homer_broad_style              = "histone"
    homer_broad_fold               = 3
    homer_broad_local_fold         = 1.5
    homer_broad_min_dist           = 1000

    seacr_threshold                = 0.01
    seacr_norm                     = "norm"
    seacr_narrow_mode              = "stringent"
    seacr_broad_mode               = "relaxed"

    epic2_guess_bampe              = true
    epic2_effective_genome_fraction = 0.95
    epic2_narrow_bin_size          = 200
    epic2_narrow_gaps_allowed      = 1
    epic2_broad_bin_size           = 1000
    epic2_broad_gaps_allowed       = 3
    epic2_fdr                      = 0.05

    annotatepeaks_size             = "given"

    allow_unreplicated_diff        = true
    diff_contrasts                 = [
        [ id: 'EV_INT_vs_N2_H3K4me3', treatment: 'EV_INT_H3K4me3', background: 'N2_H3K4me3', target: 'H3K4me3' ]
    ]

    metapeak_upstream              = 2000
    metapeak_downstream            = 2000
    metapeak_reference_point       = "center"
    metapeak_broad_upstream        = 2500
    metapeak_broad_downstream      = 2500
    metapeak_broad_body_length     = 4000
    heatmap_colormap               = "inferno"
    heatmap_interpolation          = "nearest"

    gene_bed                       = null
    gene_tss_upstream              = 1500
    gene_tss_downstream            = 1500
    gene_body_upstream             = 1000
    gene_body_downstream           = 1000
    gene_body_length               = 3500

    homer_motif_size               = "100"
    meme_slop_left                 = 50
    meme_slop_right                = 49
    meme_streme_nmotifs            = 20

    volcano_fdr_threshold          = 0.05
    volcano_log2fc_threshold       = 1.0
    volcano_top_n_labels           = 12
    qc_bin_size                    = 5000
    qc_cor_method                  = "pearson"
    fingerprint_bin_size           = 500
    fingerprint_num_samples        = 500000
}

process {
    resourceLimits = [
        cpus: 16,
        memory: 128.GB,
        time: 72.h
    ]
}
"""


def test_example_run_config_roundtrip_and_pipeline_parity() -> None:
    model = parse_experiment_config(EXAMPLE_RUN_CONFIG)
    assert model.active_peak_caller == "seacr"
    assert model.run_seacr_callpeak is False
    assert model.run_epic2_callpeak is True
    assert model.run_filter_peaks is True
    assert model.filter_chrm is True
    assert model.blacklist_bed == "${projectDir}/assets/ce11-blacklist.v2.bed"
    assert model.reuse_from is None
    assert model.bigwig_norm_label is None
    assert model.seacr_threshold == 0.01
    assert model.seacr_norm == "norm"
    assert model.seacr_narrow_mode == "stringent"
    assert model.seacr_broad_mode == "relaxed"
    assert model.epic2_guess_bampe is True
    assert model.epic2_effective_genome_fraction == 0.95
    assert model.epic2_narrow_bin_size == 200
    assert model.epic2_narrow_gaps_allowed == 1
    assert model.epic2_broad_bin_size == 1000
    assert model.epic2_broad_gaps_allowed == 3
    assert model.epic2_fdr == 0.05
    assert model.allow_unreplicated_diff is True
    assert model.metapeak_broad_upstream == 2500
    assert model.metapeak_broad_downstream == 2500
    assert model.metapeak_broad_body_length == 4000
    assert model.gene_bed is None
    assert model.gene_tss_upstream == 1500
    assert model.gene_body_length == 3500
    assert model.qc_bin_size == 5000
    assert model.qc_cor_method == "pearson"
    assert model.fingerprint_bin_size == 500
    assert model.fingerprint_num_samples == 500000

    serialized = serialize_experiment_config(model)
    assert 'blacklist_bed                  = "${projectDir}/assets/ce11-blacklist.v2.bed"' in serialized
    assert "reuse_from                     = null" in serialized
    assert "bigwig_norm_label              = null" in serialized
    assert "gene_bed                       = null" in serialized

    reparsed = parse_experiment_config(serialized)
    assert reparsed == model

    sections = model.to_sections()
    assert sections.filtering.filter_chrm is True
    assert sections.seacr.seacr_broad_mode == "relaxed"
    assert sections.epic2.epic2_fdr == 0.05
    assert sections.gene_metaplot.gene_body_length == 3500
    assert sections.allow_unreplicated_diff is True


def test_active_peak_caller_and_bounds_validation() -> None:
    for caller in ("macs2", "homer", "seacr", "epic2"):
        cfg = ExperimentConfigModel(experiment="exp_ok", active_peak_caller=caller)  # type: ignore[arg-type]
        assert cfg.active_peak_caller == caller

    with pytest.raises(ValueError):
        ExperimentConfigModel(experiment="exp_bad", active_peak_caller="sicer")  # type: ignore[arg-type]

    for kwargs in (
        {"seacr_threshold": 0.0},
        {"seacr_threshold": 1.5},
        {"epic2_effective_genome_fraction": 0.0},
        {"epic2_fdr": 1.2},
        {"epic2_narrow_bin_size": 0},
        {"qc_cor_method": "kendall"},
        {"metapeak_broad_body_length": 0},
        {"gene_body_length": 0},
        {"fingerprint_num_samples": 0},
    ):
        with pytest.raises(ValueError):
            ExperimentConfigModel(experiment="exp_bounds", **kwargs)  # type: ignore[arg-type]


def test_nullable_strings_email_null_and_groovy_injection() -> None:
    raw_null_email = SAMPLE_CONFIG.replace('"test.user@umassmed.edu"', "null")
    parsed = parse_experiment_config(raw_null_email)
    assert parsed.email == ""
    assert parsed.homer_broad_fold == 3.0
    assert parsed.homer_broad_local_fold == 1.5
    assert parsed.run_filter_peaks is True

    # Blank strings coerce to None and serialize as bare null
    blank_model = ExperimentConfigModel(
        experiment="exp_nulls",
        reuse_from="   ",
        bigwig_norm_label="",
        blacklist_bed=" ",
        gene_bed="",
    )
    assert blank_model.reuse_from is None
    assert blank_model.bigwig_norm_label is None
    assert blank_model.blacklist_bed is None
    assert blank_model.gene_bed is None
    serialized = serialize_experiment_config(blank_model)
    assert "blacklist_bed                  = null" in serialized
    assert parse_experiment_config(serialized).blacklist_bed is None

    # Control characters rejected in new nullable string fields
    for field in ("reuse_from", "bigwig_norm_label", "blacklist_bed", "gene_bed"):
        with pytest.raises(ValueError):
            ExperimentConfigModel(experiment="exp_ctrl", **{field: "ok\nmalicious"})  # type: ignore[arg-type]

    # Groovy interpolation injection escaped while whitelisted ${projectDir} preserved
    inj = ExperimentConfigModel(
        experiment="exp_inj",
        reuse_from="/tmp/${System.exit(1)}",
        bigwig_norm_label='RPKM "$(whoami)"',
        blacklist_bed="${projectDir}/assets/ce11-blacklist.v2.bed",
        gene_bed="/data/$HOME/genes.bed",
    )
    out = serialize_experiment_config(inj)
    assert r"\${System.exit(1)}" in out
    assert r"\"$(whoami)\"" not in out
    assert r"\$(whoami)" in out
    assert '"${projectDir}/assets/ce11-blacklist.v2.bed"' in out
    assert r"\$HOME" in out


def test_samplesheet_optional_batch_column_preservation(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    settings.config_path.write_text(SAMPLE_CONFIG, encoding="utf-8")
    app = create_app(settings=settings, runner=FakeRunner())
    client = TestClient(app)

    # Standard 7-column save stays 7 columns
    rows_7 = [
        {
            "sample_id": "S1",
            "sample_name": "WT_1",
            "condition": "WT_H3K4me3",
            "target": "H3K4me3",
            "peak_mode": "narrow",
            "replicate": "1",
            "control_id": "",
        }
    ]
    assert client.put("/api/samplesheet", json={"rows": rows_7}).status_code == 200
    header_7 = settings.samplesheet_path.read_text(encoding="utf-8").splitlines()[0]
    assert header_7 == "sample_id,sample_name,condition,target,peak_mode,replicate,control_id"

    # Saving rows with batch adds and preserves batch column
    rows_batch = [{**rows_7[0], "batch": "L004"}]
    assert client.put("/api/samplesheet", json={"rows": rows_batch}).status_code == 200
    header_batch = settings.samplesheet_path.read_text(encoding="utf-8").splitlines()[0]
    assert header_batch == "sample_id,sample_name,condition,target,peak_mode,replicate,control_id,batch"
    loaded = client.get("/api/samplesheet").json()["rows"]
    assert loaded[0]["batch"] == "L004"


def test_preflight_checks_pipeline_parity(tmp_path: Path) -> None:
    settings = make_test_settings(tmp_path)
    input_dir = tmp_path / "upstream"
    bam_dir = input_dir / "05_mapq_filter"
    bam_dir.mkdir(parents=True)
    bam_path = bam_dir / "S1_mapqfilter.bam"
    bam_path.write_text("bam", encoding="utf-8")

    blacklist = settings.pipeline_dir / "assets" / "ce11-blacklist.v2.bed"
    blacklist.parent.mkdir(parents=True)
    blacklist.write_text("chrI\t0\t100\n", encoding="utf-8")

    reuse_dir = tmp_path / "prior_results"
    reuse_dir.mkdir()
    gene_bed = tmp_path / "genes.bed"
    gene_bed.write_text("chrI\t0\t500\tg1\t0\t+\n", encoding="utf-8")

    cfg = ExperimentConfigModel(
        experiment="exp_pf",
        input_dir=str(input_dir),
        run_macs2_callpeak=True,
        run_filter_peaks=True,
        blacklist_bed="${projectDir}/assets/ce11-blacklist.v2.bed",
        reuse_from=str(reuse_dir),
        gene_bed=str(gene_bed),
        run_homer_diffpeaks=True,
        allow_unreplicated_diff=False,
        diff_contrasts=[ContrastModel(id="C1", treatment="T1", background="B1", target="H3K4me3")],
    )
    ctx = PreflightContext(settings=settings, config=cfg)

    # BAM without .bai -> warning; with .bai -> ok
    assert BamFilesCheck().run(ctx).status == "warning"
    Path(f"{bam_path}.bai").write_text("bai", encoding="utf-8")
    assert BamFilesCheck().run(ctx).status == "ok"

    # Blacklist, reuse_from, gene_bed -> ok when present, failed when missing
    assert BlacklistBedCheck().run(ctx).status == "ok"
    assert ReuseFromCheck().run(ctx).status == "ok"
    assert GeneBedCheck().run(ctx).status == "ok"

    missing_cfg = cfg.model_copy(
        update={
            "blacklist_bed": "${projectDir}/assets/missing.bed",
            "reuse_from": str(tmp_path / "nope"),
            "gene_bed": str(tmp_path / "missing_genes.bed"),
        }
    )
    missing_ctx = PreflightContext(settings=settings, config=missing_cfg)
    assert BlacklistBedCheck().run(missing_ctx).status == "failed"
    assert ReuseFromCheck().run(missing_ctx).status == "failed"
    assert GeneBedCheck().run(missing_ctx).status == "failed"

    # All 13 toggles false -> failed
    all_off = cfg.model_copy(
        update={
            "run_macs2_callpeak": False,
            "run_homer_findpeaks": False,
            "run_seacr_callpeak": False,
            "run_epic2_callpeak": False,
            "run_filter_peaks": False,
            "run_merge_replicate_peaks": False,
            "run_merge_master_peaks": False,
            "run_homer_annotatepeaks": False,
            "run_homer_diffpeaks": False,
            "run_deeptools_metapeak": False,
            "run_homer_findmotifs": False,
            "run_meme_streme": False,
            "run_summary_plots": False,
        }
    )
    assert StepTogglesCheck().run(PreflightContext(settings=settings, config=all_off)).status == "failed"

    # Active peak caller mismatch without reuse_from -> warning
    mismatch = cfg.model_copy(
        update={"active_peak_caller": "seacr", "run_seacr_callpeak": False, "reuse_from": None}
    )
    assert ActivePeakCallerCheck().run(PreflightContext(settings=settings, config=mismatch)).status == "warning"

    # Unreplicated diff check: n=1 -> failed when allow_unreplicated_diff=False, warning when True
    settings.samplesheet_path.write_text(
        "sample_id,sample_name,condition,target,peak_mode,replicate,control_id\n"
        "S1,T1_1,T1,H3K4me3,narrow,1,\n"
        "S2,B1_1,B1,H3K4me3,narrow,1,\n",
        encoding="utf-8",
    )
    assert UnreplicatedDiffCheck().run(ctx).status == "failed"
    allowed_ctx = PreflightContext(
        settings=settings,
        config=cfg.model_copy(update={"allow_unreplicated_diff": True}),
    )
    assert UnreplicatedDiffCheck().run(allowed_ctx).status == "warning"

    # Replicated n=2 -> ok
    settings.samplesheet_path.write_text(
        "sample_id,sample_name,condition,target,peak_mode,replicate,control_id\n"
        "S1,T1_1,T1,H3K4me3,narrow,1,\n"
        "S2,T1_2,T1,H3K4me3,narrow,2,\n"
        "S3,B1_1,B1,H3K4me3,narrow,1,\n"
        "S4,B1_2,B1,H3K4me3,narrow,2,\n",
        encoding="utf-8",
    )
    assert UnreplicatedDiffCheck().run(ctx).status == "ok"


def test_default_template_refreshes_on_startup(tmp_path: Path) -> None:
    from backend.services.template_manager import FileTemplateStore

    tpl_dir = tmp_path / "templates"
    stale_dir = tpl_dir / "default_ce11"
    stale_dir.mkdir(parents=True)
    (stale_dir / "template.json").write_text(
        '{"id":"default_ce11","name":"Old","description":"Stale","genome":"ce11",'
        '"created_at":"2026-01-01T00:00:00+00:00","updated_at":"2026-01-01T00:00:00+00:00","built_in":true}\n',
        encoding="utf-8",
    )
    (stale_dir / "experiment.config").write_text('params { experiment = "stale" }\n', encoding="utf-8")
    (stale_dir / "run.sh").write_text("#!/usr/bin/env bash\necho stale\n", encoding="utf-8")

    store = FileTemplateStore(tpl_dir)
    refreshed = store.get_template("default_ce11")
    assert "SEACR" in refreshed.description
    assert "seacr_threshold" in refreshed.experiment_config
    assert "PIPELINE_REVISION" in refreshed.run_sh
    assert refreshed.created_at == "2026-01-01T00:00:00+00:00"




