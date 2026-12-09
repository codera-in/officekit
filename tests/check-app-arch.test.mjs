import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MACHO_MAGICS,
  checkApp,
  classifyMachO,
  parseBuildVersion,
} from '../scripts/check-app-arch.mjs';

// Intel Mac support (docs/hld/intel-mac-support.md): an Intel app must hold x86_64 code only, needing macOS 15 or older.
const MH_MAGIC_64 = 0xfeedfacf;
const CPU_X86_64 = 0x01000007;
const CPU_ARM64 = 0x0100000c;
const LC_BUILD_VERSION = 0x32;

// A universal file: each slice is padded to a 4096-byte boundary after a big-endian table, as `lipo` writes it.
function universal(slices) {
  const table = Buffer.alloc(8 + 20 * slices.length);
  table.writeUInt32BE(0xcafebabe, 0);
  table.writeUInt32BE(slices.length, 4);
  let offset = 4096;
  const bodies = [];
  slices.forEach((slice, index) => {
    const at = 8 + 20 * index;
    table.writeUInt32BE(slice.readUInt32LE(4), at);
    table.writeUInt32BE(offset, at + 8);
    table.writeUInt32BE(slice.length, at + 12);
    table.writeUInt32BE(12, at + 16);
    const padded = Buffer.alloc(4096);
    slice.copy(padded);
    bodies.push(padded);
    offset += 4096;
  });
  return Buffer.concat([table, Buffer.alloc(4096 - table.length), ...bodies]);
}

const LC_LOAD_DYLIB = 0xc;

function machO({ cpu, minos = [15, 0, 0], libraries = [], noVersion = false }) {
  const commands = [];
  if (!noVersion) {
    const version = Buffer.alloc(24);
    version.writeUInt32LE(LC_BUILD_VERSION, 0);
    version.writeUInt32LE(24, 4);
    version.writeUInt32LE(1, 8);
    version.writeUInt32LE((minos[0] << 16) | (minos[1] << 8) | minos[2], 12);
    commands.push(version);
  }
  for (const name of libraries) {
    const size = Math.ceil((24 + name.length + 1) / 8) * 8;
    const dylib = Buffer.alloc(size);
    dylib.writeUInt32LE(LC_LOAD_DYLIB, 0);
    dylib.writeUInt32LE(size, 4);
    dylib.writeUInt32LE(24, 8);
    dylib.write(name, 24);
    commands.push(dylib);
  }
  const body = Buffer.concat(commands);
  const header = Buffer.alloc(32);
  header.writeUInt32LE(MH_MAGIC_64, 0);
  header.writeUInt32LE(cpu, 4);
  header.writeUInt32LE(commands.length, 16);
  header.writeUInt32LE(body.length, 20);
  return Buffer.concat([header, body]);
}

function makeApp(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'officekit-arch-'));
  const app = path.join(base, 'OfficeKit.app');
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(app, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return { app, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('a thin x86_64 file is recognised with its minimum macOS', () => {
  const info = classifyMachO(machO({ cpu: CPU_X86_64, minos: [14, 0, 0] }));
  assert.deepEqual(info, { architectures: ['x86_64'], minimumMacos: [14, 0, 0], libraries: [] });
  assert.equal(MACHO_MAGICS.length > 0, true);
});

test('arm64 code, universal files and non-Mach-O files are told apart', () => {
  assert.deepEqual(classifyMachO(machO({ cpu: CPU_ARM64 })).architectures, ['arm64']);
  const both = classifyMachO(universal([machO({ cpu: CPU_ARM64, minos: [11, 0, 0] }), machO({ cpu: CPU_X86_64, minos: [10, 13, 0] })]));
  assert.deepEqual(both.architectures, ['arm64', 'x86_64']);
  assert.deepEqual(both.minimumMacos, [10, 13, 0], 'the minimum is the x86_64 slice\'s when it is there');
  assert.equal(classifyMachO(Buffer.from('#!/bin/sh\necho hi\n')), null);
  assert.equal(classifyMachO(Buffer.alloc(2)), null);
  assert.equal(classifyMachO(Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0xff, 0xff, 0xff, 0xff])), null, 'a hostile slice count is not trusted');
});

test('the build version command is read, and a missing one is reported', () => {
  assert.deepEqual(parseBuildVersion(machO({ cpu: CPU_X86_64, minos: [15, 4, 1] })), [15, 4, 1]);
  assert.equal(parseBuildVersion(Buffer.concat([machO({ cpu: CPU_X86_64 }).subarray(0, 32)])), null);
});

test('an app with only x86_64 code that needs macOS 15 or older passes', () => {
  const box = makeApp({
    'Contents/MacOS/officekit': machO({ cpu: CPU_X86_64, minos: [15, 0, 0] }),
    'Contents/Resources/helper': machO({ cpu: CPU_X86_64, minos: [14, 0, 0] }),
    'Contents/Resources/readme.txt': 'text',
  });
  assert.deepEqual(checkApp(box.app, { architecture: 'x86_64', maximumMacos: 15 }), { files: 2, problems: [] });
  box.cleanup();
});

test('an arm64 file, a too-new file or an empty app is reported by name', () => {
  const box = makeApp({
    'Contents/MacOS/officekit': machO({ cpu: CPU_X86_64 }),
    'Contents/Resources/sidecar/wrong': machO({ cpu: CPU_ARM64 }),
    'Contents/Resources/sidecar/new': machO({ cpu: CPU_X86_64, minos: [26, 0, 0] }),
  });
  const { problems } = checkApp(box.app, { architecture: 'x86_64', maximumMacos: 15 });
  assert.equal(problems.length, 2);
  assert.match(problems.find(item => item.includes('wrong')), /arm64/);
  assert.match(problems.find(item => item.includes('new')), /macOS 26\.0/);
  box.cleanup();
  const empty = makeApp({ 'Contents/Info.plist': 'x' });
  assert.match(checkApp(empty.app, { architecture: 'x86_64', maximumMacos: 15 }).problems[0], /no executable code/);
  empty.cleanup();
});

test('a universal file passes when it holds the wanted slice, whatever else it carries', () => {
  const box = makeApp({
    'Contents/MacOS/officekit': machO({ cpu: CPU_X86_64 }),
    'Contents/Resources/lib.so': universal([machO({ cpu: CPU_ARM64 }), machO({ cpu: CPU_X86_64, minos: [10, 15, 0] })]),
  });
  assert.deepEqual(checkApp(box.app, { architecture: 'x86_64', maximumMacos: 15 }).problems, []);
  box.cleanup();
});

test('a library loaded from the build Mac is reported, system libraries and bundled ones are not', () => {
  const box = makeApp({
    'Contents/MacOS/officekit': machO({ cpu: CPU_X86_64, libraries: ['/usr/lib/libSystem.B.dylib', '@rpath/libssl.dylib', '/opt/homebrew/opt/openssl@3/lib/libssl.3.dylib'] }),
    'Contents/Resources/b.so': machO({ cpu: CPU_X86_64, libraries: ['/usr/local/opt/openssl@3/lib/libcrypto.3.dylib'] }),
    'Contents/Resources/ok.so': machO({ cpu: CPU_X86_64, libraries: ['/usr/lib/libz.1.dylib', '/System/Library/Frameworks/Foundation.framework/Foundation'] }),
  });
  const { problems } = checkApp(box.app, { architecture: 'x86_64', maximumMacos: 15 });
  assert.equal(problems.length, 2);
  assert.match(problems.find(item => item.includes('officekit')), /loads \/opt\/homebrew\/opt\/openssl@3\/lib\/libssl\.3\.dylib/);
  assert.match(problems.find(item => item.includes('b.so')), /\/usr\/local\/opt\//);
  box.cleanup();
});

test('the minimum macOS is compared in full, and a file that does not say is reported', () => {
  const box = makeApp({
    'Contents/MacOS/officekit': machO({ cpu: CPU_X86_64, minos: [15, 0, 0] }),
    'Contents/Resources/a.so': machO({ cpu: CPU_X86_64, minos: [15, 4, 0] }),
    'Contents/Resources/b.so': machO({ cpu: CPU_X86_64, minos: [15, 0, 1] }),
    'Contents/Resources/c.so': machO({ cpu: CPU_X86_64, noVersion: true }),
  });
  const { problems } = checkApp(box.app, { architecture: 'x86_64', maximumMacos: 15 });
  assert.equal(problems.length, 3);
  assert.match(problems.find(item => item.includes('a.so')), /macOS 15\.4 or later/);
  assert.ok(problems.some(item => item.includes('b.so')));
  assert.match(problems.find(item => item.includes('c.so')), /does not say which macOS/);
  assert.deepEqual(checkApp(box.app, { architecture: 'x86_64' }).problems, [], 'no maximum, no minimum check');
  box.cleanup();
});

test('an x86_64 slice that starts beyond the bytes first read is still checked', () => {
  const slice = machO({ cpu: CPU_X86_64, minos: [26, 0, 0], libraries: ['/opt/homebrew/lib/libx.dylib'] });
  const table = Buffer.alloc(8 + 20);
  table.writeUInt32BE(0xcafebabe, 0);
  table.writeUInt32BE(1, 4);
  table.writeUInt32BE(CPU_X86_64, 8);
  table.writeUInt32BE(10_000_000, 16);
  const info = classifyMachO(table, offset => (offset === 10_000_000 ? slice : null));
  assert.deepEqual(info.minimumMacos, [26, 0, 0]);
  assert.deepEqual(info.libraries, ['/opt/homebrew/lib/libx.dylib']);
});

test('the Apple silicon check wants arm64 and any minimum is fine when none is set', () => {
  const box = makeApp({ 'Contents/MacOS/officekit': machO({ cpu: CPU_ARM64, minos: [26, 0, 0] }) });
  assert.deepEqual(checkApp(box.app, { architecture: 'arm64' }).problems, []);
  assert.match(checkApp(box.app, { architecture: 'x86_64' }).problems[0], /arm64/);
  box.cleanup();
});
