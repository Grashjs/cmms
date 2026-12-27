import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { getApiUrl } from '../config';
import { canonicalizeServerUrl, installationId } from '../offline/accessPolicy';
import { Platform } from 'react-native';
import { assertSessionGeneration } from '../offline/sessionBridge';

export interface Credentials {
  accessToken: string;
  refreshToken: string | null;
  companyId?: number;
  userId?: number;
}
interface StoredCredentials extends Credentials {
  installationId: string;
}
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
};
const migrationPromises = new Map<string, Promise<void>>();
const writes = new Map<string, Promise<void>>();
async function storageKey(serverUrl: string): Promise<string> {
  return `atlas.session.${await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    canonicalizeServerUrl(serverUrl)
  )}`;
}
async function migrateLegacy(serverUrl: string): Promise<void> {
  if (
    canonicalizeServerUrl(serverUrl) !==
    canonicalizeServerUrl(await getApiUrl())
  )
    return;
  const key = await storageKey(serverUrl);
  if (!migrationPromises.has(key))
    migrationPromises.set(
      key,
      (async () => {
        const existing = await SecureStore.getItemAsync(key);
        if (existing !== null) {
          // A secure record, including a cleared session, takes precedence.
          await AsyncStorage.multiRemove([
            'accessToken',
            'refreshToken',
            'companyId'
          ]).catch(() => undefined);
          return;
        }
        const [accessToken, refreshToken, companyId] = await Promise.all([
          AsyncStorage.getItem('accessToken'),
          AsyncStorage.getItem('refreshToken'),
          AsyncStorage.getItem('companyId')
        ]);
        if (accessToken) {
          await SecureStore.setItemAsync(
            key,
            JSON.stringify({
              accessToken,
              refreshToken,
              companyId: companyId ? Number(companyId) : undefined,
              installationId: await installationId()
            }),
            options
          );
        }
        // Only delete the old credentials after the secure write has succeeded.
        if (accessToken || refreshToken)
          await AsyncStorage.multiRemove([
            'accessToken',
            'refreshToken',
            'companyId'
          ]);
      })().catch((error) => {
        migrationPromises.delete(key);
        throw error;
      })
    );
  await migrationPromises.get(key);
}
export async function getCredentials(
  serverUrl?: string
): Promise<Credentials | null> {
  if (Platform.OS === 'web') {
    const accessToken = await AsyncStorage.getItem('accessToken');
    if (!accessToken) return null;
    return {
      accessToken,
      refreshToken: await AsyncStorage.getItem('refreshToken'),
      companyId: Number(await AsyncStorage.getItem('companyId')) || undefined
    };
  }
  const url = serverUrl || (await getApiUrl());
  await migrateLegacy(url);
  const encoded = await SecureStore.getItemAsync(await storageKey(url));
  if (!encoded) return null;
  const parsed: StoredCredentials | null = JSON.parse(encoded);
  if (!parsed || parsed.installationId !== (await installationId())) return null;
  return parsed;
}
export async function setCredentials(
  credentials:
    | Credentials
    | null
    | ((current: Credentials | null) => Credentials | null | undefined),
  serverUrl?: string,
  expectedGeneration?: number
): Promise<void> {
  if (Platform.OS === 'web') {
    const next = typeof credentials === 'function'
      ? credentials(await getCredentials())
      : credentials;
    if (next === undefined) return;
    if (!next) {
      await AsyncStorage.multiRemove([
        'accessToken',
        'refreshToken',
        'companyId'
      ]);
      return;
    }
    await AsyncStorage.setItem('accessToken', next.accessToken);
    if (next.refreshToken)
      await AsyncStorage.setItem('refreshToken', next.refreshToken);
    else await AsyncStorage.removeItem('refreshToken');
    if (next.companyId)
      await AsyncStorage.setItem('companyId', String(next.companyId));
    return;
  }
  const url = serverUrl || (await getApiUrl());
  const key = await storageKey(url);
  const write = (writes.get(key) || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await migrationPromises.get(key)?.catch(() => undefined);
      const next = typeof credentials === 'function'
        ? credentials(await getCredentials(url))
        : credentials;
      if (next === undefined) return;
      const marker = next ? await installationId() : null;
      if (expectedGeneration !== undefined)
        assertSessionGeneration(expectedGeneration);
      // A cleared secure record prevents a failed legacy cleanup from
      // restoring credentials at the next launch.
      await SecureStore.setItemAsync(
        key,
        JSON.stringify(next ? { ...next, installationId: marker } : null),
        options
      );
      await AsyncStorage.multiRemove([
        'accessToken',
        'refreshToken',
        'companyId'
      ]).catch(() => undefined);
    });
  writes.set(key, write);
  await write;
}
