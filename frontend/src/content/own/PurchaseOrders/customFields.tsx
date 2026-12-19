import { Alert, Button, CircularProgress } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomField } from '../../../models/owns/customField';
import api from '../../../utils/api';
import { formatCustomFields } from '../../../utils/formatters';

export function usePurchaseOrderFields(enabled: boolean) {
  const [fields, setFields] = useState<CustomField[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setFields(undefined);
    setFailed(false);
    if (!enabled) return;

    const controller = new AbortController();
    api
      .get<CustomField[]>('custom-fields', { signal: controller.signal })
      .then((definitions) => {
        if (!controller.signal.aborted) setFields(definitions);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [enabled, attempt]);

  return { fields, failed, retry: () => setAttempt((value) => value + 1) };
}

export function CustomFieldLoadState({
  failed,
  retry
}: {
  failed: boolean;
  retry: () => void;
}) {
  const { t } = useTranslation();
  if (!failed)
    return <CircularProgress size={24} aria-label={t('custom_fields')} />;
  return (
    <Alert
      severity="error"
      action={
        <Button onClick={retry}>
          {t('try_again', { defaultValue: 'Try again' })}
        </Button>
      }
    >
      {t('an_error_occured')}
    </Alert>
  );
}

export function formatPurchaseOrderFields(values: Record<string, unknown>) {
  const { customFieldValues, ...inputs } = values;
  const formatted = formatCustomFields(inputs);
  const fieldValues: { id: number; value: unknown }[] = formatted.customFields;
  formatted.customFields = fieldValues
    .filter(({ value }) => value != null && String(value).trim() !== '')
    .map(({ id, value }) => ({
      id,
      value:
        value instanceof Date && Number.isFinite(value.getTime())
          ? value.toISOString()
          : String(value)
    }));
  return formatted;
}
