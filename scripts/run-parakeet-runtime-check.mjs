import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('Parakeet runtime verification requires macOS on Apple silicon.');
}

// OFFICEKIT_PARAKEET_VERSION picks the model: 2, 3 (the default) or unified.
const modelVersion = process.env.OFFICEKIT_PARAKEET_VERSION ?? '3';
if (!['2', '3', 'unified'].includes(modelVersion)) {
  throw new Error('OFFICEKIT_PARAKEET_VERSION must be 2, 3 or unified.');
}
const unified = modelVersion === 'unified';
const modelSlug = unified ? 'parakeet-unified-en-0.6b' : `parakeet-tdt-0.6b-v${modelVersion}`;
const modelRoot = path.join(os.homedir(), 'Library', 'Application Support', 'FluidAudio', 'Models', modelSlug);
const requiredDirectories = unified
  ? [
    'parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc',
    'parakeet_unified_decoder.mlmodelc',
    'parakeet_unified_joint_decision_single_step.mlmodelc',
  ]
  : ['Preprocessor.mlmodelc', 'Encoder.mlmodelc', 'Decoder.mlmodelc', modelVersion === '2' ? 'JointDecision.mlmodelc' : 'JointDecisionv3.mlmodelc'];
const vocabularyFile = unified ? 'vocab.json' : 'parakeet_vocab.json';
// Without OFFICEKIT_PARAKEET_ALLOW_DOWNLOAD=1 the model must already be on this Mac. For the
// unified model the test still checks every file against its pinned size and SHA-256.
if (process.env.OFFICEKIT_PARAKEET_ALLOW_DOWNLOAD !== '1') {
  for (const name of requiredDirectories) {
    const info = lstatSync(path.join(modelRoot, name));
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Parakeet cache artifact is not a regular model directory: ${name}`);
  }
  const info = lstatSync(path.join(modelRoot, vocabularyFile));
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('Parakeet vocabulary is not a regular file.');
  JSON.parse(readFileSync(path.join(modelRoot, vocabularyFile), 'utf8'));
}

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'officekit-parakeet-runtime-'));
const phrase = 'Local dictation is working today';
const aiff = path.join(temporaryDirectory, 'fixture.aiff');
const wav = path.join(temporaryDirectory, 'fixture.wav');

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with exit ${result.status}`);
}

try {
  run('/usr/bin/say', ['-v', 'Samantha', '-r', '175', '-o', aiff, phrase]);
  run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEF32@16000', aiff, wav]);
  const test = unified
    ? 'local_parakeet_unified_transcribes_a_recording_and_streams_partial_text'
    : 'local_parakeet_transcribes_file_and_repeated_sample_buffers';
  run('cargo', [
    'test', '--manifest-path', 'src-tauri/Cargo.toml', '--test', 'parakeet_runtime',
    '--', '--ignored', '--exact', test, '--nocapture',
  ], {
    ...process.env,
    OFFICEKIT_PARAKEET_FIXTURE: wav,
    OFFICEKIT_PARAKEET_EXPECTED: phrase,
    ...(unified ? {} : { OFFICEKIT_PARAKEET_VERSION: modelVersion }),
  });
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
