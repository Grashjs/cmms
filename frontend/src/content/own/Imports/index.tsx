import { Helmet } from 'react-helmet-async';
import useAuth from 'src/hooks/useAuth';
import { useTranslation } from 'react-i18next';
import { PermissionEntity } from 'src/models/owns/role';
import DownloadTwoToneIcon from '@mui/icons-material/DownloadTwoTone';
import {
  Alert,
  Box,
  Button,
  Card,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Select,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Typography
} from '@mui/material';
import PermissionErrorMessage from '../components/PermissionErrorMessage';
import { useContext, useEffect, useState } from 'react';
import FileUpload from '../components/FileUpload';
import { TitleContext } from 'src/contexts/TitleContext';
import { read, utils, WorkSheet } from 'xlsx';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import Spreadsheet from 'react-spreadsheet';
import { CustomSnackBarContext } from '../../../contexts/CustomSnackBarContext';
import { getOwnHeadersConfig } from 'src/utils/states';
import InfoTwoToneIcon from '@mui/icons-material/InfoTwoTone';
import { closestMatch, distance } from 'closest-match';
import {
  ImportDTO,
  ImportKeys,
  ImportResponse
} from '../../../models/owns/imports';
import { PlanFeature } from '../../../models/owns/subscriptionPlan';
import FeatureErrorMessage from '../components/FeatureErrorMessage';
import api from '../../../utils/api';
import i18n from 'i18next';
import downloadFile from 'downloadjs';
import useImport, { EntityType, ImportFailure } from 'src/hooks/useImport';
import { CustomField, CustomFieldType } from 'src/models/owns/customField';
import {
  customFieldEntity,
  customFieldKey,
  normalizeCustomField
} from './customFields';
import { parseImportNumericColumn, parseImportTextColumn } from './columnTypes';
import { getImportLocale } from './localeValues';

/**
 * Decodes CSV bytes explicitly so accents and ñ are not garbled.
 * Tries UTF-8 first (TextDecoder strips the BOM if present) and falls
 * back to Windows-1252 for files saved by Excel as plain "CSV".
 */
const decodeCsv = (data: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
};

interface OwnProps {}

export interface OwnHeader {
  label: string;
  keyName: ImportKeys;
  required?: boolean;
  formatter?: (value: any) => any;
}

type TargetColumn =
  | OwnHeader
  | {
      label: string;
      keyName: ReturnType<typeof customFieldKey>;
      field: CustomField;
    };
type SourceColumn = { letter: string; label: string };
type SpreadsheetRow = Record<string, any> & { __rowNum__: number };
type Mapping = Record<string, TargetColumn['keyName']>;
type ReviewIssue = {
  row?: number;
  field?: TargetColumn['keyName'];
  column?: string;
  message: string;
};
const issuesPerPage = 50;
const typeMessages = {
  date: 'import_type_date',
  int: 'import_type_integer',
  long: 'import_type_integer',
  number: 'import_type_number'
};

const Import = ({}: OwnProps) => {
  const { hasViewPermission, hasFeature } = useAuth();
  const { t }: { t: any } = useTranslation();
  const { importEntity: importEntityHook, loadingImport } = useImport();
  const entityFromUrl = window.location.href.substring(
    window.location.href.lastIndexOf('/') + 1
  );
  const [entity, setEntity] = useState<EntityType>(entityFromUrl as EntityType);
  const [openModal, setOpenModal] = useState<boolean>(false);
  const { setTitle } = useContext(TitleContext);
  const [userHeaders, setUserHeaders] = useState<SourceColumn[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState('');
  const [mappingError, setMappingError] = useState('');
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const [jsonData, setJsonData] = useState<SpreadsheetRow[]>([]);
  const [sourceSheet, setSourceSheet] = useState<{
    sheet: WorkSheet;
    date1904: boolean;
    sheetName?: string;
  }>();
  const [fields, setFields] = useState<CustomField[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const [matches, setMatches] = useState<Mapping>({});
  const [review, setReview] = useState<{
    payload: ImportDTO[];
    errors: ReviewIssue[];
  }>();
  const [importError, setImportError] = useState<ImportFailure>();
  const [issuePage, setIssuePage] = useState(0);
  const builtInColumns = getOwnHeadersConfig(t)[entity];
  const customColumns = fields
    .filter((field) => field.entityType === customFieldEntity[entity])
    .sort((a, b) => a.order - b.order || a.id - b.id)
    .map((field) => ({
      label: `${field.label} (${t('custom_fields')} #${field.id})`,
      keyName: customFieldKey(field.id),
      field
    }));
  const targetColumns: TargetColumn[] = [...builtInColumns, ...customColumns];
  const steps = [t('upload'), t('match_columns'), t('review'), t('done')];
  const [activeStep, setActiveStep] = useState<number>(0);
  const options: { label: string; value: EntityType }[] = [
    { label: t('work_orders'), value: 'work-orders' },
    { label: t('assets'), value: 'assets' },
    { label: t('locations'), value: 'locations' },
    { label: t('parts'), value: 'parts' },
    { label: t('meters'), value: 'meters' },
    { label: t('preventive_maintenance'), value: 'preventive-maintenances' }
  ];
  useEffect(() => {
    setTitle(t('import'));
  }, []);
  const onStartProcess = async () => {
    setLoadingFields(true);
    try {
      setFields(await api.get<CustomField[]>('custom-fields'));
      setOpenModal(true);
    } catch {
      showSnackBar(t('import_error'), 'error');
    } finally {
      setLoadingFields(false);
    }
  };

  const reset = () => {
    setActiveStep(0);
    setMatches({});
    setJsonData([]);
    setSourceSheet(undefined);
    setUserHeaders([]);
    setLoading(false);
    setReview(undefined);
    setUploadError('');
    setMappingError('');
    setImportError(undefined);
    setIssuePage(0);
  };

  const autoMatch = (headers: SourceColumn[]): Mapping => {
    const result: Mapping = {};
    const used = new Set<TargetColumn['keyName']>();
    const normalized = (label: string) => label.trim().toLowerCase();
    const templateHeader = /^Custom field #(\d+):/i;
    const assign = (source: SourceColumn, target?: TargetColumn) => {
      if (target && !used.has(target.keyName)) {
        result[source.letter] = target.keyName;
        used.add(target.keyName);
      }
    };
    headers.forEach((source) => {
      const id = templateHeader.exec(source.label.trim())?.[1];
      if (id)
        assign(
          source,
          customColumns.find(({ field }) => field.id === Number(id))
        );
    });
    const plainHeaders = headers.filter(
      ({ label }) => !templateHeader.test(label.trim())
    );
    plainHeaders.forEach((source) => {
      const label = normalized(source.label);
      const standard = builtInColumns.filter(
        (target) => normalized(target.label) === label
      );
      const candidates = standard.length
        ? standard
        : customColumns.filter(
            ({ field }) => normalized(field.label) === label
          );
      if (candidates.length === 1) assign(source, candidates[0]);
    });
    // Keep fuzzy matching for built-in columns; never guess a custom-field match.
    const fuzzyHeaders = plainHeaders.filter(
      ({ label }) =>
        !targetColumns.some(
          (target) =>
            normalized(
              'field' in target ? target.field.label : target.label
            ) === normalized(label)
        )
    );
    builtInColumns.forEach((target) => {
      if (used.has(target.keyName)) return;
      const available = fuzzyHeaders.filter(({ letter }) => !result[letter]);
      if (!available.length) return;
      const closest = closestMatch(
        target.label,
        available.map(({ label }) => label)
      );
      const label = Array.isArray(closest) ? closest[0] : closest;
      if (label && distance(label, target.label) < 5) {
        assign(
          available.find((source) => source.label === label),
          target
        );
      }
    });
    return result;
  };

  const prepareReview = (
    sources: Map<TargetColumn['keyName'], SourceColumn>
  ) => {
    const errors: ReviewIssue[] = [];
    const locale = getImportLocale(i18n.language);
    const mappedBuiltIns = builtInColumns.filter(({ keyName }) =>
      sources.has(keyName)
    );
    const mappedCustomFields = customColumns.filter(
      ({ keyName, field }) => sources.has(keyName) || field.required
    );
    const payload = jsonData.map((row) => {
      const spreadsheetRow = row.__rowNum__ + 1;
      const result = { spreadsheetRow, customFields: [] } as ImportDTO;
      mappedBuiltIns.forEach(({ keyName, required, formatter }) => {
        const source = sources.get(keyName);
        const raw = row[source.letter];
        const parsed = parseImportTextColumn(entity, keyName, raw, t);
        if (parsed) {
          if ('error' in parsed) {
            errors.push({
              row: spreadsheetRow,
              field: keyName,
              message: t(parsed.error, { choices: parsed.choices })
            });
          } else {
            result[keyName as string] = parsed.value;
          }
          return;
        }
        const numeric = parseImportNumericColumn(keyName, raw, locale);
        const invalid = numeric && 'invalid' in numeric ? numeric.invalid : undefined;
        const blank = raw == null || (typeof raw === 'string' && !raw.trim());
        if (invalid || (required && blank)) {
          errors.push({
            row: spreadsheetRow,
            field: keyName,
            message: t(invalid ? typeMessages[invalid] : 'import_required_cell')
          });
        }
        if (numeric) {
          // Blank numeric cells are left out, as before; ids become null.
          if ('value' in numeric && numeric.value !== null) {
            result[keyName as string] = numeric.value;
          } else if (keyName === 'id') {
            result[keyName as string] = null;
          }
          return;
        }
        result[keyName as string] = formatter ? formatter(raw) : raw;
      });
      mappedCustomFields.forEach(({ keyName, field }) => {
        const source = sources.get(keyName);
        const cell =
          source && sourceSheet.sheet[`${source.letter}${spreadsheetRow}`];
        const asText =
          field.fieldType === CustomFieldType.SHORT_TEXT ||
          field.fieldType === CustomFieldType.LONG_TEXT ||
          field.fieldType === CustomFieldType.SINGLE_CHOICE;
        const raw = asText && cell?.t === 'n' ? cell.w ?? cell.v : cell?.v;
        const { value, invalid } = normalizeCustomField(
          field,
          raw,
          sourceSheet.date1904
        );
        if (invalid || cell?.t === 'e') {
          errors.push({
            row: spreadsheetRow,
            field: keyName,
            message:
              cell?.t === 'e'
                ? t('import_spreadsheet_cell_error')
                : t('import_type_custom', { type: t(field.fieldType.toLowerCase()) })
          });
        } else if (value !== undefined) {
          result.customFields.push({ id: field.id, value });
        } else if (field.required && result.id == null) {
          errors.push({
            row: spreadsheetRow,
            field: keyName,
            message: t('import_custom_required')
          });
        }
      });
      return result;
    });
    setReview({ payload, errors });
    setImportError(undefined);
    setIssuePage(0);
  };

  const handleNext = () => {
    if (activeStep === 1) {
      const sources = new Map<TargetColumn['keyName'], SourceColumn>();
      const duplicates = new Set<string>();
      userHeaders.forEach((source) => {
        const target = targetColumns.find(
          ({ keyName }) => keyName === matches[source.letter]
        );
        if (!target) return;
        if (sources.has(target.keyName)) duplicates.add(target.label);
        sources.set(target.keyName, source);
      });
      if (!sources.size) {
        setMappingError(t('match_at_least_column'));
        return;
      }
      if (duplicates.size) {
        setMappingError(
          t('there_are_duplicates', { duplicates: [...duplicates].join(', ') })
        );
        return;
      }
      for (const header of builtInColumns) {
        if (header.required && !sources.has(header.keyName)) {
          setMappingError(t('required_match', { field: header.label }));
          return;
        }
      }
      setMappingError('');
      prepareReview(sources);
    }
    setActiveStep((step) => step + 1);
  };
  const getResponseMessage = (entity: EntityType) => {
    switch (entity) {
      case 'work-orders':
        return 'import_wo_success';
      case 'assets':
        return 'import_asset_success';
      case 'locations':
        return 'import_location_success';
      case 'parts':
        return 'import_part_success';
      case 'meters':
        return 'import_meter_success';
      case 'preventive-maintenances':
        return 'import_pm_success';
    }
  };
  const downloadTemplate = () => {
    api
      .get<any>(
        `import/download-template?language=${i18n.language.toUpperCase()}&importEntity=${entity
          .toUpperCase()
          .replace('-', '_')
          .substring(0, entity.length - 1)}`,
        { raw: true }
      )
      .then((res) => res.blob())
      .then((blob) => {
        downloadFile(blob, `${entity} import template.csv`);
      })
      .catch(() => showSnackBar(t('import_error'), 'error'));
  };
  const reviewColumns = targetColumns.filter(({ keyName }) =>
    Object.values(matches).includes(keyName)
  );
  const reviewIssues: ReviewIssue[] = [
    ...(review?.errors ?? []),
    ...(importError?.issues ?? []).map(
      ({ row, index, field, column, message, code, params }) => ({
        row: row ?? review?.payload[index]?.spreadsheetRow,
        field: field as ReviewIssue['field'],
        column,
        message: code ? t(`import_issue_${code}`, { ...params, defaultValue: message }) : message
      })
    )
  ];
  const highlightedCells = new Set(
    reviewIssues.map(({ row, field }) => `${row}:${field}`)
  );
  const sourceByTarget = new Map(
    userHeaders.map((source) => [matches[source.letter], source])
  );
  const targetLabels = new Map(
    targetColumns.map(({ keyName, label }) => [keyName, label])
  );
  const formatIssue = ({ row, field, column, message }: ReviewIssue) => {
    const source = sourceByTarget.get(field);
    const label = source
      ? `${source.letter} (${source.label})`
      : targetLabels.get(field) ?? column ?? field;
    if (row && label) return t('import_issue_cell', { row, column: label, message });
    if (row) return t('import_issue_row', { row, message });
    return message;
  };
  const getFormattedData = () =>
    review.payload.slice(0, 10).map((row, index) => {
      const valuesById = new Map(
        row.customFields.map(({ id, value }) => [id, value])
      );
      return reviewColumns.map((column) => {
        const hasError = highlightedCells.has(
          `${row.spreadsheetRow}:${column.keyName}`
        );
        const source = sourceByTarget.get(column.keyName);
        const value =
          hasError && source
            ? jsonData[index]?.[source.letter]
            : 'field' in column
              ? valuesById.get(column.field.id)
              : row[column.keyName];
        return {
          value: Array.isArray(value) ? value.join(', ') : value,
          className: hasError ? 'ImportInvalidCell' : undefined,
          readOnly: true
        };
      });
    });

  const onImport = () => {
    if (!review || reviewIssues.length || importError?.code === 'result_unknown') {
      return;
    }
    setImportError(undefined);
    setIssuePage(0);
    importEntityHook(entity, review.payload)
      .then((response: ImportResponse) => {
        showSnackBar(
          t(getResponseMessage(entity), {
            created: response.created,
            updated: response.updated
          }),
          'success'
        );
        setOpenModal(false);
        reset();
      })
      .catch((error: unknown) => {
        setImportError(
          error instanceof ImportFailure ? error : new ImportFailure('failed')
        );
      });
  };
  const renderMapping = ({ letter, label }: SourceColumn) => {
    const selected = matches[letter] ?? '';
    const target = targetColumns.find(({ keyName }) => keyName === selected);
    const matchLabel = target?.label;
    const percent =
      (jsonData.filter((row) => row[letter] != null && row[letter] !== '')
        .length *
        100) /
      jsonData.length;
    return (
      <Grid item xs={12} key={letter}>
        <Card sx={{ display: 'flex', flexDirection: 'row', p: 2 }}>
          <Grid container spacing={1}>
            <Grid item xs={6}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Box>
                  <Typography variant={'h5'}>
                    {letter}: {label}
                  </Typography>
                </Box>
                <Select
                  displayEmpty
                  value={selected}
                  onChange={(event) => {
                    setMappingError('');
                    setMatches((current) => ({
                      ...current,
                      [letter]: event.target.value as TargetColumn['keyName']
                    }));
                  }}
                >
                  <MenuItem value={''}>
                    <em>
                      {t('import_skip_column', { defaultValue: 'Skip column' })}
                    </em>
                  </MenuItem>
                  {targetColumns.map((header) => (
                    <MenuItem key={header.keyName} value={header.keyName}>
                      {header.label}
                    </MenuItem>
                  ))}
                </Select>
              </Stack>
              <Box sx={{ mt: 1 }}>
                <Spreadsheet
                  data={jsonData
                    .slice(0, 4)
                    .map((row) => [{ value: row[letter], readOnly: true }])}
                />
              </Box>
            </Grid>
            <Grid item xs={6} sx={{ p: 2 }}>
              <Stack
                width={'100%'}
                height={'100%'}
                justifyContent={'center'}
                alignItems={'center'}
              >
                {!matchLabel && <WarningAmberIcon color="warning" />}
                <Typography>
                  {matchLabel
                    ? t(`matched_to_field`, {
                        field: matchLabel
                      })
                    : t('no_match_yet')}
                </Typography>
                {target && 'field' in target && (
                  <Typography variant="body2" color="text.secondary">
                    {t(target.field.fieldType.toLowerCase())}
                    {target.field.fieldType === CustomFieldType.DATE &&
                      ' (YYYY-MM-DD)'}
                    {target.field.fieldType === CustomFieldType.DATE_TIME &&
                      ' (YYYY-MM-DD HH:mm, UTC)'}
                    {target.field.options?.length > 0 &&
                      `: ${target.field.options.join(', ')}`}
                  </Typography>
                )}
                <Stack direction="row" spacing={1}>
                  <InfoTwoToneIcon />
                  <Typography>
                    {t('percent_rows_have_value', {
                      percent: percent.toFixed(0)
                    })}
                  </Typography>
                </Stack>
              </Stack>
            </Grid>
          </Grid>
        </Card>
      </Grid>
    );
  };
  const loadFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploadError('');
    if (!/\.(csv|tsv|xls|xlsx)$/i.test(file.name)) {
      setUploadError(t('import_unsupported_file'));
      return;
    }

    setLoading(true);
    try {
      const data = await file.arrayBuffer();
      const csv = /\.csv$/i.test(file.name)
        ? decodeCsv(new Uint8Array(data))
        : null;
      const workbook =
        csv === null
          ? read(data, { type: 'array' })
          : read(csv, { type: 'string' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const delimited = /\.(csv|tsv)$/i.test(file.name);
      if (!sheet || (!delimited && !('SSF' in workbook) && !workbook.Workbook)) {
        setUploadError(t('import_unreadable_file'));
        return;
      }
      // Read CSV/TSV cells as written: the library would otherwise turn
      // "12,5" into 125, "03/02/2024" into March 2 and "0012345" into 12345.
      // Numbers and dates are parsed later with the user's locale.
      const source =
        csv !== null
          ? read(csv, { type: 'string', raw: true })
          : delimited
          ? read(data, { type: 'array', raw: true })
          : workbook;
      const valuesSheet = delimited ? source.Sheets[source.SheetNames[0]] : sheet;
      const [header, ...rows] = utils.sheet_to_json<SpreadsheetRow>(valuesSheet, {
        header: 'A'
      });
      const headers = Object.entries(header ?? {})
        .filter(([, label]) => String(label).trim())
        .map(([letter, label]) => ({ letter, label: String(label) }));
      const nonBlankRows = rows.filter((row) =>
        Object.values(row).some((value) => String(value).trim())
      );
      if (!headers.length || !nonBlankRows.length) {
        setUploadError(t('import_no_data_rows'));
        return;
      }

      setSourceSheet({
        sheet: source.Sheets[source.SheetNames[0]],
        date1904: !!source.Workbook?.WBProps?.date1904,
        sheetName: delimited ? undefined : sheetName
      });
      setJsonData(nonBlankRows);
      setUserHeaders(headers);
      setMatches(autoMatch(headers));
      setActiveStep(1);
    } catch {
      setUploadError(t('import_unreadable_file'));
    } finally {
      setLoading(false);
    }
  };
  const renderModal = () => (
    <Dialog
      fullWidth
      maxWidth="md"
      open={openModal}
      onClose={() => {
        if (loadingImport || loading) return;
        setOpenModal(false);
        reset();
      }}
    >
      <DialogTitle
        sx={{
          p: 3
        }}
      >
        <Typography variant="h4" gutterBottom>
          {t('import')}
        </Typography>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{
          p: 3
        }}
      >
        <Box>
          <Stepper activeStep={activeStep}>
            {steps.map((label, index) => (
              <Step key={index}>
                <StepLabel>{label}</StepLabel>
              </Step>
            ))}
          </Stepper>
          {activeStep > 0 && sourceSheet?.sheetName && (
            <Typography sx={{ mt: 2 }} color="text.secondary">
              {t('import_worksheet', { name: sourceSheet.sheetName })}
            </Typography>
          )}
          {activeStep == 0 ? (
            loading ? (
              <Stack
                direction="row"
                width={'100%'}
                height="100%"
                justifyContent="center"
                alignItems="center"
              >
                <CircularProgress />
              </Stack>
            ) : (
              <Stack spacing={2} sx={{ mt: 2 }}>
                {uploadError && <Alert severity="error">{uploadError}</Alert>}
                <FileUpload
                  multiple={false}
                  title={t('upload')}
                  type="spreadsheet"
                  description={t('upload')}
                  onDrop={loadFile}
                  onReject={(code) =>
                    setUploadError(t(code === 'too-many-files'
                      ? 'import_choose_one_file'
                      : 'import_unsupported_file'))
                  }
                />
              </Stack>
            )
          ) : activeStep === 1 ? (
            <Stack spacing={2} sx={{ mt: 2 }}>
              {mappingError && <Alert severity="error">{mappingError}</Alert>}
              <Grid container spacing={1}>
                {userHeaders.map(renderMapping)}
              </Grid>
            </Stack>
          ) : activeStep === 2 && review ? (
            <Stack spacing={2} sx={{ mt: 2 }}>
              {reviewIssues.length > 0 && (
                <Alert severity="error">
                  {t('import_review_errors', { count: reviewIssues.length })}
                  <Box
                    component="ul"
                    sx={{ my: 1, pl: 2, maxHeight: 200, overflow: 'auto' }}
                  >
                    {reviewIssues
                      .slice(issuePage * issuesPerPage, (issuePage + 1) * issuesPerPage)
                      .map((issue, index) => <li key={index}>{formatIssue(issue)}</li>)}
                  </Box>
                  {reviewIssues.length > issuesPerPage && (
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Button
                        color="inherit"
                        size="small"
                        disabled={issuePage === 0}
                        onClick={() => setIssuePage(issuePage - 1)}
                      >
                        {t('go_back')}
                      </Button>
                      <Typography variant="body2">
                        {t('import_issue_page', {
                          first: issuePage * issuesPerPage + 1,
                          last: Math.min((issuePage + 1) * issuesPerPage, reviewIssues.length),
                          total: reviewIssues.length
                        })}
                      </Typography>
                      <Button
                        color="inherit"
                        size="small"
                        disabled={(issuePage + 1) * issuesPerPage >= reviewIssues.length}
                        onClick={() => setIssuePage(issuePage + 1)}
                      >
                        {t('next')}
                      </Button>
                    </Stack>
                  )}
                </Alert>
              )}
              {importError && !importError.issues.length && (
                <Alert severity="error">
                  {t(`import_failure_${importError.code}`, { defaultValue: t('import_error') })}
                </Alert>
              )}
              <Box
                sx={{
                  overflow: 'auto',
                  '& .ImportInvalidCell': {
                    bgcolor: 'error.light',
                    color: 'error.contrastText'
                  }
                }}
              >
                <Spreadsheet
                  data={getFormattedData()}
                  columnLabels={reviewColumns.map(({ label }) => label)}
                  rowLabels={review.payload
                    .slice(0, 10)
                    .map(({ spreadsheetRow }) => String(spreadsheetRow))}
                />
              </Box>
            </Stack>
          ) : null}
        </Box>
      </DialogContent>
      <DialogActions>
        {activeStep > 0 && (
          <Button
            variant="outlined"
            disabled={loadingImport || importError?.code === 'result_unknown'}
            onClick={() => {
              if (activeStep === 1) reset();
              else setActiveStep((step) => step - 1);
            }}
          >
            {t('go_back')}
          </Button>
        )}
        {!!activeStep && activeStep < steps.length - 2 && (
          <Button variant="contained" onClick={handleNext}>
            {t('next')}
          </Button>
        )}
        {activeStep === steps.length - 2 && (
          <Button
            variant="contained"
            onClick={onImport}
            disabled={loadingImport || !!reviewIssues.length || importError?.code === 'result_unknown'}
            startIcon={loadingImport ? <CircularProgress size="1rem" /> : null}
          >
            {t('to_import')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
  if (hasFeature(PlanFeature.IMPORT_CSV)) {
    if (hasViewPermission(PermissionEntity.SETTINGS))
      return (
        <>
          <Helmet>
            <title>{t('import')}</title>
          </Helmet>
          <Grid
            container
            justifyContent="center"
            alignItems="stretch"
            spacing={2}
            padding={4}
          >
            <Grid item xs={12}>
              <Card
                sx={{
                  p: 2
                }}
              >
                <Grid container spacing={2}>
                  <Grid
                    item
                    xs={12}
                    display="flex"
                    justifyContent="center"
                    alignItems="center"
                  >
                    <Typography variant="h4">{t('import_data')}</Typography>
                  </Grid>
                  <Grid
                    item
                    xs={12}
                    display="flex"
                    justifyContent="center"
                    flexDirection="column"
                    alignItems="center"
                  >
                    <Select
                      value={entity}
                      disabled={loadingFields}
                      onChange={(event) => {
                        setEntity(event.target.value as EntityType);
                        window.history.replaceState(
                          null,
                          '',
                          `/app/imports/${event.target.value}`
                        );
                      }}
                    >
                      {options.map((option) => (
                        <MenuItem key={option.value} value={option.value}>
                          {option.label}
                        </MenuItem>
                      ))}
                    </Select>

                    <Button
                      sx={{ mt: 1 }}
                      variant="contained"
                      size="medium"
                      onClick={onStartProcess}
                      disabled={loadingFields}
                      startIcon={
                        loadingFields ? <CircularProgress size="1rem" /> : null
                      }
                    >
                      {t('start_import_process')}
                    </Button>
                    <Stack
                      direction={'row'}
                      sx={{ mt: 2 }}
                      onClick={downloadTemplate}
                    >
                      <DownloadTwoToneIcon color={'primary'} />
                      <Typography
                        color={'primary'}
                        style={{ cursor: 'pointer' }}
                      >
                        {t('download_template')}
                      </Typography>
                    </Stack>
                  </Grid>
                </Grid>
              </Card>
            </Grid>
          </Grid>
          {renderModal()}
        </>
      );
    else return <PermissionErrorMessage message={'no_access_page'} />;
  } else return <FeatureErrorMessage message={'no_import_access'} />;
};

export default Import;
