import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../src-tauri/src/', import.meta.url);
const sources = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.rs'));

/** Commands that get the address or a token of the Python API, and whether they run off the main thread. */
function backendCommands(text) {
  const command = /#\[tauri::command([^\]]*)\](?:\s*#\[[^\]]*\])*\s*(?:pub(?:\([^)]*\))? )?(async )?fn (\w+)[^{]*\{/g;
  return [...text.matchAll(command)]
    .filter((match) => /BackendApiAddress|BackendApiToken|NativeGrantToken/.test(match[0]))
    .map((match) => ({ name: match[3], offMain: Boolean(match[2]) || match[1].includes('async') }));
}

test('a command that may wait for Python to start does not run on the main thread', () => {
  const commands = sources.flatMap((name) => backendCommands(readFileSync(new URL(name, root), 'utf8')));
  assert.ok(commands.length > 10, 'the commands were found');
  // It only hands over a value that is already in memory.
  const blocking = commands.filter(({ name, offMain }) => !offMain && name !== 'officekit_api_token');
  assert.deepEqual(blocking.map(({ name }) => name), []);
});

test('the check sees a command that would block', () => {
  const found = backendCommands("#[tauri::command]\npub fn slow(token: State<'_, BackendApiToken>) -> bool {\n}\n#[tauri::command(async)]\nfn fine(token: State<'_, BackendApiToken>) {\n}");
  assert.deepEqual(found, [{ name: 'slow', offMain: false }, { name: 'fine', offMain: true }]);
});
