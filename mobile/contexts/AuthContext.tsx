import {
  createContext,
  FC,
  ReactNode,
  useEffect,
  useReducer,
  useRef,
  useState
} from 'react';
import { OwnUser, UserResponseDTO } from '../models/user';
import api, {
  AUTH_REQUEST_TIMEOUT_MS,
  authHeader,
  Options,
  refreshAccessToken,
  setSessionExpiredHandler
} from '../utils/api';
import { verify } from '../utils/jwt';
import { Alert, AppState, Linking, Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { OfflineError } from '../offline/types';
import { getCredentials, setCredentials } from '../utils/credentialStore';
import {
  BootstrapSnapshot,
  rememberOnlineIdentity,
  restoreLocalAuthorization,
  revokeServerLocalAccess
} from '../offline/accessPolicy';
import { readOfflinePreference } from '../offline/preference';
import {
  assertSessionGeneration,
  beforeSessionChange,
  finishSessionChange,
  sessionChangeInProgress,
  sessionGeneration
} from '../offline/sessionBridge';
import {
  getCompanySettings,
  getUserInfos,
  getUserSettings
} from '../utils/userApi';
import { createNotificationsClient } from '../utils/notificationsSocket';
import UserSettings from '../models/userSettings';
import CompanySettings from '../models/companySettings';
import { GeneralPreferences } from '../models/generalPreferences';
import internationalization from '../i18n/i18n';
import { FieldConfiguration, FieldType } from '../models/fieldConfiguration';
import { Company } from '../models/company';
import { PermissionEntity } from '../models/role';
import { Audit } from '../models/audit';
import OwnSubscription from '../models/ownSubscription';
import { PlanFeature } from '../models/subscriptionPlan';
import { IField } from '../models/form';
import WorkOrder from '../models/workOrder';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useTranslation } from 'react-i18next';
import analytics from '@react-native-firebase/analytics';
import { useDispatch } from '../store';
import { revertAll } from '../utils/redux';
import { getApiUrl } from '../config';
import {
  getNotifications,
  newReceivedNotification
} from '../slices/notification';
import Notification from '../models/notification';
import { getMobileOverviewStats } from '../slices/analytics/workOrder';
import Meter from '../models/meter';
import { AssetDTO } from '../models/asset';
import Location from '../models/location';
import { UiConfiguration } from '../models/uiConfiguration';
import Constants from 'expo-constants';
import moment from 'moment-timezone';
import { getCustomFields } from '../slices/customField';
import * as Sentry from '@sentry/react-native';
import {
  initialize as initClarity,
  setCustomUserId
  // LogLevel
} from '@microsoft/react-native-clarity';
import Part from '../models/part';
import Request from '../models/request';

interface AuthState {
  localSession: boolean;
  isInitialized: boolean;
  isAuthenticated: boolean;
  user: UserResponseDTO | null;
  company: Company | null;
  userSettings: UserSettings | null;
  companySettings: CompanySettings | null;
  reviewEligible: boolean;
}

export type FieldConfigurationsType = 'workOrder' | 'request';

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt: string;
}

interface AuthContextValue extends AuthState {
  resumeServerSession: () => Promise<BootstrapSnapshot>;
  method: 'JWT';
  login: (email: string, password: string, ldap?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  reviewEligible: boolean;
  register: (values: any) => Promise<void>;
  getInfos: () => void;
  getServerSession: () => Promise<BootstrapSnapshot | null>;
  deleteAccount: () => Promise<void>;
  switchAccount: (id: number) => Promise<void>;
  patchUserSettings: (values: Partial<UserSettings>) => Promise<UserSettings>;
  patchUser: (values: Partial<OwnUser>) => Promise<void>;
  cancelSubscription: () => Promise<void>;
  resumeSubscription: () => Promise<void>;
  patchSubscription: (values: Partial<OwnSubscription>) => Promise<void>;
  patchCompany: (values: Partial<Company>) => Promise<void>;
  updatePassword: (values: {
    oldPassword: string;
    newPassword: string;
  }) => Promise<boolean>;
  downgrade: (users: number[]) => Promise<boolean>;
  upgrade: (users: number[]) => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  fetchUserSettings: () => Promise<void>;
  fetchCompanySettings: () => Promise<void>;
  fetchCompany: () => Promise<void>;
  patchGeneralPreferences: (
    values: Partial<GeneralPreferences>
  ) => Promise<void>;
  patchFieldConfiguration: (
    fieldName: string,
    fieldType: FieldType,
    fieldConfigurationsType: FieldConfigurationsType
  ) => Promise<void>;
  hasViewPermission: (permission: PermissionEntity) => boolean;
  hasViewOtherPermission: (permission: PermissionEntity) => boolean;
  hasFeature: (feature: PlanFeature) => boolean;
  hasCreatePermission: (permission: PermissionEntity) => boolean;
  hasEditPermission: <Entity extends Audit>(
    permission: PermissionEntity,
    entity: Entity
  ) => boolean;
  hasDeletePermission: <Entity extends Audit>(
    permission: PermissionEntity,
    entity: Entity
  ) => boolean;
  getFilteredFields: (fields: Array<IField>) => Array<IField>;
  patchUiConfiguration: (values: Omit<UiConfiguration, 'id'>) => Promise<void>;
}

interface AuthProviderProps {
  children: ReactNode;
}

type InitializeAction = {
  type: 'INITIALIZE';
  payload: {
    localSession?: boolean;
    userSettings?: UserSettings | null;
    isAuthenticated: boolean;
    user: UserResponseDTO | null;
    companySettings: CompanySettings | null;
    company: Company | null;
  };
};

type LoginAction = {
  type: 'LOGIN';
  payload: {
    user: UserResponseDTO;
    companySettings: CompanySettings;
    company: Company;
  };
};

type LogoutAction = {
  type: 'LOGOUT';
};

type RegisterAction = {
  type: 'REGISTER';
  payload: {
    user: UserResponseDTO;
    companySettings: CompanySettings;
    company: Company;
  };
};
type PatchUserSettingsAction = {
  type: 'PATCH_USER_SETTINGS';
  payload: {
    userSettings: UserSettings;
  };
};
type PatchUserAction = {
  type: 'PATCH_USER';
  payload: {
    user: UserResponseDTO;
  };
};
type PatchSubscriptionAction = {
  type: 'PATCH_SUBSCRIPTION';
  payload: {
    subscription: OwnSubscription;
  };
};
type CancelSubscriptionAction = {
  type: 'CANCEL_SUBSCRIPTION';
  payload: {};
};
type ResumeSubscriptionAction = {
  type: 'RESUME_SUBSCRIPTION';
  payload: {};
};
type UpgradeAction = {
  type: 'UPGRADE';
  payload: {};
};
type DowngradeAction = {
  type: 'DOWNGRADE';
  payload: {};
};
type PatchCompanyAction = {
  type: 'PATCH_COMPANY';
  payload: {
    company: Company;
  };
};
type FetchUserSettingsAction = {
  type: 'GET_USER_SETTINGS';
  payload: {
    userSettings: UserSettings;
  };
};
type FetchCompanySettingsAction = {
  type: 'GET_COMPANY_SETTINGS';
  payload: {
    companySettings: CompanySettings;
  };
};
type FetchCompanyAction = {
  type: 'GET_COMPANY';
  payload: {
    company: Company;
  };
};
type PatchGeneralPreferencesAction = {
  type: 'PATCH_GENERAL_PREFERENCES';
  payload: {
    generalPreferences: GeneralPreferences;
  };
};
type PatchFieldConfigurationAction = {
  type: 'PATCH_FIELD_CONFIGURATION';
  payload: {
    type: FieldConfigurationsType;
    fieldConfiguration: FieldConfiguration;
  };
};
type PatchUiConfigurationAction = {
  type: 'PATCH_UI_CONFIGURATION';
  payload: {
    uiConfiguration: UiConfiguration;
  };
};

type ReviewEligibleAction = {
  type: 'REVIEW_ELIGIBLE';
  payload: boolean;
};

type Action =
  | InitializeAction
  | LoginAction
  | LogoutAction
  | RegisterAction
  | PatchUserSettingsAction
  | PatchUserAction
  | FetchUserSettingsAction
  | FetchCompanySettingsAction
  | PatchGeneralPreferencesAction
  | PatchFieldConfigurationAction
  | FetchCompanyAction
  | PatchCompanyAction
  | PatchSubscriptionAction
  | CancelSubscriptionAction
  | ResumeSubscriptionAction
  | UpgradeAction
  | DowngradeAction
  | PatchUiConfigurationAction
  | ReviewEligibleAction;

const initialAuthState: AuthState = {
  localSession: false,
  isAuthenticated: false,
  isInitialized: false,
  user: null,
  company: null,
  userSettings: null,
  companySettings: null,
  reviewEligible: false
};

const setSession = async (
  accessToken: string | null,
  refreshToken: string | null
): Promise<void> => {
  await setCredentials(accessToken ? { accessToken, refreshToken } : null);
};

const handlers: Record<
  string,
  (state: AuthState, action: Action) => AuthState
> = {
  INITIALIZE: (state: AuthState, action: InitializeAction): AuthState => {
    const { isAuthenticated, user, companySettings, company } = action.payload;

    return {
      ...state,
      isAuthenticated,
      isInitialized: true,
      localSession: action.payload.localSession ?? false,
      userSettings: action.payload.userSettings ?? null,
      user,
      companySettings,
      company
    };
  },
  LOGIN: (state: AuthState, action: LoginAction): AuthState => {
    const { user, companySettings, company } = action.payload;

    return {
      ...state,
      isAuthenticated: true,
      localSession: false,
      user,
      companySettings,
      company
    };
  },
  LOGOUT: (state: AuthState): AuthState => ({
    ...state,
    isAuthenticated: false,
    localSession: false,
    user: null,
    company: null,
    companySettings: null,
    userSettings: null
  }),
  REGISTER: (state: AuthState, action: RegisterAction): AuthState => {
    const { user, companySettings, company } = action.payload;

    return {
      ...state,
      isAuthenticated: true,
      localSession: false,
      user,
      companySettings,
      company
    };
  },
  PATCH_USER_SETTINGS: (
    state: AuthState,
    action: PatchUserSettingsAction
  ): AuthState => {
    const { userSettings } = action.payload;
    return {
      ...state,
      userSettings
    };
  },
  PATCH_USER: (state: AuthState, action: PatchUserAction): AuthState => {
    const { user } = action.payload;
    return {
      ...state,
      user
    };
  },
  PATCH_SUBSCRIPTION: (
    state: AuthState,
    action: PatchSubscriptionAction
  ): AuthState => {
    const { subscription } = action.payload;
    return {
      ...state,
      company: { ...state.company, subscription }
    };
  },
  CANCEL_SUBSCRIPTION: (
    state: AuthState,
    action: CancelSubscriptionAction
  ): AuthState => {
    return {
      ...state,
      company: {
        ...state.company,
        subscription: { ...state.company.subscription, cancelled: true }
      }
    };
  },
  RESUME_SUBSCRIPTION: (
    state: AuthState,
    action: CancelSubscriptionAction
  ): AuthState => {
    return {
      ...state,
      company: {
        ...state.company,
        subscription: { ...state.company.subscription, cancelled: false }
      }
    };
  },
  PATCH_UI_CONFIGURATION: (
    state: AuthState,
    action: PatchUiConfigurationAction
  ): AuthState => {
    return {
      ...state,
      user: { ...state.user, uiConfiguration: action.payload.uiConfiguration }
    };
  },
  PATCH_COMPANY: (state: AuthState, action: PatchCompanyAction): AuthState => {
    const { company } = action.payload;
    return {
      ...state,
      company
    };
  },
  GET_USER_SETTINGS: (
    state: AuthState,
    action: FetchUserSettingsAction
  ): AuthState => {
    const { userSettings } = action.payload;
    return {
      ...state,
      userSettings
    };
  },
  GET_COMPANY_SETTINGS: (
    state: AuthState,
    action: FetchCompanySettingsAction
  ): AuthState => {
    const { companySettings } = action.payload;
    return {
      ...state,
      companySettings
    };
  },
  GET_COMPANY: (state: AuthState, action: FetchCompanyAction): AuthState => {
    const { company } = action.payload;
    return {
      ...state,
      company
    };
  },
  PATCH_GENERAL_PREFERENCES: (
    state: AuthState,
    action: PatchGeneralPreferencesAction
  ): AuthState => {
    const { generalPreferences } = action.payload;
    return {
      ...state,
      companySettings: {
        ...state.companySettings,
        generalPreferences
      }
    };
  },
  UPGRADE: (state: AuthState, action: FetchCompanyAction): AuthState => {
    return {
      ...state,
      company: {
        ...state.company,
        subscription: { ...state.company.subscription, upgradeNeeded: false }
      }
    };
  },
  DOWNGRADE: (state: AuthState, action: FetchCompanyAction): AuthState => {
    return {
      ...state,
      company: {
        ...state.company,
        subscription: { ...state.company.subscription, downgradeNeeded: false }
      }
    };
  },
  PATCH_FIELD_CONFIGURATION: (
    state: AuthState,
    action: PatchFieldConfigurationAction
  ): AuthState => {
    const { type, fieldConfiguration } = action.payload;
    const stateClone = { ...state };
    if (type === 'workOrder') {
      stateClone.companySettings.workOrderConfiguration.workOrderFieldConfigurations =
        stateClone.companySettings.workOrderConfiguration.workOrderFieldConfigurations.map(
          (fC) => {
            if (fieldConfiguration.id === fC.id) {
              return fieldConfiguration;
            }
            return fC;
          }
        );
    } else {
      stateClone.companySettings.workOrderRequestConfiguration.fieldConfigurations =
        stateClone.companySettings.workOrderRequestConfiguration.fieldConfigurations.map(
          (fC) => {
            if (fieldConfiguration.id === fC.id) {
              return fieldConfiguration;
            }
            return fC;
          }
        );
    }
    return stateClone;
  },
  REVIEW_ELIGIBLE: (
    state: AuthState,
    action: ReviewEligibleAction
  ): AuthState => {
    return {
      ...state,
      reviewEligible: action.payload
    };
  }
};

const reducer = (state: AuthState, action: Action): AuthState =>
  handlers[action.type] ? handlers[action.type](state, action) : state;

const AuthContext = createContext<AuthContextValue>({
  ...initialAuthState,
  method: 'JWT',
  resumeServerSession: async () => {
    throw new OfflineError('AUTHENTICATION_REQUIRED');
  },
  login: (email?: string, password?: string, ldap?: boolean) =>
    Promise.resolve(),
  logout: () => Promise.resolve(),
  register: () => Promise.resolve(),
  getInfos: () => Promise.resolve(),
  getServerSession: () => Promise.resolve(null),
  deleteAccount: () => Promise.resolve(),
  patchUserSettings: () => Promise.resolve(null),
  patchCompany: () => Promise.resolve(),
  patchUser: () => Promise.resolve(),
  patchSubscription: () => Promise.resolve(),
  cancelSubscription: () => Promise.resolve(),
  resumeSubscription: () => Promise.resolve(),
  fetchUserSettings: () => Promise.resolve(),
  fetchCompany: () => Promise.resolve(),
  updatePassword: () => Promise.resolve(false),
  resetPassword: () => Promise.resolve(false),
  fetchCompanySettings: () => Promise.resolve(),
  patchGeneralPreferences: () => Promise.resolve(),
  patchFieldConfiguration: () => Promise.resolve(),
  hasViewPermission: () => false,
  hasViewOtherPermission: () => false,
  getFilteredFields: () => [],
  hasFeature: () => false,
  hasCreatePermission: () => false,
  hasEditPermission: () => false,
  hasDeletePermission: () => false,
  downgrade: () => Promise.resolve(false),
  upgrade: () => Promise.resolve(false),
  switchAccount: () => Promise.resolve(),
  patchUiConfiguration: () => Promise.resolve(),
  reviewEligible: false
});

export const AuthProvider: FC<AuthProviderProps> = (props) => {
  const { children } = props;
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(reducer, initialAuthState);
  const serverSessionCheck = useRef<{
    generation: number;
    request: Promise<BootstrapSnapshot>;
  } | null>(null);
  const appState = useRef(AppState.currentState);
  const [openedSettings, setOpenedSettings] = useState<boolean>(false);
  const globalDispatch = useDispatch();
  // Read through a ref so the notifications socket does not need to be
  // recreated (or race) when the user settings change.
  const userSettingsRef = useRef<UserSettings | null>(null);
  userSettingsRef.current = state.userSettings;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        if (openedSettings) {
          registerForPushNotificationsAsync().then((token) =>
            savePushToken(token)
          );
          setOpenedSettings(false);
        }
      }

      appState.current = nextAppState;
    });

    return () => {
      subscription.remove();
    };
  }, [openedSettings]);
  const userId = state?.user?.id;
  const userEmail = state?.user?.email;
  const localSession = state.localSession;
  useEffect(() => {
    if (!userId || !userEmail || localSession) return;
    const generation = sessionGeneration();
    let cancelled = false;
    let restarting = false;
    let client: ReturnType<typeof createNotificationsClient> | null = null;
    const isCurrent = () =>
      !cancelled &&
      generation === sessionGeneration() &&
      !sessionChangeInProgress();
    const refreshOverviewStats = () => {
      const statsForAssignedWorkOrders =
        userSettingsRef.current?.statsForAssignedWorkOrders;
      if (statsForAssignedWorkOrders !== undefined)
        globalDispatch(getMobileOverviewStats(statsForAssignedWorkOrders));
    };
    const connect = async () => {
      const currentApiUrl = await getApiUrl();
      if (!isCurrent()) return;
      client = createNotificationsClient<Notification>({
        apiUrl: currentApiUrl,
        getToken: async () => {
          if (!isCurrent()) return null;
          const credentials = await getCredentials(currentApiUrl);
          return isCurrent() ? credentials?.accessToken ?? null : null;
        },
        destination: `/user/${userEmail}/notifications`,
        onNotification: (notification) => {
          if (!isCurrent()) return;
          globalDispatch(newReceivedNotification(notification));
          if (notification.notificationType === 'WORK_ORDER')
            refreshOverviewStats();
        },
        // Notifications sent while disconnected were not pushed: refetch them.
        onReconnect: () => {
          if (!isCurrent()) return;
          globalDispatch(
            getNotifications({
              filterFields: [],
              pageSize: 15,
              pageNum: 0,
              direction: 'DESC'
            })
          );
          refreshOverviewStats();
        }
      });
    };
    void connect().catch(() => undefined);
    // The OS suspends or kills the socket in background. When the app comes
    // back, reconnect right away instead of waiting for the next retry.
    const appStateSubscription = AppState.addEventListener(
      'change',
      (nextAppState) => {
        if (
          nextAppState === 'active' &&
          client &&
          !client.connected &&
          !restarting &&
          isCurrent()
        ) {
          const current = client;
          restarting = true;
          void current
            .deactivate()
            .then(() => {
              if (isCurrent()) current.activate();
            })
            .catch(() => undefined)
            .finally(() => {
              restarting = false;
            });
        }
      }
    );
    return () => {
      cancelled = true;
      appStateSubscription.remove();
      void client?.deactivate();
    };
  }, [userId, userEmail, localSession, globalDispatch]);
  const switchLanguage = ({ lng }: { lng: any }) => {
    internationalization.changeLanguage(lng);
  };
  const updateUserInfos = async (options?: Options) => {
    const generation = sessionGeneration();
    const serverUrl = await getApiUrl();
    assertSessionGeneration(generation);
    const user = await getUserInfos(options);
    assertSessionGeneration(generation);
    await setCredentials(
      (current) => current ? { ...current, companyId: user.companyId, userId: user.id } : undefined,
      serverUrl,
      generation
    );
    return user;
  };

  async function registerForPushNotificationsAsync() {
    let token: string;
    if (Device.isDevice) {
      const { status: existingStatus } =
        await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      if (finalStatus !== 'granted') {
        Alert.alert(t('error'), t('failed_push_notification'));
        return;
      }
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId;

      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    } else {
      Alert.alert('Must use physical device for Push Notifications');
    }

    if (Platform.OS === 'android') {
      Notifications.setNotificationChannelAsync('default', {
        name: 'default',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#5569ff'
      });
    }

    return token;
  }

  const checkPushNotificationState = async () => {
    // Get the current permission status using expo-notifications
    const { status: existingStatus } =
      await Notifications.getPermissionsAsync();

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();

      if (status === 'granted') {
        registerForPushNotificationsAsync().then((token) =>
          savePushToken(token)
        );
      } else {
        // Permission denied
        Alert.alert(
          t('no_notification_permission'),
          t('no_notification_permission_description'),
          [
            { text: t('cancel'), onPress: () => console.log('cancel') },
            {
              text: t('allow'),
              onPress: () => {
                Linking.openSettings();
                setOpenedSettings(true);
              }
            }
          ],
          { cancelable: false }
        );
        return;
      }
    } else {
      // Permission was already granted
      registerForPushNotificationsAsync().then((token) => savePushToken(token));
    }
  };
  const savePushToken = (token: string) => {
    if (token)
      api.post<{ success: boolean }>(`notifications/push-token`, { token });
  };
  const setupUser = async (
    user: UserResponseDTO,
    companySettings: CompanySettings,
    options?: Options
  ) => {
    const generation = sessionGeneration();
    switchLanguage({
      lng:
        user.language?.toLowerCase() ||
        companySettings.generalPreferences.language.toLowerCase()
    });
    checkPushNotificationState();
    globalDispatch(getCustomFields());
    getApiUrl().then((apiUrl) => {
      if (generation !== sessionGeneration()) return;
      if (apiUrl.toLowerCase().includes('api.atlas-cmms.com')) {
        const clarityId = Constants.expoConfig.extra.CLARITY_ID;
        if (clarityId) {
          initClarity(clarityId, {
            // logLevel: LogLevel.Verbose
          });
          setCustomUserId(user.email);
        }
        Sentry.setUser({
          id: user.id,
          email: user.email,
          username: user.firstName + ' ' + user.lastName
        });
      }
    });
    try {
      await api.post('reviews/session', {}, options);
      assertSessionGeneration(generation);
      api
        .get<{ eligible: boolean }>('reviews/eligibility', options)
        .then(({ eligible }) => {
          assertSessionGeneration(generation);
          dispatch({ type: 'REVIEW_ELIGIBLE', payload: eligible });
        })
        .catch(() => {
          /* Reviews must not prevent access to the application. */
        });
    } catch (e) {
      console.error('Review eligibility check failed', e);
    }
  };
  const getServerSession = async (): Promise<BootstrapSnapshot | null> => {
    if (state.localSession || !state.user || !state.company) return null;
    const generation = sessionGeneration();
    const serverUrl = await getApiUrl();
    try {
      assertSessionGeneration(generation);
    } catch {
      return null;
    }
    const credentials = await getCredentials(serverUrl);
    if (
      !credentials ||
      credentials.companyId !== state.user.companyId ||
      credentials.userId !== state.user.id
    )
      return null;
    try {
      assertSessionGeneration(generation);
    } catch {
      return null;
    }
    return {
      context: {
        serverUrl,
        companyId: state.user.companyId,
        userId: state.user.id
      },
      user: state.user,
      company: state.company,
      companySettings: state.companySettings,
      userSettings: state.userSettings
    };
  };
  const rememberSession = async (
    user: UserResponseDTO,
    company: Company,
    serverUrl: string
  ) => {
    if (Platform.OS === 'web') return;
    // Local identity storage must not block connected login.
    await rememberOnlineIdentity({
      context: { serverUrl, companyId: user.companyId, userId: user.id },
      user,
      company,
      companySettings: company.companySettings,
      userSettings: null
    }).catch(() => undefined);
  };
  const getInfos = async (sessionExpired = false): Promise<void> => {
    const generation = sessionGeneration();
    const serverUrl = await getApiUrl();
    let snapshot: BootstrapSnapshot | null = null;
    const bootstrap = new AbortController();
    const deadline = setTimeout(
      () => bootstrap.abort(),
      3 * AUTH_REQUEST_TIMEOUT_MS
    );
    const options = {
      timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      signal: bootstrap.signal
    };
    try {
      if (Platform.OS !== 'web') {
        const network = await NetInfo.fetch().catch(() => null);
        if (network?.isConnected === false)
          throw new OfflineError('NETWORK_UNAVAILABLE');
      }
      const credentials = await getCredentials(serverUrl);
      const authenticated =
        (credentials?.accessToken && (await verify(credentials.accessToken))) ||
        (credentials?.refreshToken && (await refreshAccessToken(serverUrl)));
      assertSessionGeneration(generation);
      if (authenticated) {
        const user = await updateUserInfos(options);
        assertSessionGeneration(generation);
        const company = await api.get<Company>(
          `companies/${user.companyId}`,
          options
        );
        assertSessionGeneration(generation);
        await rememberSession(user, company, serverUrl);
        assertSessionGeneration(generation);
        await setupUser(user, company.companySettings, options);
        assertSessionGeneration(generation);
        dispatch({
          type: 'INITIALIZE',
          payload: {
            isAuthenticated: true,
            localSession: false,
            user,
            companySettings: company.companySettings,
            company
          }
        });
        return;
      }
    } catch (error) {
      // The server may be unreachable. Local access is a separate, time-bounded authorization.
    } finally {
      clearTimeout(deadline);
    }
    if (generation !== sessionGeneration()) return;
    if (Platform.OS !== 'web') {
      snapshot = await restoreLocalAuthorization(serverUrl).catch(() => null);
      // The provider keeps a preference read failure behind its lock and allows a retry.
      if (
        snapshot &&
        !(await readOfflinePreference(snapshot.context).catch(() => true))
      )
        snapshot = null;
    }
    try {
      assertSessionGeneration(generation);
    } catch {
      return;
    }
    if (snapshot) {
      switchLanguage({
        lng:
          snapshot.user.language?.toLowerCase() ||
          snapshot.companySettings.generalPreferences.language.toLowerCase()
      });
      dispatch({
        type: 'INITIALIZE',
        payload: {
          isAuthenticated: true,
          localSession: true,
          user: snapshot.user,
          company: snapshot.company,
          companySettings: snapshot.companySettings,
          userSettings: snapshot.userSettings
        }
      });
    } else {
      if (sessionExpired) await beforeSessionChange('logout');
      try {
        if (sessionExpired) {
          globalDispatch(revertAll());
          Sentry.setUser(null);
        }
        dispatch({
          type: 'INITIALIZE',
          payload: {
            isAuthenticated: false,
            user: null,
            companySettings: null,
            company: null
          }
        });
      } finally {
        if (sessionExpired) finishSessionChange();
      }
    }
  };
  const switchAccount = async (id: number): Promise<void> => {
    const generation = sessionGeneration();
    const response = await api.get<AuthResponse>(
      `auth/switch-account?id=${id}`
    );
    assertSessionGeneration(generation);
    await loginInternal(response.accessToken, response.refreshToken, 'account');
  };
  const loginInternal = async (
    accessToken: string,
    refreshToken: string,
    reason: 'login' | 'account' = 'login'
  ) => {
    await beforeSessionChange(reason);
    try {
      if (Platform.OS !== 'web') await revokeServerLocalAccess(await getApiUrl());
      globalDispatch(revertAll());
      dispatch({ type: 'LOGOUT' });
      await setSession(accessToken, refreshToken);
    } finally {
      finishSessionChange();
    }
    const generation = sessionGeneration();
    const serverUrl = await getApiUrl();
    assertSessionGeneration(generation);
    const user = await updateUserInfos();
    assertSessionGeneration(generation);
    const company = await api.get<Company>(`companies/${user.companyId}`);
    assertSessionGeneration(generation);
    await rememberSession(user, company, serverUrl);
    assertSessionGeneration(generation);
    await setupUser(user, company.companySettings);
    assertSessionGeneration(generation);
    dispatch({
      type: 'LOGIN',
      payload: { user, companySettings: company.companySettings, company }
    });
  };

  const login = async (
    email: string,
    password: string,
    ldap?: boolean
  ): Promise<void> => {
    const generation = sessionGeneration();
    const response = await api.post<AuthResponse>(
      `auth/signin${ldap ? '-ldap' : ''}`,
      ldap
        ? {
            username: email,
            password
          }
        : {
            email,
            type: 'client',
            password
          },
      { publicRoute: true, headers: await authHeader(true) }
    );
    assertSessionGeneration(generation);
    const { accessToken, refreshToken } = response;
    return loginInternal(accessToken, refreshToken);
  };

  const resumeServerSession = (): Promise<BootstrapSnapshot> => {
    const generation = sessionGeneration();
    if (serverSessionCheck.current?.generation === generation)
      return serverSessionCheck.current.request;
    const request = (async () => {
      if (!state.user || !state.company)
        throw new OfflineError('AUTHENTICATION_REQUIRED');
      const serverUrl = await getApiUrl();
      assertSessionGeneration(generation);
      // auth/me already retries with a refreshed token when the server returns 401.
      const options = { timeoutMs: AUTH_REQUEST_TIMEOUT_MS };
      const user = await getUserInfos(options);
      assertSessionGeneration(generation);
      if (user.id !== state.user.id || user.companyId !== state.user.companyId)
        throw new OfflineError('OFFLINE_CONTEXT_MISMATCH');

      const company = state.localSession
        ? await api.get<Company>(`companies/${user.companyId}`, options)
        : state.company;
      assertSessionGeneration(generation);
      if (Number(company?.id) !== user.companyId)
        throw new OfflineError('OFFLINE_CONTEXT_MISMATCH');

      const snapshot = {
        context: { serverUrl, userId: user.id, companyId: user.companyId },
        user,
        company,
        companySettings: company.companySettings,
        userSettings: state.userSettings
      };
      if (state.localSession)
        dispatch({
          type: 'INITIALIZE',
          payload: { ...snapshot, isAuthenticated: true, localSession: false }
        });
      return snapshot;
    })().finally(() => {
      if (serverSessionCheck.current?.request === request) serverSessionCheck.current = null;
    });
    serverSessionCheck.current = { generation, request };
    return request;
  };

  const logout = async (): Promise<void> => {
    await beforeSessionChange('logout');
    try {
      const url = await getApiUrl();
      const credentials = await getCredentials(url).catch(() => null);
      if (Platform.OS !== 'web') await revokeServerLocalAccess(url);
      await setCredentials(null, url);
      globalDispatch(revertAll());
      Sentry.setUser(null);
      dispatch({ type: 'LOGOUT' });
      // Only revoke this device's session. A request without a refresh token
      // takes the legacy server path that revokes all sessions.
      if (credentials?.accessToken && credentials.refreshToken?.trim()) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          await fetch(url + 'auth/logout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${credentials.accessToken}`
            },
            body: JSON.stringify({ refreshToken: credentials.refreshToken }),
            signal: controller.signal
          });
        } catch {
          /* Local logout does not depend on network availability. */
        } finally {
          clearTimeout(timeout);
        }
      }
    } finally {
      finishSessionChange();
    }
  };

  const deleteAccount = async (): Promise<void> => {
    if (!state.user) {
      return;
    }

    await api.post<{ success: boolean }>('auth/delete-account-request', {});
  };

  const register = async (values): Promise<void> => {
    const response = await api.post<{
      message: string;
      success: boolean;
      refreshToken: string;
    }>(
      'auth/signup',
      {
        ...values,
        timeZone: moment.tz.guess(),
        utmParams: { referrer: `${Platform.OS}_app` }
      },
      { publicRoute: true, headers: await authHeader(true) }
    );
    const { message, success, refreshToken } = response;
    if (message.startsWith('Successful')) {
      return;
    } else {
      await loginInternal(message, refreshToken);
      await analytics().logEvent('sign_up', {
        email: values.email,
        firstName: values.firstName,
        lastName: values.lastName,
        employeesCount: values.employeesCount
      });
    }
  };

  const patchUserSettings = async (
    values: Partial<UserSettings>
  ): Promise<UserSettings> => {
    const userSettings = await api.patch<UserSettings>(
      `user-settings/${state.userSettings.id}`,
      values
    );
    dispatch({
      type: 'PATCH_USER_SETTINGS',
      payload: {
        userSettings
      }
    });
    return userSettings;
  };
  const patchCompany = async (values: Partial<Company>): Promise<void> => {
    const company = await api.patch<Company>(`companies/${state.company.id}`, {
      ...state.company,
      ...values
    });
    dispatch({
      type: 'PATCH_COMPANY',
      payload: {
        company
      }
    });
  };
  const patchUser = async (values: Partial<OwnUser>): Promise<void> => {
    const user = await api.patch<UserResponseDTO>(`users/${state.user.id}`, {
      ...state.user,
      ...values
    });
    dispatch({
      type: 'PATCH_USER',
      payload: {
        user
      }
    });
  };
  const patchSubscription = async (values: OwnSubscription): Promise<void> => {
    dispatch({
      type: 'PATCH_SUBSCRIPTION',
      payload: {
        subscription: values
      }
    });
  };
  const cancelSubscription = async (): Promise<void> => {
    const response = await api.get<{ success: boolean }>(`fast-spring/cancel`);
    const { success } = response;
    if (success) {
      dispatch({
        type: 'CANCEL_SUBSCRIPTION',
        payload: {}
      });
    }
  };
  const resumeSubscription = async (): Promise<void> => {
    const response = await api.get<{ success: boolean }>(`fast-spring/resume`);
    const { success } = response;
    if (success) {
      dispatch({
        type: 'RESUME_SUBSCRIPTION',
        payload: {}
      });
    }
  };
  const updatePassword = async (values: {
    oldPassword: string;
    newPassword: string;
  }): Promise<boolean> => {
    const generation = sessionGeneration();
    const serverUrl = await getApiUrl();
    assertSessionGeneration(generation);
    const response = await api.post<{
      accessToken: string;
      refreshToken: string;
    }>(`auth/updatepwd`, values);
    const { accessToken, refreshToken } = response;
    assertSessionGeneration(generation);
    const credentials = await getCredentials(serverUrl);
    await setCredentials(
      { ...credentials, accessToken, refreshToken },
      serverUrl,
      generation
    );
    return true;
  };
  const resetPassword = async (email: string): Promise<boolean> => {
    const response = await api.get<{ success: boolean }>(
      `auth/resetpwd?email=${email}`,
      { publicRoute: true, headers: await authHeader(true) }
    );
    const { success } = response;
    return success;
  };
  const fetchUserSettings = async (): Promise<void> => {
    const userSettings = await getUserSettings(state.user.userSettingsId);
    dispatch({
      type: 'GET_USER_SETTINGS',
      payload: {
        userSettings
      }
    });
  };

  const fetchCompanySettings = async (): Promise<void> => {
    const companySettings = await getCompanySettings(
      state.user.companySettingsId
    );
    dispatch({
      type: 'GET_COMPANY_SETTINGS',
      payload: {
        companySettings
      }
    });
  };
  const fetchCompany = async (): Promise<void> => {
    const company = await api.get<Company>(`company/${state.user.companyId}`);
    dispatch({
      type: 'GET_COMPANY',
      payload: {
        company
      }
    });
  };
  const patchGeneralPreferences = async (
    values: Partial<GeneralPreferences>
  ): Promise<void> => {
    const generalPreferences = await api.patch<GeneralPreferences>(
      `general-preferences/${state.companySettings.generalPreferences.id}`,
      { ...state.companySettings.generalPreferences, ...values }
    );
    dispatch({
      type: 'PATCH_GENERAL_PREFERENCES',
      payload: {
        generalPreferences
      }
    });
  };

  const patchFieldConfiguration = async (
    fieldName: string,
    fieldType: FieldType,
    fieldConfigurationsType: FieldConfigurationsType
  ): Promise<void> => {
    let id;
    if (fieldConfigurationsType === 'workOrder') {
      id =
        state.companySettings.workOrderConfiguration.workOrderFieldConfigurations.find(
          (workOrderFieldConfiguration) =>
            workOrderFieldConfiguration.fieldName === fieldName
        ).id;
    } else {
      id =
        state.companySettings.workOrderRequestConfiguration.fieldConfigurations.find(
          (fieldConfiguration) => fieldConfiguration.fieldName === fieldName
        ).id;
    }
    const fieldConfiguration = await api.patch<FieldConfiguration>(
      `field-configurations/${id}`,
      { fieldType }
    );
    dispatch({
      type: 'PATCH_FIELD_CONFIGURATION',
      payload: {
        type: fieldConfigurationsType,
        fieldConfiguration
      }
    });
  };
  const hasViewPermission = (permissionEntity: PermissionEntity) => {
    return state.user.role.viewPermissions.includes(permissionEntity);
  };
  const hasViewOtherPermission = (permissionEntity: PermissionEntity) => {
    return state.user.role.viewOtherPermissions.includes(permissionEntity);
  };
  const hasCreatePermission = (permissionEntity: PermissionEntity) => {
    return state.user.role.createPermissions.includes(permissionEntity);
  };
  const hasEditPermission = <Entity extends Audit>(
    permissionEntity: PermissionEntity,
    entity: Entity
  ) => {
    if (!entity) return false;
    if (permissionEntity === PermissionEntity.PEOPLE_AND_TEAMS) {
      return (
        state.user.id === entity.id ||
        state.user.role.editOtherPermissions.includes(permissionEntity)
      );
    } else if (permissionEntity === PermissionEntity.WORK_ORDERS) {
      const isAssignedTo = (workOrder: WorkOrder, user: OwnUser): boolean => {
        let users = [];
        if (workOrder.primaryUser) {
          users.push(workOrder.primaryUser);
        }
        if (workOrder.team) {
          users = users.concat(workOrder.team.users);
        }
        if (workOrder.assignedTo) {
          users = users.concat(workOrder.assignedTo);
        }
        return users.some((user1) => user1.id === user.id);
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as WorkOrder, state.user)
      );
    } else if (permissionEntity === PermissionEntity.METERS) {
      const isAssignedTo = (meter: Meter, user: OwnUser): boolean => {
        return meter.users.some((user1) => user1.id === user.id);
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as Meter, state.user)
      );
    } else if (permissionEntity === PermissionEntity.ASSETS) {
      const isAssignedTo = (asset: AssetDTO, user: OwnUser): boolean => {
        let users = [];
        if (asset.primaryUser) {
          users.push(asset.primaryUser);
        }
        if (asset.teams) {
          asset.teams.forEach((team) => {
            team.userIds.forEach((id) => users.push(id));
          });
        }
        if (asset.assignedTo) {
          users = users.concat(asset.assignedTo);
        }
        return users.some((user1) =>
          typeof user1 === 'number' ? user1 === user.id : user1.id === user.id
        );
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as AssetDTO, state.user)
      );
    } else if (permissionEntity === PermissionEntity.LOCATIONS) {
      const isAssignedTo = (location: Location, user: OwnUser): boolean => {
        let users = [];
        if (location.teams) {
          location.teams.forEach((team) => {
            team.userIds.forEach((id) => users.push(id));
          });
        }
        if (location.workers) {
          users = users.concat(location.workers);
        }
        return users.some((user1) =>
          typeof user1 === 'number' ? user1 === user.id : user1.id === user.id
        );
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as Location, state.user)
      );
    } else if (permissionEntity === PermissionEntity.REQUESTS) {
      const isAssignedTo = (request: Request, user: OwnUser): boolean => {
        let users = [];
        if (request.primaryUser) {
          users.push(request.primaryUser);
        }
        if (request.team) {
          users = users.concat(request.team.users);
        }
        if (request.assignedTo) {
          users = users.concat(request.assignedTo);
        }
        return users.some((user1) => user1.id === user.id);
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as Request, state.user)
      );
    } else if (
      permissionEntity === PermissionEntity.PARTS_AND_MULTIPARTS &&
      'assignedTo' in entity
    ) {
      const isAssignedTo = (part: Part, user: OwnUser): boolean => {
        let users = [];
        if (part.teams) {
          part.teams.forEach((team) => {
            team.userIds.forEach((id) => users.push(id));
          });
        }
        if (part.assignedTo) {
          users = users.concat(part.assignedTo);
        }
        return users.some((user1) =>
          typeof user1 === 'number' ? user1 === user.id : user1.id === user.id
        );
      };
      return (
        state.user.id === entity.createdBy ||
        state.user.role.editOtherPermissions.includes(permissionEntity) ||
        isAssignedTo(entity as unknown as Part, state.user)
      );
    }
    return (
      state.user.id === entity.createdBy ||
      state.user.role.editOtherPermissions.includes(permissionEntity)
    );
  };
  const hasDeletePermission = <Entity extends Audit>(
    permissionEntity: PermissionEntity,
    entity: Entity
  ) => {
    if (!entity) return false;
    return (
      state.user.id === entity.createdBy ||
      state.user.role.deleteOtherPermissions.includes(permissionEntity)
    );
  };
  const hasFeature = (feature: PlanFeature) => {
    return state.company.subscription.subscriptionPlan.features.includes(
      feature
    );
  };
  const getFilteredFields = (defaultFields: Array<IField>): IField[] => {
    let fields = [...defaultFields];
    if (!hasFeature(PlanFeature.FILE)) {
      fields = fields.filter((field) => field.type !== 'file');
    }
    const uiConfigurationFieldConfig: {
      key: keyof UiConfiguration;
      type2: IField['type2'][];
    }[] = [
      { key: 'locations', type2: ['location'] },
      { key: 'vendorsAndCustomers', type2: ['vendor', 'customer'] }
    ];
    const uiConfiguration = state.user.uiConfiguration;
    fields = fields.filter((field) => {
      for (const { key, type2 } of uiConfigurationFieldConfig) {
        if (!uiConfiguration[key] && type2.includes(field.type2)) {
          return false;
        }
      }
      return true;
    });
    return fields;
  };
  const upgrade = async (users: number[]) => {
    try {
      const { success } = await api.post<{ success: boolean }>(
        'subscriptions/upgrade',
        users,
        {},
        true
      );
      if (success)
        dispatch({
          type: 'UPGRADE',
          payload: {}
        });
      return success;
    } catch (err) {
      return false;
    }
  };
  const downgrade = async (users: number[]) => {
    try {
      const { success } = await api.post<{ success: boolean }>(
        'subscriptions/downgrade',
        users,
        {},
        true
      );
      if (success)
        dispatch({
          type: 'DOWNGRADE',
          payload: {}
        });
      return success;
    } catch (err) {
      return false;
    }
  };
  const patchUiConfiguration = async (
    values: Omit<UiConfiguration, 'id'>
  ): Promise<void> => {
    const uiConfiguration = await api.patch<UiConfiguration>(
      `ui-configurations`,
      values
    );
    dispatch({
      type: 'PATCH_UI_CONFIGURATION',
      payload: {
        uiConfiguration
      }
    });
  };
  useEffect(() => {
    getInfos();
  }, []);

  useEffect(
    () =>
      setSessionExpiredHandler(() => {
        void getInfos(true).catch(() => undefined);
      }),
    []
  );

  return (
    <AuthContext.Provider
      value={{
        ...state,
        method: 'JWT',
        resumeServerSession,
        login,
        logout,
        register,
        getInfos,
        getServerSession,
        deleteAccount,
        patchUser,
        patchSubscription,
        cancelSubscription,
        resumeSubscription,
        patchCompany,
        updatePassword,
        resetPassword,
        patchUserSettings,
        fetchUserSettings,
        fetchCompanySettings,
        fetchCompany,
        patchGeneralPreferences,
        patchFieldConfiguration,
        hasViewPermission,
        hasViewOtherPermission,
        hasFeature,
        getFilteredFields,
        hasEditPermission,
        hasDeletePermission,
        hasCreatePermission,
        upgrade,
        downgrade,
        switchAccount,
        patchUiConfiguration,
        reviewEligible: state.reviewEligible
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
