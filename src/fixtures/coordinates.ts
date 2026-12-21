/** @file Validates fixture coordinates and trims seeded entity titles. */

import {z} from 'zod';

const refNamePattern = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** Validates the ASCII login grammar and GitHub's 1 to 39 character bound. */
export const loginSchema = z
  .string()
  .min(1)
  .max(39)
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/)
  .refine((login) => login.trim() === login);

/** Validates repository names without normalizing their supplied spelling. */
export const repositoryNameSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._-]+$/)
  .refine((name) => name !== '.' && name !== '..')
  .refine((name) => name.trim() === name);

/** Enforces the component and reserved-name restrictions for Git refs. */
const hasValidRefComponents = (name: string) =>
  name !== 'HEAD' &&
  !name.startsWith('-') &&
  !name.endsWith('.') &&
  !name.startsWith('refs/') &&
  name.trim() === name &&
  name.split('/').every((component) => !component.startsWith('.') && !component.endsWith('.lock')) &&
  !name.includes('..');

/** Validates short, canonical Git branch and tag names. */
export const refNameSchema = z.string().min(1).max(255).regex(refNamePattern).refine(hasValidRefComponents);

/** Detects forbidden C0 control characters and DEL in a blob path. */
const hasNoControlCharacters = (path: string) => {
  for (let index = 0; index < path.length; index += 1) {
    const codePoint = path.codePointAt(index) ?? 0;
    if (codePoint <= 31 || codePoint === 127) return false;
    if (codePoint > 65_535) index += 1;
  }

  return true;
};

/** Validates a repository-relative path without rewriting Unicode spelling. */
export const blobPathSchema = z
  .string()
  .min(1)
  .refine((path) => !path.startsWith('/'))
  .refine((path) => path.trim() === path)
  .refine(hasNoControlCharacters);

/** Trims a seeded title and rejects values that become empty. */
export const titleSchema = z.string().trim().min(1);
