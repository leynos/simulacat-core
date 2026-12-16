/** @file Model immutable repository snapshots and conditional push feeds for local clients. */
import {buildSchema, graphql} from 'graphql';
import {z} from 'zod';

const oid = z.string().regex(/^[0-9a-f]{40}$/);
const fileSchema = z.object({oid, text: z.string()});
const snapshot = z.object({
  oid,
  files: z.record(z.string(), fileSchema),
  release: z.string().min(1).optional()
});
const seed = z.object({
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  branch: z.string().min(1).default('main'),
  history: z.array(snapshot).nonempty()
});
type Snapshot = z.infer<typeof snapshot>;
const operation = z.object({query: z.string(), variables: z.record(z.string(), z.unknown()).optional()});
const schema = buildSchema(`
  type Query {
    repository(owner:String!, name:String!): Repository
    rateLimit: RateLimit!
  }
  type RateLimit { remaining:Int!, resetAt:String!, cost:Int! }
  type Repository {
    nameWithOwner:String!
    defaultBranchRef:Ref!
    object(expression:String!):GitObject
    latestRelease:Release
  }
  type Ref { name:String!, target:Commit! }
  type Release { tagName:String!, tagCommit:Commit! }
  interface GitObject { oid: ID! }
  type Commit implements GitObject { oid: ID! }
  type Blob implements GitObject { oid: ID!, byteSize:Int!, text:String!, isTruncated:Boolean! }
`);

/** Resolve only published commits. A later push must leave older blobs readable. */
function gitObject(published: Snapshot[], branch: string, expression: string) {
  const separator = expression.indexOf(':');
  const ref = separator === -1 ? expression : expression.slice(0, separator);
  const commit = ['HEAD', branch, `refs/heads/${branch}`].includes(ref)
    ? published.at(-1)
    : published.find(
        (row) => row.oid === ref || (row.release && [row.release, `refs/tags/${row.release}`].includes(ref))
      );
  if (!commit) return null;
  if (separator === -1) return {__typename: 'Commit', oid: commit.oid};
  const path = expression.slice(separator + 1);
  if (!Object.hasOwn(commit.files, path)) return null;
  const blob = commit.files[path];
  return blob ? {__typename: 'Blob', ...blob, byteSize: Buffer.byteLength(blob.text), isTruncated: false} : null;
}

/** Return one snapshot of the visible repository and release for a GraphQL request. */
function root(nameWithOwner: string, branch: string, published: Snapshot[]) {
  const release = published.findLast((row) => row.release !== undefined);
  return {
    rateLimit: {remaining: 4999, resetAt: '2030-01-01T00:00:00Z', cost: 1},
    repository: ({owner, name}: {owner: string; name: string}) => {
      if (`${owner}/${name}` !== nameWithOwner) return null;
      return {
        nameWithOwner,
        defaultBranchRef: {name: branch, target: {oid: published.at(-1)?.oid}},
        object: ({expression}: {expression: string}) => gitObject(published, branch, expression),
        latestRelease: release ? {tagName: release.release, tagCommit: {oid: release.oid}} : null
      };
    }
  };
}

/** Respond with a GitHub-style first page, newest push first. */
function feed(request: Request, repository: string, branch: string, published: Snapshot[]) {
  const count = published.length - 1;
  const headers = {ETag: `"${count}"`};
  if (request.headers.get('If-None-Match') === headers.ETag) return new Response(null, {status: 304, headers});
  const events = Array.from({length: Math.min(30, count)}, (_, i) => ({
    id: String(count - i),
    type: 'PushEvent',
    repo: {name: repository},
    payload: {ref: `refs/heads/${branch}`, before: published[count - i - 1]?.oid, head: published[count - i]?.oid}
  }));
  return Response.json(events, {headers});
}

/**
 * Create an isolated fetch handler with a seed commit and staged pushes.
 * @param input Repository slug and chronological snapshots with immutable object IDs.
 * @throws If a snapshot is malformed or commits share an identifier.
 * @returns Handler for GraphQL, repository events and the test-only advance command.
 */
export function gitHistory(input: z.input<typeof seed>) {
  const {repository, branch, history} = seed.parse(input);
  if (new Set(history.map((row) => row.oid)).size !== history.length) throw new Error('Duplicate commit');
  const tags = history.flatMap((row) => (row.release ? [row.release] : []));
  if (new Set(tags).size !== tags.length) throw new Error('Duplicate tag');
  let count = 1;
  return async (request: Request): Promise<Response> => {
    const {pathname} = new URL(request.url);
    const route = `${request.method} ${pathname}`;
    switch (route) {
      case `GET /repos/${repository}/events`: {
        return feed(request, repository, branch, history.slice(0, count));
      }
      case 'POST /_simulation/push': {
        if (count === history.length) return new Response(null, {status: 409});
        count += 1;
        return new Response(null, {status: 204});
      }
      case 'POST /graphql': {
        return queryHistory(request, repository, branch, history.slice(0, count));
      }
      default: {
        return new Response(null, {status: 404});
      }
    }
  };
}

/** Validate the envelope before executing the query against its pinned history. */
async function queryHistory(request: Request, repository: string, branch: string, published: Snapshot[]) {
  const result = operation.safeParse(await request.json().catch(() => null));
  if (!result.success) return new Response(null, {status: 400});
  return Response.json(
    await graphql({
      schema,
      source: result.data.query,
      variableValues: result.data.variables,
      rootValue: root(repository, branch, published)
    })
  );
}
