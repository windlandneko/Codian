import { fileURLToPath } from 'node:url'
import { Parser, Language } from 'web-tree-sitter'
import { syntaxCache } from './cache.js'
import { branchScore } from './branches.js'
import { dependencies } from './imports.js'

let ready
const languages = new Map()

async function language(wasm) {
  await (ready ??= Parser.init())
  if (!languages.has(wasm)) languages.set(wasm, Language.load(fileURLToPath(wasm)))
  return languages.get(wasm)
}

const declarations = {
  assignment_statement: '函数',
  variable_declaration: '类型',
  function_signature: '函数',
  class_definition: '类',
  object_declaration: '类',
  struct_declaration: '类型',
  protocol_declaration: '类型',
  protocol_function_declaration: '方法',
  trait_declaration: '类型',
  class: '类',
  module: '类型',
  method: '方法',
  singleton_method: '方法',
  function_item: '函数',
  function_signature_item: '方法',
  declaration: '函数',
  field_declaration: '方法',
  function_definition: '函数',
  function_declaration: '函数',
  method_declaration: '方法',
  constructor_declaration: '方法',
  class_declaration: '类',
  class_specifier: '类',
  record_declaration: '类',
  type_spec: '类型',
  type_item: '类型',
  type_definition: '类型',
  trait_item: '类型',
  struct_item: '类型',
  union_item: '类型',
  enum_item: '类型',
  interface_declaration: '类型',
  enum_declaration: '类型',
  struct_specifier: '类型',
  union_specifier: '类型',
  enum_specifier: '类型',
}
const rubyBranches = ['if', 'unless', 'case', 'while', 'until', 'for', 'rescue']
const extra = {
  lua: ['assignment_statement'],
  zig: ['variable_declaration'],
  dart: ['function_signature'],
  ruby: ['class', 'module', 'method', 'singleton_method', ...rubyBranches],
}
const branches = new Set([
  ...rubyBranches,
  'when_expression',
  'guard_statement',
  'repeat_statement',
  'if_statement',
  'for_statement',
  'for_range_loop',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'switch_statement',
  'switch_expression',
  'catch_clause',
  'conditional_expression',
  'ternary_expression',
  'if_expression',
  'for_expression',
  'while_expression',
  'loop_expression',
  'match_expression',
  'expression_switch_statement',
  'type_switch_statement',
  'select_statement',
])
const scopes = ['impl_item', 'namespace_definition', 'mod_item']
const prototypes = ['declaration', 'field_declaration']
const specialized = new Set(Object.values(extra).flat())
const kinds = [
  ...Object.keys(declarations).filter((type) => !prototypes.includes(type)),
  ...branches,
  ...scopes,
].filter((type) => !specialized.has(type))
const cppKinds = [...kinds, ...prototypes]

function nameNode(node) {
  const name = node.childForFieldName('name')
  if (name) return name.childForFieldName('name') ?? name
  if (node.type === 'impl_item') {
    const target = node.childForFieldName('type')
    return target?.childForFieldName('type') ?? target
  }
  let part = node.childForFieldName('declarator')
  let callable = false
  while (part) {
    const inner = part.childForFieldName('declarator')
    if (!inner) break
    callable ||= part.type === 'function_declarator'
    part = inner
  }
  if (!part || (node.type !== 'type_definition' && !callable)) return
  if (part.type === 'parenthesized_declarator') return
  if (part.hasError) return part.childForFieldName('name')
  return part
}

function declaration(node, unit, parent) {
  const { file, grammar } = unit
  const type = node.type
  let body = node.childForFieldName('body')
  let token
  if (type === 'assignment_statement') {
    const fn = node.lastNamedChild?.firstNamedChild
    if (fn?.type !== 'function_definition' || node.firstNamedChild.namedChildCount !== 1) return
    token = node.firstNamedChild.firstNamedChild
    if (!['identifier', 'dot_index_expression'].includes(token.type)) return
    body = fn.childForFieldName('body')
  } else if (type === 'variable_declaration') {
    if (
      !['struct_declaration', 'enum_declaration', 'union_declaration', 'opaque_declaration'].includes(
        node.lastNamedChild?.type,
      )
    )
      return
    token = node.firstNamedChild
  } else if (type === 'function_signature') {
    const signature = node.parent.type === 'method_signature' ? node.parent : node
    if (signature.nextNamedSibling?.type === 'function_body') body = signature.nextNamedSibling
  } else if (grammar === 'kotlin' && node.lastNamedChild?.type === 'function_body') body = node.lastNamedChild
  if (
    !body &&
    (scopes.includes(type) ||
      ['class_specifier', 'struct_specifier', 'union_specifier', 'enum_specifier'].includes(type))
  )
    return
  token ??= nameNode(node)
  const member = token?.text.replace(/\s+/g, ' ')
  if (!member) return
  const receiver = node.childForFieldName('receiver')?.descendantsOfType('type_identifier')[0]?.text
  const prefix = receiver ?? parent?.name
  const name = prefix ? prefix + '.' + member : member
  const end = body && body.endIndex > node.endIndex ? body : node
  const scope = { name, end: end.endIndex }
  if (!declarations[type]) return { ...scope, impl: type === 'impl_item' }
  const method = parent?.symbol?.kind === '类' || parent?.symbol?.kind === '类型' || parent?.impl
  const kind = method && declarations[type] === '函数' ? '方法' : declarations[type]
  const symbol = {
    file,
    name,
    kind,
    declaration: type,
    line: node.startPosition.row + 1,
    end: end.endPosition.row + 1,
  }
  const position = (identifier(token) ?? token.childForFieldName('method') ?? token).startPosition
  symbol.position = { line: position.row, character: position.column }
  if (!parent && kind === '函数') {
    if (grammar === 'zig' && node.children.some((c) => c.type === 'pub')) scope.exportName = member
    if (unit.table && token.childForFieldName('table')?.text === unit.table)
      scope.exportName = token.childForFieldName('field')?.text
  }
  if (parent?.symbol) Object.assign(symbol, { owner: parent.symbol.id, member })
  if (body && (kind === '函数' || kind === '方法')) {
    scope.points = new Map()
    scope.levels = []
    scope.body = body
  }
  return { ...scope, symbol }
}

function score(node, parent) {
  if (!parent?.points) return
  const { levels, points } = parent
  while (levels.length && levels.at(-1) <= node.startIndex) levels.pop()
  const line = node.startPosition.row + 1
  const chained =
    node.parent.type === 'else_clause' || node.parent.childForFieldName('alternative')?.id === node.id
  points.set(line, (points.get(line) ?? 0) + (chained ? 1 : levels.length + 1))
  if (!chained) levels.push(node.endIndex)
}

function identifier(node) {
  while (node) {
    if (node.type === 'call_expression' || node.type === 'function_call') return
    if (node.type === 'identifier' || node.type === 'field_identifier') return node
    node =
      node.childForFieldName('name') ?? node.childForFieldName('field') ?? node.childForFieldName('function')
  }
}

function callIndex(file, grammar) {
  const definitions = new Map()
  const calls = []
  function define({ symbol }) {
    if (symbol.kind !== '方法' && symbol.kind !== '函数') return
    const position = symbol.position
    if (position) definitions.set(position.line + ':' + position.character, symbol)
  }
  function call(node, parent) {
    if (grammar !== 'lua' && (!parent?.body || node.startIndex < parent.body.startIndex)) return
    const fn = node.childForFieldName('function')
    if (grammar === 'zig' || grammar === 'lua') {
      const target = fn ?? node.childForFieldName('name')
      const object = target?.childForFieldName('object') ?? target?.childForFieldName('table')
      const name = target?.childForFieldName('member') ?? target?.childForFieldName('field')
      if (object?.type === 'identifier' && name)
        calls.push({
          from: parent?.symbol?.id ?? file,
          alias: object.text,
          name: name.text,
          line: node.startPosition.row + 1,
        })
      return
    }
    const token = identifier(fn)
    if (token) calls.push({ from: parent.symbol.id, position: token.startPosition, text: token.text })
  }
  return { file, grammar, definitions, calls, define, call }
}

// 导入和顶层数据不进入重复逻辑检查。
function inspect(root, unit, nodes, document) {
  const { file } = unit
  const stack = []
  const ids = new Set()
  const ignored = []
  let next = 1
  function finish() {
    const scope = stack.pop()
    if (scope.points) Object.assign(scope.symbol, branchScore(scope.points))
  }
  for (const node of root.descendantsOfType(nodes)) {
    if (!node.isNamed) continue
    while (stack.length && stack.at(-1).end <= node.startIndex) finish()
    const parent = stack.at(-1)
    if (node.type === 'call_expression' || node.type === 'function_call') {
      document.call(node, parent)
      continue
    }
    if (branches.has(node.type)) {
      score(node, parent)
      continue
    }
    if (node.type === 'namespace_definition' && unit.grammar === 'php') continue
    const scope = declaration(node, unit, parent)
    if (!scope) continue
    stack.push(scope)
    const { symbol, body } = scope
    if (!symbol) continue
    let id = file + '#' + symbol.name
    if (ids.has(id)) id += ':' + symbol.line + ':' + node.startPosition.column
    ids.add(id)
    symbol.id = id
    if (scope.exportName) {
      symbol.exposed = true
      unit.exports.set(scope.exportName, unit.exports.has(scope.exportName) ? null : id)
    }
    unit.symbols.push(symbol)
    document?.define(scope)
    if (body) {
      const first = body.startPosition.row + 1
      if (first > next) ignored.push([next, first - 1])
      next = Math.max(next, body.endPosition.row + 2)
    }
  }
  while (stack.length) finish()
  ignored.push([next, root.endPosition.row + 1])
  unit.ignored = ignored
}

async function parseUnits(project, grammar, files, texts, semantic) {
  const native = grammar === 'c' || grammar === 'cpp'
  const trackCalls = semantic || grammar === 'zig' || grammar === 'lua'
  const base = native ? cppKinds : kinds.concat(extra[grammar] ?? [])
  const nodes = trackCalls ? [...base, grammar === 'lua' ? 'function_call' : 'call_expression'] : base
  const units = new Map()
  const wasm =
    grammar === 'zig'
      ? import.meta.resolve('@lumis-sh/wasm-zig/tree-sitter-zig.wasm')
      : import.meta.resolve(`@repomix/tree-sitter-wasms/out/tree-sitter-${grammar}.wasm`)
  const cache = syntaxCache(project, wasm, semantic)
  let parser
  try {
    for (const file of files) {
      const text = texts.get(file)
      const saved = cache?.get(file, text)
      if (saved) {
        units.set(file, saved)
        continue
      }
      if (!parser) {
        const lang = await language(wasm)
        parser = new Parser()
        parser.setLanguage(lang)
      }
      const tree = parser.parse(text)
      try {
        const root = tree.rootNode
        const document = trackCalls ? callIndex(file, grammar) : null
        const unit = {
          id: file,
          file,
          grammar,
          symbols: [],
          ...dependencies[grammar].read(root, grammar),
          calls: document?.calls,
          definitions: semantic ? document.definitions : undefined,
          exports: new Map(),
        }
        inspect(root, unit, nodes, document)
        units.set(file, unit)
      } finally {
        tree.delete()
      }
    }
    cache?.save(units)
  } finally {
    parser?.delete()
    cache?.close()
  }
  return units
}

export async function syntax(graph, trees, texts, exclusions, packages, progress) {
  const documents = new Map()
  for (const [grammar, entries] of Map.groupBy(trees, ([, id]) => id)) {
    const files = entries.map(([file]) => file)
    const semantic = process.env.CODIAN_SEMANTIC !== 'off' && ['c', 'cpp', 'rust'].includes(grammar)
    const units = await parseUnits(graph.root, grammar, files, texts, semantic)
    for (const unit of units.values()) {
      if (semantic) documents.set(unit.file, unit)
      for (const symbol of unit.symbols) graph.symbols.push(symbol)
      exclusions.set(unit.file, unit.ignored)
    }
    dependencies[grammar].link(units, texts, graph.refs, packages, grammar, graph.root)
  }
  if (documents.size) {
    const { resolveCalls } = await import('./semantic.js')
    await resolveCalls(graph, documents, texts, progress)
  }
}
