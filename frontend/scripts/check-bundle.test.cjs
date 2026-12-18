const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { gzipSync } = require('node:zlib');

const script = path.join(__dirname, 'check-bundle.cjs');
const startup = 'console.log("startup");';
const lazy = 'console.log("lazy");';
const startupBytes = gzipSync(startup).length;
const totalBytes = startupBytes + gzipSync(lazy).length;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const build = path.join(root, 'build');
  const budget = path.join(root, 'budget.json');
  const write = (relative, content) => fs.writeFileSync(path.join(build, relative), content);
  fs.mkdirSync(path.join(build, 'static/js/nested'), { recursive: true });
  write('asset-manifest.json', JSON.stringify({
    entrypoints: ['static/js/main.js', 'static/js/main.js', 'static/css/main.css']
  }));
  write('static/js/main.js', startup);
  write('static/js/nested/lazy.js', lazy);
  write('static/js/main.js.map', 'This source map is excluded.');
  return {
    write,
    remove: (relative) => fs.unlinkSync(path.join(build, relative)),
    run(limits = { startupGzipBytes: startupBytes, totalGzipBytes: totalBytes }) {
      fs.writeFileSync(budget, JSON.stringify(limits));
      const result = spawnSync(process.execPath, [script, build, budget], { encoding: 'utf8' });
      assert.ifError(result.error);
      return result;
    }
  };
}

test('passes at both limits, counting a duplicate entrypoint once and excluding CSS and maps', (t) => {
  const result = fixture(t).run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`Startup JavaScript: ${startupBytes} / ${startupBytes}`));
  assert.match(result.stdout, new RegExp(`Total JavaScript: ${totalBytes} / ${totalBytes}`));
});

test('fails when the startup script grows past its budget', (t) => {
  const files = fixture(t);
  files.write('static/js/main.js', startup + lazy);
  const result = files.run({ startupGzipBytes: startupBytes, totalGzipBytes: 1000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Startup JavaScript: .* exceeds/);
  assert.doesNotMatch(result.stderr, /Total JavaScript/);
});

test('fails only the total limit when a lazy chunk grows', (t) => {
  const files = fixture(t);
  files.write('static/js/nested/lazy.js', lazy + startup);
  const result = files.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Total JavaScript: .* exceeds/);
  assert.doesNotMatch(result.stderr, /Startup JavaScript/);
});

test('counts a root script toward the total budget without raising startup bytes', (t) => {
  const files = fixture(t);
  files.write('worker.js', lazy);
  files.write('worker.js.map', 'This source map is excluded.');
  const expandedTotal = totalBytes + gzipSync(lazy).length;

  const passing = files.run({ startupGzipBytes: startupBytes, totalGzipBytes: expandedTotal });
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, new RegExp(`Total JavaScript: ${expandedTotal} / ${expandedTotal}`));

  const failing = files.run();
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /Total JavaScript: .* exceeds/);
  assert.doesNotMatch(failing.stderr, /Startup JavaScript/);
});

test('rejects missing or invalid build inputs', (t) => {
  const files = fixture(t);
  files.remove('static/js/main.js');
  const missingEntrypoint = files.run();
  assert.equal(missingEntrypoint.status, 1);
  assert.match(missingEntrypoint.stderr, /JavaScript entrypoint missing.*main.js/);
  files.write('asset-manifest.json', 'invalid JSON');
  const invalidManifest = files.run();
  assert.equal(invalidManifest.status, 1);
  assert.match(invalidManifest.stderr, /Cannot read .*asset-manifest.json/);
  files.remove('asset-manifest.json');
  const missingManifest = files.run();
  assert.equal(missingManifest.status, 1);
  assert.match(missingManifest.stderr, /Cannot read .*asset-manifest.json/);
});
