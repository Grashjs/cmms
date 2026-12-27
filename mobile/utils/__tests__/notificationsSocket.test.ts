import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createNotificationsClient } from '../notificationsSocket';

const mockClients: any[] = [];
jest.mock('@stomp/stompjs', () => ({
  Client: jest.fn().mockImplementation((config) => {
    const client = {
      config,
      connectHeaders: {},
      subscribe: jest.fn(),
      activate: jest.fn(),
      deactivate: jest.fn(() => Promise.resolve())
    };
    mockClients.push(client);
    return client;
  })
}));
jest.mock('sockjs-client', () =>
  jest.fn().mockImplementation((url) => ({ url }))
);

const create = (overrides = {}) =>
  createNotificationsClient<{ id: number }>({
    apiUrl: 'http://api/',
    getToken: () => 'token-1',
    destination: '/user/a@b.c/notifications',
    onNotification: jest.fn(),
    ...overrides
  }) as any;

describe('createNotificationsClient', () => {
  beforeEach(() => {
    mockClients.length = 0;
  });

  it('uses a socket factory and auto reconnect, and activates the client', () => {
    const client = create();
    expect(client.activate).toHaveBeenCalledTimes(1);
    expect(client.config.reconnectDelay).toBeGreaterThan(0);
    const first = client.config.webSocketFactory();
    const second = client.config.webSocketFactory();
    expect(first.url).toBe('http://api/ws');
    // A new socket per attempt: a closed socket can never be reused.
    expect(first).not.toBe(second);
  });

  it('reads the token again before every connection', async () => {
    let token = 'old';
    const client = create({ getToken: async () => token });
    await client.config.beforeConnect();
    expect(client.connectHeaders).toEqual({ token: 'old' });
    token = 'refreshed';
    await client.config.beforeConnect();
    expect(client.connectHeaders).toEqual({ token: 'refreshed' });
  });

  it.each([
    () => null,
    () => Promise.reject(new Error('Credentials unavailable'))
  ])(
    'stops before connecting without credentials',
    async (readWithoutToken) => {
      let getToken: () => string | null | Promise<string | null> = () => 'old';
      const client = create({ getToken: () => getToken() });
      await client.config.beforeConnect();
      expect(client.connectHeaders).toEqual({ token: 'old' });
      getToken = readWithoutToken;
      await client.config.beforeConnect();
      expect(client.connectHeaders).toEqual({});
      expect(client.deactivate).toHaveBeenCalledTimes(1);
    }
  );

  it('subscribes on every connection and only calls onReconnect after the first', () => {
    const onReconnect = jest.fn();
    const onNotification = jest.fn();
    const client = create({ onReconnect, onNotification });

    client.config.onConnect({});
    expect(client.subscribe).toHaveBeenCalledTimes(1);
    expect(client.subscribe.mock.calls[0][0]).toBe('/user/a@b.c/notifications');
    expect(onReconnect).not.toHaveBeenCalled();

    client.config.onConnect({});
    expect(client.subscribe).toHaveBeenCalledTimes(2);
    expect(onReconnect).toHaveBeenCalledTimes(1);

    const handler = client.subscribe.mock.calls[1][1];
    handler({ body: '{"id":7}' });
    handler({ body: 'not json' });
    expect(onNotification).toHaveBeenCalledTimes(1);
    expect(onNotification).toHaveBeenCalledWith({ id: 7 });
  });
});
