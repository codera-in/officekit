import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { namerHelperArgs, sdkHasFoundationModels } from './build-backend-sidecar.mjs';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping native file naming tests; macOS is required.\n');
  process.exit(0);
}

const root = process.cwd();
const outputDirectory = path.join(root, '.build', 'tests');
const source = path.join(root, 'src-tauri', 'macos-file-namer.swift');
const helper = path.join(outputDirectory, 'officekit-file-namer');
const testBinary = path.join(outputDirectory, 'macos-file-namer-tests');
const shared = { source, arch: process.arch === 'arm64' ? 'arm64' : 'x86_64', hasFoundationModels: sdkHasFoundationModels() };
mkdirSync(outputDirectory, { recursive: true });

const builds = [
  namerHelperArgs({ ...shared, output: helper }),
  namerHelperArgs({
    ...shared, output: testBinary, defines: ['OFFICEKIT_FILE_NAMER_TESTS'],
    extraSources: [path.join(root, 'tests', 'macos-file-namer-tests.swift')],
  }),
];
const built = builds.every((args) => spawnSync('swiftc', args, { cwd: root, stdio: 'inherit' }).status === 0);
if (!built) {
  process.exitCode = 1;
} else {
  const tests = spawnSync(testBinary, [], {
    cwd: root, stdio: 'inherit', env: { ...process.env, OFFICEKIT_FILE_NAMER: helper }, timeout: 3 * 60 * 1000, killSignal: 'SIGKILL',
  });
  if (tests.error) process.stderr.write(`The file naming tests did not finish: ${tests.error.message}\n`);
  process.exitCode = tests.error ? 1 : (tests.status ?? 1);
}
