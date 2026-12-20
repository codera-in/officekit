import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Media Toolkit against the real local media service (plan 2026-12-20-redesign-phase-d4-images-media, Task D4-6):
// a one-second tone and a one-second clip made with ffmpeg here are prepared in one mixed batch (normalize loudness,
// remove the clip's audio) and both copies are saved through the native save panel.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const GRANT = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(existsSync);
const ffmpeg = args => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

test.skip(!FFMPEG, 'ffmpeg is needed to make the test media');
test.setTimeout(120_000);

test('a tone and a clip are normalized and muted in one batch, and both copies are saved', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-media-')));
  try {
    const src = join(dir, 'in');
    execFileSync('mkdir', [src]);
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', '-b:a', '64k', join(src, 'tone.m4a')]);
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-t', '1', '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', join(src, 'clip.mov')]);
    const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [src], access: 'read' } });
    expect(r.status()).toBe(201);
    const selection = (await r.json()).id;
    await page.addInitScript(id => {
      window.__calls = [];
      window.__TAURI__ = {
        core: { invoke: async (cmd, args) => {
          window.__calls.push({ command: cmd, args: args ?? null });
          if (cmd === 'license_state') return 'active';
          if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
          if (cmd === 'file_selection_open') return { id, displayNames: [], access: 'read' };
          if (cmd === 'file_intake_pending') return [];
          if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
          return null;
        } },
        event: { listen: async () => () => {} },
      };
    }, selection);
    await serveCatalogue(page, { tools: [rec('media_toolkit', 'Media Toolkit', 'Video & audio')] });
    const problems = await openApp(page);
    await page.locator('.ni[data-nav="tools"]').click();
    await page.locator('#v-tools .tl[data-tool="media_toolkit"]').first().click();
    await page.locator('#v-tool [data-fi="choose"]').click();
    await expect(page.locator('#v-tool .mt-sum')).toContainText('2 files');
    await page.locator('#v-tool [data-fi="kind"][data-k="video"]').click();
    await page.locator('#v-tool .mt-tile[data-t="video-mute"]').click();
    await page.locator('#v-tool [data-fi="kind"][data-k="audio"]').click();
    await page.locator('#v-tool .mt-tile[data-t="audio-normalize"]').click();
    await expect(page.locator('#b-act')).toHaveText(/Prepare 2 files/);
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('2 files', { timeout: 90_000 });
    await expect(page.locator('#status')).toContainText('Results are ready.');
    await expect(page.locator('#v-tool .mt-done')).toContainText('LUFS');
    await page.locator('#b-act').click();
    await expect.poll(async () => (await page.evaluate(() => window.__calls.filter(c => c.command === 'result_save').length)), { timeout: 15_000 }).toBe(2);
    const saved = await page.evaluate(() => window.__calls.filter(c => c.command === 'result_save').map(c => ({ name: c.args.suggestedName, bytes: atob(c.args.base64Data).length })));
    expect(saved.map(s => s.name).sort()).toEqual([expect.stringMatching(/^clip.*\.mov$/), expect.stringMatching(/^tone.*\.m4a$/)]);
    for (const s of saved) expect(s.bytes).toBeGreaterThan(100);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
