/** @file Runs each checked users-guide example against the installed package. */
import assert from 'node:assert/strict';
import type {
  DocumentedExampleEntry,
  DocumentedExampleId,
  PreparedDocumentedExamples
} from './documented-example-execution.ts';
import {
  runShellExample,
  runTypeScriptExample,
  startShellExample,
  typeCheckExamples
} from './documented-example-fixture.ts';
import {
  assertActorScenario,
  assertCollaborationEntities,
  assertSimulatedReviewReply,
  assertCurlResponses,
  assertFixtureBuilders,
  assertFixtureUrlOverrides,
  assertMountedApiRoot,
  assertQuickStartRepository,
  assertRepositoryMetadataPatch,
  assertRepositoryNodeId,
  parseJsonDocument,
  parseJsonOutput
} from './documented-example-contracts.ts';
import type {CapturedOutput} from './documented-example-contracts.ts';

type ExampleHandler = (session: PreparedDocumentedExamples, example: DocumentedExampleEntry) => Promise<void>;

/** Executes the guide's checked-out package installation recipe. */
const installLocalPackage: ExampleHandler = async (prepared, example) => {
  await runShellExample(prepared.fixture, example);
  const programs = [...prepared.programPaths.values()];
  await typeCheckExamples(prepared.fixture, programs);
};

/** Checks the startup source fence was written without changing its body. */
const prepareSimulatorProgram: ExampleHandler = async (prepared) => {
  assert.ok(prepared.programPaths.has('start-simulator-program'));
};

/** Executes the documented Bun command and verifies its live server response. */
const runSimulatorCommand: ExampleHandler = async (prepared, example) => {
  prepared.server = await startShellExample(prepared.fixture, example, {PORT: '0'});
  const response = await fetch(`${prepared.server.baseUrl}/repos/acme/awesome-repo`);
  const body = parseJsonDocument(await response.text(), 'run-simulator-command response');
  prepared.observer?.record({kind: 'startup-response', id: 'run-simulator-command', status: response.status, body});
  assert.equal(response.status, 200);
  assertQuickStartRepository(body);
};

/** Executes the curl commands against the port announced by the startup fence. */
const querySimulatorWithCurl: ExampleHandler = async (prepared, example) => {
  assert.ok(prepared.server, 'the startup command must run before curl');
  const result = await runShellExample(prepared.fixture, example, {BASE_URL: prepared.server.baseUrl});
  prepared.observer?.record({kind: 'curl-output', id: 'query-simulator-with-curl', stdout: result.stdout});
  assertCurlResponses({stdout: result.stdout, label: 'query-simulator-with-curl'});
};

/** Executes a TypeScript fence and returns its final output and diagnostic label. */
const executeProgram = async (
  prepared: PreparedDocumentedExamples,
  example: DocumentedExampleEntry
): Promise<CapturedOutput> => {
  const {id} = example;
  const path = prepared.programPaths.get(id);

  if (!path) {
    throw new Error(`No generated TypeScript program exists for ${id}`);
  }

  const result = await runTypeScriptExample(prepared.fixture, {path, exampleId: id});
  prepared.observer?.record({kind: 'typescript-output', id, stdout: result.stdout});
  return {stdout: result.stdout, label: id};
};

/** Executes the canonical repository node-ID example. */
const checkRepositoryNodeId: ExampleHandler = async (prepared, example) => {
  assertRepositoryNodeId(await executeProgram(prepared, example));
};

/** Executes and checks the six parsed fixture builder results. */
const checkFixtureBuilders: ExampleHandler = async (prepared, example) => {
  assertFixtureBuilders(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Exercises seeded collaboration routes and GraphQL fields over HTTP. */
const checkCollaborationEntities: ExampleHandler = async (prepared, example) => {
  assertCollaborationEntities(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Executes a seeded inline reply and verifies its persisted read-back. */
const checkSimulatedReviewReply: ExampleHandler = async (prepared, example) => {
  assertSimulatedReviewReply(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Exercises persisted repository metadata through REST and GraphQL reads. */
const checkRepositoryMetadataPatch: ExampleHandler = async (prepared, example) => {
  assertRepositoryMetadataPatch(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Checks request-derived API URLs under the configured v3 mount. */
const checkMountedApiRoot: ExampleHandler = async (prepared, example) => {
  assertMountedApiRoot(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Checks seeded URLs override the host-derived repository URLs. */
const checkFixtureUrlOverrides: ExampleHandler = async (prepared, example) => {
  assertFixtureUrlOverrides(parseJsonOutput(await executeProgram(prepared, example)));
};

/** Checks the narrowed repository helper returns its canonical key. */
const checkRepositoryStoreKey: ExampleHandler = async (prepared, example) => {
  const output = await executeProgram(prepared, example);
  assert.equal(output.stdout.trim(), 'acme/awesome-repo');
};

/** Checks the narrowed branch helper returns its canonical key. */
const checkBranchStoreKey: ExampleHandler = async (prepared, example) => {
  const output = await executeProgram(prepared, example);
  assert.equal(output.stdout.trim(), 'acme/awesome-repo:main');
};

/** Checks the narrowed blob helper returns its path-based canonical key. */
const checkBlobStoreKey: ExampleHandler = async (prepared, example) => {
  const output = await executeProgram(prepared, example);
  assert.equal(output.stdout.trim(), 'acme/awesome-repo:README.md');
};

/** Dispatches every supported marker to its runtime contract. */
export const handlers: Record<DocumentedExampleId, ExampleHandler> = {
  'install-local-package': installLocalPackage,
  'start-simulator-program': prepareSimulatorProgram,
  'run-simulator-command': runSimulatorCommand,
  'query-simulator-with-curl': querySimulatorWithCurl,
  'installed-seeded-server': async (prepared, example) => {
    assertQuickStartRepository(parseJsonOutput(await executeProgram(prepared, example)));
  },
  'repository-node-id': checkRepositoryNodeId,
  'actor-aware-fixture-scenario': async (prepared, example) => {
    assertActorScenario(parseJsonOutput(await executeProgram(prepared, example)));
  },
  'fixture-builders': checkFixtureBuilders,
  'seed-collaboration-entities': checkCollaborationEntities,
  'simulate-review-reply': checkSimulatedReviewReply,
  'patch-repository-metadata': checkRepositoryMetadataPatch,
  'mount-api-under-v3': checkMountedApiRoot,
  'preserve-fixture-url-overrides': checkFixtureUrlOverrides,
  'repository-store-key': checkRepositoryStoreKey,
  'branch-store-key': checkBranchStoreKey,
  'blob-store-key': checkBlobStoreKey
};
