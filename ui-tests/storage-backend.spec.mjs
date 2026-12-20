import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Storage analyser against the real local API (plan 2026-12-20-redesign-phase-d5b-storage, D5b-2), on a temp folder the
// test creates and removes. The engine checks one folder only when the shell's folder picker asks for it, so the test
// registers that folder check with the native grant, as the shell does, and the stubbed shell hands it to the page.
// It never scans the home folder: the page's own system check (storage_scan_start) is stood in for by this folder check.
// Nothing is moved: temp files sit outside the home folder, so the engine lists them but offers none (its home boundary);
// the Trash step is covered on the stubbed API in storage-real.spec.mjs, because the engine's Trash is the real ~/.Trash.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const GRANT = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const TOOLS = [rec('storage_analyzer', 'Storage analyser & cleaner', 'Storage & Cleanup'), rec('dup_finder', 'Find duplicate files', 'Storage & Cleanup'),
  rec('similar_images', 'Find similar photos', 'Storage & Cleanup')];

// A small RGB PNG: a plain background with one block, moved by `shift` pixels, so the photos read as near-copies.
function png(shift) {
  const w = 96, h = 72, rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const block = x >= 20 + shift && x < 60 + shift && y >= 16 && y < 56, sun = (x - 78) ** 2 + (y - 18) ** 2 < 100;
      const [r, g, b] = block ? [20, 40, 200] : sun ? [250, 230, 0] : [200, 100, 50];
      row.set([r, g, b], 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type, data) => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
async function folderCheck(request, folder) {
  const r = await request.post(`${API}/api/storage-scans`, { headers: GRANT, data: { folder } });
  expect(r.status()).toBeLessThan(300);
  return r.json();
}
async function start(page, scan) {
  await page.addInitScript(scan => {
    window.__calls = [];
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args ?? null });
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'storage_scan_start') return scan;
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, scan);
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const open = async (page, id) => {
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().dispatchEvent('click');
  await expect(page.locator('#v-tool')).toBeVisible();
};

test('a storage check of a temp folder finds the duplicates and similar photos, keeps one of each, and offers none outside the home folder', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-storage-')));
  try {
    const blob = randomBytes(1200 * 1024);
    await mkdir(join(dir, 'a')); await mkdir(join(dir, 'b')); await mkdir(join(dir, 'photos'));
    await writeFile(join(dir, 'a', 'movie.bin'), blob); await writeFile(join(dir, 'b', 'movie.bin'), blob);
    for (const i of [0, 1, 2]) await writeFile(join(dir, 'photos', `photo${i}.png`), png(i * 2));
    const problems = await start(page, await folderCheck(request, dir));
    await open(page, 'dup_finder');
    const v = page.locator('#v-tool');
    await expect(v.locator('#storage-meta')).toContainText(/Checked officekit-storage-\w+/, { timeout: 30000 });
    await expect(v.locator('#storage-sec-yours')).toBeVisible();
    // Duplicates: both copies listed, one kept, the other changed or outside the home folder, so never offered.
    const dup = v.locator('#storage-group-duplicates + .xp');
    await expect(dup).toContainText('1 set');
    await expect(dup.locator('.chip-ok')).toHaveCount(1);
    await expect(dup.locator('.mf-unit .mono')).toHaveCount(2);
    await expect(v.locator('#storage-group-duplicates')).not.toHaveAttribute('role', 'checkbox');
    await expect(page.locator('#b-act')).toBeDisabled();
    // Similar photos: the three near-copies form one set with its sharpest kept.
    await v.locator('#storage-review-similar').click();
    const sim = v.locator('#storage-group-similar + .xp');
    await expect(sim).toContainText('Set 1 of 1 · 3 photos');
    await expect(sim.locator('[aria-label*="best, kept"]')).toHaveCount(1);
    // The Space map is the temp folder's own tree.
    await v.locator('#storage-mode-map').click();
    await expect(v.locator('.mf-crumbs')).toContainText('officekit-storage-');
    await expect(v.locator('#storage-map [data-stoblk]').first()).toBeVisible();
    // Nothing was moved or removed, and no cleanup was asked for.
    const calls = await page.evaluate(() => window.__calls.map(c => c.command));
    expect(calls.filter(c => ['storage_cleanup_apply', 'storage_trash_empty', 'storage_scan_folder'].includes(c))).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual(['a', 'b', 'photos']);
    expect((await readdir(join(dir, 'photos'))).length).toBe(3);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
