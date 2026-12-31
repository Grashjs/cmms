import { expect, it, jest } from '@jest/globals';
import { useState } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import { act } from 'react-dom/test-utils';
import { FilterField } from '../../../../models/owns/page';
import EnumFilter from './EnumFilter';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key })
}));

it('keeps a priority available after unchecking it when defaults share the options array', () => {
  const options = ['NONE', 'LOW', 'MEDIUM', 'HIGH'];
  const defaults: FilterField[] = [
    {
      field: 'priority',
      operation: 'in',
      value: '',
      values: options,
      enumName: 'PRIORITY'
    }
  ];

  function TestFilter() {
    const [fields, setFields] = useState(defaults);
    return (
      <EnumFilter
        filterFields={fields}
        onChange={setFields}
        completeOptions={options}
        fieldName="priority"
        icon={null}
      />
    );
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  try {
    act(() => {
      render(<TestFilter />, container);
    });
    const button = container.querySelector('button')!;
    const rect = button.getBoundingClientRect();
    button.getBoundingClientRect = () => ({
      ...rect,
      right: 100,
      bottom: 30,
      width: 100,
      height: 30
    });
    act(() => {
      button.click();
    });

    const highPriority = () =>
      Array.from(document.querySelectorAll('[role="menuitem"]')).find(
        (item) => item.textContent === 'HIGH'
      ) as HTMLElement;
    const highCheckbox = () =>
      highPriority()?.querySelector<HTMLInputElement>('input[type="checkbox"]');

    expect(highCheckbox()?.checked).toBe(true);
    act(() => {
      highPriority().click();
    });
    expect(highCheckbox()?.checked).toBe(false);
    expect(defaults[0].values).toEqual(['NONE', 'LOW', 'MEDIUM', 'HIGH']);

    act(() => {
      highPriority().click();
    });
    expect(highCheckbox()?.checked).toBe(true);
  } finally {
    act(() => {
      unmountComponentAtNode(container);
    });
    container.remove();
  }
});
