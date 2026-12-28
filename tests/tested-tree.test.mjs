import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { REPOSITORY, WORKFLOW, isVersionBump, main, passedRun, treesFor } from '../scripts/tested-tree.mjs';

const TREE = 'a'.repeat(40);
const goodRun = { conclusion: 'success', path: WORKFLOW, head_repository: { full_name: REPOSITORY }, html_url: 'https://example.test/run' };
const github = (run, name = `tested-tree-${TREE}`) => async route => (route.includes('/artifacts?')
  ? { artifacts: [{ name, workflow_run: { id: 7 } }] } : run);

function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-tested-tree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = files => {
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'x');
  };
  git('init', '-q');
  return { git, commit };
}

const manifest = (version, extra = '') => `{\n  "name": "officekit",\n  "version": "${version}"${extra}\n}\n`;

test('a passed run of the pipeline in this repository counts', async () => {
  assert.equal(await passedRun(TREE, github(goodRun)), goodRun);
});

test('a failed or unfinished run, a fork, another workflow and another tree do not count', async () => {
  for (const change of [{ conclusion: 'failure' }, { conclusion: null }, { head_repository: { full_name: 'someone/officekit' } },
    { head_repository: null }, { path: '.github/workflows/other.yml' }]) {
    assert.equal(await passedRun(TREE, github({ ...goodRun, ...change })), null, JSON.stringify(change));
  }
  assert.equal(await passedRun(TREE, github(goodRun, `tested-tree-${'b'.repeat(40)}`)), null);
  assert.equal(await passedRun('not a tree', github(goodRun)), null);
  assert.equal(await passedRun(TREE, async () => ({ artifacts: [] })), null);
});

test('the version commit made after a merge counts as the code before it', t => {
  const { git, commit } = repository(t);
  commit({ 'package.json': manifest('1.0.1'), 'app.py': 'one\n' });
  const tested = git('rev-parse', 'HEAD^{tree}');
  assert.deepEqual(treesFor('HEAD', git), [tested], 'a first commit has only its own tree');
  commit({ 'package.json': manifest('1.0.2') });
  assert.deepEqual(treesFor('HEAD', git), [git('rev-parse', 'HEAD^{tree}'), tested]);
});

test('a version commit that changes anything else does not', t => {
  const { git, commit } = repository(t);
  commit({ 'package.json': manifest('1.0.1'), 'app.py': 'one\n' });
  commit({ 'package.json': manifest('1.0.2', ',\n  "scripts": {}') });
  assert.equal(treesFor('HEAD', git).length, 1, 'another line in a version file');
  commit({ 'package.json': manifest('1.0.3', ',\n  "scripts": {}'), 'app.py': 'two\n' });
  assert.equal(treesFor('HEAD', git).length, 1, 'another file');
  assert.equal(isVersionBump(['package.json'], '--- a\n+++ b\n-"version": "1.0.1"\n+"version": "1.0.2", "x": 1', '1.0.1', '1.0.2'), false);
  assert.equal(isVersionBump([], '', '1.0.1', '1.0.2'), false);
});

test('an error means the tests run, and the answer reaches the workflow', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-tested-output-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const output = path.join(folder, 'output');
  const run = (...args) => (args[0] === 'rev-list' ? 'c p q' : TREE);
  const quiet = { run, output, log: () => {} };
  assert.equal(await main({ ...quiet, getJson: async () => { throw new Error('offline'); } }), false);
  assert.equal(await main({ ...quiet, getJson: github(goodRun) }), true);
  assert.equal(fs.readFileSync(output, 'utf8'), 'tested=false\ntested=true\n');
});

test('the pipeline records a tree only after every test job, and asks only on a push', () => {
  const ci = fs.readFileSync(new URL(`../${WORKFLOW}`, import.meta.url), 'utf8');
  const record = ci.slice(ci.indexOf('\n  record:'));
  assert.match(record, /needs: \[verify, ui-suite, ui-suite-linux\]/);
  // At most two macOS machines per run (verify and the macOS-only UI job): the account gets about three, and a
  // job left queued is cancelled with no runner, so a run that asks for more never passes (2026-12-28).
  const macJobs = ci.match(/runs-on: macos-/g) || [];
  assert.equal(macJobs.length, 2);
  const uiMac = ci.slice(ci.indexOf('\n  ui-suite:'), ci.indexOf('\n  ui-suite-linux:'));
  assert.doesNotMatch(uiMac, /matrix:/, 'the macOS UI job is one machine, not a matrix');
  assert.match(uiMac, /--grep '@mac\|@linux-gap'/);
  assert.match(uiMac, /runs-on: macos-15-intel/, 'a pool apart from the arm64 one verify uses');
  assert.doesNotMatch(record, /always\(\)|\bif:/, 'a failed or skipped test job leaves no record');
  assert.match(record, /name: tested-tree-\$\{\{ steps\.tree\.outputs\.tree \}\}/);
  assert.match(ci, /if: github\.event_name == 'push'\n\s+env:\n\s+GITHUB_TOKEN: \$\{\{ github\.token \}\}\n\s+run: node scripts\/tested-tree\.mjs/);
  assert.match(ci, /TESTED: \$\{\{ steps\.earlier\.outputs\.tested \}\}/);
});
