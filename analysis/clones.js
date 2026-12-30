import { hash as digest } from 'node:crypto'
import ts from 'typescript'

const WINDOW = 50
const MARKUP_MINIMUM = 90 // 忽略常见 HTML 页头
const MIN_LINES = 5

// 先识别字符串，再按语言跳过注释。Python 的 // 是整除，字符串中的 # 也属于文本。
function lex(comment) {
  const string = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/
  const token = /[\p{ID_Continue}$]+|\S/u
  return new RegExp(string.source + '|(?<note>' + comment.source + ')|' + token.source, 'gu')
}

const TOKEN = lex(/\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*|<!--[\s\S]*?-->/)
const PYTHON = lex(/#[^\n]*/)

const LUA = lex(/--\[\[[\s\S]*?\]\]|--[^\n]*/)

export function simpleValue(node, read = simpleValue) {
  if (
    ts.isLiteralExpression(node) ||
    ts.isIdentifier(node) ||
    [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)
  )
    return true
  if (ts.isPropertyAccessExpression(node)) return read(node.expression)
  if (ts.isPrefixUnaryExpression(node))
    return [ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken].includes(node.operator) && read(node.operand)
  if (ts.isArrayLiteralExpression(node)) return node.elements.every((item) => read(item))
  if (ts.isObjectLiteralExpression(node)) return node.properties.every((item) => read(item))
  if (ts.isPropertyAssignment(node)) return !ts.isComputedPropertyName(node.name) && read(node.initializer)
  return ts.isShorthandPropertyAssignment(node)
}

function record(node) {
  if (simpleValue(node, record)) return true
  if (ts.isNewExpression(node) || ts.isCallExpression(node))
    return (
      record(node.expression) && node.arguments?.some(ts.isLiteralExpression) && node.arguments.every(record)
    )
  return false
}

export function scriptExclusions(source, isRequire) {
  const ranges = []
  const line = (position) => source.getLineAndCharacterOfPosition(position).line + 1
  const skip = (node) => ranges.push([line(node.getStart(source)), line(node.end)])
  function visit(node) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      (ts.isVariableDeclaration(node) && node.initializer && isRequire(node.initializer)) ||
      (ts.isExpressionStatement(node) && isRequire(node.expression))
    ) {
      skip(node)
      return
    }
    const rows = ts.isArrayLiteralExpression(node)
      ? node.elements
      : ts.isObjectLiteralExpression(node) && node.properties
    if (rows && line(node.getStart(source)) !== line(node.end)) {
      for (const item of rows)
        if (record(item)) skip(item)
        else visit(item)
    } else ts.forEachChild(node, visit)
  }
  visit(source)
  return ranges
}

function tokenize({ tokens, lines, sections }, { path: file, language }, text, ranges) {
  const ignored = new Set()
  for (const [start, end] of ranges) for (let i = start; i <= end; i++) ignored.add(i)
  const section = () => ({ file, minimum: language === 'HTML' ? MARKUP_MINIMUM : WINDOW })
  let part = section()
  let line = 1
  let at = 0
  const pattern = language === 'Lua' ? LUA : language === 'Python' || language === 'Ruby' ? PYTHON : TOKEN
  for (const match of text.matchAll(pattern)) {
    for (; at < match.index; at++) if (text[at] === '\n') line++
    if (match.groups.note) continue
    // 排除区间两侧独立匹配。
    if (ignored.has(line)) {
      part = null
      continue
    }
    tokens.push(/^["']/.test(match[0]) ? '""' : /^\d/.test(match[0]) ? '0' : match[0])
    lines.push(line)
    part ??= section()
    sections.push(part)
  }
}

// 滚动哈希筛选候选窗口，命中后逐词核对。
function* candidates({ tokens, sections }) {
  const ids = new Map()
  const codes = tokens.map((token) => ids.get(token) ?? ids.set(token, ids.size + 1).get(token))
  const BASE = 1000003
  let power = 1
  for (let i = 1; i < WINDOW; i++) power = Math.imul(power, BASE)

  const seen = new Map()
  let hash = 0
  for (let end = 0; end < codes.length; end++) {
    const start = end - WINDOW + 1
    if (start > 0) hash = (hash - Math.imul(codes[start - 1], power)) | 0
    hash = (Math.imul(hash, BASE) + codes[end]) | 0
    if (start < 0 || sections[start] !== sections[end]) continue
    const first = seen.get(hash)
    if (first === undefined) {
      seen.set(hash, start)
      continue
    }
    yield [first, start]
  }
}

function matchLength({ tokens, sections }, first, start) {
  let length = 0
  while (
    tokens[first + length] === tokens[start + length] &&
    sections[first + length] === sections[first] &&
    sections[start + length] === sections[start] &&
    first + length < start
  )
    length++
  return length
}

export function clones(texts, sources, exclusions) {
  const stream = { tokens: [], lines: [], sections: [] }
  for (const source of sources) {
    if (source.parser === 'resource' || source.parser === 'file') continue
    tokenize(stream, source, texts.get(source.path), exclusions.get(source.path) ?? [])
  }
  const { tokens, lines, sections } = stream
  const found = []
  let covered = -1
  for (const [first, start] of candidates(stream)) {
    if (start <= covered) continue
    const length = matchLength(stream, first, start)
    if (length < sections[start].minimum) continue
    if (isData(tokens.slice(start, start + length))) continue
    // 按两处实际代码行数的较小值计。
    const count = (at) => new Set(lines.slice(at, at + length)).size
    const size = Math.min(count(first), count(start))
    if (size < MIN_LINES) continue
    covered = start + length - 1
    const place = (at) => ({ file: sections[at].file, line: lines[at], end: lines[at + length - 1] })
    const same = found.find((clone) => clone.first === first && Math.abs(clone.tokens - length) < 10)
    if (same) same.places.push(place(start))
    else {
      const fingerprint = digest('sha256', JSON.stringify(tokens.slice(start, start + length))).slice(0, 16)
      found.push({ first, size, tokens: length, fingerprint, places: [place(first), place(start)] })
    }
  }
  return found.sort((a, b) => b.tokens * b.places.length - a.tokens * a.places.length)
}

function isData(tokens) {
  const names = tokens.filter((token) => /^[\p{L}_$]/u.test(token))
  return names.length < tokens.length * 0.25 || new Set(names).size < 8
}
