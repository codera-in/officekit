import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mock = fs.readFileSync(path.join(root, 'design/mocks/calculator-api-tools.html'), 'utf8');
const apiUrlHelper = html.match(/function officekitApiUrl\(path, currentLocation = window\.location\) \{[\s\S]*?\n        \}/)?.[0];
const clients = html.match(/\/\* CALCULATOR API TOOLS CLIENT START \*\/([\s\S]*?)\/\* CALCULATOR API TOOLS CLIENT END \*\//)?.[1];

function loadClients(fetch) {
  assert.ok(apiUrlHelper, 'loopback API URL helper exists');
  assert.ok(clients, 'calculator API tool clients exist');
  const context = { window: { location: { protocol: 'tauri:', hostname: 'localhost' } }, fetch };
  vm.runInNewContext(`${apiUrlHelper}\n${clients}`, context);
  return context;
}

function jsonResponse(data, ok = true) { return { ok, json: async () => data }; }

test('calculator tools mock covers scientific and unit workflows on desktop and compact layout', () => {
  for (const text of ['Scientific math and unit conversion already have typed local APIs', 'After: direct, task-specific forms', 'Angle mode', 'Unit converter', 'Category', 'Copy result', 'Swap', 'POST /api/math/eval', 'POST /api/units/convert']) assert.ok(mock.includes(text), text);
  assert.doesNotMatch(mock, /<script[^>]+src=|<link[^>]+href="https?:/);
});

test('calculator workspace exposes searchable scientific and unit screens', () => {
  for (const id of [
    'calc-screen-title', 'calc-form-scientific', 'calc-form-units',
    'math-expression', 'math-angle-mode', 'math-run', 'math-result',
    'unit-query', 'unit-detect', 'unit-hint', 'unit-run', 'unit-result', 'unit-status',
  ]) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /math_eval: \{ tab: 'calculators', calculator: 'scientific'/);
  assert.match(html, /units_convert: \{ tab: 'calculators', calculator: 'units'/);
  assert.match(html, /api\/units\/conversions/);
});

test('scientific calculator posts strict expression and angle mode and validates its result', async () => {
  const calls = [];
  const context = loadClients(async (url, options) => {
    calls.push({ url, options });
    return jsonResponse({ result: 28.284271247461902, expression: 'sqrt(2) * 20', angle_mode: 'radians' });
  });
  const result = await context.officekitEvaluateExpression('sqrt(2) * 20', 'radians');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/api/math/eval');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].options.body), { expression: 'sqrt(2) * 20', angle_mode: 'radians' });
  assert.equal(result.result, 28.284271247461902);
});

test('scientific calculator treats correctable 4xx input as field guidance and restores fresh actions', () => {
  const readJson = html.match(/async function officekitReadTypedJson\(response, fallback, \{ inputError = false \} = \{\}\) \{[\s\S]*?\n        \}/)?.[0];
  const evaluate = html.match(/async function officekitEvaluateExpression\([\s\S]*?\n        \}/)?.[0];
  const run = html.match(/async function runScientificCalculator\(\) \{[\s\S]*?\n        \}/)?.[0];
  const errorRenderer = html.match(/function officekitShowCalculatorError\(container, error, options = \{\}\) \{[\s\S]*?\n        \}/)?.[0];
  assert.match(readJson, /response\.status >= 400 && response\.status < 500/);
  assert.match(evaluate, /\{ inputError: true \}/);
  assert.match(run, /input\.setAttribute\('aria-invalid', 'true'\)/);
  assert.match(run, /const input = document\.getElementById\('math-expression'\);/);
  assert.match(run, /error\?\.inputError === true \? \{[\s\S]*?hideActions: true,[\s\S]*?hideHeading: true,[\s\S]*?role: 'status',[\s\S]*?Your expression could not be evaluated/);
  assert.match(errorRenderer, /options\.message \?\?/);
  assert.match(errorRenderer, /options\.hideHeading \? \[\] : \[heading\]/);
  assert.match(run, /container\.setAttribute\('role', 'status'\)/);
  assert.match(run, /officekitCalcMarkFresh\?\.\(container\)/);
  assert.match(run, /removeAttribute\('data-officekit-no-bug-report'\)/);
});

test('scientific calculator rejects invalid requests and inconsistent responses', async () => {
  let calls = 0;
  const context = loadClients(async () => { calls += 1; return jsonResponse({ result: 1, expression: '2', angle_mode: 'degrees' }); });
  await assert.rejects(context.officekitEvaluateExpression('', 'radians'), /enter an expression/i);
  await assert.rejects(context.officekitEvaluateExpression('x'.repeat(513), 'radians'), /512/);
  await assert.rejects(context.officekitEvaluateExpression('2', 'gradians'), /angle mode/i);
  await assert.rejects(context.officekitEvaluateExpression('2', 'radians'), /valid scientific result/i);
  assert.equal(calls, 1);
  const bad = loadClients(async () => jsonResponse({ result: Infinity, expression: '2', angle_mode: 'radians' }));
  await assert.rejects(bad.officekitEvaluateExpression('2', 'radians'), /valid scientific result/i);
});

test('unit catalog is validated and unit conversion checks the response matches the request', async () => {
  const calls = [];
  const categoryIds = ['length', 'area', 'volume', 'mass', 'speed', 'time', 'energy', 'power', 'pressure', 'force', 'frequency', 'angle', 'digital_storage', 'temperature', 'typography'];
  const catalog = { categories: categoryIds.map(id => ({ id, label: id, units: [{ id: 'unit_a', label: 'Unit A' }, { id: 'unit_b', label: 'Unit B' }] })) };
  const context = loadClients(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/catalog')) return jsonResponse(catalog);
    return jsonResponse({ result: 3.48, category: 'length', from_unit: 'km', to_unit: 'mi' });
  });
  assert.equal((await context.officekitLoadUnitCatalog()).length, 15);
  const result = await context.officekitConvertUnit({ value: 5.6, category: 'length', from_unit: 'km', to_unit: 'mi' });
  assert.equal(calls.length, 2);
  assert.equal(result.result, 3.48);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/api/units/catalog');
  assert.equal(calls[1].url, 'http://127.0.0.1:8000/api/units/convert');
  assert.deepEqual(JSON.parse(calls[1].options.body), { value: 5.6, category: 'length', from_unit: 'km', to_unit: 'mi' });
});

test('unit converter rejects malformed catalog, invalid values and inconsistent conversion responses', async () => {
  const malformedCatalog = loadClients(async () => jsonResponse({ categories: [{ id: 'length', label: 'Length', units: [{ id: 'meter', label: 'Meter' }, { id: 'meter', label: 'Duplicate' }] }] }));
  await assert.rejects(malformedCatalog.officekitLoadUnitCatalog(), /valid unit catalog/i);
  let calls = 0;
  const context = loadClients(async () => { calls += 1; return jsonResponse({ result: 10, category: 'mass', from_unit: 'km', to_unit: 'mi' }); });
  for (const request of [
    { value: NaN, category: 'length', from_unit: 'km', to_unit: 'mi' },
    { value: 1e101, category: 'length', from_unit: 'km', to_unit: 'mi' },
    { value: 1, category: 'unknown', from_unit: 'a', to_unit: 'b' },
    { value: 1, category: 'length', from_unit: '', to_unit: 'm' },
  ]) await assert.rejects(context.officekitConvertUnit(request), /finite value/i);
  await assert.rejects(context.officekitConvertUnit({ value: 1, category: 'length', from_unit: 'km', to_unit: 'mi' }), /valid unit conversion/i);
  assert.equal(calls, 1);
});

test('unit converter maps a client validation response to a correctable input error', async () => {
  const context = loadClients(async () => ({
    ok: false,
    status: 422,
    json: async () => ({ detail: 'Temperature cannot be below absolute zero' }),
  }));
  await assert.rejects(
    context.officekitConvertUnit({ value: -0.001, category: 'temperature', from_unit: 'kelvin', to_unit: 'kelvin' }),
    error => error.inputError === true && /absolute zero/i.test(error.message),
  );
});

test('unit converter reads one field, checks the typed response and explains bad input in place', async () => {
  const calls = [];
  const payload = {
    value: 5, category: 'length', category_label: 'Length', unit: 'kilometer', unit_label: 'kilometer', symbol: 'km',
    results: [{ unit: 'mile', label: 'mile', symbol: 'mi', value: 3.1068559611866697 }],
  };
  const context = loadClients(async (url, options) => { calls.push({ url, options }); return jsonResponse(payload); });
  const result = await context.officekitConvertUnitQuery('5 km');
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/api/units/conversions');
  assert.deepEqual(JSON.parse(calls[0].options.body), { query: '5 km' });
  assert.equal(result.results[0].symbol, 'mi');
  for (const query of ['', '   ', 'x'.repeat(65)]) {
    await assert.rejects(context.officekitConvertUnitQuery(query), error => error.inputError === true && /number and a unit/.test(error.message));
  }
  assert.equal(calls.length, 1);
  for (const broken of [
    { ...payload, results: [] },
    { ...payload, category: 'colour' },
    { ...payload, results: [{ ...payload.results[0], value: Infinity }] },
    { ...payload, extra: true },
  ]) {
    const bad = loadClients(async () => jsonResponse(broken));
    await assert.rejects(bad.officekitConvertUnitQuery('5 km'), /valid unit conversion/i);
  }
  const refused = loadClients(async () => ({ ok: false, status: 422, json: async () => ({ detail: '"furlongs" isn\'t a unit this converter knows.' }) }));
  await assert.rejects(refused.officekitConvertUnitQuery('5 furlongs'), error => error.inputError === true && /furlongs/.test(error.message));
});

test('unit converter lists every related unit with a Copy row action and keeps the last list on bad input', () => {
  const run = html.match(/async function runUnitCalculator\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(run);
  assert.match(run, /officekitConvertUnitQuery\(input\.value\)/);
  assert.match(run, /copy\.className = 'ok-text-link link ok-row-action'/);
  assert.match(run, /copy\.dataset\.unitCopy = `\$\{value\.textContent\} \$\{item\.symbol\}`/);
  assert.match(run, /input\.setAttribute\('aria-invalid', 'true'\)/);
  assert.match(run, /hint\.dataset\.tone = 'error'/);
  assert.match(run, /list\.dataset\.stale = 'true'/);
  assert.doesNotMatch(run, /officekitRenderCalculationActions/);
  assert.match(html, /function officekitFormatUnitValue\(value\) \{\s*return String\(Number\(Number\(value\)\.toPrecision\(10\)\)\);/);
  const form = html.slice(html.indexOf('<div id="calc-form-units"'), html.indexOf('<div id="calc-form-margin"'));
  assert.match(form, /id="unit-query" type="text"[^>]*value="5 km"/);
  assert.match(form, /id="unit-run" data-calc-run class="btn btn-primary hidden"/);
  assert.doesNotMatch(form, /<select|unit-swap|unit-from|unit-to/);
  // Older saved results (value plus unit id) restore into the one field.
  assert.match(html, /'units_convert': \{ key: 'units', apply: inputs => \{ document\.getElementById\('unit-query'\)\.value = typeof inputs\.query === 'string' \? inputs\.query : `\$\{inputs\.value\} \$\{inputs\.from_unit\}`; \} \}/);
});
