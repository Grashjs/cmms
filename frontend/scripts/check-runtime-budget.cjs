#!/usr/bin/env node
'use strict';

const DEFAULT_SAMPLE_COUNT = 20;
const DEFAULT_WARMUP_COUNT = 3;
// The unauthenticated API bucket allows 20 requests per minute.
const DEFAULT_API_INTERVAL_MS = 3500;
// Local production-image baseline on 2026-12-21: frontend p95 2.9 ms,
// database-backed API health p95 7.1 ms. CI uses freshly built images.
const DEFAULT_BUDGETS_MS = {
  frontend: 500,
  api: 500,
};

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(fraction * sorted.length) - 1];
}

function evaluateMeasurements(samples, budgets = DEFAULT_BUDGETS_MS) {
  const results = Object.entries(budgets).map(([name, budget]) => {
    const values = samples[name];
    if (!Array.isArray(values) || values.length < 2 || values.some(value => !Number.isFinite(value) || value < 0)) {
      throw new Error(`${name} requires at least two non-negative finite samples`);
    }
    const p95 = percentile(values, 0.95);
    return { name, p95, budget, passed: p95 <= budget };
  });
  return { passed: results.every(result => result.passed), results };
}

async function measure(url, sampleCount, warmupCount, intervalMs = 0) {
  const values = [];
  for (let index = 0; index < warmupCount + sampleCount; index += 1) {
    if (index > 0 && intervalMs > 0) {
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    const started = performance.now();
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    await response.arrayBuffer();
    const elapsed = performance.now() - started;
    if (response.status !== 200) {
      throw new Error(`${url} returned HTTP ${response.status}`);
    }
    // The page metric is full response download time for the production route,
    // not browser paint or JavaScript execution time.
    if (index >= warmupCount) values.push(elapsed);
  }
  return values;
}

async function main() {
  const baseUrl = process.env.RUNTIME_BUDGET_BASE_URL || 'http://localhost:3000';
  const sampleCount = Number(process.env.RUNTIME_BUDGET_SAMPLES || DEFAULT_SAMPLE_COUNT);
  const warmupCount = Number(process.env.RUNTIME_BUDGET_WARMUPS || DEFAULT_WARMUP_COUNT);
  const apiIntervalMs = Number(process.env.RUNTIME_BUDGET_API_INTERVAL_MS || DEFAULT_API_INTERVAL_MS);
  if (!Number.isInteger(sampleCount) || sampleCount < 2 || !Number.isInteger(warmupCount) || warmupCount < 0 || !Number.isInteger(apiIntervalMs) || apiIntervalMs < 0) {
    throw new Error('sample count must be >= 2, warm-up count and API interval must be >= 0');
  }

  const samples = {
    frontend: await measure(new URL('/account/login', baseUrl), sampleCount, warmupCount),
    api: await measure(new URL('/api/health-check', baseUrl), sampleCount, warmupCount, apiIntervalMs),
  };
  const result = evaluateMeasurements(samples);
  for (const item of result.results) {
    console.log(`${item.name} p95: ${item.p95.toFixed(1)} ms (budget ${item.budget} ms) ${item.passed ? 'PASS' : 'FAIL'}`);
  }
  if (!result.passed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { evaluateMeasurements, percentile };
