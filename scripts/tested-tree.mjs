// Has the pipeline already tested exactly this code? A run of ci.yml in which every test job passed uploads an
// artifact named after the git tree it tested. The push to main after a merge and the signed release build ask here
// first, so the same tests do not run again. Any doubt or error answers "no", and the tests run.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPOSITORY = 'codera-in/officekit';
export const WORKFLOW = '.github/workflows/ci.yml';
const VERSION_FILES = new Set([
  'package.json', 'package-lock.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock',
  'index.html', 'dist-ui/index.html',
]);

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Whether a diff (`git diff -U0`) only replaces one version number by another, in the version files. */
export function isVersionBump(files, diff, from, to) {
  if (!files.length || !files.every(file => VERSION_FILES.has(file)) || !from || !to || from === to) return false;
  const lines = diff.split('\n').filter(line => !line.startsWith('--- ') && !line.startsWith('+++ '));
  const removed = lines.filter(line => line.startsWith('-')).map(line => line.slice(1));
  const added = lines.filter(line => line.startsWith('+')).map(line => line.slice(1));
  return removed.length > 0 && removed.length === added.length
    && removed.every((line, index) => line.includes(from) && line.replace(from, () => to) === added[index]);
}

/** The trees whose test result counts for this commit: its own, and its parent's when it only raises the version. */
export function treesFor(commit, run = git) {
  const trees = [run('rev-parse', `${commit}^{tree}`)];
  const parents = run('rev-list', '--parents', '-n', '1', commit).split(' ').slice(1);
  if (parents.length !== 1) return trees;
  const version = ref => JSON.parse(run('show', `${ref}:package.json`)).version;
  const files = run('diff', '--name-only', parents[0], commit).split('\n').filter(Boolean);
  if (isVersionBump(files, run('diff', '-U0', parents[0], commit), version(parents[0]), version(commit))) {
    trees.push(run('rev-parse', `${parents[0]}^{tree}`));
  }
  return trees;
}

/** The passed run that tested this tree, or null. A fork can upload any artifact, so its runs never count. */
export async function passedRun(tree, getJson) {
  if (!/^[0-9a-f]{40}$/.test(tree)) return null;
  const name = `tested-tree-${tree}`;
  const { artifacts = [] } = await getJson(`/repos/${REPOSITORY}/actions/artifacts?name=${name}&per_page=20`);
  for (const artifact of artifacts) {
    if (artifact.name !== name || !artifact.workflow_run?.id) continue;
    const run = await getJson(`/repos/${REPOSITORY}/actions/runs/${artifact.workflow_run.id}`);
    if (run.conclusion === 'success' && run.path === WORKFLOW && run.head_repository?.full_name === REPOSITORY) return run;
  }
  return null;
}

async function githubJson(route) {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com${route}`, {
    headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}`);
  return response.json();
}

export async function main({ commit = 'HEAD', getJson = githubJson, run = git, log = console.log, output = process.env.GITHUB_OUTPUT } = {}) {
  let passed = null;
  try {
    for (const tree of treesFor(commit, run)) {
      passed = await passedRun(tree, getJson);
      if (passed) break;
    }
    log(passed ? `This code already passed: ${passed.html_url}` : 'No passed run for this code; the tests run.');
  } catch (error) {
    log(`Could not look up earlier results (${error.message}); the tests run.`);
  }
  if (output) fs.appendFileSync(output, `tested=${Boolean(passed)}\n`);
  return Boolean(passed);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main({ commit: process.argv[2] || 'HEAD' });
