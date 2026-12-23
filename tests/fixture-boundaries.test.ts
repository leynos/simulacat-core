/** @file Restricts fixture loads from store/actors.ts to types and requestActorHeader. */
import {expect, it} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import paths from 'node:path';
import ts from 'typescript';

/** Makes traversal through a local path subject to the same allow-list. */
function allowed(file: string, specifier: string, binding?: ts.ImportDeclaration) {
  if (specifier === 'zod' || specifier === 'node:crypto') return true;
  if (!specifier.startsWith('.')) return false;
  const path = paths.relative('src', paths.resolve('src/fixtures', file, '..', specifier));
  if (path === 'store/actors.ts') return allowedActorBinding(binding?.importClause);
  return /^(fixtures\/.+|store\/(entities|entities\/[^/]+|keys))\.ts$/.test(path);
}

/** Only the header name may cross the actor boundary as a runtime value. */
function allowedActorBinding(clause?: ts.ImportClause) {
  if (!clause) return false;
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  if (clause.name) return false;
  const bindings = clause.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings)) return false;
  return (
    bindings.elements.length > 0 &&
    bindings.elements.every((item) => item.isTypeOnly || (item.propertyName ?? item.name).text === 'requestActorHeader')
  );
}

/** Match specifier offsets so a permitted import cannot conceal another load of the same file. */
function acceptsImports(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const declarations = tree.statements.filter(ts.isImportDeclaration);
  return ts.preProcessFile(source, true, true).importedFiles.every((item) => {
    const declaration = declarations.find((node) => node.moduleSpecifier.getStart(tree) === item.pos);
    return allowed(file, item.fileName, declaration);
  });
}

it('limits actor bindings to types and the named header constant', () => {
  const actor = "'../store/actors.ts'";
  const header = `import {requestActorHeader as header, type Actor} from ${actor};`;
  expect(acceptsImports('sample.ts', header)).toBe(true);
  expect(acceptsImports('sample.ts', `import type * as Actors from ${actor};`)).toBe(true);
  for (const load of [
    `import {resolveUserActor as requestActorHeader} from ${actor}`,
    `import {requestActorHeader, resolveUserActor} from ${actor}`,
    `import * as Actors from ${actor}`,
    `import actor from ${actor}`,
    `import ${actor}`,
    `import(${actor})`,
    `require(${actor})`,
    `export * from ${actor}`
  ])
    expect(acceptsImports('sample.ts', header + load), load).toBe(false);
});

it('keeps planners independent of application adapters', () => {
  const files = readdirSync('src/fixtures', {recursive: true, encoding: 'utf8'}).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThanOrEqual(12);
  expect(allowed('scenario.ts', '../rest/index.ts')).toBe(false);
  for (const file of files) {
    const source = readFileSync(paths.resolve('src/fixtures', file), 'utf8');
    expect(acceptsImports(file, source), file).toBe(true);
  }
});
