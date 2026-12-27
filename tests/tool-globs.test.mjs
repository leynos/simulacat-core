/** @file Exercise both development tools that share the minimatch override. */
import {expect, test} from 'bun:test';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import {GraphQLProjectConfig} from 'graphql-config';
import {z} from 'zod';

const segment = fc.stringMatching(/^[a-z]{1,6}$/);
const nested = fc.array(segment, {minLength: 1, maxLength: 4});
const seed = 171;
const symbol = z.object({name: z.string()});
const entryPoint = z.object({children: z.array(symbol)});
const modules = z.object({children: z.array(entryPoint)});

/** Give every candidate a unique export so omissions and unrelated matches are visible. */
function writeCandidates(root, parts, index) {
  for (const kind of ['api', 'cli', 'other']) {
    const directory = path.join(root, `case${index}`, kind, ...parts);
    mkdirSync(directory, {recursive: true});
    writeFileSync(path.join(directory, 'index.ts'), `export const ${kind}${index} = 1;`);
  }
}

/** Run the same CLI as docs:check, with JSON output to observe selection. */
function documentedExports(root) {
  writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({compilerOptions: {types: []}}));
  const command = path.resolve('node_modules/.bin/typedoc');
  execFileSync(
    command,
    ['--name', 'Fixture', '--treatWarningsAsErrors', '--json', 'result.json', 'case*/{api,cli}/**/index.ts'],
    {cwd: root}
  );
  const result = JSON.parse(readFileSync(path.join(root, 'result.json'), 'utf8'));
  return modules.parse(result).children.flatMap((entry) => entry.children.map((child) => child.name));
}

test('TypeDoc documents both alternatives at every generated depth and excludes siblings', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'typedoc-globs-'));
  try {
    // Batch the generated cases so the suite pays for one compiler startup.
    const paths = [[], ['nested'], ...fc.sample(nested, {seed, numRuns: 8})];
    paths.forEach((parts, index) => writeCandidates(root, parts, index));
    const expected = paths.flatMap((_, index) => [`api${index}`, `cli${index}`]);
    expect(documentedExports(root).toSorted()).toEqual(expected.toSorted());
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}, 30_000);

test('GraphQL project matching respects nested includes and excludes', () => {
  const project = new GraphQLProjectConfig({
    name: 'fixture',
    filepath: path.join(tmpdir(), 'graphql.config.js'),
    config: {include: 'src/**/*.graphql', exclude: 'src/generated/**'}
  });
  fc.assert(
    fc.property(nested, (parts) => {
      const file = [...parts, 'example.graphql'].join('/');
      expect(project.match(`src/queries/${file}`)).toBe(true);
      expect(project.match(`src/generated/${file}`)).toBe(false);
      expect(project.match(`src/queries/${file}.ts`)).toBe(false);
    }),
    {seed, numRuns: 20}
  );
});

// The CLI resolves entry points to absolute paths before discovery, so a
// leading negation needs a separate check at the patched traversal boundary.
test('negation inverts file selection only within reachable alternatives', async () => {
  const utils = new URL('node-utils.js', import.meta.resolve('typedoc'));
  const {glob} = await import(utils.href);
  const root = mkdtempSync(path.join(tmpdir(), 'typedoc-negation-'));
  const directories = ['api', 'cli', 'other', 'internal'];
  const alternatives = fc.subarray(directories, {minLength: 2, maxLength: 3});
  try {
    for (const dir of directories) {
      mkdirSync(path.join(root, dir, 'nested'), {recursive: true});
      for (const file of ['index.ts', 'index.js']) writeFileSync(path.join(root, dir, 'nested', file), '');
    }
    fc.assert(
      fc.property(alternatives, fc.constantFrom('ts', 'js'), (selected, extension) => {
        const pattern = path.join(root, `{${selected.join(',')}}/**/index.${extension}`);
        const other = extension === 'ts' ? 'js' : 'ts';
        const expected = (ext) => selected.map((dir) => path.join(root, dir, 'nested', `index.${ext}`)).toSorted();
        expect(glob(pattern, root).toSorted()).toEqual(expected(extension));
        expect(glob(`!${pattern}`, root).toSorted()).toEqual(expected(other));
      }),
      {seed, numRuns: 20}
    );
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
