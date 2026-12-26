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

test('orders before slicing and projects activity from reachable commits only', async () => {
  const server = await simulation({
    initialState: {
      users: [],
      organizations: [{login: 'acme'}],
      repositories: [{owner: 'acme', name: 'demo'}],
      branches: [{...coords, name: 'main'}],
      blobs: [],
      issues: [{...coords, number: 1, title: 'Old', updated_at: older}, item],
      pullRequests: [{...item, number: 3, id: 43, base: {ref: 'main', sha: 'tip'}, head: {ref: 'work', sha: 'side'}}],
      refs: [{...coords, qualifiedName: 'main', object: {sha: 'tip'}}],
      commits: [
        {...coords, sha: 'tip', parents: [{sha: 'parent'}], commit: {committer: {date: recent}}},
        {...coords, sha: 'parent', files: [{filename: 'docs/a.md'}], commit: {committer: {date: older}}},
        {...coords, sha: 'side', files: [{filename: 'docs/b.md'}]}
      ]
    }
  }).listen({port: 0, host: '127.0.0.1'});
  try {
    const result = await graphql(
      `query {
      repository(owner: "acme", name: "demo") {
        issues(first: 1, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes {databaseId author {login} labels(first: 1) {nodes {name}}}
          pageInfo {hasNextPage endCursor}
        }
        pullRequests(first: 1) {nodes {databaseId author {login} labels(first: 1) {nodes {name}}}}
        ref(qualifiedName: "refs/heads/main") {target {... on Commit {
          history(first: 1, path: "docs") {nodes {oid}}
          exact: history(first: 1, path: "docs/a.md") {nodes {oid}}
          partial: history(first: 1, path: "doc") {nodes {oid}}
          newer: history(first: 1, since: "2026-01-02T00:00:00Z") {totalCount nodes {oid}}
        }}}
      }
    }`,
      {baseUrl: `http://127.0.0.1:${server.port}`}
    );
    const fields = {author: {login: 'ada'}, labels: {nodes: [{name: 'bug'}]}};
    expect(result).toEqual({
      repository: {
        issues: {nodes: [{...fields, databaseId: 42}], pageInfo: {hasNextPage: true, endCursor: '0'}},
        pullRequests: {nodes: [{...fields, databaseId: 43}]},
        ref: {
          target: {
            exact: {nodes: [{oid: 'parent'}]},
            partial: {nodes: []},
            history: {nodes: [{oid: 'parent'}]},
            newer: {totalCount: 1, nodes: [{oid: 'tip'}]}
          }
        }
      }
    });
  } finally {
    await server.ensureClose();
  }
});
