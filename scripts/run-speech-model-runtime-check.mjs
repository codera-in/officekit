// Real-inference check for the speech models OfficeKit downloads from pinned files. It makes its own speech with `say`, so no recording is used.
//
//   node scripts/run-speech-model-runtime-check.mjs sensevoice
//   node scripts/run-speech-model-runtime-check.mjs nemotron
//   node scripts/run-speech-model-runtime-check.mjs tinyasr   (English, Tamil and Hindi packs)
//   OFFICEKIT_TINYASR_PACKS=<folder> node scripts/run-speech-model-runtime-check.mjs tinyasr-packs
//     (each of the 37 packs, as .tzf.gz files in one folder, has the languages OfficeKit lists for it)
//
// The model must already be on this Mac unless OFFICEKIT_SPEECH_ALLOW_DOWNLOAD=1 is set. Either
// way the test checks every file against its pinned size and SHA-256 before loading it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MODELS = {
  sensevoice: {
    folder: 'sensevoice-small',
    directories: ['SenseVoiceSmall_int8.mlmodelc', 'SenseVoicePreprocessor.mlmodelc'],
    files: ['vocab.json'],
    test: 'local_sensevoice_transcribes_short_long_and_chinese_speech',
  },
  nemotron: {
    folder: path.join('nemotron-multilingual', 'multilingual', '2240ms'),
    directories: ['encoder_v2.mlmodelc', 'decoder_joint.mlmodelc', 'decoder.mlmodelc', 'joint.mlmodelc'],
    files: ['tokenizer.json', 'metadata.json'],
    test: 'local_nemotron_transcribes_a_recording_and_streams_partial_text',
  },
  tinyasr: {
    root: 'OfficeKit',
    folder: 'tinyasr',
    directories: [],
    files: ['en-ru-uk/en-ru-uk.tzf.gz', 'ta-te-kn-ml/ta-te-kn-ml.tzf.gz', 'hi-mr-ur/hi-mr-ur.tzf.gz'],
    test: 'local_tinyasr_transcribes_short_long_and_other_languages',
  },
};

const root = path.resolve(import.meta.dirname, '..');
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('Speech model runtime verification requires macOS on Apple silicon.');
}
if (process.argv[2] === 'tinyasr-packs') {
  if (!process.env.OFFICEKIT_TINYASR_PACKS) throw new Error('Set OFFICEKIT_TINYASR_PACKS to the folder with the pack files.');
  const { status } = spawnSync('cargo', ['test', '--manifest-path', 'src-tauri/Cargo.toml', '--test', 'pinned_models_runtime', '--', '--ignored', '--exact', 'local_tinyasr_packs_have_their_languages', '--nocapture'], { cwd: root, stdio: 'inherit' });
  process.exit(status ?? 1);
}
const model = MODELS[process.argv[2]];
if (!model) throw new Error(`Name the model to check: ${Object.keys(MODELS).join(', ')}, tinyasr-packs.`);

const modelRoot = path.join(os.homedir(), 'Library', 'Application Support', model.root ?? 'FluidAudio', 'Models', model.folder);
if (process.env.OFFICEKIT_SPEECH_ALLOW_DOWNLOAD !== '1') {
  for (const name of model.directories) {
    const info = lstatSync(path.join(modelRoot, name));
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Model cache artifact is not a regular model directory: ${name}`);
  }
  for (const name of model.files) {
    const info = lstatSync(path.join(modelRoot, name));
    if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Model cache artifact is not a regular file: ${name}`);
  }
}

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'officekit-speech-runtime-'));
const sentence = 'Local dictation is working today';
const longSentences = 16;
const mandarin = { voice: 'Tingting', fallbackVoice: 'Eddy (Chinese (China mainland))', text: '今天的天气很好，我们一起去公园散步。', expected: '天气' };

function run(command, args, env = process.env, { optional = false } = {}) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr && !optional) process.stderr.write(result.stderr);
  if (result.error && !optional) throw result.error;
  if (result.status !== 0 && !optional) throw new Error(`${command} failed with exit ${result.status}`);
  return result.status === 0;
}

function speak(name, voice, text, options) {
  const aiff = path.join(temporaryDirectory, `${name}.aiff`);
  const wav = path.join(temporaryDirectory, `${name}.wav`);
  if (!run('/usr/bin/say', ['-v', voice, '-r', '175', '-o', aiff, text], process.env, options)) return null;
  if (!run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEF32@16000', aiff, wav], process.env, options)) return null;
  return wav;
}

try {
  const short = speak('short', 'Samantha', sentence);
  const long = speak('long', 'Samantha', Array.from({ length: longSentences }, () => `${sentence}.`).join(' '));
  // A Mandarin voice is not on every Mac; without one the Mandarin part is skipped and says so.
  const chinese = speak('mandarin', mandarin.voice, mandarin.text, { optional: true })
    ?? speak('mandarin-fallback', mandarin.fallbackVoice, mandarin.text, { optional: true });
  if (!chinese) console.error('No Mandarin voice on this Mac: the Mandarin check is skipped.');
  // TinyASR is also asked for Tamil and Hindi, with the voices macOS has for them.
  const indian = {};
  if (process.argv[2] === 'tinyasr') {
    for (const [code, voice, text, expected] of [['TA', 'Vani', 'இன்று வானிலை மிகவும் நன்றாக இருக்கிறது.', 'வானிலை'], ['HI', 'Lekha', 'आज मौसम बहुत अच्छा है।', 'मौसम']]) {
      const file = speak(code, voice, text, { optional: true });
      if (file) Object.assign(indian, { [`OFFICEKIT_SPEECH_${code}_FIXTURE`]: file, [`OFFICEKIT_SPEECH_${code}_EXPECTED`]: expected });
    }
  }
  run('cargo', [
    'test', '--manifest-path', 'src-tauri/Cargo.toml', '--test', 'pinned_models_runtime',
    '--', '--ignored', '--exact', model.test, '--nocapture',
  ], {
    ...process.env,
    OFFICEKIT_SPEECH_FIXTURE: short,
    OFFICEKIT_SPEECH_EXPECTED: sentence,
    OFFICEKIT_SPEECH_LONG_FIXTURE: long,
    OFFICEKIT_SPEECH_LONG_SENTENCES: String(longSentences),
    ...indian,
    ...(chinese ? { OFFICEKIT_SPEECH_ZH_FIXTURE: chinese, OFFICEKIT_SPEECH_ZH_EXPECTED: mandarin.expected } : {}),
  });
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
