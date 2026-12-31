import { Audit } from './audit';
import Request from './request';
import Team from './team';
import Asset from './asset';
import File from './file';
import Location from './location';
import Category from './category';
import { OwnUser, UserMiniDTO } from './user';
import { CustomerMiniDTO } from './customer';
import PreventiveMaintenance from './preventiveMaintenance';
import { WorkOrderBase } from './workOrderBase';

export type Priority = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type WorkOrderStatus = 'OPEN' | 'ON_HOLD' | 'IN_PROGRESS' | 'COMPLETE';

export interface WorkOrderStatusGuard {
  baseRevision: number;
  activeTimerRuns: { laborId: number; timerRunId: string }[];
}

export default interface WorkOrder extends WorkOrderBase {
  category: Category | null;
  id: number;
  completedBy: OwnUser;
  completedOn: string;
  archived: boolean;
  parentRequest: Request;
  parentPreventiveMaintenance: PreventiveMaintenance;
  signature: string;
  feedback: string;
  requiredSignature: boolean;
  status: WorkOrderStatus;
  timerStatusRevision: number;
  audioDescription: File;
  customId: string;
  //parentPreventiveMaintenance:
}

export function isWorkOrderAssignedTo(
  workOrder: WorkOrder,
  userId: number
): boolean {
  return (
    workOrder.primaryUser?.id === userId ||
    !!workOrder.assignedTo?.some((user) => user.id === userId) ||
    !!workOrder.team?.users?.some((user) => user.id === userId)
  );
}

export interface WorkOrderMini {
  id: number;
  title: string;
  status: string;
  createdAt: string;
}
