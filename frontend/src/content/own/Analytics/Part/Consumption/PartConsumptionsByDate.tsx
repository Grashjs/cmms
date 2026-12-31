import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import { getRandomColor } from '../../../../../utils/overall';
import Loading from '../../Loading';
import { getDayAndMonth, getDayAndMonthAndYear } from '../../../../../utils/dates';
import { getPartConsumptionsByDate } from '../../../../../slices/analytics/part';

interface DowntimesByMonthProps {
  handleOpenModal: (
    columns: string[],
    filters: Filter[],
    title: string
  ) => void;
  start: Date;
  end: Date;
  companyId?: number;
}

function PartConsumptionsByDate({ handleOpenModal, start, end, companyId }: DowntimesByMonthProps) {
  const { t }: { t: any } = useTranslation();
  const theme = useTheme();
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.partAnalytics.reportRequests.partConsumptionsByDate
  );
  const { partConsumptionsByDate, loading } = useSelector(
    (state) => state.partAnalytics
  );

  const loadReport = () => dispatch(getPartConsumptionsByDate(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);

  const columns: string[] = ['id'];

  const formattedData: {
    label: string;
    csvDate: string;
    cost: number;
    color: string;
    filters: Filter[];
  }[] = partConsumptionsByDate.map((month) => {
    return {
      label: getDayAndMonth(month.date),
      csvDate: getDayAndMonthAndYear(month.date),
      cost: Number(month.cost.toFixed(2)),
      color: getRandomColor(),
      filters: [{ key: 'month', value: month.date }]
    };
  });
  const title = t('consumed_parts_costs');
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'part-consumption-part-consumptions-by-date.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('date'), t('cost')],
        rows: formattedData.map((row) => [row.csvDate, row.cost])
      }}
      title={title}
    >
      {loading.partConsumptionsByDate ? (
        <Loading />
      ) : (
        <BarChart width={900} height={508} data={formattedData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="label" />
          <YAxis />
          <Tooltip />
          <Legend />
          <Bar dataKey="cost" fill="#8884d8" name={t('cost')}>
            {formattedData.map((entry, index) => (
              <Cell
                key={index}
                fill={entry.color}
                onClick={() => {
                  handleOpenModal(columns, entry.filters, t(title));
                }}
              />
            ))}
          </Bar>
        </BarChart>
      )}
    </AnalyticsCard>
  );
}

export default PartConsumptionsByDate;
