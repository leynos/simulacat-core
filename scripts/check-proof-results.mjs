#!/usr/bin/env bun
/**
 * @file Validates the verification records appended by scripts/prove.mjs.
 * Arguments are the run-log path, expected-target inventory path, number of earlier
 * lines to skip and manifest path. Invalid arguments produce usage and exit status 2.
 * The runner also imports readInventory before it lets LemmaScript generate files.
 */

import {readFileSync} from 'node:fs';
import {z} from 'zod';

const sourcePathSchema = z
  .string()
  .regex(/^src\/.+\.ts$/)
  .refine((file) => !file.split('/').includes('..'));
/** Require a non-empty set without silently dropping duplicate entries. */
const uniqueList = (item) =>
  item
    .array()
    .min(1)
    .refine((xs) => new Set(xs).size === xs.length);
const targetListSchema = uniqueList(z.string().min(1));
const expectedTargetsSchema = z
  .record(sourcePathSchema, targetListSchema)
  .refine((targets) => Object.keys(targets).length > 0);
const manifestFilesSchema = uniqueList(sourcePathSchema);
const runLogEntrySchema = z.looseObject({type: z.string(), cmd: z.string(), file: z.string()});
const verificationRecordSchema = z.looseObject({
  type: z.literal('verify'),
  cmd: z.literal('check'),
  file: z.string().min(1),
  stage: z.literal('ok'),
  exit: z.literal(0),
  partial: z.literal(false),
  failed: z.array(z.string()).length(0),
  passed: targetListSchema,
  lsc: z.literal('0.6.23')
});

const filePath = z.string().min(1);
const argumentsSchema = z.tuple([filePath, filePath, z.coerce.number().int().nonnegative(), filePath]);
if (import.meta.main) {
  const parsedArguments = argumentsSchema.safeParse(process.argv.slice(2));
  if (!parsedArguments.success) {
    console.error('Usage: check-proof-results.mjs RUNS_JSONL EXPECTED_TARGETS_JSON START_LINE MANIFEST');
    process.exit(2);
  }
  const [recordsPath, targetsPath, startLine, manifestPath] = parsedArguments.data;
  const expectedTargets = readInventory(targetsPath, manifestPath);
  const records = readAppendedRecords(recordsPath, startLine);
  assertSuccessfulChecks(records, expectedTargets);
  console.log(
    `Verified ${Object.keys(expectedTargets).length} files and all expected targets with LemmaScript 0.6.23.`
  );
}

/**
 * Requires a nonempty target list for every manifest source and vice versa.
 * @param targetsPath JSON inventory path.
 * @param manifestPath LemmaScript source manifest path.
 * @returns Targets indexed by source path.
 * @throws If either file is malformed or the source sets differ.
 * @example readInventory('proofs/expected-targets.json', 'LemmaScript-files.txt')
 */
export function readInventory(targetsPath, manifestPath) {
  const expectedTargets = parseJson(readFileSync(targetsPath, 'utf8'), expectedTargetsSchema, 'target inventory');
  const manifestFiles = readManifest(manifestPath);
  assertInventoriesAgree(manifestFiles, Object.keys(expectedTargets));
  return expectedTargets;
}

/** Parses JSON text with its schema and adds a useful source label to failures. */
function parseJson(contents, schema, label) {
  let value;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}.`, {cause: error});
  }
  return validate(value, schema, label);
}

/** Identifies the input that failed schema validation. */
function validate(value, schema, label) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`Invalid ${label}: ${parsed.error.message}`);
  return parsed.data;
}

/** Reads the source files named by the LemmaScript manifest. */
function readManifest(file) {
  const manifest = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/, 1)[0]);
  return validate(manifest, manifestFilesSchema, `LemmaScript manifest ${file}`);
}

/** Fails when expected targets and manifest inputs do not describe the same files. */
function assertInventoriesAgree(manifest, inventory) {
  const missing = manifest.filter((file) => !inventory.includes(file));
  if (missing.length > 0) throw new Error(`Files missing from expected-target inventory: ${missing.join(', ')}`);
  const extra = inventory.filter((file) => !manifest.includes(file));
  if (extra.length > 0) throw new Error(`Expected-target files missing from manifest: ${extra.join(', ')}`);
}

/**
 * Reads the current run from a shared or newly created verification log.
 * @param file JSONL path.
 * @param offset Number of earlier lines to skip.
 * @returns Parsed records in append order.
 * @example readAppendedRecords('.lemmascript/runs.jsonl', 0)
 */
export function readAppendedRecords(file, offset) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .slice(offset)
    .flatMap((line, index) => (line ? [parseJson(line, runLogEntrySchema, `run-log line ${offset + index + 1}`)] : []));
}

/** Checks successful, complete verification records and every required target. */
function assertSuccessfulChecks(records, targets) {
  for (const [file, expected] of Object.entries(targets)) {
    const entry = records.findLast((record) => record.file === file && record.cmd === 'check');
    if (!entry) throw new Error(`No check record was appended for ${file}`);
    const parsed = verificationRecordSchema.safeParse(entry);
    if (!parsed.success)
      throw new Error(`Verification did not complete successfully for ${file}: ${parsed.error.message}`);
    assertTargets(file, expected, parsed.data.passed);
  }
}

/** Detects unexpected as well as missing targets so inventory drift cannot hide new proofs. */
function assertTargets(file, expected, passed) {
  const unexpected = passed.filter((target) => !expected.includes(target));
  if (unexpected.length > 0) throw new Error(`Unexpected proof targets for ${file}: ${unexpected.join(', ')}`);
  const missing = expected.filter((target) => !passed.includes(target));
  if (missing.length > 0) throw new Error(`Missing proof targets for ${file}: ${missing.join(', ')}`);
}
