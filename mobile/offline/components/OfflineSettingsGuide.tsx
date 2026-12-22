import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { Platform, StyleSheet } from 'react-native';
import type { View } from 'react-native';
import { List, Switch } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { RootStackScreenProps } from '../../types';
import { OfflineIntroOverlay } from './OfflineIntroOverlay';

export function useOfflineSettingsGuide({
  navigation,
  route
}: RootStackScreenProps<'Settings'>) {
  const focused = useIsFocused();
  const requested =
    Platform.OS !== 'web' && route.params?.highlightOffline === true;
  const [highlighted, setHighlighted] = useState(requested);

  useEffect(() => {
    if (!focused) setHighlighted(false);
    else if (requested) {
      setHighlighted(true);
      navigation.setParams({ highlightOffline: undefined });
    }
  }, [focused, navigation, requested]);

  return {
    highlighted: highlighted && focused,
    dismiss: () => setHighlighted(false)
  };
}

export function OfflineSettingsGuide({
  settingRef,
  enabled,
  onDismiss
}: {
  settingRef: RefObject<View | null>;
  enabled: boolean;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [demoEnabled, setDemoEnabled] = useState(enabled);

  return (
    <OfflineIntroOverlay
      highlightAnchor={settingRef}
      hint={t('offline_intro_prepare_hint', {
        workOrders: t('work_orders'),
        manage: t('offline_manage_preparations')
      })}
      dismissLabel={t('offline_intro_done')}
      onDismiss={onDismiss}
      highlight={
        <List.Item
          style={styles.setting}
          title={t('offline_preference_title')}
          right={() => (
            <Switch
              accessibilityLabel={t('offline_preference_title')}
              value={demoEnabled}
              onValueChange={setDemoEnabled}
            />
          )}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  setting: { paddingHorizontal: 20 }
});
