import { expect } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The stubbed shell the audio specs share: recording, permissions, the speech model and transcription are native commands.
// window.__fn[command] answers one command for a test, window.__fail[command] makes it fail, `fire` sends a shell event.
const TOOLS = [rec('voice_transcription', 'Voice Transcription', 'Audio & Dictation'), rec('meeting_notes', 'Meeting Notes', 'Audio & Dictation'),
  rec('speech_coach', 'Speech Coach', 'Audio & Dictation'), rec('loan_emi', 'Loan EMI', 'Calculators')];
export const READY = { model: { state: 'ready', model: 'Parakeet v3' }, mic: { permission: 'granted', input_available: true }, acc: { permission: 'granted' }, screen: { permission: 'granted' } };
export const session = (over = {}) => ({ id: 's1', context: 'casual', focus: 'pace', startedAt: '2026-12-19T10:00:00Z', durationSeconds: 120, speechSeconds: 90, recognizedWords: 200, paceWpm: 140, fillerWords: 4, ...over });

export async function start(page, { lic = 'active', native = READY, notes = [], file = null, history = null, saved = null, storage = {}, interrupted = [], realNotes = false } = {}) {
  await page.addInitScript(([lic, native, notes, file, history, saved, storage, interrupted]) => {
    for (const [k, value] of Object.entries(storage)) localStorage.setItem(k, value);
    if (history) localStorage.setItem('officekit.dictation.history.v1', JSON.stringify(history));
    if (saved) localStorage.setItem('officekit.records.v1', JSON.stringify(saved));
    Object.assign(window, { __lic: lic, __calls: [], __native: native, __listeners: {}, __fail: {}, __notes: notes, __file: file, __emits: [], __interrupted: interrupted, __fn: {} });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return window.__fn[cmd] ? window.__fn[cmd]() : [];
      if (window.__lic !== 'active' && !['officekit_quit', 'app_version'].includes(cmd)) throw 'license_required';
      if (window.__fail[cmd]) throw window.__fail[cmd];
      if (window.__fn[cmd]) return window.__fn[cmd](args);
      const N = window.__native;
      if (cmd === 'dictation_meeting_interrupted') return window.__interrupted;
      if (cmd === 'dictation_transcription_stop') return true;
      if (cmd === 'dictation_model_status') return N.model;
      if (cmd === 'dictation_microphone_permission') return N.mic;
      if (cmd === 'dictation_accessibility_permission') return N.acc;
      if (cmd === 'dictation_screen_recording_permission') return N.screen;
      if (cmd === 'dictation_hotkey_status') return { state: 'disabled' };
      if (cmd === 'dictation_prepare_model') { window.__native = { ...N, model: { state: 'ready', model: 'Parakeet v3' } }; return null; }
      if (cmd === 'dictation_request_microphone_permission') { window.__native = { ...N, mic: { permission: 'granted', input_available: true } }; return null; }
      if (cmd === 'dictation_transcribe_audio_file') { if (typeof window.__file === 'string') throw window.__file; return window.__file; }
      if (cmd === 'speech_coach_status') return { state: 'listening', settings: { enabled: true, paused: false, context: 'casual', focus: 'pace', targetPaceMin: 110, targetPaceMax: 160 } };
      if (cmd === 'speech_coach_notes') return window.__notes;
      if (cmd === 'speech_coach_rules') return [];
      if (cmd === 'speech_coach_set_pattern_useful') { window.__notes = window.__notes.map(n => ({ ...n, usefulPatterns: args.useful ? [args.patternId] : [] })); return null; }
      if (cmd === 'quick_controls_status') return { listenIn: false };
      if (cmd === 'quick_controls_set_tool') return { listenIn: args.enabled };
      if (cmd === 'ergonomics_get_state') return { calendar: { status: 'disabled' } };
      return null;
    };
    const listen = async (n, fn) => { (window.__listeners[n] = window.__listeners[n] || []).push(fn); return () => {}; };
    window.__TAURI__ = { core: { invoke }, event: { listen, emit: async n => { window.__emits.push(n); } } };
  }, [lic, native, notes, file, history, saved, storage, interrupted]);
  await serveCatalogue(page, { tools: TOOLS });
  const formats = [], posts = [];
  if (!realNotes) await page.route('**/api/dictate/format-notes', async route => {
    const body = route.request().postDataJSON(); formats.push(body.transcript); posts.push(body);
    if (body.transcript.includes('FAIL')) return route.fulfill({ status: 500, json: { detail: 'Error processing notes' } });
    return route.fulfill({ json: { markdown: `# Meeting notes\n\n## Decisions\n- ${body.transcript.slice(0, 20)}` } });
  });
  const problems = await openApp(page);
  return { problems, formats, posts };
}
const IDS = { 'Voice Transcription': 'voice_transcription', 'Meeting Notes': 'meeting_notes', 'Speech Coach': 'speech_coach' };
export async function open(page, name) {
  await goTool(page, IDS[name]);
  await expect(page.locator('#v-tool')).toBeVisible();
}
export const fire = (page, name, payload) => page.evaluate(([n, p]) => Promise.all((window.__listeners[n] || []).map(fn => fn({ payload: p }))), [name, payload]);
export const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
export const v = page => page.locator('#v-tool');
export const bar = page => page.locator('#abar');
// Start and Stop are one round button in the card (owner, 2026-12-20); the bar never carries either.
export const record = page => v(page).getByRole('button', { name: /^Start (the meeting )?recording$/ }).click();
export const stopRec = page => v(page).getByRole('button', { name: 'Stop recording' }).click();
export const SAMPLE = /Prototype:|Q3 planning|Priya|Kickoff/;
