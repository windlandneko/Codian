import ts from 'typescript'
import { WgslParser, WgslScanner, TokenTypes, TokenClass, _BlockStart, _BlockEnd } from 'wgsl_reflect'
import { branchScore } from './branches.js'

const kinds = new Map([
  ['function', '函数'],
  ['struct', '类型'],
  ['alias', '类型'],
  ['var', '变量'],
  ['const', '变量'],
  ['override', '变量'],
])
const stages = new Set(['vertex', 'fragment', 'compute'])

function parse(text) {
  // 保留条件分支中的源码和原始行号，不执行预处理器。
  const tokens = new WgslScanner(
    text.replace(/^[ \t]*#(?:if|ifdef|ifndef|elif|else|endif)\b.*/gm, ''),
  ).scanTokens()
  // 按显式声明纠正扫描器额外保留的上下文关键字，函数名只影响调用位置。
  const names = new Set()
  const functions = new Set()
  for (const [i, token] of tokens.entries()) {
    if (token.type.type !== TokenClass.keyword) continue
    const previous = tokens[i - 1]?.lexeme
    if (['let', 'const', 'var'].includes(previous)) names.add(token.lexeme)
    if (previous === 'fn') functions.add(token.lexeme)
  }
  for (const [i, token] of tokens.entries()) {
    if (names.has(token.lexeme) || (functions.has(token.lexeme) && tokens[i + 1]?.lexeme === '('))
      token.type = TokenTypes.tokens.ident
  }
  const nodes = WgslParser.Parse(tokens).filter((node) => kinds.has(node.astNodeType))
  return { nodes, ...locations(tokens) }
}

// 库把跨行调用定位到右括号，把返回类型定位到函数头。用同一批词元还原起点。
function locations(tokens) {
  const stack = []
  const calls = new Map()
  const returns = new Map()
  for (const [i, token] of tokens.entries()) {
    if (token.lexeme === '(') stack.push(tokens[i - 1])
    if (token.lexeme !== ')') continue
    const callee = stack.pop()
    if (tokens[i + 1]?.lexeme === '->') returns.set(callee.lexeme, tokens[i + 2].line)
    else if (callee.line !== token.line) {
      const key = callee.lexeme + ':' + token.line
      calls.set(key, calls.has(key) ? token.line : callee.line)
    }
  }
  return { calls, returns }
}

function complexity(body) {
  const points = new Map()
  function visit(statements, depth) {
    for (const node of statements) {
      if (Array.isArray(node)) visit(node, depth)
      if (!['if', 'for', 'while', 'loop', 'switch'].includes(node.astNodeType)) continue
      const cost = depth + 1 + (node.elseif?.length ?? 0) + Number(!!node.else)
      points.set(node.line, (points.get(node.line) ?? 0) + cost)
      for (const arm of node.cases ?? node.elseif ?? []) visit(arm.body, depth + 1)
      if (node.body) visit(node.body, depth + 1)
      if (node.else) visit(node.else, depth + 1)
    }
  }
  visit(body, 0)
  return branchScore(points)
}

function declaration(file, node) {
  const { name, astNodeType, attributes } = node
  const attrs = new Map(attributes?.map((a) => [a.name, a.value]))
  const stage = attributes?.find((a) => stages.has(a.name))?.name
  const line = node.startLine ?? node.line
  return {
    id: file + '#' + name,
    file,
    name,
    kind: kinds.get(astNodeType),
    declaration: astNodeType,
    line,
    end: node.endLine ?? line,
    stage,
    group: attrs.get('group'),
    binding: attrs.get('binding'),
    exposed: !!stage || attrs.has('group') || astNodeType === 'override',
    ...(astNodeType === 'function' && complexity(node.body)),
  }
}

function references(node, from, add, { calls, returns }) {
  const locals = [new Set()]
  function typeRef(type, line) {
    if (!type) return
    add(from, type.name, '类型', line)
    if (type.format?.name) typeRef(type.format, line)
  }
  typeRef(node.returnType, returns.get(node.name) ?? node.line)
  node.search((part) => {
    if (part instanceof _BlockStart) return locals.push(new Set())
    if (part instanceof _BlockEnd) return locals.pop()
    const { astNodeType: kind, name } = part
    const key = kind === 'createExpr' ? part.type?.name : name
    const line =
      kind === 'callExpr' || kind === 'createExpr'
        ? (calls.get(key + ':' + part.line) ?? part.line)
        : part.line
    if (kind === 'call' || kind === 'callExpr') add(from, name, '调用', line)
    if ((kind === 'varExpr' || kind === 'constExpr') && !locals.some((scope) => scope.has(name)))
      add(from, name, '引用', line)
    if (part !== node && ['let', 'var', 'const', 'argument'].includes(kind)) locals.at(-1).add(name)
    if (['var', 'const', 'let', 'argument', 'member', 'createExpr', 'alias'].includes(kind))
      typeRef(part.type, line)
  })
}

// 只保留在所有已知拼接中指向同一声明的名称。
function linkedNames(file, units, groups) {
  const related = new Map()
  for (const { parts, at } of groups) {
    if (!parts.has(file)) continue
    for (const other of parts) {
      if (other === file) continue
      for (const [name, target] of units.get(other)?.names ?? []) {
        if (related.has(name) && related.get(name)?.target !== target) related.set(name, null)
        else related.set(name, { target, at })
      }
    }
  }
  return related
}

export function shaders(graph, sources, groups) {
  const units = new Map()
  for (const [file, text] of sources) {
    try {
      const unit = parse(text)
      const { nodes } = unit
      const symbols = nodes.map((n) => declaration(file, n))
      const names = new Map()
      for (const symbol of symbols) names.set(symbol.name, names.has(symbol.name) ? null : symbol)
      units.set(file, { ...unit, symbols, names })
      graph.symbols.push(...symbols.filter((s) => names.get(s.name)))
    } catch (error) {
      const message = error.message ?? String(error)
      graph.warnings.push({ file, line: Number(message.match(/line:?\s*(\d+)/i)?.[1] ?? 1), text: message })
    }
  }
  for (const [file, unit] of units) {
    const { nodes, symbols, names } = unit
    const related = linkedNames(file, units, groups)
    function add(from, name, type, line) {
      const link = names.has(name) ? null : related.get(name)
      const target = link ? link.target : names.get(name)
      if (!target || target === from || (type === '引用' && target.kind !== '变量')) return
      if (type === '调用' && target.kind === '类型') type = '类型'
      if ((type === '调用' && target.kind !== '函数') || (type === '类型' && target.kind !== '类型')) return
      graph.refs.push({ from: from.id, to: target.id, type, line, text: name, composition: link?.at })
    }
    nodes.forEach((node, i) => {
      if (names.get(node.name)) references(node, symbols[i], add, unit)
    })
  }
}

// 只从实际拼接表达式收集着色器片段，同一模块里的不同管线不共享命名空间。
const plus = (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
export function shaderBundles(sources, locate) {
  const groups = []
  function visit(root, { checker, ownerOf, symbolAt }) {
    if ((!plus(root) && !ts.isTemplateExpression(root)) || plus(root.parent)) return
    const parts = new Set()
    const seen = new Set()
    function read(node) {
      if (!node || seen.has(node)) return
      seen.add(node)
      if (plus(node)) {
        read(node.left)
        read(node.right)
      } else if (ts.isTemplateExpression(node)) {
        for (const span of node.templateSpans) read(span.expression)
      } else if (ts.isParenthesizedExpression(node)) read(node.expression)
      else if (ts.isIdentifier(node)) {
        const binding = checker.getSymbolAtLocation(node)?.declarations?.[0]
        if (binding && ts.isImportClause(binding)) {
          const spec = binding.parent.moduleSpecifier.text
          const [, query] = spec.split('?')
          if (new URLSearchParams(query).has('raw')) {
            const path = locate(spec, ownerOf(binding).file)
            if (sources.has(path)) parts.add(path)
            return
          }
        }
        const decl = symbolAt(node)?.valueDeclaration
        if (decl && ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const)
          read(decl.initializer)
      }
    }
    read(root)
    if (parts.size < 2) return
    const source = root.getSourceFile()
    const line = source.getLineAndCharacterOfPosition(root.getStart(source)).line + 1
    groups.push({ parts, at: { file: ownerOf(source).file, line } })
  }
  return { groups, visit }
}
