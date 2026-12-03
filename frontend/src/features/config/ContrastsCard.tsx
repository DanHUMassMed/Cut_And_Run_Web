import React, { useMemo } from "react";
import {
  Alert,
  Autocomplete,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Divider,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import type { ContrastItem, SamplesheetRow } from "../../types/api";

export interface KeyedContrastItem extends ContrastItem {
  _rowKey: string;
}

export interface ContrastValidationResult {
  errors: string[];
  warnings: string[];
}

const SAFE_CONTRAST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LANE_BATCH_RE = /_L(\d{3})(?:_|$)/;

function inferRowBatch(row: SamplesheetRow): string | null {
  const explicit = row.batch?.trim();
  if (explicit) return explicit;
  const match = LANE_BATCH_RE.exec(row.sample_id?.trim() ?? "");
  return match ? `L${match[1]}` : null;
}

export function validateContrasts(
  contrasts: ContrastItem[],
  samples: SamplesheetRow[],
  diffPeaksEnabled: boolean,
  allowUnreplicatedDiff: boolean
): ContrastValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (contrasts.length === 0) {
    return { errors, warnings };
  }

  const condRepCounts = new Map<string, number>();
  const condToTarget = new Map<string, string>();
  const condBatches = new Map<string, Set<string>>();
  const validTargets = new Set<string>();

  for (const row of samples) {
    const cond = row.condition?.trim();
    const target = row.target?.trim();
    if (!cond) continue;
    condRepCounts.set(cond, (condRepCounts.get(cond) ?? 0) + 1);
    if (target) {
      if (!condToTarget.has(cond)) condToTarget.set(cond, target);
      if (target.toLowerCase() !== "igg") validTargets.add(target);
    }
    const batch = inferRowBatch(row);
    if (batch) {
      const set = condBatches.get(cond) ?? new Set<string>();
      set.add(batch);
      condBatches.set(cond, set);
    }
  }

  const hasSamplesheet = samples.length > 0;
  const seenIds = new Map<string, number>();

  contrasts.forEach((c, idx) => {
    const label = c.id.trim() || `Contrast #${idx + 1}`;
    const cid = c.id.trim();
    const treatment = c.treatment.trim();
    const background = c.background.trim();
    const target = c.target.trim();

    if (!cid || !treatment || !background || !target) {
      errors.push(`[${label}] Missing required field(s): id, treatment, background, and target are required.`);
      return;
    }

    if (!SAFE_CONTRAST_ID_RE.test(cid)) {
      errors.push(
        `[${label}] Invalid id '${cid}'. Must start with alphanumeric and contain only letters, digits, '.', '_', or '-'.`
      );
    }

    if (seenIds.has(cid)) {
      errors.push(`[${label}] Duplicate contrast id '${cid}' (first defined at Contrast #${seenIds.get(cid)}).`);
    } else {
      seenIds.set(cid, idx + 1);
    }

    if (treatment === background) {
      errors.push(`[${label}] Treatment and background cannot be the same condition ('${treatment}').`);
    }

    if (hasSamplesheet) {
      if (!validTargets.has(target)) {
        errors.push(`[${label}] Target '${target}' not found among non-IgG targets in samplesheet.csv.`);
      }
      if (!condRepCounts.has(treatment)) {
        errors.push(`[${label}] Treatment condition '${treatment}' not found in samplesheet.csv.`);
      } else if (condToTarget.get(treatment) !== target) {
        errors.push(
          `[${label}] Treatment '${treatment}' has target '${condToTarget.get(treatment)}', not '${target}'.`
        );
      }

      if (!condRepCounts.has(background)) {
        errors.push(`[${label}] Background condition '${background}' not found in samplesheet.csv.`);
      } else {
        const bgTarget = condToTarget.get(background) ?? "";
        if (bgTarget !== target && bgTarget.toLowerCase() !== "igg") {
          errors.push(
            `[${label}] Background '${background}' has target '${bgTarget}', not '${target}' (or IgG).`
          );
        }
      }

      if (condRepCounts.has(treatment) && condRepCounts.has(background)) {
        const treatN = condRepCounts.get(treatment) ?? 0;
        const bgN = condRepCounts.get(background) ?? 0;
        if (diffPeaksEnabled && (treatN < 2 || bgN < 2)) {
          if (!allowUnreplicatedDiff) {
            errors.push(
              `[${label}] Unreplicated contrast (${treatment} n=${treatN} vs ${background} n=${bgN}). Nextflow fails fast when n < 2 unless replicates are added, Step f is disabled, or allow_unreplicated_diff is enabled.`
            );
          } else {
            warnings.push(
              `[${label}] Exploratory unreplicated mode (${treatment} n=${treatN} vs ${background} n=${bgN}): fold-change only; p-values/FDR are exploratory.`
            );
          }
        }

        const treatBatches = condBatches.get(treatment);
        const bgBatches = condBatches.get(background);
        if (treatBatches && bgBatches && treatBatches.size > 0 && bgBatches.size > 0) {
          const overlaps = Array.from(treatBatches).some((b) => bgBatches.has(b));
          if (!overlaps) {
            warnings.push(
              `[${label}] Potential batch/lane confounding: '${treatment}' (${Array.from(treatBatches).sort().join(", ")}) and '${background}' (${Array.from(bgBatches).sort().join(", ")}) share no overlapping batches/lanes.`
            );
          }
        }
      }
    }
  });

  return { errors, warnings };
}

export interface ContrastsCardProps {
  contrasts: KeyedContrastItem[];
  diffPeaksEnabled: boolean;
  allowUnreplicatedDiff: boolean;
  samples: SamplesheetRow[];
  conditionOptions: string[];
  targetOptions: string[];
  onToggleAllowUnreplicatedDiff: (enabled: boolean) => void;
  onAddContrast: () => void;
  onUpdateContrast: (idx: number, field: keyof ContrastItem, value: string) => void;
  onRemoveContrast: (idx: number) => void;
}

export const ContrastsCard: React.FC<ContrastsCardProps> = ({
  contrasts,
  diffPeaksEnabled,
  allowUnreplicatedDiff,
  samples,
  conditionOptions,
  targetOptions,
  onToggleAllowUnreplicatedDiff,
  onAddContrast,
  onUpdateContrast,
  onRemoveContrast,
}) => {
  const validation = useMemo(
    () => validateContrasts(contrasts, samples, diffPeaksEnabled, allowUnreplicatedDiff),
    [contrasts, samples, diffPeaksEnabled, allowUnreplicatedDiff]
  );

  return (
    <Card>
      <CardHeader
        title={
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
            <Typography variant="h6">
              3. Differential Peak Contrasts (params.diff_contrasts)
            </Typography>
            <Chip
              label={`${contrasts.length} contrast${contrasts.length === 1 ? "" : "s"}`}
              size="small"
              color="primary"
              variant="outlined"
            />
          </Stack>
        }
        subheader="Define treatment vs. background comparisons for HOMER getDifferentialPeaksReplicates"
        action={
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
            <FormControlLabel
              sx={{ mr: 0 }}
              control={
                <Switch
                  size="small"
                  checked={allowUnreplicatedDiff}
                  onChange={(e) => onToggleAllowUnreplicatedDiff(e.target.checked)}
                />
              }
              label={
                <Typography variant="caption" color="text.secondary">
                  Allow unreplicated contrasts (n &lt; 2; exploratory fold-change only)
                </Typography>
              }
            />
            <Button
              variant="outlined"
              size="small"
              startIcon={<AddIcon />}
              onClick={onAddContrast}
            >
              Add Contrast
            </Button>
          </Stack>
        }
      />
      <Divider />
      <CardContent>
        <Stack spacing={2}>
          {!diffPeaksEnabled && (
            <Alert severity="info">
              <strong>HOMER Differential Peaks (Step f)</strong> is currently disabled in Step
              Toggles above. Contrasts below will be saved to <code>experiment.config</code> but
              skipped during execution until Step f is enabled.
            </Alert>
          )}

          {validation.errors.length > 0 && (
            <Alert severity="error">
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Differential contrast errors ({validation.errors.length})
              </Typography>
              <Stack component="ul" spacing={0.25} sx={{ m: 0, pl: 2.5 }}>
                {validation.errors.map((msg, i) => (
                  <Typography key={i} component="li" variant="body2">
                    {msg}
                  </Typography>
                ))}
              </Stack>
            </Alert>
          )}

          {validation.warnings.length > 0 && (
            <Alert severity="warning">
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Differential contrast notices ({validation.warnings.length})
              </Typography>
              <Stack component="ul" spacing={0.25} sx={{ m: 0, pl: 2.5 }}>
                {validation.warnings.map((msg, i) => (
                  <Typography key={i} component="li" variant="body2">
                    {msg}
                  </Typography>
                ))}
              </Stack>
            </Alert>
          )}

          {contrasts.length === 0 ? (
            <Alert severity="info">
              No differential contrasts configured. Click &ldquo;Add Contrast&rdquo; to add a
              treatment vs. background comparison.
            </Alert>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Contrast ID</TableCell>
                    <TableCell>Treatment Condition</TableCell>
                    <TableCell>Background Condition</TableCell>
                    <TableCell>Target Antibody/Mark</TableCell>
                    <TableCell align="right" width={72}>
                      Remove
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {contrasts.map((c, idx) => (
                    <TableRow key={c._rowKey} hover>
                      <TableCell sx={{ minWidth: 200 }}>
                        <TextField
                          fullWidth
                          value={c.id}
                          onChange={(e) => onUpdateContrast(idx, "id", e.target.value)}
                          placeholder="EV_INT_vs_N2_H3K4me3"
                        />
                      </TableCell>
                      <TableCell sx={{ minWidth: 200 }}>
                        <Autocomplete
                          freeSolo
                          options={conditionOptions}
                          value={c.treatment}
                          onInputChange={(_, newValue) =>
                            onUpdateContrast(idx, "treatment", newValue)
                          }
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              placeholder="EV_INT_H3K4me3"
                            />
                          )}
                        />
                      </TableCell>
                      <TableCell sx={{ minWidth: 200 }}>
                        <Autocomplete
                          freeSolo
                          options={conditionOptions}
                          value={c.background}
                          onInputChange={(_, newValue) =>
                            onUpdateContrast(idx, "background", newValue)
                          }
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              placeholder="N2_H3K4me3"
                            />
                          )}
                        />
                      </TableCell>
                      <TableCell sx={{ minWidth: 160 }}>
                        <Autocomplete
                          freeSolo
                          options={targetOptions}
                          value={c.target}
                          onInputChange={(_, newValue) =>
                            onUpdateContrast(idx, "target", newValue)
                          }
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              placeholder="H3K4me3"
                            />
                          )}
                        />
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip title="Remove contrast">
                          <IconButton
                            size="small"
                            color="error"
                            aria-label={`Remove contrast ${c.id || idx + 1}`}
                            onClick={() => onRemoveContrast(idx)}
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
};
