import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { Cell, Legend, Pie, PieChart, Tooltip } from 'recharts';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import { getCompleteByCompletedBy } from '../../../../../slices/analytics/workOrder';
import { getRandomColor } from '../../../../../utils/overall';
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

function WOByCompletedBy({ handleOpenModal, start, end, companyId }: WOByPrimaryUserProps) {
  const { t }: { t: any } = useTranslation();
  const theme = useTheme();
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.woAnalytics.reportRequests.completeByCompletedBy
  );
  const { completeByCompletedBy, loading } = useSelector(
    (state) => state.woAnalytics
  );

  const loadReport = () => dispatch(getCompleteByCompletedBy(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);

  const columns = ['id'];

  const formattedData = completeByCompletedBy.map((user) => {
    return {
      label: `${user.firstName} ${user.lastName}`,
      value: user.count,
      color: getRandomColor(),
      filters: [{ key: 'completedBy', value: user.id }]
    };
  });
  const title = t('grouped_by_completed_by');
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'work-order-analysis-woby-completed-by.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('completed_by'), t('count')],
        rows: formattedData.map((row) => [row.label, row.value])
      }}
      title={title}
    >
      {loading.completeByCompletedBy ? (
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
        </PieChart>
      )}
    </AnalyticsCard>
  );
}

export default WOByCompletedBy;
