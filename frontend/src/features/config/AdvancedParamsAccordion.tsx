import React, { useEffect, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Autocomplete,
  Box,
  Button,
  Chip,
  Divider,
  FormControlLabel,
  Grid2 as Grid,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import UnfoldMoreIcon from "@mui/icons-material/UnfoldMore";
import UnfoldLessIcon from "@mui/icons-material/UnfoldLess";
import type { ExperimentConfig } from "../../types/api";

const HOMER_NARROW_STYLE_OPTIONS = ["factor", "histone"] as const;
const HOMER_BROAD_STYLE_OPTIONS = ["histone", "factor"] as const;

export function parseNumericInput(
  raw: string,
  fallback: number,
  allowNull = false
): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return allowNull ? null : fallback;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return allowNull ? null : fallback;
  }
  return parsed;
}

interface NumericFieldProps {
  label: string;
  value: number | null | undefined;
  fallback?: number;
  allowNull?: boolean;
  helperText?: string;
  unitAdornment?: string;
  onChange: (nextValue: number | null) => void;
}

const NumericField: React.FC<NumericFieldProps> = ({
  label,
  value,
  fallback = 0,
  allowNull = false,
  helperText,
  unitAdornment,
  onChange,
}) => {
  const [draft, setDraft] = useState<string>(value === null || value === undefined ? "" : String(value));

  useEffect(() => {
    setDraft(value === null || value === undefined ? "" : String(value));
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextRaw = e.target.value;
    setDraft(nextRaw);
    if (nextRaw.trim() === "") {
      if (allowNull) onChange(null);
      return;
    }
    const parsed = Number(nextRaw);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const committed = parseNumericInput(draft, fallback, allowNull);
    onChange(committed);
    setDraft(committed === null ? "" : String(committed));
  };

  return (
    <TextField
      label={label}
      type="number"
      fullWidth
      value={draft}
      onChange={handleChange}
      onBlur={handleBlur}
      helperText={helperText}
      slotProps={
        unitAdornment
          ? {
              input: {
                endAdornment: <InputAdornment position="end">{unitAdornment}</InputAdornment>,
              },
            }
          : undefined
      }
    />
  );
};

export interface AdvancedParamsAccordionProps {
  config: ExperimentConfig;
  onUpdateField: <K extends keyof ExperimentConfig>(key: K, value: ExperimentConfig[K]) => void;
}

export const AdvancedParamsAccordion: React.FC<AdvancedParamsAccordionProps> = ({
  config,
  onUpdateField,
}) => {
  const [peakExpanded, setPeakExpanded] = useState<boolean>(false);
  const [downstreamExpanded, setDownstreamExpanded] = useState<boolean>(false);
  const [resourcesExpanded, setResourcesExpanded] = useState<boolean>(false);

  const allExpanded = peakExpanded && downstreamExpanded && resourcesExpanded;

  const handleToggleAll = () => {
    const next = !allExpanded;
    setPeakExpanded(next);
    setDownstreamExpanded(next);
    setResourcesExpanded(next);
  };

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="subtitle2" color="text.secondary">
          Advanced Pipeline Parameters (Progressive Disclosure)
        </Typography>
        <Button
          size="small"
          color="inherit"
          startIcon={allExpanded ? <UnfoldLessIcon fontSize="small" /> : <UnfoldMoreIcon fontSize="small" />}
          onClick={handleToggleAll}
        >
          {allExpanded ? "Collapse Advanced Sections" : "Expand Advanced Sections"}
        </Button>
      </Stack>

      {/* Section 4: Peak Calling & Merging Parameters */}
      <Accordion
        expanded={peakExpanded}
        onChange={(_, isExp) => setPeakExpanded(isExp)}
        variant="outlined"
        disableGutters
        sx={{ borderRadius: 2, "&:before": { display: "none" } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 2.5, py: 0.75 }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={1.5}
            sx={{ width: "100%", pr: 1 }}
          >
            <Box>
              <Typography variant="h6">
                4. Peak Calling, Filtering &amp; Merging Parameters (MACS2, HOMER, SEACR &amp; epic2)
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Parameters dispatched per sample via <code>peak_mode</code> (&lsquo;narrow&rsquo; vs
                &lsquo;broad&rsquo;) from <code>samplesheet.csv</code>
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Chip
                label={`Caller: ${config.active_peak_caller}`}
                size="small"
                color="primary"
                variant="outlined"
              />
              <Chip
                label={`Filter: ${config.run_filter_peaks ? "ON" : "OFF"}`}
                size="small"
                variant="outlined"
              />
              <Chip
                label={`Min Overlap: ${config.min_replicate_overlap}`}
                size="small"
                variant="outlined"
              />
            </Stack>
          </Stack>
        </AccordionSummary>
        <AccordionDetails sx={{ px: 2.5, pb: 2.5, pt: 0 }}>
          <Divider sx={{ mb: 2.5 }} />
          <Stack spacing={3}>
            <Grid container spacing={2} alignItems="center">
              <Grid size={{ xs: 12, sm: 5 }}>
                <Stack spacing={0.5}>
                  <Typography variant="caption" color="text.secondary">
                    Active Peak Caller for Merging (Step d)
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    color="primary"
                    fullWidth
                    value={config.active_peak_caller}
                    onChange={(_, val: "macs2" | "homer" | "seacr" | "epic2" | null) => {
                      if (val) onUpdateField("active_peak_caller", val);
                    }}
                    aria-label="Active Peak Caller for Merging"
                  >
                    <ToggleButton value="macs2">MACS2</ToggleButton>
                    <ToggleButton value="homer">HOMER</ToggleButton>
                    <ToggleButton value="seacr">SEACR</ToggleButton>
                    <ToggleButton value="epic2">epic2</ToggleButton>
                  </ToggleButtonGroup>
                </Stack>
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Min Replicate Overlap (min_replicate_overlap)"
                  value={config.min_replicate_overlap}
                  fallback={1}
                  onChange={(v) => onUpdateField("min_replicate_overlap", v ?? 1)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <TextField
                  select
                  label="MACS2 Control Scaling (macs2_scale_to)"
                  fullWidth
                  value={config.macs2_scale_to ?? ""}
                  onChange={(e) =>
                    onUpdateField(
                      "macs2_scale_to",
                      (e.target.value || null) as "small" | "large" | null
                    )
                  }
                >
                  <MenuItem value="">null (Default MACS2 behavior)</MenuItem>
                  <MenuItem value="small">small</MenuItem>
                  <MenuItem value="large">large</MenuItem>
                </TextField>
              </Grid>
            </Grid>

            <Divider />
            <Typography variant="subtitle2" color="primary">
              Peak Filtering (Step c — chrM &amp; Blacklist)
            </Typography>
            <Grid container spacing={2} alignItems="flex-start">
              <Grid size={{ xs: 12, sm: 4 }}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={config.filter_chrm}
                      onChange={(e) => onUpdateField("filter_chrm", e.target.checked)}
                    />
                  }
                  label="Filter Mitochondrial Peaks (filter_chrm)"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 8 }}>
                <TextField
                  label="Blacklist BED Path (blacklist_bed)"
                  fullWidth
                  value={config.blacklist_bed ?? ""}
                  placeholder="Leave blank to set null (skip blacklist intersection)"
                  onChange={(e) =>
                    onUpdateField(
                      "blacklist_bed",
                      e.target.value.trim() === "" ? null : e.target.value
                    )
                  }
                  helperText="Blank sets null (skip blacklist). Default: ${projectDir}/assets/ce11-blacklist.v2.bed"
                />
              </Grid>
            </Grid>

            <Divider />
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={1}
            >
              <Typography variant="subtitle2" color="primary">
                MACS2 Settings
              </Typography>
              <Link
                href="https://pypi.org/project/MACS2/"
                target="_blank"
                rel="noopener noreferrer"
                variant="caption"
                underline="hover"
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                aria-label="MACS2 parameter documentation (opens in a new tab)"
              >
                MACS2 Parameter Help
                <OpenInNewIcon sx={{ fontSize: 14 }} />
              </Link>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  label="Genome Size (macs2_gsize)"
                  fullWidth
                  value={config.macs2_gsize}
                  onChange={(e) => onUpdateField("macs2_gsize", e.target.value)}
                  helperText="ce, mm, hs, dm, or numeric"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  select
                  label="Format (macs2_format)"
                  fullWidth
                  value={config.macs2_format}
                  onChange={(e) =>
                    onUpdateField("macs2_format", e.target.value as "BAMPE" | "BAM" | "BED")
                  }
                >
                  <MenuItem value="BAMPE">BAMPE (Paired-End)</MenuItem>
                  <MenuItem value="BAM">BAM (Single-End)</MenuItem>
                  <MenuItem value="BED">BED</MenuItem>
                </TextField>
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Extension Size (macs2_extsize)"
                  value={config.macs2_extsize}
                  fallback={147}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("macs2_extsize", v ?? 147)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={config.macs2_nomodel}
                      onChange={(e) => onUpdateField("macs2_nomodel", e.target.checked)}
                    />
                  }
                  label="macs2_nomodel"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow p-value (macs2_narrow_pvalue)"
                  value={config.macs2_narrow_pvalue}
                  allowNull
                  helperText="Blank uses q-value fallback"
                  onChange={(v) => onUpdateField("macs2_narrow_pvalue", v)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow q-value (macs2_narrow_qvalue)"
                  value={config.macs2_narrow_qvalue}
                  fallback={0.01}
                  onChange={(v) => onUpdateField("macs2_narrow_qvalue", v ?? 0.01)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Seed q-value (macs2_broad_qvalue)"
                  value={config.macs2_broad_qvalue}
                  fallback={0.01}
                  onChange={(v) => onUpdateField("macs2_broad_qvalue", v ?? 0.01)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Cutoff (macs2_broad_cutoff)"
                  value={config.macs2_broad_cutoff}
                  fallback={0.05}
                  onChange={(v) => onUpdateField("macs2_broad_cutoff", v ?? 0.05)}
                />
              </Grid>
            </Grid>

            <Divider />
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={1}
            >
              <Typography variant="subtitle2" color="primary">
                HOMER findPeaks &amp; annotatePeaks Settings
              </Typography>
              <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap">
                <Link
                  href="http://homer.ucsd.edu/homer/ngs/peaks.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="caption"
                  underline="hover"
                  sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                  aria-label="HOMER findPeaks documentation (opens in a new tab)"
                >
                  HOMER findPeaks Help
                  <OpenInNewIcon sx={{ fontSize: 14 }} />
                </Link>
                <Link
                  href="http://homer.ucsd.edu/homer/ngs/annotation.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="caption"
                  underline="hover"
                  sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                  aria-label="HOMER annotatePeaks documentation (opens in a new tab)"
                >
                  HOMER annotatePeaks Help
                  <OpenInNewIcon sx={{ fontSize: 14 }} />
                </Link>
              </Stack>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <Autocomplete
                  freeSolo
                  forcePopupIcon
                  disableClearable
                  options={HOMER_NARROW_STYLE_OPTIONS}
                  value={config.homer_narrow_style}
                  inputValue={config.homer_narrow_style}
                  onChange={(_, newValue) => {
                    onUpdateField("homer_narrow_style", newValue);
                  }}
                  onInputChange={(_, newInputValue) => {
                    onUpdateField("homer_narrow_style", newInputValue);
                  }}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Narrow Style (homer_narrow_style)"
                      fullWidth
                    />
                  )}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Fold -F (homer_narrow_fold)"
                  value={config.homer_narrow_fold}
                  fallback={2.0}
                  onChange={(v) => onUpdateField("homer_narrow_fold", v ?? 2.0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Local Fold -L (homer_narrow_local_fold)"
                  value={config.homer_narrow_local_fold}
                  allowNull
                  onChange={(v) => onUpdateField("homer_narrow_local_fold", v)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  label="annotatePeaks Size (annotatepeaks_size)"
                  fullWidth
                  value={config.annotatepeaks_size}
                  onChange={(e) => onUpdateField("annotatepeaks_size", e.target.value)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <Autocomplete
                  freeSolo
                  forcePopupIcon
                  disableClearable
                  options={HOMER_BROAD_STYLE_OPTIONS}
                  value={config.homer_broad_style}
                  inputValue={config.homer_broad_style}
                  onChange={(_, newValue) => {
                    onUpdateField("homer_broad_style", newValue);
                  }}
                  onInputChange={(_, newInputValue) => {
                    onUpdateField("homer_broad_style", newInputValue);
                  }}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Broad Style (homer_broad_style)"
                      fullWidth
                    />
                  )}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Fold -F (homer_broad_fold)"
                  value={config.homer_broad_fold}
                  fallback={3.0}
                  onChange={(v) => onUpdateField("homer_broad_fold", v ?? 3.0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Local Fold -L (homer_broad_local_fold)"
                  value={config.homer_broad_local_fold}
                  fallback={1.5}
                  allowNull
                  onChange={(v) => onUpdateField("homer_broad_local_fold", v)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Min Dist -minDist (homer_broad_min_dist)"
                  value={config.homer_broad_min_dist}
                  allowNull
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("homer_broad_min_dist", v)}
                />
              </Grid>
            </Grid>

            <Divider />
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={1}
            >
              <Typography variant="subtitle2" color="primary">
                SEACR Settings
              </Typography>
              <Link
                href="https://github.com/FredHutch/SEACR"
                target="_blank"
                rel="noopener noreferrer"
                variant="caption"
                underline="hover"
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                aria-label="SEACR parameter documentation (opens in a new tab)"
              >
                SEACR Parameter Help
                <OpenInNewIcon sx={{ fontSize: 14 }} />
              </Link>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Threshold (seacr_threshold)"
                  value={config.seacr_threshold}
                  fallback={0.01}
                  helperText="Top-fraction threshold when running control-free"
                  onChange={(v) => onUpdateField("seacr_threshold", v ?? 0.01)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  select
                  label="Normalization (seacr_norm)"
                  fullWidth
                  value={config.seacr_norm}
                  helperText="Forced to 'non' without IgG control"
                  onChange={(e) =>
                    onUpdateField("seacr_norm", e.target.value as "norm" | "non")
                  }
                >
                  <MenuItem value="norm">norm</MenuItem>
                  <MenuItem value="non">non</MenuItem>
                </TextField>
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  select
                  label="Narrow Mode (seacr_narrow_mode)"
                  fullWidth
                  value={config.seacr_narrow_mode}
                  onChange={(e) =>
                    onUpdateField(
                      "seacr_narrow_mode",
                      e.target.value as "stringent" | "relaxed"
                    )
                  }
                >
                  <MenuItem value="stringent">stringent</MenuItem>
                  <MenuItem value="relaxed">relaxed</MenuItem>
                </TextField>
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  select
                  label="Broad Mode (seacr_broad_mode)"
                  fullWidth
                  value={config.seacr_broad_mode}
                  onChange={(e) =>
                    onUpdateField(
                      "seacr_broad_mode",
                      e.target.value as "stringent" | "relaxed"
                    )
                  }
                >
                  <MenuItem value="relaxed">relaxed</MenuItem>
                  <MenuItem value="stringent">stringent</MenuItem>
                </TextField>
              </Grid>
            </Grid>

            <Divider />
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={1}
            >
              <Typography variant="subtitle2" color="primary">
                epic2 Settings
              </Typography>
              <Link
                href="https://github.com/biocore-ntnu/epic2"
                target="_blank"
                rel="noopener noreferrer"
                variant="caption"
                underline="hover"
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                aria-label="epic2 parameter documentation (opens in a new tab)"
              >
                epic2 Parameter Help
                <OpenInNewIcon sx={{ fontSize: 14 }} />
              </Link>
            </Stack>
            <Grid container spacing={2} alignItems="flex-start">
              <Grid size={{ xs: 12, sm: 4 }}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={config.epic2_guess_bampe}
                      onChange={(e) => onUpdateField("epic2_guess_bampe", e.target.checked)}
                    />
                  }
                  label="Infer BAMPE Fragments (epic2_guess_bampe)"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Effective Genome Fraction (epic2_effective_genome_fraction)"
                  value={config.epic2_effective_genome_fraction}
                  fallback={0.95}
                  helperText="Uniquely mappable genome fraction (~0.95 for ce11)"
                  onChange={(v) => onUpdateField("epic2_effective_genome_fraction", v ?? 0.95)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="FDR Cutoff (epic2_fdr)"
                  value={config.epic2_fdr}
                  fallback={0.05}
                  onChange={(v) => onUpdateField("epic2_fdr", v ?? 0.05)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Bin Size (epic2_narrow_bin_size)"
                  value={config.epic2_narrow_bin_size}
                  fallback={200}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("epic2_narrow_bin_size", v ?? 200)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Gaps Allowed (epic2_narrow_gaps_allowed)"
                  value={config.epic2_narrow_gaps_allowed}
                  fallback={1}
                  onChange={(v) => onUpdateField("epic2_narrow_gaps_allowed", v ?? 1)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Bin Size (epic2_broad_bin_size)"
                  value={config.epic2_broad_bin_size}
                  fallback={1000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("epic2_broad_bin_size", v ?? 1000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Broad Gaps Allowed (epic2_broad_gaps_allowed)"
                  value={config.epic2_broad_gaps_allowed}
                  fallback={3}
                  onChange={(v) => onUpdateField("epic2_broad_gaps_allowed", v ?? 3)}
                />
              </Grid>
            </Grid>
          </Stack>
        </AccordionDetails>
      </Accordion>

      {/* Section 5: Downstream Plots & Motif Discovery */}
      <Accordion
        expanded={downstreamExpanded}
        onChange={(_, isExp) => setDownstreamExpanded(isExp)}
        variant="outlined"
        disableGutters
        sx={{ borderRadius: 2, "&:before": { display: "none" } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 2.5, py: 0.75 }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={1.5}
            sx={{ width: "100%", pr: 1 }}
          >
            <Box>
              <Typography variant="h6">
                5. Downstream Plots, Gene Metaplots, Motifs &amp; QC
              </Typography>
              <Typography variant="caption" color="text.secondary">
                deepTools peak &amp; gene heatmaps, HOMER/MEME motifs, volcano thresholds, and QC
                metrics
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Chip
                label={`Window: -${config.metapeak_upstream}/+${config.metapeak_downstream}bp`}
                size="small"
                color="primary"
                variant="outlined"
              />
              <Chip
                label={`Colormap: ${config.heatmap_colormap}`}
                size="small"
                variant="outlined"
              />
              <Chip
                label={`QC Cor: ${config.qc_cor_method}`}
                size="small"
                variant="outlined"
              />
            </Stack>
          </Stack>
        </AccordionSummary>
        <AccordionDetails sx={{ px: 2.5, pb: 2.5, pt: 0 }}>
          <Divider sx={{ mb: 2.5 }} />
          <Stack spacing={3}>
            <Typography variant="subtitle2" color="primary">
              deepTools Peak Metaplots (Step g — Narrow Reference-Point &amp; Broad Scale-Regions)
            </Typography>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Upstream (metapeak_upstream)"
                  value={config.metapeak_upstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("metapeak_upstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Narrow Downstream (metapeak_downstream)"
                  value={config.metapeak_downstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("metapeak_downstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 2 }}>
                <TextField
                  label="Reference Point"
                  fullWidth
                  value={config.metapeak_reference_point}
                  onChange={(e) => onUpdateField("metapeak_reference_point", e.target.value)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 2 }}>
                <TextField
                  label="Colormap"
                  fullWidth
                  value={config.heatmap_colormap}
                  onChange={(e) => onUpdateField("heatmap_colormap", e.target.value)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 2 }}>
                <TextField
                  label="Interpolation"
                  fullWidth
                  value={config.heatmap_interpolation}
                  onChange={(e) => onUpdateField("heatmap_interpolation", e.target.value)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Broad Upstream (metapeak_broad_upstream)"
                  value={config.metapeak_broad_upstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("metapeak_broad_upstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Broad Downstream (metapeak_broad_downstream)"
                  value={config.metapeak_broad_downstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("metapeak_broad_downstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Broad Body Length (metapeak_broad_body_length)"
                  value={config.metapeak_broad_body_length}
                  fallback={3000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("metapeak_broad_body_length", v ?? 3000)}
                />
              </Grid>
            </Grid>

            <Divider />
            <Typography variant="subtitle2" color="primary">
              deepTools Gene-Level Metaplots (Step g-2 — TSS &amp; Gene-Body)
            </Typography>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12 }}>
                <TextField
                  label="Gene Annotation BED (gene_bed)"
                  fullWidth
                  value={config.gene_bed ?? ""}
                  placeholder="Leave blank to auto-derive from HOMER <genome>.rna"
                  onChange={(e) =>
                    onUpdateField("gene_bed", e.target.value.trim() === "" ? null : e.target.value)
                  }
                  helperText="Leave blank (null) to auto-derive gene BED from HOMER <genome>.rna"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="TSS Upstream (gene_tss_upstream)"
                  value={config.gene_tss_upstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("gene_tss_upstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="TSS Downstream (gene_tss_downstream)"
                  value={config.gene_tss_downstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("gene_tss_downstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Gene Body Length (gene_body_length)"
                  value={config.gene_body_length}
                  fallback={3000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("gene_body_length", v ?? 3000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <NumericField
                  label="Gene Body Upstream (gene_body_upstream)"
                  value={config.gene_body_upstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("gene_body_upstream", v ?? 2000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <NumericField
                  label="Gene Body Downstream (gene_body_downstream)"
                  value={config.gene_body_downstream}
                  fallback={2000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("gene_body_downstream", v ?? 2000)}
                />
              </Grid>
            </Grid>

            <Divider />
            <Typography variant="subtitle2" color="primary">
              Motif Discovery (Step h — HOMER &amp; MEME STREME)
            </Typography>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  label="HOMER Motif Size"
                  fullWidth
                  value={config.homer_motif_size}
                  onChange={(e) => onUpdateField("homer_motif_size", e.target.value)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="MEME Slop Left"
                  value={config.meme_slop_left}
                  fallback={0}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("meme_slop_left", v ?? 0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="MEME Slop Right"
                  value={config.meme_slop_right}
                  fallback={0}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("meme_slop_right", v ?? 0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="STREME Max Motifs"
                  value={config.meme_streme_nmotifs}
                  fallback={20}
                  onChange={(v) => onUpdateField("meme_streme_nmotifs", v ?? 20)}
                />
              </Grid>
            </Grid>

            <Divider />
            <Typography variant="subtitle2" color="primary">
              Summary Plots &amp; deepTools QC (Step i)
            </Typography>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Volcano FDR Threshold"
                  value={config.volcano_fdr_threshold}
                  fallback={0.05}
                  onChange={(v) => onUpdateField("volcano_fdr_threshold", v ?? 0.05)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Volcano Log2FC Threshold"
                  value={config.volcano_log2fc_threshold}
                  fallback={1.0}
                  onChange={(v) => onUpdateField("volcano_log2fc_threshold", v ?? 1.0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <NumericField
                  label="Volcano Top N Labels"
                  value={config.volcano_top_n_labels}
                  fallback={0}
                  onChange={(v) => onUpdateField("volcano_top_n_labels", v ?? 0)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="QC Bin Size (qc_bin_size)"
                  value={config.qc_bin_size}
                  fallback={5000}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("qc_bin_size", v ?? 5000)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField
                  select
                  label="Correlation Method (qc_cor_method)"
                  fullWidth
                  value={config.qc_cor_method}
                  onChange={(e) =>
                    onUpdateField("qc_cor_method", e.target.value as "spearman" | "pearson")
                  }
                >
                  <MenuItem value="spearman">spearman</MenuItem>
                  <MenuItem value="pearson">pearson</MenuItem>
                </TextField>
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Fingerprint Bin Size (fingerprint_bin_size)"
                  value={config.fingerprint_bin_size}
                  fallback={500}
                  unitAdornment="bp"
                  onChange={(v) => onUpdateField("fingerprint_bin_size", v ?? 500)}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <NumericField
                  label="Fingerprint Samples (fingerprint_num_samples)"
                  value={config.fingerprint_num_samples}
                  fallback={500000}
                  onChange={(v) => onUpdateField("fingerprint_num_samples", v ?? 500000)}
                />
              </Grid>
            </Grid>
          </Stack>
        </AccordionDetails>
      </Accordion>

      {/* Section 6: Process Resource Limits */}
      <Accordion
        expanded={resourcesExpanded}
        onChange={(_, isExp) => setResourcesExpanded(isExp)}
        variant="outlined"
        disableGutters
        sx={{ borderRadius: 2, "&:before": { display: "none" } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 2.5, py: 0.75 }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={1.5}
            sx={{ width: "100%", pr: 1 }}
          >
            <Box>
              <Typography variant="h6">6. Process Resource Limits</Typography>
              <Typography variant="caption" color="text.secondary">
                Nextflow per-process CPU, memory, and walltime upper bounds (
                <code>process.resourceLimits</code>)
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Chip
                label={`CPUs: ${config.resource_cpus}`}
                size="small"
                color="primary"
                variant="outlined"
              />
              <Chip
                label={`Memory: ${config.resource_memory}`}
                size="small"
                variant="outlined"
              />
              <Chip
                label={`Walltime: ${config.resource_time}`}
                size="small"
                variant="outlined"
              />
            </Stack>
          </Stack>
        </AccordionSummary>
        <AccordionDetails sx={{ px: 2.5, pb: 2.5, pt: 0 }}>
          <Divider sx={{ mb: 2.5 }} />
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <NumericField
                label="Max CPUs (resourceLimits.cpus)"
                value={config.resource_cpus}
                fallback={8}
                onChange={(v) => onUpdateField("resource_cpus", v ?? 8)}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField
                label="Max Memory (resourceLimits.memory)"
                fullWidth
                value={config.resource_memory}
                onChange={(e) => onUpdateField("resource_memory", e.target.value)}
                helperText="e.g. 128.GB, 32.GB"
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField
                label="Max Walltime (resourceLimits.time)"
                fullWidth
                value={config.resource_time}
                onChange={(e) => onUpdateField("resource_time", e.target.value)}
                helperText="e.g. 72.h, 24.h"
              />
            </Grid>
          </Grid>
        </AccordionDetails>
      </Accordion>
    </Stack>
  );
};
