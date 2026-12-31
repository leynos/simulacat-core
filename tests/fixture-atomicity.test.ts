/** @file Checks composer failure atomicity and lifetime. */
import {expect, it} from 'bun:test';
import {runInNewContext} from 'node:vm';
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

/** Retries the same branch name after an invalid Git identity. */
function buildBranch(retry: boolean) {
  return buildFixtureScenario((s) => {
    const owner = s.user({login: 'alice'});
    const author = s.user({login: 'bob', email: 'invalid'});
    const repository = s.repository({owner, name: 'widgets'});
    const input = {repository, name: 'topic'};
    if (retry) {
      expect(() => s.branch({...input, author})).toThrow(
        expect.objectContaining({code: 'invalid-input', entity: 'branch'})
      );
    }
    return s.branch({...input, author: owner});
  });
}

it('rejects invalid commit identities before consuming branch state', () => {
  expect(buildBranch(true)).toEqual(buildBranch(false));
});

it('rejects null-prototype thenables without invoking them', () => {
  let invoked = false;
  const result: unknown = runInNewContext('({__proto__: null, then: onThen})', {
    onThen: () => {
      invoked = true;
    }
  });
  expect(Object.getPrototypeOf(result)).toBeNull();
  expect(() => buildFixtureScenario(() => result)).toThrow(expect.objectContaining({code: 'composition'}));
  expect(invoked).toBe(false);
});

it('rejects promises from another realm', () => {
  const result: unknown = runInNewContext('Promise.resolve(1)');
  expect(result).not.toBeInstanceOf(Promise);
  expect(() => buildFixtureScenario(() => result)).toThrow(expect.objectContaining({code: 'composition'}));
});

it('locks the composer and preserves the cause when a then getter throws', () => {
  const cause = new Error('lookup failed');
  const build = () =>
    buildFixtureScenario((scenario) =>
      runInNewContext('({get then() { return inspect(); }})', {
        inspect(): never {
          expect(() => scenario.user({login: 'late'})).toThrow(expect.objectContaining({code: 'composition'}));
          throw cause;
        }
      })
    );
  expect(build).toThrow(expect.objectContaining({entity: 'scenario', code: 'composition', cause}));
});
