/** @file Validates strict, caller-owned inputs to the fixture composer. */
import {z} from 'zod';
import {type BranchHandle, handle, type OrganizationHandle, type RepositoryHandle, type UserHandle} from './handles.ts';
import {blobPathSchema, loginSchema, refNameSchema, repositoryNameSchema, titleSchema} from './coordinates.ts';
import {validNumber} from './numbering.ts';

const userHandleStructure = z.strictObject({kind: z.literal('user'), login: loginSchema});
const userHandleSchema: z.ZodType<UserHandle, UserHandle> = z
  .custom<UserHandle>((value) => userHandleStructure.safeParse(value).success)
  .transform(({login}) => handle('user', {login}));
const organizationHandleStructure = z.strictObject({kind: z.literal('organization'), login: loginSchema});
const organizationHandleSchema: z.ZodType<OrganizationHandle, OrganizationHandle> = z
  .custom<OrganizationHandle>((value) => organizationHandleStructure.safeParse(value).success)
  .transform(({login}) => handle('organization', {login}));
const ownerHandleSchema = z.union([userHandleSchema, organizationHandleSchema]);
const branchHandleStructure = z.strictObject({
  kind: z.literal('branch'),
  owner: loginSchema,
  repo: repositoryNameSchema,
  name: refNameSchema
});
const branchHandleSchema: z.ZodType<BranchHandle, BranchHandle> = z
  .custom<BranchHandle>((value) => branchHandleStructure.safeParse(value).success)
  .transform(({owner, repo, name}) => handle('branch', {owner, repo, name}));
const repositoryHandleStructure = z.strictObject({
  kind: z.literal('repository'),
  owner: loginSchema,
  name: repositoryNameSchema,
  defaultBranch: branchHandleSchema
});
const repositoryHandleSchema: z.ZodType<RepositoryHandle, RepositoryHandle> = z
  .custom<RepositoryHandle>((value) => repositoryHandleStructure.safeParse(value).success)
  .transform(({owner, name, defaultBranch}) => handle('repository', {owner, name, defaultBranch}));

const featureAttributeSchema = z.strictObject({status: z.string()});
const securityAttributesSchema = z.strictObject({
  advanced_security: featureAttributeSchema.optional(),
  secret_scanning: featureAttributeSchema.optional(),
  secret_scanning_push_protection: featureAttributeSchema.optional(),
  secret_scanning_non_provider_patterns: featureAttributeSchema.optional()
});

const userAttributesSchema = z.strictObject({bio: z.string().optional()});
const organizationAttributesSchema = z.strictObject({description: z.string().optional()});
const repositoryAttributesSchema = z.strictObject({
  description: z.string().optional(),
  homepage: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  topics: z.array(z.string()).min(1).optional(),
  license: z.record(z.string(), z.string()).nullable().optional(),
  is_template: z.boolean().optional(),
  has_issues: z.boolean().optional(),
  has_projects: z.boolean().optional(),
  has_wiki: z.boolean().optional(),
  has_pages: z.boolean().optional(),
  has_downloads: z.boolean().optional(),
  has_discussions: z.boolean().optional(),
  archived: z.boolean().optional(),
  disabled: z.boolean().optional(),
  forks_count: z.number().optional(),
  stargazers_count: z.number().optional(),
  watchers_count: z.number().optional(),
  size: z.number().optional(),
  open_issues_count: z.number().optional(),
  security_and_analysis: securityAttributesSchema.optional()
});
const issueAttributesSchema = z.strictObject({closed_at: z.iso.datetime().optional()});
const pullRequestAttributesSchema = z.strictObject({
  mergeable: z.boolean().nullable().optional(),
  closed_at: z.iso.datetime().optional(),
  merged_at: z.iso.datetime().optional()
});

/** Input accepted for adding a seeded user. */
export const userInput = z.strictObject({
  login: loginSchema,
  name: z.string().optional(),
  email: z.string().optional(),
  attributes: userAttributesSchema.optional()
});
/** User input before validation. */
export type ScenarioUserInput = z.input<typeof userInput>;
/** Validated user input. */
export type ParsedUserInput = z.output<typeof userInput>;

/** Input accepted for adding a seeded organization. */
export const organizationInput = z.strictObject({
  login: loginSchema,
  name: z.string().optional(),
  members: z.array(userHandleSchema).optional(),
  attributes: organizationAttributesSchema.optional()
});
/** Organization input before validation. */
export type ScenarioOrganizationInput = z.input<typeof organizationInput>;
/** Validated organization input. */
export type ParsedOrganizationInput = z.output<typeof organizationInput>;

/** Input accepted for adding a repository and its default branch. */
export const repositoryInput = z.strictObject({
  owner: ownerHandleSchema,
  name: repositoryNameSchema,
  defaultBranch: refNameSchema.optional(),
  visibility: z.enum(['public', 'private']).optional(),
  forkOf: repositoryHandleSchema.optional(),
  attributes: repositoryAttributesSchema.optional()
});
/** Repository input before validation. */
export type ScenarioRepositoryInput = z.input<typeof repositoryInput>;
/** Validated repository input. */
export type ParsedRepositoryInput = z.output<typeof repositoryInput>;

/** Input accepted for adding a branch. */
export const branchInput = z.strictObject({
  repository: repositoryHandleSchema,
  name: refNameSchema,
  from: branchHandleSchema.optional(),
  author: userHandleSchema.optional(),
  message: z.string().optional(),
  protected: z.boolean().optional()
});
/** Branch input before validation. */
export type ScenarioBranchInput = z.input<typeof branchInput>;
/** Validated branch input. */
export type ParsedBranchInput = z.output<typeof branchInput>;

/** Input accepted for adding a lightweight tag. */
export const tagInput = z.strictObject({
  repository: repositoryHandleSchema,
  name: refNameSchema,
  target: branchHandleSchema
});
/** Tag input before validation. */
export type ScenarioTagInput = z.input<typeof tagInput>;
/** Validated tag input. */
export type ParsedTagInput = z.output<typeof tagInput>;

/** Input accepted for adding a repository-relative blob. */
export const blobInput = z.strictObject({
  repository: repositoryHandleSchema,
  path: blobPathSchema,
  content: z.string(),
  encoding: z.enum(['string', 'base64']).optional()
});
/** Blob input before validation. */
export type ScenarioBlobInput = z.input<typeof blobInput>;
/** Validated blob input. */
export type ParsedBlobInput = z.output<typeof blobInput>;

const issueInputSchema = z.strictObject({
  repository: repositoryHandleSchema,
  author: userHandleSchema,
  title: titleSchema,
  number: validNumber.optional(),
  state: z.enum(['open', 'closed']).optional(),
  body: z.string().optional(),
  attributes: issueAttributesSchema.optional()
});
/** Allows issue close dates only for a closed state. */
const allowsIssueCloseTimestamp = (state: 'open' | 'closed' | undefined) => state === 'closed';
/** Input accepted for adding an issue authored by a seeded user. */
export const issueInput = issueInputSchema.superRefine(({state, attributes}, context) => {
  if (attributes?.closed_at !== undefined && !allowsIssueCloseTimestamp(state)) {
    context.addIssue({code: 'custom', path: ['attributes', 'closed_at'], message: 'closed_at requires a closed issue'});
  }
});
/** Issue input before validation. */
export type ScenarioIssueInput = z.input<typeof issueInput>;
/** Validated issue input. */
export type ParsedIssueInput = z.output<typeof issueInput>;

const pullRequestInputSchema = z.strictObject({
  repository: repositoryHandleSchema,
  author: userHandleSchema,
  title: titleSchema,
  head: branchHandleSchema,
  base: branchHandleSchema.optional(),
  number: validNumber.optional(),
  state: z.enum(['open', 'closed', 'merged']).optional(),
  draft: z.boolean().optional(),
  body: z.string().optional(),
  attributes: pullRequestAttributesSchema.optional()
});
/** Allows pull request close dates only for closed or merged states. */
const allowsPullRequestCloseTimestamp = (state: 'open' | 'closed' | 'merged' | undefined) =>
  state === 'closed' || state === 'merged';
/** Input accepted for adding a pull request authored by a seeded user. */
export const pullRequestInput = pullRequestInputSchema.superRefine(({state, attributes}, context) => {
  if (attributes?.closed_at !== undefined && !allowsPullRequestCloseTimestamp(state)) {
    context.addIssue({
      code: 'custom',
      path: ['attributes', 'closed_at'],
      message: 'closed_at requires a closed or merged pull request'
    });
  }
  if (attributes?.merged_at !== undefined && state !== 'merged') {
    context.addIssue({
      code: 'custom',
      path: ['attributes', 'merged_at'],
      message: 'merged_at requires a merged pull request'
    });
  }
});
/** Pull request input before validation. */
export type ScenarioPullRequestInput = z.input<typeof pullRequestInput>;
/** Validated pull request input. */
export type ParsedPullRequestInput = z.output<typeof pullRequestInput>;
