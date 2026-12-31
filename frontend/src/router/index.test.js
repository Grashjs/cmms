import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, useRoutes } from 'react-router-dom';
import router from './index';

let mockAuthenticated = false;
let mockLayoutLoads = 0;

jest.mock('src/components/Authenticated', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }) =>
      mockAuthenticated ? children : React.createElement('div', null, 'Login screen')
  };
});

jest.mock('src/layouts/ExtendedSidebarLayout', () => {
  const React = require('react');
  const { Outlet } = require('react-router-dom');
  mockLayoutLoads += 1;
  return {
    __esModule: true,
    default: () => React.createElement('div', null, 'App layout ', React.createElement(Outlet))
  };
});

jest.mock('./app', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: [{ path: 'work-orders', element: React.createElement('div', null, 'Work orders') }]
  };
});
jest.mock('./account', () => ({ __esModule: true, default: [] }));
jest.mock('./oauth', () => ({ __esModule: true, default: [] }));

function Routes() {
  return useRoutes(router);
}

let container;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
});

test('signed-out app route does not load the app layout', async () => {
  mockAuthenticated = false;
  const loadsBefore = mockLayoutLoads;
  await act(async () => {
    ReactDOM.render(
      <MemoryRouter initialEntries={['/app/work-orders']}>
        <Routes />
      </MemoryRouter>,
      container
    );
  });
  expect(container.textContent).toContain('Login screen');
  expect(mockLayoutLoads).toBe(loadsBefore);
});

test('signed-in app route loads the layout and child page', async () => {
  mockAuthenticated = true;
  await act(async () => {
    ReactDOM.render(
      <MemoryRouter initialEntries={['/app/work-orders']}>
        <Routes />
      </MemoryRouter>,
      container
    );
  });
  expect(container.textContent).toContain('App layout');
  expect(container.textContent).toContain('Work orders');
  expect(mockLayoutLoads).toBeGreaterThan(0);
});
