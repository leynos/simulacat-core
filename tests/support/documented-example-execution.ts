/**
 * @file Executes users-guide examples from their marked source fences.
 *
 * Integration tests and BDD steps use this runner to install the package,
 * execute selected examples and check their output against the guide contracts.
 */
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {z} from 'zod';
import {handlers} from './documented-example-handlers.ts';
import {
  createExampleFixture,
  removeExampleFixture,
  writeExampleProgram,
  type ExampleFixture
} from './documented-example-fixture.ts';
import {stopExampleProcess, type RunningDocumentedServer} from './documented-examples-process.ts';
import {cleanupExampleResources, type ExampleCleanupObservation} from './documented-example-cleanup.ts';
import {loadUsersGuideExamples, type DocumentedExample} from './documented-examples.ts';
import {rethrowAfterCleanup} from './documented-example-failures.ts';
import type {DocumentedExampleObserver} from './documented-example-observations.ts';

/** Stable identifiers required by the users-guide test contract. */
export const DOCUMENTED_EXAMPLE_IDS = [
  'install-local-package',
  'start-simulator-program',
  'run-simulator-command',
  'query-simulator-with-curl',
  'installed-seeded-server',
  'repository-node-id',
  'fixture-builders',
  'actor-aware-fixture-scenario',
  'seed-collaboration-entities',
  'patch-repository-metadata',
  'mount-api-under-v3',
  'preserve-fixture-url-overrides',
  'repository-store-key',
  'branch-store-key',
  'blob-store-key',
  'simulate-review-reply'
] as const;

/** The finite set of example IDs supported by the runner. */
export type DocumentedExampleId = (typeof DOCUMENTED_EXAMPLE_IDS)[number];

/** A source example whose marker is a member of the supported inventory. */
export interface DocumentedExampleEntry extends DocumentedExample {
  readonly id: DocumentedExampleId;
}

const documentedExampleIds = new Set<string>(DOCUMENTED_EXAMPLE_IDS);

/**
 * Narrows a marker string to the runner's documented inventory.
 * @param value Marker read from a guide fence.
 * @returns Whether the marker names a supported example.
 */
export const isDocumentedExampleId = (value: string): value is DocumentedExampleId => documentedExampleIds.has(value);

/** Reads the supported ID from an example, rejecting markers outside the inventory. */
const documentedExampleIdFor = (example: DocumentedExample): DocumentedExampleId => {
  if (!isDocumentedExampleId(example.id)) {
    throw new Error(`Unsupported documented example identifier "${example.id}"`);
  }

  return example.id;
};

/** Example identifiers exercised by the BDD quick-start scenario. */
export const QUICK_START_EXAMPLE_IDS: readonly DocumentedExampleId[] = [
  'install-local-package',
  'start-simulator-program',
  'run-simulator-command',
  'query-simulator-with-curl'
];

/** Result of executing a selected set of source examples. */
export interface DocumentedExampleRun {
  completedIds: DocumentedExampleId[];
}

/** Prepared consumer fixture retained between setup and scenario steps. */
export interface PreparedDocumentedExamples {
  fixture: ExampleFixture;
  fixturePath?: string;
  examples: DocumentedExample[];
  programPaths: Map<DocumentedExampleId, string>;
  completedIds: DocumentedExampleId[];
  server?: RunningDocumentedServer;
  observer?: DocumentedExampleObserver;
}

/**
 * Executes marked examples sequentially against an installed checkout.
 * @param selectedIds Optional ordered subset of examples.
 * @returns Identifiers whose original document fences completed successfully.
 * @throws Error when markers, handler coverage, package setup, or behaviour fails.
 */
export const runDocumentedExamples = async (
  selectedIds: readonly DocumentedExampleId[] = DOCUMENTED_EXAMPLE_IDS
): Promise<DocumentedExampleRun> => {
  const prepared = await prepareDocumentedExamples(selectedIds);

  try {
    return await runPreparedDocumentedExamples(prepared);
  } finally {
    await cleanupPreparedDocumentedExamples(prepared);
  }
};

/**
 * Installs the local package and type-checks each selected source program.
 * @param selectedIds Ordered examples to prepare, including the install fence.
 * @param observer Optional test-owned collector for completed work and captured outputs.
 * @returns Consumer fixture, generated programs, and completed install ID.
 * @throws Error when the guide, checkout installation, or typecheck fails.
 */
export const prepareDocumentedExamples = async (
  selectedIds: readonly DocumentedExampleId[],
  observer?: DocumentedExampleObserver
): Promise<PreparedDocumentedExamples> => {
  const examples = await loadUsersGuideExamples();
  assertExampleCoverage(examples);
  const selectedExamples = selectExamples(examples, selectedIds);
  const fixture = await createExampleFixture();
  const prepared: PreparedDocumentedExamples = {
    fixture,
    examples: selectedExamples,
    programPaths: new Map(),
    completedIds: []
  };

  if (observer) {
    prepared.observer = observer;
  }

  try {
    await preparePrograms(prepared, selectedExamples);
    const installationExample = selectedExamples.find((example) => example.id === 'install-local-package');

    if (!installationExample) {
      throw new Error('The local package installation fence was not selected');
    }

    await handlers['install-local-package'](prepared, {...installationExample, id: 'install-local-package'});
    prepared.observer?.record({kind: 'completed', id: 'install-local-package'});
    prepared.completedIds.push('install-local-package');
    return prepared;
  } catch (error) {
    const failure: Error = z.instanceof(Error).parse(error);
    return await rethrowAfterCleanup(failure, () => cleanupPreparedDocumentedExamples(prepared));
  }
};

/**
 * Executes prepared examples after the local package installation step.
 * @param prepared Installed consumer and source examples from preparation.
 * @returns All IDs completed by preparation and execution.
 * @throws Error when an example command or observable contract fails.
 */
export const runPreparedDocumentedExamples = async (
  prepared: PreparedDocumentedExamples
): Promise<DocumentedExampleRun> => {
  for (const example of prepared.examples) {
    const id = documentedExampleIdFor(example);
    if (prepared.completedIds.includes(id)) {
      continue;
    }

    await handlers[id](prepared, {...example, id});
    prepared.observer?.record({kind: 'completed', id});
    prepared.completedIds.push(id);
  }

  return {completedIds: [...prepared.completedIds]};
};

/**
 * Stops the owned server and removes the temporary consumer fixture.
 * @param prepared Prepared fixture to dispose.
 * @returns The shared operation that shuts down the server and removes the fixture.
 * @throws Error when the owned server cannot be stopped or fixture removed.
 */
export const cleanupPreparedDocumentedExamples = (prepared: PreparedDocumentedExamples): Promise<void> => {
  return cleanupExampleResources(prepared, {
    fixturePath: prepared.fixture.directory,
    now: () => performance.now(),
    stop: () => stopPreparedServer(prepared),
    remove: () => removePreparedFixture(prepared),
    observe: logCleanupObservation
  });
};

/** Stops the prepared fixture's server and retains its handle if shutdown fails. */
const stopPreparedServer = async (prepared: PreparedDocumentedExamples): Promise<void> => {
  const server = prepared.server;

  if (!server) {
    return;
  }

  await stopExampleProcess(server.process);
  delete prepared.server;
};

/** Removes the consumer directory owned by the prepared fixture. */
const removePreparedFixture = async (prepared: PreparedDocumentedExamples): Promise<void> => {
  await removeExampleFixture(prepared.fixture);
};

/** Reports bounded phase timings and includes shutdown state on failure. */
const logCleanupObservation = (observation: ExampleCleanupObservation): void => {
  const label = `[documented-example-cleanup] ${observation.phase} ${observation.status}`;

  if (observation.status === 'failed') {
    console.error(label, observation);
    return;
  }

  console.info(label, observation);
};

/**
 * Verifies each document marker has exactly one executable handler.
 * @param examples Parsed source examples.
 * @throws Error when the guide and runner inventories differ.
 */
export const assertExampleCoverage = (examples: DocumentedExample[]): void => {
  const sourceIds = examples.map((example) => example.id).toSorted();
  const expectedIds = [...DOCUMENTED_EXAMPLE_IDS].toSorted();
  const handlerIds = Object.keys(handlers).toSorted();
  assert.deepEqual(sourceIds, expectedIds, 'users-guide markers must match the documented contract inventory');
  assert.deepEqual(handlerIds, expectedIds, 'every documented example must have exactly one handler');
};

/** Selects source fences in document order and requires package installation. */
const selectExamples = (examples: DocumentedExample[], ids: readonly DocumentedExampleId[]): DocumentedExample[] => {
  const byId = new Map(examples.map((example) => [example.id, example]));
  const missing = ids.filter((id) => !byId.has(id));

  if (missing.length > 0) {
    throw new Error(`Requested guide examples are missing: ${missing.join(', ')}`);
  }

  if (!ids.includes('install-local-package')) {
    throw new Error('Example execution must include the local package installation fence');
  }

  const selected = new Set<string>(ids);
  return examples.filter((example) => selected.has(example.id));
};

/** Writes selected TypeScript fences unchanged for type-checking and execution. */
const preparePrograms = async (prepared: PreparedDocumentedExamples, examples: DocumentedExample[]): Promise<void> => {
  for (const example of examples) {
    if (example.language !== 'typescript') {
      continue;
    }

    const id = documentedExampleIdFor(example);
    const fileName = id === 'start-simulator-program' ? 'simulation.ts' : `${id}.ts`;
    const path = await writeExampleProgram(prepared.fixture, example, fileName);
    prepared.programPaths.set(id, path);
  }
};
