/**
 * @file Exercises the proof runner's acceptance boundaries without invoking a solver.
 * Synthetic LemmaScript records drive check-proof-results.mjs. A disposable Git index
 * lets prove.mjs distinguish staged companions from missing, dirty and recovery files.
 */
import {expect, it} from 'bun:test';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const checker = path.resolve('scripts/check-proof-results.mjs');
const source = 'src/example.ts';
const proof = 'proofs/src/example.dfy';
const inventory = 'proofs/expected-targets.json';
const manifest = 'LemmaScript-files.txt';
const success = {
  type: 'verify',
  cmd: 'check',
  file: source,
  lsc: '0.6.23',
  stage: 'ok',
  exit: 0,
  partial: false,
  failed: [],
  passed: ['First', 'Second']
};

/** Supplies a private working directory, including an isolated Git index for tree checks. */
function fixture(run) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'proof-check-'));
  const write = (file, contents) => writeFileSync(path.join(cwd, file), contents);
  const env = {PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1'};
  const execute = (command, args) => spawnSync(command, args, {cwd, env, encoding: 'utf8'});
  try {
    mkdirSync(path.join(cwd, 'proofs/src'), {recursive: true});
    write(inventory, JSON.stringify({[source]: success.passed}));
    write(manifest, `${source} 120\n`);
    return run({write, execute, cwd});
  } finally {
    rmSync(cwd, {force: true, recursive: true});
  }
}

/** Appends record overrides to the complete baseline and invokes the public CLI. */
function check(records, offset = 0, files = [source]) {
  return fixture(({write, execute}) => {
    write(manifest, files.join('\n'));
    write('runs', records.map((entry) => JSON.stringify({...success, ...entry})).join('\n'));
    return execute(process.execPath, ['--no-install', checker, 'runs', inventory, String(offset), manifest]);
  });
}

it('reports usage with a distinct exit status for invalid arguments', () => {
  const result = fixture(({execute}) => execute(process.execPath, ['--no-install', checker]));
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('Usage:');
}, 60_000);

it('uses only the latest appended check for the specified source', () => {
  expect(check([{exit: 1}, {}, {cmd: 'gen'}, {file: 'src/other.ts', exit: 1}], 1).status).toBe(0);
  expect(check([{}, {exit: 1}]).status).toBe(1);
  expect(check([{}], 1).stderr).toContain('No check record');
  expect(check([{}, {cmd: 'gen'}], 1).stderr).toContain('No check record');
  expect(check([{}, {file: 'src/other.ts'}], 1).stderr).toContain('No check record');
}, 60_000);

for (const invalid of [
  {stage: 'verify'},
  {exit: 1},
  {partial: true},
  {failed: ['First']},
  {type: 'compile'},
  {lsc: '0.6.18'},
  {passed: ['First']},
  {passed: [...success.passed, 'Unknown']},
  {passed: [...success.passed, 'First']}
]) {
  it(`rejects incomplete or inconsistent verification: ${JSON.stringify(invalid)}`, () => {
    expect(check([invalid]).status).toBe(1);
  }, 60_000);
}

it('requires the manifest and target inventory to agree in both directions', () => {
  for (const files of [[source, source], ['outside.ts']])
    expect(check([{}], 0, files).stderr).toContain(`Invalid LemmaScript manifest ${manifest}`);
  expect(check([{}], 0, [source, 'src/other.ts']).stderr).toContain('missing from expected-target inventory');
  fixture(({write, execute}) => {
    write(inventory, JSON.stringify({[source]: ['First'], 'src/other.ts': ['Other']}));
    write('runs', JSON.stringify(success));
    const result = execute(process.execPath, ['--no-install', checker, 'runs', inventory, '0', manifest]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing from manifest');
  });
}, 60_000);

it('requires both indexed companions and rejects drift and nested recovery files', () => {
  const runner = JSON.stringify(path.resolve('scripts/prove.mjs'));
  fixture(({write, execute, cwd}) => {
    const git = (...args) => expect(execute('git', args).status).toBe(0);
    const inspect = () =>
      execute(process.execPath, ['--no-install', '-e', `import {assertProofTree} from ${runner}; assertProofTree();`]);
    git('init', '-q');
    for (const file of [proof, `${proof}.gen`]) {
      expect(inspect().stderr).toContain(`Missing proof companion: ${file}`);
      write(file, 'original');
      expect(inspect().stderr).toContain(`Untracked proof companion: ${file}`);
      git('add', file);
    }
    expect(inspect().status).toBe(0);
    write(proof, 'changed');
    expect(inspect().status).toBe(1);
    git('add', proof);
    for (const suffix of ['base', 'merged']) {
      const file = `${proof}.${suffix}`;
      write(file, 'recovery');
      expect(inspect().stderr).toContain(file);
      rmSync(path.join(cwd, file));
    }
  });
}, 60_000);
