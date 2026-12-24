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
  let match = token.exec(source);
  while (match) {
    text += source.slice(cursor, match.index);
    if (['@"', '"'].includes(match[0])) throw new Error('Unclosed string in proof additions.');
    if (match[0] === '/*') token.lastIndex = afterComment(source, match.index);
    text += ' ';
    cursor = token.lastIndex;
    match = token.exec(source);
  }
  return text + source.slice(cursor);
}

/** Rejects declarations with no proof body in hand-maintained additions. */
function assertNoBodylessDeclarations(lines) {
  for (let index = 0; index < lines.length; index += 1) {
    if (!declarationKind(lines[index])) continue;
    if (!hasDeclarationBody(lines, index))
      throw new Error(`Proof addition has a bodyless declaration: ${lines[index].trim()}`);
  }
}

/** Locates one declaration's lines and determines whether it has a body. */
function hasDeclarationBody(lines, start) {
  const followingLines = lines.slice(start);
  const nextDeclaration = followingLines.slice(1).findIndex((line) => declarationKind(line));
  const declaration = nextDeclaration === -1 ? followingLines : followingLines.slice(0, nextDeclaration + 1);
  const meaningful = declaration.map((line) => line.trim()).filter(Boolean);
  const kind = declarationKind(meaningful[0]);
  const expressionBody = ['function', 'predicate'].includes(kind);
  const specification = meaningful.findIndex((line) => specificationKeyword.test(line));
  return meaningful.some((line, index) => {
    const inSpecification = specification !== -1 && index > specification;
    if (inSpecification && needsOperand(meaningful[index - 1])) return false;
    return opensDafnyBody(line, expressionBody);
  });
}

/** Identifies Dafny declarations that must have bodies in additions. */
function declarationKind(line) {
  const declaration = /^\s*(?:(?:opaque|ghost|static|least|greatest|twostate)\s+)*(lemma|method|function|predicate)\b/;
  return declaration.exec(line)?.[1];
}

const specificationKeyword = /\b(?:requires|ensures|decreases|reads|modifies)\b/;

/** A brace following a pending operand can introduce a set in the contract. */
function needsOperand(line) {
  return /(?:\b(?:ensures|requires|decreases|reads|modifies|in|then|else)|[=<>!+*(&|,:%/-])$/.test(line);
}

/** A final set display that supplies an operand still belongs to the contract. */
function hasTrailingBody(line) {
  if (/^\{(?!:).*\}$/.test(line)) return true;
  const body = /\{(?!:)[^{}]*\}$/.exec(line);
  return body !== null && !needsOperand(line.slice(0, body.index).trimEnd());
}

/** Recognizes proof bodies in the project style before the mandatory Dafny audit. */
function opensDafnyBody(trimmed, expressionBody) {
  const statementBody = /\{(?:\s*|[^{}]*;[^{}]*)\}$/.test(trimmed);
  if (opensSignatureBody(trimmed)) return true;
  const acceptsBody = expressionBody || statementBody;
  return acceptsBody && hasTrailingBody(trimmed);
}

/** Matches a standalone opening brace or a body before any specification. */
function opensSignatureBody(trimmed) {
  if (/^\{(?:\s*\}?\s*$|[^{}]*;)/.test(trimmed)) return true;
  if (!declarationKind(trimmed)) return false;
  const signature = trimmed.split(specificationKeyword, 1)[0];
  return /\{(?!:)/.test(signature);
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

  assertNoBodylessDeclarations(text.split(/\r?\n/));
}
