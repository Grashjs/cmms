import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import Loading from '../../Loading';
import { getAssetOverview } from '../../../../../slices/analytics/asset';

interface WOStatusNumbersProps {
  handleOpenModal: (
    columns: string[],
    filters: Filter[],
    title: string
  ) => void;
  start: Date;
  end: Date;
  companyId?: number;
}

function Overview({ handleOpenModal, start, end, companyId }: WOStatusNumbersProps) {
  const { t }: { t: any } = useTranslation();
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.assetAnalytics.reportRequests.overview
  );
  const { overview, loading } = useSelector((state) => state.assetAnalytics);

  const loadReport = () => dispatch(getAssetOverview(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);

  const datas: {
    label: string;
    value: number | string;
    config?: {
      columns: string[];
      filters: Filter[];
    };
  }[] = [
    {
      label: t('total_downtime_in_hours'),
      value: (overview.downtime / 3600).toFixed(1),
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    },
    {
      label: t('availability_percent'),
      value: overview.availability?.toFixed(1),
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    },
    {
      label: t('downtime_events'),
      value: overview.downtimeEvents,
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    }
  ];
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'asset-reliability-overview.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('name'), t('value')],
        rows: datas.map((row) => [row.label, row.value])
      }}
      title={t('downtime_and_availability')}
      height={200}
      description="downtime_and_availability_description"
    >
      <Stack sx={{ height: '100%', justifyContent: 'center' }}>
        {loading.overview ? (
          <Loading />
        ) : (
          <Stack direction="row" spacing={2}>
            {datas.map((data) => (
              <Stack key={data.label} alignItems="center">
                <Typography
                  variant="h2"
                  fontWeight="bold"
                  style={{ cursor: data.config ? 'pointer' : 'auto' }}
                  onClick={() =>
                    handleOpenModal(
                      data.config.columns,
                      data.config.filters,
                      t('the_numbers')
                    )
                  }
                >
                  {data.value}
                </Typography>
                <Typography>{data.label}</Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    </AnalyticsCard>
  );
}

export default Overview;
