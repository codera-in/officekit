import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping native capture bar logic tests; macOS is required.\n');
  process.exit(0);
}

const root = process.cwd();
const outputDirectory = path.join(root, '.build', 'tests');
const output = path.join(outputDirectory, 'macos-capture-bar-logic-tests');
mkdirSync(outputDirectory, { recursive: true });

const compilation = spawnSync('swiftc', [
  '-parse-as-library',
  path.join(root, 'src-tauri', 'macos-capture-bar-logic.swift'),
  // The working overlay is AppKit; the test drives the real view (spinner start/stop, layout).
  path.join(root, 'src-tauri', 'macos-capture-bar-working.swift'),
  path.join(root, 'tests', 'macos-capture-bar-logic-tests.swift'),
  '-o', output,
], { cwd: root, stdio: 'inherit' });

if (compilation.error) {
  process.stderr.write(`Could not start Swift compiler: ${compilation.error.message}\n`);
  process.exitCode = 1;
} else if (compilation.status !== 0) {
  process.exitCode = compilation.status ?? 1;
} else {
  const tests = spawnSync(output, [], { cwd: root, stdio: 'inherit' });
  if (tests.error) process.stderr.write(`Could not start native test binary: ${tests.error.message}\n`);
  process.exitCode = tests.error ? 1 : (tests.status ?? 1);
}
