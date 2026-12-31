/** @file Unit contracts for repository activity ordering and history filtering. */
import {expect, test} from 'bun:test';
import fc from 'fast-check';
import {commitHistory} from '../src/graphql/activity.ts';
import {historyCommits, orderActivity} from '../src/store/activity-query.ts';
import {buildCommitFixture, buildIssueFixture, buildPullRequestFixture} from '../src/store/builders.ts';
import {githubCommitSchema, githubIssueSchema, githubPullRequestSchema} from '../src/store/entities.ts';
import {labelSchema} from '../src/store/entities/label.ts';
import {ENTITY_ID_OFFSETS} from '../src/store/entity-id-offsets.ts';
import type {ExtendedSimulationStore} from '../src/store/index.ts';

const coordinates = {owner: 'acme', repo: 'demo'};
const oldest = '2026-01-01T00:00:00Z';
const newest = '2026-01-03T00:00:00Z';
const invalid = 'not-a-date';
const activityTimes = fc.array(fc.integer({min: 0, max: 10}), {maxLength: 20});
const historyTimes = fc.array(fc.integer({min: 0, max: 10}), {minLength: 1, maxLength: 12});
const historyBound = fc.integer({min: 0, max: 10});
const historyBounds = fc.tuple(historyBound, historyBound);

/** Build one pull request for activity ordering contracts. */
const makePull = ({number, updated_at}: {number: number; updated_at: string}) =>
  buildPullRequestFixture({
    ...coordinates,
    number,
    title: `Pull ${number}`,
    updated_at,
    base: {ref: 'main', sha: 'base'},
    head: {ref: 'work', sha: 'head'}
  });

for (const [name, items] of [
  [
    'issues',
    [
      buildIssueFixture({...coordinates, number: 1, title: 'Old', updated_at: oldest}),
      buildIssueFixture({...coordinates, number: 2, title: 'Invalid', updated_at: invalid}),
      buildIssueFixture({...coordinates, number: 3, title: 'New', updated_at: newest})
    ]
  ],
  [
    'pull requests',
    [
      makePull({number: 1, updated_at: oldest}),
      makePull({number: 2, updated_at: invalid}),
      makePull({number: 3, updated_at: newest})
    ]
  ]
] as const) {
  test(`${name} put malformed timestamps after valid chronological results`, () => {
    expect(
      orderActivity([...items], {orderBy: {field: 'UPDATED_AT', direction: 'DESC'}}).map((item) => item.number)
    ).toEqual([3, 1, 2]);
    expect(
      orderActivity([...items], {orderBy: {field: 'UPDATED_AT', direction: 'ASC'}}).map((item) => item.number)
    ).toEqual([1, 3, 2]);
    expect(items.map((item) => item.number)).toEqual([1, 2, 3]);
  });
}

test('non-updated ordering leaves seeded activity untouched', () => {
  const items = [
    buildIssueFixture({...coordinates, number: 1, title: 'Old', updated_at: oldest}),
    buildIssueFixture({...coordinates, number: 2, title: 'New', updated_at: newest})
  ];
  expect(orderActivity(items, {orderBy: {field: 'CREATED_AT', direction: 'DESC'}})).toBe(items);
  expect(orderActivity(items, {})).toBe(items);
});

test('updated ordering is stable on equal timestamps', () => {
  const items = [
    buildIssueFixture({...coordinates, number: 1, title: 'First', updated_at: newest}),
    buildIssueFixture({...coordinates, number: 2, title: 'Second', updated_at: newest})
  ];
  expect(orderActivity(items, {orderBy: {field: 'UPDATED_AT', direction: 'DESC'}}).map((item) => item.number)).toEqual([
    1, 2
  ]);
  expect(orderActivity(items, {orderBy: {field: 'UPDATED_AT', direction: 'ASC'}}).map((item) => item.number)).toEqual([
    1, 2
  ]);
});

/** Assert the generated order and stable tie rule in either direction. */
const expectChronologicalOrder = ({
  items,
  descending
}: {
  items: {number: number; updated_at: string}[];
  descending: boolean;
}): void => {
  for (let index = 1; index < items.length; index++) {
    const left = Date.parse(items[index - 1]!.updated_at);
    const right = Date.parse(items[index]!.updated_at);
    expect(descending ? left >= right : left <= right).toBe(true);
    if (left === right) expect(items[index - 1]!.number).toBeLessThan(items[index]!.number);
  }
};

test('updated ordering preserves sortedness and all identities for arbitrary fixture times', () => {
  fc.assert(
    fc.property(activityTimes, fc.boolean(), (times, descending) => {
      const items = times.map((time, number) => ({number, updated_at: new Date(time * 1000).toISOString()}));
      const direction = descending ? 'DESC' : 'ASC';
      const sorted = orderActivity(items, {orderBy: {field: 'UPDATED_AT', direction}});
      expect(sorted.map((item) => item.number).toSorted((a, b) => a - b)).toEqual(items.map((item) => item.number));
      expectChronologicalOrder({items: sorted, descending});
    }),
    {numRuns: 100}
  );
});

for (const [name, schema, offset] of [
  ['issue', githubIssueSchema, ENTITY_ID_OFFSETS.ISSUE],
  ['pull request', githubPullRequestSchema, ENTITY_ID_OFFSETS.PULL_REQUEST]
] as const) {
  const input =
    name === 'issue'
      ? {...coordinates, number: 1, title: 'Valid'}
      : {...coordinates, number: 1, title: 'Valid', base: {ref: 'main', sha: 'base'}, head: {ref: 'work', sha: 'head'}};
  test(`${name} preserves REST int64 IDs even beyond the GraphQL Int range`, () => {
    expect(schema.safeParse({...input, id: 42}).success).toBe(true);
    expect(schema.safeParse({...input, id: 2_147_483_648}).success).toBe(true);
    expect(schema.safeParse({...input, number: 2_147_483_647 - offset}).success).toBe(true);
    expect(schema.safeParse({...input, number: 2_147_483_648 - offset}).success).toBe(true);
  });
}

test('commit filenames keep significant whitespace and reject empty paths', () => {
  const commit = githubCommitSchema.parse({...coordinates, sha: 'spaced', files: [{filename: ' docs/a.md '}]});
  expect(commit.files?.[0]?.filename).toBe(' docs/a.md ');
  expect(githubCommitSchema.safeParse({...coordinates, files: [{filename: ''}]}).success).toBe(false);
  expect(githubCommitSchema.safeParse({...coordinates, files: [{filename: ' '}]}).success).toBe(false);
});

test('fixture label names trim display whitespace and reject empty or missing names', () => {
  expect(labelSchema.parse({name: ' bug '}).name).toBe('bug');
  expect(labelSchema.safeParse({}).success).toBe(false);
  expect(labelSchema.safeParse({name: ''}).success).toBe(false);
  expect(labelSchema.safeParse({name: ' '}).success).toBe(false);
});

test('invalid commit history bounds fail clearly before traversal', () => {
  const tip = buildCommitFixture({...coordinates, sha: 'tip'});
  // SAFETY: invalid bounds are rejected before a parent lookup or any other
  // store operation; the test supplies only the two members reached.
  const base = {} as ExtendedSimulationStore;
  const store = Object.assign(base, {
    store: {getState: () => ({})},
    selectors: {getCommit: () => {}}
  });
  expect(() => commitHistory(store, tip, {since: 'invalid'}, (node) => node.sha)).toThrow('Invalid since timestamp');
  expect(() => commitHistory(store, tip, {until: 'invalid'}, (node) => node.sha)).toThrow('Invalid until timestamp');
});

test('commit history visits shared and cyclic ancestors once before filtering', () => {
  const shared = buildCommitFixture({
    ...coordinates,
    sha: 'shared',
    parents: [{sha: 'tip'}],
    files: [{filename: 'docs/a.md '}],
    commit: {committer: {date: oldest}}
  });
  const left = buildCommitFixture({
    ...coordinates,
    sha: 'left',
    parents: [{sha: 'shared'}],
    files: [{filename: 'docs-old/b.md'}],
    commit: {committer: {date: '2026-01-02T00:00:00Z'}}
  });
  const right = buildCommitFixture({
    ...coordinates,
    sha: 'right',
    parents: [{sha: 'shared'}],
    files: [{filename: 'docs/c.md'}],
    commit: {committer: {date: newest}}
  });
  const tip = buildCommitFixture({
    ...coordinates,
    sha: 'tip',
    parents: [{sha: 'left'}, {sha: 'right'}, {sha: 'missing'}],
    files: [{filename: 'docs/d.md'}],
    commit: {committer: {date: '2026-01-04T00:00:00Z'}}
  });
  const commits = new Map([shared, left, right, tip].map((node) => [node.sha, node]));
  const findParent = (sha: string) => commits.get(sha);

  expect(historyCommits(tip, findParent, {}).map((node) => node.sha)).toEqual(['tip', 'right', 'left', 'shared']);
  expect(historyCommits(tip, findParent, {path: 'docs'}).map((node) => node.sha)).toEqual(['tip', 'right', 'shared']);
  expect(historyCommits(tip, findParent, {path: 'docs/'}).map((node) => node.sha)).toEqual(['tip', 'right', 'shared']);
  expect(historyCommits(tip, findParent, {path: 'docs/a.md '}).map((node) => node.sha)).toEqual(['shared']);
  expect(historyCommits(tip, findParent, {path: 'docs/a.md'})).toEqual([]);
  expect(
    historyCommits(tip, findParent, {since: Date.parse(oldest), until: Date.parse(newest)}).map((node) => node.sha)
  ).toEqual(['right', 'left', 'shared']);
});

test('unbounded history puts malformed commit times last', () => {
  const malformed = buildCommitFixture({
    ...coordinates,
    sha: 'malformed',
    commit: {committer: {date: 'invalid'}}
  });
  const tip = buildCommitFixture({
    ...coordinates,
    sha: 'tip',
    parents: [{sha: 'malformed'}],
    commit: {committer: {date: newest}}
  });
  const findParent = (sha: string) => (sha === malformed.sha ? malformed : undefined);
  expect(historyCommits(tip, findParent, {}).map((node) => node.sha)).toEqual(['tip', 'malformed']);
  expect(historyCommits(tip, findParent, {since: Date.parse(oldest)}).map((node) => node.sha)).toEqual(['tip']);
});

/** Build one node's reachable parents with a possible shared link or cycle. */
const generatedParents = ({
  index,
  length,
  cyclic
}: {
  index: number;
  length: number;
  cyclic: boolean;
}): {sha: string}[] => {
  const parents: {sha: string}[] = [];
  if (index + 1 < length) parents.push({sha: `sha-${index + 1}`});
  else if (cyclic) parents.push({sha: 'sha-0'});
  if (index + 2 < length) parents.push({sha: `sha-${index + 2}`});
  return parents;
};

/** Build a reachable chain with shared parents and an optional final cycle. */
const generatedCommits = ({times, cyclic}: {times: number[]; cyclic: boolean}) =>
  times.map((seconds, index) =>
    buildCommitFixture({
      ...coordinates,
      sha: `sha-${index}`,
      parents: generatedParents({index, length: times.length, cyclic}),
      files: [{filename: index % 2 === 0 ? 'docs/a.md' : 'docs-old/b.md'}],
      commit: {committer: {date: new Date(seconds * 1000).toISOString()}}
    })
  );

/** Independent expected predicate for a bounded, exact-segment path query. */
const expectedHistoryMatch = (
  node: ReturnType<typeof buildCommitFixture>,
  {path, since, until}: {path: string; since: number; until: number}
): boolean => {
  const timestamp = Date.parse(node.commit.committer.date);
  const normalizedPath = path.replace(/\/+$/, '');
  return (
    timestamp >= since &&
    timestamp <= until &&
    (node.files?.some(({filename}) => filename === normalizedPath || filename.startsWith(`${normalizedPath}/`)) ??
      false)
  );
};

test('reachable history property preserves bounds, identities, order, and varied paths', () => {
  fc.assert(
    fc.property(
      historyTimes,
      fc.boolean(),
      fc.constantFrom('docs', 'docs/', 'docs-old', 'docs/a.md', 'doc'),
      historyBounds,
      (times, cyclic, path, [firstBound, secondBound]) => {
        const commits = generatedCommits({times, cyclic});
        const lookup = new Map(commits.map((node) => [node.sha, node]));
        const since = Math.min(firstBound, secondBound) * 1000;
        const until = Math.max(firstBound, secondBound) * 1000;
        const matching = historyCommits(commits[0]!, (sha) => lookup.get(sha), {path, since, until});
        expect(matching.map((node) => node.sha).toSorted()).toEqual(
          commits
            .filter((node) => expectedHistoryMatch(node, {path, since, until}))
            .map((node) => node.sha)
            .toSorted()
        );
        for (let index = 1; index < matching.length; index++) {
          expect(Date.parse(matching[index - 1]!.commit.committer.date)).toBeGreaterThanOrEqual(
            Date.parse(matching[index]!.commit.committer.date)
          );
        }
      }
    ),
    {numRuns: 50}
  );
});
