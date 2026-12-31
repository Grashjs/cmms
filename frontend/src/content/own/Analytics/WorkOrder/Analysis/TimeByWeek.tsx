import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { CircularProgress, Stack, useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import { getCompleteTimesByWeek } from '../../../../../slices/analytics/workOrder';
import { getDayAndMonth, getDayAndMonthAndYear } from '../../../../../utils/dates';

interface WOStatusIncompleteProps {
  handleOpenModal: (
    columns: string[],
    filters: Filter[],
    title: string
  ) => void;
  companyId?: number;
}
function TimeByWeek({ handleOpenModal, companyId }: WOStatusIncompleteProps) {
  const { t }: { t: any } = useTranslation();
  const theme = useTheme();
  const { completeTimesByWeek, loading } = useSelector(
    (state) => state.woAnalytics
  );
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.woAnalytics.reportRequests.completeTimesByWeek
  );

  const loadReport = () => dispatch(getCompleteTimesByWeek(companyId));
  useEffect(() => {
    loadReport();
  }, [companyId]);

  const columns: string[] = ['id'];

  const formattedData: {
    label: string;
    csvDate: string;
    total: string;
    reactive: string;
    recurring: string;
    filters: Filter[];
  }[] = completeTimesByWeek.map((data) => {
    return {
      total: (data.total / 3600).toFixed(2),
      reactive: (data.reactive / 3600).toFixed(2),
      recurring: ((data.total - data.reactive) / 3600).toFixed(2),
      label: getDayAndMonth(data.date),
      csvDate: getDayAndMonthAndYear(data.date),
      filters: [{ key: 'range', value: data.date }]
    };
  });
  const title = t('time_spent');
  const lines: { label: string; dataKey: string; color: string }[] = [
    {
      label: t('complete'),
      dataKey: 'total',
      color: theme.colors.primary.main
    },
    {
      label: t('reactive'),
      dataKey: 'reactive',
      color: theme.colors.warning.main
    },
    {
      label: t('recurring'),
      dataKey: 'recurring',
      color: theme.colors.error.main
    }
  ];
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'work-order-analysis-time-by-week.csv',
        status: getReportStatus(csvRequest, companyId),
        headers: [t('week'), ...lines.map((line) => line.label)],
        rows: formattedData.map((row) => [row.csvDate, ...lines.map((line) => row[line.dataKey])])
      }}
      title={title}
    >
      {loading.completeTimesByWeek ? (
        <Stack
          width="100%"
          height="100%"
          justifyContent="center"
          alignItems="center"
        >
          <CircularProgress />
        </Stack>
      ) : (
        <LineChart width={508} height={508} data={formattedData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="label" />
          <YAxis />
          <Tooltip />
          <Legend />
          {lines.map((line) => (
            <Line
              key={line.dataKey}
              name={line.label}
              type="monotone"
              dataKey={line.dataKey}
              stroke={line.color}
            />
          ))}
        </LineChart>
      )}
    </AnalyticsCard>
  );
}

export default TimeByWeek;
