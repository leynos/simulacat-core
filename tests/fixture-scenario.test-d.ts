/** @file Pins the scenario builder's public input and output types. */
import type {
  buildFixtureScenario,
  FixtureScenarioComposer,
  OrganizationHandle,
  RepositoryHandle,
  ScenarioBlobInput,
  ScenarioIssueInput,
  UserHandle,
  ScenarioRepositoryInput
} from '../src/index.ts';
import type {RefLookup, RefNameResult, simulation} from '../src/index.ts';

declare const scenario: FixtureScenarioComposer;
declare const organization: OrganizationHandle;
declare const user: UserHandle;
declare const repository: RepositoryHandle;

// @ts-expect-error An organization cannot be used as an issue author.
scenario.issue({repository, author: organization, title: 'Wrong actor'});
const plainUser = {kind: 'user', login: 'alice'} as const;
// @ts-expect-error Exact coordinates alone do not brand a user.
const invalidIssue: ScenarioIssueInput = {repository, author: plainUser, title: 'Wrong'};
const invalidRepository: ScenarioRepositoryInput = {
  owner: organization,
  name: 'widgets',
  attributes: {
    // @ts-expect-error The builder owns repository ids.
    id: 4
  }
};
// @ts-expect-error Branch inputs do not accept arbitrary attributes.
scenario.branch({repository, name: 'main', attributes: {protected: true}});
// @ts-expect-error Tags do not accept arbitrary attributes.
scenario.tag({repository, name: 'v1', target: repository.defaultBranch, attributes: {id: 4}});
// @ts-expect-error Blobs do not accept arbitrary attributes.
scenario.blob({repository, path: 'README.md', content: 'text', attributes: {sha: 'x'}});
// @ts-expect-error Blob content is required.
const incompleteBlob: ScenarioBlobInput = {repository, path: 'README.md'};
declare const builtScenario: ReturnType<typeof buildFixtureScenario>;
const initialStateForSimulation: NonNullable<Parameters<typeof simulation>[0]> = {
  initialState: builtScenario.initialState
};
const validIssue: ScenarioIssueInput = {repository, author: user, title: 'Valid'};
void invalidRepository;
void invalidIssue;
void validIssue;
void incompleteBlob;
void initialStateForSimulation;

// @ts-expect-error A successful lookup always carries its store key.
const incompleteLookup: RefLookup = {tag: 'found'};
// @ts-expect-error A normalization error requires a specific reason.
const incompleteRef: RefNameResult = {tag: 'error'};
void incompleteLookup;
void incompleteRef;
