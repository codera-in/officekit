import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping native Vision OCR PII tests; macOS is required.\n');
  process.exit(0);
}

const root = process.cwd();
const outputDirectory = path.join(root, '.build', 'tests');
const helperSource = path.join(root, 'src-tauri', 'macos-vision-ocr.swift');
const helper = path.join(outputDirectory, 'officekit-vision-ocr');
const testBinary = path.join(outputDirectory, 'macos-vision-ocr-pii-tests');
const frameworks = ['-framework', 'Vision', '-framework', 'ImageIO', '-framework', 'CoreGraphics', '-framework', 'NaturalLanguage'];
mkdirSync(outputDirectory, { recursive: true });

function compile(args) {
  const result = spawnSync('swiftc', args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    process.stderr.write(`Could not start Swift compiler: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

// The real helper, built as it ships, for the end-to-end run.
let status = compile(['-parse-as-library', helperSource, ...frameworks, '-o', helper]);
// The same source with its @main entry compiled out, linked with the pure-function tests.
if (status === 0) {
  status = compile([
    '-parse-as-library', '-D', 'OFFICEKIT_VISION_OCR_TESTS',
    helperSource, path.join(root, 'tests', 'macos-vision-ocr-pii-tests.swift'),
    ...frameworks, '-framework', 'AppKit', '-o', testBinary,
  ]);
}
if (status !== 0) {
  process.exitCode = status;
} else {
  const tests = spawnSync(testBinary, [], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, OFFICEKIT_VISION_HELPER: helper },
  });
  if (tests.error) process.stderr.write(`Could not start native test binary: ${tests.error.message}\n`);
  process.exitCode = tests.error ? 1 : (tests.status ?? 1);
}
