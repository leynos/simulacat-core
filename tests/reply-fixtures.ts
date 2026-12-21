/**
 * @file Shared HTTP fixtures for simulator comment tests.
 *
 * Import the seeded discussion, synthetic credentials and listener helper from
 * HTTP tests to exercise the same conversation in independent simulator
 * instances.
 */
import {simulation, type CommentsOptions, type RequestObservation} from '../src/index.ts';
const initialState = {
  users: [
    {id: 7, login: 'mona', organizations: []},
    {id: 8, login: 'writer', organizations: []}
  ],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'widgets'}],
  branches: [{owner: 'acme', repo: 'widgets', name: 'main'}],
  blobs: [],
  issues: [{owner: 'acme', repo: 'widgets', number: 123, title: 'Test'}],
  pullRequests: [
    {
      owner: 'acme',
      repo: 'widgets',
      number: 123,
      title: 'Test',
      head: {ref: 'topic', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'},
      base: {ref: 'main', sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'}
    }
  ]
};
const now = '2026-01-02T00:00:00Z';
const seed = {
  owner: 'acme',
  repo: 'widgets',
  number: 123,
  id: 5001,
  author: {id: 7, login: 'mona', type: 'User'},
  body: 'Review',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
};
const headers = {authorization: 'Bearer synthetic-only', 'content-type': 'application/json'};
const base = '/repos/acme/widgets';
/** Inspect the decoded body after awaiting transport.
 * @param pending Fetch response promise.
 * @rejects If the request fails or its response cannot be decoded as JSON.
 * @returns Decoded JSON body.
 */
async function payload(pending: Promise<Response>) {
  const response = await pending;
  return response.json();
}

/** Start a new listener with isolated seed data and observations.
 * @param comments Comment configuration.
 * @param events Destination for completed responses.
 * @rejects If fixture validation or listener startup fails.
 * @returns Running handle and local origin.
 */
const start = async (comments: CommentsOptions, events: RequestObservation[] = []) => {
  const server = await simulation({initialState, comments, onRequest: (event) => events.push(event)}).listen(0);
  return {server, url: `http://localhost:${server.port}`};
};
const bearerUsers = [{token: 'synthetic-only', login: 'writer'}];
export {initialState, now, seed, headers, base, payload, start, bearerUsers};
