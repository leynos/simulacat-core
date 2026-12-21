/**
 * @file Resolve explicitly seeded Bearer users after actor-header precedence.
 *
 * The request actor middleware uses this lookup to select a fixture user
 * without forwarding a credential to the store. Explicit actor headers always
 * take precedence.
 */
import type {Request} from 'express';
import type {UserActor} from '../store/actors/types.ts';
import {requestActorHeader, legacyGitHubUserHeader, legacySimulacatUserHeader} from '../store/actors.ts';

/** Synthetic identity lookup for one inbound request. */
export type BearerResolver = (request: Request) => UserActor | undefined;

const overrides = [requestActorHeader, legacyGitHubUserHeader, legacySimulacatUserHeader];

/**
 * Preserve explicit actor selection even when its value is invalid.
 * @param users Mapping of synthetic tokens to seeded user logins.
 * @returns Resolver that yields no identity for an unmapped credential.
 */
export function bearerResolver(users: ReadonlyMap<string, string>): BearerResolver {
  return (request) => {
    if (overrides.some((name) => request.get(name) !== undefined)) return;
    const token = /^Bearer (.+)$/i.exec(request.get('authorization') ?? '')?.[1];
    const login = token ? users.get(token) : undefined;
    return login ? {kind: 'user', login} : undefined;
  };
}

/** Validate Bearer mappings against seeded users without retaining tokens.
 * @param model Current seeded users.
 * @param mappings Synthetic token mappings.
 * @throws Error for unknown users or duplicate tokens.
 */
export const validateBearerUsers = (
  model: {users: readonly {login: string}[]},
  mappings: readonly {token: string; login: string}[]
): void => {
  const seen = new Set<string>();
  for (const mapping of mappings) {
    if (!model.users.some((user) => user.login === mapping.login)) throw new Error('Unknown Bearer user');
    if (seen.has(mapping.token)) throw new Error('Duplicate Bearer token');
    seen.add(mapping.token);
  }
};
