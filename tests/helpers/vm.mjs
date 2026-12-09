import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Drop-in for node:vm in UI sandbox tests. Page code calls officekitOutcome as a bare name, and these
// tests check messages and states rather than the helper itself (tests/outcome-helper.test.mjs covers
// that), so every sandbox context gets a plain stub that writes the text and state onto the element.
const outcomeStub = {
  show(slot, options) {
    if (!slot) return;
    slot.textContent = options.text;
    if (slot.dataset) slot.dataset.state = options.state;
  },
  clear(slot) {
    if (slot) slot.textContent = '';
  },
};

// The page reads OfficeKitPlatformFeatures as a bare name too (the masked-feature helper), so every sandbox
// gets the real module, loaded once.
let platformFeatures = null;
function loadPlatformFeatures() {
  if (platformFeatures) return platformFeatures;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(path.join(here, '..', '..', 'assets', 'officekit-platform-features.js'), 'utf8');
  const scratch = { Array, Boolean, Error, Object, Set, String, RegExp };
  scratch.globalThis = scratch;
  vm.runInNewContext(source, scratch);
  platformFeatures = scratch.OfficeKitPlatformFeatures;
  return platformFeatures;
}

function withOutcome(context = {}) {
  if (!('officekitOutcome' in context)) context.officekitOutcome = outcomeStub;
  if (!('OfficeKitPlatformFeatures' in context)) context.OfficeKitPlatformFeatures = loadPlatformFeatures();
  return context;
}

export default {
  runInNewContext: (code, context, options) => vm.runInNewContext(code, withOutcome(context), options),
  runInContext: (code, context, options) => vm.runInContext(code, context, options),
  createContext: context => vm.createContext(withOutcome(context)),
};
