import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('built plugin entry loads without unresolved relative imports', async () => {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
  const source = await readFile(new URL('../dist/main.js', import.meta.url), 'utf8');
  const relativeImports = [...source.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)]
    .map(match => match[1]);
  assert.deepEqual(relativeImports, [], 'dist/main.js must not import unbundled relative modules');
  const built = await import(new URL('../dist/main.js', import.meta.url));
  assert.equal(typeof built.activate, 'function');
});

test('built dist contains every manifest entry', async () => {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
  const manifest = JSON.parse(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  for (const entry of [manifest.main, manifest.backend, manifest.styles]) {
    const stat = await readFile(new URL(`../dist/${entry}`, import.meta.url));
    assert.ok(stat.byteLength > 0, `dist/${entry} should be nonempty`);
  }
});
