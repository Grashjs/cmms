import React, { useContext } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Avatar, Button, Checkbox, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { IconWithLabel } from '../../../components/IconWithLabel';
import Tag from '../../../components/Tag';
import { CompanySettingsContext } from '../../../contexts/CompanySettingsContext';
import { useAppTheme } from '../../../custom-theme';
import { UserMiniDTO } from '../../../models/user';
import WorkOrder from '../../../models/workOrder';
import type {
  PreparationRequest,
  WorkOrderActivity
} from '../../../offline/types';
import { dayDiff } from '../../../utils/dates';
import { getUserInitials } from '../../../utils/displayers';
import { getPriorityColor, getStatusColor } from '../../../utils/overall';

interface WorkOrderCardProps {
  workOrder: Pick<
    WorkOrder,
    | 'title'
    | 'customId'
    | 'image'
    | 'status'
    | 'asset'
    | 'location'
    | 'primaryUser'
    | 'assignedTo'
  > &
    Partial<Pick<WorkOrder, 'priority' | 'dueDate'>>;
  local: boolean;
  showImages: boolean;
  activity?: WorkOrderActivity;
  missingFiles?: boolean;
  creationLabel?: string;
  preparation?: PreparationRequest;
  selected?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
}

export default function WorkOrderCard({
  workOrder,
  local,
  showImages,
  activity,
  missingFiles,
  creationLabel,
  preparation,
  selected,
  onPress,
  onRemove
}: WorkOrderCardProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const { getFormattedDate } = useContext(CompanySettingsContext);
  const status = activity?.status ?? workOrder.status;
  const badge = activity?.badge ?? 'offline_badge_prepared';
  const allUsers: UserMiniDTO[] = [];
  const userIds = new Set<number>();

  if (workOrder.primaryUser) {
    allUsers.push(workOrder.primaryUser);
    userIds.add(workOrder.primaryUser.id);
  }

  workOrder.assignedTo?.forEach((user) => {
    if (!userIds.has(user.id)) {
      allUsers.push(user);
      userIds.add(user.id);
    }
  });

  return (
    <TouchableOpacity
      accessibilityRole={selected === undefined ? undefined : 'checkbox'}
      accessibilityState={
        selected === undefined ? undefined : { checked: selected }
      }
      onPress={onPress}
    >
      <View style={styles.card}>
        {/* Header: Title, ID, and Status */}
        <View
          style={{
            display: 'flex',
            flexDirection: 'row',
            gap: 6
          }}
        >
          {workOrder.image && showImages ? (
            <Avatar.Image size={50} source={{ uri: workOrder.image?.url }} />
          ) : (
            <Avatar.Icon
              style={{
                backgroundColor: theme.colors.background
              }}
              color={'white'}
              icon={'clipboard-text-outline'}
              size={50}
            />
          )}
          <View style={{ flex: 1 }}>
            <View style={styles.cardHeader}>
              {selected !== undefined && (
                <View
                  pointerEvents="none"
                  importantForAccessibility="no-hide-descendants"
                >
                  <Checkbox.Android
                    status={selected ? 'checked' : 'unchecked'}
                  />
                </View>
              )}
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text
                  variant="titleMedium"
                  style={styles.cardTitle}
                  numberOfLines={2}
                >
                  {workOrder.title}
                </Text>
                {(workOrder.customId || !creationLabel) && (
                  <Text
                    variant={'bodySmall'}
                    style={{ color: 'grey' }}
                  >{`#${workOrder.customId}`}</Text>
                )}
              </View>
              <Tag
                text={t(status)}
                color="white"
                backgroundColor={getStatusColor(status, theme)}
              />
            </View>
            {creationLabel && (
              <Text variant="labelSmall">{t(creationLabel)}</Text>
            )}
            {local &&
              (!creationLabel || badge !== 'offline_badge_prepared') &&
              badge !== creationLabel &&
              (badge !== 'offline_badge_prepared' || !missingFiles) && (
                <Text variant="labelSmall">{t(badge)}</Text>
              )}
            {local && missingFiles && (
              <Text variant="labelSmall">
                {t('offline_files_not_downloaded')}
              </Text>
            )}
            {!local && preparation && (
              <Text variant="labelSmall">
                {t(
                  preparation.state === 'FAILED'
                    ? 'offline_preparation_failed'
                    : 'offline_preparation_waiting'
                )}
              </Text>
            )}
            {/* Body: Asset and Location */}
            <View style={styles.cardBody}>
              {workOrder.asset && (
                <IconWithLabel
                  label={workOrder.asset.name}
                  icon="package-variant-closed"
                  color={theme.colors.grey}
                />
              )}
              {workOrder.location && (
                <IconWithLabel
                  label={workOrder.location.name}
                  icon="map-marker-outline"
                  color={theme.colors.grey}
                />
              )}
              {workOrder.priority && workOrder.priority !== 'NONE' && (
                <Tag
                  text={t(workOrder.priority)}
                  color={getPriorityColor(workOrder.priority, theme)}
                  backgroundColor={'transparent'}
                />
              )}
            </View>
            {/* Footer: Due Date and Assignees */}
            <View style={styles.cardFooter}>
              {workOrder.dueDate && (
                <IconWithLabel
                  color={
                    (dayDiff(new Date(workOrder.dueDate), new Date()) <= 2 ||
                      new Date() > new Date(workOrder.dueDate)) &&
                    workOrder.status !== 'COMPLETE'
                      ? theme.colors.error
                      : theme.colors.grey
                  }
                  label={getFormattedDate(workOrder.dueDate)}
                  icon="clock-alert-outline"
                />
              )}
              <View style={{ flex: 1 }} />
              {allUsers.length > 0 && (
                <View style={styles.assigneeContainer}>
                  {allUsers.slice(0, 3).map((user, index) => (
                    <View
                      key={user.id}
                      style={{ marginLeft: index > 0 ? -8 : 0 }}
                    >
                      {user.image && showImages ? (
                        <Avatar.Image
                          source={{ uri: user.image.url }}
                          size={24}
                        />
                      ) : (
                        <Avatar.Text size={24} label={getUserInitials(user)} />
                      )}
                    </View>
                  ))}
                  {allUsers.length > 3 && (
                    <Text variant="bodySmall" style={{ marginLeft: 8 }}>
                      +{allUsers.length - 3}
                    </Text>
                  )}
                </View>
              )}
            </View>
          </View>
        </View>
        {onRemove && (
          <Button compact onPress={onRemove}>
            {t('offline_remove')}
          </Button>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'white',
    marginBottom: 1,
    padding: 10
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8
  },
  cardTitle: {
    fontWeight: 'bold',
    marginBottom: 4,
    flexShrink: 1
  },
  cardBody: {
    gap: 10
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10
  },
  assigneeContainer: {
    flexDirection: 'row',
    alignItems: 'center'
  }
});
