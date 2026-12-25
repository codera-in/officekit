// The real launcher panel, driven without showing it. With a folder: `node scripts/run-macos-launcher-tests.mjs <folder>` also draws it.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') {
  process.stdout.write('Skipping launcher panel tests; macOS is required.\n');
  process.exit(0);
}
const root = process.cwd(), output = path.join(root, '.build', 'tests', 'macos-launcher-tests');
mkdirSync(path.dirname(output), { recursive: true });
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
};
// Pasting is shared with dictation, so its source and audio bridge come along.
const tap = path.join(root, '.build', 'tests', 'launcher-audio-tap.o');
run('clang', ['-fobjc-arc', '-c', path.join(root, 'src-tauri', 'macos-audio-tap.m'), '-o', tap]);
const sources = ['macos-app-control.swift', 'macos-dictation.swift', 'macos-meeting-aligner.swift', 'macos-dictation-capsule.swift', 'macos-global.swift', 'macos-global-logic.swift', 'macos-launcher.swift', 'macos-launcher-widgets.swift', 'macos-faces.swift', 'macos-launcher-logic.swift',
  'macos-drawers-logic.swift', 'macos-window.swift', 'macos-glass.swift', 'macos-glass-logic.swift'].map(file => path.join(root, 'src-tauri', file));
run('swiftc', ['-parse-as-library', '-import-objc-header', path.join(root, 'src-tauri', 'macos-audio-tap.h'), ...sources, path.join(root, 'tests', 'macos-launcher-tests.swift'), tap,
  ...['Carbon', 'CoreLocation', 'ServiceManagement', 'AVFAudio', 'AVFoundation', 'ScreenCaptureKit', 'CoreMedia', 'CoreAudio'].flatMap(name => ['-framework', name]), '-o', output]);
if (process.argv[2]) mkdirSync(process.argv[2], { recursive: true });
run(output, [path.join(root, 'src-tauri', 'launcher-tools.json'), ...process.argv.slice(2)]);
