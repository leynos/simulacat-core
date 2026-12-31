/** @file Detects accidental Faker, counter or clock use throughout the seed path. */
import {expect, it, setSystemTime, spyOn} from 'bun:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {faker} from '@faker-js/faker';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {buildFixtureScenario} from '../src/index.ts';
import {
  convertInitialStateToStoreState,
  githubInitialStoreSchema,
  githubRepositorySchema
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

it('detects unseeded organization defaults', () => {
  const state = {...buildFixtureScenario(() => null).initialState, organizations: [{login: 'acme'}]};
  const email = spyOn(faker.internet, 'email')
    .mockReturnValueOnce('first@example.org')
    .mockReturnValueOnce('second@example.org');
  try {
    const first = githubInitialStoreSchema.parse(state);
    const second = githubInitialStoreSchema.parse(state);
    expect(first.organizations[0]?.email).toBe('first@example.org');
    expect(second.organizations[0]?.email).toBe('second@example.org');
  } finally {
    email.mockRestore();
  }
});

it('detects missing blob content with an isolated, reproducible Faker sequence', () => {
  const script = fileURLToPath(new URL('support/blob-default-control.ts', import.meta.url));
  const output = execFileSync(process.execPath, ['--no-install', script], {encoding: 'utf8'});
  const paragraph = z.string().min(1);
  const [first, second] = z.tuple([paragraph, paragraph]).parse(JSON.parse(output));
  expect(first).not.toBe(second);
});
