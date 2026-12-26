import type {
  ColumnOrderState,
  ColumnSizingState,
  SortingState,
  VisibilityState
} from '@tanstack/react-table';
import type { FilterField } from './page';

export interface WorkOrderViewConfiguration {
  version: 1;
  filterFields: FilterField[];
  sorting: SortingState;
  columnOrder: ColumnOrderState;
  columnSizing: ColumnSizingState;
  columnVisibility: VisibilityState;
  pinnedColumns: string[];
}

export interface SavedWorkOrderView {
  id: number;
  name: string;
  configuration: WorkOrderViewConfiguration;
}
