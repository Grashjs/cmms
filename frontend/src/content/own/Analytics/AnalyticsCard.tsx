import { Alert, Button, Card, Stack, Tooltip as TooltipMUI, Typography } from '@mui/material';
import InfoTwoToneIcon from '@mui/icons-material/InfoTwoTone';
import { useTranslation } from 'react-i18next';
import { ReactNode } from 'react';
import downloadFile from 'downloadjs';
import useAuth from 'src/hooks/useAuth';
import { ReportCsv, serializeReportCsv } from './reportCsv';
import Loading from './Loading';

interface AnalyticsCardProps {
  children: ReactNode;
  title: string;
  description?: string;
  height?: number;
  csv: ReportCsv;
  onRetry: () => void;
}
export default function AnalyticsCard({
  children,
  title,
  description,
  height,
  csv,
  onRetry
}: AnalyticsCardProps) {
  const { t }: { t: any } = useTranslation();
  const { companySettings } = useAuth();

  const downloadCsv = () => {
    if (csv.status !== 'ready') return;
    const content = serializeReportCsv(
      csv.headers,
      csv.rows,
      companySettings?.generalPreferences.csvSeparator
    );
    downloadFile(new Blob([content], { type: 'text/csv;charset=utf-8' }), csv.fileName);
  };

  return (
    <Card
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        p: 2,
        height
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', justifyContent: 'center' }}>
        <Typography variant="h4" textAlign="center">
          {title}
        </Typography>
        {description && (
          <TooltipMUI title={t(description)}>
            <InfoTwoToneIcon />
          </TooltipMUI>
        )}
        <Button size="small" onClick={downloadCsv} disabled={csv.status !== 'ready'}>
          {t('download_as_csv')}
        </Button>
      </Stack>
      {csv.status === 'failed' ? (
        <Alert severity="error" action={<Button onClick={onRetry}>{t('try_again')}</Button>}>
          {t('an_error_occured')}
        </Alert>
      ) : csv.status === 'loading' ? <Loading /> : children}
    </Card>
  );
}
