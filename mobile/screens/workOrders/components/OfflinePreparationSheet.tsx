import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions
} from 'react-native';
import ActionSheet, {
  ActionSheetRef,
  useScrollHandlers
} from 'react-native-actions-sheet';
import { useHeaderHeight } from '@react-navigation/elements';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Button,
  IconButton,
  Portal,
  Searchbar,
  Text
} from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../../custom-theme';
import { useDebouncedEffect } from '../../../hooks/useDebouncedEffect';
import { SearchCriteria } from '../../../models/page';
import WorkOrder from '../../../models/workOrder';
import { useOffline } from '../../../offline/OfflineProvider';
import { offlineErrorKey } from '../../../offline/errors';
import {
  sessionChangeInProgress,
  sessionGeneration
} from '../../../offline/sessionBridge';
import type { WorkOrderActivity } from '../../../offline/types';
import { searchWorkOrdersPage } from '../../../slices/workOrder';
import { isCloseToBottom, onSearchQueryChange } from '../../../utils/overall';
import OfflinePreparationFilters, {
  PreparationCopyFilter,
  PreparationStatusFilter
} from './OfflinePreparationFilters';
import WorkOrderCard from './WorkOrderCard';

type PreparationPage = Awaited<ReturnType<typeof searchWorkOrdersPage>> & {
  criteria: SearchCriteria;
};

export default function OfflinePreparationSheet({
  activity,
  missingFiles,
  usage,
  onClose,
  onOpenWorkOrder
}: {
  activity?: Map<number, WorkOrderActivity>;
  missingFiles?: Set<number>;
  usage: string;
  onClose: () => void;
  onOpenWorkOrder: (id: number) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const offline = useOffline();
  const headerHeight = useHeaderHeight();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sheet = useRef<ActionSheetRef>(null);
  const scrollHandlers = useScrollHandlers<ScrollView>(
    'offline-preparation-list',
    sheet
  );
  const open = useRef(false);
  const request = useRef<symbol>(null);
  const generation = sessionGeneration();
  const initialErrorSequence = useRef(offline.errorSequence);
  const [copyFilter, setCopyFilter] = useState<PreparationCopyFilter>('all');
  const [statusFilter, setStatusFilter] =
    useState<PreparationStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [criteria, setCriteria] = useState<SearchCriteria>({
    filterFields: [],
    pageSize: 10,
    pageNum: 0,
    direction: 'DESC'
  });
  const [page, setPage] = useState<PreparationPage>();
  const [loading, setLoading] = useState(false);
  const [searchFailure, setSearchFailure] = useState<{
    pageNum: number;
    message: string;
  }>(null);
  const [refreshSequence, setRefreshSequence] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const connected = offline.networkAvailable;
  const visibleCopyFilter =
    !connected && copyFilter === 'missing' ? 'prepared' : copyFilter;
  const onlyOffline = !connected || visibleCopyFilter === 'prepared';
  const searchedQuery =
    criteria.filterFields.find(({ field }) => field === 'title')?.value ?? '';
  const searchPending = searchQuery !== searchedQuery;
  const listCriteria = useMemo<SearchCriteria>(() => {
    if (statusFilter === 'all') return criteria;
    return {
      ...criteria,
      filterFields: [
        ...criteria.filterFields,
        {
          field: 'status',
          operation: 'in',
          enumName: 'STATUS',
          value: '',
          values:
            statusFilter === 'complete'
              ? ['COMPLETE']
              : ['OPEN', 'IN_PROGRESS', 'ON_HOLD']
        }
      ]
    };
  }, [criteria, statusFilter]);

  const isCurrent = () =>
    open.current &&
    generation === sessionGeneration() &&
    !sessionChangeInProgress();

  useEffect(() => {
    open.current = true;
    sheet.current?.show();
    return () => {
      open.current = false;
    };
  }, []);

  useDebouncedEffect(
    () => {
      if (!searchPending) return;
      onSearchQueryChange<WorkOrder>(
        searchQuery,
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
    },
    [searchQuery],
    1000
  );

  const loadPage = async (pageNum: number) => {
    if (!isCurrent() || request.current) return;
    const attempt = Symbol();
    request.current = attempt;
    setLoading(true);
    setSearchFailure(null);
    try {
      const result = await searchWorkOrdersPage(
        { ...listCriteria, pageNum },
        generation
      );
      if (!isCurrent() || request.current !== attempt) return;
      setPage((previous) =>
        pageNum > 0 && previous?.criteria === listCriteria
          ? {
              ...result,
              criteria: listCriteria,
              orderedIds: [
                ...new Set([...previous.orderedIds, ...result.orderedIds])
              ],
              workOrders: {
                ...result.workOrders,
                content: [
                  ...previous.workOrders.content,
                  ...result.workOrders.content
                ]
              }
            }
          : { ...result, criteria: listCriteria }
      );
    } catch (error) {
      if (isCurrent() && request.current === attempt)
        setSearchFailure({ pageNum, message: offlineErrorKey(error) });
    } finally {
      if (request.current === attempt) {
        request.current = null;
        if (isCurrent()) setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (onlyOffline || searchPending) {
      setLoading(false);
      setSearchFailure(null);
      return;
    }
    void loadPage(0);
    return () => {
      request.current = null;
    };
  }, [
    listCriteria,
    onlyOffline,
    searchPending,
    refreshSequence,
    offline.syncSuccessSequence
  ]);

  const currentPage =
    !searchPending && page?.criteria === listCriteria ? page : null;
  const prepared = offline.prepared.filter(({ id }) => id > 0);
  const copies = new Map(prepared.map((item) => [item.id, item]));
  const requests = new Map(
    offline.preparations.map((item) => [item.workOrderId, item])
  );
  const savedWorkOrders = prepared
    .filter((item) => offline.readable && item.available && item.workOrder)
    .map((item) => item.workOrder);
  const matchingCopies = savedWorkOrders.filter(
    ({ title, description, customId }) =>
      `${title} ${description || ''} ${customId || ''}`
        .toLowerCase()
        .includes(searchQuery.toLowerCase())
  );
  const availableById = new Map([
    ...(currentPage?.workOrders.content ?? [])
      .filter(({ id }) => !copies.has(id))
      .map((workOrder) => [workOrder.id, workOrder] as const),
    ...savedWorkOrders.map((workOrder) => [workOrder.id, workOrder] as const)
  ]);
  const workOrders = (
    onlyOffline
      ? matchingCopies
      : (currentPage?.orderedIds ?? [])
          .map((id) => availableById.get(id))
          .filter(Boolean)
  ).filter(
    ({ id, status }) =>
      (visibleCopyFilter !== 'missing' || !copies.has(id)) &&
      (statusFilter === 'all' ||
        (status === 'COMPLETE') === (statusFilter === 'complete'))
  );
  if (!connected) workOrders.sort((a, b) => b.id - a.id);

  const selectableIds = new Set(
    workOrders
      .filter(
        ({ id }) =>
          !copies.has(id) &&
          (!requests.has(id) || requests.get(id).state === 'FAILED')
      )
      .map(({ id }) => id)
  );
  const visibleSelection = selected.filter((id) => selectableIds.has(id));
  const allVisibleSelected = visibleSelection.length === selectableIds.size;
  useEffect(() => {
    if (
      (onlyOffline || currentPage) &&
      selected.length !== visibleSelection.length
    )
      setSelected(visibleSelection);
  }, [onlyOffline, currentPage, selected.length, visibleSelection.length]);

  const refresh = () => setRefreshSequence((previous) => previous + 1);
  const fetchMore = () => {
    if (!onlyOffline && !loading && currentPage && !currentPage.workOrders.last)
      void loadPage(currentPage.workOrders.number + 1);
  };
  const enqueueSelection = async () => {
    if (!isCurrent() || adding || !visibleSelection.length) return;
    setAdding(true);
    try {
      await offline.prepareMany(visibleSelection);
      if (isCurrent()) setSelected([]);
    } catch (error) {
      if (isCurrent()) offline.reportError(error);
    } finally {
      if (isCurrent()) setAdding(false);
    }
  };
  const removeCopy = (id: number) =>
    Alert.alert(t('offline_remove'), t('offline_remove_clean_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('offline_remove'),
        style: 'destructive',
        onPress: () => {
          if (!isCurrent()) return;
          void offline
            .removeCleanPreparation(id)
            .then(() => {
              if (isCurrent()) refresh();
            })
            .catch((error) => {
              if (isCurrent()) offline.reportError(error);
            });
        }
      }
    ]);

  return (
    <ActionSheet
      ref={sheet}
      gestureEnabled
      onBeforeClose={() => {
        open.current = false;
      }}
      onClose={onClose}
      safeAreaInsets={insets}
      containerStyle={{
        backgroundColor: theme.colors.background,
        height: height - headerHeight,
        paddingBottom: insets.bottom
      }}
    >
      <Portal.Host>
        <View style={styles.header}>
          <Text
            variant="titleLarge"
            accessibilityRole="header"
            style={styles.title}
          >
            {t('offline_manage_preparations')}
          </Text>
          <IconButton
            icon="close"
            accessibilityLabel={t('close')}
            onPress={() => sheet.current?.hide()}
          />
        </View>
        <ScrollView
          {...scrollHandlers}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={400}
          onScroll={(event) => {
            scrollHandlers.onScroll(event);
            if (!searchFailure && isCloseToBottom(event.nativeEvent))
              fetchMore();
          }}
          refreshControl={
            <RefreshControl
              refreshing={onlyOffline ? offline.syncing : loading}
              onRefresh={onlyOffline ? () => void offline.sync() : refresh}
              colors={[theme.colors.primary]}
            />
          }
        >
          <View style={styles.controls}>
            <Text variant="labelMedium">{usage}</Text>
            {offline.creationOptionsStatus && (
              <Text variant="bodySmall" accessibilityLiveRegion="polite">
                {t(`offline_creation_options_${offline.creationOptionsStatus}`)}
              </Text>
            )}
            {connected &&
              (offline.creationOptionsStatus === 'failed' ||
                offline.creationOptionsStatus === 'refresh_failed') && (
                <Button compact onPress={() => void offline.retryConnection()}>
                  {t('retry')}
                </Button>
              )}
            <Searchbar
              placeholder={t('search')}
              value={searchQuery}
              onChangeText={setSearchQuery}
              style={{ backgroundColor: theme.colors.background }}
            />
            <OfflinePreparationFilters
              status={statusFilter}
              copy={visibleCopyFilter}
              networkAvailable={connected}
              onStatusChange={setStatusFilter}
              onCopyChange={setCopyFilter}
            />
            {offline.preparations.some(({ state }) => state === 'FULL') && (
              <Text variant="bodySmall">
                {t('offline_preparation_capacity')}
              </Text>
            )}
            {offline.error &&
              offline.errorSequence !== initialErrorSequence.current && (
                <Text variant="bodySmall" style={{ color: theme.colors.error }}>
                  {offline.error}
                </Text>
              )}
            {selectableIds.size > 0 && (
              <Button
                compact
                disabled={adding}
                onPress={() =>
                  setSelected(allVisibleSelected ? [] : [...selectableIds])
                }
              >
                {t(
                  allVisibleSelected
                    ? 'offline_deselect_all'
                    : 'offline_select_all'
                )}
              </Button>
            )}
            {!!visibleSelection.length && (
              <Button
                mode="contained"
                loading={adding}
                disabled={adding}
                onPress={() => void enqueueSelection()}
              >
                {t('offline_prepare')} ({visibleSelection.length})
              </Button>
            )}
            {offline.preparations.some(({ state }) => state !== 'FAILED') && (
              <Button
                compact
                disabled={!connected || offline.syncing}
                onPress={() => void offline.sync()}
              >
                {t('offline_sync')}
              </Button>
            )}
          </View>
          {prepared
            .filter((item) => !item.available || !offline.readable)
            .map(({ id }) => (
              <Button
                key={id}
                onPress={() => {
                  if (isCurrent()) onOpenWorkOrder(id);
                }}
              >
                {t('offline_unavailable')} #{id}
              </Button>
            ))}
          {workOrders.map((workOrder) => {
            const { id } = workOrder;
            const local = copies.has(id);
            const selectable = selectableIds.has(id);
            return (
              <WorkOrderCard
                key={id}
                workOrder={workOrder}
                local={local}
                showImages={connected}
                activity={local ? activity?.get(id) : undefined}
                missingFiles={missingFiles?.has(id)}
                preparation={requests.get(id)}
                selected={
                  selectable ? visibleSelection.includes(id) : undefined
                }
                onPress={
                  selectable && !adding
                    ? () =>
                        setSelected((ids) =>
                          ids.includes(id)
                            ? ids.filter((selectedId) => selectedId !== id)
                            : [...ids, id]
                        )
                    : undefined
                }
                onRemove={local ? () => removeCopy(id) : undefined}
              />
            );
          })}
          {!workOrders.length &&
            !loading &&
            !searchFailure &&
            (onlyOffline || !searchPending) && (
              <Text variant="titleLarge" style={styles.empty}>
                {t(
                  onlyOffline && !savedWorkOrders.length
                    ? 'offline_empty_list'
                    : 'no_element_match_criteria'
                )}
              </Text>
            )}
          {!onlyOffline && searchFailure && (
            <View style={styles.controls}>
              <Text variant="bodySmall" style={{ color: theme.colors.error }}>
                {t(searchFailure.message)}
              </Text>
              <Button onPress={() => void loadPage(searchFailure.pageNum)}>
                {t('retry')}
              </Button>
            </View>
          )}
          {!onlyOffline &&
            !searchFailure &&
            currentPage &&
            !currentPage.workOrders.last && (
              <Button loading={loading} disabled={loading} onPress={fetchMore}>
                {t('more')}
              </Button>
            )}
        </ScrollView>
      </Portal.Host>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', paddingLeft: 12 },
  title: { flex: 1 },
  controls: { gap: 5, paddingHorizontal: 12, marginBottom: 8 },
  list: { flex: 1 },
  listContent: { paddingBottom: 8 },
  empty: { backgroundColor: 'white', borderRadius: 10, padding: 20 }
});
