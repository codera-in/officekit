import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

test('every Node dependency is pinned to an exact version that matches the lockfile', () => {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      assert.match(spec, EXACT, `${field}.${name} is a range (${spec}); pin the exact version`);
      assert.equal(lock.packages[`node_modules/${name}`]?.version, spec, `${name} differs from package-lock.json`);
    }
  }
});

test('npm saves new dependencies as exact versions', () => {
  assert.match(fs.readFileSync('.npmrc', 'utf8'), /^save-exact=true$/m);
});

test('CI audits the locked Node dependencies right after npm ci and before the tests', () => {
  const workflow = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(workflow, /run: npm ci\n\n\s+# [^\n]*\n\s+- name: Audit Node dependencies\n\s+run: npm audit --audit-level=high\n\n\s+- name: Run Node and Python test suites/);
});
