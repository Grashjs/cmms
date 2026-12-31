import { getReportStatus } from 'src/slices/analytics/reportRequest';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell, ComposedChart,
  Legend, Line,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import AnalyticsCard from '../../AnalyticsCard';
import { Filter } from '../WOModal';
import { useDispatch, useSelector } from '../../../../../store';
import { useEffect } from 'react';
import Loading from '../../Loading';
import { getRepairTimeByAsset } from '../../../../../slices/analytics/asset';
import { getRandomColor } from '../../../../../utils/overall';

interface WOStatusPieProps {
  handleOpenModal: (
    columns: string[],
    filters: Filter[],
    title: string
  ) => void;
  start: Date;
  end: Date;
  assetColors: { color: string; id: number }[];
  companyId?: number;
}

function RepairTimeByAsset({ handleOpenModal, start, end, assetColors, companyId }: WOStatusPieProps) {
  const { t }: { t: any } = useTranslation();
  const dispatch = useDispatch();
  const csvRequest = useSelector(
    (state) => state.assetAnalytics.reportRequests.repairTimeByAsset
  );
  const { repairTimeByAsset, loading } = useSelector(
    (state) => state.assetAnalytics
  );

  const loadReport = () => dispatch(getRepairTimeByAsset(start, end, companyId));
  useEffect(() => {
    loadReport();
  }, [start, end, companyId]);
  const columns: string[] = ['id'];

  const formattedData: {
    label: string;
    duration: number;
    average: string;
    color: string;
    filters: Filter[];
  }[] = repairTimeByAsset.map((asset, index, arr) => {
    return {
      label: asset.name,
      duration: asset.duration,
      average: (arr.reduce((prev, curr) => prev + curr.duration, 0) / arr.length).toFixed(2),
      color: assetColors.find(assetColor => assetColor.id === asset.id)?.color,
      filters: [{ key: 'asset', value: asset.id }]
    };
  });

  const title = t('MTTR');
  return (
    <AnalyticsCard
      onRetry={loadReport}
      csv={{
        fileName: 'asset-reliability-repair-time-by-asset.csv',
        status: getReportStatus(csvRequest, start, end, companyId),
        headers: [t('asset'), t('duration') + ' (' + t('days') + ')', t('average') + ' (' + t('days') + ')'],
        rows: formattedData.map((row) => [row.label, row.duration, row.average])
      }}
      title={title}
    >
      {loading.repairTimeByAsset ? (
        <Loading />
      ) : (
        <ComposedChart width={508} height={508} data={formattedData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="label" hide />
          <YAxis />
          <Tooltip />
          <Legend />
          <Bar
            dataKey="duration"
            fill="#8884d8"
            name={t('duration') + ' (' + t('days') + ')'}
          >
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
          <Line
            name={t('average') + ' (' + t('days') + ')'}
            type="monotone"
            dataKey="average"
            stroke="#ff7300"
          />
        </ComposedChart>
      )}
    </AnalyticsCard>
  );
}

export default RepairTimeByAsset;
