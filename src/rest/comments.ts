/** @file Isolated GitHub comment fixtures and REST routes for a simulation. */
import type {Request, Response, Router} from 'express';
import {z} from 'zod';
import {buildBaseUrls, type BaseUrls} from '../http/request-url.ts';
import {resolveActorContext} from '../store/actors.ts';
import type {ExtendedSimulationStore} from '../store/index.ts';

const positive = z.number().int().positive();
const row = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: positive,
  id: positive,
  body: z.string(),
  author: z.object({id: positive, login: z.string().min(1), type: z.string().min(1)}),
  createdAt: z.iso.datetime({offset: true}),
  updatedAt: z.iso.datetime({offset: true}),
  inReplyToId: positive.optional()
});
const rule = z.object({
  method: z.literal('POST'),
  path: z.string().startsWith('/'),
  times: positive,
  status: z.number().int().min(400).max(599),
  phase: z.enum(['before', 'after'])
});
const bearerUserSchema = z.object({token: z.string().min(1), login: z.string().min(1)});
export const commentsSchema = z.object({
  canonicalOwnership: z.boolean().default(false),
  issueComments: z.array(row).default([]),
  reviewComments: z.array(row).default([]),
  bearerUsers: z.array(bearerUserSchema).default([]),
  faults: z.array(rule).default([]),
  now: z.iso.datetime({offset: true}).optional()
});
/** Input fixtures and controls for one comment simulation. */
export type CommentsOptions = z.input<typeof commentsSchema>;
/** Allowlisted metadata for a completed simulated REST request. */
export type RequestObservation = {
  /** One-based completion order within the current simulation. */
  readonly sequence: number;
  /** HTTP method used by the client. */
  readonly method: string;
  /** Public route template or the anonymous unmapped label. */
  readonly route: string;
  /** HTTP response status sent to the client. */
  readonly status: number;
};
type Comment = z.output<typeof row>;
type Kind = 'issue' | 'review';
type Options = z.output<typeof commentsSchema>;
/** Send a GitHub-shaped error response. */
const error = (response: Response, status: number, message: string) => response.status(status).json({message});
/** Parse one positive, safe decimal path segment. */
const num = (value: string) => {
  if (!/^[1-9]\d*$/.test(value)) return;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return;
  return parsed;
};
/** Normalize a timestamp to a UTC ISO string. */
const stamp = (value: string) => new Date(value).toISOString();
/** Mark a route template for redacted observation. */
const record = (response: Response, route: string) => {
  response.locals['observationRoute'] = route;
};

type SeedState = ReturnType<ExtendedSimulationStore['store']['getState']>;
/** Validate explicit synthetic token mappings. */
const validateBearers = (options: Options, users: Map<string, number>) => {
  const seen = new Set<string>();
  for (const mapping of options.bearerUsers) {
    if (!users.has(mapping.login)) throw new Error('Unknown Bearer user');
    if (seen.has(mapping.token)) throw new Error('Duplicate Bearer token');
    seen.add(mapping.token);
  }
};
/** Validate the seeded identity shared by both comment families. */
function validateAuthor(item: Comment, users: Map<string, number>): void {
  if (users.get(item.author.login) !== item.author.id) throw new Error('Unknown comment author');
}

/** Ensure every issue seed has a valid target and author. */
const validateIssues = (
  store: ExtendedSimulationStore,
  state: SeedState,
  issues: Comment[],
  users: Map<string, number>
) => {
  for (const item of issues) {
    if (item.inReplyToId) throw new Error('Issue comment cannot have a review root');
    const target = store.selectors.getIssue(state, item) ?? store.selectors.getPullRequest(state, item);
    if (!store.selectors.getRepository(state, item.owner, item.repo) || !target)
      throw new Error('Unknown issue comment target');
    validateAuthor(item, users);
  }
};
/** Match a discussion independently of the comment family. */
function sameDiscussion(item: Comment, target: Pick<Comment, 'owner' | 'repo' | 'number'>): boolean {
  return item.owner === target.owner && item.repo === target.repo && item.number === target.number;
}

/** A seeded reply can only point to a top-level comment in its own review. */
function isParent(parent: Comment, reply: Comment): boolean {
  return parent.id === reply.inReplyToId && !parent.inReplyToId && sameDiscussion(parent, reply);
}

/** Ensure every review seed belongs to its pull request and root. */
const validateReviews = (
  store: ExtendedSimulationStore,
  state: SeedState,
  reviews: Comment[],
  users: Map<string, number>
) => {
  for (const item of reviews) {
    if (!store.selectors.getPullRequest(state, item)) throw new Error('Unknown review comment target');
    validateAuthor(item, users);
    if (item.inReplyToId && !reviews.some((root) => isParent(root, item))) throw new Error('Unknown review root');
  }
};
/** Reject duplicate and exhausted IDs within one comment family. */
const validateIds = (family: Comment[]) => {
  if (new Set(family.map((item) => item.id)).size !== family.length) throw new Error('Duplicate comment ID');
  if (family.some((item) => item.id >= Number.MAX_SAFE_INTEGER)) throw new Error('Comment ID space exhausted');
};
/** Avoid spreading large fixture arrays into a single function call. */
function nextCommentId(rows: Comment[]): number {
  let next = 1;
  for (const item of rows) next = Math.max(next, item.id + 1);
  return next;
}

/** Validate fixture references and copy mutable rows for one server. */
function validateAndCopySeed(store: ExtendedSimulationStore, options: Options) {
  const issues = options.issueComments.map((item) => ({...item}));
  const reviews = options.reviewComments.map((item) => ({...item}));
  const state = store.store.getState();
  const users = new Map(store.schema.users.selectTableAsList(state).map((user) => [user.login, user.id]));
  validateBearers(options, users);
  validateIssues(store, state, issues, users);
  validateReviews(store, state, reviews, users);
  validateIds(issues);
  validateIds(reviews);
  return {
    issues,
    reviews,
    nextId: {
      issue: nextCommentId(issues),
      review: nextCommentId(reviews)
    }
  };
}

/** Keep self links local even for clients that check GitHub ownership. */
function commentBases(item: Comment, urls: BaseUrls, canonical: boolean) {
  const slug = `${encodeURIComponent(item.owner)}/${encodeURIComponent(item.repo)}`;
  const base = `${urls.apiBaseUrl}/repos/${slug}`;
  const ownerBase = canonical ? `https://api.github.com/repos/${slug}` : base;
  const web = `${canonical ? 'https://github.com' : urls.webBaseUrl}/${slug}`;
  return {base, ownerBase, web};
}

/** Bind access to the validated fixture rows for a single listener. */
function commentRepository(store: ExtendedSimulationStore, options: Options) {
  const {issues, reviews, nextId} = validateAndCopySeed(store, options);
  const rules = options.faults.map((item) => ({...item}));
  const clock = options.now ? stamp(options.now) : undefined;

  const family = (kind: Kind) => (kind === 'issue' ? issues : reviews);
  const hasRepository = (request: Request) => {
    // SAFETY: Express supplies named segments for these registered routes.
    const {owner, repo} = request.params as {owner: string; repo: string};
    return store.selectors.getRepository(store.store.getState(), owner, repo);
  };
  const target = (request: Request, kind: Kind) => {
    // SAFETY: Express supplies named segments for these registered routes.
    const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
    const n = num(number);
    if (!n) return false;
    const state = store.store.getState();
    if (kind === 'review') return Boolean(store.selectors.getPullRequest(state, {owner, repo, number: n}));
    const issue = store.selectors.getIssue(state, {owner, repo, number: n});
    const pull = store.selectors.getPullRequest(state, {owner, repo, number: n});
    return Boolean(issue ?? pull);
  };
  const project = (item: Comment, kind: Kind, urls: BaseUrls) => {
    const {base, ownerBase, web} = commentBases(item, urls, options.canonicalOwnership);
    const common = {
      id: item.id,
      body: item.body,
      user: item.author,
      created_at: stamp(item.createdAt),
      updated_at: stamp(item.updatedAt)
    };
    if (kind === 'issue') {
      const pull = store.selectors.getPullRequest(store.store.getState(), item);
      return {
        ...common,
        url: `${base}/issues/comments/${item.id}`,
        issue_url: `${ownerBase}/issues/${item.number}`,
        html_url: `${web}/${pull ? 'pull' : 'issues'}/${item.number}#issuecomment-${item.id}`
      };
    }
    const projected = {
      ...common,
      url: `${base}/pulls/comments/${item.id}`,
      pull_request_url: `${ownerBase}/pulls/${item.number}`,
      html_url: `${web}/pull/${item.number}#discussion_r${item.id}`
    };
    return item.inReplyToId ? {...projected, in_reply_to_id: item.inReplyToId} : projected;
  };
  const fault = (request: Request) => {
    const [pathname] = request.originalUrl.split('?', 1);
    const item = rules.find((rule) => rule.times > 0 && rule.method === request.method && rule.path === pathname);
    if (item) item.times--;
    return item;
  };
  return {family, hasRepository, target, project, fault, clock, nextId, issues, reviews};
}

type Repository = ReturnType<typeof commentRepository>;
/** Resolve nested targets within their own pull request. */
function rootId(request: Request, reviews: Comment[]) {
  // SAFETY: Express supplies these segments for the registered reply route.
  const {owner, repo, number, root} = request.params as {owner: string; repo: string; number: string; root: string};
  const target = {owner, repo, number: Number(number)};
  const id = num(root);
  const parent = reviews.find((item) => item.id === id && sameDiscussion(item, target));
  return parent?.inReplyToId ?? parent?.id;
}

/** Resolve authors and roots before committing a simulated write. */
function writeActions(store: ExtendedSimulationStore, repository: Repository) {
  const {hasRepository, target, clock, nextId, family, reviews} = repository;
  const append = ({
    kind,
    request,
    body,
    author,
    inReplyToId
  }: {
    kind: Kind;
    request: Request;
    body: string;
    author: {id: number; login: string};
    inReplyToId: number | undefined;
  }) => {
    // SAFETY: Express supplies named segments for these registered routes.
    const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
    if (!Number.isSafeInteger(nextId[kind])) throw new Error('Comment ID space exhausted');
    const date = clock ?? new Date().toISOString();
    const item: Comment = {
      owner,
      repo,
      number: Number(number),
      id: nextId[kind]++,
      body,
      author: {id: author.id, login: author.login, type: 'User'},
      createdAt: date,
      updatedAt: date
    };
    if (inReplyToId) item.inReplyToId = inReplyToId;
    family(kind).push(item);
    return item;
  };
  const validTarget = (request: Request, kind: Kind) => Boolean(hasRepository(request)) && target(request, kind);
  const actorUser = (request: Request) => {
    if (!request.simulacatActor) return;
    const resolved = resolveActorContext(store, request.simulacatActor);
    return resolved.kind === 'authenticated' ? resolved.user : undefined;
  };
  const replyRoot = (kind: Kind, request: Request): number | false | undefined => {
    if (kind === 'issue') return;
    return rootId(request, reviews) ?? false;
  };
  return {validTarget, actorUser, replyRoot, append};
}
/** Filter and order eligible comments before selecting the requested page. */
function listComment(context: RouteContext, request: Request, response: Response) {
  const {kind, route, repository, actions} = context;
  const {family, project} = repository;
  const {validTarget} = actions;
  record(response, route);
  if (!validTarget(request, kind)) return error(response, 404, 'Not Found');
  const query = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      per_page: z.coerce.number().int().min(1).max(100).default(30),
      since: z.iso.datetime({offset: true}).optional()
    })
    .safeParse(request.query);
  if (!query.success) return error(response, 400, 'Bad Request');
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
  const discussion = {owner, repo, number: Number(number)};
  const rows = family(kind)
    .filter(
      (item) =>
        sameDiscussion(item, discussion) &&
        (!query.data.since || Date.parse(item.updatedAt) > Date.parse(query.data.since))
    )
    .toSorted((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a.id - b.id);
  const {page, per_page} = query.data;
  if (rows.length > page * per_page) {
    const next = new URL(request.originalUrl, context.urls.webBaseUrl);
    next.searchParams.set('page', String(page + 1));
    next.searchParams.set('per_page', String(per_page));
    response.setHeader('Link', `<${next.toString()}>; rel="next"`);
  }
  return response
    .status(200)
    .json(rows.slice((page - 1) * per_page, page * per_page).map((item) => project(item, kind, context.urls)));
}
/** Look up one comment within its repository. */
function singleComment(context: RouteContext, request: Request, response: Response) {
  const {kind, route, repository} = context;
  const {family, hasRepository, project} = repository;
  record(response, route);
  if (!hasRepository(request)) return error(response, 404, 'Not Found');
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, id} = request.params as {owner: string; repo: string; id: string};
  const item = family(kind).find(
    (candidate) => candidate.owner === owner && candidate.repo === repo && candidate.id === num(id)
  );
  return item ? response.status(200).json(project(item, kind, context.urls)) : error(response, 404, 'Not Found');
}
/** Reserve a matching fault only after the entire write has been validated. */
function writeComment(context: RouteContext, request: Request, response: Response) {
  const {kind, route, repository, actions} = context;
  const {fault} = repository;
  const {validTarget, actorUser, replyRoot, append} = actions;
  record(response, route);
  if (!validTarget(request, kind)) return error(response, 404, 'Not Found');
  const user = actorUser(request);
  if (!user) return error(response, 401, 'Authentication required');
  const body = z.object({body: z.string().min(1)}).safeParse(request.body);
  if (!body.success) return error(response, 422, 'Validation Failed');
  const inReplyToId = replyRoot(kind, request);
  if (inReplyToId === false) return error(response, 404, 'Not Found');
  const selected = fault(request);
  if (selected?.phase === 'before') return error(response, selected.status, 'Simulated failure');
  const item = append({kind, request, body: body.data.body, author: user, inReplyToId});
  if (selected) return error(response, selected.status, 'Simulated failure');
  return response.status(201).json(repository.project(item, kind, context.urls));
}
type RouteContext = {
  urls: BaseUrls;
  kind: Kind;
  route: string;
  repository: Repository;
  actions: ReturnType<typeof writeActions>;
};

/** Register six comment routes against an isolated fixture copy.
 * @param router Express router supplied by the simulator.
 * @param store Seeded simulator store.
 * @param options Validated comment fixtures and fault rules.
 * @throws Error if fixture identities, targets or reply roots are inconsistent.
 */
export function registerCommentRoutes(router: Router, store: ExtendedSimulationStore, options: Options): void {
  const repository = commentRepository(store, options);
  const actions = writeActions(store, repository);
  const base = '/repos/:owner/:repo';
  const bind = (kind: Kind, route: string, handler: typeof listComment) => {
    const context = {kind, route, repository, actions};
    return (request: Request, response: Response) => {
      const urls = buildBaseUrls(
        {protocol: request.protocol, host: request.headers.host},
        request.baseUrl,
        process.env['SIMULACAT_GITHUB_API_URL']
      );
      return handler({...context, urls}, request, response);
    };
  };
  const issueSingle = `${base}/issues/comments/:id`;
  router.get(issueSingle, bind('issue', issueSingle, singleComment));
  const issueList = `${base}/issues/:number/comments`;
  router.get(issueList, bind('issue', issueList, listComment));
  router.post(issueList, bind('issue', issueList, writeComment));
  const reviewSingle = `${base}/pulls/comments/:id`;
  router.get(reviewSingle, bind('review', reviewSingle, singleComment));
  const reviewList = `${base}/pulls/:number/comments`;
  router.get(reviewList, bind('review', reviewList, listComment));
  const reviewWrite = `${base}/pulls/:number/comments/:root/replies`;
  router.post(reviewWrite, bind('review', reviewWrite, writeComment));
}
