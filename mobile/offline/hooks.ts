import { useEffect, useState } from 'react';
import { useOffline } from './OfflineProvider';
import type {
  PreparedWorkOrderView,
  WorkOrderActivity,
  TaskView,
  PendingWork,
  TaskField,
  LocalWorkOrderCreation,
  WorkOrderCreationOptions
} from './types';
import type WorkOrder from '../models/workOrder';

/** Related connected lists retain IDs; prepared entities are projected from SQLite. */
export function useProjectedWorkOrders(
  connected: WorkOrder[],
  preparedIds: number[]
) {
  const offline = useOffline();
  return [
    ...connected,
    ...(offline.readable
      ? offline.prepared
          .filter(
            (item) =>
              preparedIds.includes(item.id) && item.available && item.workOrder
          )
          .map((item) => item.workOrder)
      : [])
  ];
}

export function useOfflineWorkOrder(id: number) {
  const offline = useOffline();
  const [value, setValue] = useState<{
    owner: typeof offline.repository;
    view: PreparedWorkOrderView | null;
  }>();
  useEffect(() => {
    const owner = offline.repository;
    if (!owner) return;
    const subscription = owner.observeWorkOrder(id).subscribe({
      next: (view) => setValue({ owner, view }),
      error: () => setValue(undefined)
    });
    return () => subscription.unsubscribe();
  }, [offline.repository, id]);
  return offline.readable && value?.owner === offline.repository && value?.view?.id === id
    ? value.view
    : null;
}

export function useWorkOrderId(id: number) {
  const { prepared } = useOffline();
  if (id > 0) return id;
  return prepared.find((item) => item.creation?.localId === id)?.id ?? id;
}

export function useOfflineTask(id: number, field: TaskField = 'value') {
  const offline = useOffline();
  const [value, setValue] = useState<TaskView | null>(null);
  useEffect(() => {
    setValue(null);
    if (!offline.repository) return;
    const subscription = offline.repository.observeTask(id, field).subscribe({
      next: setValue,
      error: () => setValue(null)
    });
    return () => subscription.unsubscribe();
  }, [offline.repository, id, field]);
  return offline.readable ? value : null;
}

export function usePendingWork(
  workOrderId?: number,
  enabled = true
): PendingWork[] {
  const offline = useOffline();
  const [value, setValue] = useState<{
    owner: typeof offline.repository;
    workOrderId?: number;
    items: PendingWork[];
  }>();
  useEffect(() => {
    const owner = offline.repository;
    if (!enabled || !owner) return;
    try {
      const subscription = owner
        .observePendingWork(workOrderId)
        .subscribe({
          next: (items) => setValue({ owner, workOrderId, items }),
          error: () => setValue(undefined)
        });
      return () => subscription.unsubscribe();
    } catch (failure) {
      // The preference can close the repository between render and this effect.
      if ((failure as { code?: string })?.code !== 'OFFLINE_DISABLED')
        throw failure;
    }
  }, [offline.repository, workOrderId, enabled]);
  return enabled && offline.readable && value?.owner === offline.repository && value?.workOrderId === workOrderId
    ? value?.items ?? []
    : [];
}

export function useWorkOrderActivity() {
  const { repository } = useOffline();
  const [observed, setObserved] = useState<{
    owner: typeof repository;
    items: Map<number, WorkOrderActivity>;
  }>();
  useEffect(() => {
    if (!repository) return;
    try {
      const subscription = repository.observeWorkOrderActivity().subscribe({
        next: (items) => setObserved({ owner: repository, items }),
        error: () => setObserved(undefined)
      });
      return () => subscription.unsubscribe();
    } catch (error) {
      if (error?.code !== 'OFFLINE_DISABLED') throw error;
    }
  }, [repository]);
  return repository && observed?.owner === repository
    ? observed.items
    : undefined;
}

export function usePreparationsMissingFiles() {
  const { repository } = useOffline();
  const [observed, setObserved] = useState<{
    owner: typeof repository;
    ids: Set<number>;
  }>();
  useEffect(() => {
    if (!repository) return;
    try {
      const subscription = repository
        .observePreparationsMissingFiles()
        .subscribe({
          next: (ids) => setObserved({ owner: repository, ids }),
          error: () => setObserved(undefined)
        });
      return () => subscription.unsubscribe();
    } catch (error) {
      if (error?.code !== 'OFFLINE_DISABLED') throw error;
    }
  }, [repository]);
  return repository && observed?.owner === repository
    ? observed.ids
    : undefined;
}

export function useWorkOrderCreations(enabled = true) {
  const { repository } = useOffline();
  const [observed, setObserved] = useState<{
    owner: typeof repository;
    items: LocalWorkOrderCreation[];
  }>();
  useEffect(() => {
    if (!enabled || !repository) return;
    try {
      const subscription = repository.observeWorkOrderCreations().subscribe({
        next: (items) => setObserved({ owner: repository, items }),
        error: () => setObserved(undefined)
      });
      return () => subscription.unsubscribe();
    } catch (failure) {
      if (failure?.code !== 'OFFLINE_DISABLED') throw failure;
    }
  }, [enabled, repository]);
  return enabled && repository && observed?.owner === repository
    ? observed.items
    : [];
}

export function useWorkOrderCreationOptions(enabled: boolean) {
  const { repository } = useOffline();
  const [observed, setObserved] = useState<{
    owner: typeof repository;
    options: WorkOrderCreationOptions | null;
  }>();
  useEffect(() => {
    if (!enabled || !repository) return;
    try {
      const subscription = repository.observeWorkOrderCreationOptions().subscribe({
        next: (options) => setObserved({ owner: repository, options }),
        error: () => setObserved(undefined)
      });
      return () => subscription.unsubscribe();
    } catch {
      setObserved(undefined);
    }
  }, [enabled, repository]);
  return enabled && repository && observed?.owner === repository
    ? observed.options
    : null;
}
