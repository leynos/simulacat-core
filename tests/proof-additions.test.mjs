/** @file Checks that proof additions cannot hide assumptions in apparent comments. */
import {describe, expect, it} from 'bun:test';
import {assertAllowedAdditions} from '../scripts/proof-additions.mjs';

describe('Dafny proof additions', () => {
  for (const signature of ['function Identity(n: int): int', 'predicate IsTrue()', 'lemma Example()', 'method Run()']) {
    it(`requires a body for ${signature}`, () => {
      expect(() => assertAllowedAdditions(signature)).toThrow('bodyless');
      expect(() => assertAllowedAdditions(`${signature} { true }`)).not.toThrow();
    });
  }

  it('distinguishes nested bodies from sets in specifications', () => {
    expect(() => assertAllowedAdditions('function Singleton(n: int): set<int> { {n} }')).not.toThrow();
    expect(() => assertAllowedAdditions('lemma Missing()\n  ensures {0} == {1}')).toThrow('bodyless');
    expect(() => assertAllowedAdditions('lemma Missing() ensures {0} == {1}')).toThrow('bodyless');
    expect(() => assertAllowedAdditions('lemma Ok() {\n}')).not.toThrow();
  });

  for (const literal of ['"http://"', '"/*"', '@"a""//"', String.raw`"a\"//"`]) {
    it(`keeps code following ${literal} visible`, () => {
      expect(() => assertAllowedAdditions(`assert ${literal} == ${literal}; assume false;`)).toThrow('forbidden');
    });
  }

  it('ignores comments and quoted keywords while retaining declaration boundaries', () => {
    expect(() => assertAllowedAdditions('assert "assume" == "assume"; // assume false')).not.toThrow();
    expect(() => assertAllowedAdditions('/* /* nested */ */ assume false;')).toThrow('forbidden');
    expect(() => assertAllowedAdditions('lemma A() // {}\nlemma B() {}')).toThrow('bodyless');
  });
});
