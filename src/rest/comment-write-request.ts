/**
 * @file Translate one comment POST into a domain write command or refusal.
 *
 * The REST response adapter supplies actor resolution and a listener-local
 * clock. Translation selects the permitted reply root before reading the
 * clock, and never records authentication observations itself.
 */
import type {Request} from 'express';
import type {observeAuthenticationFailure, resolveActorContext} from '../store/actors.ts';
import {commentBodySchema} from '../store/comments.ts';
import type {Outcome, commitComment} from './comment-write.ts';
import {discussion, num, validTarget, type ReadContext} from './comment-route-context.ts';

/** Dependencies required to translate a write request. */
export type WriteContext = ReadContext & {
  resolveActor: (actor: Request['simulacatActor']) => ReturnType<typeof resolveActorContext> | undefined;
  writeClock: () => string;
  writes: Parameters<typeof commitComment>[0];
};

type Refusal = Extract<Outcome, {outcome: 'refused'}>;
/** A validated command, ordinary refusal, or unauthenticated actor. */
export type WriteRequest =
  | {kind: 'command'; command: Parameters<typeof commitComment>[1]}
  | {kind: 'refusal'; result: Refusal}
  | {
      kind: 'authentication';
      result: Refusal;
      actor: Parameters<typeof observeAuthenticationFailure>[1];
      observationContext: Parameters<typeof observeAuthenticationFailure>[3];
    };

/** Validate the requested reply root and return its top-level ID. */
const requestedRoot = (context: WriteContext, request: Request): number | false | undefined => {
  if (context.kind === 'issue') return undefined;
  const target = discussion(request);
  // SAFETY: Express supplies the root segment for the registered reply route.
  const root = num((request.params as {root: string}).root);
  if (target.number === undefined || root === undefined) return false;
  return context.queries.root({...target, number: target.number}, root) ?? false;
};

/** Build the domain command after authentication has succeeded. */
function authenticatedWrite(context: WriteContext, request: Request, user: {id: number; login: string}): WriteRequest {
  const parsed = commentBodySchema.safeParse(request.body);
  if (!parsed.success) return {kind: 'refusal', result: {outcome: 'refused', reason: 'validation'}};
  const inReplyToId = requestedRoot(context, request);
  if (inReplyToId === false) return {kind: 'refusal', result: {outcome: 'refused', reason: 'missing'}};
  const target = discussion(request);
  if (target.number === undefined) return {kind: 'refusal', result: {outcome: 'refused', reason: 'missing'}};
  const date = context.writeClock();
  return {
    kind: 'command',
    command: {
      kind: context.kind,
      path: request.originalUrl.split('?', 1)[0] ?? '',
      draft: {
        ...target,
        number: target.number,
        body: parsed.data.body,
        author: {id: user.id, login: user.login, type: 'User'},
        createdAt: date,
        updatedAt: date,
        inReplyToId
      }
    }
  };
}

/** Build a write command after target, actor, body and root validation.
 * @param context Request-local domain queries, actor resolver and write clock.
 * @param request The matched Express request.
 * @returns A validated command or a classified refusal for the HTTP adapter.
 */
export function prepareWrite(context: WriteContext, request: Request): WriteRequest {
  if (!validTarget(context, request)) return {kind: 'refusal', result: {outcome: 'refused', reason: 'missing'}};
  const actorContext = request.simulacatActor;
  const resolved = context.resolveActor(actorContext);
  if (resolved?.kind === 'authenticated') return authenticatedWrite(context, request, resolved.user);
  return {
    kind: 'authentication',
    result: {outcome: 'refused', reason: 'authentication'},
    actor: resolved?.resolvedActor ?? {kind: 'anonymous'},
    observationContext: actorContext?.observationContext
  };
}
