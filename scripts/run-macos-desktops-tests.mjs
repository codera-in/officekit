import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping native Desktops logic tests; macOS is required.\n');
  process.exit(0);
}

const root = process.cwd();
const outputDirectory = path.join(root, '.build', 'tests');
const output = path.join(outputDirectory, 'macos-desktops-logic-tests');
mkdirSync(outputDirectory, { recursive: true });

const compilation = spawnSync('swiftc', [
  '-parse-as-library',
  path.join(root, 'src-tauri', 'macos-desktops-logic.swift'),
  path.join(root, 'tests', 'macos-desktops-logic-tests.swift'),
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

// The drawer layout needs AppKit, so it is a second binary built with the logic it uses.
if (!process.exitCode) {
  const layoutOutput = path.join(outputDirectory, 'macos-desktops-layout-tests');
  const layoutBuild = spawnSync('swiftc', [
    '-parse-as-library',
    path.join(root, 'src-tauri', 'macos-desktops-logic.swift'),
    path.join(root, 'src-tauri', 'macos-desktops-layout.swift'),
    path.join(root, 'tests', 'macos-desktops-layout-tests.swift'),
    '-o', layoutOutput,
  ], { cwd: root, stdio: 'inherit' });
  if (layoutBuild.error || layoutBuild.status !== 0) {
    process.exitCode = layoutBuild.status || 1;
  } else {
    const layoutTests = spawnSync(layoutOutput, [], { cwd: root, stdio: 'inherit' });
    process.exitCode = layoutTests.error ? 1 : (layoutTests.status ?? 1);
  }
}
