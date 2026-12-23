import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource } from '../scripts/build-app-ui.mjs';

// Media Toolkit (plan 2026-12-20-redesign-phase-d4-images-media, Task D4-5): 1.0.190's operation rules are cut from
// assets/officekit-media.js at build time, and ui/data/media.js words the Prepare screen as 1.0.190 did.
const source = fs.readFileSync(new URL('../assets/officekit-media.js', import.meta.url), 'utf8');
const MC = vm.runInNewContext(`${mediaCodeSource(source)}\nOfficeKitMediaCode`, {});
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/media.js', import.meta.url), 'utf8'), { window });
const M = window.OfficeKitMedia;
const plain = x => JSON.parse(JSON.stringify(x));
const CAPS = { maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [{ id: 'image-optimize', label: 'Optimize image', available: true, formats: ['jpg', 'png'], inputs: ['jpg', 'png'], task: 'Make a photo smaller', summary: 'Fewer MB.' }, { id: 'image-crop', label: 'Crop image', available: false, formats: ['png'], reason: 'Not here' }] },
  { id: 'video', label: 'Video', operations: [{ id: 'video-mute', label: 'Remove video audio', available: true, formats: ['mov'], inputs: ['mov', 'mp4'], task: 'Remove the sound', summary: 'A silent copy.' }, { id: 'video-speed', label: 'Change video speed', available: true, formats: [] }] },
] };

test('the Media Toolkit rules are cut from 1.0.190 and the build stops by name when they move or change', () => {
  assert.equal(MC.defaults['audio-normalize'].targetLufs, -14);
  assert.deepEqual(plain(MC.taskTiles.pdf.map(t => t.title)), ['Make smaller', 'Make much smaller', 'Fit to a size', 'Fit pages', 'Restore crop']);
  const named = /build-app-ui: the Media Toolkit rules could not be cut out of assets\/officekit-media\.js/;
  assert.throws(() => mediaCodeSource(source.replace('  const FAILURE_REASONS = ', '  const REASONS = ')), named);
  assert.throws(() => mediaCodeSource(source.replace("'image-optimize': { quality: 82,", "'image-optimize': { quality: 80,")), named);
  assert.throws(() => mediaCodeSource(source.replace("input_limit: 'Too large to process here.'", "input_limit: 'Too big.'")), named);
});

test('the tool choice lists only the operations this Mac can run, for the files they take, in plain words', () => {
  const { rows, ops } = M.intakeRows(CAPS);
  assert.deepEqual(plain(rows), [
    ['Images', 1, 30, ['jpg', 'png'], [['media_toolkit', 'Make a photo smaller', 'Fewer MB.']]],
    ['Video', 1, 30, ['mov', 'mp4'], [['media_toolkit', 'Remove the sound', 'A silent copy.']]],
  ]);
  assert.deepEqual(plain(ops), { 'Images|Make a photo smaller': 'image-optimize', 'Video|Remove the sound': 'video-mute' });
  assert.deepEqual(plain(M.intakeRows(null)), { rows: [], ops: {} });
  assert.deepEqual(plain(M.intakeRows({ media: 'x' })), { rows: [], ops: {} });
});

test('kinds, labels and verbs are 1.0.190\'s', () => {
  assert.equal(M.kindOf(MC, 'clip.MOV'), 'video');
  assert.equal(M.kindOf(MC, 'memo.m4a'), 'audio');
  assert.equal(M.kindOf(MC, 'deck.pdf'), 'pdf');
  assert.equal(M.kindOf(MC, 'notes.txt'), null);
  assert.equal(M.runLabel(MC, 0, ['image'], 'image-optimize'), 'Prepare');
  assert.equal(M.runLabel(MC, 2, ['image'], 'image-optimize'), 'Make 2 images smaller');
  assert.equal(M.runLabel(MC, 6, ['image', 'pdf', 'audio'], ['image-optimize', 'pdf-lossless-compress', 'audio-optimize']), 'Make 6 files smaller');
  assert.equal(M.runLabel(MC, 1, ['audio'], 'audio-artwork'), 'Resize artwork of 1 audio file');
  assert.equal(M.runLabel(MC, 3, ['image', 'video'], ['image-optimize', 'video-mute']), 'Prepare 3 files');
  assert.equal(M.runLabel(MC, 1, ['video'], 'video-speed'), 'Prepare 1 video');
  assert.equal(M.resultVerb(MC, 'image-convert', { targetFormat: 'webp' }), 'converted to WEBP');
  assert.equal(M.resultVerb(MC, 'video-hevc-convert', {}), 'converted');
  assert.equal(M.resultVerb(MC, 'video-mute', {}), 'muted');
  assert.equal(M.resultVerb(MC, 'pdf-uncrop', {}), 'prepared');
  assert.equal(M.batchHeadline({ ok: 2, total: 3, noun: 'image', many: 'images', verb: 'compressed' }), '2 of 3 images compressed');
  assert.equal(M.batchHeadline({ ok: 0, total: 1, noun: 'PDF', many: 'PDFs', verb: 'compressed' }), 'No PDFs compressed');
  assert.deepEqual(plain(M.resultNoun(MC, ['a', 'b'], () => 'audio')), ['audio file', 'audio files']);
  assert.deepEqual(plain(M.resultNoun(MC, ['a', 'b'], x => (x === 'a' ? 'image' : 'video'))), ['file', 'files']);
});

test('settings are checked against 1.0.190\'s bounds, and the target size is shown in MB', () => {
  assert.equal(M.toField('targetBytes', 2000000), 2);
  assert.equal(M.fromField('targetBytes', '1.5', 1), 1500000);
  assert.equal(M.fromField('targetBytes', '0', 1), 1);
  assert.equal(M.fromField('quality', '', 1), NaN);
  assert.equal(M.fromField('preserveMetadata', 1, false), true);
  assert.equal(M.problem(MC, 'image-resize', { maxWidth: 1600, maxHeight: 1600 }), '');
  assert.equal(M.problem(MC, 'image-resize', { maxWidth: 0, maxHeight: 1600 }), 'Maximum width (px) must be between 1 and 10000.');
  assert.equal(M.problem(MC, 'video-to-gif', { fps: 15, maxWidth: 8, maxDurationSeconds: 30 }), 'Maximum width (px) must be between 16 and 1920.');
  assert.equal(M.problem(MC, 'image-optimize', { quality: 82.5, preserveMetadata: false }), 'Quality must be a whole number.');
  assert.equal(M.problem(MC, 'audio-normalize', { targetLufs: -14.5 }), '');
  assert.equal(M.problem(MC, 'image-fit-size', { targetBytes: 2097152, targetFormat: 'webp', minQuality: 90, maxQuality: 30 }), 'Minimum quality cannot exceed maximum quality.');
  assert.equal(M.problem(MC, 'image-fit-size', { targetBytes: 34359738369 * 2, targetFormat: 'webp', minQuality: 1, maxQuality: 2 }), 'Target size (MB) must be between 1 byte and 32768.');
  assert.equal(M.problem(MC, 'image-watermark', { text: '  ', opacity: 70, position: 'center' }), 'Enter watermark text of 1 to 256 characters.');
  assert.equal(M.problem(MC, 'image-resize', { maxWidth: NaN, maxHeight: 1 }), 'Maximum width (px) must be between 1 and 10000.');
});

test('help, warnings, result lines and failure reasons say it plainly', () => {
  assert.match(M.helpFor('image-optimize'), /^Hidden details such as the camera/);
  assert.equal(M.helpFor('video-crop'), 'Crop coordinates are in pixels; the rectangle must fit inside each selected file.');
  assert.equal(M.helpFor('audio-convert'), '');
  assert.equal(M.warningFor('pdf-fit-size').strong, true);
  assert.equal(M.warningFor('image-resize'), null);
  assert.equal(M.detailLine({ inputBytes: 2097152, outputBytes: 1048576 }), '2.0 MB → 1.0 MB · 50% smaller');
  assert.equal(M.detailLine({ inputBytes: 100, outputBytes: 100, attributes: { target_met: true } }), '100 bytes → 100 bytes · same size · size target met');
  assert.equal(M.detailLine({ outputBytes: 2048, attributes: { output_lufs: -14.04, target_met: true, true_peak_dbfs: -1 } }), '2.0 KB · -14.0 LUFS · loudness target met · -1.00 dBTP');
  assert.equal(M.detailLine({ inputBytes: 10, outputBytes: 20, attributes: { codec: 'hevc' } }), '10 bytes → 20 bytes · 100% larger · HEVC video · MOV');
  assert.equal(M.failure(MC, { errorCode: 'input_limit', state: 'failed' }), 'Too large to process here.');
  assert.equal(M.failure(MC, { state: 'cancelled' }), 'Cancelled before it finished.');
  assert.equal(M.failure(MC, { errorCode: 'nope', state: 'failed' }), 'This file couldn’t be processed.');
  assert.equal(M.linkProblem(' '), 'Enter a public HTTPS media link.');
  assert.equal(M.linkProblem(`https://a.example/${'x'.repeat(2048)}`), 'Enter an HTTPS media URL up to 2048 characters.');
  assert.equal(M.linkKind('video/mp4'), 'video');
  assert.equal(M.logoProblem({ type: 'image/gif', size: 10 }), 'Choose a PNG, JPEG or WebP logo up to 5 MB.');
  assert.equal(M.logoProblem({ type: 'image/png', size: 5 * 1048576 + 1 }), 'Choose a PNG, JPEG or WebP logo up to 5 MB.');
  assert.equal(M.logoProblem({ type: 'image/png', size: 2048 }), '');
});

test('a file that would only have grown says it stayed as it was', () => {
  const item = { inputBytes: 2000, outputBytes: 2000, attributes: { kept_original: true } };
  assert.equal(M.detailLine(item), '2.0 KB · already as small as it gets');
  assert.equal(M.detailLine({ ...item, outputBytes: 1500 }), '1.5 KB · already as small as it gets, hidden details removed');
  assert.equal(M.batchHeadline({ ok: 1, total: 1, noun: 'image', verb: M.KEPT }), '1 image already as small as it gets');
  assert.equal(M.batchHeadline({ ok: 2, total: 2, noun: 'image', many: 'images', verb: M.KEPT }), '2 images already as small as they get');
});
