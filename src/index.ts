/**
 * @file Public entry point for building and seeding a Simulacat Core server.
 *
 * Call simulation with fixture options to compose the store and HTTP adapters.
 * Consumers can opt into discussion routes and observe requests without
 * importing internal modules.
 */
import {
  createFoundationSimulationServer,
  type SimulationHandlers,
  type FoundationSimulator,
  type SimulationStore as FoundationSimulationStore
} from '@simulacrum/foundation-simulator';

import {
  type ExtendedSimulationStore,
  type ExtendedStoreConfig,
  extendStore as mergeStoreConfig,
  type GitHubExtendStoreInput
} from './store/index.ts';
import {extendRouter} from './extend-api.ts';
import {assertPrivateTransport} from './middleware/upstream-debug.ts';
import {commentsSchema, type CommentsOptions} from './rest/comment-options.ts';
import type {RequestObservation} from './http/comment-routes.ts';
import {openapi} from './rest/index.ts';
import {type GitHubInitialStore, githubInitialStoreSchema} from './store/entities.ts';
import type {SchemaFile} from './utils.ts';

/**
 * The seed data accepted by {@link simulation} before schema validation.
 *
 * This stays a type alias rather than an interface extending
 * `GitHubInitialStore`: TypeDoc expands an interface's inherited properties
 * and requires each schema-generated field to be documented, which the
 * schema type cannot supply. The alias keeps the TypeDoc surface at the
 * documented name.
 */
// oxlint-disable-next-line deslop/no-pass-through-type-alias -- TypeDoc expands an extending interface into undocumented inherited properties.
export type InitialState = GitHubInitialStore;

type FoundationRouter = Parameters<
  NonNullable<Parameters<typeof createFoundationSimulationServer>[0]['extendRouter']>
>[0];

/** Configuration options accepted by {@link simulation}. */
export type GitHubSimulatorArgs = {
  /** Seed data validated against `githubInitialStoreSchema` before use. */
  initialState?: GitHubInitialStore;
  /** Optional isolated comment fixtures and controls. */
  comments?: CommentsOptions;
  /** Redacted REST request observation. */
  onRequest?: (event: RequestObservation) => void;
  /** Base URL the simulated GitHub REST and GraphQL APIs are served from. */
  apiUrl?: string;
  /** OpenAPI schema file or inline schema used to generate REST handlers. */
  apiSchema?: SchemaFile | string;
  /** Hooks for extending the simulated store, REST handlers, and router. */
  extend?: {
    /** Additional store slices merged into the GitHub simulation store. */
    extendStore?: GitHubExtendStoreInput;
    /** Builds extra OpenAPI-backed handlers from the extended store. */
    openapiHandlers?: (simulationStore: ExtendedSimulationStore) => SimulationHandlers;
    /** Registers extra routes on the underlying foundation router. */
    extendRouter?: (router: FoundationRouter, simulationStore: ExtendedSimulationStore) => void;
  };
};

// derive the concrete generic parameters from the exported ExtendedSimulationStore
type _GitHubSchema =
  ExtendedSimulationStore extends FoundationSimulationStore<infer S, infer _A, infer _Sel> ? S : never;
type _GitHubActions =
  ExtendedSimulationStore extends FoundationSimulationStore<infer _S, infer A, infer _Sel> ? A : never;
type _GitHubSelectors =
  ExtendedSimulationStore extends FoundationSimulationStore<infer _S, infer _A, infer Sel> ? Sel : never;

/** Register a payload-free action before foundation builds its action table. */
function privateStore(config: ExtendedStoreConfig): ExtendedStoreConfig {
  const actions = config.actions;
  if (!actions) throw new Error('Missing simulator actions');
  return {
    ...config,
    logs: false,
    actions: (args) => ({
      ...actions(args),
      simulationLog: () => ({type: 'simulacat/request-observed'})
    })
  };
}

/** Validate fixtures and prevent upstream tracing before constructing the listener. */
function prepareSimulation(args: GitHubSimulatorArgs) {
  const comments = args.comments === undefined ? undefined : commentsSchema.parse(args.comments);
  const parsedInitialState = args.initialState ? githubInitialStoreSchema.parse(args.initialState) : undefined;
  const seeds = comments && {issueComments: comments.issueComments, reviewComments: comments.reviewComments};
  const extendStoreConfig = mergeStoreConfig(parsedInitialState, args.extend?.extendStore, seeds);
  const protectedMode = Boolean(comments || args.onRequest);
  if (protectedMode) assertPrivateTransport();

  return {
    comments,
    parsedInitialState,
    extendStore: protectedMode ? privateStore(extendStoreConfig) : extendStoreConfig
  };
}

/**
 * Builds a GitHub API simulation server from seeded state and optional
 * extensions.
 *
 * @example
 * ```ts
 * const app = simulation({
 *   initialState: {
 *     users: [{login: 'octocat', organizations: []}],
 *     organizations: [{login: 'frontside'}],
 *     repositories: [{owner: 'frontside', name: 'simulacat'}],
 *     branches: [{owner: 'frontside', repo: 'simulacat', name: 'main'}],
 *     blobs: []
 *   }
 * });
 * ```
 *
 * @param args Optional simulator configuration including initial store state,
 * API URL, schema file, and extension hooks.
 * @returns A running {@link FoundationSimulator} instance.
 * @throws {ZodError} When `args.initialState` is present but does not satisfy
 * the initial store schema.
 * @throws Error when protected requests would be exposed by upstream tracing.
 */
export const simulation = (args: GitHubSimulatorArgs = {}): FoundationSimulator<ExtendedSimulationStore> => {
  const {comments, parsedInitialState, extendStore} = prepareSimulation(args);
  const apiRoot = args.apiUrl ?? '/';
  return createFoundationSimulationServer<_GitHubSchema, _GitHubActions, _GitHubSelectors>({
    port: 3300, // default port
    simulationContextPage: '/simulation',
    extendStore,
    extendRouter: extendRouter(args.extend?.extendRouter, apiRoot, comments, args.onRequest),
    openapi: openapi(parsedInitialState, apiRoot, args.apiSchema ?? 'api.github.com.json', args.extend?.openapiHandlers)
  })();
};

export {
  buildBranchFixture,
  buildCommitFixture,
  buildIssueFixture,
  buildPullRequestFixture,
  buildRefFixture,
  buildRepositoryFixture,
  type BranchFixtureInput,
  type CommitFixtureInput,
  type IssueFixtureInput,
  type PullRequestFixtureInput,
  type RefFixtureInput,
  type RepositoryFixtureInput
} from './store/builders.ts';
export {
  githubBlobSchema,
  githubBranchSchema,
  githubCommitSchema,
  githubIssueSchema,
  githubOrganizationSchema,
  githubPullRequestSchema,
  githubRefSchema,
  githubRepositorySchema,
  githubUserSchema,
  type GitHubCommit,
  type GitHubIssue,
  type GitHubPullRequest,
  type GitHubRef
} from './store/entities.ts';
export {
  blobStoreKey,
  branchStoreKey,
  commitNodeId,
  commitStoreKey,
  issueNodeId,
  issueStoreKey,
  parseBranchStoreKey,
  parseBlobStoreKey,
  parseCommitStoreKey,
  parseIssueStoreKey,
  parsePullRequestStoreKey,
  parseRefStoreKey,
  parseRepositoryStoreKey,
  pullRequestNodeId,
  pullRequestStoreKey,
  refNodeId,
  refStoreKey,
  repositoryNodeId,
  repositoryStoreKey
} from './store/keys.ts';
export {buildDomainActions, createEntityUpdateThunk, type DomainActionArgs} from './store/actions/index.ts';
export {dispatchWrite} from './store/actions/dispatch.ts';
export {
  applyRepositoryUpdate,
  isRepositoryWritableField,
  REPOSITORY_WRITABLE_FIELDS,
  type RepositoryWritableField,
  type UpdateRepositoryCommand
} from './store/actions/repository.ts';
export {buildUpdateRepositoryCommand, type BuildUpdateRepositoryCommandInput} from './rest/repository-patch.ts';
export {updateRepositoryUseCase, type UpdateRepositoryResult} from './store/actions/repository-use-case.ts';

export type {CommentsOptions} from './rest/comment-options.ts';
export type {RequestObservation} from './http/comment-routes.ts';
export {createRequestLog} from './middleware/request-observation.ts';

export {
  buildFixtureScenario,
  scenarioBranchSha,
  type FixtureScenarioOptions,
  type FixtureScenario,
  type FixtureScenarioComposer,
  actorHeaders,
  anonymousFixtureActor,
  type FixtureActorHeaders,
  FixtureScenarioError,
  type FixtureViolation,
  type FixtureActor,
  type AnonymousFixtureActor,
  type OwnerHandle,
  type UserHandle,
  type OrganizationHandle,
  type RepositoryHandle,
  type BranchHandle,
  type TagHandle,
  type BlobHandle,
  type IssueHandle,
  type PullRequestHandle,
  type ScenarioUserInput,
  type ScenarioOrganizationInput,
  type ScenarioRepositoryInput,
  type ScenarioBranchInput,
  type ScenarioTagInput,
  type ScenarioBlobInput,
  type ScenarioIssueInput,
  type ScenarioPullRequestInput,
  allocateNumber,
  type NumberRequest,
  type NumberResult,
  normalizeRefName,
  refLookupName,
  refLookupNameFromRestPath,
  type RefLookup,
  type RefNameResult,
  type RefNameReason,
  type RefObjectType
} from './fixtures/index.ts';
