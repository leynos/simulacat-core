/** @file Checks composer failure atomicity and lifetime. */
import {expect, it} from 'bun:test';
import {allocateNumber, buildFixtureScenario} from '../src/index.ts';

/** Compares the same calls with and without a rejected duplicate. */
const build = (fail: boolean) =>
  buildFixtureScenario((s) => {
    const alice = s.user({login: 'alice'});
    if (fail) expect(() => s.user({login: 'Alice'})).toThrow(expect.objectContaining({code: 'duplicate'}));
    return s.organization({login: 'acme', members: [alice]});
  });

it('does not consume identifiers or time when a caught call fails', () => {
  expect(build(true)).toEqual(build(false));
});

it('locks retained and deferred calls on callback exit', async () => {
  let deferred: Promise<void> | undefined;
  const {handles, initialState} = buildFixtureScenario((s) => {
    const late = () => s.user({login: 'late'});
    deferred = new Promise<void>((resolve) => queueMicrotask(resolve)).then(() => {
      expect(late).toThrow(expect.objectContaining({code: 'composition'}));
    });
    return late;
  });
  expect(handles).toThrow(expect.objectContaining({code: 'composition'}));
  await deferred;
  expect(initialState.users).toEqual([]);
});

it('rejects asynchronous composition before a late call resumes', async () => {
  expect(() =>
    buildFixtureScenario(async (s) => {
      await Promise.resolve();
      s.user({login: 'late'});
    })
  ).toThrow(expect.objectContaining({code: 'composition'}));
  await Bun.sleep(0);
});

it('preserves the cause of an aborted callback', () => {
  const cause = new Error('stop');
  expect(() =>
    buildFixtureScenario(() => {
      throw cause;
    })
  ).toThrow(expect.objectContaining({code: 'composition', cause}));
});

it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects non-integer public requests', (value) => {
  expect(allocateNumber([], {tag: 'explicit', value})).toEqual({tag: 'error', reason: 'out-of-range'});
});
