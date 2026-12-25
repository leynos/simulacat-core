/**
 * @file Shares fixtures and assertions between entities.test.ts and entity-conversion.test.ts.
 * buildGithubInitialStore and parseGithubInitialStore prepare seeds. expectFieldsAbsent
 * and requireStoreState check omissions and successful conversion.
 */
import {expect} from 'bun:test';
import {
  type convertInitialStateToStoreState,
  type GitHubInitialStore,
  githubInitialStoreSchema
} from '../../src/store/entities.ts';

type GitHubInitialStoreFixture = {
  users: NonNullable<GitHubInitialStore['users']>;
  installations?: NonNullable<GitHubInitialStore['installations']>;
  organizations: NonNullable<GitHubInitialStore['organizations']>;
  repositories: NonNullable<GitHubInitialStore['repositories']>;
  branches: NonNullable<GitHubInitialStore['branches']>;
  blobs: NonNullable<GitHubInitialStore['blobs']>;
  refs?: NonNullable<GitHubInitialStore['refs']>;
  commits?: NonNullable<GitHubInitialStore['commits']>;
  issues?: NonNullable<GitHubInitialStore['issues']>;
  pullRequests?: NonNullable<GitHubInitialStore['pullRequests']>;
};

type BuildGithubInitialStoreOptions = {
  storeOverrides?: Partial<GitHubInitialStoreFixture>;
  userOverrides?: Partial<GitHubInitialStoreFixture['users'][number]>;
};

/**
 * Builds the minimum input for schema and conversion tests.
 * @param options Overrides for the store and seeded user.
 * @returns A minimal initial state with the overrides applied.
 */
export const buildGithubInitialStore = (options: BuildGithubInitialStoreOptions = {}) => ({
  users: [{login: 'dev', organizations: [], ...options.userOverrides}],
  organizations: [{login: 'test-org'}],
  repositories: [{owner: 'test-org', name: 'test-repo'}],
  branches: [{owner: 'test-org', repo: 'test-repo', name: 'main'}],
  blobs: [],
  ...options.storeOverrides
});

/**
 * Parses fixture overrides through the production schema.
 * @param options Overrides for the store and seeded user.
 * @returns The parsed state.
 * @throws If the assembled seed fails schema validation.
 */
export const parseGithubInitialStore = (options: BuildGithubInitialStoreOptions = {}) =>
  githubInitialStoreSchema.parse(buildGithubInitialStore(options));

type StoreState = ReturnType<typeof convertInitialStateToStoreState>;

/**
 * Expects every named URL field to be absent from a sparse stored entity.
 * @param value Sparse entity under test.
 * @param fields URL properties that must be absent.
 * @throws If the entity contains any listed property.
 */
export const expectFieldsAbsent = <Entity>(value: Entity, fields: readonly string[]) => {
  for (const field of fields) {
    expect(value).not.toHaveProperty(field);
  }
};

/**
 * Narrows a conversion result to a populated store.
 * @param store Result of converting the parsed state.
 * @returns The converted store.
 * @throws Error if conversion returned null.
 */
export const requireStoreState = (store: StoreState) => {
  if (!store) {
    throw new Error('convertInitialStateToStoreState returned null for parsed input');
  }

  return store;
};
