/**
 * @file Verify actor outcomes, listener isolation and protected metadata.
 *
 * The actor helpers and Express middleware share a listener policy. Run these
 * cases to check exact metric labels and detect leaked correlation data.
 */
import {initialState} from './reply-fixtures.ts';
import {requestActorMiddleware} from '../src/middleware/request-actor.ts';
import {expect, it, spyOn} from 'bun:test';
import {simulation} from '../src/index.ts';
import {githubAppInstallationSchema} from '../src/store/entities.ts';
import {
  buildActorContext,
  getActorObservabilityCounters,
  getActorObservabilityMetrics,
  observeResolvedRequestActor,
  requireUserActor,
  resolveRequestActor
} from '../src/store/actors.ts';
import {createActorTelemetry} from '../src/http/actors/observability.ts';
const logger = {debug: (line: string) => console.debug(line)};

const installation = githubAppInstallationSchema.parse({
  id: 99,
  app_id: 42,
  account: 'acme',
  created_at: '2026-01-01T00:00:00Z'
});
for (const [actor, outcome, reason] of [
  [{kind: 'app', appId: 42}, 'resolved', ''],
  [{kind: 'app', appId: 77}, 'unresolved', 'unmatched-app'],
  [{kind: 'installation', installationId: 99}, 'resolved', ''],
  [{kind: 'installation', installationId: 88}, 'unresolved', 'unmatched-installation']
] as const) {
  it(`reports ${actor.kind} ${outcome} with bounded labels`, () => {
    const telemetry = createActorTelemetry(false, false, logger);
    const resolved = resolveRequestActor(actor, {users: [], installations: [installation]});
    observeResolvedRequestActor('rest', actor, resolved, {telemetry});
    const key = ['rest-resolution', actor.kind, outcome, reason].filter(Boolean).join('.');
    expect(getActorObservabilityCounters(telemetry)).toEqual({[key]: 1});
    expect(getActorObservabilityMetrics(telemetry).split('\n')).toContain(
      `simulacat_actor_observations_total{event="rest-resolution",actor_kind="${actor.kind}",outcome="${outcome}",source="",reason="${reason}"} 1`
    );
  });
}

it('keeps injected authorization observations separate from the default sink', async () => {
  const telemetry = createActorTelemetry(true, false, logger);
  const context = buildActorContext({get: () => null}, telemetry);
  const server = await simulation().listen(0);
  try {
    const {simulationStore} = server;
    const observed: string[] = [];
    const result = requireUserActor(
      {transport: 'rest', surface: 'GET /user', context},
      simulationStore,
      (_input, selection) => observed.push(selection.kind)
    );
    expect(result).toEqual({failure: 'unauthenticated', resolvedActor: {kind: 'anonymous'}});
    expect(observed).toEqual(['unauthenticated']);
    expect(getActorObservabilityCounters(telemetry)).toEqual({});
  } finally {
    await server.ensureClose();
  }
});

it('passes original headers to extensions without exposing protected metadata', async () => {
  const server = await simulation({
    comments: {},
    extend: {
      extendRouter(router) {
        router.get('/inspect-actor', (request, response) => {
          response.json({
            header: request.get('x-request-id'),
            id: request.simulacatActor?.observationContext?.requestId
          });
        });
      }
    }
  }).listen(0);
  try {
    const response = await fetch(`http://localhost:${server.port}/inspect-actor`, {
      headers: {'x-request-id': 'sentinel'}
    });
    expect(await response.json()).toEqual({header: 'sentinel'});
  } finally {
    await server.ensureClose();
  }
});
it('keeps debug and counters independent for concurrent listener policies', () => {
  const visible = createActorTelemetry(false, true, logger);
  const hidden = createActorTelemetry(true, true, logger);
  const debug = spyOn(console, 'debug').mockImplementation(() => {});
  try {
    for (const telemetry of [visible, hidden]) {
      const context = buildActorContext({get: () => (telemetry.protectedMode ? 'secret' : 'visible')}, telemetry);
      observeResolvedRequestActor('rest', context.actor, {kind: 'anonymous'}, context.observationContext);
    }
    expect(debug.mock.calls).toHaveLength(1);
    const output = JSON.stringify(debug.mock.calls);
    expect(output).toContain('visible');
    expect(output).not.toContain('secret');
    for (const telemetry of [visible, hidden])
      expect(getActorObservabilityCounters(telemetry)).toEqual({'rest-resolution.anonymous.anonymous': 1});
  } finally {
    debug.mockRestore();
  }
});

it('uses the injected middleware observer without double-counting', async () => {
  const telemetry = createActorTelemetry(true, false, logger);
  const parsed: string[] = [];
  const server = await simulation({
    extend: {
      extendRouter(router) {
        router.get(
          '/parse-actor',
          requestActorMiddleware(
            () => ({kind: 'user', login: 'dev'}),
            telemetry,
            (transport, result) => {
              parsed.push(`${transport}:${result.actor.kind}`);
            }
          ),
          (request, response) => response.json(request.simulacatActor?.actor)
        );
      }
    }
  }).listen(0);
  try {
    const response = await fetch(`http://localhost:${server.port}/parse-actor`);
    expect(await response.json()).toEqual({kind: 'user', login: 'dev'});
    expect(parsed).toEqual(['rest:user']);
    expect(getActorObservabilityCounters(telemetry)).toEqual({});
  } finally {
    await server.ensureClose();
  }
});

it('attributes OpenAPI authentication failures only to the serving listener', async () => {
  const primary = await simulation({initialState, comments: {}}).listen(0);
  const other = await simulation().listen(0);
  try {
    const response = await fetch(`http://localhost:${primary.port}/user`, {
      headers: {'x-simulacat-actor': 'anonymous'}
    });
    expect(response.status).toBe(401);
    for (const server of [primary, other]) {
      const metrics = await fetch(`http://localhost:${server.port}/metrics`);
      const body = await metrics.text();
      expect(body.includes('event="rest-authentication"')).toBe(server === primary);
    }
  } finally {
    await Promise.all([primary.ensureClose(), other.ensureClose()]);
  }
});

it('retains the listener debug policy when the environment changes', () => {
  const key = 'SIMULACAT_ACTOR_OBSERVABILITY';
  const previous = process.env[key];
  const debug = spyOn(console, 'debug').mockImplementation(() => {});
  try {
    process.env[key] = '1';
    const telemetry = createActorTelemetry(false, true, logger);
    process.env[key] = '0';
    observeResolvedRequestActor('rest', {kind: 'anonymous'}, {kind: 'anonymous'}, {telemetry});
    expect(debug.mock.calls).toHaveLength(1);
  } finally {
    debug.mockRestore();
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

it('uses explicit listener settings after environment changes', () => {
  const original = process.env['SIMULACAT_ACTOR_OBSERVABILITY'];
  const debug = spyOn(console, 'debug').mockImplementation(() => {});
  try {
    process.env['SIMULACAT_ACTOR_OBSERVABILITY'] = '1';
    const telemetry = createActorTelemetry(false, false, logger);
    process.env['SIMULACAT_ACTOR_OBSERVABILITY'] = 'true';
    observeResolvedRequestActor('rest', {kind: 'anonymous'}, {kind: 'anonymous'}, {telemetry});
    expect(debug).not.toHaveBeenCalled();
    expect(getActorObservabilityCounters(telemetry)).toEqual({'rest-resolution.anonymous.anonymous': 1});
  } finally {
    if (original === undefined) delete process.env['SIMULACAT_ACTOR_OBSERVABILITY'];
    else process.env['SIMULACAT_ACTOR_OBSERVABILITY'] = original;
    debug.mockRestore();
  }
});

it('writes listener diagnostics only through the injected logger', () => {
  const lines: string[] = [];
  const consoleDebug = spyOn(console, 'debug').mockImplementation(() => {});
  try {
    const telemetry = createActorTelemetry(false, true, {debug: (line) => lines.push(line)});
    observeResolvedRequestActor('rest', {kind: 'anonymous'}, {kind: 'anonymous'}, {telemetry});
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"component":"simulacat.actor"');
    expect(consoleDebug).not.toHaveBeenCalled();
  } finally {
    consoleDebug.mockRestore();
  }
});

it('never consults ambient debug settings with explicit listener telemetry', () => {
  const original = process.env;
  const key = 'SIMULACAT_ACTOR_OBSERVABILITY';
  let reads = 0;
  try {
    process.env = new Proxy(original, {
      get(target, property: string) {
        if (property === key) reads += 1;
        return target[property];
      }
    });
    const lines: string[] = [];
    const telemetry = createActorTelemetry(false, true, {debug: (line) => lines.push(line)});
    observeResolvedRequestActor('rest', {kind: 'anonymous'}, {kind: 'anonymous'}, {telemetry});
    expect(lines).toHaveLength(1);
    expect(reads).toBe(0);
    // Verify the trap would catch a regression on this runtime.
    expect(process.env[key]).toBe(original[key]);
    expect(reads).toBe(1);
  } finally {
    process.env = original;
  }
});
