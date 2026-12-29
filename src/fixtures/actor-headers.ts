/** @file Formats fixture actors for the simulator's existing request parser. */
import {requestActorHeader} from '../store/actors.ts';
import type {AnonymousFixtureActor, FixtureActor} from './handles.ts';

/** Request headers selecting one fixture actor. */
export type FixtureActorHeaders = Readonly<{
  /** Header value consumed by the request actor parser. */
  [requestActorHeader]: `user:${string}` | 'anonymous';
}>;
/** Selects an anonymous request without requiring a seeded user. */
export const anonymousFixtureActor: AnonymousFixtureActor = Object.freeze({kind: 'anonymous'});

/**
 * Selects an actor without granting any permissions.
 * @param actor Seeded user handle or the anonymous actor.
 * @returns The request header with the original login spelling.
 * @example actorHeaders(anonymousFixtureActor) // {'x-simulacat-actor':'anonymous'}
 */
export function actorHeaders(actor: FixtureActor): FixtureActorHeaders {
  return Object.freeze({
    [requestActorHeader]: actor.kind === 'anonymous' ? 'anonymous' : (`user:${actor.login}` as const)
  });
}
