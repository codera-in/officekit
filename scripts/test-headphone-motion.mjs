import { copyFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// Isolate the pure policy from Tauri, model downloads, and hardware permission prompts.
const directory = mkdtempSync(join(tmpdir(), 'officekit-motion-test-'));
try {
  writeFileSync(join(directory, 'Cargo.toml'), '[package]\nname="officekit-motion-policy-test"\nversion="0.0.0"\nedition="2021"\n[lib]\npath="lib.rs"\n[dependencies]\nserde={version="1.0",features=["derive"]}\n');
  writeFileSync(join(directory, 'lib.rs'), `#[path = ${JSON.stringify(resolve('src-tauri/src/headphone_motion.rs'))}]\nmod headphone_motion;\n`);
  // The app's lockfile pins the crates the app builds with. Without it cargo re-resolves `serde = "1.0"` from the
  // index and, offline, finds only the cached version: when that one is yanked (1.0.229) it refuses to choose it.
  copyFileSync(resolve('src-tauri/Cargo.lock'), join(directory, 'Cargo.lock'));
  // A developer machine reuses the crates already downloaded; a clean CI runner has none, so it may fetch them.
  const offline = process.env.CI ? [] : ['--offline'];
  const result = spawnSync('cargo', ['test', ...offline, '--manifest-path', join(directory, 'Cargo.toml')], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0 && offline.length) {
    console.error('headphone motion policy test: cargo failed in offline mode. If it could not resolve or download a crate, '
      + 'this test needs the crates in src-tauri/Cargo.lock in the local cargo cache: run `cargo fetch --manifest-path '
      + 'src-tauri/Cargo.toml` once with the network, or run it with CI=1 to let cargo download them.');
  }
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
