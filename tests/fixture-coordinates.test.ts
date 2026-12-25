/** @file Defines the accepted coordinate and title grammars for fixtures. */

import {describe, expect, it} from 'bun:test';
import {
  blobPathSchema,
  loginSchema,
  refNameSchema,
  repositoryNameSchema,
  titleSchema
} from '../src/fixtures/coordinates.ts';

/** Asserts that every supplied value passes its coordinate schema. */
const accepted = (schema: {safeParse: (value: string) => {success: boolean}}, values: string[]) => {
  for (const value of values) expect(schema.safeParse(value).success).toBe(true);
};

/** Asserts that every supplied value fails its coordinate schema. */
const rejected = (schema: {safeParse: (value: string) => {success: boolean}}, values: string[]) => {
  for (const value of values) expect(schema.safeParse(value).success).toBe(false);
};

describe('fixture coordinate policy', () => {
  it('accepts logins only within the ASCII grammar and length bounds', () => {
    accepted(loginSchema, ['a', 'A9', 'a-b', 'x'.repeat(38), 'x'.repeat(39)]);
    rejected(loginSchema, ['', 'x'.repeat(40), 'x'.repeat(77), '-a', 'a-', 'a--b', 'a b', 'a\n', 'é']);
  });

  it('accepts repository names without path separators or dot-only names', () => {
    accepted(repositoryNameSchema, ['a', 'repo.name_2', 'x'.repeat(100)]);
    rejected(repositoryNameSchema, ['', '.', '..', 'x'.repeat(101), 'has space', 'a/b', 'name\n']);
  });

  it('accepts only canonical branch and tag ref names', () => {
    accepted(refNameSchema, ['main', 'feature/next-step', 'v1.2', 'x'.repeat(255)]);
    rejected(refNameSchema, [
      '',
      'x'.repeat(256),
      '-topic',
      'refs/heads/main',
      'HEAD',
      '.hidden',
      'feature/.hidden',
      'main.lock',
      'release.',
      'feature/release.lock',
      'feature//nested',
      'feature/..',
      'a..b',
      'main\n',
      'māin'
    ]);
  });

  it('preserves valid blob paths and rejects unsafe boundaries', () => {
    accepted(blobPathSchema, ['README.md', 'src/a b.ts', 'δ/файл', 'dir/\u00A0name']);
    rejected(blobPathSchema, ['', '/README.md', ' README.md', 'README.md ', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007Fb']);
  });

  it('trims non-empty titles as part of parsing', () => {
    expect(titleSchema.parse('  Seeded title  ')).toBe('Seeded title');
    rejected(titleSchema, ['', '   ', '\n\t']);
  });
});
