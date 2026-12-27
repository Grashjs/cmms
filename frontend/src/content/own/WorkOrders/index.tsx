import { Helmet } from 'react-helmet-async';
import { Alert, TextField } from '@mui/material';
import { getPriorityLabel } from 'src/utils/formatters';
import { fetchWorkOrderTemplates } from 'src/slices/workOrderTemplate';
import { serializeTemplateParts, serializeTemplateTasks, templateFormValues } from './templateFormValues';
import {
  Box,
  Button,
  Card,
  CircularProgress,
  debounce,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import {
  getCustomFieldsIFields,
  getCustomFieldsRequiredShape,
  IField
} from '../type';
import WorkOrder from '../../../models/owns/workOrder';
import * as React from 'react';
import {
  ChangeEvent,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { TitleContext } from '../../../contexts/TitleContext';
import CustomDatagrid2, {
  CustomDatagridColumn2
} from '../components/CustomDatagrid2';
import { createColumnHelper } from '@tanstack/react-table';
import AddTwoToneIcon from '@mui/icons-material/AddTwoTone';
import Form from '../components/form';
import UserAvatars from '../components/UserAvatars';
import * as Yup from 'yup';
import { isNumeric } from '../../../utils/validators';
import WorkOrderDetails from './Details/WorkOrderDetails';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  formatCustomFields,
  formatSelect,
  formatSelectMultiple
} from '../../../utils/formatters';
import {
  addWorkOrder,
  deleteWorkOrder,
  editWorkOrder,
  workOrderAttachmentChanges,
  getSingleWorkOrder,
  getWorkOrders
} from '../../../slices/workOrder';
import { getUsersMini } from '../../../slices/user';
import { CustomSnackBarContext } from '../../../contexts/CustomSnackBarContext';
import { useDispatch, useSelector } from '../../../store';
import PriorityWrapper from '../components/PriorityWrapper';
import { patchTasksOfWorkOrder } from '../../../slices/task';
import { CompanySettingsContext } from '../../../contexts/CompanySettingsContext';
import useAuth from '../../../hooks/useAuth';
import { useLicenseEntitlement } from '../../../hooks/useLicenseEntitlement';
import { getWOBaseValues } from '../../../utils/woBase';
import { PermissionEntity } from '../../../models/owns/role';
import ConfirmDialog from '../components/ConfirmDialog';
import {
  fireGa4Event,
  getImageAndFiles,
  handleFileUpload,
  onSearchQueryChange
} from '../../../utils/overall';
import { getSingleLocation } from '../../../slices/location';
import { getSingleAsset } from '../../../slices/asset';
import { dayDiff } from '../../../utils/dates';
import { FilterField, SearchCriteria } from '../../../models/owns/page';
import {
  loadFilterFields,
  normalizeFields,
  saveFilterFields
} from '../../../utils/filter';
import WorkOrderCalendar from './Calendar';
import WorkloadView from './WorkloadView';
import MoreVertTwoToneIcon from '@mui/icons-material/MoreVertTwoTone';
import FilterAltTwoToneIcon from '@mui/icons-material/FilterAltTwoTone';
import MoreFilters from './Filters/MoreFilters';
import EnumFilter from './Filters/EnumFilter';
import CompanyFilter from './Filters/CompanyFilter';
import SignalCellularAltTwoToneIcon from '@mui/icons-material/SignalCellularAltTwoTone';
import CircleTwoToneIcon from '@mui/icons-material/CircleTwoTone';
import BusinessTwoToneIcon from '@mui/icons-material/BusinessTwoTone';
import _ from 'lodash';
import SearchInput from '../components/SearchInput';
import { PlanFeature } from '../../../models/owns/subscriptionPlan';
import { getPreventiveMaintenanceUrl } from 'src/utils/urlPaths';
import { getErrorMessage } from '../../../utils/api';
import SplitButton from '../components/SplitButton';
import useTableState from '../../../hooks/useTableState';
import { assetStatuses } from '../../../models/owns/asset';
import { ExportEntityType, useExport } from '../../../hooks/useExport';
import useCustomFieldColumns from '../components/CustomDatagrid2/useCustomFieldColumns';
import { CustomFieldEntityType } from '../../../models/owns/customField';
import { randomInt } from '../../../utils/generators';
import type { Paths } from 'type-fest';
import SavedViews from './SavedViews';
import type { WorkOrderViewConfiguration } from 'src/models/owns/workOrderView';

const fieldMapping: Record<string, string> = {
  customId: 'customId',
  status: 'status',
  title: 'title',
  priority: 'priority',
  description: 'description',
  assignedTo: 'primaryUser.firstName',
  location: 'location.name',
  category: 'category.name',
  asset: 'asset.name',
  daysSinceCreated: 'createdAt',
  files: 'files',
  completedOn: 'completedOn',
  updatedAt: 'updatedAt',
  createdAt: 'createdAt',
  dueDate: 'dueDate'
};
const FILTERS_STORAGE_KEY = 'workOrder_filters';
const PRIORITY_OPTIONS = ['NONE', 'LOW', 'MEDIUM', 'HIGH'];
const STATUS_OPTIONS = ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE'];
const DEFAULT_FILTER_FIELDS: FilterField[] = [
  { field: 'archived', operation: 'eq', value: false },
  {
    field: 'priority',
    operation: 'in',
    values: PRIORITY_OPTIONS,
    value: '',
    enumName: 'PRIORITY'
  },
  {
    field: 'status',
    operation: 'in',
    values: STATUS_OPTIONS.filter((status) => status !== 'COMPLETE'),
    value: '',
    enumName: 'STATUS'
  }
];

const QUERY_SEARCH_FIELDS = new Set<Paths<WorkOrder>>([
  'title',
  'description',
  'feedback',
  'customId',
  'customFieldValues.value'
]);

const completeSavedViewFilters = (fields: FilterField[]): FilterField[] => {
  // The toolbar expects these controls to have criteria, even for an all-values view.
  const [archived, priority, status] = DEFAULT_FILTER_FIELDS;
  const requiredFilters = [archived, priority, { ...status, values: STATUS_OPTIONS }];
  return [
    ...fields.filter((field) => !requiredFilters.some((required) => required.field === field.field)),
    ...requiredFilters.map((required) => {
      const saved = fields.find((field) => field.field === required.field);
      if (!saved || (required.values && !saved.values)) return required;
      return saved;
    })
  ];
};

function WorkOrders({ preferenceScope }: { preferenceScope: string }) {
  const filterStorageKey = `${FILTERS_STORAGE_KEY}:${preferenceScope}`;
  const { t }: { t: any } = useTranslation();
  const [currentTab, setCurrentTab] = useState<string>('list');
  const { workOrders, loadingGet, singleWorkOrder } = useSelector(
    (state) => state.workOrders
  );
  const { exportEntity, loadingExport } = useExport();
  const [searchParams, setSearchParams] = useSearchParams();
  const locationParam = searchParams.get('location');
  const viewParam = searchParams.get('view');
  const assetParam = searchParams.get('asset');
  const dispatch = useDispatch();
  const {
    hasViewPermission,
    hasViewOtherPermission,
    hasCreatePermission,
    hasFeature,
    user
  } = useAuth();
  const {
    uploadFiles,
    getWOFieldsAndShapes,
    getFormattedDate,
    getUserNameById
  } = useContext(CompanySettingsContext);
  const hasResourcePlanningEntitlement =
    useLicenseEntitlement('RESOURCE_PLANNING');
  const tabs: {
    value: string;
    label: string;
    disabled?: boolean;
    hidden?: boolean;
    requiresUpgrade?: boolean;
  }[] = [
    { value: 'list', label: t('list_view'), disabled: false },
    {
      value: 'calendar',
      label: t('calendar_view'),
      disabled: !hasViewPermission(PermissionEntity.WORK_ORDERS)
    },
    {
      value: 'workload',
      label: t('workload_view'),
      disabled:
        !hasResourcePlanningEntitlement ||
        !hasFeature(PlanFeature.RESOURCE_PLANNING),
      requiresUpgrade:
        !hasResourcePlanningEntitlement ||
        !hasFeature(PlanFeature.RESOURCE_PLANNING),
      hidden:
        !hasViewOtherPermission(PermissionEntity.WORK_ORDERS) ||
        !hasViewPermission(PermissionEntity.PEOPLE_AND_TEAMS) ||
        user.superAccountRelations.length > 0
    },
    {
      value: 'column',
      label: t('column_view'),
      disabled: true
    }
  ];
  const handleTabsChange = (_event: ChangeEvent<{}>, value: string): void => {
    setCurrentTab(value);
    const newParams = new URLSearchParams(searchParams);
    if (value === 'list') {
      newParams.delete('view');
    } else {
      newParams.set('view', value);
    }
    setSearchParams(newParams);
  };
  const [openAddModal, setOpenAddModal] = useState<boolean>(false);
  const [creatingWorkOrder, setCreatingWorkOrder] = useState(false);
  const creationInFlight = useRef(false);
  const [templateId, setTemplateId] = useState<number>();
  const templateScope = `${user?.companyId}:${user?.id}`;
  const templateState = useSelector((state) => state.workOrderTemplates);
  const currentTemplates = templateState.scope === templateScope ? templateState.templates : [];
  const templateStatus = templateState.scope === templateScope ? templateState.status : 'idle';
  const templateRequired = templateState.scope === templateScope && templateState.required;
  const selectedTemplate = currentTemplates.find((template) => template.id === templateId);
  const canCreateWorkOrder = hasCreatePermission(PermissionEntity.WORK_ORDERS);
  useEffect(() => {
    if (!openAddModal || !canCreateWorkOrder) {
      setTemplateId(undefined);
      return;
    }
    const request = dispatch(fetchWorkOrderTemplates(templateScope));
    return () => request.abort();
  }, [openAddModal, canCreateWorkOrder, templateScope, dispatch]);
  const [openDiscardDialog, setOpenDiscardDialog] = useState<boolean>(false);
  const [isFormDirty, setIsFormDirty] = useState<boolean>(false);
  const [copyWorkOrderData, setCopyWorkOrderData] = useState<WorkOrder | null>(
    null
  );
  const [openUpdateModal, setOpenUpdateModal] = useState<boolean>(false);
  const [openDrawer, setOpenDrawer] = useState<boolean>(false);
  const [openFilterDrawer, setOpenFilterDrawer] = useState<boolean>(false);
  const [calendarRefreshTrigger, setCalendarRefreshTrigger] =
    useState<number>(0);
  const { setTitle } = useContext(TitleContext);
  const { workOrderId } = useParams();
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const [currentWorkOrder, setCurrentWorkOrder] = useState<WorkOrder>();
  const [editAttachmentBase, setEditAttachmentBase] = useState<WorkOrder>();
  const [openDelete, setOpenDelete] = useState<boolean>(false);
  const { tasksByWorkOrder } = useSelector((state) => state.tasks);
  const { locations, locationsHierarchy } = useSelector(
    (state) => state.locations
  );
  const { assetInfos } = useSelector((state) => state.assets);
  const [initialDueDate, setInitialDueDate] = useState<Date>(null);
  const locationParamObject =
    locations.content.find(
      (location) => location.id === Number(locationParam)
    ) ||
    locationsHierarchy.find(
      (location) => location.id === Number(locationParam)
    );
  const assetParamObject = assetInfos[assetParam]?.asset;
  const tasks = tasksByWorkOrder[currentWorkOrder?.id] ?? [];
  const [openDrawerFromUrl, setOpenDrawerFromUrl] = useState<boolean>(false);
  const [openDrawerForSingleWO, setOpenDrawerForSingleWO] =
    useState<boolean>(false);

  // Use the table state hook for TanStack Table
  const [criteria, setCriteria] = useState<SearchCriteria>(() => ({
    filterFields: loadFilterFields(filterStorageKey, DEFAULT_FILTER_FIELDS),
    pageSize: 10,
    pageNum: 0,
    sortField: 'updatedAt',
    direction: 'DESC'
  }));

  const {
    sorting,
    setSorting,
    pagination,
    setPagination,
    columnOrder,
    setColumnOrder,
    columnSizing,
    setColumnSizing,
    columnVisibility,
    setColumnVisibility,
    pinnedColumns,
    setPinnedColumns
  } = useTableState({
    prefix: `workOrder:${preferenceScope}:`,
    initialSorting: [{ id: 'updatedAt', desc: true }],
    initialPagination: {
      pageSize: 10,
      pageIndex: 0
    },
    setCriteria,
    fieldMapping
  });
  const [anchorEl, setAnchorEl] = React.useState<null | HTMLElement>(null);
  const openMenu = Boolean(anchorEl);
  const navigate = useNavigate();
  const { customFields, customFieldColumns } = useCustomFieldColumns<WorkOrder>(
    CustomFieldEntityType.WORK_ORDER
  );
  const handleOpenMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    setAnchorEl(event.currentTarget);
  };
  const handleCloseMenu = () => {
    setAnchorEl(null);
  };
  const handleDelete = (id: number) => {
    dispatch(deleteWorkOrder(id)).then(onDeleteSuccess).catch(onDeleteFailure);
    setOpenDelete(false);
  };
  const handleCopyWorkOrder = (workOrder: WorkOrder) => {
    setCopyWorkOrderData(workOrder);
    setOpenAddModal(true);
  };
  const handleOpenUpdate = (id: number) => {
    setEditAttachmentBase(
      currentWorkOrder?.id === id
        ? currentWorkOrder
        : workOrders.content.find((item) => item.id === id)
    );
    // important if there were actions like edit
    if (currentWorkOrder.id !== id) {
      setCurrentWorkOrder(
        workOrders.content.find((workOrder) => workOrder.id === id)
      );
    }
    setOpenUpdateModal(true);
  };
  const handleOpenDelete = (id: number) => {
    if (currentWorkOrder.id !== id) {
      setCurrentWorkOrder(
        workOrders.content.find((workOrder) => workOrder.id === id)
      );
    }
    setOpenDelete(true);
    setOpenDrawer(false);
  };
  const handleOpenDrawer = (workOrder: WorkOrder) => {
    setCurrentWorkOrder(workOrder);
    window.history.replaceState(
      null,
      'WorkOrder details',
      `/app/work-orders/${workOrder.id}`
    );
    setOpenDrawer(true);
  };

  const handleOpenDetails = (id: number) => {
    const foundWorkOrder = workOrders.content.find(
      (workOrder) => workOrder.id === id
    );
    if (foundWorkOrder) {
      handleOpenDrawer(foundWorkOrder);
    } else {
      setOpenDrawerFromUrl(false);
      setOpenDrawerForSingleWO(true);
      dispatch(getSingleWorkOrder(id)).catch(onSingleWorkOrderError);
    }
  };
  const handleCloseDetails = () => {
    window.history.replaceState(null, 'WorkOrder', `/app/work-orders`);
    setOpenDrawer(false);
    setOpenDrawerForSingleWO(false);
  };
  const onSingleWorkOrderError = () => {
    showSnackBar(t('wo_not_found_or_no_access'), 'error');
    handleCloseDetails();
  };
  const handleCloseFilterDrawer = () => setOpenFilterDrawer(false);
  useEffect(() => {
    setTitle(t('work_orders'));
  }, []);

  useEffect(() => {
    if (currentTab === 'workload') {
      dispatch(getUsersMini());
    }
  }, [currentTab]);

  const onFilterChange = (newFilters: FilterField[]) => {
    const newCriteria = { ...criteria };
    newCriteria.filterFields = newFilters;
    setCriteria(newCriteria);
    saveFilterFields(filterStorageKey, newFilters, QUERY_SEARCH_FIELDS);
  };
  useEffect(() => {
    if (workOrderId && isNumeric(workOrderId)) {
      setOpenDrawerForSingleWO(true);
      dispatch(getSingleWorkOrder(Number(workOrderId))).catch(
        onSingleWorkOrderError
      );
    }
  }, [workOrderId]);

  //see changes in ui on edit
  useEffect(() => {
    if (singleWorkOrder || workOrders.content.length) {
      const currentInContent = workOrders.content.find(
        (workOrder) => workOrder.id === currentWorkOrder?.id
      );
      const updatedWorkOrder = openDrawerForSingleWO
        ? singleWorkOrder ?? currentInContent
        : currentInContent;
      if (updatedWorkOrder) {
        if (openDrawerFromUrl) {
          setCurrentWorkOrder(updatedWorkOrder);
        } else {
          handleOpenDrawer(updatedWorkOrder);
          setOpenDrawerFromUrl(true);
        }
      }
    }
  }, [singleWorkOrder, workOrders.content]);

  useEffect(() => {
    if (locationParam || assetParam) {
      if (locationParam && isNumeric(locationParam)) {
        dispatch(getSingleLocation(Number(locationParam)));
      }
      if (assetParam && isNumeric(assetParam)) {
        dispatch(getSingleAsset(Number(assetParam)));
      }
    }
    if (viewParam === 'calendar') {
      setCurrentTab('calendar');
    }
    if (viewParam === 'workload') {
      setCurrentTab('workload');
    }
  }, []);

  useEffect(() => {
    const newParam = searchParams.get('new');

    if (newParam === 'true') {
      setOpenAddModal(true);

      const newParams = new URLSearchParams(searchParams);
      newParams.delete('new');

      setSearchParams(newParams);
    }
  }, [searchParams]);

  useEffect(() => {
    let shouldOpen1 = locationParam && locationParamObject;
    let shouldOpen2 = assetParam && assetParamObject;
    if (shouldOpen1 || shouldOpen2) {
      setOpenAddModal(true);
    }
  }, [locationParamObject, assetParamObject]);

  const formatValues = (values) => {
    const newValues = { ...values };
    newValues.assetStatus = newValues.assetStatus?.value ?? null;
    newValues.primaryUser = formatSelect(newValues.primaryUser);
    newValues.location = formatSelect(newValues.location);
    newValues.team = formatSelect(newValues.team);
    newValues.asset = formatSelect(newValues.asset);
    newValues.assignedTo = formatSelectMultiple(newValues.assignedTo);
    newValues.customers = formatSelectMultiple(newValues.customers);
    newValues.priority = newValues.priority ? newValues.priority.value : 'NONE';
    newValues.requiredSignature = Array.isArray(newValues.requiredSignature)
      ? newValues?.requiredSignature.includes('on')
      : newValues.requiredSignature;
    newValues.category = formatSelect(newValues.category);
    return formatCustomFields(newValues);
  };
  const onCreationSuccess = (newWorkOrder: WorkOrder) => {
    setOpenAddModal(false);
    if (copyWorkOrderData) handleOpenDetails(newWorkOrder.id);
    setCopyWorkOrderData(null);
    setCalendarRefreshTrigger((trigger) => trigger + 1);
    showSnackBar(t('wo_create_success'), 'success');
  };
  const onCreationFailure = (err) =>
    showSnackBar(getErrorMessage(err, t('wo_create_failure')), 'error');
  const onEditSuccess = () => {
    setOpenUpdateModal(false);
    setCalendarRefreshTrigger((trigger) => trigger + 1);
    showSnackBar(t('changes_saved_success'), 'success');
  };
  const onEditFailure = (err) => showSnackBar(t('wo_update_failure'), 'error');
  const onDeleteSuccess = () => {
    showSnackBar(t('wo_delete_success'), 'success');
  };
  const onDeleteFailure = (err) =>
    showSnackBar(t('wo_delete_failure'), 'error');

  const criteriaRef = useRef(criteria);
  criteriaRef.current = criteria;
  const debouncedQueryChange = useMemo(
    () =>
      debounce((event) => {
        onSearchQueryChange<WorkOrder>(
          event,
          criteriaRef.current,
          setCriteria,
          [...QUERY_SEARCH_FIELDS.values()]
        );
      }, 1300),
    []
  );
  useEffect(() => () => debouncedQueryChange.clear(), [debouncedQueryChange]);
  const [savedViewRevision, setSavedViewRevision] = useState(0);

  const getViewConfiguration = (): WorkOrderViewConfiguration => ({
    version: 1,
    filterFields: criteria.filterFields.filter((field) => !QUERY_SEARCH_FIELDS.has(field.field as Paths<WorkOrder>)),
    sorting,
    columnOrder,
    columnSizing,
    columnVisibility,
    pinnedColumns
  });

  const applySavedView = (view: WorkOrderViewConfiguration, name: string) => {
    debouncedQueryChange.clear();
    setSavedViewRevision((revision) => revision + 1);
    const nextSorting = view.sorting.filter(({ id }) =>
      Object.prototype.hasOwnProperty.call(fieldMapping, id)
    );
    const [sort] = nextSorting;
    setSorting(nextSorting);
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
    setColumnOrder(view.columnOrder);
    setColumnSizing(view.columnSizing);
    setColumnVisibility(view.columnVisibility);
    setPinnedColumns(view.pinnedColumns);
    setCriteria((previous) => ({
      ...previous,
      filterFields: completeSavedViewFilters(view.filterFields),
      pageNum: 0,
      sortField: sort ? fieldMapping[sort.id] : undefined,
      direction: sort ? (sort.desc ? 'DESC' : 'ASC') : undefined
    }));
    showSnackBar(t('saved_view_applied', { name }), 'success');
  };
  useEffect(() => {
    dispatch(getWorkOrders(criteria));
  }, [criteria]);

  const columnHelper = createColumnHelper<WorkOrder>();

  const columns: CustomDatagridColumn2<WorkOrder>[] = [
    columnHelper.accessor('customId', {
      id: 'customId',
      header: () => t('id'),
      cell: (info) => info.getValue() || '',
      size: 80
    }),
    columnHelper.accessor('status', {
      id: 'status',
      header: () => t('status'),
      cell: (info) => (
        <Box display="flex" flexDirection="row">
          <CircleTwoToneIcon
            fontSize="small"
            color={
              info.getValue() === 'IN_PROGRESS'
                ? 'success'
                : info.getValue() === 'ON_HOLD'
                ? 'warning'
                : info.getValue() === 'COMPLETE'
                ? 'info'
                : 'secondary'
            }
          />
          <Typography sx={{ ml: 1 }}>{t(info.getValue())}</Typography>
        </Box>
      ),
      size: 150
    }),
    columnHelper.accessor('title', {
      id: 'title',
      header: () => t('title'),
      cell: (info) => <Box sx={{ fontWeight: 'bold' }}>{info.getValue()}</Box>,
      size: 150
    }),
    columnHelper.accessor('priority', {
      id: 'priority',
      header: () => t('priority'),
      cell: (info) => <PriorityWrapper priority={info.getValue()} />,
      size: 120
    }),
    columnHelper.accessor('description', {
      id: 'description',
      header: () => t('description'),
      cell: (info) => info.getValue() || '',
      size: 300
    }),
    columnHelper.accessor(
      (row) => {
        const users = [];
        if (row.primaryUser) users.push(row.primaryUser);
        if (row.assignedTo) users.push(...row.assignedTo);
        return Array.from(new Map(users.map((u) => [u.id, u])).values());
      },
      {
        id: 'assignedTo',
        header: () => t('assigned_to'),
        cell: (info) => <UserAvatars users={info.getValue()} />,
        size: 170
      }
    ),
    columnHelper.accessor((row) => row.location?.name, {
      id: 'location',
      header: () => t('location_name'),
      cell: (info) => info.getValue() || '',
      meta: {
        uiConfigKey: 'locations'
      },
      size: 150
    }),
    columnHelper.accessor((row) => row.location?.address, {
      id: 'locationAddress',
      header: () => t('location_address'),
      cell: (info) => info.getValue() || '',
      meta: {
        uiConfigKey: 'locations'
      },
      size: 150
    }),
    columnHelper.accessor((row) => row.category?.name, {
      id: 'category',
      header: () => t('category'),
      cell: (info) => info.getValue() || '',
      size: 150
    }),
    columnHelper.accessor((row) => row.asset?.name, {
      id: 'asset',
      header: () => t('asset_name'),
      cell: (info) => info.getValue() || '',
      size: 150
    }),
    columnHelper.accessor('dueDate', {
      id: 'dueDate',
      header: () => t('due_date'),
      cell: (info) => getFormattedDate(info.getValue()),
      size: 150
    }),
    columnHelper.accessor(
      (row) => dayDiff(new Date(), new Date(row.createdAt)),
      {
        id: 'daysSinceCreated',
        header: () => t('days_since_creation'),
        cell: (info) => info.getValue() || '',
        size: 150
      }
    ),
    columnHelper.accessor('files', {
      id: 'files',
      header: () => t('files'),
      cell: (info) => info.getValue()?.length ?? 0,
      size: 80
    }),
    columnHelper.accessor(
      (row) => getUserNameById(row.parentRequest?.createdBy),
      {
        id: 'requestedBy',
        header: () => t('requested_by'),
        cell: (info) => info.getValue() || '',
        size: 150
      }
    ),
    columnHelper.accessor('completedOn', {
      id: 'completedOn',
      header: () => t('completed_on'),
      cell: (info) => getFormattedDate(info.getValue()),
      size: 140
    }),
    columnHelper.accessor('updatedAt', {
      id: 'updatedAt',
      header: () => t('updated_at'),
      cell: (info) => getFormattedDate(info.getValue()),
      size: 140
    }),
    columnHelper.accessor('createdAt', {
      id: 'createdAt',
      header: () => t('created_at'),
      cell: (info) => getFormattedDate(info.getValue()),
      size: 140
    })
  ];

  const defaultFields: Array<IField> = [
    {
      name: 'title',
      type: 'text',
      label: t('title'),
      placeholder: t('wo.title_description'),
      required: true
    },
    {
      name: 'description',
      type: 'text',
      label: t('description'),
      placeholder: t('description'),
      multiple: true
    },
    {
      name: 'image',
      type: 'file',
      fileType: 'image',
      label: t('image')
    },
    {
      name: 'location',
      type: 'select',
      type2: 'location',
      label: t('location'),
      placeholder: t('select_location')
    },
    {
      name: 'asset',
      type: 'select',
      type2: 'asset',
      label: t('asset'),
      placeholder: t('select_asset'),
      relatedFields: [{ field: 'location' }]
    },
    {
      name: 'assetStatus',
      type: 'select',
      label: t('asset_status'),
      placeholder: t('select_asset_status'),
      items: assetStatuses.map((assetStatus) => ({
        label: t(assetStatus.status),
        value: assetStatus.status
      }))
    },
    {
      name: 'dueDate',
      type: 'date',
      label: t('due_date')
    },
    {
      name: 'estimatedStartDate',
      type: 'date',
      label: t('estimated_start_date')
    },
    {
      name: 'estimatedDuration',
      type: 'number',
      label: t('estimated_duration'),
      placeholder: t('hours')
    },
    {
      name: 'priority',
      type: 'select',
      label: t('priority'),
      type2: 'priority'
    },
    {
      name: 'category',
      type: 'select',
      label: t('category'),
      type2: 'category',
      category: 'work-order-categories'
    },
    {
      name: 'primaryUser',
      type: 'select',
      label: t('primary_worker'),
      type2: 'user'
    },
    {
      name: 'assignedTo',
      type: 'select',
      label: t('additional_workers'),
      type2: 'user',
      multiple: true
    },
    {
      name: 'customers',
      type: 'select',
      label: t('customers'),
      type2: 'customer',
      multiple: true
    },
    {
      name: 'team',
      type: 'select',
      type2: 'team',
      label: t('team'),
      placeholder: t('select_team')
    },
    {
      name: 'tasks',
      type: 'select',
      type2: 'task',
      label: t('tasks'),
      placeholder: t('select_tasks')
    },
    {
      name: 'files',
      type: 'file',
      multiple: true,
      label: t('files'),
      fileType: 'file'
    },
    {
      name: 'requiredSignature',
      type: 'switch',
      label: t('requires_signature')
    },
    ...getCustomFieldsIFields(customFields, CustomFieldEntityType.WORK_ORDER)
  ];
  const defaultShape: { [key: string]: any } = {
    title: Yup.string().required(t('required_wo_title')),
    ...getCustomFieldsRequiredShape(
      customFields,
      CustomFieldEntityType.WORK_ORDER,
      t
    )
  };
  const getFieldsAndShapes = (): [Array<IField>, { [key: string]: any }] => {
    return getWOFieldsAndShapes(defaultFields, defaultShape);
  };
  const renderWorkOrderAddModal = () => (
    <Dialog
      fullWidth
      maxWidth="md"
      open={openAddModal}
      onClose={() => {
        if (creationInFlight.current) return;
        if (isFormDirty) {
          setOpenDiscardDialog(true);
        } else {
          setOpenAddModal(false);
          setCopyWorkOrderData(null);
        }
      }}
    >
      <DialogTitle
        sx={{
          p: 3
        }}
      >
        <Typography variant="h4" gutterBottom>
          {copyWorkOrderData ? t('copy_wo') : t('add_wo')}
        </Typography>
        <Typography variant="subtitle2">{t('add_wo_description')}</Typography>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{
          p: 3
        }}
      >
        <Box>
          {templateStatus === 'failed' && (
            <Alert severity="error" action={<Button onClick={() => dispatch(fetchWorkOrderTemplates(templateScope))}>{t('try_again')}</Button>}>
              {t('work_order_templates_load_failed')}
            </Alert>
          )}
          {currentTemplates.length > 0 && (
            <TextField
              select
              fullWidth
              margin="normal"
              label={t('work_order_template')}
              required={templateRequired}
              disabled={creatingWorkOrder}
              value={templateId ?? ''}
              onChange={(event) => {
                if (creationInFlight.current) return;
                if (isFormDirty && !window.confirm(t('work_order_template_replace'))) return;
                setIsFormDirty(false);
                setTemplateId(event.target.value ? Number(event.target.value) : undefined);
              }}
            >
              <MenuItem value="" disabled={templateRequired}>{t('no_work_order_template')}</MenuItem>
              {currentTemplates.map((template) => (
                <MenuItem key={template.id} value={template.id}>{template.name}</MenuItem>
              ))}
            </TextField>
          )}
          <Form
            key={templateId ?? 'no-template'}
            fields={selectedTemplate ? [
              ...getFieldsAndShapes()[0],
              { name: 'plannedParts', label: t('parts'), type: 'partQuantity' }
            ] : getFieldsAndShapes()[0]}
            validation={Yup.object().shape(getFieldsAndShapes()[1])}
            isButtonEnabled={() => templateStatus === 'ready' && (!templateRequired || Boolean(selectedTemplate))}
            submitText={t('add')}
            values={
              selectedTemplate
                ? {
                    ...templateFormValues(selectedTemplate),
                    priority: { label: getPriorityLabel(selectedTemplate.priority, t), value: selectedTemplate.priority },
                    estimatedDuration: 1,
                    requiredSignature: false,
                    dueDate: initialDueDate,
                    asset: assetParamObject
                      ? { label: assetParamObject.name, value: assetParamObject.id }
                      : null,
                    location: locationParamObject
                      ? { label: locationParamObject.name, value: locationParamObject.id }
                      : null
                  }
                : copyWorkOrderData
                ? {
                    ...copyWorkOrderData,
                    tasks: tasks.map((task) => ({
                      ...task,
                      id: randomInt(),
                      taskBase: { ...task.taskBase, id: null }
                    })),
                    ...getWOBaseValues(t, copyWorkOrderData),
                    id: null
                  }
                : {
                    requiredSignature: false,
                    dueDate: initialDueDate,
                    asset: assetParamObject
                      ? {
                          label: assetParamObject.name,
                          value: assetParamObject.id
                        }
                      : null,
                    location: locationParamObject
                      ? {
                          label: locationParamObject.name,
                          value: locationParamObject.id
                        }
                      : null,
                    estimatedDuration: 1
                  }
            }
            onChange={() => setIsFormDirty(true)}
            onSubmit={async (values) => {
              if (creationInFlight.current) return;
              setIsFormDirty(false);
              if (workOrders.totalElements === 0)
                fireGa4Event('first_wo_creation');
              let formattedValues = formatValues(values);
              if (selectedTemplate) {
                const templateTasks = serializeTemplateTasks(values.tasks);
                const plannedParts = serializeTemplateParts(values.plannedParts);
                if (templateTasks.some((task) => String(task.taskType) === 'METER') ||
                    plannedParts.some((part) => !Number.isFinite(part.quantity) || part.quantity <= 0)) {
                  showSnackBar(t('work_order_template_invalid_lines'), 'error');
                  return;
                }
                formattedValues = { ...formattedValues, templateId: selectedTemplate.id, templateTasks, plannedParts };
                delete formattedValues.tasks;
              }
              creationInFlight.current = true;
              setCreatingWorkOrder(true);
              try {
                const uploadedFiles = await uploadFiles(
                  formattedValues.files,
                  formattedValues.image
                );

                const imageAndFiles = getImageAndFiles(uploadedFiles);
                formattedValues = {
                  ...formattedValues,
                  image: imageAndFiles.image,
                  files: imageAndFiles.files
                };

                const newWo: WorkOrder = await dispatch(
                  addWorkOrder(formattedValues)
                );
                onCreationSuccess(newWo);
              } catch (err) {
                onCreationFailure(err);
                throw err;
              } finally {
                creationInFlight.current = false;
                setCreatingWorkOrder(false);
              }
            }}
          />
        </Box>
      </DialogContent>
      <ConfirmDialog
        open={openDiscardDialog}
        onCancel={() => setOpenDiscardDialog(false)}
        onConfirm={() => {
          setOpenDiscardDialog(false);
          setOpenAddModal(false);
          setCopyWorkOrderData(null);
          setIsFormDirty(false);
        }}
        confirmText={t('discard_changes')}
        question={t('discard_changes_question')}
      />
    </Dialog>
  );
  const renderWorkOrderUpdateModal = () => (
    <Dialog
      fullWidth
      maxWidth="md"
      open={openUpdateModal}
      onClose={() => setOpenUpdateModal(false)}
    >
      <DialogTitle
        sx={{
          p: 3
        }}
      >
        <Typography variant="h4" gutterBottom>
          {t('Edit Work Order')}
        </Typography>
        <Typography variant="subtitle2">
          {t('Fill in the fields below to update the Work Order')}
        </Typography>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{
          p: 3
        }}
      >
        <Box>
          <Form
            fields={getFieldsAndShapes()[0]}
            validation={Yup.object().shape(getFieldsAndShapes()[1])}
            submitText={t('save')}
            values={{
              ...currentWorkOrder,
              tasks,
              ...getWOBaseValues(t, currentWorkOrder)
            }}
            onChange={({ field, e }) => {}}
            onSubmit={async (values) => {
              let formattedValues = formatValues(values);

              try {
                const imageAndFiles = await handleFileUpload(
                  {
                    files: formattedValues.files.filter((file) => !file.id),
                    image: formattedValues.image
                  },
                  uploadFiles
                );

                formattedValues = workOrderAttachmentChanges(
                  {
                    ...formattedValues,
                    image: imageAndFiles.image,
                    files: [
                      ...formattedValues.files
                        .filter((file) => file.id)
                        .map((file) => ({ id: file.id })),
                      ...imageAndFiles.files
                    ]
                  },
                  editAttachmentBase ?? currentWorkOrder
                );

                await dispatch(
                  //TODO editTask
                  patchTasksOfWorkOrder(
                    currentWorkOrder?.id,
                    formattedValues.tasks.map((task) => {
                      return {
                        ...task.taskBase,
                        options: task.taskBase.options.map(
                          (option) => option.label
                        )
                      };
                    })
                  )
                );

                await dispatch(
                  editWorkOrder(currentWorkOrder?.id, formattedValues)
                );

                await onEditSuccess();
              } catch (err) {
                onEditFailure(err);
                throw err; // Re-throw to maintain the rejection behavior
              }
            }}
          />
        </Box>
      </DialogContent>
    </Dialog>
  );
  const exportMenuItems: { key: ExportEntityType; label: string }[] = [
    { key: 'work-orders', label: 'export_work_orders' },
    { key: 'costs-times', label: 'export_cost_and_time' }
  ];
  const renderMenu = () => (
    <Menu
      id="basic-menu"
      anchorEl={anchorEl}
      open={openMenu}
      onClose={handleCloseMenu}
      MenuListProps={{
        'aria-labelledby': 'basic-button'
      }}
    >
      {hasViewOtherPermission(PermissionEntity.WORK_ORDERS) &&
        exportMenuItems.map((item) => (
          <MenuItem
            key={item.key}
            disabled={loadingExport[item.key]}
            onClick={async () => {
              try {
                await exportEntity(item.key);
              } catch (error) {
                showSnackBar(t('Export failed'), 'error');
              }
              handleCloseMenu();
            }}
          >
            <Stack spacing={2} direction="row">
              {loadingExport[item.key] && <CircularProgress size="1rem" />}
              <Typography>{t(item.label)}</Typography>
            </Stack>
          </MenuItem>
        ))}
    </Menu>
  );
  return (
    <>
      <Helmet>
        <title>{t('work_orders')}</title>
      </Helmet>
      <Box justifyContent="center" alignItems="stretch" paddingX={4}>
        <Box
          my={1}
          display="flex"
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
        >
          <Tabs
            onChange={handleTabsChange}
            value={currentTab}
            variant="scrollable"
            scrollButtons="auto"
            textColor="primary"
            indicatorColor="primary"
          >
            {tabs
              .filter((tab) => !tab.hidden)
              .map((tab) =>
                tab.disabled ? (
                  <Tooltip
                    title={
                      tab.requiresUpgrade ? t('upgrade_now') : t('Coming Soon')
                    }
                    placement="top"
                  >
                    <span>
                      <Tab
                        key={tab.value}
                        label={tab.label}
                        value={tab.value}
                        disabled={tab.disabled}
                      />
                    </span>
                  </Tooltip>
                ) : (
                  <Tab key={tab.value} label={tab.label} value={tab.value} />
                )
              )}
          </Tabs>
          <Stack direction={'row'} alignItems="center" spacing={1}>
            <IconButton onClick={handleOpenMenu} color="primary">
              <MoreVertTwoToneIcon />
            </IconButton>
            {hasCreatePermission(PermissionEntity.WORK_ORDERS) && (
              <SplitButton
                onMainClick={() => setOpenAddModal(true)}
                startIcon={<AddTwoToneIcon />}
                sx={{ mx: 6, my: 1 }}
                label={t('work_order')}
                menuItems={
                  hasViewPermission(PermissionEntity.SETTINGS) &&
                  hasFeature(PlanFeature.IMPORT_CSV)
                    ? [
                        {
                          label: t('import_from_spreadsheet'),
                          onClick: () => navigate('/app/imports/work-orders')
                        }
                      ]
                    : []
                }
              />
            )}
          </Stack>
        </Box>
        <Card
          sx={{
            py: 2,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center'
          }}
        >
          {currentTab === 'list' && (
            <Stack
              sx={{ ml: 1 }}
              direction="row"
              spacing={1}
              justifyContent={'flex-start'}
              width={'95%'}
            >
              <Button
                onClick={() => setOpenFilterDrawer(true)}
                sx={{
                  '& .MuiButton-startIcon': { margin: '0px' },
                  minWidth: 0
                }}
                variant={
                  _.isEqual(
                    normalizeFields(criteria.filterFields),
                    normalizeFields(DEFAULT_FILTER_FIELDS)
                  )
                    ? 'outlined'
                    : 'contained'
                }
                startIcon={<FilterAltTwoToneIcon />}
              />
              <EnumFilter
                filterFields={criteria.filterFields}
                onChange={onFilterChange}
                completeOptions={PRIORITY_OPTIONS}
                fieldName="priority"
                icon={<SignalCellularAltTwoToneIcon />}
              />
              <EnumFilter
                filterFields={criteria.filterFields}
                onChange={onFilterChange}
                completeOptions={STATUS_OPTIONS}
                fieldName="status"
                icon={<CircleTwoToneIcon />}
              />
              {user.superAccountRelations.length > 0 && (
                <CompanyFilter
                  filterFields={criteria.filterFields}
                  onChange={onFilterChange}
                  superAccountRelations={user.superAccountRelations}
                  icon={<BusinessTwoToneIcon />}
                />
              )}
              <SearchInput key={savedViewRevision} onChange={debouncedQueryChange} />
              {hasViewPermission(PermissionEntity.WORK_ORDERS) && (
                <SavedViews
                  scope={preferenceScope}
                  getConfiguration={getViewConfiguration}
                  onApply={applySavedView}
                />
              )}
            </Stack>
          )}
          <Divider sx={{ mt: 1 }} />
          <Box sx={{ width: '95%' }}>
            {currentTab === 'list' ? (
              <CustomDatagrid2
                columns={[...columns, ...customFieldColumns]}
                data={workOrders.content}
                loading={loadingGet}
                pagination={pagination}
                onPaginationChange={setPagination}
                totalRows={workOrders.totalElements}
                pageSizeOptions={[10, 20, 50]}
                sorting={sorting}
                onSortingChange={setSorting}
                columnOrder={columnOrder}
                onColumnOrderChange={setColumnOrder}
                columnSizing={columnSizing}
                onColumnSizingChange={setColumnSizing}
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={setColumnVisibility}
                onRowClick={(row) => handleOpenDetails(row.id)}
                noRowsMessage={t('noRows.wo.message')}
                noRowsAction={t('noRows.wo.action')}
                enableColumnReordering
                enableColumnResizing
                pinnedColumns={pinnedColumns}
                onPinnedColumnsChange={setPinnedColumns}
              />
            ) : currentTab === 'calendar' ? (
              <WorkOrderCalendar
                handleAddWorkOrder={(date: Date) => {
                  setInitialDueDate(date);
                  setOpenAddModal(true);
                }}
                handleOpenDetails={(id, type) => {
                  if (type === 'WORK_ORDER') handleOpenDetails(id);
                  else navigate(getPreventiveMaintenanceUrl(id));
                }}
                companyId={
                  criteria.filterFields.find((ff) => ff.field === 'company')
                    ?.values?.[0] ?? null
                }
                eventsRefreshTrigger={calendarRefreshTrigger}
              />
            ) : (
              <WorkloadView
                handleOpenDetails={(id, type) => {
                  if (type === 'WORK_ORDER') handleOpenDetails(id);
                  else navigate(getPreventiveMaintenanceUrl(id));
                }}
              />
            )}
          </Box>
        </Card>
      </Box>
      {renderWorkOrderAddModal()}
      {renderWorkOrderUpdateModal()}
      <Drawer
        anchor="right"
        open={openDrawer}
        onClose={handleCloseDetails}
        PaperProps={{
          sx: { width: { xs: '90%', sm: '70%', md: '50%' } }
        }}
      >
        <WorkOrderDetails
          workOrder={currentWorkOrder}
          onEdit={handleOpenUpdate}
          tasks={tasks}
          onDelete={handleOpenDelete}
          onCopy={handleCopyWorkOrder}
          onClose={handleCloseDetails}
        />
      </Drawer>
      <Drawer
        anchor="left"
        open={openFilterDrawer}
        onClose={handleCloseFilterDrawer}
        PaperProps={{
          sx: { width: '30%' }
        }}
      >
        <MoreFilters
          filterFields={criteria.filterFields}
          onFilterChange={onFilterChange}
          onClose={handleCloseFilterDrawer}
          onReset={() => {
            onFilterChange(DEFAULT_FILTER_FIELDS);
            handleCloseFilterDrawer();
          }}
        />
      </Drawer>
      <ConfirmDialog
        open={openDelete}
        onCancel={() => {
          setOpenDelete(false);
          setOpenDrawer(true);
        }}
        onConfirm={() => handleDelete(currentWorkOrder?.id)}
        confirmText={t('to_delete')}
        question={t('confirm_delete_wo')}
      />
      {renderMenu()}
    </>
  );
}

export default function ScopedWorkOrders() {
  const { user } = useAuth();
  if (!user) return null;
  const scope = `${user.companyId}:${user.id}`;
  return <WorkOrders key={scope} preferenceScope={scope} />;
}
