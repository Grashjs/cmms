import { useIsFocused } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { Button, IconButton, List, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { combineLatest } from 'rxjs';
import { useOffline } from '../offline/OfflineProvider';
import { workOrderCreationStatusKey } from '../offline/errors';
import { sessionGeneration } from '../offline/sessionBridge';
import { canSyncPendingWork, canSyncWorkOrderCreation } from '../offline/types';
import type {
  LocalWorkOrderCreation,
  PendingWork,
  PreparedWorkOrderSummary
} from '../offline/types';
import type { RootStackScreenProps } from '../types';

type WorkGroup = {
  key: string;
  id?: number;
  copy?: PreparedWorkOrderSummary;
  creation?: LocalWorkOrderCreation;
  states: Map<string, Set<string>>;
  canSync: boolean;
};

function itemState(item: PendingWork) {
  if (item.kind === 'DRAFT')
    return item.activeTimer
      ? 'offline_time_running_local'
      : 'offline_draft_saved';
  if (item.status === 'APPLIED') return 'offline_refresh_pending';
  if (item.status === 'SENDING') return 'offline_sending';
  if (item.status === 'QUEUED' && !canSyncPendingWork(item))
    return 'offline_work_to_review';
  return workOrderCreationStatusKey[item.status];
}

function groupWork(
  items: PendingWork[],
  creations: LocalWorkOrderCreation[],
  copies: PreparedWorkOrderSummary[]
) {
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  const byCreation = new Map<string, PreparedWorkOrderSummary>();
  for (const copy of copies) {
    if (copy.creation) {
      byId.set(copy.creation.localId, copy);
      byCreation.set(copy.creation.operationId, copy);
    }
  }
  const groups = new Map<string, WorkGroup>();
  const groupFor = (id?: number, creation?: LocalWorkOrderCreation) => {
    const copy = byId.get(id);
    const key = copy ? String(copy.id) : id != null ? String(id) : creation.id;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        id: copy?.id ?? id,
        copy,
        states: new Map(),
        canSync: false
      };
      groups.set(key, group);
    }
    return group;
  };
  const addState = (group: WorkGroup, state: string, field: string) => {
    const fields = group.states.get(state) ?? new Set<string>();
    fields.add(field);
    group.states.set(state, fields);
  };
  for (const creation of creations) {
    if (creation.status === 'ABANDONED') continue;
    const id = byCreation.get(creation.id)?.id ?? creation.localId;
    // An accepted creation only needs attention here until its local copy is bound.
    if (creation.status === 'APPLIED' && !(id < 0)) continue;
    const group = groupFor(id, creation);
    const deleted = group.copy?.unavailableReason === 'TARGET_NOT_FOUND';
    group.creation = creation;
    group.canSync = !deleted && canSyncWorkOrderCreation(creation);
    addState(
      group,
      creation.status === 'APPLIED' && !deleted
        ? 'offline_refresh_pending'
        : workOrderCreationStatusKey[creation.status],
      'work_order'
    );
  }
  const fields: Record<PendingWork['field'], string> = {
    value: 'tasks',
    notes: 'tasks',
    comment: 'comments',
    attachments: 'files',
    time: 'time',
    status: 'offline_status_request'
  };
  for (const item of items) {
    const group = groupFor(item.workOrderId);
    const state = itemState(item);
    addState(
      group,
      state,
      item.field === 'status' && item.value === 'COMPLETE'
        ? 'offline_closure_submit'
        : fields[item.field]
    );
    if (group.id > 0 && canSyncPendingWork(item))
      group.canSync = true;
  }
  const priority = (group: WorkGroup) => {
    if (
      [
        'offline_badge_conflict',
        'offline_badge_refused',
        'offline_work_to_review'
      ].some((state) => group.states.has(state))
    )
      return 0;
    return group.canSync ? 1 : 2;
  };
  return [...groups.values()].sort((a, b) => priority(a) - priority(b));
}

export default function OfflineWorkScreen({
  navigation
}: RootStackScreenProps<'OfflineWork'>) {
  const { t } = useTranslation();
  const offline = useOffline();
  const focused = useIsFocused();
  const repository = offline.repository;
  const [retry, setRetry] = useState(0);
  const [observation, setObservation] = useState<{
    owner: typeof repository;
    retry: number;
    data: [PendingWork[], LocalWorkOrderCreation[]] | null;
  }>();

  useEffect(() => {
    if (!focused || !offline.readable || !repository) return;
    const failed = () =>
      setObservation({ owner: repository, retry, data: null });
    try {
      const subscription = combineLatest([
        repository.observePendingWork(),
        repository.observeWorkOrderCreations()
      ]).subscribe({
        next: (data) => setObservation({ owner: repository, retry, data }),
        error: failed
      });
      return () => subscription.unsubscribe();
    } catch {
      failed();
    }
  }, [focused, offline.readable, repository, retry]);

  if (!offline.initialized || offline.lockVisible || offline.preferenceChanging)
    return null;
  const data =
    observation?.owner === repository && observation?.retry === retry
      ? observation.data
      : undefined;
  if (offline.readable && repository && data === undefined)
    return <Text style={styles.content}>{t('loading')}</Text>;
  if (offline.readable && repository && data === null)
    return (
      <View style={styles.content}>
        <Text>{t('offline_load_error')}</Text>
        <Button onPress={() => setRetry((attempt) => attempt + 1)}>
          {t('retry')}
        </Button>
      </View>
    );
  const groups =
    offline.readable && repository && data
      ? groupWork(...data, offline.prepared)
      : [];
  const canSync = groups.some((group) => group.canSync);
  const syncing = canSync && offline.syncing;
  const discardDraft = (id: string) => {
    const generation = sessionGeneration();
    Alert.alert(t('offline_discard'), t('offline_discard_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('offline_discard'),
        style: 'destructive',
        onPress: () => {
          if (generation === sessionGeneration())
            void offline.abandonOperation(id).catch(offline.reportError);
        }
      }
    ]);
  };
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {offline.enabled ? (
        <>
          <Button
            icon="sync"
            mode="contained"
            loading={syncing}
            disabled={
              !canSync ||
              !offline.writable ||
              !offline.networkAvailable ||
              offline.syncing
            }
            onPress={() => void offline.sync()}
          >
            {t(syncing ? 'offline_syncing' : 'offline_sync')}
          </Button>
          {groups.length === 0 && <Text>{t('offline_nothing_to_sync')}</Text>}
          {groups.map(({ key, id, copy, creation, states }) => {
            const unavailable = copy ? !copy.available : !creation;
            const title = unavailable
              ? null
              : copy?.workOrder?.title ?? creation?.input.title;
            const reference =
              unavailable && id > 0 ? String(id) : copy?.workOrder?.customId;
            const canResume = creation?.status === 'DRAFT' && offline.writable;
            return (
              <List.Item
                key={key}
                title={title || t('work_order')}
                titleNumberOfLines={2}
                description={() => (
                  <View>
                    {!!reference && (
                      <Text variant="bodySmall">#{reference}</Text>
                    )}
                    {unavailable && (
                      <Text variant="bodySmall">{t('offline_orphan')}</Text>
                    )}
                    {[...states].map(([state, fields]) => (
                      <Text key={state} variant="bodySmall">
                        {t(state)} ·{' '}
                        {[...fields].map((field) => t(field)).join(', ')}
                      </Text>
                    ))}
                  </View>
                )}
                right={canResume
                  ? () => (
                      <IconButton
                        icon="delete-outline"
                        accessibilityLabel={t('offline_discard')}
                        onPress={() => discardDraft(creation.id)}
                      />
                    )
                  : id != null ? (props) => <List.Icon {...props} icon="chevron-right" /> : undefined}
                onPress={() => {
                  if (id != null) {
                    navigation.push('WODetails', { id, localWorkOnly: true });
                  } else if (canResume) {
                    navigation.push('AddWorkOrder', {
                      offlineCreation: true,
                      localCreationId: creation.id
                    });
                  }
                }}
              />
            );
          })}
        </>
      ) : (
        <Text>
          {t(
            offline.eligibilityDenied
              ? 'offline_preference_denied'
              : 'offline_disabled'
          )}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 }
});
