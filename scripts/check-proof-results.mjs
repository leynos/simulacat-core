#!/usr/bin/env bun
/** @file Validates LemmaScript verification records against expected targets. */

import {readFileSync} from 'node:fs';
import {z} from 'zod';

const sourcePathSchema = z
  .string()
  .regex(/^src\/.+\.ts$/)
  .refine((file) => !file.split('/').includes('..'));
const targetListSchema = z
  .array(z.string().min(1))
  .min(1)
  .refine((targets) => new Set(targets).size === targets.length);
const expectedTargetsSchema = z
  .record(sourcePathSchema, targetListSchema)
  .refine((targets) => Object.keys(targets).length > 0);
const manifestFilesSchema = z
  .array(sourcePathSchema)
  .min(1)
  .refine((files) => new Set(files).size === files.length);
const runLogEntrySchema = z.looseObject({
  type: z.string(),
  cmd: z.string(),
  file: z.string()
});
const verificationRecordSchema = z.looseObject({
  type: z.literal('verify'),
  cmd: z.literal('check'),
  file: z.string().min(1),
  stage: z.literal('ok'),
  exit: z.literal(0),
  partial: z.literal(false),
  failed: z.array(z.string()).length(0),
  passed: z.array(z.string()),
  lsc: z.literal('0.6.23')
});

const argumentsSchema = z.tuple([
  z.string().min(1),
  z.string().min(1),
  z.coerce.number().int().nonnegative(),
  z.string().min(1)
]);
const parsedArguments = argumentsSchema.safeParse(process.argv.slice(2));
if (!parsedArguments.success) {
  console.error('Usage: check-proof-results.mjs RUNS_JSONL EXPECTED_TARGETS_JSON START_LINE MANIFEST');
  process.exit(2);
}
const [recordsPath, targetsPath, startLine, manifestPath] = parsedArguments.data;
const expectedTargets = parseJson(readFileSync(targetsPath, 'utf8'), expectedTargetsSchema, 'target inventory');
const manifestFiles = readManifest(manifestPath);
assertInventoriesAgree(manifestFiles, Object.keys(expectedTargets));
const records = readAppendedRecords(recordsPath, startLine);
assertSuccessfulChecks(records, expectedTargets);
console.log(`Verified ${Object.keys(expectedTargets).length} files and all expected targets with LemmaScript 0.6.23.`);

/** Parses JSON text with its schema and adds a useful source label to failures. */
function parseJson(contents, schema, label) {
  let value;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}.`, {cause: error});
  }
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
  return manifestFilesSchema.parse(manifest);
}

/** Fails when expected targets and manifest inputs do not describe the same files. */
function assertInventoriesAgree(manifest, inventory) {
  const missingInventory = manifest.filter((file) => !inventory.includes(file));
  if (missingInventory.length > 0) {
    throw new Error(`Manifest files missing from expected-target inventory: ${missingInventory.join(', ')}`);
  }
  const missingManifest = inventory.filter((file) => !manifest.includes(file));
  if (missingManifest.length > 0) {
    throw new Error(`Expected-target files missing from manifest: ${missingManifest.join(', ')}`);
  }
}

/** Parses only the run records appended by this invocation. */
function readAppendedRecords(file, offset) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .slice(offset)
    .filter(Boolean)
    .map((line, index) => parseRunLogLine(line, offset + index + 1));
}

/** Parses one JSONL entry and retains fields needed for record reconciliation. */
function parseRunLogLine(line, lineNumber) {
  let value;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw new Error(`Invalid JSON on appended run-log line ${lineNumber}.`, {cause: error});
  }
  const parsed = runLogEntrySchema.safeParse(value);
  if (!parsed.success) throw new Error(`Invalid run-log entry on line ${lineNumber}: ${parsed.error.message}`);
  return parsed.data;
}

/** Checks successful, complete verification records and every required target. */
function assertSuccessfulChecks(records, targets) {
  for (const [file, expected] of Object.entries(targets)) {
    const entry = records.findLast((record) => record.file === file && record.cmd === 'check');
    if (!entry) throw new Error(`No check record was appended for ${file}`);
    const parsed = verificationRecordSchema.safeParse(entry);
    if (!parsed.success)
      throw new Error(`Verification did not complete successfully for ${file}: ${parsed.error.message}`);
    const missing = expected.filter((target) => !parsed.data.passed.includes(target));
    if (missing.length > 0) throw new Error(`Missing proof targets for ${file}: ${missing.join(', ')}`);
  }
}
