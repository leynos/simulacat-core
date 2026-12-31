/** @file Exercises composed scenarios through REST and GraphQL on a live server. */
import {expect} from 'bun:test';
import {z} from 'zod';
import {actorHeaders, anonymousFixtureActor, buildFixtureScenario, simulation, type UserHandle} from '../src/index.ts';
import {withState} from './cucumber.js';

const jsonResponse = z.json();
type JsonResponse = z.infer<typeof jsonResponse>;

interface State {
  login: string;
  owner: string;
  name: string;
  branch: string;
  issue: string;
  pull: string;
  actor: UserHandle;
  baseUrl: string;
  server?: Awaited<ReturnType<ReturnType<typeof simulation>['listen']>>;
  response: Response;
  viewer: JsonResponse;
}

const {After, Given, When, Then} = withState<State>();
const pair = z.tuple([z.string(), z.string()]);
const triple = z.tuple([z.string(), z.string(), z.string()]);

Given('a fixture scenario where user {string} is a member of organization {string}', (state, args) => {
  const [login, owner] = pair.parse(args);
  return {...state, login, owner};
});

Given('fixture organization {string} owns repository {string} with branch {string}', (state, args) => {
  const [owner, name, branch] = triple.parse(args);
  expect(owner).toBe(state.owner);
  return {...state, name, branch};
});

Given('fixture user {string} opened issue {string} in {string}', (state, args) => {
  const [login, issue, repo] = triple.parse(args);
  expect([login, repo]).toEqual([state.login, `${state.owner}/${state.name}`]);
  return {...state, issue};
});

Given('fixture user {string} opened pull request {string} from {string} in {string}', (state, args) => {
  const [login, pull, branch, repo] = triple.rest(z.string()).parse(args);
  expect([login, branch, repo]).toEqual([state.login, state.branch, `${state.owner}/${state.name}`]);
  return {...state, pull};
});

Given('a simulator seeded from the fixture scenario', async (state) => {
  const {handles: actor, initialState} = buildFixtureScenario((builder) => {
    const author = builder.user({login: state.login});
    const owner = builder.organization({login: state.owner, members: [author]});
    const repository = builder.repository({owner, name: state.name});
    const head = builder.branch({repository, name: state.branch, author});
    builder.issue({repository, author, title: state.issue});
    builder.pullRequest({repository, author, title: state.pull, head});
    return author;
  });
  const server = await simulation({initialState}).listen(0);
  return {...state, server, actor, baseUrl: `http://127.0.0.1:${server.port}`};
});

After({tags: '@actor-aware-fixtures'}, async (state) => {
  await state.server?.ensureClose();
  return state;
});

/** Reads a seeded resource as the author and rejects HTTP failures before comparing fields. */
async function read(state: State, path: string, query?: string): Promise<JsonResponse> {
  const options: RequestInit = {headers: actorHeaders(state.actor)};
  if (query) {
    options.headers = {...actorHeaders(state.actor), 'content-type': 'application/json'};
    options.method = 'POST';
    options.body = JSON.stringify({query});
  }
  const response = await fetch(state.baseUrl + path, options);
  expect(response.status).toBe(200);
  return jsonResponse.parse(await response.json());
}

When('the client requests GraphQL viewer as fixture actor {string}', async (state, [login]) => {
  expect(state.actor.login).toBe(z.string().parse(login));
  return {...state, viewer: await read(state, '/graphql', '{ viewer { login } }')};
});

Then('the GraphQL viewer login is {string}', (state, [login]) => {
  expect(state.viewer).toMatchObject({data: {viewer: {login}}});
  return state;
});

Then('REST {string} as fixture actor {string} returns login {string}', async (state, args) => {
  const [path, actor, login] = triple.parse(args);
  expect(state.actor.login).toBe(actor);
  expect(await read(state, path)).toMatchObject({login});
  return state;
});

When('the client requests REST {string} as the anonymous fixture actor', async (state, [path]) => {
  const response = await fetch(state.baseUrl + path, {headers: actorHeaders(anonymousFixtureActor)});
  return {...state, response};
});

Then('the fixture response status is {int}', (state, [status]) => {
  expect(state.response.status).toBe(Number(status));
  return state;
});

for (const [entity, route] of [
  ['issue', 'issues'],
  ['pull request', 'pulls']
] as const) {
  Then(
    `REST ${entity} {int} in {string} has title {string} and author {string}`,
    async (state, [number, repo, title, login]) => {
      expect(await read(state, `/repos/${repo}/${route}/${number}`)).toMatchObject({
        number: Number(number),
        title,
        user: {login}
      });
      return state;
    }
  );
}

Then('REST pull request {int} in {string} has head ref {string}', async (state, [number, repo, ref]) => {
  expect(await read(state, `/repos/${repo}/pulls/${number}`)).toMatchObject({head: {ref}});
  return state;
});

const side = z.object({sha: z.string().min(1)});

Then('the head SHA of fixture pull request {int} equals the SHA of REST ref {string}', async (state, [number, ref]) => {
  const prefix = `/repos/${state.owner}/${state.name}`;
  const {head} = z.object({head: side}).parse(await read(state, `${prefix}/pulls/${number}`));
  expect(await read(state, `${prefix}/git/ref/${ref}`)).toMatchObject({object: {sha: head.sha}});
  return state;
});

Then(
  'the base SHA of fixture pull request {int} equals the SHA of GraphQL ref {string}',
  async (state, [number, ref]) => {
    const {owner, name} = state;
    const {base} = z.object({base: side}).parse(await read(state, `/repos/${owner}/${name}/pulls/${number}`));
    const query = `{repository(owner:"${owner}",name:"${name}") {ref(qualifiedName:"${ref}") {target {... on Commit {oid}}}}}`;
    expect(await read(state, '/graphql', query)).toMatchObject({data: {repository: {ref: {target: {oid: base.sha}}}}});
    return state;
  }
);
