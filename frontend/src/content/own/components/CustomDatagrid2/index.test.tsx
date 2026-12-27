import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest
} from '@jest/globals';
import { render, unmountComponentAtNode } from 'react-dom';
import { act } from 'react-dom/test-utils';
import CustomDatagrid2, { CustomDatagridColumn2 } from './index';

jest.mock('../../../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: null })
}));
jest.mock('../NoRowsMessageWrapper', () => ({
  __esModule: true,
  default: () => null
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key })
}));

let mockStart = 0;
const mockScrollToIndex = jest.fn();
jest.mock('@tanstack/react-virtual', () => ({
  defaultRangeExtractor: ({ startIndex, endIndex }) =>
    Array.from({ length: endIndex - startIndex + 1 }, (_, i) => startIndex + i),
  useVirtualizer: ({ enabled, count, rangeExtractor }) => ({
    getVirtualItems: () =>
      enabled
        ? rangeExtractor({
            startIndex: mockStart,
            endIndex: Math.min(mockStart + 4, count - 1)
          }).map((index) => ({
            index,
            start: index * 52,
            end: (index + 1) * 52
          }))
        : [],
    getTotalSize: () => count * 52,
    measureElement: () => {},
    scrollToIndex: mockScrollToIndex
  })
}));

type Asset = { id: string; name: string };
const assets = Array.from({ length: 500 }, (_, index) => ({
  id: String(index + 1),
  name: `Asset ${index + 1}`
}));
const columns: CustomDatagridColumn2<Asset>[] = [
  { accessorKey: 'name', header: 'Name' }
];
let container: HTMLDivElement;
const originalObserver = window.ResizeObserver;

beforeEach(() => {
  window.ResizeObserver = class {
    observe() {}

    unobserve() {}

    disconnect() {}
  };
  mockStart = 0;
  mockScrollToIndex.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => {
    unmountComponentAtNode(container);
  });
  container.remove();
  window.ResizeObserver = originalObserver;
});

function renderGrid(data: Asset[], resetKey = '', enable = true) {
  act(() => {
    render(
      <CustomDatagrid2
        columns={columns}
        data={data}
        hidePagination
        enableRowSelection
        rowSelection={{ '1': true }}
        getRowId={(row) => row.id}
        virtualizeRows={enable}
        virtualScrollResetKey={resetKey}
      />,
      container
    );
  });
}

describe('grid row virtualization', () => {
  it('moves keyboard focus to the next row outside the rendered window', () => {
    renderGrid(assets);
    const lastVisibleInput = container.querySelector<HTMLInputElement>(
      'tr[data-index="4"] input'
    )!;
    act(() => {
      lastVisibleInput.focus();
      lastVisibleInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          bubbles: true,
          cancelable: true
        })
      );
    });
    expect(mockScrollToIndex).toHaveBeenCalledWith(5);
    expect(document.activeElement).toBe(
      container.querySelector('tr[data-index="5"] input')
    );
  });

  it('renders every row unless virtualization is enabled', () => {
    renderGrid(assets.slice(0, 50), '', false);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(50);
    renderGrid(assets.slice(0, 51));
    expect(container.querySelectorAll('tbody tr[data-index]')).toHaveLength(5);
  });

  it('keeps the same focused checkbox when the window moves', () => {
    renderGrid(assets);
    const selector = 'tr[data-index="2"] input';
    const checkbox = container.querySelector<HTMLInputElement>(selector)!;
    act(() => checkbox.focus());
    mockStart = 1;
    renderGrid(assets);
    expect(container.querySelector(selector)).toBe(checkbox);
    expect(document.activeElement).toBe(checkbox);
  });

  it('renders the last row and restores the selected checkbox when returning', () => {
    renderGrid(assets);
    expect(
      container.querySelector<HTMLInputElement>('tbody input')?.checked
    ).toBe(true);
    mockStart = 495;
    renderGrid(assets);
    expect(container.querySelector('tbody')?.textContent).toContain(
      'Asset 500'
    );
    expect(container.querySelector('tr[data-index="0"]')).toBeNull();
    mockStart = 0;
    renderGrid(assets);
    expect(
      container.querySelector<HTMLInputElement>('tbody input')?.checked
    ).toBe(true);
  });

  it('resets scroll when filtering to a small result set', () => {
    mockStart = 495;
    renderGrid(assets);
    const scroller = container.querySelector('table')!.parentElement!;
    scroller.scrollTop = 1000;
    renderGrid(assets.slice(-1), '500', false);
    expect(scroller.scrollTop).toBe(0);
    expect(container.querySelector('tbody')?.textContent).toBe('Asset 500');
  });
});
