/** @file Detects accidental Faker, counter or clock use throughout the seed path. */
import {expect, it, setSystemTime, spyOn} from 'bun:test';
import {faker} from '@faker-js/faker';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {buildFixtureScenario} from '../src/index.ts';
import {
  convertInitialStateToStoreState,
  githubInitialStoreSchema,
  githubRepositorySchema,
  githubBlobSchema
} from '../src/store/entities.ts';
import {runScenario, scenarioCalls} from './support/fixture-scenario-arbitraries.ts';

/** Draws an id from the existing repository schema's process-wide counter. */
function nextId() {
  return githubRepositorySchema.parse({name: 'unrelated', owner: 'someone'}).id;
}

/** Observes the same three representations as the simulator without leaking spies. */
function observe(calls: Parameters<typeof runScenario>[0]) {
  const before = nextId();
  const spies = [
    spyOn(faker.date, 'recent'),
    spyOn(faker.date, 'between'),
    spyOn(faker.number, 'int'),
    spyOn(faker.internet, 'email'),
    spyOn(faker.git, 'commitSha')
  ];
  try {
    const {initialState} = runScenario(calls);
    for (const blob of initialState.blobs) {
      expect(Object.hasOwn(blob, 'content')).toBe(true);
      expect(blob.content).toBeString();
    }
    const parsed = githubInitialStoreSchema.parse(initialState);
    const tables = convertInitialStateToStoreState(parsed);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    return {initialState, parsed, tables};
  } finally {
    for (const spy of spies) spy.mockRestore();
    expect(nextId()).toBe(before + 1);
  }
}

it('replays the same calls independently of clock, counters and unrelated builds', () => {
  try {
    fc.assert(
      fc.property(scenarioCalls, (calls) => {
        setSystemTime(new Date('2020-01-01'));
        const before = observe(calls);
        setSystemTime(new Date('2030-01-01'));
        buildFixtureScenario((s) => s.user({login: 'unrelated'}));
        nextId();
        expect(observe(calls)).toEqual(before);
      }),
      {seed: propertyTestSeed, numRuns: 200}
    );
  } finally {
    setSystemTime();
  }
});

it('detects unseeded organization and blob defaults', () => {
  const state = {...buildFixtureScenario(() => null).initialState, organizations: [{login: 'acme'}]};
  const email = spyOn(faker.internet, 'email').mockReturnValue('default@example.org');
  try {
    const first = githubInitialStoreSchema.parse(state);
    expect(first).not.toEqual(githubInitialStoreSchema.parse(state));
    expect(first.organizations[0]?.email).toBe('default@example.org');
  } finally {
    email.mockRestore();
  }
  const blob = {owner: 'acme', repo: 'widgets', path: 'README'};
  expect(githubBlobSchema.parse(blob).content).not.toBe(githubBlobSchema.parse(blob).content);
});
