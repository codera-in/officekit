import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { visionHelperArgs } from './build-backend-sidecar.mjs';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping native Vision OCR PII tests; macOS is required.\n');
  process.exit(0);
}

const root = process.cwd();
const outputDirectory = path.join(root, '.build', 'tests');
const helperSource = path.join(root, 'src-tauri', 'macos-vision-ocr.swift');
const helper = path.join(outputDirectory, 'officekit-vision-ocr');
const testBinary = path.join(outputDirectory, 'macos-vision-ocr-pii-tests');
// The shipped build targets the release architecture; here it is this Mac's, with every other flag shared.
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
mkdirSync(outputDirectory, { recursive: true });

function compile(args) {
  const result = spawnSync('swiftc', args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    process.stderr.write(`Could not start Swift compiler: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

// The real helper, built with the shipped flags and frameworks, for the end-to-end run.
let status = compile(visionHelperArgs({ source: helperSource, arch, output: helper }));
// The same source and flags with its @main entry compiled out, linked with the pure-function tests.
if (status === 0) {
  status = compile(visionHelperArgs({
    source: helperSource,
    arch,
    output: testBinary,
    defines: ['OFFICEKIT_VISION_OCR_TESTS'],
    extraSources: [path.join(root, 'tests', 'macos-vision-ocr-pii-tests.swift')],
    extraFrameworks: ['AppKit', 'CoreImage'],
  }));
}
if (status !== 0) {
  process.exitCode = status;
} else {
  // A hung run fails here with a message instead of holding the CI job until its 60-minute limit.
  const tests = spawnSync(testBinary, [], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, OFFICEKIT_VISION_HELPER: helper },
    timeout: 15 * 60 * 1000,
    killSignal: 'SIGKILL',
  });
  if (tests.error?.code === 'ETIMEDOUT') process.stderr.write('The Vision OCR tests ran past 15 minutes and were stopped.\n');
  else if (tests.error) process.stderr.write(`Could not start native test binary: ${tests.error.message}\n`);
  process.exitCode = tests.error ? 1 : (tests.status ?? 1);
}
