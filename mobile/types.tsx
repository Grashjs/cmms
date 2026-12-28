/**
 * Learn more about using TypeScript with React Navigation:
 * https://reactnavigation.org/docs/typescript/
 */

import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import {
  CompositeScreenProps,
  NavigatorScreenParams
} from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import AdditionalCost from './models/additionalCost';
import WorkOrder from './models/workOrder';
import Part, { PartMiniDTO } from './models/part';
import Labor from './models/labor';
import { Task } from './models/tasks';
import { Customer, CustomerMiniDTO } from './models/customer';
import { Vendor, VendorMiniDTO } from './models/vendor';
import User, { OwnUser, UserMiniDTO } from './models/user';
import Team, { TeamMiniDTO } from './models/team';
import Location, { LocationMiniDTO } from './models/location';
import { AssetDTO, AssetMiniDTO } from './models/asset';
import Category from './models/category';
import { FilterField } from './models/page';
import Request from './models/request';
import Meter, { MeterMiniDTO } from './models/meter';

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}

export type RootStackParamList = {
  Root: NavigatorScreenParams<RootTabParamList> | undefined;
  AddWorkOrder: {
    location?: Pick<Location, 'id' | 'name'>;
    asset?: Pick<AssetDTO, 'id' | 'name'>;
    offlineCreation?: boolean;
    localCreationId?: string;
  };
  WorkOrderStats: undefined;
  OfflineWork: undefined;
  EditWorkOrder: { workOrder: WorkOrder; tasks: Task[] };
  EditRequest: { request: Request };
  EditAsset: { asset: AssetDTO };
  EditLocation: { location: Location };
  EditPart: { part: Part };
  EditMeter: { meter: Meter };
  EditUser: { user: User };
  EditCustomer: { customer: Customer };
  EditVendor: { vendor: Vendor };
  EditTeam: { team: Team };
  AddRequest: undefined;
  AddAsset: {
    location?: Location;
    parentAsset?: AssetDTO;
    nfcId?: string;
    barCode?: string;
    openedFromSelector?: boolean;
    onSuccess?: (asset: AssetMiniDTO) => void;
  };
  AddLocation:
    | {
        openedFromSelector?: boolean;
        onSuccess?: (location: LocationMiniDTO) => void;
      }
    | undefined;
  AddPart:
    | {
        openedFromSelector?: boolean;
        onSuccess?: (part: PartMiniDTO) => void;
        initialName?: string;
      }
    | undefined;
  AddMeter: undefined;
  AddUser:
    | {
        openedFromSelector?: boolean;
        onSuccess?: (user: UserMiniDTO) => void; //unused. May be used in the future
      }
    | undefined;
  WODetails: {
    id: number;
    workOrderProp?: WorkOrder;
    openedFromPush?: boolean;
    localWorkOnly?: boolean;
  };
  AssetDetails: { id: number; assetProp?: AssetDTO };
  LocationDetails: { id: number; locationProp?: Location };
  RequestDetails: { id: number; requestProp?: Request };
  UserDetails: { id: number; userProp?: OwnUser };
  UserProfile: undefined;
  TeamDetails: { id: number; teamProp?: Team };
  PartDetails: { id: number; partProp?: Part };
  MeterDetails: {
    id: number;
    meterProp?: Meter;
    onNewReading?: (readingValue: number) => void;
  };
  CustomerDetails: { id: number; customerProp?: Customer };
  VendorDetails: { id: number; vendorProp?: Vendor };
  Modal: undefined;
  Tasks: {
    tasksProps?: Task[];
    workOrderId: number;
  };
  SelectParts: { onChange: (parts: PartMiniDTO[]) => void; selected: number[] };
  SelectCustomers: {
    onChange: (customers: CustomerMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectVendors: {
    onChange: (vendors: VendorMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectUsers: {
    onChange: (users: UserMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectTeams: {
    onChange: (teams: TeamMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectMeters: {
    onChange: (meters: MeterMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectLocations: {
    offlineCreation?: boolean;
    onChange: (locations: LocationMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
  };
  SelectAssets: {
    offlineCreation?: boolean;
    onChange: (assets: AssetMiniDTO[]) => void;
    selected: number[];
    multiple: boolean;
    locationId: number | null;
  };
  SelectTasks: {
    onChange: (tasks: Task[]) => void;
    selected: Task[];
    offlineCreation?: boolean;
  };
  SelectChecklists: { onChange: (tasks: Task[]) => void; selected: Task[] };
  SelectTasksOrChecklist: {
    onChange: (tasks: Task[]) => void;
    selected: Task[];
    offlineCreation?: boolean;
  };
  SelectCategories: {
    onChange: (categories: Category[]) => void;
    selected: number[];
    multiple: boolean;
    type: string;
  };
  SelectNfc: { onChange: (value: string) => void };
  SelectBarcode: { onChange: (value: string) => void };
  CompleteWorkOrder: {
    workOrderId?: number;
    connectedWorkOrderId?: number;
    onReviewStatus?: (guard: import('./models/workOrder').WorkOrderStatusGuard) => void;
    onComplete?: (
      signature: string | undefined,
      feedback: string | undefined
    ) => Promise<any>;
    fieldsConfig: { feedback: boolean; signature: boolean };
  };
  NotFound: undefined;
  Meters: undefined;
  Parts: undefined;
  Locations: { id?: number; hierarchy?: number[] };
  Assets: { id?: number; hierarchy?: number[] };
  PeopleTeams: undefined;
  VendorsCustomers: undefined;
  Notifications: undefined;
  Settings: { highlightOffline?: boolean } | undefined;
  WorkOrderFilters: {
    filterFields: FilterField[];
    onFilterChange: (filterFields: FilterField[]) => void;
    onReset: () => void;
  };
  AddAdditionalCost: { workOrderId: number };
  EditAdditionalCost: { workOrderId: number; additionalCost: AdditionalCost };
  AddAdditionalTime: { workOrderId: number; connectedOnly?: boolean };
  EditAdditionalTime: { workOrderId: number; labor: Labor };
  ScanAsset: {
    onChange?: (asset: AssetMiniDTO) => void;
  };
  Feedback: undefined;
};

export type RootStackScreenProps<Screen extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, Screen>;

export type RootTabParamList = {
  Home: undefined;
  WorkOrders: { filterFields: FilterField[]; fromHome?: boolean };
  AddEntities: undefined;
  Requests: undefined;
  MoreEntities: undefined;
};
export type RootParamList = RootStackParamList & RootTabParamList;

export type RootTabScreenProps<Screen extends keyof RootTabParamList> =
  CompositeScreenProps<
    BottomTabScreenProps<RootTabParamList, Screen>,
    NativeStackScreenProps<RootStackParamList>
  >;
export type AuthStackParamList = {
  Welcome: undefined;
  Register: undefined;
  Login: undefined;
  Verify: undefined;
  CustomServer: undefined;
};
export type SuperUserStackParamList = {
  SwitchAccount: undefined;
};
export type AuthStackScreenProps<Screen extends keyof AuthStackParamList> =
  NativeStackScreenProps<AuthStackParamList, Screen>;

export type SuperUserStackScreenProps<
  Screen extends keyof SuperUserStackParamList
> = NativeStackScreenProps<SuperUserStackParamList, Screen>;
