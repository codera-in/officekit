import { goTool } from './go-tool.mjs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// File utilities against the real local API (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-3). Every
// test works only inside a temp folder it creates and removes: Rename previews then renames and undoes, ZIP & archives
// makes a ZIP then extracts it, and Find files lists an empty file. The native chooser and save panel are stood in for
// by selections and output grants registered with the test's native grant, as the shell does.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const GRANT = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const TOOLS = [rec('batch_rename', 'Rename files', 'File Utilities'), rec('zip_create', 'Create ZIP', 'File Utilities'), rec('zip_extract', 'Extract ZIP', 'File Utilities'),
  rec('empty_file_finder', 'Empty file finder', 'File Utilities')];

async function select(request, paths, access = 'read') {
  const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths, access } });
  expect(r.status()).toBe(201);
  return r.json();
}
async function outputGrant(request, path, kind, jobKind) {
  const r = await request.post(`${API}/api/file-output-grants`, { headers: GRANT, data: { path, kind, jobKind, overwrite: false } });
  expect(r.status()).toBe(201);
  return r.json();
}
async function start(page) {
  await page.addInitScript(() => {
    Object.assign(window, { __calls: [], __sel: [], __out: [] });
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args ?? null });
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'file_selection_open') return window.__sel.shift() || null;
        if (cmd === 'file_output_choose') return window.__out.shift() || null;
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  });
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const queue = (page, key, value) => page.evaluate(([k, v]) => window[k].push(v), [key, value]);
const tempDir = async prefix => realpath(await mkdtemp(join(tmpdir(), prefix)));

test('Rename files previews, renames the originals in their temp folder, and Undo puts the names back', async ({ page, request }) => {
  const dir = await tempDir('officekit-rename-');
  try {
    for (const n of ['b.txt', 'a.txt']) await writeFile(join(dir, n), n);
    await start(page);
    await queue(page, '__sel', await select(request, [join(dir, 'a.txt'), join(dir, 'b.txt')], 'read-write'));
    await open(page, 'batch_rename');
    const v = page.locator('#v-tool');
    await v.locator('[data-mfseg="mode"][data-v="Number"]').click();
    await v.locator('[data-mfpick="files"]').click();
    await expect(v.locator('#ft-rename-preview tbody tr')).toHaveCount(2);
    await expect(v.locator('#ft-rename-preview')).toContainText('001.txt');
    await expect(page.locator('#status')).toContainText('2 files · no clashes');
    expect((await readdir(dir)).sort()).toEqual(['a.txt', 'b.txt']);
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('Renamed 2 files.');
    expect((await readdir(dir)).sort()).toEqual(['001.txt', '002.txt']);
    await page.locator('#status [data-mfundo]').click();
    await expect(page.locator('#status')).toContainText('Undone: 2 files have their old names back.');
    expect((await readdir(dir)).sort()).toEqual(['a.txt', 'b.txt']);
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('a.txt');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ZIP & archives makes a ZIP of two temp files, then extracts it into a new temp folder', async ({ page, request }) => {
  const dir = await tempDir('officekit-zip-');
  try {
    await mkdir(join(dir, 'in'));
    await writeFile(join(dir, 'in', 'one.txt'), 'first');
    await writeFile(join(dir, 'in', 'two.txt'), 'second');
    await start(page);
    await queue(page, '__sel', await select(request, [join(dir, 'in', 'one.txt'), join(dir, 'in', 'two.txt')]));
    await queue(page, '__out', await outputGrant(request, join(dir, 'bundle.zip'), 'file', 'archive-create'));
    await open(page, 'zip_create');
    const v = page.locator('#v-tool');
    await v.locator('[data-mfpick="files"]').click();
    await expect(v.locator('#ft-zip-name')).toHaveValue('archive');
    await expect(v).toContainText('2 files');
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText(/Saved bundle\.zip · .*Originals unchanged\./);
    expect((await readdir(dir)).sort()).toEqual(['bundle.zip', 'in']);

    await queue(page, '__sel', await select(request, [join(dir, 'bundle.zip')]));
    await queue(page, '__out', await outputGrant(request, join(dir, 'out'), 'directory', 'archive-extract'));
    await open(page, 'zip_extract');
    await v.locator('[data-mfpick="files"]').click();
    await expect(v).toContainText('bundle.zip · 2 entries · ZIP');
    await expect(page.locator('#b-act')).toHaveText(/Extract 2 files/);
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('The archive wasn’t changed.');
    const out = await readdir(join(dir, 'out'), { recursive: true });
    expect(out.filter(n => n.endsWith('.txt')).map(n => n.split('/').pop()).sort()).toEqual(['one.txt', 'two.txt']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Find files searches only the temp folder it is given and lists its empty file', async ({ page, request }) => {
  const dir = await tempDir('officekit-find-');
  try {
    await mkdir(join(dir, 'root', 'empty-folder'), { recursive: true });
    await writeFile(join(dir, 'root', 'empty.log'), '');
    await writeFile(join(dir, 'root', 'full.txt'), 'content');
    await start(page);
    await queue(page, '__sel', await select(request, [join(dir, 'root')]));
    await open(page, 'empty_file_finder');
    const v = page.locator('#v-tool');
    await v.locator('[data-mfpick="folder"]').click();
    await expect(v.locator('[data-mfchip="empty-files"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(v.locator('[data-count="empty-files"]')).toHaveText('1');
    await expect(v.locator('tbody')).toContainText('empty.log');
    await expect(v.locator('[data-count="empty-folders"]')).toHaveText('1');
    await expect(page.locator('#status')).toContainText('Only a list. Nothing is moved or deleted.');
    expect((await readdir(join(dir, 'root'))).sort()).toEqual(['empty-folder', 'empty.log', 'full.txt']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const LEASE = 'Harbour Lettings lease agreement\nThis residential lease is made on 3 March 2026 between the landlord and the tenant for a flat in Mill Road.';
const HANDOVER = '# Project handover notes\nWho looks after the garden, the boiler and the spare keys while we are away.';
async function contentFolder() {
  const root = await tempDir('officekit-content-');
  await mkdir(join(root, 'Work'));
  for (const [name, text] of [['a8f3e2c1.txt', LEASE], ['Work/download.md', HANDOVER], ['holiday packing.txt', LEASE], ['lease.txt', LEASE], ['song.mp3', 'x']]) await writeFile(join(root, name), text);
  return root;
}
const field = (page, name) => page.getByRole('textbox', { name: `New name for ${name}`, exact: true });
const box = (page, name) => page.getByRole('checkbox', { name: `Rename ${name}`, exact: true });

test('Rename by content suggests names from what is inside, marks a clash, renames only what is ticked, and one Undo puts it back', async ({ page, request }) => {
  const root = await contentFolder();
  try {
    await start(page);
    await queue(page, '__sel', await select(request, [root], 'read-write'));
    await open(page, 'batch_rename');
    const v = page.locator('#v-tool'), status = page.locator('#status'), act = page.locator('#b-act');
    await expect(v.locator('[data-mfseg][data-v="By content"]')).toHaveAttribute('aria-pressed', 'true');
    await v.locator('[data-mfpick="folder"]').click();
    await expect(act).toHaveText('Rename 2 files');
    await expect(status).toHaveText('2 of 3 selected · no clashes');
    await expect(field(page, 'a8f3e2c1.txt')).toHaveValue('Harbour Lettings lease agreement 2026-03-03.txt');
    await expect(field(page, 'Work/download.md')).toHaveValue('Project handover notes.md');
    await expect(box(page, 'holiday packing.txt')).not.toBeChecked();
    await expect(v.locator('.rc-rest')).toContainText('1 name already fine');
    await expect(v.locator('.rc-rest')).toContainText('1 skipped: 1 audio and video');
    await field(page, 'a8f3e2c1.txt').fill('lease.txt');
    await expect(field(page, 'a8f3e2c1.txt')).toHaveAccessibleDescription('name already taken');
    await expect(status).toHaveText('1 clash to fix · 2 of 3 selected');
    await expect(act).toBeDisabled();
    await field(page, 'a8f3e2c1.txt').fill('');
    await expect(field(page, 'a8f3e2c1.txt')).toHaveAccessibleDescription('not a valid name');
    await field(page, 'a8f3e2c1.txt').fill('My lease');
    await expect(act).toBeEnabled();
    await box(page, 'Work/download.md').uncheck();
    await expect(act).toHaveText('Rename 1 file');
    await act.click();
    await expect(v.locator('.rc-done')).toContainText('Renamed 1 file');
    await expect(v.locator('.rc-done')).toContainText('My lease.txt');
    expect((await readdir(root)).sort()).toEqual(['My lease.txt', 'Work', 'holiday packing.txt', 'lease.txt', 'song.mp3']);
    expect(await readdir(join(root, 'Work'))).toEqual(['download.md']);
    await v.locator('.rc-done [data-mfundo]').click();
    await expect(status).toContainText('Undone: 1 file has its old name back.');
    expect(await readdir(root)).toContain('a8f3e2c1.txt');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Rename by content: a group ticks together, and another mode or leaving out subfolders keeps what was typed', async ({ page, request }) => {
  const root = await contentFolder();
  try {
    await start(page);
    await queue(page, '__sel', await select(request, [root], 'read-write'));
    await open(page, 'batch_rename');
    const v = page.locator('#v-tool'), act = page.locator('#b-act'), all = page.getByRole('checkbox', { name: 'All in Names that say nothing' }), typed = field(page, 'a8f3e2c1.txt');
    await v.locator('[data-mfpick="folder"]').click();
    await expect(act).toHaveText('Rename 2 files');
    await page.evaluate(() => Promise.allSettled(document.querySelector('#v-tool').getAnimations({ subtree: true }).map(x => x.finished))); // the page has come in: nobody ticks a row before it is drawn
    await box(page, 'a8f3e2c1.txt').uncheck();
    expect(await all.evaluate(n => n.indeterminate)).toBe(true);
    await all.check(); await expect(act).toHaveText('Rename 2 files');
    await all.uncheck(); await expect(act).toBeDisabled();
    await typed.fill('Typed by hand.txt');
    let scans = 0; page.on('request', r => { if (r.method() === 'POST' && r.postData()?.includes('rename-suggest')) scans++; });
    await v.locator('[data-mfseg][data-v="Number"]').click();
    await expect(v.locator('#ft-rename-preview tbody tr').first()).toBeVisible();
    await v.locator('[data-mfseg][data-v="By content"]').click();
    await expect(typed).toHaveValue('Typed by hand.txt');
    await expect(act).toHaveText('Rename 1 file');
    expect(scans).toBe(0);
    await page.locator('#rc-sub').focus();
    await page.keyboard.press('Space');
    await expect(field(page, 'Work/download.md')).toHaveCount(0);
    await expect(typed).toHaveValue('Typed by hand.txt');
    await expect(act).toHaveText('Rename 1 file');
    await expect(page.locator('#rc-sub')).toBeFocused();
    expect(scans).toBe(1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
