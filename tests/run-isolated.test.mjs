import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';

const run = (...args) => spawnSync(process.execPath, ['scripts/run-isolated.mjs', ...args], { encoding: 'utf8', timeout: 30_000 });
const node = script => [process.execPath, '-e', script];

test('the command runs in its own process group with no input, and its output and exit code come back', { skip: process.platform === 'win32' }, () => {
  const result = run('1', ...node(`
    const { execSync } = require('node:child_process');
    const group = execSync('ps -o pgid= -p ' + process.pid).toString().trim();
    console.log('own-group=' + (group === String(process.pid)));
    console.log('input=' + JSON.stringify(require('node:fs').readFileSync(0, 'utf8')));
    console.error('to stderr');
    process.exit(3);
  `));
  assert.equal(result.status, 3);
  assert.match(result.stdout, /own-group=true/);
  assert.match(result.stdout, /input=""/);
  assert.match(result.stdout, /to stderr/);
});

test('a command past its limit is stopped with its whole group and reports it', { skip: process.platform === 'win32' }, () => {
  const result = run('0.02', ...node("console.log('started'); setInterval(() => {}, 1000)"));
  assert.equal(result.status, 124);
  assert.match(result.stdout, /started/);
  assert.match(result.stderr, /stopped after 0\.02 minutes/);
});

test('a missing command and a missing limit are reported, never hung on', () => {
  assert.equal(run('1', 'no-such-command-officekit').status, 127);
  assert.equal(run('0', 'node').status, 64);
  assert.equal(run('1').status, 64);
});

test('CI runs the macOS test suite through it', () => {
  const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(ci, /run: node scripts\/run-isolated\.mjs 25 npm test\n/);
});
