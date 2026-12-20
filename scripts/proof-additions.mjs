/** @file Checks handwritten Dafny additions for proof shortcuts. */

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
  const token = /@"(?:[^"]|"")*"|"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)'|\/\/[^\r\n]*|\/\*/g;
  let text = '';
  let cursor = 0;
  let match = token.exec(source);
  while (match) {
    text += source.slice(cursor, match.index);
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
    if (!isDafnyDeclaration(lines[index])) continue;
    if (!hasDeclarationBody(lines, index))
      throw new Error(`Proof addition has a bodyless declaration: ${lines[index].trim()}`);
  }
}

/** Locates one declaration's lines and determines whether it has a body. */
function hasDeclarationBody(lines, start) {
  const followingLines = lines.slice(start);
  const nextDeclaration = followingLines.slice(1).findIndex((line) => isDafnyDeclaration(line));
  const declaration = nextDeclaration === -1 ? followingLines : followingLines.slice(0, nextDeclaration + 1);
  return declaration.some((line) => opensDafnyBody(line));
}

/** Identifies Dafny declarations that must have bodies in additions. */
function isDafnyDeclaration(line) {
  return /^\s*(?:lemma|method|function|predicate)\b/.test(line);
}

/** Checks for a proof body. */
function opensDafnyBody(line) {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('{') && !trimmed.startsWith('{:')) return true;
  if (!isDafnyDeclaration(trimmed)) return false;
  const signature = trimmed.split(/\b(?:requires|ensures|decreases|reads|modifies)\b/, 1)[0];
  return /\{(?!:)/.test(signature);
}

/**
 * Checks the additions to one generated Dafny companion.
 *
 * @param additions Lines introduced by the proof author.
 * @throws Error if declarations lack bodies or a forbidden construct appears.
 * @example assertAllowedAdditions('lemma Example() {}')
 */
export function assertAllowedAdditions(additions) {
  const text = executableText(additions);
  const forbidden = [
    /\b(?:assume|expect)\b/,
    /decreases\s+\*/,
    /\{:axiom\}/,
    /@Axiom/,
    /\{:verify\s+false\}/,
    /\{:only\}/,
    /@VerifyOnly/,
    /\{:extern\}/,
    /@extern\b/
  ];
  if (forbidden.some((pattern) => pattern.test(text))) {
    throw new Error('Proof additions contain a forbidden construct.');
  }

  assertNoBodylessDeclarations(text.split(/\r?\n/));
}
