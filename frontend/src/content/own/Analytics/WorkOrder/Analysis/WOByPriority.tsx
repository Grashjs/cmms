import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { Cell, Legend, Pie, PieChart, Tooltip } from 'recharts';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import { getCompleteByPriority } from '../../../../../slices/analytics/workOrder';
import { getRandomColor } from '../../../../../utils/overall';
import { getPriorityLabel } from '../../../../../utils/formatters';
import Loading from '../../Loading';

interface WOByPrimaryUserProps {
  handleOpenModal: (
    columns: string[],
    filters: Filter[],
    title: string
  ) => void;
  start: Date;
  end: Date;
  companyId?: number;
}

function WOByPriority({ handleOpenModal, start, end, companyId }: WOByPrimaryUserProps) {
  const { t }: { t: any } = useTranslation();
  const theme = useTheme();
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.woAnalytics.reportRequests.completeByPriority
  );
  const { completeByPriority, loading } = useSelector(
    (state) => state.woAnalytics
  );

  const loadReport = () => dispatch(getCompleteByPriority(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);

  const columns = ['id'];

  const formattedData = Object.entries(completeByPriority).map(
    ([priority, count]) => {
      return {
        label: getPriorityLabel(priority, t),
        value: count,
        color: getRandomColor(),
        filters: [{ key: 'priority', value: priority }]
      };
    }
  );
  const title = t('grouped_by_priority');
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'work-order-analysis-woby-priority.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('priority'), t('count')],
        rows: formattedData.map((row) => [row.label, row.value])
      }}
      title={title}
    >
      {loading.completeByPriority ? (
        <Loading />
      ) : (
        <PieChart width={200} height={300}>
          <Pie
            data={formattedData}
            dataKey="value"
            nameKey="label"
            cx="50%"
            cy="50%"
            outerRadius={100}
            innerRadius={50}
            fill="#8884d8"
          >
            {formattedData.map((entry, index) => (
              <Cell
                key={index}
                fill={entry.color}
                onClick={() => {
                  handleOpenModal(columns, entry.filters, title);
                }}
              />
            ))}
          </Pie>
          <Tooltip />
          <Legend />
        </PieChart>
      )}
    </AnalyticsCard>
  );
}

export default WOByPriority;
