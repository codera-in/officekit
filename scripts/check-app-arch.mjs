#!/usr/bin/env node
// Checks a built OfficeKit.app: every Mach-O file holds the wanted processor's code, none needs a newer
// macOS than the app promises, and none loads a library from the build Mac's Homebrew folders. Used for the
// Intel build (`--arch x86_64 --max-macos 15`), where one stray arm64-only or Homebrew-linked library would
// crash the app only on a customer's Mac.
//
//   node scripts/check-app-arch.mjs <OfficeKit.app> --arch x86_64 --max-macos 15
//
// Reads file headers only; nothing is executed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MACHO_MAGICS = [0xfeedfacf, 0xcafebabe];
const CPU_TYPES = { 0x01000007: 'x86_64', 0x0100000c: 'arm64' };
const LC_BUILD_VERSION = 0x32;
const LC_VERSION_MIN_MACOSX = 0x24;
const LOAD_DYLIB_COMMANDS = new Set([0xc, 0x80000018, 0x8000001f, 0x80000023]);
const MAX_FAT_SLICES = 8;
const MAX_LOAD_COMMANDS = 4096;
const HEADER_SIZE = 32;
// Header bytes read per slice: the load commands of the biggest binaries fit well inside this.
const READ_BYTES = 256 * 1024;
// Libraries the build Mac has and a customer's Mac does not.
const BUILD_MAC_LIBRARY_PREFIXES = ['/opt/homebrew/', '/usr/local/Cellar/', '/usr/local/opt/', '/usr/local/lib/'];

const decodeVersion = value => [value >>> 16, (value >>> 8) & 0xff, value & 0xff];

function loadCommands(buffer) {
  if (buffer.length < HEADER_SIZE || buffer.readUInt32LE(0) !== 0xfeedfacf) return [];
  const count = Math.min(buffer.readUInt32LE(16), MAX_LOAD_COMMANDS);
  const commands = [];
  let offset = HEADER_SIZE;
  for (let index = 0; index < count; index += 1) {
    if (offset + 8 > buffer.length) break;
    const size = buffer.readUInt32LE(offset + 4);
    if (size < 8) break;
    commands.push({ command: buffer.readUInt32LE(offset), offset, size });
    offset += size;
  }
  return commands;
}

/** The minimum macOS from a thin 64-bit little-endian Mach-O's load commands, or null. */
export function parseBuildVersion(buffer) {
  for (const { command, offset } of loadCommands(buffer)) {
    // Platform 1 is macOS; minos follows it.
    if (command === LC_BUILD_VERSION && offset + 16 <= buffer.length && buffer.readUInt32LE(offset + 8) === 1) {
      return decodeVersion(buffer.readUInt32LE(offset + 12));
    }
    if (command === LC_VERSION_MIN_MACOSX && offset + 12 <= buffer.length) return decodeVersion(buffer.readUInt32LE(offset + 8));
  }
  return null;
}

/** The libraries a thin Mach-O loads that exist only on the build Mac. */
export function buildMacLibraries(buffer) {
  const found = [];
  for (const { command, offset, size } of loadCommands(buffer)) {
    if (!LOAD_DYLIB_COMMANDS.has(command) || offset + 12 > buffer.length) continue;
    const nameAt = offset + buffer.readUInt32LE(offset + 8);
    const end = Math.min(offset + size, buffer.length);
    if (nameAt >= end) continue;
    const name = buffer.subarray(nameAt, end).toString('utf8').split('\0', 1)[0];
    if (BUILD_MAC_LIBRARY_PREFIXES.some(prefix => name.startsWith(prefix))) found.push(name);
  }
  return found;
}

/**
 * What a file is: `{ architectures, minimumMacos, libraries }`, or null when it is not a Mach-O.
 * A universal file lists every slice; the minimum and libraries come from the x86_64 slice when there is one.
 * `readSlice(offset)` fetches the start of a slice that lies past the bytes in hand.
 */
export function classifyMachO(buffer, readSlice = () => null) {
  if (buffer.length < 8) return null;
  if (buffer.readUInt32LE(0) === 0xfeedfacf) {
    const architecture = CPU_TYPES[buffer.readUInt32LE(4)];
    return architecture ? { architectures: [architecture], minimumMacos: parseBuildVersion(buffer), libraries: buildMacLibraries(buffer) } : null;
  }
  if (buffer.readUInt32BE(0) !== 0xcafebabe) return null;
  const count = buffer.readUInt32BE(4);
  if (count < 1 || count > MAX_FAT_SLICES || buffer.length < 8 + 20 * count) return null;
  const architectures = [];
  let minimumMacos = null;
  let libraries = [];
  for (let index = 0; index < count; index += 1) {
    const at = 8 + 20 * index;
    const architecture = CPU_TYPES[buffer.readUInt32BE(at)];
    if (!architecture) continue;
    architectures.push(architecture);
    if (architecture !== 'x86_64') continue;
    const offset = buffer.readUInt32BE(at + 8);
    const slice = offset < buffer.length ? buffer.subarray(offset) : readSlice(offset);
    if (slice) { minimumMacos = parseBuildVersion(slice); libraries = buildMacLibraries(slice); }
  }
  return architectures.length ? { architectures, minimumMacos, libraries } : null;
}

function* walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function readAt(file, position, bytes) {
  const handle = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const read = fs.readSync(handle, buffer, 0, bytes, position);
    return buffer.subarray(0, read);
  } finally {
    fs.closeSync(handle);
  }
}

/** Whether `minimum` (major, minor, patch) is above macOS `maximum` (a whole major version). */
export function exceedsMacos(minimum, maximum) {
  return minimum[0] > maximum || (minimum[0] === maximum && (minimum[1] > 0 || minimum[2] > 0));
}

/**
 * Every Mach-O under the app must contain `architecture`, must not load a build-Mac-only library, and (when
 * `maximumMacos` is set) must declare a minimum macOS no newer than it. Returns the number of Mach-O files
 * seen and a readable problem per offending file.
 */
export function checkApp(appPath, { architecture, maximumMacos } = {}) {
  const problems = [];
  let files = 0;
  for (const file of walk(appPath)) {
    const size = fs.statSync(file).size;
    if (size < 8) continue;
    const info = classifyMachO(readAt(file, 0, Math.min(size, READ_BYTES)), offset => readAt(file, offset, READ_BYTES));
    if (!info) continue;
    files += 1;
    const name = path.relative(appPath, file);
    if (!info.architectures.includes(architecture)) {
      problems.push(`${name} has no ${architecture} code (it is ${info.architectures.join(' + ')}).`);
      continue;
    }
    for (const library of info.libraries) problems.push(`${name} loads ${library}, which only the build Mac has.`);
    if (maximumMacos !== undefined) {
      const minimum = info.minimumMacos;
      if (!minimum) problems.push(`${name} does not say which macOS it needs, so it cannot be checked against macOS ${maximumMacos}.`);
      else if (exceedsMacos(minimum, maximumMacos)) problems.push(`${name} needs macOS ${minimum.join('.').replace(/\.0$/, '')} or later, above macOS ${maximumMacos}.`);
    }
  }
  if (files === 0) problems.push('The app has no executable code.');
  return { files, problems };
}

function main(argv) {
  const [appPath, ...rest] = argv;
  const option = name => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : undefined; };
  const architecture = option('--arch');
  const maximum = option('--max-macos');
  if (!appPath || !['x86_64', 'arm64'].includes(architecture) || (maximum !== undefined && !/^\d{1,2}$/.test(maximum))) {
    console.error('Usage: check-app-arch.mjs <OfficeKit.app> --arch x86_64|arm64 [--max-macos 15]');
    process.exit(2);
  }
  const { files, problems } = checkApp(appPath, { architecture, maximumMacos: maximum === undefined ? undefined : Number(maximum) });
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`Checked ${files} executable files: all contain ${architecture}${maximum ? ` and need macOS ${maximum} or earlier` : ''}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
