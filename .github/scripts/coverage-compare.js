'use strict';

// Compares the line, branch and function coverage of two lcov files (Node's lcov reporter).
// Usage: node coverage-compare.js <pr.lcov> [base.lcov]
// With one file, it prints the coverage and exits 0. With two, it fails (exit 1) when any
// metric is more than MAX_DROP percentage points lower in the PR than in the base.

const fs = require('node:fs');

const MAX_DROP = 0.1;
// Absorbs floating-point error so that a drop of exactly MAX_DROP passes.
const EPSILON = 1e-9;

const METRICS = [
  { name: 'lines', hit: 'LH', found: 'LF' },
  { name: 'branches', hit: 'BRH', found: 'BRF' },
  { name: 'functions', hit: 'FNH', found: 'FNF' },
];
const COUNT_KEYS = METRICS.flatMap(({ hit, found }) => [hit, found]);

function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

function readCoverage(file, label) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    fail(`No ${label} coverage: cannot read ${file}`);
  }
  const invalid = (why) => fail(`No ${label} coverage: ${file} ${why}`);

  const records = [];
  let record = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      if (record) invalid(`has a record with no end_of_record (${record.file})`);
      record = { file: line.slice(3), counts: {} };
      continue;
    }
    if (line === 'end_of_record') {
      if (!record) invalid('has an end_of_record with no SF line');
      records.push(record);
      record = null;
      continue;
    }
    const match = /^(LH|LF|BRH|BRF|FNH|FNF):(.*)$/.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    if (!record) invalid(`has a ${key} count outside a record`);
    // Counts must be whole numbers written as digits, at most once per record, so a
    // malformed count can never turn into a NaN or an impossible percentage that reads as no drop.
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
      invalid(`has a malformed ${key} count "${value}" (${record.file})`);
    if (key in record.counts) invalid(`has two ${key} counts (${record.file})`);
    record.counts[key] = Number(value);
  }
  if (record) invalid(`has a record with no end_of_record (${record.file})`);
  if (!records.length) invalid('has no coverage records');

  const totals = Object.fromEntries(COUNT_KEYS.map((key) => [key, 0]));
  for (const { file: source, counts } of records) {
    for (const { name, hit, found } of METRICS) {
      if (!(hit in counts) || !(found in counts)) invalid(`has no ${name} counts (${source})`);
      if (counts[hit] > counts[found]) invalid(`has more ${name} hit than found (${source})`);
      totals[hit] += counts[hit];
      totals[found] += counts[found];
    }
  }
  if (!totals.LF) invalid('has no measured lines');

  const percents = {};
  for (const { name, hit, found } of METRICS) {
    // A metric with nothing to cover counts as 100%.
    percents[name] = totals[found] ? (100 * totals[hit]) / totals[found] : 100;
  }
  return percents;
}

function pad(value, width) {
  return String(value).padStart(width);
}

const [prFile, baseFile] = process.argv.slice(2);
if (!prFile) fail('Usage: node coverage-compare.js <pr.lcov> [base.lcov]');

const pr = readCoverage(prFile, 'PR');

if (!baseFile) {
  console.log('Coverage (%), no base to compare with');
  console.log(`${'metric'.padEnd(10)}${pad('value', 8)}`);
  for (const { name } of METRICS) console.log(`${name.padEnd(10)}${pad(pr[name].toFixed(2), 8)}`);
  process.exit(0);
}

const base = readCoverage(baseFile, 'base');
const drops = [];
console.log(`Coverage (%), PR vs base; fails when a metric drops by more than ${MAX_DROP} points`);
console.log(`${'metric'.padEnd(10)}${pad('base', 8)}${pad('PR', 8)}${pad('diff', 8)}  result`);
for (const { name } of METRICS) {
  const diff = pr[name] - base[name];
  const dropped = -diff - MAX_DROP > EPSILON;
  if (dropped) drops.push({ name, diff });
  const sign = diff >= 0 ? '+' : '-';
  console.log(
    `${name.padEnd(10)}${pad(base[name].toFixed(2), 8)}${pad(pr[name].toFixed(2), 8)}` +
      `${pad(sign + Math.abs(diff).toFixed(2), 8)}  ${dropped ? 'DROP' : 'ok'}`
  );
}

for (const { name, diff } of drops) {
  console.log(
    `::error::${name} coverage dropped from ${base[name].toFixed(2)}% to ${pr[name].toFixed(2)}% ` +
      `(${diff.toFixed(2)} points, more than ${MAX_DROP} allowed)`
  );
}
process.exit(drops.length ? 1 : 0);
