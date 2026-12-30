import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeAppBundle } from './build-app-ui.mjs';

const execFileAsync = promisify(execFile);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

async function ensureExists(filePath, description) {
  try {
    await access(filePath);
  } catch {
    throw new Error(`${description} is missing: ${filePath}`);
  }
}

// The faces Quick controls puts on its menu bar switches: the menu bar's own drawings (ui/data/menubar.js) and the
// battery's (mbBuddy in ui/proto/polish.js), so the panel can't drift from what the menu bar shows.
export async function menuBarFaces(root) {
  const [data, polish] = await Promise.all([['data', 'menubar.js'], ['proto', 'polish.js']].map(f => readFile(path.join(root, 'ui', ...f), 'utf8')));
  const buddy = /^const MOOD_T=[\s\S]*?^function mbBuddy\([\s\S]*?^}/m.exec(polish)?.[0];
  if (!buddy) throw new Error('mbBuddy was not found in ui/proto/polish.js');
  return `${data}
(() => {
${buddy}
window.OfficeKitMenuBar = { ...window.OfficeKitMenuBar, icon: id => id === 'battery' ? mbBuddy(70, 'battery', '#30b854') : window.OfficeKitMenuBar.face(id, { text: '45%', value: 45, lines: ['↑ 0B/s', '↓ 2M/s'] }, 'load') };
})();
`;
}

export async function buildUiAssets({ root = REPO_ROOT } = {}) {
  const resolvedRoot = path.resolve(root);
  const nodeModules = path.join(resolvedRoot, 'node_modules');
  const outputParent = path.join(resolvedRoot, 'dist-ui');
  const output = path.join(outputParent, 'assets');
  const stage = path.join(outputParent, `.assets-${process.pid}-${randomUUID()}`);
  const backup = path.join(outputParent, `.assets-old-${process.pid}-${randomUUID()}`);
  const jakartaFont = path.join(nodeModules, '@fontsource-variable', 'plus-jakarta-sans');
  const jetbrainsFont = path.join(nodeModules, '@fontsource-variable', 'jetbrains-mono');
  const instrumentFont = path.join(nodeModules, '@fontsource-variable', 'instrument-sans');
  const bricolageFont = path.join(nodeModules, '@fontsource-variable', 'bricolage-grotesque');
  const splineFont = path.join(nodeModules, '@fontsource-variable', 'spline-sans-mono');
  const tailwindCli = path.join(nodeModules, '@tailwindcss', 'cli', 'dist', 'index.mjs');
  const inputs = [
    [path.join(resolvedRoot, 'assets', 'officekit.input.css'), 'Tailwind input stylesheet'],
    [path.join(resolvedRoot, 'index.html'), 'OfficeKit UI source'],
    [path.join(resolvedRoot, 'quick-controls.html'), 'OfficeKit Quick Controls source'],
    [tailwindCli, 'Tailwind compiler'],
    [path.join(jakartaFont, 'files', 'plus-jakarta-sans-latin-wght-normal.woff2'), 'Plus Jakarta Sans font'],
    [path.join(jetbrainsFont, 'files', 'jetbrains-mono-latin-wght-normal.woff2'), 'JetBrains Mono font'],
    [path.join(instrumentFont, 'files', 'instrument-sans-latin-wght-normal.woff2'), 'Instrument Sans font'],
    [path.join(bricolageFont, 'files', 'bricolage-grotesque-latin-wght-normal.woff2'), 'Bricolage Grotesque font'],
    [path.join(splineFont, 'files', 'spline-sans-mono-latin-wght-normal.woff2'), 'Spline Sans Mono font'],
  ];

  for (const [filePath, description] of inputs) await ensureExists(filePath, description);
  await mkdir(outputParent, { recursive: true });
  await rm(stage, { recursive: true, force: true });
  await mkdir(path.join(stage, 'fonts'), { recursive: true });
  await mkdir(path.join(stage, 'licenses'), { recursive: true });
  await mkdir(path.join(stage, 'ergonomics'), { recursive: true });

  try {
    const cssPath = path.join(stage, 'officekit.css');
    await execFileAsync(process.execPath, [
      tailwindCli,
      '-i', path.join(resolvedRoot, 'assets', 'officekit.input.css'),
      '-o', cssPath,
      '--minify',
    ], { cwd: resolvedRoot, maxBuffer: 4 * 1024 * 1024 });

    await Promise.all([
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-action-icons.js'), path.join(stage, 'officekit-action-icons.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-tool-actions.js'), path.join(stage, 'officekit-tool-actions.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-activity.js'), path.join(stage, 'officekit-activity.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-workspace.js'), path.join(stage, 'officekit-workspace.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-sidebar.js'), path.join(stage, 'officekit-sidebar.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-chrome.js'), path.join(stage, 'officekit-chrome.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-window-glass.js'), path.join(stage, 'officekit-window-glass.js')),
      ...['officekit-tool-layout.js', 'officekit-tool-layout.css'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['officekit-system-overview.js', 'officekit-system-overview.css','officekit-color.js', 'officekit-color.css', 'officekit-audio-tools.js', 'officekit-audio.css', 'officekit-meeting-card.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-results.js'), path.join(stage, 'officekit-results.js')),
      ...['officekit-result-state.js', 'officekit-result-state.css'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-formatters.js'), path.join(stage, 'officekit-formatters.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-files.js'), path.join(stage, 'officekit-files.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-file-tools.js'), path.join(stage, 'officekit-file-tools.js')),
      ...['officekit-image-batch.js', 'officekit-image-batch.css', 'officekit-compare-text.js', 'officekit-dev-views.js', 'officekit-dev-views.css', 'officekit-markdown-view.js', 'officekit-qr.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['officekit-data-workbench.js', 'officekit-data-workbench.css'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['file-intake-catalogue.js', 'file-intake-capabilities.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-media-preview.js'), path.join(stage, 'officekit-media-preview.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-media.js'), path.join(stage, 'officekit-media.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-storage.js'), path.join(stage, 'officekit-storage.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-storage-map.js'), path.join(stage, 'officekit-storage-map.js')),
      ...['officekit-system-tools.js', 'officekit-system-tools.css', 'officekit-applications.js', 'officekit-startup.js', 'officekit-security.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-storage-settings.js'), path.join(stage, 'officekit-storage-settings.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-screenshot.js'), path.join(stage, 'officekit-screenshot.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-screenshot-remove-bg.js'), path.join(stage, 'officekit-screenshot-remove-bg.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-screenshot-frame.js'), path.join(stage, 'officekit-screenshot-frame.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-screenshot-autocrop.js'), path.join(stage, 'officekit-screenshot-autocrop.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-image-text.js'), path.join(stage, 'officekit-image-text.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-screenshot-text.js'), path.join(stage, 'officekit-screenshot-text.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-capture-bar.js'), path.join(stage, 'officekit-capture-bar.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-pdf-editor.js'), path.join(stage, 'officekit-pdf-editor.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-pdf-editor.css'), path.join(stage, 'officekit-pdf-editor.css')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-tour.js'), path.join(stage, 'officekit-tour.js')),
      ...['officekit-settings-row.js', 'officekit-setup.js', 'officekit-setup.css', 'officekit-settings.js', 'officekit-settings-index.js', 'officekit-settings-search.js', 'officekit-general-settings.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      copyFile(path.join(resolvedRoot, 'assets', 'quick-controls.js'), path.join(stage, 'quick-controls.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-agents.js'), path.join(stage, 'officekit-agents.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-clipboard.js'), path.join(stage, 'officekit-clipboard.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-global-desktop.js'), path.join(stage, 'officekit-global-desktop.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-outcome.js'), path.join(stage, 'officekit-outcome.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-helper.js'), path.join(stage, 'officekit-helper.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-tools-glance.js'), path.join(stage, 'officekit-tools-glance.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-release-feed.js'), path.join(stage, 'officekit-release-feed.js')),
      copyFile(path.join(resolvedRoot, 'assets', 'officekit-section-nav.js'), path.join(stage, 'officekit-section-nav.js')),
      ...['officekit-date-picker.js', 'officekit-date-picker.css', 'officekit-select.js', 'officekit-select.css'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['calculators', 'developer', 'files', 'image', 'pdf-tools', 'invoices'].flatMap(slice => ['js', 'css'].map(extension => copyFile(path.join(resolvedRoot, 'assets', `officekit-slice-${slice}.${extension}`), path.join(stage, `officekit-slice-${slice}.${extension}`)))),
      ...['coach-workspace.html', 'coach-workspace.js', 'coach-workspace.css', 'officekit-native-glass.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['officekit-ergonomics.js', 'ergonomics-companion.html', 'ergonomics-companion.js', 'ergonomics-hit-tiles.js', 'meeting-result.html', 'meeting-result.js'].map(name => copyFile(path.join(resolvedRoot, 'assets', name), path.join(stage, name))),
      ...['water', 'stretch', 'eyes', 'meeting'].map(name => copyFile(path.join(resolvedRoot, 'assets', 'ergonomics', `${name}.png`), path.join(stage, 'ergonomics', `${name}.png`))),
      copyFile(inputs[4][0], path.join(stage, 'fonts', 'plus-jakarta-sans-latin-wght-normal.woff2')),
      copyFile(inputs[5][0], path.join(stage, 'fonts', 'jetbrains-mono-latin-wght-normal.woff2')),
      ...[6, 7, 8].map(i => copyFile(inputs[i][0], path.join(stage, 'fonts', path.basename(inputs[i][0])))),
      copyFile(path.join(nodeModules, 'tailwindcss', 'LICENSE'), path.join(stage, 'licenses', 'tailwindcss.txt')),
      copyFile(path.join(nodeModules, 'daisyui', 'LICENSE'), path.join(stage, 'licenses', 'daisyui.txt')),
      copyFile(path.join(jakartaFont, 'LICENSE'), path.join(stage, 'licenses', 'plus-jakarta-sans.txt')),
      copyFile(path.join(jetbrainsFont, 'LICENSE'), path.join(stage, 'licenses', 'jetbrains-mono.txt')),
      copyFile(path.join(instrumentFont, 'LICENSE'), path.join(stage, 'licenses', 'instrument-sans.txt')),
      copyFile(path.join(bricolageFont, 'LICENSE'), path.join(stage, 'licenses', 'bricolage-grotesque.txt')),
      copyFile(path.join(splineFont, 'LICENSE'), path.join(stage, 'licenses', 'spline-sans-mono.txt')),
      // Built into the app itself: the TinyASR library and the voice detector it needs.
      copyFile(path.join(resolvedRoot, 'src-tauri', 'vendor', 'tinyasr', 'LICENSE'), path.join(stage, 'licenses', 'tinyasr.txt')),
      copyFile(path.join(resolvedRoot, 'src-tauri', 'vendor', 'tinyasr', 'SILERO-VAD-LICENSE'), path.join(stage, 'licenses', 'silero-vad.txt')),
    ]);

    await writeFile(path.join(stage, 'officekit-menubar-faces.js'), await menuBarFaces(resolvedRoot));
    // The redesigned app (the approved prototype, ui/): officekit-app.js, .css and the window markup.
    await writeAppBundle({ root: resolvedRoot, outDir: stage });
    // The parity and motion tests' fixture build (sample data and the review harness), outside dist-ui: never shipped.
    await writeAppBundle({ root: resolvedRoot, outDir: path.join(resolvedRoot, '.build', 'ui-fixture', 'assets'), fixture: true });

    let hadPrevious = false;
    try {
      await rename(output, backup);
      hadPrevious = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try {
      await rename(stage, output);
    } catch (error) {
      if (hadPrevious) await rename(backup, output).catch(() => {});
      throw error;
    }
    if (hadPrevious) await rm(backup, { recursive: true, force: true });
    const css = await readFile(path.join(output, 'officekit.css'));
    if (!css.length) throw new Error('Generated OfficeKit CSS is empty');
    return { output, cssBytes: css.length };
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    await rm(backup, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const result = await buildUiAssets();
  process.stdout.write(`Prepared local OfficeKit UI assets: ${result.output} (${result.cssBytes} CSS bytes)\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write(`UI asset build failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
