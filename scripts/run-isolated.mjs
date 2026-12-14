// Runs a command apart from its caller: its own process group, no standard input, output through a file, and a
// hard time limit. CI uses it for `npm test`: run directly in the step, the suite hung the macOS runner until the
// job's 60-minute limit (2026-12-13), and the step's own limit and log were both lost with it.
//
// Usage: node scripts/run-isolated.mjs <limit-minutes> <command> [args…]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [minutes, command, ...args] = process.argv.slice(2);
if (!(Number(minutes) > 0) || !command) {
  console.error('usage: node scripts/run-isolated.mjs <limit-minutes> <command> [args…]');
  process.exit(64);
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'run-isolated-'));
const log = path.join(directory, 'output.log');
const output = fs.openSync(log, 'w');
const child = spawn(command, args, { detached: true, stdio: ['ignore', output, output] });

// What the command has written is copied to our own output as it arrives, so the step's log stays live.
const reader = fs.openSync(log, 'r');
const chunk = Buffer.alloc(64 * 1024);
const copy = () => {
  for (let size = fs.readSync(reader, chunk); size > 0; size = fs.readSync(reader, chunk)) fs.writeSync(1, chunk, 0, size);
};
const poll = setInterval(copy, 1_000);
const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };

const finish = code => {
  clearInterval(poll);
  clearTimeout(limit);
  copy();
  killGroup(); // nothing the command left behind outlives it
  fs.rmSync(directory, { recursive: true, force: true });
  process.exit(code);
};
const limit = setTimeout(() => {
  copy();
  console.error(`run-isolated: stopped after ${minutes} minutes`);
  finish(124);
}, Number(minutes) * 60_000);
child.on('error', error => { console.error(`run-isolated: ${error.message}`); finish(127); });
child.on('exit', code => finish(code ?? 1));
