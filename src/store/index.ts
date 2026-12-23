/**
 * @file Store schema, selectors, and extension wiring for GitHub fixtures.
 *
 * The simulation entry point builds one store per listener here. Fixture tables
 * and caller extensions share a schema so handlers can query the effective
 * state.
 */
import type {
  SimulationStore,
  ExtendSimulationSchema,
  ExtendSimulationSchemaInput,
  ExtendSimulationActions,
  ExtendSimulationActionsInput,
  ExtendSimulationSelectors,
  ExtendSimulationSelectorsInput,
  AnyState,
  ExtendSimulationActionsInputLoose,
  ExtendSimulationSelectorsInputLoose,
  ExtendStoreConfig
} from '@simulacrum/foundation-simulator';
import type {ActionWithPayload} from 'starfx';
import {
  convertInitialStateToStoreState,
  type GitHubStore,
  type GitHubBlob,
  type GitHubOrganization,
  type GitHubRepository,
  type GitHubUser,
  type GitHubBranch,
  type GitHubAppInstallation,
  type GitHubRef,
  type GitHubCommit,
  type GitHubIssue,
  type GitHubPullRequest
} from './entities.ts';
import {buildDomainActions} from './actions/index.ts';
import {createCommentAction} from './actions/comment.ts';
import type {Comment, CommentSeeds} from './comments.ts';
import {validateInitialCommentSeeds, validateExtendedCommentSeeds} from './comment-seeding.ts';
import {buildEarlyEntitySelectors, type EarlyEntitySelectorArgs} from './early-entity-selectors.ts';
import {branchStoreKey, repositoryStoreKey} from './keys.ts';
import {
  resolveRepositoryOwner,
  type GitHubAppInstallationWithAccount,
  type GitHubOrganizationWithRepositories,
  type GitHubRepositoryWithOrganizationOwner
} from './owner-types.ts';
export type {
  GitHubAppInstallationWithAccount,
  GitHubOrganizationWithRepositories,
  GitHubRepoOwner,
  GitHubPublicUserOwner,
  GitHubRepositoryOwner,
  GitHubRepositoryWithOrganizationOwner
} from './owner-types.ts';

/** Stateless parameter-extractor selectors, hoisted outside inputSelectors
 * to keep its cyclomatic complexity within acceptable bounds. */
const selectOwnerParam = (_state: AnyState, owner: string): string => owner;
const selectRepoParam = (_state: AnyState, _owner: string, repo: string): string => repo;
const selectShaOrPathParam = (_state: AnyState, _owner: string, _repo: string, shaOrPath: string): string => shaOrPath;

/** Returns `slice.table` options for one seeded store table. */
const tableOptions = <K extends keyof NonNullable<ReturnType<typeof convertInitialStateToStoreState>>>(
  storeInitialState: ReturnType<typeof convertInitialStateToStoreState>,
  key: K
) => {
  if (!storeInitialState) return {};
  return {initialState: storeInitialState[key]};
};

type ExtendedSchema = ReturnType<typeof inputSchema>;
type ExtendActions = typeof inputActions;
type ExtendSelectors = typeof inputSelectors;

// Concrete, exported types for downstream consumers to import and use
// when they need to reference the GitHub package's store generics.
export type GitHubSchema = ReturnType<ExtendedSchema>;
export type GitHubActions = ReturnType<ExtendActions>;
export type GitHubSelectors = ReturnType<ExtendSelectors>;

/**
 * Caller-supplied store action extensions.
 *
 * Every starfx thunk is a callable action creator, so the extension slot is
 * typed by the creator's owner contract rather than `Record<string, unknown>`.
 * The rest parameter stays `never[]` so creators with any payload shape (or
 * none) remain assignable without discarding their return contract.
 */
type ActionCreator = (...args: never[]) => ActionWithPayload<unknown>;

/** Caller-supplied store action extensions keyed by action name. */
export type GitHubActionExtensions = Record<string, ActionCreator>;

export type ExtendedSimulationStore = SimulationStore<GitHubSchema, GitHubActions, GitHubSelectors>;

/**
 * Public type for consumers of this package to declare the shape of an
 * `extendStore` argument. This wires the foundation `ExtendStoreConfig`
 * generics to the concrete GitHub schema/actions/selectors types so callers
 * get accurate typing when they provide schema/actions/selectors extensions.
 */
export type GitHubExtendStoreInput = Omit<
  ExtendStoreConfig<GitHubSchema, GitHubActions & GitHubActionExtensions, GitHubSelectors>,
  'schema'
> & {
  schema?: ExtendSimulationSchemaInput<GitHubSchema>;
};

/** Creates the base store schema and seeds it from parsed initial state. */
const inputSchema =
  <T>(initialState?: GitHubStore, extendedSchema?: ExtendSimulationSchemaInput<T>, comments?: CommentSeeds) =>
  ({slice}: ExtendSimulationSchema) => {
    const storeInitialState = convertInitialStateToStoreState(initialState);
    const extended = extendedSchema ? extendedSchema({slice}) : {};
    const slices = {
      users: slice.table<GitHubUser>(tableOptions(storeInitialState, 'users')),
      installations: slice.table<GitHubAppInstallation>(tableOptions(storeInitialState, 'installations')),
      repositories: slice.table<GitHubRepository>(tableOptions(storeInitialState, 'repositories')),
      branches: slice.table<GitHubBranch>(tableOptions(storeInitialState, 'branches')),
      organizations: slice.table<GitHubOrganization>(tableOptions(storeInitialState, 'organizations')),
      blobs: slice.table<GitHubBlob>(tableOptions(storeInitialState, 'blobs')),
      refs: slice.table<GitHubRef>(tableOptions(storeInitialState, 'refs')),
      commits: slice.table<GitHubCommit>(tableOptions(storeInitialState, 'commits')),
      issues: slice.table<GitHubIssue>(tableOptions(storeInitialState, 'issues')),
      pullRequests: slice.table<GitHubPullRequest>(tableOptions(storeInitialState, 'pullRequests')),
      issueComments: slice.table<Comment>({
        initialState: Object.fromEntries((comments?.issueComments ?? []).map((item) => [String(item.id), item]))
      }),
      reviewComments: slice.table<Comment>({
        initialState: Object.fromEntries((comments?.reviewComments ?? []).map((item) => [String(item.id), item]))
      }),
      ...extended
    };
    return slices;
  };

/** Returns the package's built-in action set before caller extensions. */
const inputActions = (args: ExtendSimulationActions<ExtendedSchema>) => ({
  ...buildDomainActions(args),
  createComment: createCommentAction({
    thunks: args.thunks,
    update: args.schema.update,
    users: args.schema.users,
    repositories: args.schema.repositories,
    issues: args.schema.issues,
    pullRequests: args.schema.pullRequests,
    issueComments: args.schema.issueComments,
    reviewComments: args.schema.reviewComments
  })
});

/** Merges built-in actions with caller-provided extensions. */
const extendActions =
  (
    extendedActions?: ExtendSimulationActionsInputLoose<GitHubActions & GitHubActionExtensions, GitHubSchema>,
    checkSeeds = false
  ) =>
  (args: ExtendSimulationActions<ExtendedSchema>) => {
    if (checkSeeds) validateExtendedCommentSeeds(args.schema);
    const base = inputActions(args);
    if (!extendedActions) return base;
    // Caller extensions are merged first so the built-in action set always
    // wins on a name collision; `Partial<Actions> | Actions` is the owner
    // contract supplied by the foundation simulator's loose input type.
    return Object.assign({}, extendedActions(args), base);
  };

type RepositoryWithOwnerSchema = Pick<
  ExtendSimulationSelectors<ExtendedSchema>['schema'],
  'organizations' | 'repositories' | 'users'
>;

/** Builds a keyed repository selector that projects its user or organization owner. */
const buildRepositoryWithOwnerSelector = (schema: RepositoryWithOwnerSchema) => {
  return (state: AnyState, owner: string, name: string): GitHubRepositoryWithOrganizationOwner | undefined => {
    const repository = schema.repositories.selectTable(state)[repositoryStoreKey({owner, name})];
    if (!repository) return undefined;
    const organizations = schema.organizations.selectTable(state);
    const users = schema.users.selectTable(state);
    return {
      ...repository,
      id: Number(repository.id),
      owner: resolveRepositoryOwner(organizations, users, repository.owner)
    };
  };
};

/** Builds selectors that join organizations and repositories. */
const buildOrganisationSelectors = ({createSelector, schema}: ExtendSimulationSelectors<ExtendedSchema>) => {
  const allGithubOrganizations: (state: AnyState) => GitHubOrganizationWithRepositories[] = createSelector(
    schema.organizations.selectTableAsList,
    schema.repositories.selectTableAsList,
    (ghOrgs, repos) => {
      return ghOrgs.map((ghOrg) => {
        const repositories = repos.filter((r) => r.owner === ghOrg.login);
        return {...ghOrg, repositories};
      });
    }
  );

  const allReposWithOrgs: (state: AnyState, org?: string) => GitHubRepositoryWithOrganizationOwner[] | undefined =
    createSelector(
      schema.repositories.selectTableAsList,
      schema.organizations.selectTable,
      schema.users.selectTable,
      (_: AnyState, org?: string) => org,
      (allRepos, orgMap, userMap, org) => {
        if (org && !orgMap[org]) return;
        const repos = org ? allRepos.filter((r) => r.owner === org) : allRepos;
        return repos.map((repo) => {
          return {
            ...repo,
            id: Number(repo.id),
            owner: resolveRepositoryOwner(orgMap, userMap, repo.owner)
          };
        });
      }
    );

  const getRepositoryWithOwner = buildRepositoryWithOwnerSelector(schema);

  return {allGithubOrganizations, allReposWithOrgs, getRepositoryWithOwner};
};

/** Resolves the GitHub organisation account for an app installation. */
const resolveInstallationAccount = (
  orgs: GitHubOrganization[],
  repos: GitHubRepository[],
  appInstall: GitHubAppInstallation,
  repo?: string
): GitHubOrganization | undefined => {
  if (repo) {
    const repoData = repos.find((r) => r.owner === appInstall.account && r.name === repo);
    return repoData ? orgs.find((o) => o.login === repoData.owner) : undefined;
  }
  return orgs.find((o) => o.login === appInstall.account);
};

/** Builds selectors that resolve GitHub App installations. */
const buildInstallationSelectors = ({createSelector, schema}: ExtendSimulationSelectors<ExtendedSchema>) => {
  const getAppInstallation: (
    state: AnyState,
    org: string,
    repo?: string
  ) => GitHubAppInstallationWithAccount | undefined = createSelector(
    schema.installations.selectTableAsList,
    schema.organizations.selectTableAsList,
    schema.repositories.selectTableAsList,
    (_state: AnyState, org: string, _repo?: string) => org,
    (_state: AnyState, _org: string, repo?: string) => repo,
    // biome-ignore lint/complexity/useMaxParams: selector API passes derived inputs positionally.
    (installations, orgs, repos, org, repo) => {
      const appInstall = installations.find((install) => install.account === org);
      if (!appInstall) return;
      const account = resolveInstallationAccount(orgs, repos, appInstall, repo);
      if (!account) return;
      return {
        ...appInstall,
        account: {...account},
        target_id: account.id,
        target_type: account.type
      };
    }
  );

  return {getAppInstallation};
};

/** Builds selectors that resolve repositories and branches. */
const buildRepositorySelectors = ({createSelector, schema}: ExtendSimulationSelectors<ExtendedSchema>) => {
  const getRepository = (state: AnyState, owner: string, name: string): GitHubRepository | undefined => {
    const key = repositoryStoreKey({owner, name});
    return schema.repositories.selectTable(state)[key];
  };

  const getBranch = (state: AnyState, owner: string, repo: string, name: string): GitHubBranch | undefined => {
    const key = branchStoreKey({owner, repo, name});
    return schema.branches.selectTable(state)[key];
  };

  const listBranchesForRepository: (state: AnyState, owner: string, repo: string) => GitHubBranch[] = createSelector(
    schema.branches.selectTableAsList,
    selectOwnerParam,
    selectRepoParam,
    (branches, owner, repo) => branches.filter((branch) => branchStoreKey(branch).startsWith(`${owner}/${repo}:`))
  );

  return {getRepository, getBranch, listBranchesForRepository};
};

/** Builds selectors that resolve repository blobs. */
const buildBlobSelectors = ({createSelector, schema}: ExtendSimulationSelectors<ExtendedSchema>) => {
  const getBlob: (state: AnyState, owner: string, repo: string, sha_or_path: string) => GitHubBlob | undefined =
    createSelector(
      schema.blobs.selectTableAsList,
      selectOwnerParam,
      selectRepoParam,
      selectShaOrPathParam,
      (blobs, owner, repo, sha_or_path) => {
        const blob = blobs.find(
          (blob) =>
            blob.owner === owner && blob.repo === repo && (blob.path === sha_or_path || blob.sha === sha_or_path)
        );
        return blob;
      }
    );

  const getBlobAtOwnerRepo: (state: AnyState, owner: string, repo: string) => GitHubBlob[] = createSelector(
    schema.blobs.selectTableAsList,
    selectOwnerParam,
    selectRepoParam,
    (blobs, owner, repo) => {
      const blob = blobs.filter((blob) => blob.owner === owner && blob.repo === repo);
      return blob;
    }
  );

  return {getBlob, getBlobAtOwnerRepo};
};

/** Selects the early-entity table seams from the generated store schema. */
const earlyEntitySelectorArgs = (args: ExtendSimulationSelectors<ExtendedSchema>): EarlyEntitySelectorArgs => ({
  createSelector: args.createSelector,
  schema: {
    refs: args.schema.refs,
    commits: args.schema.commits,
    issues: args.schema.issues,
    pullRequests: args.schema.pullRequests
  }
});

/** Creates the built-in selector suite used by REST and GraphQL handlers. */
const inputSelectors = (args: ExtendSimulationSelectors<ExtendedSchema>) => {
  return {
    ...buildOrganisationSelectors(args),
    ...buildInstallationSelectors(args),
    ...buildRepositorySelectors(args),
    ...buildBlobSelectors(args),
    ...buildEarlyEntitySelectors(earlyEntitySelectorArgs(args))
  };
};

/** Merges built-in selectors with caller-provided selector extensions. */
const extendSelectors =
  (extendedSelectors?: ExtendSimulationSelectorsInputLoose<GitHubSelectors, GitHubSchema>) =>
  (args: ExtendSimulationSelectors<ExtendedSchema>) => {
    const base = inputSelectors(args);
    if (!extendedSelectors) return base;
    // Caller selectors are merged last so an extension can override a built-in
    // selector by name; this mirrors the `openapiHandlers` seam, where callers
    // may replace built-in operations.
    return Object.assign({}, base, extendedSelectors(args));
  };

/** Store extension configuration consumed by the foundation simulator. */
export interface ExtendedStoreConfig {
  schema: ExtendSimulationSchemaInput<GitHubSchema>;
  actions?: ExtendSimulationActionsInput<GitHubActions, GitHubSchema>;
  selectors?: ExtendSimulationSelectorsInput<GitHubSelectors, GitHubSchema>;
  logs?: boolean;
}

/**
 * Builds the store extension configuration consumed by the foundation
 * simulator.
 *
 * @example
 * ```ts
 * const storeConfig = extendStore(parsedInitialState);
 * ```
 */
export const extendStore = (
  initialState: GitHubStore | undefined,
  extended?: GitHubExtendStoreInput,
  comments?: CommentSeeds
): ExtendedStoreConfig => {
  const hasExtensions = Boolean(extended?.schema);
  validateInitialCommentSeeds(initialState, comments, hasExtensions);
  const config: ExtendedStoreConfig = {
    actions: extendActions(extended?.actions, Boolean(comments && hasExtensions)),
    selectors: extendSelectors(extended?.selectors),
    schema: inputSchema(initialState, extended?.schema, comments)
  };
  if (extended?.logs !== undefined) return {...config, logs: extended.logs};
  return config;
};
