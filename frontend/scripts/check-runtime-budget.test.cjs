'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateMeasurements, percentile } = require('./check-runtime-budget.cjs');

test('p95 ignores an isolated slow sample below the 95th percentile rank', () => {
  const samples = Array.from({ length: 20 }, (_, index) => index === 19 ? 5000 : 100);
  assert.equal(percentile(samples, 0.95), 100);
  const result = evaluateMeasurements({ frontend: samples, api: Array(20).fill(100) });
  assert.equal(result.passed, true);
});

test('fails when p95 exceeds an absolute budget', () => {
  const result = evaluateMeasurements({
    frontend: Array(20).fill(2001),
    api: Array(20).fill(100),
  });
  assert.equal(result.passed, false);
  assert.deepEqual(result.results.map(item => item.passed), [false, true]);
});

test('rejects missing, too-small, negative, and non-finite sample sets', () => {
  assert.throws(() => evaluateMeasurements({ frontend: [1], api: [1, 2] }), /at least two/);
  assert.throws(() => evaluateMeasurements({ frontend: [1, -1], api: [1, 2] }), /non-negative finite/);
  assert.throws(() => evaluateMeasurements({ frontend: [1, Infinity], api: [1, 2] }), /non-negative finite/);
});
