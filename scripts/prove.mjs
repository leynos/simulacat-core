#!/usr/bin/env bun
/** @file Runs the pinned LemmaScript proof acceptance sequence. */

import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {assertAllowedAdditions} from './proof-additions.mjs';

const root = process.cwd();
const toolDirectory = path.resolve(root, 'tools/prove');
const runLog = path.resolve(root, '.lemmascript/runs.jsonl');
const env = {
  ...process.env,
  PATH: `${path.join(toolDirectory, 'node_modules/.bin')}${path.delimiter}${process.env.PATH ?? ''}`
};
const canaryRecordSchema = z.object({
  type: z.literal('verify'),
  cmd: z.literal('check'),
  file: z.literal('canary.ts'),
  stage: z.literal('verify'),
  exit: z.literal(1),
  partial: z.literal(false),
  failed: z.array(z.string()).refine((targets) => targets.includes('canary_ensures')),
  lsc: z.literal('0.6.23')
});
const runLogEntrySchema = z.looseObject({
  type: z.string(),
  cmd: z.string(),
  file: z.string()
});
const sourcePathSchema = z
  .string()
  .regex(/^src\/.+\.ts$/)
  .refine((file) => !file.split('/').includes('..'));
const expectedTargetsSchema = z
  .record(sourcePathSchema, z.array(z.string().min(1)).min(1))
  .refine((inventory) => Object.keys(inventory).length > 0);
const manifestFilesSchema = z
  .array(sourcePathSchema)
  .min(1)
  .refine((files) => new Set(files).size === files.length);

/** Runs a child process with the pinned LemmaScript workspace on PATH. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd: root, env, encoding: 'utf8', ...options});
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  return result;
}

/** Runs a command and throws when it exits unsuccessfully. */
function requireSuccess(command, args, options = {}) {
  const result = run(command, args, options);
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`);
  return result.stdout;
}

/** Counts complete existing JSONL lines before appending this run's results. */
function existingRunCount(file) {
  if (!existsSync(file)) return 0;
  const contents = readFileSync(file, 'utf8');
  if (contents.length === 0) return 0;
  return contents.split(/\r?\n/).length - Number(contents.endsWith('\n'));
}

/** Finds files under a directory that satisfy a filename predicate. */
function findFiles(directory, isMatch) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return findFiles(file, isMatch);
    return isMatch(entry.name) ? [file] : [];
  });
}

/** Checks proof drift and rejects leftover LemmaScript recovery files. */
function assertCleanProofTree() {
  requireSuccess('git', ['diff', '--exit-code', '--', 'proofs']);
  const recoveryFiles = findFiles(
    path.resolve(root, 'proofs'),
    (name) => name.endsWith('.dfy.base') || name.endsWith('.dfy.merged')
  );
  if (recoveryFiles.length > 0) throw new Error(`Proof recovery files remain: ${recoveryFiles.join(', ')}`);
}

/** Checks required proof companions are present and indexed before lsc can create them. */
function assertTrackedProofCompanions() {
  const targetsPath = path.resolve(root, 'proofs/expected-targets.json');
  const targets = expectedTargetsSchema.parse(JSON.parse(readFileSync(targetsPath, 'utf8')));
  const manifestPath = path.resolve(root, 'LemmaScript-files.txt');
  const manifestFiles = manifestFilesSchema.parse(
    readFileSync(manifestPath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split(/\s+/, 1)[0])
  );
  const missingInventory = manifestFiles.filter((file) => !Object.hasOwn(targets, file));
  if (missingInventory.length > 0) {
    throw new Error(`Manifest files missing from expected-target inventory: ${missingInventory.join(', ')}`);
  }
  const missingManifest = Object.keys(targets).filter((file) => !manifestFiles.includes(file));
  if (missingManifest.length > 0) {
    throw new Error(`Expected-target files missing from manifest: ${missingManifest.join(', ')}`);
  }
  Object.keys(targets).forEach((source) => assertSourceCompanionsTracked(source));
}

/** Checks both maintained and generated companions for a source file. */
function assertSourceCompanionsTracked(source) {
  const proofPath = `proofs/${source.replace(/\.ts$/, '.dfy')}`;
  [proofPath, `${proofPath}.gen`].forEach((companion) => assertTrackedCompanion(companion));
}

/** Requires a proof companion to exist in both the worktree and index. */
function assertTrackedCompanion(companion) {
  if (!existsSync(companion)) throw new Error(`Missing proof companion: ${companion}`);
  const result = spawnSync('git', ['ls-files', '--error-unmatch', '--', companion], {encoding: 'utf8'});
  if (result.status !== 0) throw new Error(`Untracked proof companion: ${companion}`);
}

/** Extracts hand-maintained Dafny lines while requiring generated lines to remain intact. */
function proofAdditions(proofPath) {
  const generated = readFileSync(`${proofPath}.gen`, 'utf8').split(/\r?\n/);
  const maintained = readFileSync(proofPath, 'utf8').split(/\r?\n/);
  const additions = [];
  let generatedIndex = 0;
  for (const line of maintained) {
    if (line === generated[generatedIndex]) generatedIndex += 1;
    else additions.push(line);
  }
  if (generatedIndex !== generated.length) {
    throw new Error(`Maintained proof is not additions-only: ${proofPath}`);
  }
  return additions;
}

/** Collects proof additions across all maintained Dafny companions. */
function checkProofAdditions() {
  const proofFiles = findFiles(
    path.resolve(root, 'proofs'),
    (name) => name.endsWith('.dfy') && !name.endsWith('.dfy.gen')
  );
  for (const file of proofFiles) {
    assertAllowedAdditions(proofAdditions(file).join('\n'));
    // Dafny audit returns zero even when it reports a trusted declaration.
    const audit = requireSuccess('dafny', ['audit', file]);
    if (!/^Dafny auditor completed with 0 findings$/m.test(audit)) {
      throw new Error(`Dafny audit did not confirm zero findings for ${file}`);
    }
  }
}

/** Requires the canary failure to come from Dafny disproving its false postcondition. */
function runCanary() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'simulacat-lemmascript-canary-'));
  try {
    writeFileSync(
      path.join(directory, 'lemmascript.json'),
      JSON.stringify(
        {
          'string-semantics': 'javascript-utf16',
          'dafny-library': 'local'
        },
        null,
        2
      )
    );
    writeFileSync(path.join(directory, 'LemmaScript-files.txt'), 'canary.ts 120\n');
    writeFileSync(
      path.join(directory, 'canary.ts'),
      String.raw`//@ ensures \result === n + 2
export function canary(n: number): number {
  return n + 1;
}
`
    );
    const result = run('lsc', ['check', '--backend=dafny', '--slow'], {cwd: directory});
    const output = `${result.stdout}\n${result.stderr}`;
    const verifierRan = /Dafny program verifier finished with \d+ verified, \d+ error/.test(output);
    const postconditionFailed = output.includes('a postcondition could not be proved');
    const failureSignals = [result.status !== 0, verifierRan, postconditionFailed];
    if (!failureSignals.every(Boolean)) {
      throw new Error(`False-postcondition canary behaved unexpectedly (exit ${result.status}).`);
    }
    const runLogPath = path.join(directory, '.lemmascript/runs.jsonl');
    const canaryEntry = readFileSync(runLogPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => runLogEntrySchema.parse(JSON.parse(line)))
      .findLast((entry) => entry.cmd === 'check' && entry.file === 'canary.ts');
    if (!canaryEntry) throw new Error('Canary verification did not append its failure record.');
    const canaryRecord = canaryRecordSchema.safeParse(canaryEntry);
    if (!canaryRecord.success)
      throw new Error(`Canary did not fail its expected proof target: ${canaryRecord.error.message}`);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
}

requireSuccess('bun', ['install', '--frozen-lockfile', '--ignore-scripts'], {cwd: toolDirectory});
const version = requireSuccess('lsc', ['version']).trim();
if (version !== '0.6.23') throw new Error(`Expected LemmaScript 0.6.23, found ${version}`);
const dafnyVersion = requireSuccess('dafny', ['--version']).trim();
if (!dafnyVersion.startsWith('4.11.0')) throw new Error(`Expected Dafny 4.11.0, found ${dafnyVersion}`);
runCanary();

assertTrackedProofCompanions();
const priorLineCount = existingRunCount(runLog);
requireSuccess('lsc', ['check', '--backend=dafny', '--slow']);
assertCleanProofTree();
checkProofAdditions();
requireSuccess('bun', [
  path.resolve(root, 'scripts/check-proof-results.mjs'),
  runLog,
  path.resolve(root, 'proofs/expected-targets.json'),
  String(priorLineCount),
  path.resolve(root, 'LemmaScript-files.txt')
]);
console.log('LemmaScript proof acceptance passed.');
