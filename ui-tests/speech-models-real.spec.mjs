import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// The three speech models of 2026-12-25 (Parakeet Unified, SenseVoice, Nemotron 3.5) in the window, on a stubbed shell:
// Settings › Dictation and first-run setup list them, choosing one sends its id through 1.0.190's commands, the Spoken
// language row offers what the shell takes for that model, and the two slow loads are said where a model being prepared
// is shown. Owner decisions: docs/APPROVED-DICTATION-MODEL-CATALOG.md. The lists themselves are held against the Rust
// source in tests/app-speech-models.test.mjs.
const granted = { permission: 'granted', message: 'Allowed', input_available: true };
const DESK = { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: { 'launcher.open': { keyCode: 49, modifierMask: 8 }, 'clipboard.history': { keyCode: 9, modifierMask: 10 } } };
const NATIVE = {
  app_settings_status: 'fn:(a,w)=>w.__app || (w.__app = { setupDone: true, setupVersion: 1, setupCompletedAt: "2026-11-03", modelId: "whisper_small" })',
  app_settings_save: 'fn:(a,w)=>(w.__app = { ...w.__app, ...a.update })',
  dictation_model_status: 'fn:(a,w)=>({ model_id: w.__model || "whisper_small", state: w.__prep ? "preparing" : w.__state || "installed", message: w.__prep ? "Downloading or preparing the model locally. This may take a few minutes." : "", progress: w.__prep ? { fraction: 1, bytes_downloaded: 240000000, bytes_total: 240000000 } : null })',
  dictation_model_select: 'fn:(a,w)=>{ w.__model = a.modelId; return { model_id: a.modelId, state: w.__state || "installed", message: "" }; }',
  dictation_prepare_model: 'fn:(a,w)=>{ w.__prep = true; return new Promise(() => {}); }',
  dictation_model_inventory: [],
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted,
  dictation_screen_recording_permission: { permission: 'denied' }, calendar_permission_status: { permission: 'undetermined' },
  dictation_hotkey_status: { key: 'right_option', state: 'disabled', custom_binding: null },
  dictation_set_spoken_language: 'fn:a=>(a.language === "auto" ? null : a.language)',
  global_desktop_status: { settings: DESK },
  speech_coach_status: { settings: { enabled: false, paused: false, context: 'dictation', focus: 'pace', targetPaceMin: 120, targetPaceMax: 170, placement: 'top_center', overlayVisible: true } },
  raw_audio_status: { count: 0, bytes: 0 },
};
const MODELS = [
  ['parakeet_unified_en', 'Parakeet Unified', 'Parakeet Unified · 709 MB','English.', 'About 709 MB on disk after setup, including a 100 MB dictionary model · Apple Silicon. Model: NVIDIA Parakeet Unified English 0.6B, converted to Core ML by FluidInference. Licensed by NVIDIA Corporation under the NVIDIA Open Model License (nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license). Quality varies'],
  ['sensevoice_small', 'SenseVoice', 'SenseVoice · 240 MB', 'Mandarin, Cantonese, English, Japanese and Korean.', 'Model: SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group (huggingface.co/FunAudioLLM/SenseVoiceSmall), converted to Core ML by FluidInference. License: FunASR Model Open Source License Agreement v1.1. Quality varies'],
  ['nemotron_3_5_asr', 'Nemotron 3.5', 'Nemotron 3.5 · 665 MB', '28 languages.', 'Model: Nemotron 3.5 ASR Streaming 0.6b by NVIDIA Corporation, converted to Core ML by FluidInference. License: OpenMDW-1.1 (openmdw.ai/license/1-1). Quality varies'],
];
const SENSEVOICE_WAIT = 'The first time, macOS prepares this model. It can take about three minutes, and can happen again after a macOS update.';
const NEMOTRON_WAIT = 'After OfficeKit starts, the first dictation waits about 25 seconds while this model loads.';
const NEMOTRON_LANGUAGES = ['auto', 'en', 'es', 'fr', 'it', 'pt', 'nl', 'de', 'tr', 'ru', 'ar', 'hi', 'ja', 'ko', 'vi', 'uk', 'pl', 'sv', 'cs', 'nb', 'da', 'bg', 'fi', 'hr', 'sk', 'zh', 'hu', 'ro', 'et'];
const values = select => select.locator('option').evaluateAll(list => list.map(o => o.value));
// Every control of a pane or dialog ends inside it: nothing is cut off or pushed out sideways.
const inside = (page, outer, inner) => page.evaluate(([outer, inner]) => {
  const box = document.querySelector(outer).getBoundingClientRect();
  return [...document.querySelectorAll(inner)].every(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1; });
}, [outer, inner]);

test('Settings lists the three new models after the shell\'s order, and choosing one sends its id and saves it', async ({ page }) => {
  const problems = await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const p = pane(page), model = p.locator('[data-sk="dict.model"]');
  await expect(model).toHaveValue('whisper_small');
  expect(await values(model)).toEqual(['parakeet_v3', 'parakeet_v2', 'parakeet_unified_en', 'qwen3_asr', 'sensevoice_small', 'nemotron_3_5_asr', 'tinyasr', 'whisper_base', 'whisper_small', 'whisper_medium', 'whisper_large_v3', 'whisper_large_v3_turbo']);
  // No model is marked Recommended here (Parakeet v3 is the one recommended model, in setup); the rows that were there read as before.
  expect(await model.locator('option').evaluateAll(list => list.map(o => o.textContent).filter(t => /Recommended/.test(t)))).toEqual([]);
  await expect(model.locator('option[value="parakeet_v3"]')).toHaveText('Parakeet v3 · 560 MB');
  for (const [id, label, option, languages, credit] of MODELS) {
    await expect(model.locator(`option[value="${id}"]`)).toHaveText(option);
    await model.selectOption(id);
    await expect(p).toContainText(`Switched to ${label}.`);
    await expect(model).toHaveValue(id);
    // The languages, with no sentence after them; the size and the credit under the model.
    await expect(p.locator('.srow', { has: page.locator('[data-sk="dict.model"]') }).locator('.t span')).toHaveText(languages);
    await expect(p).toContainText(credit);
    await expect(p).toContainText('Downloaded');
    expect((await calls(page, 'dictation_model_select')).at(-1)).toEqual({ modelId: id });
    expect((await calls(page, 'app_settings_save')).at(-1)).toEqual({ update: { modelId: id } });
    expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.model'))).toBe(id);
    expect(await noHorizontalOverflow(page)).toBe(true);
    expect(await inside(page, '#v-settings .settings > div:last-child', '#v-settings [data-sk="dict.model"], #v-settings [data-sk="dict.lang"], #v-settings .snote')).toBe(true);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  }
  expect(await calls(page, 'dictation_prepare_model')).toEqual([]); // a model that is on this Mac is not loaded early
  expect(problems).toEqual([]);
});

test('the Spoken language row offers each model its own languages, keeps one the new model takes and never sends one it does not', async ({ page }) => {
  const problems = await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const p = pane(page), model = p.locator('[data-sk="dict.model"]'), lang = p.locator('[data-sk="dict.lang"]');
  const sent = () => calls(page, 'dictation_set_spoken_language');
  await expect(p).toContainText('Whisper, SenseVoice and Nemotron use it as a hint; the other models detect it');
  // Whisper Small: Japanese.
  await expect(lang).toBeEnabled();
  await lang.selectOption('ja');
  await expect.poll(async () => (await sent()).at(-1)).toEqual({ language: 'ja' });
  // SenseVoice takes Japanese: it stays, and is told to the new model.
  await model.selectOption('sensevoice_small');
  await expect(p).toContainText('Switched to SenseVoice.');
  await expect(lang).toBeEnabled();
  await expect(lang).toHaveValue('ja');
  expect(await values(lang)).toEqual(['auto', 'zh', 'yue', 'en', 'ja', 'ko']);
  expect(await lang.locator('option').allTextContents()).toEqual(['Auto-detect', 'Mandarin', 'Cantonese', 'English', 'Japanese', 'Korean']);
  expect((await sent()).at(-1)).toEqual({ language: 'ja' });
  await lang.selectOption('yue');
  await expect.poll(async () => (await sent()).at(-1)).toEqual({ language: 'yue' });
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.language'))).toBe('yue');
  // Nemotron does not take Cantonese: Auto-detect shows, and Cantonese is not sent again.
  const before = (await sent()).filter(a => a.language === 'yue').length;
  await model.selectOption('nemotron_3_5_asr');
  await expect(p).toContainText('Switched to Nemotron 3.5.');
  await expect(lang).toBeEnabled();
  await expect(lang).toHaveValue('auto');
  expect((await sent()).filter(a => a.language === 'yue')).toHaveLength(before);
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.language'))).toBe('auto');
  expect(await values(lang)).toEqual(NEMOTRON_LANGUAGES);
  await expect(lang.locator('option[value="nb"]')).toHaveText('Norwegian Bokmål');
  await lang.selectOption('nb');
  await expect.poll(async () => (await sent()).at(-1)).toEqual({ language: 'nb' });
  // Parakeet Unified takes none: the row is off on Auto-detect, and Norwegian is not sent to it.
  const norwegian = (await sent()).filter(a => a.language === 'nb').length;
  await model.selectOption('parakeet_unified_en');
  await expect(p).toContainText('Switched to Parakeet Unified.');
  await expect(lang).toBeDisabled();
  await expect(lang).toHaveValue('auto');
  expect((await sent()).filter(a => a.language === 'nb')).toHaveLength(norwegian);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Settings says the slow load of SenseVoice and Nemotron while the model is prepared and under the model afterwards', async ({ page }) => {
  const problems = await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const p = pane(page), model = p.locator('[data-sk="dict.model"]');
  for (const [id, label, wait] of [['sensevoice_small', 'SenseVoice', SENSEVOICE_WAIT], ['nemotron_3_5_asr', 'Nemotron 3.5', NEMOTRON_WAIT]]) {
    await page.evaluate(() => { window.__prep = false; window.__state = 'installed'; });
    await model.selectOption(id);
    await expect(p).toContainText(`Switched to ${label}.`);
    await expect(p.locator('.snote', { hasText: 'Quality varies' })).toContainText(`Apple Silicon. ${wait} Model: `);
    expect(await noHorizontalOverflow(page)).toBe(true);
  }
  // Not on this Mac: choosing it starts the download, and the status line under the bar says why it can take long.
  await page.evaluate(() => { window.__state = 'not_installed'; });
  await model.selectOption('sensevoice_small');
  await expect.poll(() => calls(page, 'dictation_prepare_model')).toHaveLength(1);
  await expect(p.locator('.snote[role="status"]:not(.sk-status)')).toHaveText(`Downloading… 100% · 240 of 240 MB It keeps going if you leave this page. ${SENSEVOICE_WAIT}`);
  await expect(p.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '100');
  expect(await p.locator('.snote').evaluateAll((list, wait) => list.filter(e => e.textContent.includes(wait)).length, SENSEVOICE_WAIT)).toBe(1);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

// TinyASR (approved mock tinyasr-model, 2026-12-30). The stubbed shell has each pack on this Mac once it was prepared;
// window.__cut makes a download fail, and window.__hold keeps one running.
const TINY = { ...NATIVE,
  dictation_model_status: `fn:(a,w)=>{ w.__packs = w.__packs || []; const pack = { ta: 'tamil', te: 'tamil', hi: 'hindi' }[w.__lang];
    const state = w.__model !== 'tinyasr' ? 'installed' : w.__prep ? 'preparing' : w.__failed ? 'failed' : pack && w.__packs.includes(pack) ? 'ready' : 'not_installed';
    return { model_id: w.__model || 'whisper_small', model: 'x', state, message: '', progress: w.__prep ? { fraction: 0.5, bytes_downloaded: 19000000, bytes_total: 39000000 } : null }; }`,
  dictation_model_select: 'fn:(a,w)=>{ w.__model = a.modelId; w.__lang = null; return { model_id: a.modelId, state: "not_installed", message: "" }; }',
  dictation_set_spoken_language: 'fn:(a,w)=>{ w.__failed = false; w.__lang = a.language === "auto" ? null : a.language; return w.__lang; }',
  dictation_prepare_model: `fn:(a,w)=>{ w.__failed = false; if (w.__hold) { w.__prep = true; return new Promise(() => {}); } if (w.__cut) { w.__failed = true; throw new Error('The model download did not finish'); }
    w.__packs = [...(w.__packs || []), { ta: 'tamil', te: 'tamil', hi: 'hindi' }[w.__lang]]; return { model_id: 'tinyasr', state: 'ready', message: '' }; }`,
  dictation_model_inventory: `fn:(a,w)=>[['tamil', 'tinyasr:ta-te-kn-ml', 'TinyASR · Tamil, Telugu, Kannada, Malayalam', 38749394], ['hindi', 'tinyasr:hi-mr-ur', 'TinyASR · Hindi, Marathi, Urdu', 31845599]]
    .map(([pack, model_id, model, size]) => ({ model_id, model, state: (w.__packs || []).includes(pack) ? 'installed' : 'not_installed', size_bytes: (w.__packs || []).includes(pack) ? size : 0, removable: true, also_removes_bytes: 0 }))`,
};
const groups = select => select.locator('optgroup').evaluateAll(list => list.map(g => [g.label, [...g.querySelectorAll('option')].map(o => o.textContent)]));

test('TinyASR: nothing downloads until a language is chosen, one pack serves its languages, and downloaded ones come first', async ({ page }) => {
  const problems = await startSettings(page, { native: TINY });
  await openSettings(page, 'dictation');
  const p = pane(page), model = p.locator('[data-sk="dict.model"]'), lang = p.locator('[data-sk="dict.lang"]'), prepared = () => calls(page, 'dictation_prepare_model');
  const sound = async () => {
    expect(await noHorizontalOverflow(page)).toBe(true);
    expect(await inside(page, '#v-settings .settings > div:last-child', '#v-settings [data-sk="dict.model"], #v-settings [data-sk="dict.lang"], #v-settings .snote')).toBe(true);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  };
  await expect(model.locator('option[value="tinyasr"]')).toHaveText('TinyASR · from 30 MB');
  await model.selectOption('tinyasr');
  await expect(p).toContainText('Choose your spoken language above');
  await expect(p).toContainText('Only that language’s pack is downloaded, 30 to 40 MB.');
  await expect(p).toContainText('Choose the language you speak. TinyASR listens for one at a time.');
  await expect(lang.locator('option')).toHaveCount(79);
  await expect(lang.locator('option').first()).toHaveText('Choose a language');
  expect(await groups(lang)).toEqual([]);
  expect(await prepared()).toEqual([]);
  await sound();

  await lang.selectOption('ta');
  await expect(p).toContainText('TinyASR listens for this one language only.');
  await expect.poll(async () => (await groups(lang))[0]).toEqual(['Downloaded', ['Kannada', 'Malayalam', 'Tamil', 'Telugu']]);
  await expect(lang).toHaveValue('ta');
  await expect(p).toContainText('39 MB model download for Tamil, Telugu, Kannada and Malayalam. Model: TinyASR by dkaraush (github.com/dkaraush/tinyasr). License: Apache License 2.0. Quality varies');
  await expect(p.locator('.pitem').filter({ hasText: 'TinyASR · Tamil, Telugu, Kannada, Malayalam' })).toContainText('In use');
  expect(await prepared()).toHaveLength(1);
  await sound();

  // Telugu is in the pack that is here; Hindi is another one, and its download fails first.
  await lang.selectOption('te');
  await expect.poll(async () => (await calls(page, 'dictation_set_spoken_language')).at(-1)).toEqual({ language: 'te' });
  expect(await prepared()).toHaveLength(1);
  await page.evaluate(() => { window.__cut = true; });
  await lang.selectOption('hi');
  await expect(p).toContainText('32 MB model download for Hindi, Marathi and Urdu');
  await expect(p.locator('[data-sk="dict.download"]')).toBeVisible();
  await expect(lang).toHaveValue('hi');
  await sound();
  await page.evaluate(() => { window.__cut = false; window.__hold = true; });
  await p.locator('[data-sk="dict.download"]').click();
  await expect(p.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '50');
  await expect(lang).toBeDisabled();
  await expect(model).toBeDisabled();
  await sound();
  expect(problems).toEqual([]);
});

// First-run setup: one test per model, because a started download locks the list.
const dialog = page => page.locator('#setup.on');
async function setupModels(page) {
  const native = { ...NATIVE, app_settings_status: 'fn:(a,w)=>w.__app || (w.__app = { setupDone: false, setupVersion: 1 })',
    dictation_model_status: 'fn:(a,w)=>({ model_id: w.__model || "parakeet_v3", state: w.__prep ? "preparing" : "not_installed", message: "", progress: w.__prep ? { fraction: 0.5, bytes_downloaded: 120000000, bytes_total: 240000000 } : null })',
    dictation_model_select: 'fn:(a,w)=>{ w.__model = a.modelId; return { model_id: a.modelId, state: "not_installed", message: "" }; }' };
  const problems = await startSettings(page, { native });
  await page.goto('/?setup=auto');
  await expect(dialog(page).locator('#pg-st')).toHaveText('What OfficeKit needs, and why');
  await dialog(page).locator('button[data-pgs="2"]').click();
  await dialog(page).locator('button[data-pgs="3"]').click();
  await expect(dialog(page).locator('#pg-st')).toHaveText('Download a speech model');
  return problems;
}

test('first-run setup lists the three new models, fits its dialog, and still recommends and preselects Parakeet v3', async ({ page }) => {
  const problems = await setupModels(page);
  const rows = dialog(page).locator('[data-pgmodel]');
  expect(await rows.evaluateAll(list => list.map(e => e.dataset.pgmodel))).toEqual(['parakeet_v3', 'parakeet_v2', 'parakeet_unified_en', 'qwen3_asr', 'sensevoice_small', 'nemotron_3_5_asr', 'whisper_base', 'whisper_small', 'whisper_medium', 'whisper_large_v3', 'whisper_large_v3_turbo']);
  const row = id => dialog(page).locator(`[data-pgmodel="${id}"]`);
  await expect(row('parakeet_unified_en').locator('.t b')).toHaveText('Parakeet Unified · 709 MB');
  await expect(row('parakeet_unified_en').locator('.t span')).toHaveText('English');
  await expect(row('sensevoice_small').locator('.t b')).toHaveText('SenseVoice · 240 MB');
  await expect(row('sensevoice_small').locator('.t span')).toHaveText('Chinese, Japanese, Korean');
  await expect(row('nemotron_3_5_asr').locator('.t b')).toHaveText('Nemotron 3.5 · 665 MB');
  await expect(row('nemotron_3_5_asr').locator('.t span')).toHaveText('Multilingual');
  // Unchanged: Parakeet v3 is the row setup opens on and the one it calls Recommended.
  await expect(row('parakeet_v3')).toHaveAttribute('aria-checked', 'true');
  expect(await rows.evaluateAll(list => list.filter(e => /Recommended/.test(e.textContent)).map(e => e.dataset.pgmodel))).toEqual(['parakeet_v3']);
  // Eleven rows instead of eight: every row and the footer stay inside the dialog, and the dialog inside the window
  // (asked again until the dialog has finished growing to the step).
  const fit = () => page.evaluate(() => {
    const card = document.querySelector('#setup.on');
    const box = card.getBoundingClientRect(), all = [...document.querySelectorAll('#setup.on [data-pgmodel], #setup.on [data-pgs]')].map(e => e.getBoundingClientRect());
    return { inWindow: box.top >= 0 && box.bottom <= window.innerHeight + 1 && box.left >= 0 && box.right <= window.innerWidth + 1,
      inCard: all.every(r => r.height > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1),
      clipped: [...document.querySelectorAll('#setup.on [data-pgmodel] .t > *')].filter(e => e.scrollWidth > e.clientWidth + 1).length,
      scrolls: (b => b.scrollHeight > b.clientHeight + 1)(document.querySelector('#setup.on .body')) };
  });
  await expect.poll(fit).toEqual({ inWindow: true, inCard: true, clipped: 0, scrolls: false });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

for (const [id, label] of MODELS) {
  test(`first-run setup downloads ${label} when it is the row chosen`, async ({ page }) => {
    const problems = await setupModels(page);
    await dialog(page).locator(`[data-pgmodel="${id}"]`).click();
    await expect(dialog(page).locator(`[data-pgmodel="${id}"]`)).toHaveAttribute('aria-checked', 'true');
    await dialog(page).locator('button[data-pgs="dl"]').click();
    await expect.poll(() => calls(page, 'dictation_prepare_model')).toHaveLength(1);
    expect(await calls(page, 'dictation_model_select')).toEqual([{ modelId: id }]);
    expect(await calls(page, 'app_settings_save')).toContainEqual({ update: { modelId: id } });
    const said = dialog(page).locator('p[data-pgm="t"]');
    await expect(said).toContainText('Downloading… 50%');
    await expect(said).toContainText('It keeps going if you close setup.');
    if (id === 'sensevoice_small') await expect(said).toContainText(SENSEVOICE_WAIT);
    else if (id === 'nemotron_3_5_asr') await expect(said).toContainText(NEMOTRON_WAIT);
    else await expect(said).not.toContainText(/macOS prepares this model|while this model loads/);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
    expect(problems).toEqual([]);
  });
}
