/** @file Enforces the fixture dependency boundary on static and dynamic imports. */
import {expect, it} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import paths from 'node:path';
import ts from 'typescript';

/** Makes traversal through a local path subject to the same allow-list. */
function allowed(file: string, specifier: string) {
  if (specifier === 'zod' || specifier === 'node:crypto') return true;
  if (!specifier.startsWith('.')) return false;
  const path = paths.relative('src', paths.resolve('src/fixtures', file, '..', specifier));
  return /^(fixtures\/.+|store\/(entities|entities\/[^/]+|keys|actors))\.ts$/.test(path);
}

it('keeps planners independent of application adapters', () => {
  const files = readdirSync('src/fixtures', {recursive: true, encoding: 'utf8'}).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThanOrEqual(12);
  expect(allowed('scenario.ts', '../rest/index.ts')).toBe(false);
  for (const file of files) {
    const source = readFileSync(paths.resolve('src/fixtures', file), 'utf8');
    for (const item of ts.preProcessFile(source, true, true).importedFiles) {
      expect(allowed(file, item.fileName)).toBe(true);
    }
  }
});
