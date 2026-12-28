import { describe, expect, it } from '@jest/globals';
import type { SetStateAction } from 'react';
import type { FilterField, SearchCriteria } from '../models/owns/page';
import { onSearchQueryChange } from './overall';

type Searchable = {
  name: string;
  description: string;
  model: string;
  area: string;
};

const fieldsToSearch: Array<keyof Searchable> = [
  'name',
  'description',
  'model',
  'area'
];

const makeCriteria = (filterFields: FilterField[]): SearchCriteria => ({
  filterFields,
  pageNum: 0,
  pageSize: 50,
  direction: 'DESC'
});

const makeSearchFilter = (query: string): FilterField => ({
  field: fieldsToSearch[0],
  value: query,
  operation: 'cn',
  alternatives: fieldsToSearch.slice(1).map((field) => ({
    field,
    operation: 'cn',
    value: query
  }))
});

const updateSearch = (
  capturedCriteria: SearchCriteria,
  latestCriteria: SearchCriteria,
  query: string
) => {
  let currentCriteria = latestCriteria;
  const setCriteria = (update: SetStateAction<SearchCriteria>) => {
    currentCriteria =
      typeof update === 'function' ? update(currentCriteria) : update;
  };

  onSearchQueryChange<Searchable>(
    { target: { value: query } },
    capturedCriteria,
    setCriteria,
    [...fieldsToSearch]
  );

  return currentCriteria;
};

describe('onSearchQueryChange', () => {
  const panelFilters: FilterField[] = [
    { field: 'area', operation: 'eq', value: 'east' },
    { field: 'model', operation: 'eq', value: 'M-42' },
    { field: 'category', operation: 'in', value: '', values: [3] },
    { field: 'location', operation: 'in', value: '', values: [8] },
    { field: 'teams', operation: 'in', value: '', values: [12] }
  ];

  it('preserves overlapping and unrelated panel filters while typing', () => {
    const result = updateSearch(
      makeCriteria([{ field: 'archived', operation: 'eq', value: false }]),
      makeCriteria(panelFilters),
      'pump'
    );

    expect(result.filterFields).toEqual([
      ...panelFilters,
      makeSearchFilter('pump')
    ]);
  });

  it('replaces only the previous generated search filter when typing again', () => {
    const result = updateSearch(
      makeCriteria([{ field: 'archived', operation: 'eq', value: false }]),
      makeCriteria([...panelFilters, makeSearchFilter('old query')]),
      'new query'
    );

    expect(result.filterFields).toEqual([
      ...panelFilters,
      makeSearchFilter('new query')
    ]);
  });

  it('clears only the generated search filter and keeps panel filters', () => {
    const result = updateSearch(
      makeCriteria([{ field: 'archived', operation: 'eq', value: false }]),
      makeCriteria([...panelFilters, makeSearchFilter('pump')]),
      ''
    );

    expect(result.filterFields).toEqual(panelFilters);
  });
});
