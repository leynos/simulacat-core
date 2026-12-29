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
    expect(() => assertAllowedAdditions('lemma Missing()\n  ensures\n    {0} == {1}')).toThrow('bodyless');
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

it('keeps generated obligations outside handwritten comments', () => {
  expect(() => assertAllowedAdditions('/* note\n\n*/\n\nlemma Kept() {}', '\nlemma Kept() {}')).not.toThrow();
  const obligation = '  ensures false';
  const hidden = 'lemma Kept()\n  requires |@"\n  ensures false\n"| >= 0\n{}';
  expect(() => assertAllowedAdditions(hidden, 'lemma Kept()\n  ensures false\n{}')).toThrow('Unclosed');
  expect(() => assertAllowedAdditions('assert |@"one\ntwo"| > 0;')).not.toThrow();
  expect(() => assertAllowedAdditions('  ensures true', obligation)).toThrow('not additions-only');
  expect(() => assertAllowedAdditions(['/*', obligation, '*/'].join('\n'), obligation)).toThrow('Unclosed');
  expect(() => assertAllowedAdditions(['/* note', '*/', obligation].join('\n'), obligation)).not.toThrow();
});

it('accepts a brace-led statement body after the contract', () => {
  for (const kind of ['lemma', 'method']) {
    for (const body of ['{}', '{ }', '{ assert true; }']) {
      expect(() => assertAllowedAdditions(`@Verify(true)\n${kind} Ok() ensures true ${body}`)).not.toThrow();
    }
    expect(() => assertAllowedAdditions(`${kind} Missing() ensures {} == {}`)).toThrow('bodyless');
    expect(() => assertAllowedAdditions(`${kind} Missing() ensures 0 in {0}`)).toThrow('bodyless');
  }
  expect(() => assertAllowedAdditions('lemma Added()\n  ensures true\n{ assert true; }')).not.toThrow();
});

it('rejects split set comparisons after a specification keyword', () => {
  for (const display of ['{0}', '{}', '{\n0\n}']) {
    const lemma = `lemma Missing()\n  ensures\n    ${display}\n    == {1}`;
    expect(() => assertAllowedAdditions(lemma)).toThrow('bodyless');
  }
  expect(() => assertAllowedAdditions('predicate Valid()\n{ true }')).not.toThrow();
  expect(() => assertAllowedAdditions('lemma Empty()\n  ensures true\n{}')).not.toThrow();
});

it('separates generic return types from unfinished membership conditions', () => {
  const identity = 'function Identity(s: set<int>): set<int>\n{\n s\n}';
  expect(() => assertAllowedAdditions(identity)).not.toThrow();
  for (const operator of ['in', '!in', '==', '<', '>']) {
    const condition = `predicate Missing()\n requires 0 ${operator}\n {0}`;
    expect(() => assertAllowedAdditions(condition)).toThrow('bodyless');
    expect(() => assertAllowedAdditions(`${condition}\n{ true }`)).not.toThrow();
  }
});

it('requires bodies across modifier-led declaration boundaries', () => {
  const expressions = ['opaque function', 'ghost function', 'ghost predicate', 'greatest predicate'];
  const statements = ['least lemma', 'static lemma', 'twostate lemma', 'static ghost method'];
  for (const prefix of [...expressions, ...statements]) {
    const signature = `${prefix} Missing()`;
    expect(() => assertAllowedAdditions(`${signature} ensures false`)).toThrow('bodyless');
    expect(() => assertAllowedAdditions(`lemma Previous()\n${signature} {}`)).toThrow('bodyless');
  }
  for (const gap of [' ', '\n']) {
    expect(() => assertAllowedAdditions(`opaque function F(): int${gap}{ 1 }`)).not.toThrow();
    const signature = 'opaque function F(): int ensures true';
    expect(() => assertAllowedAdditions(`${signature}${gap}{ 1 }`)).not.toThrow();
    expect(() => assertAllowedAdditions(`${signature} && 0 in${gap}{ 1 }`)).toThrow('bodyless');
  }
});

it('rejects forbidden constructs in code but permits them in comments', () => {
  const statements = ['assume false;', 'expect false;', 'decreases *'];
  const attributes = ['{:only}', '{:extern}', '{:extern "c_name"}', '{:axiom }'];
  const disabled = ['{:verify false }', '{:verify /*skip*/ false}'];
  const annotations = ['@Extern', '@extern', '@Axiom', '@Verify(false)', '@VerifyOnly'];
  for (const construct of [...statements, ...attributes, ...disabled, ...annotations]) {
    expect(() => assertAllowedAdditions(`// ${construct}`)).not.toThrow();
    expect(() => assertAllowedAdditions(construct)).toThrow('forbidden');
  }
});

it('rejects bodyless declarations in compact modules and disjunctions', () => {
  for (const text of [
    'lemma Missing() ensures false lemma Present() {}',
    'module M { lemma Missing() ensures false }',
    ...['class', 'module', 'trait'].map((kind) => `lemma Missing() ensures false\n${kind} C {}`),
    'lemma Missing() ensures true || {0} == {1}'
  ]) {
    expect(() => assertAllowedAdditions(text)).toThrow('bodyless');
    expect(() => assertAllowedAdditions(`// generated\n${text}`, '// generated')).toThrow('bodyless');
  }
});

it('ignores parameter defaults and accepts complete cardinalities', () => {
  for (const signature of ['lemma L(s: set<int> := {})', 'function F(s: set<int> := {}): int']) {
    const contract = `${signature} ensures false`;
    expect(() => assertAllowedAdditions(contract)).toThrow('bodyless');
    expect(() => assertAllowedAdditions(`${contract} { 0 }`)).not.toThrow();
  }
  for (const size of ['|s|', '(|s|)'])
    expect(() => assertAllowedAdditions(`lemma Length(s: seq<int>)\n ensures 0 <= ${size}\n{}`)).not.toThrow();
});

it('distinguishes literal, cardinality and multiset operands from bodies', () => {
  const match = 'match b { case true => false case false => false }';
  for (const expression of [match, '"x" == "x"', "'x' == 'x'", 'multiset{0} == multiset{1}', '|{0}| == |{1}|']) {
    for (const clause of ['requires', 'ensures']) {
      for (const generated of [undefined, '// generated']) {
        const source = `${generated ?? ''}\nlemma Compare(b: bool) ${clause} ${expression}`;
        expect(() => assertAllowedAdditions(source, generated)).toThrow('bodyless');
        expect(() => assertAllowedAdditions(`${source} {}`, generated)).not.toThrow();
      }
    }
  }
});

it('keeps generated contracts contiguous while allowing helper contracts and proof steps', () => {
  const header = 'lemma Target(b: bool)\n  ensures b &&\n    {0} == {0}\n';
  const base = `${header}{\n}`;
  for (const extra of ['|| true', 'requires false'])
    expect(() => assertAllowedAdditions(`${header}${extra}\n{\n}`, base)).toThrow('contract');
  const helper = 'lemma Helper(b: bool) requires b {}';
  expect(() => assertAllowedAdditions(`${helper}\n${header}{\n  Helper(b);\n}`, base)).not.toThrow();
});
