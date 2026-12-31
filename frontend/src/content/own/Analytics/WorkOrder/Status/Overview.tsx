import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import { getOverviewStats } from '../../../../../slices/analytics/workOrder';
import Loading from '../../Loading';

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
    (state) => state.woAnalytics.reportRequests.overview
  );
  const { overview, loading } = useSelector((state) => state.woAnalytics);

  const loadReport = () => dispatch(getOverviewStats(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);

  const datas: {
    label: string;
    value: number;
    config?: {
      columns: string[];
      filters: Filter[];
    };
  }[] = [
    {
      label: t('count'),
      value: overview.total,
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    },
    {
      label: t('complete'),
      value: overview.complete,
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    },
    {
      label: t('compliant'),
      value: overview.compliant,
      config: {
        columns: ['id'],
        filters: [{ key: 'fs', value: false }]
      }
    },
    {
      label: t('average_cycle_time_in_days'),
      value: overview.avgCycleTime
    },
    {
      label: t('MTTA'),
      value: overview.mtta
    }
  ];
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'work-order-status-overview.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('name'), t('value')],
        rows: datas.map((row) => [row.label, row.value])
      }}
      title={t('the_numbers')}
      height={200}
      description="compliant_wo_description"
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
