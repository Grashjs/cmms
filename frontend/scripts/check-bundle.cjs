const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${error.message}`);
  }
}

function collectJavaScript(directory, prefix, sizes) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    const key = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectJavaScript(file, key, sizes);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      sizes.set(key, gzipSync(fs.readFileSync(file)).length);
    } else if (entry.isSymbolicLink()) {
      throw new Error(`Unexpected symbolic link in JavaScript output: ${key}`);
    }
  }
}

function measure(build) {
  const manifest = readJson(path.join(build, 'asset-manifest.json'));
  if (
    !Array.isArray(manifest?.entrypoints) ||
    !manifest.entrypoints.every((entry) => typeof entry === 'string')
  ) {
    throw new Error('asset-manifest.json must contain an entrypoints array of strings');
  }
  const startup = new Set(manifest.entrypoints.filter((entry) => entry.endsWith('.js')));
  if (startup.size === 0) {
    throw new Error('asset-manifest.json contains no JavaScript entrypoints');
  }

  const sizes = new Map();
  for (const directory of ['static', 'static/js']) {
    if (!fs.lstatSync(path.join(build, directory)).isDirectory()) {
      throw new Error(`Expected a build directory at ${directory}`);
    }
  }
  collectJavaScript(path.join(build, 'static', 'js'), 'static/js', sizes);

  let startupGzipBytes = 0;
  for (const entry of startup) {
    const bytes = sizes.get(entry);
    if (bytes === undefined) {
      throw new Error(`JavaScript entrypoint missing from build/static/js: ${entry}`);
    }
    startupGzipBytes += bytes;
  }
  const totalGzipBytes = [...sizes.values()].reduce((total, bytes) => total + bytes, 0);
  return { startupGzipBytes, totalGzipBytes };
}

function check(build, budgetFile) {
  const budget = readJson(budgetFile);
  const metrics = [
    ['Startup JavaScript', 'startupGzipBytes'],
    ['Total JavaScript', 'totalGzipBytes']
  ];
  for (const [, key] of metrics) {
    if (!Number.isSafeInteger(budget?.[key]) || budget[key] <= 0) {
      throw new Error(`Invalid positive byte limit for ${key}`);
    }
  }

  const measured = measure(build);
  let passed = true;
  for (const [label, key] of metrics) {
    const bytes = measured[key];
    const limit = budget[key];
    if (bytes > limit) {
      passed = false;
      console.error(`${label}: ${bytes} gzip bytes exceeds the ${limit} byte limit by ${bytes - limit} bytes`);
    } else {
      console.log(`${label}: ${bytes} / ${limit} gzip bytes`);
    }
  }
  return passed;
}

if (require.main === module) {
  const [
    build = path.join(__dirname, '..', 'build'),
    budget = path.join(__dirname, '..', 'bundle-budget.json')
  ] = process.argv.slice(2);
  try {
    if (!check(build, budget)) process.exitCode = 1;
  } catch (error) {
    console.error(`Bundle budget check failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { measure };
