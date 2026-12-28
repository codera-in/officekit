import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('a CI run whose jobs GitHub never gave a runner is re-run, at most twice, and nothing else is', () => {
  const flow = read('.github/workflows/rerun-unacquired.yml');
  assert.match(flow, /workflow_run:\n\s+workflows: \['OfficeKit tests'\]\n\s+types: \[completed\]/);
  assert.match(flow, /run_attempt < 3/, 'two re-runs at most, so a long outage does not loop');
  assert.match(flow, /was not acquired by Runner/, 'only jobs that never got a runner count');
  assert.match(flow, /select\(\(\.runner_name \/\/ ""\) == ""\)/);
  assert.match(flow, /gh run rerun "\$RUN_ID" --repo "\$REPO" --failed/);
  assert.doesNotMatch(flow, /actions\/checkout|pull_request_target|npm |npx /, 'it runs no code from the pull request');
  assert.match(flow, /permissions:\n\s+actions: write\n\s+checks: read\n/);
  assert.equal(read('.github/workflows/ci.yml').match(/^name: (.+)$/m)[1], 'OfficeKit tests', 'the name it listens for');
});
