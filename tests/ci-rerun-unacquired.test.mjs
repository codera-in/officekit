import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { main, LOOKUP_TRIES } from '../scripts/rerun-unacquired.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const REPO = 'codera-in/officekit';
const env = (attempt = 1) => ({ REPO, RUN_ID: '100', ATTEMPT: String(attempt) });
const NOT_ACQUIRED = 'The job was not acquired by Runner of type hosted even after multiple attempts';

// A fake `gh`: answers the API paths the script reads and records every call.
function fakeGh({ newer = false, jobs, notes = {}, failNotes = 0 } = {}) {
  const calls = [];
  let failures = 0;
  const gh = async args => {
    calls.push(args);
    if (args[0] === 'run') return '';
    const path = args[1];
    if (path === `repos/${REPO}/actions/runs/100`) return JSON.stringify({ id: 100, head_branch: 'fix/x', event: 'pull_request', workflow_id: 7 });
    if (path.startsWith(`repos/${REPO}/actions/workflows/7/runs?`)) {
      return JSON.stringify({ workflow_runs: [{ id: 100 }, ...(newer ? [{ id: 101 }] : [])] });
    }
    if (path.includes('/attempts/')) return JSON.stringify({ jobs });
    const match = path.match(/check-runs\/(\d+)\/annotations$/);
    if (match) {
      if (failures < failNotes) {
        failures += 1;
        throw new Error('HTTP 503');
      }
      return JSON.stringify((notes[match[1]] || []).map(message => ({ message })));
    }
    throw new Error(`unexpected ${path}`);
  };
  return { gh, calls, reruns: () => calls.filter(args => args[0] === 'run') };
}
const quiet = { log: () => {}, sleep: async () => {} };
const unacquiredJob = { id: 1, conclusion: 'cancelled', runner_name: '' };

test('a run whose job never got a machine is re-run with its failed jobs', async () => {
  const fake = fakeGh({ jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] } });
  assert.equal(await main({ env: env(), gh: fake.gh, ...quiet }), 'rerun');
  assert.deepEqual(fake.reruns(), [['run', 'rerun', '100', '--repo', REPO, '--failed']]);
});

test('an ordinary failure, or a job that ran on a machine, is not re-run', async () => {
  const failed = fakeGh({ jobs: [{ id: 1, conclusion: 'failure', runner_name: '' }], notes: { 1: ['Process completed with exit code 1.'] } });
  assert.equal(await main({ env: env(), gh: failed.gh, ...quiet }), 'none');
  assert.equal(failed.reruns().length, 0);
  const ran = fakeGh({ jobs: [{ id: 2, conclusion: 'failure', runner_name: 'GitHub Actions 1' }], notes: { 2: [NOT_ACQUIRED] } });
  assert.equal(await main({ env: env(), gh: ran.gh, ...quiet }), 'none');
  assert.equal(ran.reruns().length, 0);
});

test('a run superseded by a newer run of its branch is left alone, so the newer run is not cancelled', async () => {
  const fake = fakeGh({ newer: true, jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] } });
  assert.equal(await main({ env: env(), gh: fake.gh, ...quiet }), 'superseded');
  assert.equal(fake.reruns().length, 0);
});

test('two re-runs at most: attempt 3 is not re-run and nothing is looked up', async () => {
  const fake = fakeGh({ jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] } });
  assert.equal(await main({ env: env(3), gh: fake.gh, ...quiet }), 'limit');
  assert.equal(fake.calls.length, 0);
  assert.equal(await main({ env: env(2), gh: fakeGh({ jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] } }).gh, ...quiet }), 'rerun');
});

test('a lookup that fails is retried; one that keeps failing fails the helper instead of reporting nothing to do', async () => {
  const flaky = fakeGh({ jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] }, failNotes: LOOKUP_TRIES - 1 });
  assert.equal(await main({ env: env(), gh: flaky.gh, ...quiet }), 'rerun');
  const down = fakeGh({ jobs: [unacquiredJob], notes: { 1: [NOT_ACQUIRED] }, failNotes: LOOKUP_TRIES });
  await assert.rejects(main({ env: env(), gh: down.gh, ...quiet }), /could not be read after 3 tries/);
  assert.equal(down.reruns().length, 0);
});

test('missing or malformed inputs are refused before anything is asked', async () => {
  const fake = fakeGh({ jobs: [] });
  await assert.rejects(main({ env: { REPO: 'x; rm', RUN_ID: '1', ATTEMPT: '1' }, gh: fake.gh, ...quiet }), /must be set/);
  await assert.rejects(main({ env: { REPO, RUN_ID: 'abc', ATTEMPT: '1' }, gh: fake.gh, ...quiet }), /must be set/);
  assert.equal(fake.calls.length, 0);
});

test('the workflow runs the script from the default branch on each completed CI run', () => {
  const flow = read('.github/workflows/rerun-unacquired.yml');
  assert.match(flow, /workflow_run:\n\s+workflows: \['OfficeKit tests'\]\n\s+types: \[completed\]/);
  assert.match(flow, /run_attempt < 3/);
  assert.match(flow, /run: node scripts\/rerun-unacquired\.mjs/);
  assert.doesNotMatch(flow, /ref:|head_sha|pull_request_target/, 'no pull request code is checked out');
  assert.match(flow, /permissions:\n\s+actions: write\n\s+checks: read\n\s+contents: read\n/);
  assert.equal(read('.github/workflows/ci.yml').match(/^name: (.+)$/m)[1], 'OfficeKit tests', 'the name it listens for');
});
