/** @file Checks strict fixture attributes and caller-owned input isolation. */
import {describe, expect, it} from 'bun:test';
import {buildFixtureScenario, FixtureScenarioError} from '../src/index.ts';
import type {ScenarioRepositoryInput} from '../src/index.ts';

/** Builds a minimal owner and repository for a supplied repository input. */
function seedRepository(input: Partial<Omit<ScenarioRepositoryInput, 'owner' | 'name'>> = {}) {
  return buildFixtureScenario((scenario) => {
    const alice = scenario.user({login: 'alice'});
    const acme = scenario.organization({login: 'acme', members: [alice]});
    const widgets = scenario.repository({owner: acme, name: 'widgets', ...input});
    return {alice, acme, widgets};
  });
}

/** Requires a builder call to report a structured invalid-input error. */
function expectInvalidInput(build: () => void, field?: string) {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(FixtureScenarioError);
    expect(error).toMatchObject({code: 'invalid-input'});
    if (field) expect(error).toMatchObject({violations: [{path: ['attributes', field]}]});
    return;
  }
  throw new Error('Expected invalid fixture input');
}

/** Recursively checks that every object owned by a scenario is frozen. */
function isDeeplyFrozen<Value>(value: Value): boolean {
  if (!(value instanceof Object)) return true;
  return Object.isFrozen(value) && Object.values(value).every((child) => isDeeplyFrozen(child));
}

for (const [kind, state, field] of [
  ['issue', 'open', 'closed_at'],
  ['pullRequest', 'open', 'closed_at'],
  ['pullRequest', 'closed', 'merged_at']
] as const) {
  it(`rejects ${field} for ${state} ${kind}`, () => {
    expectInvalidInput(
      () =>
        buildFixtureScenario((scenario) => {
          const author = scenario.user({login: 'alice'});
          const repository = scenario.repository({owner: author, name: 'widgets'});
          const attributes = {[field]: '2024-01-02T03:04:05.000Z'};
          const input = {repository, author, title: 'Change', state, attributes};
          if (kind === 'issue') return scenario.issue(input);
          const head = scenario.branch({repository, name: 'feature'});
          return scenario.pullRequest({...input, head});
        }),
      field
    );
  });
}

describe('fixture attributes and ownership', () => {
  it('accepts documented attributes and closed lifecycle timestamps', () => {
    const result = buildFixtureScenario((scenario) => {
      const alice = scenario.user({login: 'alice'});
      const acme = scenario.organization({login: 'acme', members: [alice], attributes: {description: 'Team'}});
      const widgets = scenario.repository({owner: acme, name: 'widgets', attributes: {topics: ['typescript']}});
      const feature = scenario.branch({repository: widgets, name: 'feature/fix'});
      const bug = scenario.issue({
        repository: widgets,
        author: alice,
        title: 'Bug',
        state: 'closed',
        attributes: {closed_at: '2024-01-02T03:04:05.000Z'}
      });
      scenario.pullRequest({
        repository: widgets,
        author: alice,
        title: 'Fix',
        head: feature,
        state: 'merged',
        attributes: {closed_at: '2024-01-02T03:04:05.000Z', merged_at: '2024-01-02T03:04:05.000Z'}
      });
      return {bug};
    });
    expect(result.initialState.organizations[0]?.description).toBe('Team');
    expect(result.initialState.repositories[0]?.topics).toEqual(['typescript']);
    expect(result.initialState.issues?.[0]?.closed_at).toBe('2024-01-02T03:04:05.000Z');
  });

  it('rejects owned and nested unknown fields', () => {
    expectInvalidInput(() =>
      buildFixtureScenario((scenario) => {
        const alice = scenario.user({login: 'alice'});
        const acme = scenario.organization({login: 'acme', members: [alice]});
        const input = {owner: acme, name: 'widgets'};
        Reflect.set(input, 'id', 44);
        return scenario.repository(input);
      })
    );
    const attributes = {topics: ['typescript']};
    Reflect.set(attributes, 'pushed_at', 'caller-owned');
    expectInvalidInput(() => seedRepository({attributes}));
    const security = {advanced_security: {status: 'enabled'}};
    Reflect.set(security.advanced_security, 'extra', true);
    expectInvalidInput(() => seedRepository({attributes: {security_and_analysis: security}}));
  });

  it('copies caller inputs and freezes its state and handles', () => {
    const topics = ['typescript'];
    const attributes = {topics};
    const result = buildFixtureScenario((scenario) => {
      const alice = scenario.user({login: 'alice'});
      const acme = scenario.organization({login: 'acme', members: [alice]});
      const widgets = scenario.repository({owner: acme, name: 'widgets', attributes});
      topics.push('changed');
      attributes.topics = ['mutated'];
      return {alice, widgets};
    });
    topics.push('later');
    expect(result.initialState.repositories[0]?.topics).toEqual(['typescript']);
    expect(Object.isFrozen(result)).toBe(true);
    expect(isDeeplyFrozen(result.initialState)).toBe(true);
    expect(isDeeplyFrozen(result.handles.alice)).toBe(true);
    expect(isDeeplyFrozen(result.handles.widgets)).toBe(true);
    expect(Object.isFrozen(result.handles)).toBe(false);
  });
});
