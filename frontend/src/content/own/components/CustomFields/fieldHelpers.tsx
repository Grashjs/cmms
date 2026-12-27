import { Alert, Button, CircularProgress } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'src/store';
import { CustomField } from '../../../../models/owns/customField';
import { getCustomFields } from '../../../../slices/customField';

export function useCustomFields(enabled: boolean): {
  fields?: CustomField[];
  failed: boolean;
  retry: () => void;
} {
  const dispatch = useDispatch();
  const { customFields } = useSelector((state) => state.customFields);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    if (!enabled) return;

    const controller = new AbortController();
    dispatch(getCustomFields(controller.signal))
      .then(() => {
        if (!controller.signal.aborted) setLoaded(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [dispatch, enabled, attempt]);

  return {
    fields: loaded ? customFields : undefined,
    failed,
    retry: () => setAttempt((value) => value + 1)
  };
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
      action={<Button onClick={retry}>{t('try_again')}</Button>}
    >
      {t('an_error_occured')}
    </Alert>
  );
}
