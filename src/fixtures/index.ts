/** @file Public fixture composition, actor and pure policy interfaces. */
export {
  buildFixtureScenario,
  scenarioBranchSha,
  type FixtureScenarioOptions,
  type FixtureScenario,
  type FixtureScenarioComposer
} from './scenario.ts';
export {actorHeaders, anonymousFixtureActor, type FixtureActorHeaders} from './actor-headers.ts';
export {FixtureScenarioError, type FixtureViolation} from './errors.ts';
export type {
  FixtureActor,
  AnonymousFixtureActor,
  OwnerHandle,
  UserHandle,
  OrganizationHandle,
  RepositoryHandle,
  BranchHandle,
  TagHandle,
  BlobHandle,
  IssueHandle,
  PullRequestHandle
} from './handles.ts';
export type {
  ScenarioUserInput,
  ScenarioOrganizationInput,
  ScenarioRepositoryInput,
  ScenarioBranchInput,
  ScenarioTagInput,
  ScenarioBlobInput,
  ScenarioIssueInput,
  ScenarioPullRequestInput
} from './inputs.ts';
export {allocateNumber} from './numbering.ts';
export type {NumberRequest, NumberResult} from '../store/entities/numbering.ts';
export {
  normalizeRefName,
  refLookupName,
  refLookupNameFromRestPath,
  type RefLookup,
  type RefNameResult,
  type RefNameReason,
  type RefObjectType
} from '../store/entities/ref-name.ts';
