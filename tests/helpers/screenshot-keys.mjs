import fs from 'node:fs';
import vm from 'node:vm';

// The editor's own rule for who has the keys (officekitScreenshotKeysTaken in assets/officekit-screenshot.js), so the
// tests of its sibling modules run the real one and not a copy that can fall behind. `getElementById` finds the sheet.
export function realKeysTaken(getElementById) {
  const context = { document: { getElementById } };
  vm.runInNewContext(fs.readFileSync(new URL('../../assets/officekit-screenshot.js', import.meta.url), 'utf8'), context);
  return context.officekitScreenshotKeysTaken;
}
