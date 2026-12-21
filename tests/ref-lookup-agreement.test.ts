/** @file Checks ref lookups agree across REST and GraphQL readers. */

import {afterEach, describe, expect, it} from 'bun:test';
import {z} from 'zod';
import {type InitialState, simulation} from '../src/index.ts';

const restRefSchema = z.object({ref: z.string(), object: z.object({sha: z.string()})});
const graphQlRefSchema = z.object({name: z.string(), target: z.object({oid: z.string()})});
const graphQlErrorSchema = z.object({message: z.string()});
const graphQlRepositorySchema = z.object({
  defaultBranchRef: graphQlRefSchema,
  shortBranch: graphQlRefSchema,
  fullBranch: graphQlRefSchema,
  shortTag: graphQlRefSchema,
  fullTag: graphQlRefSchema,
  malformed: z.null()
});
const graphQlPayloadSchema = z.object({
  errors: z.array(graphQlErrorSchema).optional(),
  data: z.object({repository: graphQlRepositorySchema})
});

/** Supplies a conflicting short name to test full ref precedence. */
const seededRef = (ref: string, sha: string) => ({
  owner: 'acme',
  repo: 'widgets',
  qualifiedName: 'ignored',
  ref,
  object: {type: 'commit' as const, sha}
});

const initialState: InitialState = {
  users: [{login: 'dev', organizations: ['acme']}],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'widgets', default_branch: ' feature/x '}],
  branches: [{owner: 'acme', repo: 'widgets', name: 'feature/x', commit: {sha: 'branch-sha'}}],
  blobs: [],
  refs: [
    {owner: 'acme', repo: 'widgets', qualifiedName: 'refs/heads/topic', object: {sha: 'topic-sha'}},
    seededRef('refs/heads/feature/x', 'branch-sha'),
    seededRef('refs/tags/v1', 'tag-sha')
  ],
  pullRequests: [
    {
      owner: 'acme',
      repo: 'widgets',
      number: 1,
      title: 'Update feature',
      base: {ref: 'refs/heads/feature/x', sha: 'branch-sha'},
      head: {ref: 'refs/heads/topic', sha: 'topic-sha'}
    }
  ],
  commits: [
    {owner: 'acme', repo: 'widgets', sha: 'branch-sha', commit: {message: 'Branch commit'}},
    {owner: 'acme', repo: 'widgets', sha: 'tag-sha', commit: {message: 'Tag commit'}}
  ]
};

let closeServer: (() => Promise<void>) | undefined;

afterEach(async () => {
  await closeServer?.();
  closeServer = undefined;
});

/** Starts the simulator and returns its root URL. */
const startSimulator = async (seed = initialState) => {
  const server = await simulation({initialState: seed, apiUrl: '/api/v3'}).listen(0);
  closeServer = () => server.ensureClose();
  return `http://localhost:${server.port}`;
};

/** Exercises the slash route and the encoded OpenAPI route for every spelling. */
async function checkRestRefs(origin: string) {
  const endpoint = '/repos/acme/widgets/git/ref/';
  const urls = (path: string) => [endpoint + path, '/api/v3' + endpoint + encodeURIComponent(path)];
  const branch = ['refs/heads/feature/x', 'branch-sha'] as const;
  const tag = ['refs/tags/v1', 'tag-sha'] as const;
  for (const path of ['feature/x', 'heads/feature/x', branch[0], 'tags/v1', tag[0]]) {
    const [ref, sha] = path.endsWith('/v1') ? tag : branch;
    for (const url of urls(path)) {
      const response = await fetch(origin + url);
      expect(response.status).toBe(200);
      expect(restRefSchema.parse(await response.json())).toMatchObject({ref, object: {sha}});
    }
  }

  for (const url of urls('refs/heads/refs/heads/feature/x')) {
    const response = await fetch(origin + url);
    expect(response.status).toBe(404);
  }
}

it.each([false, true])('prefers the exact default ref with a trimmed competitor: %j', async (competing) => {
  const repo = {owner: 'acme', repo: 'widgets'};
  const origin = await startSimulator({
    ...initialState,
    repositories: [{owner: repo.owner, name: repo.repo, default_branch: ' main'}],
    refs: [
      {...repo, qualifiedName: ' main', ref: 'refs/heads/ main', object: {sha: 'branch-sha'}},
      ...(competing ? [{...repo, qualifiedName: 'main', object: {sha: 'tag-sha'}}] : [])
    ]
  });
  const response = await fetch(`${origin}/graphql`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      query:
        'query { repository(owner: "acme", name: "widgets") { defaultBranchRef { name target { ... on Commit { oid } } } } }'
    })
  });
  expect(await response.json()).toEqual({
    data: {repository: {defaultBranchRef: {name: ' main', target: {oid: 'branch-sha'}}}}
  });
});


describe('ref lookup agreement', () => {
  it('links qualified pull request refs without changing the supplied names', async () => {
    const origin = await startSimulator();
    const response = await fetch(`${origin}/graphql`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        query: `query {
          repository(owner: "acme", name: "widgets") {
            pullRequest(number: 1) { baseRefName headRefName baseRef { name } headRef { name } }
          }
        }`
      })
    });
    expect(response.status).toBe(200);
    const pullRequest = {
      baseRefName: 'refs/heads/feature/x',
      headRefName: 'refs/heads/topic',
      baseRef: {name: 'feature/x'},
      headRef: {name: 'topic'}
    };
    expect(await response.json()).toEqual({data: {repository: {pullRequest}}});
  });

  it('resolves branch and tag refs through both REST readers and GraphQL', async () => {
    const origin = await startSimulator();
    await checkRestRefs(origin);
    const graphQlResponse = await fetch(`${origin}/graphql`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        query: `query {
          repository(owner: "acme", name: "widgets") {
            defaultBranchRef { name target { ... on Commit { oid } } }
            shortBranch: ref(qualifiedName: "feature/x") { name target { ... on Commit { oid } } }
            fullBranch: ref(qualifiedName: "refs/heads/feature/x") { name target { ... on Commit { oid } } }
            shortTag: ref(qualifiedName: "v1") { name target { ... on Commit { oid } } }
            fullTag: ref(qualifiedName: "refs/tags/v1") { name target { ... on Commit { oid } } }
            malformed: ref(qualifiedName: "refs/heads/refs/heads/feature/x") { name }
          }
        }`
      })
    });
    expect(graphQlResponse.status).toBe(200);
    const payload = graphQlPayloadSchema.parse(await graphQlResponse.json());

    expect(payload.errors).toBeUndefined();
    expect(payload.data.repository).toEqual({
      defaultBranchRef: {name: 'feature/x', target: {oid: 'branch-sha'}},
      shortBranch: {name: 'feature/x', target: {oid: 'branch-sha'}},
      fullBranch: {name: 'feature/x', target: {oid: 'branch-sha'}},
      shortTag: {name: 'v1', target: {oid: 'tag-sha'}},
      fullTag: {name: 'v1', target: {oid: 'tag-sha'}},
      malformed: null
    });
  });
});
