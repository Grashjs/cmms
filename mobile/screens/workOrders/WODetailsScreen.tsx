import {
  Alert,
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput as RNTextInput
} from 'react-native';
import { useMentions } from 'react-native-controlled-mentions';
import { useIsFocused } from '@react-navigation/native';
import { View } from '../../components/Themed';
import { RootStackParamList, RootStackScreenProps } from '../../types';
import {
  Button,
  Dialog,
  Divider,
  FAB,
  IconButton,
  List,
  Portal,
  ProgressBar,
  Provider,
  Text,
  TextInput,
  useTheme
} from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import * as React from 'react';
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react';
import { CompanySettingsContext } from '../../contexts/CompanySettingsContext';
import Tag from '../../components/Tag';
import { getPriorityColor, getStatusColor } from '../../utils/overall';
import { PermissionEntity } from '../../models/role';
import useAuth from '../../hooks/useAuth';
import { controlTimer, getLabors } from '../../slices/labor';
import { useDispatch, useSelector } from '../../store';
import { durationToHours } from '../../utils/formatters';
import {
  editWOPartQuantities,
  getPartQuantitiesByWorkOrder
} from '../../slices/partQuantity';
import { getAdditionalCosts } from '../../slices/additionalCost';
import { getRelations } from '../../slices/relation';
import Relation, { relationTypes } from '../../models/relation';
import { getTasks } from '../../slices/task';
import { CustomSnackBarContext } from '../../contexts/CustomSnackBarContext';
import {
  changeWorkOrderStatus,
  deleteWorkOrder,
  editWorkOrder,
  getPDFReport,
  getWorkOrderDetails
} from '../../slices/workOrder';
import { PlanFeature } from '../../models/subscriptionPlan';
import PartQuantities from '../../components/PartQuantities';
import AdditionalCostsCard from './components/AdditionalCostsCard';
import AdditionalTimesCard from './components/AdditionalTimesCard';
import { SheetManager } from 'react-native-actions-sheet';
import LoadingDialog from '../../components/LoadingDialog';
import WorkOrder, {
  isWorkOrderAssignedTo,
  WorkOrderStatus,
  WorkOrderStatusGuard
} from '../../models/workOrder';
import Labor from '../../models/labor';
import { AudioPlayer } from '../../components/AudioPlayer';
import { Task } from '../../models/tasks';
import { getErrorMessage } from '../../utils/api';
import { matchesSearch } from '../../utils/search';
import ImageView from 'react-native-image-viewing';
import { getCustomFieldValuesForDetails } from '../../models/form';
import CommentItem from '../../components/CommentItem';
import { downloadFile } from '../../utils/fileDownload';
import { getCommentsByWorkOrder } from '../../slices/comment';
import { getUsersMini } from '../../slices/user';
import { TriggersConfig } from 'react-native-controlled-mentions/dist/types/types';
import { useHeaderHeight } from '@react-navigation/elements';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useOffline } from '../../offline/OfflineProvider';
import { useOfflineTime } from '../../offline/useOfflineTime';
import { useOfflineStatus } from '../../offline/useOfflineStatus';
import { canEditWorkOrderCreation, isStatusOperation, OfflineError } from '../../offline/types';
import { offlineErrorKey } from '../../offline/errors';
import { OfflineTimePanel } from '../../offline/components/OfflineTimePanel';
import {
  useOfflineWorkOrder,
  usePendingWork,
  useWorkOrderCreations,
  useWorkOrderId
} from '../../offline/hooks';
import {
  OfflineStatus,
  OfflineWorkPanel
} from '../../offline/components/OfflineWorkPanel';
import { OfflineCommentOperations } from '../../offline/components/OfflineCommentOperations';
import { useOfflineCommentComposer } from '../../offline/useOfflineCommentComposer';
import { OfflineFileItem } from '../../offline/components/OfflineFileItem';
import FileUpload from '../../components/FileUpload';
import {
  assertSessionGeneration,
  sessionGeneration
} from '../../offline/sessionBridge';

const getRemainingTasksLength = (tasks: Task[]): number => {
  const SECONDS_MS = 5_000;

  const mappedTasks = tasks.map((task) => {
    const createdAt = new Date(task.createdAt).getTime();
    const updatedAt = new Date(task.updatedAt).getTime();

    const updatedAfterMoreThanThreshold = updatedAt - createdAt > SECONDS_MS;

    return {
      ...task,
      updatedAfterMoreThanThreshold
    };
  });

  return mappedTasks.filter(
    (task) => !task.value || !task.updatedAfterMoreThanThreshold
  ).length;
};
const triggersConfig: TriggersConfig<'mention'> = {
  mention: {
    trigger: '@',
    pattern: /(@\[[^\]]+\]\(user:[^)]+\))/g,
    isInsertSpaceAfterMention: true,
    textStyle: { fontWeight: 'bold', color: 'blue' },
    getTriggerData: (match: string) => {
      const result = match.match(/@\[(.*?)\]\(user:(.*?)\)/);
      return {
        original: match,
        trigger: '@',
        name: result?.[1] ?? '',
        id: result?.[2] ?? ''
      };
    },
    getTriggerValue: (suggestion) =>
      `@[${suggestion.name}](user:${suggestion.id})`
  }
};
export default function WODetailsScreen({
  navigation,
  route
}: RootStackScreenProps<'WODetails'>) {
  const { workOrderProp, openedFromPush } = route.params;
  const offline = useOffline();
  const id = useWorkOrderId(route.params.id);
  const localCreation = useWorkOrderCreations(id < 0).find(
    (item) => item.localId === id
  );
  const focused = useIsFocused();
  const preparationRequested = useRef<number | null>(null);
  const generationAtOpen = useRef(sessionGeneration());
  const prepared = useOfflineWorkOrder(id);
  const pendingWork = usePendingWork(id);
  const isPrepared = offline.prepared.some((item) => item.id === id);
  const localWorkOnly = !!route.params.localWorkOnly && !isPrepared;
  const connectedAvailable =
    !localWorkOnly &&
    id > 0 &&
    (!offline.enabled || offline.networkAvailable) &&
    (!isPrepared || !!prepared?.available);
  const { workOrderInfos, loadingGet } = useSelector(
    (state) => state.workOrders
  );
  const workOrder = isPrepared
    ? prepared?.workOrder
    : workOrderInfos[id]?.workOrder ?? workOrderProp;
  const {
    hasEditPermission,
    user,
    companySettings,
    hasFeature,
    hasCreatePermission,
    hasViewPermission
  } = useAuth();
  const preparationTarget = workOrderProp ?? workOrder;
  useEffect(() => {
    if (
      !focused ||
      !offline.initialized ||
      !offline.enabled ||
      localWorkOnly ||
      openedFromPush ||
      !preparationTarget ||
      preparationRequested.current === id ||
      generationAtOpen.current !== sessionGeneration()
    )
      return;
    if (
      isPrepared ||
      preparationTarget.archived ||
      preparationTarget.status === 'COMPLETE' ||
      (user &&
        isWorkOrderAssignedTo(preparationTarget, user.id) &&
        offline.prepareOnOpen(id))
    )
      preparationRequested.current = id;
  }, [
    focused,
    offline.initialized,
    offline.enabled,
    offline.readable,
    localWorkOnly,
    openedFromPush,
    id,
    preparationTarget,
    isPrepared,
    user?.id
  ]);
  const { t } = useTranslation();
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const [runningTimerDuration, setRunningTimerDuration] = useState<string>();
  const { workOrderConfiguration, generalPreferences } = companySettings;
  const [loading, setLoading] = useState<boolean>(false);
  const theme = useTheme();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const scrollViewRef = useRef<ScrollView>(null);
  const [isImageViewerOpen, setIsImageViewerOpen] = useState<boolean>(false);
  const dispatch = useDispatch();
  const { partQuantitiesByWorkOrder, loadingPartQuantities } = useSelector(
    (state) => state.partQuantities
  );
  const partQuantities = partQuantitiesByWorkOrder[id] ?? [];
  const { relationsByWorkOrder, loadingRelations } = useSelector(
    (state) => state.relations
  );
  const { tasksByWorkOrder, loadingTasks } = useSelector(
    (state) => state.tasks
  );
  const tasks = isPrepared ? prepared?.tasks ?? [] : tasksByWorkOrder[id] ?? [];
  const currentWorkOrderRelations = relationsByWorkOrder[id] ?? [];
  const { costsByWorkOrder, loadingCosts } = useSelector(
    (state) => state.additionalCosts
  );
  const { timesByWorkOrder, loadingLabors } = useSelector(
    (state) => state.labors
  );
  const offlineTime = useOfflineTime(id, isPrepared);
  const offlineStatus = useOfflineStatus(id, isPrepared);
  const pendingClosure = offlineStatus.view?.operations.find(
    (operation) =>
      operation.request.type === 'CHANGE_WORK_ORDER_STATUS' &&
      operation.request.statusChange.status === 'COMPLETE' &&
      !['APPLIED', 'ABANDONED'].includes(operation.status)
  );
  const localClosure =
    pendingClosure &&
    isStatusOperation(pendingClosure.request) &&
    ['QUEUED', 'SENDING', 'UNKNOWN'].includes(pendingClosure.status)
      ? pendingClosure.request.statusChange
      : null;
  const completed = workOrder?.status === 'COMPLETE';
  const closureFeedback = completed
    ? workOrder?.feedback
    : localClosure?.feedback;
  const closureSignature = completed
    ? workOrder?.signature
    : localClosure?.signature;
  const lastStatusRequest = offlineStatus.view?.operations
    .filter(
      (operation) =>
        ['QUEUED', 'SENDING', 'UNKNOWN'].includes(operation.status) ||
        (operation.status === 'APPLIED' &&
          !operation.snapshotConfirmed &&
          operation.receipt?.statusResult?.revision >
            offlineStatus.view.serverRevision)
    )
    .slice(-1)[0];
  const selectedStatus =
    isPrepared &&
    lastStatusRequest &&
    isStatusOperation(lastStatusRequest.request)
      ? lastStatusRequest.request.statusChange.status
      : workOrder?.status;
  const labors = isPrepared
    ? offlineTime.view?.labors ?? []
    : timesByWorkOrder[id] ?? [];
  const primaryTime = labors.find(
    (labor) => labor.logged && labor.assignedTo?.id === user.id
  );
  const additionalCosts = costsByWorkOrder[id] ?? [];
  const runningTimer = isPrepared
    ? offlineTime.running
    : primaryTime?.status === 'RUNNING';
  const [controllingTime, setControllingTime] = useState<boolean>(false);
  const { getFormattedDate, getUserNameById, getFormattedCurrency } =
    useContext(CompanySettingsContext);
  const [isExtended, setIsExtended] = React.useState(true);
  const [commentFocused, setCommentFocused] = useState(false);
  const { commentsByWorkOrder, loadingComments, loadingCreate } = useSelector(
    (state) => state.comments
  );
  const { usersMini } = useSelector((state) => state.users);
  const comments = isPrepared
    ? prepared?.comments ?? []
    : commentsByWorkOrder[id] ?? [];
  const canComposeComment = isPrepared
    ? offline.writable && !!prepared?.available && !!prepared.canComment
    : connectedAvailable &&
      hasEditPermission(PermissionEntity.WORK_ORDERS, workOrder);

  const {
    commentContent,
    commentRefreshPending,
    submittingComment,
    commentFiles,
    changeCommentContent,
    handleCommentSubmit,
    pickCommentFile,
    removeCommentFile,
    confirmCommentRefresh,
    removeLocalCommentFile,
    importCommentFiles
  } = useOfflineCommentComposer({
    id,
    routeId: route.params.id,
    isPrepared,
    prepared,
    connectedAvailable,
    canComposeComment
  });

  const statuses = ['OPEN', 'ON_HOLD', 'IN_PROGRESS', 'COMPLETE']
    .filter((status) =>
      id > 0 || status !== 'COMPLETE' || offlineStatus.view?.completionRulesAvailable
    )
    .map((status) => ({ value: status, label: t(status) }));
  const [openDelete, setOpenDelete] = React.useState(false);
  const [openArchive, setOpenArchive] = React.useState(false);
  const remainingTasksLength = getRemainingTasksLength(tasks);
  const loadingDetails =
    loadingPartQuantities[id] ||
    loadingTasks[id] ||
    loadingCosts[id] ||
    loadingLabors[id] ||
    loadingRelations[id];
  const fieldsToRender: {
    label: string;
    value: string | number;
    isLink?: boolean;
  }[] = [
    {
      label: t('description'),
      value: workOrder?.description
    },
    {
      label: t('due_date'),
      value: getFormattedDate(workOrder?.dueDate)
    },
    {
      label: t('estimated_start_date'),
      value: getFormattedDate(workOrder?.estimatedStartDate)
    },
    {
      label: t('estimated_duration'),
      value: !!workOrder?.estimatedDuration
        ? t('estimated_hours_in_text', { hours: workOrder?.estimatedDuration })
        : null
    },
    {
      label: t('category'),
      value: workOrder?.category?.name
    },
    {
      label: t('created_at'),
      value: getFormattedDate(workOrder?.createdAt)
    },
    ...getCustomFieldValuesForDetails(
      workOrder?.customFieldValues,
      getFormattedDate
    )
  ];
  const touchableFields: {
    label: string;
    value: string | number;
    link: { route: keyof RootStackParamList; id: number };
    permissionEntity: PermissionEntity;
    address?: string;
  }[] = [
    {
      label: t('asset'),
      value: workOrder?.asset?.name,
      link: { route: 'AssetDetails', id: workOrder?.asset?.id },
      permissionEntity: PermissionEntity.ASSETS
    },
    {
      label: t('location'),
      value: workOrder?.location?.name,
      link: { route: 'LocationDetails', id: workOrder?.location?.id },
      permissionEntity: PermissionEntity.LOCATIONS,
      address: workOrder?.location?.address
    },
    {
      label: t('team'),
      value: workOrder?.team?.name,
      link: { route: 'TeamDetails', id: workOrder?.team?.id },
      permissionEntity: PermissionEntity.PEOPLE_AND_TEAMS
    },
    {
      label: t('primary_worker'),
      value: workOrder?.primaryUser
        ? `${workOrder.primaryUser.firstName} ${workOrder.primaryUser.lastName}`
        : null,
      link: { route: 'UserDetails', id: workOrder?.primaryUser?.id },
      permissionEntity: PermissionEntity.PEOPLE_AND_TEAMS
    }
  ];
  const getInfos = (refreshPrepared = true) => {
    if (
      id < 0 ||
      localWorkOnly ||
      !offline.initialized ||
      (offline.enabled && !offline.networkAvailable)
    )
      return;
    if (isPrepared) {
      if (refreshPrepared) {
        const generation = sessionGeneration();
        void offline
          .refresh(id)
          .then(() => {
            confirmCommentRefresh(generation);
          })
          .catch(offline.reportError);
      }
    } else if (!workOrderProp)
      dispatch(getWorkOrderDetails(id)).catch(offline.reportError);
    // Status changes need the observed timer identities even in simplified view.
    if (!isPrepared) dispatch(getLabors(id));
    if (!generalPreferences.simplifiedWorkOrder) {
      dispatch(getPartQuantitiesByWorkOrder(id));
      dispatch(getAdditionalCosts(id));
      dispatch(getRelations(id));
    }
    if (!isPrepared) dispatch(getTasks(id));
  };
  useEffect(() => {
    const canEditLocal =
      offline.writable && prepared?.available &&
      canEditWorkOrderCreation(localCreation) &&
      hasEditPermission(PermissionEntity.WORK_ORDERS, workOrder);
    navigation.setOptions({
      headerRight: () => {
        return workOrder &&
        (canEditLocal || (connectedAvailable && !loadingTasks[id])) && (
          <Pressable
            onPress={() => {
              SheetManager.show('work-order-details-sheet', {
                payload: {
                  onEdit: async () => {
                    const generation = generationAtOpen.current;
                    try {
                      assertSessionGeneration(generation);
                      // A missing canonical task must not become an accidental deletion.
                      const canonicalTasks = isPrepared && connectedAvailable
                        ? await Promise.all(tasks.map(async (task) => {
                            const view = await offline.repository?.getTask(task.id);
                            if (!view?.serverTask || !view.available)
                              throw new OfflineError('TARGET_UNAVAILABLE');
                            return view.serverTask;
                          }))
                        : tasks;
                      assertSessionGeneration(generation);
                      navigation.navigate('EditWorkOrder', { workOrder, tasks: canonicalTasks });
                    } catch (error) {
                      offline.reportError(error);
                    }
                  },
                  onOpenArchive: connectedAvailable ? () => {
                    setOpenArchive(true);
                  } : undefined,
                  onDelete: connectedAvailable ? () => {
                    setOpenDelete(true);
                  } : undefined,
                  onGenerateReport: connectedAvailable ? onGenerateReport : undefined,
                  workOrder
                }
              });
            }}
          >
            <IconButton icon="dots-vertical" />
          </Pressable>
        );
      }
    });
    //LogBox.ignoreLogs(['VirtualizedLists should never be nested']);
  }, [loadingTasks, workOrder, tasks, connectedAvailable, isPrepared, offline.repository, offline.writable, localCreation, prepared?.available, hasEditPermission]);

  const previousCopy = useRef({ id, isPrepared });
  useEffect(() => {
    const justPrepared =
      previousCopy.current.id === id &&
      !previousCopy.current.isPrepared &&
      isPrepared;
    previousCopy.current = { id, isPrepared };
    getInfos(!justPrepared);
  }, [
    workOrderProp,
    id,
    isPrepared,
    offline.initialized,
    offline.networkAvailable
  ]);

  useEffect(() => {
    if (!offline.initialized || !connectedAvailable) return;
    if (!isPrepared) dispatch(getCommentsByWorkOrder(id));
    dispatch(getUsersMini());
  }, [id, isPrepared, offline.initialized, connectedAvailable]);

  useEffect(() => {
    let intervalId;

    // Function to update timer duration every minute
    if (!isPrepared && primaryTime?.status === 'RUNNING') {
      const updateTimerDuration = () => {
        // Calculate new duration here
        const newDuration = getRunningTimerDuration(primaryTime);
        setRunningTimerDuration(newDuration);
      };
      updateTimerDuration();
      // Update timer duration every minute
      intervalId = setInterval(updateTimerDuration, 1000);
    }
    // Cleanup function
    return () => {
      if (intervalId) clearInterval(intervalId);
      setRunningTimerDuration('0:00');
    };
  }, [primaryTime, runningTimer, isPrepared]); // Run effect whenever runningTimer changes

  const actualDownload = async (uri: string): Promise<void> => {
    const rawFileName = workOrder?.title ?? `work-order-${id}`;
    const fileName = `${rawFileName.replace(/[\\/:*?"<>|]/g, '_')}.pdf`;
    await downloadFile(uri, fileName);
  };
  const getRunningTimerDuration = (labor: Labor) => {
    return durationToHours(
      labor.duration +
        (new Date().getTime() - new Date(labor.startedAt).getTime()) / 1000
    );
  };
  const onDeleteSuccess = () => {
    showSnackBar(t('wo_delete_success'), 'success');
    navigation.goBack();
  };
  const onArchiveSuccess = () => {
    showSnackBar(t('wo_archive_success'), 'success');
    navigation.goBack();
  };
  const onArchiveFailure = (err) =>
    showSnackBar(t('wo_archive_failure'), 'error');
  const onDeleteFailure = (err) =>
    showSnackBar(t('wo_delete_failure'), 'error');

  const handleDelete = () => {
    dispatch(deleteWorkOrder(id)).then(onDeleteSuccess).catch(onDeleteFailure);
    setOpenDelete(false);
  };
  const onArchive = () => {
    const { image, files, ...values } = workOrder;
    dispatch(editWorkOrder(id, { ...values, archived: true }))
      .then((result) => {
        if (result?.localUpdateError)
          showSnackBar(t('offline_refresh_pending'), 'error');
        else onArchiveSuccess();
      })
      .catch(onArchiveFailure);
  };
  const onGenerateReport = () => {
    setLoading(true);
    dispatch(getPDFReport(id))
      .then(async (uri: string) => {
        if (Platform.OS === 'ios') {
          await actualDownload(uri);
        } else {
          if (Platform.OS === 'android' && Platform.Version >= 29)
            await actualDownload(uri);
          else {
            try {
              const granted = await PermissionsAndroid.request(
                PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
              );
              if (granted === 'granted') {
                await actualDownload(uri);
              } else {
                Alert.alert(
                  t('error'),
                  t('storage_permission_needed_description')
                );
              }
            } catch (err) {
              console.error(err);
            }
          }
        }
      })
      .catch((err: Error) => console.error(err.message))
      .finally(() => setLoading(false));
  };
  const canComplete = (): boolean => {
    if (
      pendingWork.some(
        (item) => item.kind === 'DRAFT' || item.status !== 'APPLIED'
      )
    ) {
      showSnackBar(t('offline_wait_previous'), 'error');
      return false;
    }
    let error;
    const fieldsToTest = [
      {
        name: 'completeFiles',
        condition:
          (workOrder?.files.length || 0) +
            comments.filter((comment) => comment.files.length).length ===
          0,
        message: 'required_files_on_completion'
      },
      {
        name: 'completeTasks',
        condition: tasks.some((task) => !task.value),
        message: 'required_tasks_on_completion'
      },
      {
        name: 'completeTime',
        condition: labors.filter((labor) => labor.duration > 0).length === 0,
        message: 'required_labor_on_completion'
      },
      {
        name: 'completeParts',
        condition: !partQuantities.length,
        message: 'required_part_on_completion'
      },
      {
        name: 'completeCost',
        condition: !additionalCosts.length,
        message: 'required_cost_on_completion'
      }
    ];
    fieldsToTest.every((field) => {
      const fieldConfig =
        workOrderConfiguration.workOrderFieldConfigurations.find(
          (woFC) => woFC.fieldName === field.name
        );
      if (fieldConfig.fieldType === 'REQUIRED' && field.condition) {
        showSnackBar(t(field.message), 'error');
        error = true;
        return false;
      }
      return true;
    });

    return !error;
  };
  const onScroll = ({ nativeEvent }) => {
    const currentScrollPosition =
      Math.floor(nativeEvent?.contentOffset?.y) ?? 0;

    setIsExtended(currentScrollPosition <= 0);
  };
  const captureStatusGuard = (): WorkOrderStatusGuard => {
    if (
      typeof workOrder?.timerStatusRevision !== 'number' ||
      loadingLabors[id] ||
      !timesByWorkOrder[id]
    )
      throw new OfflineError('STATUS_PREPARATION_REQUIRED');
    const active = labors.filter(
      (labor) => labor.logged && labor.status === 'RUNNING'
    );
    if (active.some((labor) => !labor.timerRunId))
      throw new OfflineError('TIMER_RUN_CHANGED');
    return {
      baseRevision: workOrder.timerStatusRevision,
      activeTimerRuns: active.map((labor) => ({
        laborId: labor.id,
        timerRunId: labor.timerRunId!
      }))
    };
  };
  const onCompleteWO = (
    signature: string | undefined,
    feedback: string | undefined,
    guard: WorkOrderStatusGuard,
    generation: number
  ): Promise<any> => {
    assertSessionGeneration(generation);
    return dispatch(
      changeWorkOrderStatus(id, {
        status: 'COMPLETE',
        ...guard,
        feedback: feedback ?? null,
        signature
      })
    ).then(() => {
      assertSessionGeneration(generation);
    });
  };
  const onStatusChange = (
    status: WorkOrderStatus,
    guard?: WorkOrderStatusGuard,
    generation = sessionGeneration()
  ) => {
    if (generation !== sessionGeneration()) return;
    if (isPrepared) {
      const closure = offlineStatus.view?.closure;
      if (!offline.writable || !closure?.canChangeStatus) {
        offline.reportError(new OfflineError('STATUS_PREPARATION_REQUIRED'));
        return;
      }
      if (status === 'COMPLETE') {
        if (!offlineStatus.view?.completionRulesAvailable) {
          offline.reportError(new OfflineError('STATUS_PREPARATION_REQUIRED'));
          return;
        }
        navigation.navigate('CompleteWorkOrder', {
          workOrderId: id,
          fieldsConfig: {
            feedback: closure.askFeedback,
            signature: closure.requiredSignature
          }
        });
      } else {
        void offlineStatus.request(status).catch(offline.reportError);
      }
      return;
    }
    if (!connectedAvailable) {
      showSnackBar(t('offline_connected_required'), 'error');
      return;
    }
    if (status === 'COMPLETE') {
      if (canComplete()) {
        if (
          generalPreferences.askFeedBackOnWOClosed ||
          workOrder?.requiredSignature
        ) {
          let error: string;
          if (workOrder?.requiredSignature) {
            if (!hasFeature(PlanFeature.SIGNATURE)) {
              error =
                'Signature on Work Order completion is not available in your current subscription plan.';
            }
          }
          if (error) {
            showSnackBar(t(error), 'error');
            return;
          } else {
            let reviewedGuard = guard!;
            navigation.navigate('CompleteWorkOrder', {
              connectedWorkOrderId: id,
              onReviewStatus: (nextGuard) => {
                assertSessionGeneration(generation);
                reviewedGuard = nextGuard;
              },
              onComplete: (signature, feedback) =>
                onCompleteWO(signature, feedback, reviewedGuard, generation),
              fieldsConfig: {
                feedback: generalPreferences.askFeedBackOnWOClosed,
                signature: workOrder?.requiredSignature
              }
            });
            return;
          }
        }
      } else return;
    }
    setLoading(true);
    dispatch(
      changeWorkOrderStatus(id, {
        status,
        ...guard!
      })
    )
      .catch((error) => {
        if (generation === sessionGeneration())
          showSnackBar(t(offlineErrorKey(error)), 'error');
      })
      .finally(() => {
        if (generation === sessionGeneration()) setLoading(false);
      });
  };
  const groupRelations = (
    relations: Relation[]
  ): { [key: string]: { id: number; workOrder: WorkOrder }[] } => {
    const isParent = (relation: Relation): boolean => {
      return relation.parent.id === workOrder.id;
    };
    const result = {};
    relationTypes.forEach((relationType) => {
      result[relationType] = [];
    });
    relations.forEach((relation) => {
      switch (relation.relationType) {
        case 'BLOCKS':
          if (isParent(relation)) {
            result['BLOCKS'].push({
              id: relation.id,
              workOrder: relation.child
            });
          } else
            result['BLOCKED_BY'].push({
              id: relation.id,
              workOrder: relation.parent
            });
          break;
        case 'DUPLICATE_OF':
          if (isParent(relation)) {
            result['DUPLICATE_OF'].push({
              id: relation.id,
              workOrder: relation.child
            });
          } else
            result['DUPLICATED_BY'].push({
              id: relation.id,
              workOrder: relation.parent
            });
          break;
        case 'RELATED_TO':
          result['RELATED_TO'].push({
            id: relation.id,
            workOrder: isParent(relation) ? relation.child : relation.parent
          });
          break;
        case 'SPLIT_FROM':
          if (isParent(relation)) {
            result['SPLIT_FROM'].push({
              id: relation.id,
              workOrder: relation.child
            });
          } else
            result['SPLIT_TO'].push({
              id: relation.id,
              workOrder: relation.parent
            });
          break;
        default:
          break;
      }
    });

    return result;
  };

  const { textInputProps, triggers } = useMentions({
    value: commentContent,
    onChange: changeCommentContent,
    triggersConfig
  });

  const mentionKeyword = triggers?.mention?.keyword ?? null;
  const filteredUsers = (
    mentionKeyword
      ? usersMini.filter((user) =>
          matchesSearch(`${user.firstName} ${user.lastName}`, mentionKeyword)
        )
      : usersMini
  ).map((user) => ({
    id: user.id.toString(),
    name: `${user.firstName} ${user.lastName}`
  }));

  function ObjectField({
    label,
    value,
    link,
    permissionEntity,
    address
  }: {
    label: string;
    value: string | number;
    link: { route: keyof RootStackParamList; id: number };
    permissionEntity: PermissionEntity;
    address?: string;
  }) {
    if (value) {
      const openMaps = () => {
        if (address) {
          const encodedAddress = encodeURIComponent(address);
          const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodedAddress}`;

          Linking.openURL(googleMapsUrl).catch((err) => {
            console.error('Erro ao abrir o mapa:', err);
          });
        }
      };

      const isLocation = label === t('location');

      return (
        <TouchableOpacity
          // @ts-ignore
          disabled={!connectedAvailable || !hasViewPermission(permissionEntity)}
          onPress={() => {
            // @ts-ignore
            navigation.navigate(link.route, { id: link.id });
          }}
          style={{ marginTop: 20 }}
        >
          <Text style={{ fontSize: 14, color: theme.colors.onSurfaceVariant }}>
            {label}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text variant="titleMedium" style={{ fontWeight: 'bold' }}>
                {value}
              </Text>
              {isLocation && address && connectedAvailable && (
                <Text
                  style={{
                    fontSize: 14,
                    color: theme.colors.onSurfaceVariant,
                    marginTop: 4
                  }}
                >
                  {address}
                </Text>
              )}
            </View>
            {isLocation && address && (
              <IconButton
                icon="directions"
                size={24}
                iconColor={theme.colors.primary}
                onPress={(e) => {
                  e.stopPropagation();
                  openMaps();
                }}
              />
            )}
          </View>
        </TouchableOpacity>
      );
    } else return null;
  }

  function BasicField({
    label,
    value,
    isLink
  }: {
    label: string;
    value: string | number;
    isLink?: boolean;
  }) {
    if (!value) return null;

    const handlePress = () => {
      if (isLink && connectedAvailable) {
        const href = value.toString().startsWith('http')
          ? value.toString()
          : `https://${value}`;
        Linking.openURL(href).catch((err) =>
          console.error('Failed to open link:', err)
        );
      }
    };

    return (
      <View style={{ marginTop: 20 }}>
        <Text style={{ fontSize: 14, color: theme.colors.onSurfaceVariant }}>
          {label}
        </Text>
        {isLink ? (
          <TouchableOpacity onPress={handlePress}>
            <Text
              variant="titleMedium"
              style={{ fontWeight: 'bold', color: theme.colors.primary }}
            >
              {value}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text variant="titleMedium" style={{ fontWeight: 'bold' }}>
            {value}
          </Text>
        )}
      </View>
    );
  }

  const renderConfirmArchive = () => {
    return (
      <Portal>
        <Dialog visible={openArchive} onDismiss={() => setOpenArchive(false)}>
          <Dialog.Title>{t('confirmation')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">
              {t('wo_archive_confirm') + workOrder.title + ' ?'}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setOpenArchive(false)}>{t('cancel')}</Button>
            <Button onPress={onArchive}>{t('archive')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    );
  };
  const renderConfirmDelete = () => {
    return (
      <Portal>
        <Dialog visible={openDelete} onDismiss={() => setOpenDelete(false)}>
          <Dialog.Title>{t('confirmation')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">{t('confirm_delete_wo')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setOpenDelete(false)}>{t('cancel')}</Button>
            <Button onPress={handleDelete}>{t('to_delete')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    );
  };
  const statusColor = workOrder ? getStatusColor(selectedStatus, theme) : null;
  if (!offline.initialized) return <LoadingDialog visible={true} />;
  if (
    localWorkOnly ||
    (isPrepared && (!prepared?.available || !offline.readable))
  )
    return (
      <ScrollView style={{ padding: 20 }}>
        <Text>{t('offline_unavailable')}</Text>
        <OfflineWorkPanel workOrderId={id} creation={localCreation} />
      </ScrollView>
    );
  if (!isPrepared && (id < 0 || (offline.enabled && !offline.networkAvailable)))
    return (
      <View style={{ padding: 20 }}>
        <Text>{t('offline_not_prepared')}</Text>
      </View>
    );
  if (workOrder)
    return (
      <View style={styles.container}>
        <Provider theme={theme}>
          {renderConfirmDelete()}
          {renderConfirmArchive()}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
            style={styles.container}
          >
            <ScrollView
              ref={scrollViewRef}
              contentContainerStyle={{ paddingBottom: 100 + insets.bottom }}
              keyboardDismissMode={
                Platform.OS === 'ios' ? 'interactive' : 'none'
              }
              keyboardShouldPersistTaps="handled"
              onScroll={onScroll}
              style={{
                paddingHorizontal: 20
              }}
              refreshControl={
                <RefreshControl
                  refreshing={loading || loadingDetails}
                  onRefresh={getInfos}
                />
              }
            >
              {offline.enabled &&
                !isPrepared &&
                offline.preparations.some(
                  (request) =>
                    request.workOrderId === id && request.state !== 'FAILED'
                ) && (
                  <Text style={{ marginTop: 12 }}>
                    {t('offline_preparation_waiting')}
                  </Text>
                )}
              {isPrepared && (
                <View style={{ marginTop: 12 }}>
                  <OfflineStatus />
                  {id > 0 && (
                    <Text>
                      {t('offline_prepared_at', {
                        date: getFormattedDate(prepared.preparedAt)
                      })}
                    </Text>
                  )}
                </View>
              )}
              <Text style={{ marginTop: 5 }} variant="displaySmall">
                {workOrder.title}
              </Text>
              <View style={styles.row}>
                {!!workOrder.customId && (
                  <Text
                    variant="titleMedium"
                    style={{ marginRight: 10, color: 'grey' }}
                  >{`#${workOrder.customId}`}</Text>
                )}
                {workOrder.priority !== 'NONE' && (
                  <Tag
                    text={t('priority_label', {
                      priority: t(workOrder.priority)
                    })}
                    color={getPriorityColor(workOrder.priority, theme)}
                    backgroundColor={'transparent'}
                  />
                )}
              </View>
              {workOrder.image && isPrepared && (
                <OfflineFileItem workOrderId={id} file={workOrder.image} />
              )}
              {workOrder.image && !isPrepared && connectedAvailable && (
                <TouchableOpacity onPress={() => setIsImageViewerOpen(true)}>
                  <Image
                    style={{ height: 200, marginTop: 20 }}
                    source={{ uri: workOrder.image.url }}
                  />
                </TouchableOpacity>
              )}
              <View style={{ marginTop: 20 }}>
                <TouchableOpacity
                  disabled={
                    isPrepared
                      ? !offline.writable ||
                        !offlineStatus.view?.available ||
                        !offlineStatus.view?.closure?.canChangeStatus ||
                        offlineStatus.busy ||
                        !!pendingClosure
                      : !connectedAvailable ||
                        loading ||
                        !hasEditPermission(
                          PermissionEntity.WORK_ORDERS,
                          workOrder
                        )
                  }
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 12,
                    borderWidth: 1,
                    borderColor: statusColor,
                    borderRadius: 4
                  }}
                  onPress={() => {
                    const generation = sessionGeneration();
                    let guard: WorkOrderStatusGuard | undefined;
                    try {
                      if (!isPrepared) guard = captureStatusGuard();
                    } catch (error) {
                      showSnackBar(t(offlineErrorKey(error)), 'error');
                      return;
                    }
                    SheetManager.show('dropdown-sheet', {
                      payload: {
                        items: statuses,
                        value: selectedStatus,
                        setValue: (value: string) => {
                          if (selectedStatus !== value)
                            onStatusChange(
                              value as WorkOrderStatus,
                              guard,
                              generation
                            );
                        }
                      }
                    });
                  }}
                >
                  <Text style={{ color: statusColor }}>
                    {statuses.find((s) => s.value === selectedStatus)?.label}
                  </Text>
                  <IconButton
                    iconColor={statusColor}
                    icon="menu-down"
                    size={24}
                    style={{ margin: -5 }}
                  />
                </TouchableOpacity>
                {isPrepared && (
                  <>
                    {!offlineStatus.view?.closure && (
                      <Text>{t('offline_status_prepare_again')}</Text>
                    )}
                    {id < 0 && offlineStatus.view?.closure &&
                      !offlineStatus.view.completionRulesAvailable && (
                        <Text>{t('offline_connected_required')}</Text>
                      )}
                    {offlineStatus.view?.draft?.status === 'COMPLETE' && (
                      <Button
                        disabled={!offline.writable}
                        onPress={() => onStatusChange('COMPLETE')}
                      >
                        {t('offline_closure_resume')}
                      </Button>
                    )}
                  </>
                )}
                {workOrder.audioDescription && connectedAvailable && (
                  <View
                    style={{ backgroundColor: 'white', paddingVertical: 20 }}
                  >
                    <Text>{t('audio_description')}</Text>
                    <AudioPlayer url={workOrder.audioDescription.url} />
                  </View>
                )}
                {fieldsToRender.map(
                  ({ label, value, isLink }, index) =>
                    value && (
                      <BasicField
                        key={label}
                        label={label}
                        value={value}
                        isLink={isLink}
                      />
                    )
                )}
                {touchableFields.map(
                  ({ label, value, link, permissionEntity }) =>
                    value && (
                      <ObjectField
                        key={label}
                        label={label}
                        value={value}
                        link={link}
                        permissionEntity={permissionEntity}
                        address={workOrder?.location?.address}
                      />
                    )
                )}
                {(workOrder.parentRequest || workOrder.createdBy) && (
                  <ObjectField
                    label={
                      workOrder.parentRequest
                        ? t('approved_by')
                        : t('created_by')
                    }
                    value={getUserNameById(workOrder.createdBy)}
                    link={{ route: 'UserDetails', id: workOrder.createdBy }}
                    permissionEntity={PermissionEntity.PEOPLE_AND_TEAMS}
                  />
                )}
                {(completed || localClosure) && (
                  <View>
                    {!completed && <Text>{t('offline_closure_local')}</Text>}
                    {completed && workOrder.completedBy && (
                      <ObjectField
                        label={t('completed_by')}
                        value={`${workOrder.completedBy.firstName} ${workOrder.completedBy.lastName}`}
                        link={{
                          route: 'UserDetails',
                          id: workOrder.completedBy.id
                        }}
                        permissionEntity={PermissionEntity.PEOPLE_AND_TEAMS}
                      />
                    )}
                    {completed && (
                      <BasicField
                        label={t('completed_on')}
                        value={getFormattedDate(workOrder.completedOn)}
                      />
                    )}
                    {closureFeedback && (
                      <BasicField
                        label={t('feedback')}
                        value={closureFeedback}
                      />
                    )}
                    {closureSignature && (
                      <View style={{ marginTop: 20 }}>
                        <Divider style={{ marginBottom: 20 }} />
                        <Text
                          variant="titleMedium"
                          style={{ fontWeight: 'bold' }}
                        >
                          {t('signature')}
                        </Text>
                        <Image
                          source={{ uri: closureSignature }}
                          style={{ height: 200 }}
                        />
                      </View>
                    )}
                  </View>
                )}
                {workOrder.parentRequest && (
                  <ObjectField
                    label={t('requested_by')}
                    value={getUserNameById(workOrder.parentRequest.createdBy)}
                    link={{
                      route: 'RequestDetails',
                      id: workOrder.parentRequest.id
                    }}
                    permissionEntity={PermissionEntity.PEOPLE_AND_TEAMS}
                  />
                )}
                {!!workOrder.assignedTo.length && (
                  <View style={{ marginTop: 20 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        color: theme.colors.onSurfaceVariant
                      }}
                    >
                      {t('assigned_to')}
                    </Text>
                    {workOrder.assignedTo.map((user) => (
                      <TouchableOpacity key={user.id} style={{ marginTop: 5 }}>
                        <Text
                          variant="bodyLarge"
                          style={{ marginTop: 15 }}
                        >{`${user.firstName} ${user.lastName}`}</Text>
                      </TouchableOpacity>
                    ))}
                    {workOrder.customers.map((customer) => (
                      <TouchableOpacity
                        key={customer.id}
                        style={{ marginTop: 5 }}
                      >
                        <Text variant="bodyLarge" style={{ marginTop: 15 }}>
                          {customer.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {!generalPreferences.simplifiedWorkOrder &&
                  connectedAvailable && (
                    <View>
                      <View style={styles.shadowedCard}>
                        <Text
                          style={{
                            marginBottom: 10,
                            color: theme.colors.onSurfaceVariant
                          }}
                        >
                          {t('parts')}
                        </Text>
                        <PartQuantities
                          partQuantities={partQuantities}
                          isPO={false}
                          navigation={navigation}
                          rootId={id}
                          disabled={
                            !hasEditPermission(
                              PermissionEntity.WORK_ORDERS,
                              workOrder
                            )
                          }
                        />
                        {connectedAvailable &&
                          hasEditPermission(
                            PermissionEntity.WORK_ORDERS,
                            workOrder
                          ) && (
                            <Fragment>
                              <Divider style={{ marginTop: 5 }} />
                              <Button
                                onPress={() =>
                                  navigation.navigate('SelectParts', {
                                    onChange: (selectedParts) => {
                                      // throw new Error('nuuur');
                                      dispatch(
                                        editWOPartQuantities(
                                          id,
                                          selectedParts.map((part) => part.id)
                                        )
                                      ).catch((error) =>
                                        showSnackBar(
                                          t('not_enough_part'),
                                          'error'
                                        )
                                      );
                                    },
                                    selected: partQuantities.map(
                                      (partQuantity) => partQuantity.part.id
                                    )
                                  })
                                }
                              >
                                {t('add_parts')}
                              </Button>
                            </Fragment>
                          )}
                      </View>
                      <AdditionalCostsCard
                        additionalCosts={additionalCosts}
                        workOrder={workOrder}
                        workOrderId={id}
                        hasEditPermission={hasEditPermission}
                        hasFeature={hasFeature}
                        getFormattedCurrency={getFormattedCurrency}
                        navigation={navigation}
                      />
                    </View>
                  )}
                {!!tasks.length && (
                  <View style={styles.shadowedCard}>
                    <Text
                      style={{
                        marginBottom: 10,
                        color: theme.colors.onSurfaceVariant
                      }}
                    >
                      {t('tasks')}
                    </Text>
                    <TouchableOpacity
                      onPress={() =>
                        navigation.navigate('Tasks', {
                          workOrderId: id,
                          ...(isPrepared ? {} : { tasksProps: tasks })
                        })
                      }
                    >
                      <Text variant="titleLarge" style={{ fontWeight: 'bold' }}>
                        {' '}
                        {t('remaining_tasks', {
                          count: remainingTasksLength
                        })}
                      </Text>
                      <Text variant="bodyMedium">
                        {t('complete_tasks_percent', {
                          percent: (
                            ((tasks.length - remainingTasksLength) * 100) /
                            tasks.length
                          ).toFixed(0)
                        })}
                      </Text>
                      <Divider style={{ marginTop: 5 }} />
                      <ProgressBar
                        progress={
                          (tasks.length - remainingTasksLength) / tasks.length
                        }
                      />
                    </TouchableOpacity>
                  </View>
                )}
                {!generalPreferences.simplifiedWorkOrder && (
                  <View>
                    {!!workOrder.files.length && (
                      <View style={styles.shadowedCard}>
                        <Text
                          style={{
                            marginBottom: 10,
                            color: theme.colors.onSurfaceVariant
                          }}
                        >
                          {t('files')}
                        </Text>
                        {workOrder.files.map((file) =>
                          isPrepared ? (
                            <OfflineFileItem
                              key={file.id}
                              workOrderId={id}
                              file={file}
                            />
                          ) : (
                            <List.Item
                              key={file.id}
                              titleStyle={{ color: theme.colors.primary }}
                              title={file.name}
                              description={
                                !connectedAvailable
                                  ? t('offline_files_not_downloaded')
                                  : undefined
                              }
                              disabled={!connectedAvailable}
                              onPress={() => {
                                Linking.openURL(file.url);
                              }}
                            />
                          )
                        )}
                      </View>
                    )}
                    {connectedAvailable &&
                      !!currentWorkOrderRelations.length && (
                        <View style={styles.shadowedCard}>
                          <Text
                            style={{
                              marginBottom: 10,
                              color: theme.colors.onSurfaceVariant
                            }}
                          >
                            {t('links')}
                          </Text>
                          {Object.entries(
                            groupRelations(currentWorkOrderRelations)
                          ).map(
                            ([relationType, relations]) =>
                              !!relations.length && (
                                <View>
                                  <Text style={{ fontWeight: 'bold' }}>
                                    {t(relationType)}
                                  </Text>
                                  {relations.map((relation) => (
                                    <List.Item
                                      title={relation.workOrder.title}
                                      onPress={() =>
                                        navigation.push('WODetails', {
                                          id: relation.workOrder.id
                                        })
                                      }
                                      description={getFormattedDate(
                                        relation.workOrder.createdAt
                                      )}
                                    />
                                  ))}
                                </View>
                              )
                          )}
                        </View>
                      )}
                    {isPrepared && offlineTime.view && (
                      <OfflineTimePanel
                        key={`${offline.repository?.contextKey}:${id}`}
                        workOrderId={id}
                        view={offlineTime.view}
                        navigation={navigation}
                        statusKey={offlineTime.statusKey}
                      />
                    )}
                    {(connectedAvailable || isPrepared) && (
                      <AdditionalTimesCard
                        labors={labors}
                        workOrder={workOrder}
                        navigation={navigation}
                        connectedAvailable={connectedAvailable}
                        prepared={isPrepared}
                        canCreatePersonal={
                          !!offlineTime.view?.permissions.createManualTime
                        }
                      />
                    )}
                    {!connectedAvailable && !isPrepared && (
                      <Text>{t('offline_connected_required')}</Text>
                    )}
                    <View style={styles.shadowedCard}>
                      {isPrepared &&
                        prepared.history.map((event: any) => (
                          <Text
                            key={`history:${event.id}`}
                            style={{ marginBottom: 8 }}
                          >
                            {event.name} — {getFormattedDate(event.createdAt)}
                          </Text>
                        ))}
                      <Text
                        style={{
                          marginBottom: 10,
                          color: theme.colors.onSurfaceVariant
                        }}
                      >
                        {t('comments')}
                      </Text>
                      {!isPrepared && loadingComments ? (
                        <ActivityIndicator
                          size="small"
                          color={theme.colors.primary}
                        />
                      ) : comments.length === 0 ? (
                        <Text
                          style={{
                            textAlign: 'center',
                            padding: 20,
                            color: theme.colors.onSurfaceVariant
                          }}
                        >
                          {t('no_comments')}
                        </Text>
                      ) : (
                        comments.map((comment) => (
                          <CommentItem
                            key={comment.id}
                            comment={comment}
                            connectedDisabled={!connectedAvailable}
                            mutationPending={prepared?.commentMutations.some((operation) =>
                              (operation.request.type === 'UPDATE_COMMENT' ||
                                operation.request.type === 'DELETE_COMMENT') &&
                              operation.request.commentId === comment.id
                            )}
                            workOrderId={id}
                            users={usersMini.map((u) => ({
                              id: u.id.toString(),
                              name: `${u.firstName} ${u.lastName}`
                            }))}
                          />
                        ))
                      )}
                      {isPrepared && (
                        <OfflineCommentOperations
                          operations={prepared?.commentOperations ?? []}
                        />
                      )}
                      {canComposeComment && (
                        <View style={{ marginTop: 10 }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center'
                            }}
                          >
                            <View
                              style={{
                                flex: 1,
                                marginBottom: 8,
                                marginRight: 8
                              }}
                            >
                              {connectedAvailable &&
                                mentionKeyword &&
                                filteredUsers.length > 0 && (
                                  <View
                                    style={{
                                      backgroundColor: '#fff',
                                      borderRadius: 8,
                                      elevation: 5,
                                      shadowColor: '#000',
                                      shadowOffset: { width: 0, height: 2 },
                                      shadowOpacity: 0.2,
                                      marginBottom: 8,
                                      maxHeight: 200,
                                      overflow: 'hidden'
                                    }}
                                  >
                                    {filteredUsers.map((item) => (
                                      <Pressable
                                        key={item.id}
                                        onPress={() => {
                                          triggers?.mention?.onSelect?.({
                                            id: item.id,
                                            name: item.name
                                          });
                                        }}
                                        style={{
                                          padding: 12,
                                          borderBottomWidth: 1,
                                          borderBottomColor: '#eee'
                                        }}
                                      >
                                        <Text>{item.name}</Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                )}
                              <RNTextInput
                                multiline
                                numberOfLines={3}
                                onFocus={() => {
                                  setCommentFocused(true);
                                  setTimeout(() => {
                                    scrollViewRef.current?.scrollToEnd({
                                      animated: true
                                    });
                                  }, 100);
                                }}
                                onBlur={() => setCommentFocused(false)}
                                placeholder={t('add_comment_placeholder')}
                                placeholderTextColor={
                                  theme.colors.onSurfaceVariant
                                }
                                style={{
                                  flex: 1,
                                  minHeight: 48,
                                  maxHeight: 120,
                                  paddingHorizontal: 12,
                                  paddingVertical: 8,
                                  borderWidth: commentFocused ? 2 : 1,
                                  borderColor: commentFocused
                                    ? theme.colors.primary
                                    : theme.colors.outline,
                                  borderRadius: 8,
                                  backgroundColor: theme.colors.surface,
                                  color: theme.colors.onSurface,
                                  textAlignVertical: 'top'
                                }}
                                {...textInputProps}
                              />
                            </View>
                            <IconButton
                              icon="paperclip"
                              onPress={pickCommentFile}
                              disabled={
                                (!isPrepared && !connectedAvailable) ||
                                submittingComment ||
                                (isPrepared &&
                                  !(
                                    hasCreatePermission(
                                      PermissionEntity.FILES
                                    ) && hasFeature(PlanFeature.FILE)
                                  ))
                              }
                              style={{ marginBottom: 8 }}
                            />
                          </View>
                          {isPrepared &&
                            hasCreatePermission(PermissionEntity.FILES) &&
                            hasFeature(PlanFeature.FILE) && (
                              <FileUpload
                                title={t('images')}
                                description={t('upload')}
                                type="image"
                                multiple
                                selectionOnly
                                maxFileSize={35}
                                disabled={submittingComment}
                                onChange={(files) =>
                                  void importCommentFiles(files)
                                }
                              />
                            )}
                          {isPrepared &&
                            prepared?.commentDraft?.fileIds?.map((localId) => (
                              <OfflineFileItem
                                key={localId}
                                workOrderId={id}
                                localId={localId}
                                onRemove={() => removeLocalCommentFile(localId)}
                              />
                            ))}
                          {commentFiles.length > 0 && (
                            <View style={{ marginBottom: 8 }}>
                              {commentFiles.map((file, index) => (
                                <View
                                  key={index}
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    backgroundColor: theme.colors.background,
                                    borderRadius: 4,
                                    paddingHorizontal: 8,
                                    marginBottom: 4
                                  }}
                                >
                                  <Text style={{ flex: 1 }} numberOfLines={1}>
                                    {file.name}
                                  </Text>
                                  <IconButton
                                    icon="close-circle"
                                    size={16}
                                    disabled={submittingComment}
                                    onPress={() => removeCommentFile(index)}
                                  />
                                </View>
                              ))}
                            </View>
                          )}
                          {commentRefreshPending && (
                            <Text accessibilityRole="alert">
                              {t('offline_comment_saved_refresh_pending')}
                            </Text>
                          )}
                          {!isPrepared &&
                            !!commentFiles.length &&
                            !connectedAvailable && (
                              <Text>{t('offline_connected_required')}</Text>
                            )}
                          <Button
                            mode="contained"
                            onPress={() => void handleCommentSubmit()}
                            disabled={
                              !commentContent.trim() ||
                              loadingCreate ||
                              submittingComment ||
                              (!isPrepared &&
                                !!commentFiles.length &&
                                !connectedAvailable)
                            }
                            loading={loadingCreate || submittingComment}
                          >
                            {t('post_comment')}
                          </Button>
                        </View>
                      )}
                    </View>
                  </View>
                )}
              </View>
              {isPrepared && (
                <OfflineWorkPanel workOrderId={id} creation={localCreation} />
              )}
            </ScrollView>
          </KeyboardAvoidingView>
          {(connectedAvailable || (isPrepared && offline.writable)) &&
            !generalPreferences.simplifiedWorkOrder &&
            hasEditPermission(PermissionEntity.WORK_ORDERS, workOrder) && (
              <FAB
                icon={runningTimer ? 'stop' : 'play'}
                label={
                  isPrepared
                    ? `${t(
                        runningTimer
                          ? 'offline_time_stop'
                          : 'offline_time_start'
                      )} · ${durationToHours(
                        runningTimer
                          ? offlineTime.elapsedSeconds
                          : primaryTime?.duration
                      )}`
                    : runningTimer
                    ? runningTimerDuration
                    : durationToHours(primaryTime?.duration)
                }
                disabled={
                  isPrepared
                    ? offlineTime.busy ||
                      (!runningTimer && !!pendingClosure) ||
                      !offlineTime.view?.available ||
                      !!offlineTime.view?.activePeriod?.endedAt ||
                      !(runningTimer
                        ? offlineTime.view?.activePeriod ||
                          offlineTime.view?.permissions.stopTimer
                        : primaryTime || offlineTime.resumeWithoutSnapshot
                        ? offlineTime.view?.permissions.resumeTimer
                        : offlineTime.view?.permissions.createTimer)
                    : controllingTime
                }
                theme={theme}
                variant={runningTimer ? 'primary' : 'secondary'}
                color="white"
                onPress={() => {
                  if (isPrepared) {
                    void offlineTime.control();
                    return;
                  }
                  setControllingTime(true);
                  dispatch(controlTimer(!runningTimer, id, primaryTime))
                    .catch((err) => showSnackBar(getErrorMessage(err), 'error'))
                    .finally(() => setControllingTime(false));
                }}
                visible={true}
                style={[styles.fabStyle]}
              />
            )}
          {workOrder.image && (
            <ImageView
              images={[{ uri: workOrder.image.url }]}
              imageIndex={0}
              visible={isImageViewerOpen}
              onRequestClose={() => setIsImageViewerOpen(false)}
            />
          )}
        </Provider>
      </View>
    );
  else if (isPrepared)
    return (
      <ScrollView style={{ padding: 20 }}>
        <OfflineWorkPanel workOrderId={id} creation={localCreation} />
      </ScrollView>
    );
  else return <LoadingDialog visible={true} />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  separator: {
    marginVertical: 30,
    height: 1,
    width: '80%'
  },
  startButton: { position: 'absolute', bottom: 20, right: '10%' },
  row: { display: 'flex', flexDirection: 'row', alignItems: 'center' },
  shadowedCard: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    marginVertical: 10,
    marginHorizontal: 5,
    elevation: 5
  },
  fabStyle: {
    bottom: 16,
    right: 16,
    position: 'absolute'
  }
});
