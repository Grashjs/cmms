import ActionSheet, {
  ActionSheetRef,
  SheetProps
} from 'react-native-actions-sheet';
import { View } from 'react-native';
import { Divider, List, Text } from 'react-native-paper';
import * as React from 'react';
import { useContext, useRef } from 'react';
import { RootStackParamList } from '../../types';
import { useTranslation } from 'react-i18next';
import useAuth from '../../hooks/useAuth';
import { PermissionEntity } from '../../models/role';
import { useNetInfo } from '@react-native-community/netinfo';
import { CustomSnackBarContext } from '../../contexts/CustomSnackBarContext';
import { useOffline } from '../../offline/OfflineProvider';
import { IconSource } from 'react-native-paper/lib/typescript/components/Icon';

export default function CreateEntitiesSheet(
  props: SheetProps<{ navigation: any }>
) {
  const { t } = useTranslation();
  const { hasCreatePermission } = useAuth();
  const netInfo = useNetInfo();
  const offline = useOffline();
  const localOnly = offline.enabled && !offline.networkAvailable;
  const canCreateLocally =
    localOnly &&
    offline.initialized &&
    !offline.lockVisible &&
    hasCreatePermission(PermissionEntity.WORK_ORDERS);
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const actionSheetRef = useRef<ActionSheetRef>(null);
  const entities: {
    title: string;
    icon: IconSource;
    goTo: keyof RootStackParamList;
    entity: PermissionEntity;
  }[] = [
    {
      title: t('work_order'),
      icon: 'clipboard-text-outline',
      goTo: 'AddWorkOrder',
      entity: PermissionEntity.WORK_ORDERS
    },
    {
      title: t('request'),
      icon: 'inbox-arrow-down-outline',
      goTo: 'AddRequest',
      entity: PermissionEntity.REQUESTS
    },
    {
      title: t('asset'),
      icon: 'package-variant-closed',
      goTo: 'AddAsset',
      entity: PermissionEntity.ASSETS
    },
    {
      title: t('location'),
      icon: 'map-marker-outline',
      goTo: 'AddLocation',
      entity: PermissionEntity.LOCATIONS
    },
    {
      title: t('part'),
      icon: 'archive-outline',
      goTo: 'AddPart',
      entity: PermissionEntity.PARTS_AND_MULTIPARTS
    },
    {
      title: t('meter'),
      icon: 'gauge',
      goTo: 'AddMeter',
      entity: PermissionEntity.METERS
    },
    {
      title: t('user'),
      icon: 'account-outline',
      goTo: 'AddUser',
      entity: PermissionEntity.PEOPLE_AND_TEAMS
    }
  ];
  return (
    <ActionSheet ref={actionSheetRef}>
      <View style={{ paddingHorizontal: 5, paddingVertical: 15 }}>
        <Text style={{ paddingHorizontal: 15 }} variant="headlineSmall">
          {t('create')}
        </Text>
        <Divider />
        {(localOnly ? canCreateLocally : netInfo.isInternetReachable) ? (
          <List.Section>
            {entities
              .filter(
                (entity) =>
                  hasCreatePermission(entity.entity) &&
                  (!localOnly || entity.goTo === 'AddWorkOrder')
              )
              .map((entity, index) => (
                <List.Item
                  key={index}
                  style={{ paddingHorizontal: 15 }}
                  title={entity.title}
                  left={() => <List.Icon icon={entity.icon} />}
                  onPress={() => {
                    if (localOnly)
                      props.payload.navigation.navigate('AddWorkOrder', {
                        offlineCreation: true
                      });
                    else props.payload.navigation.navigate(entity.goTo);
                    actionSheetRef.current.hide();
                  }}
                />
              ))}
          </List.Section>
        ) : (
          <Text style={{ padding: 20 }} variant={'bodyLarge'}>
            {t('no_internet_connection')}
          </Text>
        )}
      </View>
    </ActionSheet>
  );
}
