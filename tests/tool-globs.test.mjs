/** @file Exercise both development tools that share the minimatch override. */
import {expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {GraphQLProjectConfig} from 'graphql-config';

test('TypeDoc follows partial matches for each alternative and skips unrelated files', async () => {
  // Exercise the patched traversal directly without starting a second compiler.
  const utils = new URL('node-utils.js', import.meta.resolve('typedoc'));
  const {glob} = await import(utils.href);
  const root = mkdtempSync(path.join(tmpdir(), 'typedoc-globs-'));
  try {
    for (const dir of ['api', 'cli', 'other']) {
      mkdirSync(path.join(root, dir, 'nested'), {recursive: true});
      writeFileSync(path.join(root, dir, 'nested', 'index.ts'), '');
    }
    const matches = glob(path.join(root, '{api,cli}/**/index.ts'), root);
    expect(matches.toSorted()).toEqual([
      path.join(root, 'api/nested/index.ts'),
      path.join(root, 'cli/nested/index.ts')
    ]);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('GraphQL project matching respects nested includes and excludes', () => {
  const project = new GraphQLProjectConfig({
    name: 'fixture',
    filepath: path.join(tmpdir(), 'graphql.config.js'),
    config: {include: 'src/**/*.graphql', exclude: 'src/generated/**'}
  });
  expect(project.match('src/queries/example.graphql')).toBe(true);
  expect(project.match('src/generated/example.graphql')).toBe(false);
  expect(project.match('src/queries/example.ts')).toBe(false);
});
