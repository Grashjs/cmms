import { Client, IFrame, IMessage } from '@stomp/stompjs';
import SockJS from 'sockjs-client';

export interface NotificationsSocketOptions<T> {
  /** Base API url, ending with a slash (the SockJS endpoint is `${apiUrl}ws`). */
  apiUrl: string;
  /** Called before every (re)connection so an expired token is never reused. */
  getToken: () => string | null | Promise<string | null>;
  /** STOMP destination, e.g. `/user/${email}/notifications`. */
  destination: string;
  onNotification: (notification: T) => void;
  /** Called after a reconnection (not on the first connection), so callers can refetch what was missed. */
  onReconnect?: () => void;
  reconnectDelay?: number;
  /** Override for tests. Defaults to a new SockJS socket on every attempt. */
  webSocketFactory?: () => any;
}

export const NOTIFICATIONS_RECONNECT_DELAY = 5000;

/**
 * Creates and activates a STOMP client for real-time notifications.
 *
 * A new socket is created for every connection attempt (a factory, not a
 * single socket instance), so the client reconnects automatically after the
 * server restarts, the network drops or the app comes back from background.
 * The subscription is (re)created in onConnect because subscriptions do not
 * survive a reconnection. Call `deactivate()` on the returned client to stop.
 */
export function createNotificationsClient<T>({
  apiUrl,
  getToken,
  destination,
  onNotification,
  onReconnect,
  reconnectDelay = NOTIFICATIONS_RECONNECT_DELAY,
  webSocketFactory
}: NotificationsSocketOptions<T>): Client {
  let hasConnected = false;
  const client: Client = new Client({
    webSocketFactory: webSocketFactory ?? (() => new SockJS(`${apiUrl}ws`)),
    reconnectDelay,
    heartbeatIncoming: 10000,
    heartbeatOutgoing: 10000,
    debug: () => {},
    beforeConnect: async () => {
      const token = await Promise.resolve()
        .then(getToken)
        .catch(() => null);
      client.connectHeaders = token ? { token } : {};
      // STOMP checks whether the client is active after beforeConnect returns.
      // Do not open a socket without credentials, including during logout.
      if (!token) await client.deactivate();
    },
    onConnect: (_frame: IFrame) => {
      client.subscribe(destination, (message: IMessage) => {
        let notification: T;
        try {
          notification = JSON.parse(message.body);
        } catch (e) {
          return;
        }
        onNotification(notification);
      });
      if (hasConnected) onReconnect?.();
      hasConnected = true;
    }
  });
  client.activate();
  return client;
}
