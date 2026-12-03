import { describe, expect, it } from "vitest";
import { ApiError } from "./api/client";
import { isAdminRoute } from "./main";
import { parseNumericInput } from "./features/config/AdvancedParamsAccordion";
import { validateContrasts } from "./features/config/ContrastsCard";
import { resolveBigwigToolName } from "./features/config/IdentityPathsCard";
import {
  parseSamplesheetCsv,
  validateSamplesheetRows,
} from "./features/samplesheet/SamplesheetPage";
import { formatElapsed } from "./features/pipeline/PipelinePage";
import { formatBytes } from "./features/results/ResultsPage";
import { buildBreadcrumbs } from "./components/projects/DirectoryBrowserDialog";

describe("ApiError", () => {
  it("stores HTTP status code and message", () => {
    const err = new ApiError("Not found", 404);
    expect(err.message).toBe("Not found");
    expect(err.status).toBe(404);
    expect(err.name).toBe("ApiError");
  });
});

describe("isAdminRoute", () => {
  it("matches /admin and subpaths without matching base app routes", () => {
    expect(isAdminRoute("/admin")).toBe(true);
    expect(isAdminRoute("/admin/")).toBe(true);
    expect(isAdminRoute("/admin/templates")).toBe(true);
    expect(isAdminRoute("/")).toBe(false);
    expect(isAdminRoute("/administrator")).toBe(false);
  });
});

describe("parseNumericInput", () => {
  it("preserves 0 without falling back to default", () => {
    expect(parseNumericInput("0", 20, false)).toBe(0);
    expect(parseNumericInput("0.0", 1.5, false)).toBe(0);
  });

  it("returns null or fallback when blank", () => {
    expect(parseNumericInput("   ", 147, false)).toBe(147);
    expect(parseNumericInput("", 147, true)).toBeNull();
  });
});

describe("validateSamplesheetRows", () => {
  it("detects empty sample_id, duplicates, whitespace, and unmatched control_id", () => {
    const result = validateSamplesheetRows([
      {
        sample_id: "S1",
        sample_name: "Sample 1",
        condition: "WT",
        target: "H3K4me3",
        peak_mode: "narrow",
        replicate: "1",
        control_id: "Missing_IgG",
      },
      {
        sample_id: "S1",
        sample_name: "Sample_1_Dup",
        condition: "WT",
        target: "H3K4me3",
        peak_mode: "narrow",
        replicate: "2",
        control_id: "",
      },
      {
        sample_id: "   ",
        sample_name: "Empty_ID",
        condition: "WT_IgG",
        target: "IgG",
        peak_mode: "",
        replicate: "1",
        control_id: "",
      },
    ]);

    expect(result.errors.length).toBeGreaterThanOrEqual(4);
    expect(result.rowErrors[0]?.sampleIdError).toContain("Duplicate");
    expect(result.rowErrors[0]?.sampleNameError).toContain("whitespace");
    expect(result.rowErrors[0]?.controlIdError).toContain("Missing_IgG");
    expect(result.rowErrors[1]?.sampleIdError).toContain("Duplicate");
    expect(result.rowErrors[2]?.sampleIdError).toBe("sample_id is required");
  });

  it("enforces lib/samplesheet.nf fail-fast rules (reserved names, uniqueness, consistency, control rules)", () => {
    const result = validateSamplesheetRows([
      {
        sample_id: "S1_L004",
        sample_name: "Name1",
        condition: "default",
        target: "H3K4me3",
        peak_mode: "narrow",
        replicate: "0",
        control_id: "S1_L004",
      },
      {
        sample_id: "S2_L004",
        sample_name: "Name1",
        condition: "CondA",
        target: "H3K4me3",
        peak_mode: "broad",
        replicate: "1",
        control_id: "S1_L004",
      },
      {
        sample_id: "S3_L004",
        sample_name: "Name3",
        condition: "CondA",
        target: "H3K27me3",
        peak_mode: "broad",
        replicate: "1",
        control_id: "",
      },
      {
        sample_id: "IgG_L004",
        sample_name: "IgG1",
        condition: "IgG_Cond",
        target: "IgG",
        peak_mode: "narrow",
        replicate: "1",
        control_id: "S1_L004",
      },
    ]);

    expect(result.rowErrors[0]?.conditionError).toContain("reserved");
    expect(result.rowErrors[0]?.replicateError).toContain(">= 1");
    expect(result.rowErrors[0]?.controlIdError).toContain("itself");
    expect(result.rowErrors[1]?.sampleNameError).toContain("Duplicate");
    expect(result.rowErrors[1]?.peakModeError).toContain("Conflicts");
    expect(result.rowErrors[1]?.controlIdError).toContain("not an IgG");
    expect(result.rowErrors[2]?.conditionError).toContain("multiple targets");
    expect(result.rowErrors[2]?.replicateError).toContain("Duplicate replicate");
    expect(result.rowErrors[3]?.peakModeError).toContain("empty");
    expect(result.rowErrors[3]?.controlIdError).toContain("empty");
  });

  it("emits non-blocking warnings for batch/lane mismatch and mixed IgG controls", () => {
    const result = validateSamplesheetRows(
      [
        {
          sample_id: "S1_L008",
          sample_name: "EV_H3K4me3",
          condition: "EV_H3K4me3",
          target: "H3K4me3",
          peak_mode: "narrow",
          replicate: "1",
          control_id: "IgG_L004",
        },
        {
          sample_id: "S2_L008",
          sample_name: "N2_H3K4me3",
          condition: "N2_H3K4me3",
          target: "H3K4me3",
          peak_mode: "narrow",
          replicate: "1",
          control_id: "",
        },
        {
          sample_id: "IgG_L004",
          sample_name: "EV_IgG",
          condition: "EV_IgG",
          target: "IgG",
          peak_mode: "",
          replicate: "1",
          control_id: "",
        },
      ],
      { useIggControl: true }
    );

    expect(result.errors).toHaveLength(0);
    expect(result.warnings.some((w) => w.includes("batch/lane mismatch"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("control-free"))).toBe(true);
  });
});

describe("validateContrasts", () => {
  const sampleRows = [
    {
      sample_id: "S1_L004",
      sample_name: "EV_1",
      condition: "EV_H3K4me3",
      target: "H3K4me3",
      peak_mode: "narrow",
      replicate: "1",
      control_id: "",
    },
    {
      sample_id: "S2_L008",
      sample_name: "N2_1",
      condition: "N2_H3K4me3",
      target: "H3K4me3",
      peak_mode: "narrow",
      replicate: "1",
      control_id: "",
    },
  ];

  it("flags unreplicated contrast as error when allowUnreplicatedDiff is false and warning when true", () => {
    const contrasts = [
      { id: "EV_vs_N2", treatment: "EV_H3K4me3", background: "N2_H3K4me3", target: "H3K4me3" },
    ];
    const strict = validateContrasts(contrasts, sampleRows, true, false);
    expect(strict.errors.some((e) => e.includes("Unreplicated contrast"))).toBe(true);
    expect(strict.warnings.some((w) => w.includes("batch/lane confounding"))).toBe(true);

    const exploratory = validateContrasts(contrasts, sampleRows, true, true);
    expect(exploratory.errors).toHaveLength(0);
    expect(exploratory.warnings.some((w) => w.includes("Exploratory unreplicated mode"))).toBe(true);
  });

  it("flags duplicate contrast IDs and self-comparisons", () => {
    const res = validateContrasts(
      [
        { id: "C1", treatment: "EV_H3K4me3", background: "EV_H3K4me3", target: "H3K4me3" },
        { id: "C1", treatment: "EV_H3K4me3", background: "N2_H3K4me3", target: "H3K4me3" },
      ],
      sampleRows,
      false,
      false
    );
    expect(res.errors.some((e) => e.includes("same condition"))).toBe(true);
    expect(res.errors.some((e) => e.includes("Duplicate contrast id"))).toBe(true);
  });
});

describe("formatters & breadcrumbs", () => {
  it("formats elapsed seconds and byte sizes", () => {
    expect(formatElapsed(65)).toBe("01:05");
    expect(formatElapsed(3661)).toBe("01:01:01");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });

  it("builds breadcrumb segments for POSIX paths", () => {
    expect(buildBreadcrumbs("/Users/dan/Project")).toEqual([
      { label: "/", path: "/" },
      { label: "Users", path: "/Users" },
      { label: "dan", path: "/Users/dan" },
      { label: "Project", path: "/Users/dan/Project" },
    ]);
  });

  it("maps BigWig directories to tool names", () => {
    expect(resolveBigwigToolName("07_homer/ucsc_bw", "UCSC")).toBe("HOMER");
    expect(resolveBigwigToolName("08_deeptools/bw", "deepTools")).toBe("deepTools");
  });

  it("parses dropped samplesheet.csv text including optional batch column", () => {
    const csv = [
      "sample_id,sample_name,condition,target,peak_mode,replicate,control_id",
      "S1,Sample_1,WT,H3K4me3,narrow,1,IgG_1",
      "IgG_1,IgG_Control,WT,IgG,,1,",
    ].join("\n");
    const rows = parseSamplesheetCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.sample_id).toBe("S1");
    expect(rows[0]?.control_id).toBe("IgG_1");
    expect(rows[0]?.batch).toBeUndefined();
    expect(rows[1]?.peak_mode).toBe("");

    const csvWithBatch = [
      "sample_id,sample_name,condition,target,peak_mode,replicate,control_id,batch",
      "S1,Sample_1,WT,H3K4me3,narrow,1,IgG_1,B1",
    ].join("\n");
    const batchRows = parseSamplesheetCsv(csvWithBatch);
    expect(batchRows).toHaveLength(1);
    expect(batchRows[0]?.batch).toBe("B1");
  });
});
