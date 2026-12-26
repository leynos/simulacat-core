/**
 * @file Checks handwritten Dafny additions for proof shortcuts.
 * scripts/prove.mjs and tests/proof-additions.test.mjs use assertAllowedAdditions
 * with maintained source and an optional generated ancestor for comparison.
 */

/** Skip nested block comments without interpreting quotes inside them. */
function afterComment(source, start) {
  let depth = 1;
  const delimiter = /\/\*|\*\//g;
  delimiter.lastIndex = start + 2;
  for (const match of source.matchAll(delimiter)) {
    depth += match[0] === '/*' ? 1 : -1;
    if (depth === 0) return match.index + 2;
  }
  throw new Error('Unclosed block comment in proof additions.');
}

/** Treat quoted tokens atomically so a URL cannot start a line comment. */
function executableText(source) {
  const token = /@"(?:[^"]|"")*"(?!")|"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)'|\/\/[^\r\n]*|\/\*|@?"/g;
  let text = '';
  let cursor = 0;
  for (let match = token.exec(source); match; match = token.exec(source)) {
    text += source.slice(cursor, match.index);
    if (['@"', '"'].includes(match[0])) throw new Error('Unclosed string in proof additions.');
    if (match[0] === '/*') token.lastIndex = afterComment(source, match.index);
    text += match[0].startsWith('/') ? ' ' : ' 0 ';
    cursor = token.lastIndex;
  }
  return text + source.slice(cursor);
}

/** Check each declaration separately, including compact module members. */
function assertNoBodylessDeclarations(text) {
  const declarations = text.split(/\b(?:lemma|method|function|predicate)\b/).slice(1);
  for (const declaration of declarations) {
    if (!hasDeclarationBody(declaration)) throw new Error(`Proof addition has a bodyless declaration: ${declaration}`);
  }
}

const depthChanges = {'(': 1, '[': 1, ')': -1, ']': -1};

/** Ignore set defaults inside parameters and braces that supply contract operands. */
function hasDeclarationBody(declaration) {
  let depth = 0;
  for (const token of declaration.matchAll(/[()[\]]|\{(?!:)/g)) {
    if (token[0] !== '{') depth += depthChanges[token[0]];
    else if (isBodyCandidate(depth, declaration.slice(0, token.index))) return true;
  }
  return false;
}

/** Only braces at the declaration level can start a body. */
function isBodyCandidate(depth, prefix) {
  return depth === 0 && startsBody(prefix);
}

/** Generic return types end in >, but comparisons in specifications need a right operand. */
function startsBody(prefix) {
  if (!/\b(?:requires|ensures|decreases|reads|modifies)\b/.test(prefix)) return true;
  return endsExpression(prefix.trimEnd());
}

/** A closing cardinality bar completes an operand. A logical disjunction does not. */
function endsExpression(before) {
  if (before.endsWith('|')) {
    const bars = before.replaceAll('||', '').split('|').length - 1;
    return !before.endsWith('||') && bars % 2 === 0;
  }
  return !/(?:\b(?:ensures|requires|decreases|reads|modifies|in|then|else|multiset)|[=<>!+*(&|,:%{/-])$/.test(before);
}

/** Rejects block comments spanning generated obligations by scanning each added run separately. */
function addedCode(maintained, generated) {
  const baseline = generated.split(/\r?\n/);
  const runs = [];
  let index = 0;
  let pending = [];
  for (const line of maintained.split(/\r?\n/)) {
    if (line !== baseline[index]) {
      pending.push(line);
      continue;
    }
    index += 1;
    // Blank lines are interchangeable and cannot carry an obligation.
    if (!line.trim()) continue;
    runs.push(executableText(pending.join('\n')));
    pending = [];
  }
  if (index !== baseline.length) throw new Error('Maintained proof is not additions-only.');
  runs.push(executableText(pending.join('\n')));
  return runs.join('\n');
}

/**
 * Checks the additions to one generated Dafny companion.
 *
 * @param maintained Handwritten lines or the complete maintained companion.
 * @param generated Optional original generated text when checking a complete companion.
 * @throws Error if declarations lack bodies or a forbidden construct appears.
 * @example assertAllowedAdditions('lemma Example() {}')
 */
export function assertAllowedAdditions(maintained, generated) {
  const text = generated === undefined ? executableText(maintained) : addedCode(maintained, generated);
  const forbidden = [
    /\b(?:assume|expect)\b/,
    /decreases\s+\*/,
    /\{\s*:\s*(?:axiom|only|extern)\b/,
    /\{\s*:\s*verify\s+false\b/,
    /@(?:Axiom|VerifyOnly|[Ee]xtern)\b|@Verify\s*\(\s*false\s*\)/
  ];
  if (forbidden.some((pattern) => pattern.test(text)))
    throw new Error('Proof additions contain a forbidden construct.');

  assertNoBodylessDeclarations(text);
}
