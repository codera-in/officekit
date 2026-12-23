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

/** The body without the work it hands to a new thread; what follows that call still counts. */
function withoutSpawned(body) {
  let rest = body;
  for (let at = rest.indexOf('thread::spawn('); at >= 0; at = rest.indexOf('thread::spawn(')) {
    let end = at + 'thread::spawn('.length;
    for (let depth = 1; depth > 0 && end < rest.length; end += 1) {
      if (rest[end] === '(') depth += 1;
      if (rest[end] === ')') depth -= 1;
    }
    rest = rest.slice(0, at) + rest.slice(end);
  }
  return rest;
}

/** Commands that read the hardware, wait for another program or sleep. Work handed to a new thread does not count. */
function waitingCommands(text) {
  const command = /#\[tauri::command([^\]]*)\](?:\s*#\[[^\]]*\])*\s*(?:pub(?:\([^)]*\))? )?(async )?fn (\w+)[^{]*\{([\s\S]*?)\n\}/g;
  return [...text.matchAll(command)]
    .map((match) => ({ name: match[3], offMain: Boolean(match[2]) || match[1].includes('async'), body: withoutSpawned(match[4]) }))
    .filter(({ body }) => /officekit_macos_\w+_read\(|\.output\(\)|\.wait\(\)|thread::sleep|block_on\(/.test(body))
    .map(({ name, offMain }) => ({ name, offMain }));
}

test('a command that waits for the hardware or another program does not run on the main thread', () => {
  const commands = sources.flatMap((name) => waitingCommands(readFileSync(new URL(name, root), 'utf8')));
  assert.ok(commands.some(({ name }) => name === 'system_hardware_metrics'), 'the commands were found');
  assert.deepEqual(commands.filter(({ offMain }) => !offMain).map(({ name }) => name), []);
});

test('the check sees a command that waits, and leaves out work on its own thread', () => {
  const found = waitingCommands([
    '#[tauri::command]\npub fn slow() -> bool {\n    Command::new("x").output().is_ok()\n}',
    '#[tauri::command(async)]\nfn fine() {\n    unsafe { officekit_macos_sensor_read(a, b) };\n}',
    '#[tauri::command]\nfn handed_over() {\n    std::thread::spawn(|| std::thread::sleep(PAUSE));\n}',
    '#[tauri::command]\nfn both() {\n    std::thread::spawn(|| log(1));\n    Command::new("x").output();\n}',
  ].join('\n\n'));
  assert.deepEqual(found, [{ name: 'slow', offMain: false }, { name: 'fine', offMain: true }, { name: 'both', offMain: false }]);
});
