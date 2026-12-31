import {
  Keyboard,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View
} from 'react-native';
import { useDispatch, useSelector } from '../../store';
import * as React from 'react';
import { Fragment, useEffect, useRef, useState } from 'react';
import useAuth from '../../hooks/useAuth';
import { PermissionEntity } from '../../models/role';
import { getMoreWorkOrders, getWorkOrders } from '../../slices/workOrder';
import { FilterField, SearchCriteria } from '../../models/page';
import { IconButton, Searchbar, Text, Button } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import WorkOrder from '../../models/workOrder';
import { isCloseToBottom, onSearchQueryChange } from '../../utils/overall';
import { RootTabScreenProps } from '../../types';
import { useDebouncedEffect } from '../../hooks/useDebouncedEffect';
import _ from 'lodash';
import EnumFilter from './components/EnumFilter';
import OfflinePreparationSheet from './components/OfflinePreparationSheet';
import WorkOrderCard from './components/WorkOrderCard';
import QuickFilter from './components/QuickFilter';
import { useAppTheme } from '../../custom-theme';
import { useOffline } from '../../offline/OfflineProvider';
import {
  usePreparationsMissingFiles,
  useWorkOrderActivity,
  useWorkOrderCreations,
  useWorkOrderCreationOptions
} from '../../offline/hooks';
import type { LocalWorkOrderCreation } from '../../offline/types';
import { OFFLINE_LIMITS } from '../../offline/types';
import {
  sessionChangeInProgress,
  sessionGeneration
} from '../../offline/sessionBridge';
import { workOrderCreationStatusKey } from '../../offline/errors';

export default function WorkOrdersScreen({
  navigation,
  route
}: RootTabScreenProps<'WorkOrders'>) {
  const { t } = useTranslation();
  const offline = useOffline();
  const activity = useWorkOrderActivity();
  const missingFiles = usePreparationsMissingFiles();
  const generation = sessionGeneration();
  const [management, setManagement] = useState<{ generation: number }>(null);
  const canManage =
    offline.enabled &&
    !offline.lockVisible &&
    !offline.preferenceChanging &&
    !sessionChangeInProgress();
  const [offlineFilter, setOfflineFilter] = useState(false);
  const disconnected = offline.enabled && !offline.networkAvailable;
  const onlyOffline = offline.enabled && (disconnected || offlineFilter);
  const creations = useWorkOrderCreations(offline.enabled);
  const creationOptions = useWorkOrderCreationOptions(
    onlyOffline && creations.length > 0
  );
  const hasPendingCreations = creations.some(
    ({ status, localId }) => status !== 'APPLIED' || localId < 0
  );
  const preparedIdsInPage = useSelector(
    (state) => state.workOrders.preparedIdsInPage ?? []
  );
  const orderedIdsInPage = useSelector(
    (state) => state.workOrders.orderedIdsInPage ?? []
  );
  const [startedSearch, setStartedSearch] = useState<boolean>(false);
  const { workOrders, loadingGet, currentPageNum, lastPage } = useSelector(
    (state) => state.workOrders
  );
  const [searchQuery, setSearchQuery] = useState('');
  const visiblePrepared = offline.readable
    ? offline.prepared.filter((item) => item.available && item.workOrder)
    : [];
  const localMatches = visiblePrepared.filter(
    ({ workOrder }) =>
      !searchQuery ||
      `${workOrder.title} ${workOrder.description || ''} ${
        workOrder.customId || ''
      }`
        .toLowerCase()
        .includes(searchQuery.toLowerCase())
  );
  const connectedWorkOrders = [
    ...workOrders.content,
    ...visiblePrepared
      .filter((item) => preparedIdsInPage.includes(item.id))
      .map((item) => item.workOrder)
  ];
  const connectedById = new Map(
    connectedWorkOrders.map((item) => [item.id, item])
  );
  const requests = new Map(
    offline.preparations.map((request) => [request.workOrderId, request])
  );
  const preparationUsage = t('offline_preparation_usage', {
    used: offline.prepared.filter(({ id }) => id > 0).length,
    limit: OFFLINE_LIMITS.preparedWorkOrders
  });
  const atLimit = offline.preparations.some(({ state }) => state === 'FULL');
  const listedWorkOrders = onlyOffline
    ? localMatches.map((item) => item.workOrder)
    : orderedIdsInPage.length
    ? orderedIdsInPage.map((id) => connectedById.get(id)).filter(Boolean)
    : connectedWorkOrders;
  if (disconnected) listedWorkOrders.sort((a, b) => b.id - a.id);
  const displayed: {
    workOrder?: WorkOrder;
    creation?: LocalWorkOrderCreation;
  }[] = listedWorkOrders.map((workOrder) => ({
    workOrder,
    creation:
      workOrder.id < 0
        ? creations.find((item) => item.localId === workOrder.id)
        : undefined
  }));
  if (onlyOffline) {
    const canonical = new Set(listedWorkOrders.map((item) => item.id));
    displayed.unshift(
      ...creations
        .filter(({ input, localId, receipt, status }) => {
          const id = localId ?? receipt?.createdWorkOrder?.id;
          return (
            status !== 'DRAFT' &&
            (status !== 'APPLIED' || localId != null) &&
            (!id || !canonical.has(id)) &&
            !offline.prepared.some(
              (copy) => copy.id === localId && !copy.available
            ) &&
            (!searchQuery ||
              [
                input.title,
                input.description,
                receipt?.createdWorkOrder?.customId
              ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(searchQuery.toLowerCase()))
          );
        })
        .map((creation) => ({ creation }))
    );
  }
  const theme = useAppTheme();
  const dispatch = useDispatch();
  const fromHomeInit = useRef<boolean>(false);
  const { user, hasViewOtherPermission } = useAuth();
  const defaultFilterFields: FilterField[] = [
    {
      field: 'priority',
      operation: 'in',
      values: ['NONE', 'LOW', 'MEDIUM', 'HIGH'],
      value: '',
      enumName: 'PRIORITY'
    },
    {
      field: 'status',
      operation: 'in',
      values: ['OPEN', 'IN_PROGRESS', 'ON_HOLD'],
      value: '',
      enumName: 'STATUS'
    },
    {
      field: 'archived',
      operation: 'eq',
      value: false
    }
  ];
  const getCriteriaFromFilterFields = (filterFields: FilterField[]) => {
    const initialCriteria: SearchCriteria = {
      filterFields: defaultFilterFields,
      pageSize: 10,
      pageNum: 0,
      direction: 'DESC'
    };
    let newFilterFields = [...initialCriteria.filterFields];
    filterFields.forEach(
      (filterField) =>
        (newFilterFields = newFilterFields.filter(
          (ff) => ff.field != filterField.field
        ))
    );
    return {
      ...initialCriteria,
      filterFields: [...newFilterFields, ...filterFields]
    };
  };
  const [criteria, setCriteria] = useState<SearchCriteria>(
    getCriteriaFromFilterFields([])
  );
  const previousPreparations = useRef<{ generation: number; ids: Set<number> }>(null);
  useEffect(() => {
    if (!offline.initialized || !canManage) return;
    const ids = new Set(offline.prepared.map(({ id }) => id));
    const previous = previousPreparations.current;
    previousPreparations.current = { generation, ids };
    if (
      !onlyOffline &&
      !offline.eligibilityDenied &&
      previous?.generation === generation &&
      preparedIdsInPage.some((id) => previous.ids.has(id) && !ids.has(id))
    ) {
      // The connected page omitted these rows while SQLite supplied their copies.
      setCriteria((current) => ({ ...current }));
    }
  }, [
    canManage,
    generation,
    offline.eligibilityDenied,
    offline.initialized,
    offline.prepared,
    onlyOffline,
    preparedIdsInPage
  ]);
  useEffect(() => {
    if (management && (!canManage || management.generation !== generation))
      setManagement(null);
  }, [canManage, generation, management]);
  useEffect(
    () => navigation.addListener('blur', () => setManagement(null)),
    [navigation]
  );
  useEffect(() => {
    if (!offline.initialized || onlyOffline) return;
    if (route.params?.fromHome && !fromHomeInit.current) {
      fromHomeInit.current = true;
      return;
    }
    dispatch(
      getWorkOrders({
        ...criteria,
        pageSize: 10,
        pageNum: 0,
        direction: 'DESC'
      })
    ).catch(offline.reportError);
    fromHomeInit.current = true;
  }, [
    criteria,
    onlyOffline,
    offline.initialized,
    offline.enabled,
    offline.syncSuccessSequence
  ]);

  const fetchMore = () => {
    if (!onlyOffline && !loadingGet && !lastPage)
      void dispatch(getMoreWorkOrders(criteria, currentPageNum + 1)).catch(
        offline.reportError
      );
  };
  useEffect(() => {
    const filterFields = route.params?.filterFields ?? [];
    if (filterFields.length)
      setCriteria(getCriteriaFromFilterFields(filterFields));
  }, [route]);

  const onRefresh = () => {
    if (onlyOffline) {
      void offline.sync();
      return;
    }
    setCriteria(getCriteriaFromFilterFields(route.params?.filterFields ?? []));
  };
  const onFilterChange = (newFilters: FilterField[]) => {
    const newCriteria = { ...criteria };
    newCriteria.filterFields = newFilters;
    setCriteria(newCriteria);
  };
  const onResetFilters = () => {
    setCriteria(getCriteriaFromFilterFields([]));
  };

  const onQueryChange = (query) => {
    onSearchQueryChange<WorkOrder>(
      query,
      criteria,
      setCriteria,
      setSearchQuery,
      [
        'title',
        'description',
        'feedback',
        'customId',
        'customFieldValues.value'
      ]
    );
  };
  useDebouncedEffect(
    () => {
      if (startedSearch) onQueryChange(searchQuery);
    },
    [searchQuery],
    1000
  );
  if (!offline.initialized) return <Text>{t('offline_preparing')}</Text>;
  return (
    <View
      style={{ ...styles.container, backgroundColor: theme.colors.background }}
    >
      <Fragment>
        <Searchbar
          placeholder={t('search')}
          onFocus={() => setStartedSearch(true)}
          onChangeText={setSearchQuery}
          value={searchQuery}
          style={{ backgroundColor: theme.colors.background }}
        />
        {offline.enabled && (
          <View style={styles.managePanel}>
            <View style={[styles.manageInset, styles.manageActions]}>
              <Button
                mode="text"
                icon="download-outline"
                disabled={!canManage}
                onPress={() => {
                  if (
                    !sessionChangeInProgress() &&
                    generation === sessionGeneration()
                  ) {
                    Keyboard.dismiss();
                    setManagement({ generation });
                  }
                }}
              >
                {t('offline_manage_preparations')}
              </Button>
              <Text variant="labelMedium">
                {t('offline_filter_prepared')} ({visiblePrepared.length})
              </Text>
            </View>
            {offline.networkAvailable && hasPendingCreations && (
              <Button
                compact
                icon="sync"
                style={styles.manageInset}
                onPress={() => navigation.navigate('OfflineWork')}
              >
                {t('offline_work_to_sync')}
              </Button>
            )}
            {atLimit && (
              <Text variant="bodySmall" style={styles.manageInset}>
                {t('offline_preparation_capacity')}
              </Text>
            )}
          </View>
        )}
        <ScrollView
          contentContainerStyle={{ paddingBottom: 100 }}
          style={styles.scrollView}
          onScroll={({ nativeEvent }) => {
            if (isCloseToBottom(nativeEvent)) fetchMore();
          }}
          refreshControl={
            <RefreshControl
              refreshing={onlyOffline ? offline.syncing : loadingGet}
              onRefresh={onRefresh}
              colors={[theme.colors.primary]}
            />
          }
          scrollEventThrottle={400}
        >
          {(!onlyOffline || offline.networkAvailable) && (
            <ScrollView
              horizontal
              style={{
                backgroundColor: 'white',
                borderRadius: 5,
                marginBottom: 2
              }}
              showsHorizontalScrollIndicator={false}
            >
              {!onlyOffline && (
                <IconButton
                  icon={
                    _.isEqual(criteria.filterFields, defaultFilterFields)
                      ? 'filter-outline'
                      : 'filter-check'
                  }
                  iconColor={
                    _.isEqual(criteria.filterFields, defaultFilterFields)
                      ? undefined
                      : 'white'
                  }
                  style={{
                    backgroundColor: _.isEqual(
                      criteria.filterFields,
                      defaultFilterFields
                    )
                      ? theme.colors.background
                      : theme.colors.primary
                  }}
                  onPress={() =>
                    navigation.navigate('WorkOrderFilters', {
                      filterFields: criteria.filterFields,
                      onFilterChange,
                      onReset: onResetFilters
                    })
                  }
                />
              )}
              {offline.enabled && offline.networkAvailable && (
                <TouchableOpacity
                  onPress={() => setOfflineFilter((current) => !current)}
                  style={{
                    backgroundColor: offlineFilter
                      ? theme.colors.primary
                      : theme.colors.background,
                    borderRadius: 20,
                    paddingHorizontal: 15,
                    margin: 5,
                    justifyContent: 'center'
                  }}
                >
                  <Text
                    style={{
                      color: offlineFilter ? 'white' : 'black',
                      fontWeight: 'bold'
                    }}
                  >
                    {t('offline_filter_prepared')}
                  </Text>
                </TouchableOpacity>
              )}
              {!onlyOffline && (
                <>
                  {hasViewOtherPermission(PermissionEntity.WORK_ORDERS) && (
                    <QuickFilter
                      filterFields={criteria.filterFields}
                      activeFilterField={{
                        field: 'assignedToUser',
                        operation: 'eq',
                        value: user.id
                      }}
                      onChange={onFilterChange}
                    />
                  )}
                  <EnumFilter
                    filterFields={criteria.filterFields}
                    onChange={onFilterChange}
                    completeOptions={['NONE', 'LOW', 'MEDIUM', 'HIGH']}
                    initialOptions={['NONE', 'LOW', 'MEDIUM', 'HIGH']}
                    fieldName="priority"
                    icon="signal"
                  />
                  <EnumFilter
                    filterFields={criteria.filterFields}
                    onChange={onFilterChange}
                    completeOptions={[
                      'OPEN',
                      'IN_PROGRESS',
                      'ON_HOLD',
                      'COMPLETE'
                    ]}
                    initialOptions={['OPEN', 'IN_PROGRESS', 'ON_HOLD']}
                    fieldName="status"
                    icon="circle-double"
                  />
                  {!_.isEqual(criteria.filterFields, defaultFilterFields) && (
                    <IconButton
                      icon={'close'}
                      iconColor={theme.colors.error}
                      style={{
                        backgroundColor: theme.colors.background
                      }}
                      onPress={() => onFilterChange(defaultFilterFields)}
                    />
                  )}
                </>
              )}
            </ScrollView>
          )}
          {offline.prepared
            .filter(
              (item) =>
                (onlyOffline || !item.creation) &&
                (!item.available || !offline.readable)
            )
            .map((item) => (
              <Button
                key={`unavailable:${item.id}`}
                onPress={() =>
                  navigation.navigate('WODetails', { id: item.id })
                }
              >
                {t('offline_unavailable')}
                {item.id > 0 ? ` #${item.id}` : ''}
              </Button>
            ))}
          {!!displayed.length ? (
            displayed.map(({ workOrder: serverWorkOrder, creation }) => {
              const workOrder = serverWorkOrder ??
                visiblePrepared.find((item) => item.id === creation?.localId)
                  ?.workOrder ?? {
                  ...creation.input,
                  id: creation.receipt?.createdWorkOrder?.id,
                  customId: creation.receipt?.createdWorkOrder?.customId,
                  status: 'OPEN' as const,
                  asset: creationOptions?.assets.find(
                    (asset) => asset.id === creation.input.assetId
                  ),
                  location: creationOptions?.locations.find(
                    (location) => location.id === creation.input.locationId
                  ),
                  image: null,
                  primaryUser: null,
                  assignedTo: []
                };
              const local = visiblePrepared.some(
                (item) => item.id === workOrder.id
              );
              return (
                <WorkOrderCard
                  key={creation?.id ?? workOrder.id}
                  workOrder={workOrder}
                  local={local}
                  showImages={!offline.enabled || offline.networkAvailable}
                  activity={local ? activity?.get(workOrder.id) : undefined}
                  missingFiles={missingFiles?.has(workOrder.id)}
                  creationLabel={
                    creation && workOrderCreationStatusKey[creation.status]
                  }
                  preparation={
                    creation ? undefined : requests.get(workOrder.id)
                  }
                  onPress={() => {
                    if (creation) {
                      if (creation.localId != null) {
                        navigation.push('WODetails', { id: creation.localId });
                      } else if (
                        offline.networkAvailable &&
                        creation.receipt?.createdWorkOrder
                      )
                        navigation.push('WODetails', {
                          id: creation.receipt.createdWorkOrder.id
                        });
                      else navigation.navigate('OfflineWork');
                      return;
                    }
                    navigation.push('WODetails', {
                      id: workOrder.id,
                      ...(offline.enabled && local
                        ? {}
                        : { workOrderProp: serverWorkOrder })
                    });
                  }}
                />
              );
            })
          ) : loadingGet ? null : (
            <View
              style={{
                backgroundColor: 'white',
                padding: 20,
                borderRadius: 10
              }}
            >
              <Text variant={'titleLarge'}>
                {t(
                  onlyOffline && !visiblePrepared.length
                    ? 'offline_empty_list'
                    : 'no_element_match_criteria'
                )}
              </Text>
            </View>
          )}
        </ScrollView>
        {canManage && management?.generation === generation && (
          <OfflinePreparationSheet
            key={management.generation}
            activity={activity}
            missingFiles={missingFiles}
            usage={preparationUsage}
            onClose={() =>
              setManagement((current) =>
                current === management ? null : current
              )
            }
            onOpenWorkOrder={(id) => {
              setManagement(null);
              navigation.navigate('WODetails', { id });
            }}
          />
        )}
      </Fragment>
    </View>
  );
}

const styles = StyleSheet.create({
  managePanel: { gap: 5 },
  manageInset: { marginHorizontal: 12 },
  manageActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between'
  },
  container: {
    flex: 1,
    justifyContent: 'center'
  },
  scrollView: {
    width: '100%',
    height: '100%'
  }
});
