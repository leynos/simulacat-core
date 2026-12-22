/**
 * @file Express router extension hooks for the simulation server.
 *
 * This module composes caller-provided router extensions with the built-in
 * routes supplied to `createFoundationSimulationServer`, wiring in GraphQL via
 * `createHandler` and exposing the shared `ExtendedSimulationStore`.
 */
import type {createFoundationSimulationServer} from '@simulacrum/foundation-simulator';
import {stringify} from 'node:querystring';
import {z} from 'zod';
import {createHandler} from './graphql/handler.ts';
import {commentMetrics} from './http/comment-metrics.ts';
import type {RequestObservation} from './http/comment-routes.ts';
import {registerCommentRoutes} from './rest/comments.ts';
import type {commentsSchema} from './rest/comment-options.ts';
import {buildBaseUrls, normalizeApiRoot} from './http/request-url.ts';
import {getUrlObservabilityMetrics, makeUrlObservationContext} from './http/url-observability.ts';
import {bearerResolver} from './middleware/bearer-resolver.ts';
import {requestActorMiddleware} from './middleware/request-actor.ts';
import {protectRequests} from './middleware/protected-requests.ts';
import {normalizeGitRefPath} from './rest/utils.ts';
import {createActorTelemetry} from './store/actors/observability.ts';
import {getActorObservabilityMetrics, observeAuthenticationFailure} from './store/actors.ts';
import type {ExtendedSimulationStore} from './store/index.ts';
import {getRepositoryWriteObservabilityMetrics} from './store/repository-observability.ts';
import {projectRefUrls} from './urls/ref.ts';

/**
 * The `extendRouter` callback shape expected by
 * `createFoundationSimulationServer`.
 *
 * Derived from the parameter types of the `extendRouter` option so callers
 * do not need to import it directly.
 */
type FoundationExtendRouter = NonNullable<Parameters<typeof createFoundationSimulationServer>[0]['extendRouter']>;

/** Shared 404 JSON payload returned by routes that cannot locate a resource. */
const notFound = {message: 'Not Found'};

/** Shared 400 JSON payload returned by routes whose request shape is invalid. */
const badRequest = {message: 'Bad Request'};

/**
 * Query string accepted by the OAuth authorize route.
 *
 * Express may surface a repeated parameter as an array, so each consumed value
 * must be a single string before it can be interpolated into the redirect.
 */
const oauthAuthorizeQuerySchema = z.object({
  redirect_uri: z.string(),
  state: z.string().optional(),
  env: z.string().optional()
});

/** Render fixed metric families without serializing caller data. */
function renderMetrics(telemetry: ReturnType<typeof createActorTelemetry>, comments: string): string {
  return [
    getActorObservabilityMetrics(telemetry),
    getUrlObservabilityMetrics(),
    getRepositoryWriteObservabilityMetrics(),
    comments
  ].join('');
}

/** Capture process settings once per listener, outside the route handlers. */
function commentRuntime(mount: string, fixedNow: string | undefined, metrics: ReturnType<typeof commentMetrics>) {
  return {
    mount,
    observeAuthenticationFailure,
    recordOutcome: metrics.record,
    apiUrl: process.env['SIMULACAT_GITHUB_API_URL'],
    writeClock: fixedNow ? () => new Date(fixedNow).toISOString() : () => new Date().toISOString()
  };
}

/**
 * Wraps a caller-provided router extension with Simulacat Core's built-in
 * routes.
 *
 * @example
 * ```ts
 * const router = extendRouter((app) => {
 *   app.get('/hello', (_request, response) => response.json({ok: true}));
 * });
 * ```
 *
 * @param extend Optional caller hook that can register extra routes.
 * @param apiRoot Configured API root used by built-in GraphQL URL projection.
 * @param comments Optional isolated comment fixtures.
 * @param onRequest Optional redacted request observer.
 * @returns A foundation `extendRouter` callback that installs built-in routes
 * before exposing the router to the caller hook.
 */
export const extendRouter =
  (
    extend:
      | ((router: Parameters<FoundationExtendRouter>[0], simulationStore: ExtendedSimulationStore) => void)
      | undefined,
    apiRoot = '/',
    comments?: z.output<typeof commentsSchema>,
    onRequest?: (event: RequestObservation) => void
  ) =>
  (router: Parameters<FoundationExtendRouter>[0], simulationStore: ExtendedSimulationStore) => {
    // Why: extension routes and built-in OpenAPI handlers must see the same request-scoped actor context.
    const mount = normalizeApiRoot(apiRoot);
    const bearerUsers = new Map(comments?.bearerUsers.map(({token, login}) => [token, login]));
    const metrics = commentMetrics(onRequest);
    const protectedMode = Boolean(comments || onRequest);
    const debug = ['1', 'true'].includes(process.env['SIMULACAT_ACTOR_OBSERVABILITY'] ?? '');
    const telemetry = createActorTelemetry(protectedMode, debug, {debug: (line) => console.debug(line)});
    if (protectedMode) protectRequests(router, {mount, onRequest: metrics.onRequest, now: comments?.now});
    router.use(requestActorMiddleware(bearerResolver(bearerUsers), telemetry));
    if (comments)
      registerCommentRoutes(router, simulationStore, comments, commentRuntime(mount, comments.now, metrics));

    extend?.(router, simulationStore);

    router.get('/health', (_, response) => {
      response.send({status: 'ok'});
    });

    router.get('/metrics', (_, response) => {
      const body = renderMetrics(telemetry, protectedMode ? metrics.render() : '');
      response.type('text/plain; version=0.0.4; charset=utf-8').send(body);
    });

    router.use('/graphql', createHandler(simulationStore, apiRoot, telemetry));

    router.get('/repos/:owner/:repo/git/ref/*ref', (request, response) => {
      // SAFETY: Express populates these segments for the declared route, and
      // the wildcard `ref` segment is always supplied as a string array.
      const {owner, repo, ref} = request.params as {owner: string; repo: string; ref: string[]};
      const qualifiedName = normalizeGitRefPath(ref.join('/'));
      const state = simulationStore.store.getState();
      const repository = simulationStore.selectors.getRepository(state, owner, repo);
      const item = repository ? simulationStore.selectors.getRef(state, {owner, repo, qualifiedName}) : undefined;

      if (!item) return response.status(404).json(notFound);
      const {SIMULACAT_GITHUB_API_URL: fallbackBaseUrl} = process.env;
      const baseUrls = buildBaseUrls(
        {
          protocol: request.protocol,
          host: request.headers.host ?? ''
        },
        apiRoot,
        fallbackBaseUrl,
        makeUrlObservationContext('rest', request.simulacatActor?.observationContext?.requestId)
      );
      return response.status(200).json(projectRefUrls(item, baseUrls));
    });

    router.get(['/login/oauth/authorize'], (request, response) => {
      const query = oauthAuthorizeQuerySchema.safeParse(request.query);
      if (!query.success) {
        return response.status(400).json(badRequest);
      }
      const {redirect_uri: redirectUri, state, env} = query.data;
      const code = 'dev_code';
      const qs = stringify({
        code,
        env,
        state
      });

      return response.status(302).redirect(`${redirectUri}?${qs}`);
    });

    router.post(['/login/oauth/access_token', '/api/v3/app/installations/:id/access_tokens'], (_request, response) => {
      // for /login/oauth/access_token
      const access_token = 'dev_access_token';
      // for /app/installations/:id/access_tokens
      const token = 'dev_token';
      const refresh_token = 'dev_refresh_token';
      const repository_selection = 'all';
      response.status(200).json({
        access_token,
        refresh_token,
        token,
        repository_selection
      });
    });
  };
