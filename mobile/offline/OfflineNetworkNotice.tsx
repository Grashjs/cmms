import { useContext, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CustomSnackBarContext } from '../contexts/CustomSnackBarContext';
import useAuth from '../hooks/useAuth';
import { useOffline } from './OfflineProvider';

export function OfflineNetworkNotice() {
  const { isAuthenticated } = useAuth();
  const {
    enabled,
    initialized,
    networkAvailable,
    error,
    errorSequence,
    syncSuccessSequence,
    creationOptionsStatus
  } = useOffline();
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const { t } = useTranslation();
  const previous = useRef<boolean | null>(null);
  const previousOptionsStatus = useRef(creationOptionsStatus);

  useEffect(() => {
    const before = previousOptionsStatus.current;
    previousOptionsStatus.current = creationOptionsStatus;
    if (!isAuthenticated || AppState.currentState !== 'active') return;
    if (creationOptionsStatus === 'downloading' && before !== 'downloading')
      showSnackBar(t('offline_creation_options_downloading'), 'info');
    if (creationOptionsStatus === 'ready' && before === 'downloading')
      showSnackBar(t('offline_creation_options_ready'), 'success');
  }, [creationOptionsStatus, isAuthenticated, showSnackBar, t]);

  const lastError = useRef(-1);
  useEffect(() => {
    if (error && errorSequence !== lastError.current) {
      lastError.current = errorSequence;
      showSnackBar(error, 'error');
    }
  }, [error, errorSequence, showSnackBar]);

  const lastSuccess = useRef(syncSuccessSequence);
  useEffect(() => {
    if (syncSuccessSequence !== lastSuccess.current) {
      lastSuccess.current = syncSuccessSequence;
      if (enabled) showSnackBar(t('offline_sync_success'), 'success');
    }
  }, [enabled, syncSuccessSequence, showSnackBar, t]);

  useEffect(() => {
    if (!enabled) {
      previous.current = null;
      return;
    }
    if (!initialized) return;
    const before = previous.current;
    previous.current = networkAvailable;
    if (before === null || before === networkAvailable) return;
    if (isAuthenticated && AppState.currentState === 'active')
      showSnackBar(
        t(networkAvailable ? 'offline_network_restored' : 'offline_network_lost'),
        'info'
      );
  }, [enabled, initialized, networkAvailable, isAuthenticated, showSnackBar, t]);

  return null;
}
