/** @file Checks ref lookups agree across REST and GraphQL readers. */

import {afterEach, describe, expect, it} from 'bun:test';
import {z} from 'zod';
import {type InitialState, simulation} from '../src/index.ts';

const restRefSchema = z.object({ref: z.string(), object: z.object({sha: z.string()})});
const graphQlRefSchema = z.object({name: z.string(), target: z.object({oid: z.string()})});
const graphQlErrorSchema = z.object({message: z.string()});
const graphQlRepositorySchema = z.object({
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

const initialState: InitialState = {
  users: [{login: 'dev', organizations: ['acme']}],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'widgets', default_branch: 'feature/x'}],
  branches: [{owner: 'acme', repo: 'widgets', name: 'feature/x', commit: {sha: 'branch-sha'}}],
  blobs: [],
  refs: [
    {owner: 'acme', repo: 'widgets', qualifiedName: 'refs/heads/topic', object: {sha: 'topic-sha'}},
    {
      owner: 'acme',
      repo: 'widgets',
      qualifiedName: 'ignored',
      ref: 'refs/heads/feature/x',
      object: {type: 'commit', sha: 'branch-sha'}
    },
    {
      owner: 'acme',
      repo: 'widgets',
      qualifiedName: 'ignored',
      ref: 'refs/tags/v1',
      object: {type: 'commit', sha: 'tag-sha'}
    }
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
const startSimulator = async () => {
  const server = await simulation({initialState, apiUrl: '/api/v3'}).listen(0);
  closeServer = () => server.ensureClose();
  return `http://localhost:${server.port}`;
};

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
    const restPaths = [
      '/api/v3/repos/acme/widgets/git/ref/feature%2Fx',
      '/api/v3/repos/acme/widgets/git/ref/heads%2Ffeature%2Fx',
      '/api/v3/repos/acme/widgets/git/ref/tags%2Fv1',
      '/repos/acme/widgets/git/ref/feature/x',
      '/repos/acme/widgets/git/ref/heads/feature/x',
      '/repos/acme/widgets/git/ref/tags/v1'
    ];
    const restRefs = await Promise.all(
      restPaths.map(async (path) => {
        const response = await fetch(`${origin}${path}`);
        expect(response.status).toBe(200);
        return restRefSchema.parse(await response.json());
      })
    );

    expect(restRefs.slice(0, 2).map(({ref, object}) => [ref, object.sha])).toEqual(
      Array.from({length: 2}, () => ['refs/heads/feature/x', 'branch-sha'])
    );
    expect(restRefs[2]).toMatchObject({ref: 'refs/tags/v1', object: {sha: 'tag-sha'}});
    expect(restRefs.slice(3, 5).map(({ref, object}) => [ref, object.sha])).toEqual(
      Array.from({length: 2}, () => ['refs/heads/feature/x', 'branch-sha'])
    );
    expect(restRefs[5]).toMatchObject({ref: 'refs/tags/v1', object: {sha: 'tag-sha'}});

    const invalidPaths = [
      '/api/v3/repos/acme/widgets/git/ref/refs%2Fheads%2Frefs%2Fheads%2Ffeature%2Fx',
      '/repos/acme/widgets/git/ref/refs/heads/refs/heads/feature/x'
    ];
    for (const path of invalidPaths) {
      const response = await fetch(`${origin}${path}`);
      expect(response.status).toBe(404);
    }

    const graphQlResponse = await fetch(`${origin}/graphql`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        query: `query {
          repository(owner: "acme", name: "widgets") {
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
      shortBranch: {name: 'feature/x', target: {oid: 'branch-sha'}},
      fullBranch: {name: 'feature/x', target: {oid: 'branch-sha'}},
      shortTag: {name: 'v1', target: {oid: 'tag-sha'}},
      fullTag: {name: 'v1', target: {oid: 'tag-sha'}},
      malformed: null
    });
  });
});
