import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import useAuth from '../../hooks/useAuth';
import { navigate, navigationRef } from '../../navigation/RootNavigation';
import { installationId } from '../accessPolicy';
import { useOffline } from '../OfflineProvider';
import { sessionChangeInProgress, sessionGeneration } from '../sessionBridge';
import { OfflineIntroOverlay } from './OfflineIntroOverlay';

const seenKey = 'atlas.offlineIntro.seenInstallation';
let seenInThisRun = false;

function isOnMainTabs() {
  if (!navigationRef.isReady()) return false;
  const state = navigationRef.getRootState();
  return state?.routes[state.index]?.name === 'Root';
}

export function OfflineIntro() {
  const { t } = useTranslation();
  const { localSession } = useAuth();
  const offline = useOffline();
  const [tabsFocused, setTabsFocused] = useState(false);
  const [appActive, setAppActive] = useState(
    AppState.currentState === 'active'
  );
  const [intro, setIntro] = useState<{
    installation: string;
    generation: number;
  } | null>(null);
  const generation = sessionGeneration();

  useEffect(() => {
    const updateFocus = () => setTabsFocused(isOnMainTabs());
    const onState = navigationRef.addListener('state', updateFocus);
    const onAppState = AppState.addEventListener('change', (state) =>
      setAppActive(state === 'active')
    );
    updateFocus();
    return () => {
      onState();
      onAppState.remove();
    };
  }, []);

  const canShow =
    tabsFocused &&
    appActive &&
    !localSession &&
    offline.initialized &&
    !offline.lockVisible;

  useEffect(() => {
    if (!canShow) {
      setIntro(null);
      return;
    }
    if (seenInThisRun || sessionChangeInProgress()) return;

    let current = true;
    const checkSeen = async () => {
      const installation = await installationId();
      if ((await AsyncStorage.getItem(seenKey)) === installation) {
        seenInThisRun = true;
        return;
      }
      if (
        current &&
        generation === sessionGeneration() &&
        !sessionChangeInProgress() &&
        AppState.currentState === 'active' &&
        isOnMainTabs()
      )
        setIntro({ installation, generation });
    };
    void checkSeen().catch(() => undefined);
    return () => {
      current = false;
    };
  }, [canShow, generation]);

  if (!canShow || intro?.generation !== generation) return null;

  const markSeen = () => {
    if (seenInThisRun) return;
    seenInThisRun = true;
    void AsyncStorage.setItem(seenKey, intro.installation).catch(
      () => undefined
    );
  };
  const close = () => {
    markSeen();
    setIntro(null);
  };
  const openSettings = () => {
    if (
      generation !== sessionGeneration() ||
      sessionChangeInProgress() ||
      !isOnMainTabs()
    )
      return;
    close();
    navigate('Settings', { highlightOffline: true });
  };

  return (
    <OfflineIntroOverlay
      icon="wifi-off"
      title={t('offline_intro_title')}
      description={t('offline_intro_description')}
      detail={t('offline_intro_plan')}
      dismissLabel={t('close')}
      onDismiss={close}
      onLayout={markSeen}
      highlight={
        <Button
          icon="cog-outline"
          contentStyle={{ minHeight: 56 }}
          onPress={openSettings}
        >
          {t('open_settings')}
        </Button>
      }
    />
  );
}
