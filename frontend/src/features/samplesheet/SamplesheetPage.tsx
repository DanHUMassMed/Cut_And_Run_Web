import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Paper,
  Skeleton,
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
import { alpha } from "@mui/material/styles";
import SaveIcon from "@mui/icons-material/Save";
import AddIcon from "@mui/icons-material/Add";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import RestoreIcon from "@mui/icons-material/Restore";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import { api } from "../../api/client";
import type { SamplesheetRow } from "../../types/api";
import { PageHeader } from "../../components/common/PageHeader";

export interface SamplesheetPageProps {
  projectPath: string;
  onNotify: (message: string, severity?: "success" | "error" | "info" | "warning") => void;
  onDirtyChange?: (isDirty: boolean) => void;
}

export interface RowValidationError {
  sampleIdError?: string;
  sampleNameError?: string;
  conditionError?: string;
  targetError?: string;
  peakModeError?: string;
  replicateError?: string;
  controlIdError?: string;
}

export interface SamplesheetValidationResult {
  errors: string[];
  warnings: string[];
  rowErrors: Record<number, RowValidationError>;
}

export interface SamplesheetValidationOptions {
  useIggControl?: boolean;
}

const REQUIRED_CSV_FIELDS = [
  "sample_id",
  "sample_name",
  "condition",
  "target",
  "peak_mode",
  "replicate",
  "control_id",
] as const;

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const LANE_BATCH_RE = /_L(\d{3})(?:_|$)/;

function inferSampleBatch(row: SamplesheetRow): string | null {
  const explicit = row.batch?.trim();
  if (explicit) return explicit;
  const match = LANE_BATCH_RE.exec(row.sample_id.trim());
  return match ? `L${match[1]}` : null;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseSamplesheetCsv(csvText: string): SamplesheetRow[] {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^\uFEFF/, "").trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) return [];

  const firstCells = splitCsvLine(lines[0]);
  const lowerFirst = firstCells.map((c) => c.toLowerCase());
  const hasHeader = lowerFirst.includes("sample_id") || lowerFirst.includes("sample_name");

  const headerIndexMap: Record<(typeof REQUIRED_CSV_FIELDS)[number], number> = {
    sample_id: 0,
    sample_name: 1,
    condition: 2,
    target: 3,
    peak_mode: 4,
    replicate: 5,
    control_id: 6,
  };
  let batchIdx = -1;

  if (hasHeader) {
    for (const field of REQUIRED_CSV_FIELDS) {
      const idx = lowerFirst.indexOf(field);
      if (idx !== -1) {
        headerIndexMap[field] = idx;
      }
    }
    batchIdx = lowerFirst.indexOf("batch");
  }

  const startLine = hasHeader ? 1 : 0;
  const rows: SamplesheetRow[] = [];

  for (let i = startLine; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    if (cells.every((c) => c === "")) continue;
    const row: SamplesheetRow = {
      sample_id: cells[headerIndexMap.sample_id] ?? "",
      sample_name: cells[headerIndexMap.sample_name] ?? "",
      condition: cells[headerIndexMap.condition] ?? "",
      target: cells[headerIndexMap.target] ?? "",
      peak_mode: cells[headerIndexMap.peak_mode] ?? "",
      replicate: cells[headerIndexMap.replicate] ?? "1",
      control_id: cells[headerIndexMap.control_id] ?? "",
    };
    if (batchIdx !== -1) {
      row.batch = cells[batchIdx] ?? "";
    }
    rows.push(row);
  }

  return rows;
}

export function validateSamplesheetRows(
  rows: SamplesheetRow[],
  options: SamplesheetValidationOptions = {}
): SamplesheetValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rowErrors: Record<number, RowValidationError> = {};

  const setCellError = (index: number, field: keyof RowValidationError, message: string) => {
    const entry = rowErrors[index] ?? {};
    if (!entry[field]) {
      entry[field] = message;
    }
    rowErrors[index] = entry;
  };

  const idCounts = new Map<string, number>();
  const sampleById = new Map<string, SamplesheetRow>();

  for (const row of rows) {
    const sid = row.sample_id.trim();
    if (sid) {
      idCounts.set(sid, (idCounts.get(sid) ?? 0) + 1);
      if (!sampleById.has(sid)) {
        sampleById.set(sid, row);
      }
    }
  }

  const seenSampleIds = new Map<string, number>();
  const seenCondReplicate = new Map<string, number>();
  const seenTargetSampleName = new Map<string, number>();
  const conditionToTarget = new Map<string, { target: string; rowNum: number }>();
  const targetToPeakMode = new Map<string, { peakMode: string; rowNum: number }>();

  let nonIggCount = 0;
  let controlledNonIggCount = 0;
  let uncontrolledNonIggCount = 0;

  rows.forEach((row, index) => {
    const rowNum = index + 1;
    const sid = row.sample_id.trim();
    const sname = row.sample_name.trim();
    const condition = row.condition.trim();
    const target = row.target.trim();
    const peakModeRaw = row.peak_mode.trim();
    const peakMode = peakModeRaw.toLowerCase();
    const repStr = row.replicate.trim();
    const ctrl = row.control_id.trim();
    const isIgg = target.toLowerCase() === "igg";

    if (!isIgg && target) {
      nonIggCount += 1;
      if (ctrl) controlledNonIggCount += 1;
      else uncontrolledNonIggCount += 1;
    }

    if (!sid) {
      errors.push(`Row ${rowNum}: sample_id is required.`);
      setCellError(index, "sampleIdError", "sample_id is required");
    } else {
      if (!SAFE_ID_RE.test(sid)) {
        errors.push(
          `Row ${rowNum}: invalid sample_id "${sid}" (must start with alphanumeric and use only letters, digits, '.', '_', or '-').`
        );
        setCellError(index, "sampleIdError", "Invalid characters in sample_id");
      }
      if ((idCounts.get(sid) ?? 0) > 1) {
        setCellError(index, "sampleIdError", `Duplicate sample_id "${sid}"`);
        if (seenSampleIds.has(sid)) {
          errors.push(
            `Row ${rowNum}: duplicate sample_id "${sid}" (first seen on Row ${seenSampleIds.get(sid)}).`
          );
        } else {
          seenSampleIds.set(sid, rowNum);
        }
      } else {
        seenSampleIds.set(sid, rowNum);
      }
    }

    if (!sname) {
      errors.push(`Row ${rowNum}: sample_name is required.`);
      setCellError(index, "sampleNameError", "sample_name is required");
    } else if (/\s/.test(sname)) {
      errors.push(`Row ${rowNum} (${sid || "unnamed"}): sample_name "${sname}" must not contain whitespace.`);
      setCellError(index, "sampleNameError", "Must not contain spaces/whitespace");
    }

    if (!condition) {
      errors.push(`Row ${rowNum}: condition is required.`);
      setCellError(index, "conditionError", "condition is required");
    } else {
      if (!SAFE_ID_RE.test(condition)) {
        errors.push(`Row ${rowNum}: invalid condition "${condition}".`);
        setCellError(index, "conditionError", "Invalid characters in condition");
      }
      if (condition.toLowerCase() === "default") {
        errors.push(`Row ${rowNum}: condition "default" is reserved; use an explicit biological condition.`);
        setCellError(index, "conditionError", "'default' is reserved");
      }
    }

    if (!target) {
      errors.push(`Row ${rowNum}: target is required.`);
      setCellError(index, "targetError", "target is required");
    } else {
      if (!SAFE_ID_RE.test(target)) {
        errors.push(`Row ${rowNum}: invalid target "${target}".`);
        setCellError(index, "targetError", "Invalid characters in target");
      }
      if (target.toLowerCase() === "default") {
        errors.push(`Row ${rowNum}: target "default" is reserved; specify a target mark (e.g. H3K4me3, IgG).`);
        setCellError(index, "targetError", "'default' is reserved");
      }
    }

    if (!isIgg) {
      if (!peakModeRaw) {
        errors.push(`Row ${rowNum} (${sid || "unnamed"}): peak_mode is required for non-IgG targets.`);
        setCellError(index, "peakModeError", "Select 'narrow' or 'broad'");
      } else if (peakMode !== "narrow" && peakMode !== "broad") {
        errors.push(
          `Row ${rowNum} (${sid || "unnamed"}): invalid peak_mode "${peakModeRaw}" (must be "narrow" or "broad").`
        );
        setCellError(index, "peakModeError", "Must be 'narrow' or 'broad'");
      }
    } else if (peakModeRaw && peakMode !== "control") {
      errors.push(
        `Row ${rowNum} (${sid || "unnamed"}): IgG control row should leave peak_mode empty (found "${peakModeRaw}").`
      );
      setCellError(index, "peakModeError", "Leave empty for IgG rows");
    }

    if (!repStr) {
      errors.push(`Row ${rowNum}: replicate is required.`);
      setCellError(index, "replicateError", "replicate is required");
    } else if (!POSITIVE_INT_RE.test(repStr)) {
      errors.push(`Row ${rowNum} (${sid || "unnamed"}): replicate "${repStr}" must be a positive integer (>= 1).`);
      setCellError(index, "replicateError", "Must be integer >= 1");
    } else if (condition) {
      const condRepKey = `${condition}::${repStr}`;
      if (seenCondReplicate.has(condRepKey)) {
        errors.push(
          `Row ${rowNum}: duplicate replicate ${repStr} for condition "${condition}" (first seen on Row ${seenCondReplicate.get(condRepKey)}).`
        );
        setCellError(index, "replicateError", `Duplicate replicate ${repStr} for ${condition}`);
      } else {
        seenCondReplicate.set(condRepKey, rowNum);
      }
    }

    if (target && sname) {
      const targetNameKey = `${target}::${sname}`;
      if (seenTargetSampleName.has(targetNameKey)) {
        errors.push(
          `Row ${rowNum}: duplicate sample_name "${sname}" within target "${target}" (first seen on Row ${seenTargetSampleName.get(targetNameKey)}).`
        );
        setCellError(index, "sampleNameError", `Duplicate sample_name for target "${target}"`);
      } else {
        seenTargetSampleName.set(targetNameKey, rowNum);
      }
    }

    if (condition && target) {
      const prevTarget = conditionToTarget.get(condition);
      if (prevTarget && prevTarget.target !== target) {
        errors.push(
          `Row ${rowNum}: condition "${condition}" is assigned to multiple targets ("${prevTarget.target}" on Row ${prevTarget.rowNum} vs "${target}" on Row ${rowNum}).`
        );
        setCellError(index, "conditionError", `Maps to multiple targets (${prevTarget.target}, ${target})`);
      } else if (!prevTarget) {
        conditionToTarget.set(condition, { target, rowNum });
      }
    }

    if (!isIgg && target && (peakMode === "narrow" || peakMode === "broad")) {
      const prevMode = targetToPeakMode.get(target);
      if (prevMode && prevMode.peakMode !== peakMode) {
        errors.push(
          `Row ${rowNum}: target "${target}" has conflicting peak_mode values ("${prevMode.peakMode}" on Row ${prevMode.rowNum} vs "${peakMode}" on Row ${rowNum}).`
        );
        setCellError(index, "peakModeError", `Conflicts with "${prevMode.peakMode}" for ${target}`);
      } else if (!prevMode) {
        targetToPeakMode.set(target, { peakMode, rowNum });
      }
    }

    if (ctrl) {
      if (isIgg) {
        errors.push(
          `Row ${rowNum} (${sid || "unnamed"}): IgG control row must not specify a control_id ("${ctrl}").`
        );
        setCellError(index, "controlIdError", "IgG rows must leave control_id empty");
      } else if (sid && ctrl === sid) {
        errors.push(`Row ${rowNum} (${sid}): sample cannot reference itself as control_id.`);
        setCellError(index, "controlIdError", "Cannot reference itself");
      } else if (!sampleById.has(ctrl)) {
        errors.push(
          `Row ${rowNum} (${sid || "unnamed"}): control_id "${ctrl}" does not match any sample_id in the table.`
        );
        setCellError(index, "controlIdError", `"${ctrl}" does not match any sample_id`);
      } else {
        const ctrlRow = sampleById.get(ctrl);
        if (ctrlRow && ctrlRow.target.trim().toLowerCase() !== "igg") {
          errors.push(
            `Row ${rowNum} (${sid || "unnamed"}): control_id "${ctrl}" has target "${ctrlRow.target}", but must reference an "IgG" row.`
          );
          setCellError(index, "controlIdError", `"${ctrl}" is not an IgG control`);
        } else if (ctrlRow) {
          const sampleBatch = inferSampleBatch(row);
          const ctrlBatch = inferSampleBatch(ctrlRow);
          if (sampleBatch && ctrlBatch && sampleBatch !== ctrlBatch) {
            warnings.push(
              `Row ${rowNum} (${sid || "unnamed"}): batch/lane mismatch — sample batch "${sampleBatch}" references IgG control "${ctrl}" from batch "${ctrlBatch}".`
            );
          }
        }
      }
    }
  });

  if (rows.length > 0 && nonIggCount === 0) {
    errors.push(
      "Samplesheet contains only IgG control rows. At least one non-IgG experimental target row is required."
    );
  }

  if (options.useIggControl && controlledNonIggCount > 0 && uncontrolledNonIggCount > 0) {
    warnings.push(
      `use_igg_control is enabled, but ${uncontrolledNonIggCount} of ${nonIggCount} experimental row(s) have no control_id and will run control-free.`
    );
  }

  return { errors, warnings, rowErrors };
}

export const SamplesheetPage: React.FC<SamplesheetPageProps> = ({
  projectPath,
  onNotify,
  onDirtyChange,
}) => {
  const [rows, setRows] = useState<SamplesheetRow[]>([]);
  const [rowKeys, setRowKeys] = useState<string[]>([]);
  const [savedRows, setSavedRows] = useState<SamplesheetRow[]>([]);
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [showBatchColumn, setShowBatchColumn] = useState<boolean>(false);
  const [useIggControl, setUseIggControl] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const keyCounterRef = useRef<number>(1);
  const nextRowKey = () => {
    const k = `sample-row-${keyCounterRef.current}`;
    keyCounterRef.current += 1;
    return k;
  };

  const loadSamplesheet = async () => {
    setLoading(true);
    try {
      const [res, cfgRes] = await Promise.all([
        api.getSamplesheet(),
        api.getConfig().catch(() => null),
      ]);
      setRows(res.rows);
      setSavedRows(res.rows);
      setRowKeys(res.rows.map(() => nextRowKey()));
      setShowBatchColumn(res.rows.some((r) => r.batch !== undefined));
      setUseIggControl(Boolean(cfgRes?.config.use_igg_control));
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to load samplesheet.csv",
        "error"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSamplesheet();
  }, [projectPath]);

  const isDirty = useMemo(
    () => JSON.stringify(rows) !== JSON.stringify(savedRows),
    [rows, savedRows]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const iggSampleIds = useMemo(() => {
    return rows
      .filter(
        (r) =>
          r.target.trim().toLowerCase() === "igg" ||
          r.sample_name.toLowerCase().includes("igg") ||
          r.peak_mode === ""
      )
      .map((r) => r.sample_id.trim())
      .filter(Boolean);
  }, [rows]);

  const { errors: validationErrors, warnings: validationWarnings, rowErrors } = useMemo(
    () => validateSamplesheetRows(rows, { useIggControl }),
    [rows, useIggControl]
  );

  const indexedFilteredRows = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return rows
      .map((row, index) => ({
        row,
        index,
        rowKey: rowKeys[index] ?? `sample-fallback-${index}`,
      }))
      .filter(({ row }) => {
        if (!q) return true;
        return (
          row.sample_id.toLowerCase().includes(q) ||
          row.sample_name.toLowerCase().includes(q) ||
          row.condition.toLowerCase().includes(q) ||
          row.target.toLowerCase().includes(q) ||
          row.control_id.toLowerCase().includes(q) ||
          (row.batch ?? "").toLowerCase().includes(q)
        );
      });
  }, [rows, rowKeys, searchFilter]);

  const handleUpdateRow = (
    index: number,
    field: keyof SamplesheetRow,
    value: string
  ) => {
    setRows((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const handleAddRow = () => {
    setRowKeys((prev) => [...prev, nextRowKey()]);
    setRows((prev) => [
      ...prev,
      {
        sample_id: "",
        sample_name: "",
        condition: "",
        target: "H3K4me3",
        peak_mode: "narrow",
        replicate: "1",
        control_id: iggSampleIds[0] ?? "",
      },
    ]);
  };

  const handleDuplicateRow = (index: number) => {
    const source = rows[index];
    if (!source) return;
    const copy: SamplesheetRow = {
      ...source,
      sample_id: `${source.sample_id}_copy`,
    };
    setRowKeys((prev) => [
      ...prev.slice(0, index + 1),
      nextRowKey(),
      ...prev.slice(index + 1),
    ]);
    setRows((prev) => [
      ...prev.slice(0, index + 1),
      copy,
      ...prev.slice(index + 1),
    ]);
  };

  const handleDeleteRow = (index: number) => {
    setRowKeys((prev) => prev.filter((_, idx) => idx !== index));
    setRows((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleDiscard = () => {
    setRows(savedRows);
    setRowKeys(savedRows.map(() => nextRowKey()));
  };

  const importCsvFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseSamplesheetCsv(text);
      if (parsed.length === 0) {
        onNotify(`No sample rows found in "${file.name}".`, "warning");
        return;
      }
      setRows(parsed);
      setRowKeys(parsed.map(() => nextRowKey()));
      if (parsed.some((r) => r.batch !== undefined)) {
        setShowBatchColumn(true);
      }
      onNotify(
        `Loaded ${parsed.length} sample(s) from ${file.name}. Click "Save Samplesheet" to save.`,
        "success"
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to read dropped CSV file",
        "error"
      );
    }
  };

  const handleDropCsv = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void importCsvFile(file);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void importCsvFile(file);
    }
    e.target.value = "";
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.saveSamplesheet(rows);
      setSavedRows(rows);
      onNotify(`Saved ${res.count} row(s) to config/samplesheet.csv`, "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save samplesheet.csv",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Stack spacing={3}>
        <Skeleton variant="rounded" height={84} />
        <Skeleton variant="rounded" height={420} />
      </Stack>
    );
  }

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Samplesheet Management"
        badges={
          <>
            <Chip
              label={`${rows.length} sample${rows.length === 1 ? "" : "s"}`}
              size="small"
              color="primary"
              variant="outlined"
            />
            <Chip
              label={isDirty ? "Unsaved Changes" : "Saved"}
              color={isDirty ? "warning" : "success"}
              size="small"
              variant={isDirty ? "filled" : "outlined"}
            />
          </>
        }
        subtitle={
          <>
            Editing <code>{projectPath}/config/samplesheet.csv</code>
          </>
        }
        actions={
          <>
            <Button variant="outlined" startIcon={<AddIcon />} onClick={handleAddRow}>
              Add Sample
            </Button>
            <Button
              variant="outlined"
              color="inherit"
              startIcon={<RestoreIcon />}
              disabled={!isDirty || saving}
              onClick={handleDiscard}
            >
              Discard
            </Button>
            <Button
              variant="contained"
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving..." : "Save Samplesheet"}
            </Button>
          </>
        }
      />

      {validationErrors.length > 0 && (
        <Alert severity="error">
          <Typography variant="subtitle2" gutterBottom>
            Samplesheet Validation Errors ({validationErrors.length}) — Nextflow will fail fast
            until resolved
          </Typography>
          <List dense disablePadding>
            {validationErrors.map((e, idx) => (
              <ListItem key={idx} disableGutters sx={{ py: 0 }}>
                <ListItemText
                  primary={e}
                  primaryTypographyProps={{ variant: "caption" }}
                />
              </ListItem>
            ))}
          </List>
        </Alert>
      )}

      {validationWarnings.length > 0 && (
        <Alert severity="warning">
          <Typography variant="subtitle2" gutterBottom>
            Samplesheet Validation Notices ({validationWarnings.length})
          </Typography>
          <List dense disablePadding>
            {validationWarnings.map((w, idx) => (
              <ListItem key={idx} disableGutters sx={{ py: 0 }}>
                <ListItemText
                  primary={w}
                  primaryTypographyProps={{ variant: "caption" }}
                />
              </ListItem>
            ))}
          </List>
        </Alert>
      )}

      <Card>
        {rows.length > 0 && (
          <>
            <Box sx={{ px: 2, py: 1.5, bgcolor: "background.default" }}>
              <Stack
                direction="row"
                justifyContent="space-between"
                alignItems="center"
                flexWrap="wrap"
                gap={1.5}
              >
                <TextField
                  placeholder="Filter samples by ID, name, condition, target..."
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  sx={{ width: { xs: "100%", sm: 360 }, bgcolor: "background.paper" }}
                  slotProps={{
                    input: {
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon fontSize="small" color="action" />
                        </InputAdornment>
                      ),
                      endAdornment: searchFilter ? (
                        <InputAdornment position="end">
                          <IconButton
                            size="small"
                            aria-label="Clear sample filter"
                            onClick={() => setSearchFilter("")}
                          >
                            <CloseIcon fontSize="small" />
                          </IconButton>
                        </InputAdornment>
                      ) : undefined,
                    },
                  }}
                />
                <Stack direction="row" spacing={2} alignItems="center">
                  <FormControlLabel
                    sx={{ mr: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={showBatchColumn}
                        onChange={(e) => setShowBatchColumn(e.target.checked)}
                      />
                    }
                    label={
                      <Typography variant="caption" color="text.secondary">
                        Optional Batch Column
                      </Typography>
                    }
                  />
                  <Typography variant="caption" color="text.secondary">
                    Showing {indexedFilteredRows.length} of {rows.length} row(s)
                  </Typography>
                </Stack>
              </Stack>
            </Box>
            <Divider />
          </>
        )}

        <CardContent sx={{ p: 0 }}>
          {rows.length === 0 ? (
            <Box sx={{ p: 3 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                hidden
                onChange={handleFileInputChange}
              />
              <Paper
                variant="outlined"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOver(false);
                }}
                onDrop={handleDropCsv}
                onClick={() => fileInputRef.current?.click()}
                sx={(theme) => ({
                  py: 6,
                  px: 3,
                  textAlign: "center",
                  cursor: "pointer",
                  border: "2px dashed",
                  borderColor: isDragOver ? "primary.main" : "divider",
                  bgcolor: isDragOver
                    ? alpha(theme.palette.primary.main, 0.06)
                    : "background.default",
                  transition: "all 0.15s ease",
                  "&:hover": {
                    borderColor: "primary.main",
                    bgcolor: alpha(theme.palette.primary.main, 0.03),
                  },
                })}
              >
                <Stack spacing={1.25} alignItems="center" justifyContent="center">
                  <UploadFileOutlinedIcon
                    fontSize="large"
                    color={isDragOver ? "primary" : "action"}
                  />
                  <Typography variant="body1" sx={{ fontWeight: 600 }}>
                    No samples in <code>samplesheet.csv</code> yet
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 500 }}>
                    Drag and drop a <code>samplesheet.csv</code> file here (or click to browse), or
                    use &ldquo;+ Add Sample&rdquo; above.
                  </Typography>
                </Stack>
              </Paper>
            </Box>
          ) : (
            <TableContainer sx={{ maxHeight: "calc(100vh - 320px)", minHeight: 300 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Sample ID (BAM stem)</TableCell>
                    <TableCell>Sample Name</TableCell>
                    <TableCell>Condition</TableCell>
                    <TableCell>Target</TableCell>
                    <TableCell width={160}>Peak Mode</TableCell>
                    <TableCell width={100}>Replicate</TableCell>
                    <TableCell width={220}>Control ID (IgG)</TableCell>
                    {showBatchColumn && <TableCell width={120}>Batch</TableCell>}
                    <TableCell align="right" width={96}>
                      Actions
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {indexedFilteredRows.map(({ row, index, rowKey }) => {
                    const err = rowErrors[index];
                    return (
                      <TableRow key={rowKey} hover>
                        <TableCell>
                          <Tooltip title={err?.sampleIdError ?? ""} arrow>
                            <TextField
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.sampleIdError)}
                              value={row.sample_id}
                              onChange={(e) =>
                                handleUpdateRow(index, "sample_id", e.target.value)
                              }
                              placeholder="L9254-0001_S141_L004"
                            />
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.sampleNameError ?? ""} arrow>
                            <TextField
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.sampleNameError)}
                              value={row.sample_name}
                              onChange={(e) =>
                                handleUpdateRow(index, "sample_name", e.target.value)
                              }
                              placeholder="EV_INT_H3K4me3"
                            />
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.conditionError ?? ""} arrow>
                            <TextField
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.conditionError)}
                              value={row.condition}
                              onChange={(e) =>
                                handleUpdateRow(index, "condition", e.target.value)
                              }
                              placeholder="EV_INT_H3K4me3"
                            />
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.targetError ?? ""} arrow>
                            <TextField
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.targetError)}
                              value={row.target}
                              onChange={(e) =>
                                handleUpdateRow(index, "target", e.target.value)
                              }
                              placeholder="H3K4me3 / H3K27me3 / IgG"
                            />
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.peakModeError ?? ""} arrow>
                            <TextField
                              select
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.peakModeError)}
                              value={row.peak_mode}
                              onChange={(e) =>
                                handleUpdateRow(index, "peak_mode", e.target.value)
                              }
                            >
                              <MenuItem value="narrow">narrow</MenuItem>
                              <MenuItem value="broad">broad</MenuItem>
                              <MenuItem value="">(Control / IgG)</MenuItem>
                            </TextField>
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.replicateError ?? ""} arrow>
                            <TextField
                              variant="standard"
                              fullWidth
                              error={Boolean(err?.replicateError)}
                              value={row.replicate}
                              onChange={(e) =>
                                handleUpdateRow(index, "replicate", e.target.value)
                              }
                            />
                          </Tooltip>
                        </TableCell>
                        <TableCell>
                          <Tooltip title={err?.controlIdError ?? ""} arrow>
                            <Autocomplete
                              freeSolo
                              options={iggSampleIds}
                              value={row.control_id}
                              onInputChange={(_, newValue) =>
                                handleUpdateRow(index, "control_id", newValue)
                              }
                              renderInput={(params) => (
                                <TextField
                                  {...params}
                                  variant="standard"
                                  error={Boolean(err?.controlIdError)}
                                  placeholder="Optional IgG sample_id"
                                />
                              )}
                            />
                          </Tooltip>
                        </TableCell>
                        {showBatchColumn && (
                          <TableCell>
                            <TextField
                              variant="standard"
                              fullWidth
                              value={row.batch ?? ""}
                              onChange={(e) =>
                                handleUpdateRow(index, "batch", e.target.value)
                              }
                              placeholder="e.g. L004"
                            />
                          </TableCell>
                        )}
                        <TableCell align="right">
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Tooltip title="Duplicate row">
                              <IconButton
                                size="small"
                                aria-label={`Duplicate sample row ${index + 1}`}
                                onClick={() => handleDuplicateRow(index)}
                              >
                                <ContentCopyIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete row">
                              <IconButton
                                size="small"
                                color="error"
                                aria-label={`Delete sample row ${index + 1}`}
                                onClick={() => handleDeleteRow(index)}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>
    </Stack>
  );
};
