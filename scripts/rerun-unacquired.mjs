// Re-runs the failed jobs of a CI run when GitHub gave one of its jobs no machine.
//
// GitHub's hosted macOS pools run short at times and drop a job that waits about 15 minutes for a machine, with
// the annotation "The job was not acquired by Runner of type hosted even after multiple attempts". Nothing in
// the code failed, so the run is re-run, at most twice. A run that a newer run of the same branch superseded is
// left alone: re-running it would cancel the newer one (the CI concurrency group cancels in progress). Run by
// .github/workflows/rerun-unacquired.yml; reads only the run's metadata and never runs pull request code.
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const MAX_ATTEMPT = 2;
export const LOOKUP_TRIES = 3;
const NOT_ACQUIRED = 'was not acquired by Runner';

const execFileAsync = promisify(execFile);
const ghDefault = async args => (await execFileAsync('gh', args, { maxBuffer: 16 * 1024 * 1024 })).stdout;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(gh, path) {
  return JSON.parse(await gh(['api', path]));
}

async function annotations(gh, repo, jobId, sleep) {
  let last;
  for (let attempt = 1; attempt <= LOOKUP_TRIES; attempt += 1) {
    try {
      return await getJson(gh, `repos/${repo}/check-runs/${jobId}/annotations`);
    } catch (error) {
      last = error;
      if (attempt < LOOKUP_TRIES) await sleep(2000 * attempt);
    }
  }
  throw new Error(`The annotations of job ${jobId} could not be read after ${LOOKUP_TRIES} tries: ${last.message}`);
}

// Returns 'rerun', 'limit', 'superseded' or 'none'. Throws when a lookup keeps failing.
export async function main({ env = process.env, gh = ghDefault, log = console.log, sleep = wait } = {}) {
  const repo = env.REPO;
  const runId = Number(env.RUN_ID);
  const attempt = Number(env.ATTEMPT);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '') || !Number.isSafeInteger(runId) || !Number.isSafeInteger(attempt)) {
    throw new Error('REPO, RUN_ID and ATTEMPT must be set.');
  }
  if (attempt > MAX_ATTEMPT) {
    log(`Run ${runId} is on attempt ${attempt}; it is not re-run again.`);
    return 'limit';
  }

  const run = await getJson(gh, `repos/${repo}/actions/runs/${runId}`);
  const branch = encodeURIComponent(run.head_branch || '');
  const later = await getJson(gh, `repos/${repo}/actions/workflows/${run.workflow_id}/runs?branch=${branch}&event=${run.event}&per_page=20`);
  if ((later.workflow_runs || []).some(other => other.id > runId)) {
    log(`Run ${runId} was superseded by a newer run of ${run.head_branch}; it is left alone.`);
    return 'superseded';
  }

  const { jobs = [] } = await getJson(gh, `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
  const candidates = jobs.filter(job => ['cancelled', 'failure'].includes(job.conclusion) && !job.runner_name);
  let unacquired = 0;
  for (const job of candidates) {
    const notes = await annotations(gh, repo, job.id, sleep);
    if (notes.some(note => String(note.message || '').includes(NOT_ACQUIRED))) unacquired += 1;
  }
  if (unacquired === 0) {
    log(`No job of run ${runId} went without a machine; nothing to re-run.`);
    return 'none';
  }
  log(`${unacquired} job(s) of run ${runId} never got a machine; re-running its failed jobs (attempt ${attempt}).`);
  await gh(['run', 'rerun', String(runId), '--repo', repo, '--failed']);
  return 'rerun';
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
