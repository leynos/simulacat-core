/** @file Exercise activity connections through the public GraphQL listener. */
import {expect, test} from 'bun:test';
import {graphql} from '@octokit/graphql';
import {simulation} from '../src/index.ts';

const coords = {owner: 'acme', repo: 'demo'};
const recent = '2026-01-02T00:00:00Z';
const older = '2026-01-01T00:00:00Z';
const item = {
  ...coords,
  number: 2,
  title: 'Recent',
  id: 42,
  updated_at: recent,
  user: {login: 'ada'},
  labels: [{name: 'bug'}]
};

const activityState = {
  users: [{login: 'ada', organizations: []}],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'demo'}],
  branches: [{...coords, name: 'main'}],
  blobs: [],
  issues: [{...coords, number: 1, title: 'Old', updated_at: older}, item],
  pullRequests: [{...item, number: 3, id: 43, base: {ref: 'main', sha: 'tip'}, head: {ref: 'work', sha: 'side'}}],
  refs: [{...coords, qualifiedName: 'main', object: {sha: 'tip'}}],
  commits: [
    {...coords, sha: 'tip', parents: [{sha: 'parent'}], commit: {committer: {date: recent}}},
    {...coords, sha: 'parent', files: [{filename: 'docs/a.md '}], commit: {committer: {date: older}}},
    {...coords, sha: 'side', files: [{filename: 'docs/b.md'}]}
  ]
};

const activityQuery = `query {
  repository(owner: "acme", name: "demo") {
    issues(first: 1, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {databaseId author {login url avatarUrl resourcePath} labels(first: 1) {nodes {name}}}
      pageInfo {hasNextPage endCursor}
    }
    pullRequests(first: 1) {nodes {databaseId author {login url avatarUrl resourcePath} labels(first: 1) {nodes {name}}}}
    old: issue(number: 1) {author {login url}}
    ref(qualifiedName: "refs/heads/main") {target {... on Commit {
      history(first: 1, path: "docs") {nodes {oid}}
      exact: history(first: 1, path: "docs/a.md ") {nodes {oid}}
      trimmed: history(first: 1, path: "docs/a.md") {nodes {oid}}
      partial: history(first: 1, path: "doc") {nodes {oid}}
      newer: history(first: 1, since: "2026-01-02T00:00:00Z") {totalCount nodes {oid}}
    }}}
  }
}`;

const invalidHistoryQuery = `query {
  repository(owner: "acme", name: "demo") {
    ref(qualifiedName: "refs/heads/main") {
      target {... on Commit {history(first: 1, since: "invalid") {nodes {oid}}}}
    }
  }
}`;

const invalidUntilQuery = `query {
  repository(owner: "acme", name: "demo") {
    ref(qualifiedName: "refs/heads/main") {
      target {... on Commit {history(first: 1, until: "invalid") {nodes {oid}}}}
    }
  }
}`;

const largeId = 2_147_483_648;
const largeIssueNumber = largeId - 10_000;
const largePullNumber = largeId - 20_000;
const largeIdState = {
  users: [],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'demo'}],
  branches: [],
  blobs: [],
  issues: [
    {...coords, number: 4, title: 'Explicit issue', id: largeId},
    {...coords, number: largeIssueNumber, title: 'Default issue'}
  ],
  pullRequests: [
    {
      ...item,
      number: 5,
      title: 'Explicit pull',
      id: largeId,
      base: {ref: 'main', sha: 'tip'},
      head: {ref: 'work', sha: 'side'}
    },
    {
      ...coords,
      number: largePullNumber,
      title: 'Default pull',
      base: {ref: 'main', sha: 'tip'},
      head: {ref: 'work', sha: 'side'}
    }
  ],
  refs: [],
  commits: []
};

const largeIdQuery = `query {
  repository(owner: "acme", name: "demo") {
    explicitIssue: issue(number: 4) {number databaseId}
    defaultIssue: issue(number: ${largeIssueNumber}) {number databaseId}
    explicitPull: pullRequest(number: 5) {number databaseId}
    defaultPull: pullRequest(number: ${largePullNumber}) {number databaseId}
  }
}`;

test('orders before slicing and projects activity from reachable commits only', async () => {
  const server = await simulation({initialState: activityState}).listen({port: 0, host: '127.0.0.1'});
  try {
    const seededState = server.simulationStore.store.getState();
    const entitiesBeforeRead = structuredClone({
      issues: seededState.issues,
      pullRequests: seededState.pullRequests,
      refs: seededState.refs,
      commits: seededState.commits
    });
    const result = await graphql(activityQuery, {baseUrl: `http://127.0.0.1:${server.port}`});
    const fields = {
      author: {
        login: 'ada',
        url: `http://127.0.0.1:${server.port}/ada`,
        resourcePath: '/ada',
        avatarUrl: 'https://github.com/images/error/octocat_happy.gif'
      },
      labels: {nodes: [{name: 'bug'}]}
    };
    expect(result).toEqual({
      repository: {
        issues: {nodes: [{...fields, databaseId: 42}], pageInfo: {hasNextPage: true, endCursor: '0'}},
        pullRequests: {nodes: [{...fields, databaseId: 43}]},
        old: {author: null},
        ref: {
          target: {
            exact: {nodes: [{oid: 'parent'}]},
            trimmed: {nodes: []},
            partial: {nodes: []},
            history: {nodes: [{oid: 'parent'}]},
            newer: {totalCount: 1, nodes: [{oid: 'tip'}]}
          }
        }
      }
    });
    const stateAfterRead = server.simulationStore.store.getState();
    expect({
      issues: stateAfterRead.issues,
      pullRequests: stateAfterRead.pullRequests,
      refs: stateAfterRead.refs,
      commits: stateAfterRead.commits
    }).toEqual(entitiesBeforeRead);
    await expect(graphql(invalidHistoryQuery, {baseUrl: `http://127.0.0.1:${server.port}`})).rejects.toThrow(
      'Invalid since timestamp'
    );
    const stateBefore = server.simulationStore.store.getState();
    await expect(graphql(invalidUntilQuery, {baseUrl: `http://127.0.0.1:${server.port}`})).rejects.toThrow(
      'Invalid until timestamp'
    );
    const stateAfter = server.simulationStore.store.getState();
    expect(stateAfter.commits).toBe(stateBefore.commits);
    expect(stateAfter.refs).toBe(stateBefore.refs);
    expect(stateAfter.issues).toBe(stateBefore.issues);
    expect(stateAfter.pullRequests).toBe(stateBefore.pullRequests);
  } finally {
    await server.ensureClose();
  }
});

test('large REST IDs remain seeded while nullable GraphQL databaseId reports coercion errors', async () => {
  const server = await simulation({initialState: largeIdState}).listen({port: 0, host: '127.0.0.1'});
  try {
    const root = `http://127.0.0.1:${server.port}`;
    const issueResponse = await fetch(`${root}/repos/acme/demo/issues/4`);
    expect(issueResponse.status).toBe(200);
    expect(await issueResponse.json()).toMatchObject({id: largeId});
    const pullResponse = await fetch(`${root}/repos/acme/demo/pulls/5`);
    expect(pullResponse.status).toBe(200);
    expect(await pullResponse.json()).toMatchObject({id: largeId});

    const response = await fetch(`${root}/graphql`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({query: largeIdQuery})
    });
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toMatchObject({
      data: {
        repository: {
          explicitIssue: {number: 4, databaseId: null},
          defaultIssue: {number: largeIssueNumber, databaseId: null},
          explicitPull: {number: 5, databaseId: null},
          defaultPull: {number: largePullNumber, databaseId: null}
        }
      }
    });
    expect(body).toContain('Int cannot represent non 32-bit signed integer value');
  } finally {
    await server.ensureClose();
  }
});

test('history sorts matching commits before cursor slicing and honours inclusive until', async () => {
  const commits = [
    {
      ...coords,
      sha: 'tip',
      parents: [{sha: 'middle'}],
      files: [{filename: 'docs/a.md'}],
      commit: {committer: {date: '2026-01-01T00:00:00Z'}}
    },
    {
      ...coords,
      sha: 'middle',
      parents: [{sha: 'old'}],
      files: [{filename: 'docs/a.md'}],
      commit: {committer: {date: '2026-01-03T00:00:00Z'}}
    },
    {...coords, sha: 'old', files: [{filename: 'docs/a.md'}], commit: {committer: {date: '2026-01-02T00:00:00Z'}}}
  ];
  const server = await simulation({initialState: {...activityState, commits}}).listen({port: 0, host: '127.0.0.1'});
  try {
    const query = `query {
      repository(owner: "acme", name: "demo") {
        ref(qualifiedName: "refs/heads/main") {
          target {... on Commit {
            first: history(first: 1, path: "docs") {nodes {oid} pageInfo {hasNextPage endCursor}}
            second: history(first: 1, after: "0", path: "docs") {nodes {oid} pageInfo {hasNextPage endCursor}}
            bounded: history(until: "2026-01-02T00:00:00Z", path: "docs") {nodes {oid}}
          }}
        }
      }
    }`;
    const result = await graphql(query, {baseUrl: `http://127.0.0.1:${server.port}`});
    expect(result).toEqual({
      repository: {
        ref: {
          target: {
            first: {nodes: [{oid: 'middle'}], pageInfo: {hasNextPage: true, endCursor: '0'}},
            second: {nodes: [{oid: 'old'}], pageInfo: {hasNextPage: true, endCursor: '1'}},
            bounded: {nodes: [{oid: 'old'}, {oid: 'tip'}]}
          }
        }
      }
    });
  } finally {
    await server.ensureClose();
  }
});

test('pages pull request commits and preserves unlinked authors independently of conflict status', async () => {
  const initialState = {
    ...activityState,
    pullRequests: activityState.pullRequests.map((pull) => ({
      ...pull,
      mergeable: true,
      mergeable_state: 'blocked' as const,
      commit_authors: [
        {sha: 'parent', logins: ['ada', null]},
        {sha: 'side', logins: ['absent']}
      ]
    }))
  };
  const server = await simulation({initialState}).listen({port: 0, host: '127.0.0.1'});
  try {
    const result = await graphql(
      `query {
      repository(owner: "acme", name: "demo") {
        pullRequest(number: 3) {
          mergeable mergeStateStatus autoMergeRequest { enabledAt mergeMethod }
          first: commits(first: 1) {
            totalCount pageInfo {hasNextPage endCursor}
            nodes {commit {oid authors(first: 1) {totalCount nodes {user {login}}}}}
          }
          next: commits(first: 1, after: "0") {
            nodes {commit {oid authors(first: 1) {nodes {user {login}}}}}
          }
        }
      }
    }`,
      {baseUrl: `http://127.0.0.1:${server.port}`}
    );
    expect(result).toEqual({
      repository: {
        pullRequest: {
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'BLOCKED',
          autoMergeRequest: null,
          first: {
            totalCount: 2,
            pageInfo: {hasNextPage: true, endCursor: '0'},
            nodes: [{commit: {oid: 'parent', authors: {totalCount: 2, nodes: [{user: {login: 'ada'}}]}}}]
          },
          next: {nodes: [{commit: {oid: 'side', authors: {nodes: [{user: null}]}}}]}
        }
      }
    });
  } finally {
    await server.ensureClose();
  }
});
