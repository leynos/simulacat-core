/** @file Check repository events against immutable GraphQL blob reads. */
import {expect} from 'bun:test';
import {gitHistory} from '../src/git-history.ts';
import {withState} from './cucumber.js';

const first = '1'.repeat(40);
const events = 'http://localhost/repos/a/b/events';
interface State {
  send: ReturnType<typeof gitHistory>;
  validator: string;
}
const {Given, When, Then} = withState<State>();
Given('a repository with a staged commit', async () => {
  const send = gitHistory({
    repository: 'a/b',
    branch: 'trunk',
    history: [
      {oid: first, release: 'v1', files: {'lib/version.txt': {oid: 'a'.repeat(40), text: 'old'}}},
      {oid: '2'.repeat(40), files: {}}
    ]
  });
  const response = await send(new Request(events));
  expect(await response.json()).toEqual([]);
  return {send, validator: response.headers.get('etag') ?? ''};
});
When('the next commit is published', async (state) => {
  const response = await state.send(new Request('http://localhost/_simulation/push', {method: 'POST'}));
  expect(response.status).toBe(204);
  return state;
});
Then('the previous validator returns one push', async (state) => {
  const response = await state.send(new Request(events, {headers: {'If-None-Match': state.validator}}));
  expect(await response.json()).toEqual([
    {
      id: '1',
      type: 'PushEvent',
      repo: {name: 'a/b'},
      payload: {ref: 'refs/heads/trunk', before: first, head: '2'.repeat(40)}
    }
  ]);
  return {...state, validator: response.headers.get('etag') ?? ''};
});
Then('the new validator returns an unchanged page', async (state) => {
  const response = await state.send(new Request(events, {headers: {'If-None-Match': state.validator}}));
  expect(response.status).toBe(304);
  return state;
});
Then('the original blob remains readable', async (state) => {
  const query = `{repository(owner:"a",name:"b"){object(expression:"${first}:lib/version.txt"){... on Blob{text}}
  tagged:object(expression:"refs/tags/v1:lib/version.txt"){... on Blob{text}}
  defaultBranchRef{name target{oid}} latestRelease{tagName tagCommit{oid}}}}`;
  const response = await state.send(
    new Request('http://localhost/graphql', {method: 'POST', body: JSON.stringify({query})})
  );
  expect(await response.json()).toEqual({
    data: {
      repository: {
        object: {text: 'old'},
        tagged: {text: 'old'},
        defaultBranchRef: {name: 'trunk', target: {oid: '2'.repeat(40)}},
        latestRelease: {tagName: 'v1', tagCommit: {oid: first}}
      }
    }
  });
  return state;
});
