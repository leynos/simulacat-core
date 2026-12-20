/** @file Resolve explicitly seeded Bearer users after actor-header precedence. */
import type {Request} from 'express';
import {requestActorHeader, legacyGitHubUserHeader, legacySimulacatUserHeader} from '../store/actors.ts';

/** Synthetic identity lookup for one inbound request. */
export type BearerResolver = (request: Request) => string | undefined;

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
    return token ? users.get(token) : undefined;
  };
}
