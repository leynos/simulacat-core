/**
 * @file Unit tests for request actor middleware decoration.
 *
 * Pass Express request doubles through requestActorMiddleware to check explicit
 * header precedence, synthetic Bearer resolution and the context seen by
 * downstream handlers.
 */
import {beforeEach, describe, expect, it} from 'bun:test';
import type {NextFunction, Request, Response} from 'express';
import {requestActorMiddleware} from '../src/middleware/request-actor.ts';
import {bearerResolver} from '../src/middleware/bearer-resolver.ts';
import {
  type ActorContextCarrier,
  correlationIdHeader,
  getActorObservabilityCounters,
  legacyGitHubUserHeader,
  legacySimulacatUserHeader,
  requestActorHeader,
  resetActorObservationCounters
} from '../src/store/actors.ts';

/** The request surface the middleware reads and decorates. */
type RequestDouble = ActorContextCarrier & {
  get(name: string): string | undefined;
};

/** Builds the small request surface the middleware reads in these tests. */
const requestWithHeaders = (headers: Record<string, string | undefined>): Request => {
  const request: RequestDouble = {get: (name) => headers[name]};
  // SAFETY: the middleware under test reads `get` and writes `simulacatActor`;
  // the double models exactly that surface and is never dispatched through Express.
  return request as Request;
};

/** Stands in for the Express response the middleware never reads. */
const unusedResponse = (): Response => {
  // SAFETY: `requestActorMiddleware` ignores its second argument entirely.
  return {} as Response;
};

/** Invokes the request actor middleware and asserts it passes control onward. */
const runMiddleware = (request: Request): void => {
  const middleware = requestActorMiddleware();
  let didCallNext = false;
  const next: NextFunction = () => {
    didCallNext = true;
  };
  middleware(request, unusedResponse(), next);
  expect(didCallNext).toBe(true);
};

it('uses an already selected actor without consulting actor headers again', () => {
  const actor = {kind: 'user', login: 'mona'} as const;
  const request = requestWithHeaders({
    get [requestActorHeader](): string {
      throw new Error('unexpected second actor lookup');
    },
    [correlationIdHeader]: 'trace'
  });
  requestActorMiddleware(() => actor)(request, unusedResponse(), () => {});
  expect(request.simulacatActor?.actor).toBe(actor);
  expect(request.simulacatActor?.parseResult.actor).toBe(actor);
  expect(request.simulacatActor?.observationContext?.requestId).toBe('trace');
});

it('selects mapped Bearer actors without synthesizing an actor header', () => {
  const request = requestWithHeaders({authorization: 'Bearer token'});
  const middleware = requestActorMiddleware(bearerResolver(new Map([['token', 'mona']])));
  middleware(request, unusedResponse(), () => {});
  expect(request.simulacatActor?.actor).toEqual({kind: 'user', login: 'mona'});
  expect(request.simulacatActor?.parseResult).toEqual({
    actor: {kind: 'user', login: 'mona'},
    source: 'preferred',
    outcome: 'parsed'
  });
  expect(request.get(requestActorHeader)).toBeUndefined();
});

it('keeps explicit and invalid actor headers ahead of mapped Bearer actors', () => {
  const middleware = requestActorMiddleware(bearerResolver(new Map([['token', 'mona']])));
  for (const [header, expected] of [
    ['user:writer', {kind: 'user', login: 'writer'}],
    ['invalid', {kind: 'anonymous'}]
  ] as const) {
    const request = requestWithHeaders({authorization: 'Bearer token', [requestActorHeader]: header});
    middleware(request, unusedResponse(), () => {});
    expect(request.simulacatActor?.actor).toEqual(expected);
    expect(request.simulacatActor?.parseResult.source).toBe('preferred');
  }
});

/** Registers tests for actor selection from preferred and legacy headers. */
const describeMiddlewareActorSelection = () => {
  describe('actor selection', () => {
    it('attaches an anonymous actor when no actor headers are present', () => {
      const request = requestWithHeaders({});

      runMiddleware(request);

      expect(request.simulacatActor?.actor).toEqual({kind: 'anonymous'});
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.anonymous.default.default': 1
      });
    });

    it('attaches a user actor from the preferred actor header', () => {
      const request = requestWithHeaders({[requestActorHeader]: 'user:dev'});

      runMiddleware(request);

      expect(request.simulacatActor?.actor).toEqual({kind: 'user', login: 'dev'});
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.user.parsed.preferred': 1
      });
    });

    it('attaches user actors from legacy compatibility headers', () => {
      const simulacatRequest = requestWithHeaders({[legacySimulacatUserHeader]: 'dev'});
      const githubRequest = requestWithHeaders({[legacyGitHubUserHeader]: 'reviewer'});

      runMiddleware(simulacatRequest);
      runMiddleware(githubRequest);

      expect(simulacatRequest.simulacatActor?.actor).toEqual({kind: 'user', login: 'dev'});
      expect(githubRequest.simulacatActor?.actor).toEqual({kind: 'user', login: 'reviewer'});
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.user.parsed.legacy-simulacat-user': 1,
        'rest-parse.user.parsed.legacy-github-user': 1
      });
    });

    it('prefers the preferred actor header over legacy headers when both are present', () => {
      const request = requestWithHeaders({
        [legacySimulacatUserHeader]: 'legacy-user',
        [requestActorHeader]: 'user:preferred-user'
      });

      runMiddleware(request);

      expect(request.simulacatActor?.actor).toEqual({kind: 'user', login: 'preferred-user'});
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.user.parsed.preferred': 1
      });
    });
  });
};

/** Registers tests for malformed headers, request isolation, and metadata. */
const describeMiddlewareFallbacks = () => {
  describe('fallbacks and metadata', () => {
    it('falls back to anonymous for malformed preferred actor headers', () => {
      const request = requestWithHeaders({[requestActorHeader]: 'definitely invalid'});

      runMiddleware(request);

      expect(request.simulacatActor).toMatchObject({
        actor: {kind: 'anonymous'},
        parseResult: {
          outcome: 'fallback',
          reason: 'invalid-preferred-header',
          source: 'preferred'
        }
      });
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.anonymous.fallback.preferred.invalid-preferred-header': 1
      });
    });

    it('does not leak state between sequential requests', () => {
      const first = requestWithHeaders({[requestActorHeader]: 'user:dev'});
      const second = requestWithHeaders({});

      runMiddleware(first);
      runMiddleware(second);

      expect(first.simulacatActor?.actor).toEqual({kind: 'user', login: 'dev'});
      expect(second.simulacatActor?.actor).toEqual({kind: 'anonymous'});
      expect(getActorObservabilityCounters()).toMatchObject({
        'rest-parse.user.parsed.preferred': 1,
        'rest-parse.anonymous.default.default': 1
      });
    });

    it('preserves request id observation context', () => {
      const request = requestWithHeaders({
        [correlationIdHeader]: 'request-123',
        [requestActorHeader]: 'user:dev'
      });

      runMiddleware(request);

      expect(request.simulacatActor?.observationContext).toEqual({requestId: 'request-123'});
    });
  });
};

describe('requestActorMiddleware', () => {
  beforeEach(() => {
    resetActorObservationCounters();
  });

  describeMiddlewareActorSelection();
  describeMiddlewareFallbacks();
});
