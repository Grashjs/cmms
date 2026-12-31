const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

function loadSource(relativePath, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true }
  });
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? require(name), loaded, loaded.exports
  );
  return loaded.exports;
}

const { serializeReportCsv } = loadSource('src/content/own/Analytics/reportCsv.ts');
const requestHelpers = loadSource('src/slices/analytics/reportRequest.ts');
const { getReportStatus, isReportReady, loadAnalyticsReport, reportScope } = requestHelpers;

test('late Parts overview cannot replace the completed Requests overview', async () => {
  const { configureStore, createAction } = require('@reduxjs/toolkit');
  let completeParts;
  const requestStats = { total: 3 };
  const dependencies = {
    './reportRequest': requestHelpers,
    'src/utils/redux': { revertAll: createAction('revertAll') },
    '../../utils/api': {
      post: (route) => route.includes('/parts/')
        ? new Promise((resolve) => { completeParts = resolve; })
        : Promise.resolve(requestStats)
    }
  };
  const parts = loadSource('src/slices/analytics/part.ts', dependencies);
  const requests = loadSource('src/slices/analytics/request.ts', dependencies);
  const store = configureStore({ reducer: {
    partAnalytics: parts.reducer, requestAnalytics: requests.reducer
  } });
  const start = new Date('2026-01-01');
  const end = new Date('2026-01-02');
  const pendingParts = store.dispatch(parts.getPartConsumptionOverview(start, end, 1));
  await store.dispatch(requests.getRequestOverview(start, end, 1));
  completeParts({ total: 8 });
  await pendingParts;
  assert.deepEqual(store.getState().requestAnalytics.overview, requestStats);
  assert.equal(getReportStatus(store.getState().requestAnalytics.reportRequests.overview, start, end, 1), 'ready');
});

test('exports UTF-8 text, quotes, newlines, custom separators and safe spreadsheet text', () => {
  assert.equal(
    serializeReportCsv(['Report', 'Value'], [['Café | "pompe"\nélectrique', -2.5], ['=1+2', null]], '|'),
    '\uFEFF"Report"|"Value"\r\n"Café | ""pompe""\nélectrique"|-2.5\r\n"\'=1+2"|\r\n'
  );
});

test('exports headers for a successfully loaded empty report', () => {
  assert.equal(serializeReportCsv(['Report', 'Count'], [], ';'), '\uFEFF"Report";"Count"\r\n');
  assert.equal(serializeReportCsv(['Report', 'Count'], [], '"'), '\uFEFF"Report","Count"\r\n');
});

test('quotes a numeric value when it contains the configured separator', () => {
  assert.equal(serializeReportCsv(['Cost', 'Count'], [[-2.5, 3]], '.'), '\uFEFF"Cost"."Count"\r\n"-2.5".3\r\n');
});

test('rejects stale report data after a company switch or store reset', async () => {
  let request;
  let displayed;
  let finishEarlier, finishLatest, finishAfterReset;
  const load = (company, loadData) => loadAnalyticsReport(
    reportScope(new Date('2026-01-01'), new Date('2026-02-01'), company),
    () => request,
    (nextRequest) => { request = nextRequest; },
    loadData,
    (data) => { displayed = data; }
  );
  const earlier = load(1, () => new Promise((resolve) => { finishEarlier = resolve; }));
  const latest = load(2, () => new Promise((resolve) => { finishLatest = resolve; }));
  assert.equal(request.status, 'loading');
  finishLatest('latest company');
  await latest;
  finishEarlier('earlier company');
  await earlier;
  assert.equal(request.status, 'ready');
  assert.equal(displayed, 'latest company');
  assert.equal(isReportReady(request, new Date('2026-01-01'), new Date('2026-02-01'), 2), true);
  assert.equal(isReportReady(request, new Date('2026-01-01'), new Date('2026-02-02'), 2), false);
  assert.equal(isReportReady(request, new Date('2026-01-01'), new Date('2026-02-01'), 1), false);

  const reset = load(3, () => new Promise((resolve) => { finishAfterReset = resolve; }));
  request = undefined;
  finishAfterReset('another session');
  await reset;
  assert.equal(request, undefined);
  assert.equal(displayed, 'latest company');

  await load(4, () => Promise.reject(new Error('Report rejected')));
  assert.equal(request.status, 'failed');
  assert.equal(displayed, 'latest company');
});
