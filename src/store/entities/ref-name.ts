/**
 * @file Normalizes Git refs and resolves fixture lookup keys without I/O.
 *
 * The schema in ref.ts shares this policy with the REST readers via
 * src/rest/utils.ts, the store selectors in src/store/early-entity-selectors.ts
 * and the GraphQL reader in src/graphql/converters/repository.ts.
 * LemmaScript reads the contract directives below. Run `make prove` to check
 * proofs/src/store/entities/ref-name.dfy against the translated kernel.
 */
//@ backend dafny
//@ option string-semantics javascript-utf16
//@ option dafny-library local

/** Git object kind used to qualify bare names. */
export type RefObjectType = 'commit' | 'tag';
/** Reason a name cannot be normalized unambiguously. */
export type RefNameReason = 'empty' | 'empty-name' | 'nested-namespace' | 'reserved';
/** Canonical key and full ref, or a normalization failure. */
export type RefNameResult =
  | {
      /** Discriminant for this variant. */
      tag: 'ok';
      /** Canonical key used by the store. */
      qualifiedName: string;
      /** Full Git ref including its namespace. */
      ref: string;
    }
  | {
      /** Discriminant for this variant. */
      tag: 'error';
      /** Reason the operation failed. */
      reason: RefNameReason;
    };
/** Lookup key for the store or a missing ref. */
export type RefLookup =
  | {
      /** Discriminant for this variant. */
      tag: 'found';
      /** Canonical key used by the store. */
      qualifiedName: string;
    }
  | {
      /** Discriminant for this variant. */
      tag: 'missing';
    };

/** Rejects ambiguous names after stripping exactly one branch or tag namespace. */
function namedRef(raw: string, name: string): RefNameResult {
  //@ verify
  if (name === '') return {tag: 'error', reason: 'empty-name'};
  if (name.startsWith('refs/')) return {tag: 'error', reason: 'nested-namespace'};
  return {tag: 'ok', qualifiedName: name, ref: raw};
}

/** Recognizes incomplete namespace names before accepting an opaque ref. */
function otherRef(raw: string): RefNameResult {
  //@ verify
  const reservedNamespace = raw === 'refs/heads' || raw === 'refs/tags';
  if (raw === 'refs/' || reservedNamespace) return {tag: 'error', reason: 'reserved'};
  return {tag: 'ok', qualifiedName: raw, ref: raw};
}

/**
 * Canonicalizes a trimmed ref, retaining the namespace of an explicit ref.
 *
 * @param raw Trimmed name or full ref.
 * @param objectType Selects the default namespace for short names.
 * @returns Both canonical names or the reason the name is unrepresentable.
 * @example normalizeRefName('refs/tags/v1', 'commit') // qualifiedName is v1
 */
export function normalizeRefName(raw: string, objectType: RefObjectType): RefNameResult {
  //@ verify
  //@ ensures \result.tag === 'ok' ==> \result.qualifiedName.length > 0
  //@ ensures \result.tag === 'ok' ==> \result.ref.startsWith('refs/')
  //@ ensures \result.tag === 'ok' ==> !\result.qualifiedName.startsWith('refs/heads/') && !\result.qualifiedName.startsWith('refs/tags/')
  //@ ensures raw === '' ==> \result.tag === 'error' && \result.reason === 'empty'
  //@ ensures raw !== '' && raw.startsWith('refs/heads/') && raw.length === 11 ==> \result.tag === 'error' && \result.reason === 'empty-name'
  //@ ensures raw !== '' && raw.startsWith('refs/heads/') && raw.length > 11 && raw.slice(11).startsWith('refs/') ==> \result.tag === 'error' && \result.reason === 'nested-namespace'
  //@ ensures raw !== '' && raw.startsWith('refs/heads/') && raw.length > 11 && !raw.slice(11).startsWith('refs/') ==> \result.tag === 'ok' && \result.qualifiedName === raw.slice(11) && \result.ref === raw
  //@ ensures raw.startsWith('refs/tags/') && raw.length === 10 ==> \result.tag === 'error' && \result.reason === 'empty-name'
  //@ ensures raw.startsWith('refs/tags/') && raw.length > 10 && raw.slice(10).startsWith('refs/') ==> \result.tag === 'error' && \result.reason === 'nested-namespace'
  //@ ensures raw.startsWith('refs/tags/') && raw.length > 10 && !raw.slice(10).startsWith('refs/') ==> \result.tag === 'ok' && \result.qualifiedName === raw.slice(10) && \result.ref === raw
  //@ ensures raw.startsWith('refs/') && !raw.startsWith('refs/heads/') && !raw.startsWith('refs/tags/') && (raw === 'refs/' || raw === 'refs/heads' || raw === 'refs/tags') ==> \result.tag === 'error' && \result.reason === 'reserved'
  //@ ensures raw.startsWith('refs/') && !raw.startsWith('refs/heads/') && !raw.startsWith('refs/tags/') && raw !== 'refs/' && raw !== 'refs/heads' && raw !== 'refs/tags' ==> \result.tag === 'ok' && \result.qualifiedName === raw && \result.ref === raw
  //@ ensures raw !== '' && !raw.startsWith('refs/') ==> \result.tag === 'ok' && \result.qualifiedName === raw && \result.ref === (objectType === 'tag' ? 'refs/tags/' + raw : 'refs/heads/' + raw)
  //@ ensures \result.tag === 'error' && \result.reason === 'empty' ==> raw === ''
  //@ ensures \result.tag === 'error' && \result.reason === 'empty-name' ==> raw === 'refs/heads/' || raw === 'refs/tags/'
  //@ ensures \result.tag === 'error' && \result.reason === 'nested-namespace' ==> raw.startsWith('refs/heads/') && raw.slice(11).startsWith('refs/') || raw.startsWith('refs/tags/') && raw.slice(10).startsWith('refs/')
  //@ ensures \result.tag === 'error' && \result.reason === 'reserved' ==> raw === 'refs/' || raw === 'refs/heads' || raw === 'refs/tags'
  //@ ensures \result.tag === 'ok' ==> \result.ref === raw || \result.ref === 'refs/heads/' + \result.qualifiedName || \result.ref === 'refs/tags/' + \result.qualifiedName
  //@ ensures \result.tag === 'ok' && \result.qualifiedName.startsWith('refs/') ==> \result.ref === \result.qualifiedName
  //@ ensures \result.tag === 'ok' && !\result.qualifiedName.startsWith('refs/') ==> \result.ref === 'refs/heads/' + \result.qualifiedName || \result.ref === 'refs/tags/' + \result.qualifiedName
  if (raw === '') return {tag: 'error', reason: 'empty'};
  if (raw.startsWith('refs/heads/')) return namedRef(raw, raw.slice(11));
  if (raw.startsWith('refs/tags/')) return namedRef(raw, raw.slice(10));
  if (raw.startsWith('refs/')) return otherRef(raw);
  const prefix = objectType === 'tag' ? 'refs/tags/' : 'refs/heads/';
  return {tag: 'ok', qualifiedName: raw, ref: prefix + raw};
}

/**
 * Resolves a GraphQL name to its store key component.
 *
 * @param qualifiedName Short name or full ref.
 * @returns The stored name or a missing marker.
 * @example refLookupName('refs/heads/main') // found main
 */
export function refLookupName(qualifiedName: string): RefLookup {
  //@ verify
  const normalized = normalizeRefName(qualifiedName, 'commit');
  if (normalized.tag === 'error') return {tag: 'missing'};
  return {tag: 'found', qualifiedName: normalized.qualifiedName};
}

/**
 * Resolves namespace-relative REST paths and bare names.
 *
 * @param path Decoded path following git/ref/.
 * @returns The stored name or a missing marker.
 * @example refLookupNameFromRestPath('tags/v1') // found v1
 */
export function refLookupNameFromRestPath(path: string): RefLookup {
  //@ verify
  //@ ensures (path.startsWith('heads/') || path.startsWith('tags/')) ==> \result.tag === 'found' || \result.tag === 'missing'
  //@ ensures path === 'heads/' || path === 'tags/' ==> \result.tag === 'missing'
  const relative = path.startsWith('heads/') || path.startsWith('tags/');
  const normalized = normalizeRefName(relative ? 'refs/' + path : path, 'commit');
  if (normalized.tag === 'error') return {tag: 'missing'};
  return {tag: 'found', qualifiedName: normalized.qualifiedName};
}
