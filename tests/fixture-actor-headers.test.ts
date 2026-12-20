/** @file Checks fixture headers against the production parser and resolver. */
import {expect, it} from 'bun:test';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {actorHeaders, anonymousFixtureActor, buildFixtureScenario} from '../src/index.ts';
import {parseRequestActor, resolveRequestActor} from '../src/store/actors.ts';
import {githubInitialStoreSchema} from '../src/store/entities.ts';
import {loginSchema} from '../src/fixtures/coordinates.ts';

it('round trips the seeded spelling and rejects a different case', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[a-zA-Z0-9]{1,19}(-[a-zA-Z0-9]{1,19})?$/), (login) => {
      const {initialState, handles} = buildFixtureScenario((s) => s.user({login}));
      const headers = new Headers(actorHeaders(handles));
      const actor = parseRequestActor(headers);
      expect(actor).toEqual({kind: 'user', login});
      const store = githubInitialStoreSchema.parse(initialState);
      expect(resolveRequestActor(actor, store)).toMatchObject({kind: 'user', user: {login}});
    }),
    {seed: propertyTestSeed, numRuns: 100}
  );
  const {initialState} = buildFixtureScenario((s) => s.user({login: 'Alice'}));
  expect(resolveRequestActor({kind: 'user', login: 'alice'}, githubInitialStoreSchema.parse(initialState))).toEqual({
    kind: 'anonymous'
  });
  const anonymous = new Headers(actorHeaders(anonymousFixtureActor));
  expect(parseRequestActor(anonymous)).toEqual({kind: 'anonymous'});
});

it('bounds alternating names independently of grammar', () => {
  const name = `${'a-'.repeat(38)}a`;
  expect(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(name)).toBe(true);
  expect(loginSchema.safeParse(name).success).toBe(false);
});
