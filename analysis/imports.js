import { parseDocument } from 'yaml'
import ts from 'typescript'
import { posix as path } from 'node:path'

const field = (node, key) => node.childForFieldName(key)?.text
const lineOf = (node) => node.startPosition.row + 1

function java(root) {
  const imports = []
  let namespace
  for (const node of root.namedChildren) {
    if (node.type === 'package_declaration') namespace = node.lastNamedChild.text
    if (node.type !== 'import_declaration' || node.lastNamedChild?.type !== 'scoped_identifier') continue
    const name = node.lastNamedChild.text
    const owner = node.children.some((c) => c.type === 'static') ? field(node.lastNamedChild, 'scope') : name
    if (owner) imports.push({ line: lineOf(node), name: owner })
  }
  return { imports, namespace }
}

function go(root) {
  const imports = []
  const uses = new Map()
  let namespace
  for (const node of root.descendantsOfType([
    'package_clause',
    'import_spec',
    'selector_expression',
    'qualified_type',
  ])) {
    if (node.type === 'package_clause') namespace = node.lastNamedChild?.text
    else if (node.type === 'import_spec') {
      const name = field(node, 'path')?.slice(1, -1)
      if (name) imports.push({ name, alias: field(node, 'name'), line: lineOf(node), runtime: true })
    } else {
      const base = node.childForFieldName('operand') ?? node.childForFieldName('package')
      if (!base || !['identifier', 'package_identifier'].includes(base.type)) continue
      if (!uses.has(base.text)) uses.set(base.text, new Set())
      uses.get(base.text).add(node.lastNamedChild.text)
    }
  }
  return { imports, uses, namespace }
}

function rust(root) {
  const imports = []
  const uses = []
  function collect(node, prefix, line) {
    if (!node) return
    if (node.type === 'scoped_use_list')
      return collect(node.childForFieldName('list'), prefix + field(node, 'path') + '::', line)
    if (node.type === 'use_list') {
      for (const item of node.namedChildren) collect(item, prefix, line)
    } else if (node.type === 'use_as_clause') collect(node.childForFieldName('path'), prefix, line)
    else uses.push({ name: prefix + node.text, line })
  }
  for (const node of root.namedChildren) {
    if (node.type === 'use_declaration') collect(node.childForFieldName('argument'), '', lineOf(node))
    if (node.type !== 'mod_item' || node.childForFieldName('body')) continue
    let source
    for (
      let attr = node.previousNamedSibling;
      attr?.type === 'attribute_item';
      attr = attr.previousNamedSibling
    ) {
      const key = attr.firstNamedChild
      if (key?.firstNamedChild?.text === 'path') source = field(key, 'value')?.slice(1, -1)
    }
    const name = field(node, 'name')
    if (name) imports.push({ name, line: lineOf(node), source })
  }
  return { imports, uses, modules: new Map() }
}

function headers(root) {
  const imports = []
  for (const node of root.descendantsOfType('preproc_include')) {
    const value = node.childForFieldName('path')
    if (value?.type === 'string_literal' || value?.type === 'system_lib_string')
      imports.push({
        name: value.text.slice(1, -1),
        line: lineOf(node),
        local: value.type === 'string_literal',
      })
  }
  return { imports }
}

function config(file, texts, filename) {
  let dir = path.dirname(file)
  while (true) {
    const text = texts.get(path.join(dir, filename))
    if (text !== undefined) return { dir, text }
    if (dir === '.') return
    dir = path.dirname(dir)
  }
}

function goPath(file, texts) {
  const module = config(file, texts, 'go.mod')
  const name = module?.text.match(/^\s*module\s+["`]?([^\s"`]+)/m)?.[1]
  return name && path.join(name, path.relative(module.dir, path.dirname(file)))
}

function includePaths(file, texts) {
  const flags = config(file, texts, 'compile_flags.txt')
  if (!flags) return []
  const dirs = []
  const args = flags.text.split(/\r?\n/).map((arg) => arg.trim())
  for (let i = 0; i < args.length; i++) {
    const match = args[i].match(/^-I(.*)$/)
    if (!match) continue
    const dir = match[1].trim() || args[++i]
    if (dir && !path.isAbsolute(dir)) dirs.push(path.join(flags.dir, dir))
  }
  return dirs
}

function rustModule(file, { name, source }, units) {
  const dir = path.dirname(file)
  if (source) return path.join(dir, source)
  const stem = path.basename(file, '.rs')
  const folder = ['lib', 'main', 'mod'].includes(stem) ? dir : path.join(dir, stem)
  const candidates = [path.join(folder, name + '.rs'), path.join(folder, name, 'mod.rs')].filter((f) =>
    units.has(f),
  )
  if (candidates.length === 1) return candidates[0]
}

// 只沿 mod 明确建立的模块关系解析 use，不按同名文件搜索。
function rustTarget(unit, name) {
  const parts = name.split('::')
  if (parts[0] === 'crate') {
    parts.shift()
    const seen = new Set()
    while (unit.parent) {
      if (seen.has(unit)) return
      seen.add(unit)
      unit = unit.parent
    }
    if (unit.parent === null) return
  } else if (parts[0] === 'self') parts.shift()
  else if (parts[0] !== 'super') return
  while (parts.length > 1 && unit) {
    const part = parts.shift()
    unit = part === 'super' ? unit.parent : unit.modules.get(part)
  }
  if (!unit) return
  const [member] = parts
  if (unit.modules.has(member)) return unit.modules.get(member)
  const [symbol, other] = unit.symbols.filter((s) => s.name === member)
  // 通配符和重新导出可能没有可定位的本地声明，保留已确认的模块。
  return symbol && !other ? symbol : unit
}

// 头文件、Rust 模块和 Java 类型之间的引用不代表运行时加载。
function add(refs, from, to, { line, name, runtime = false }) {
  refs.push({ from, to, line, type: '导入', text: name, runtime })
}

function linkRust(units, texts, refs) {
  for (const [from, unit] of units) {
    for (const item of unit.imports) {
      const file = rustModule(from, item, units)
      const child = units.get(file)
      if (!child) continue
      unique(unit.modules, item.name, child)
      child.parent = child.parent === undefined || child.parent === unit ? unit : null
      add(refs, from, file, item)
    }
  }
  for (const [from, unit] of units)
    for (const item of unit.uses) {
      const target = rustTarget(unit, item.name)
      if (target && target.file !== from) add(refs, from, target.id, item)
    }
}

function linkHeaders(units, texts, refs) {
  for (const [from, unit] of units) {
    const dirs = includePaths(from, texts)
    for (const item of unit.imports) {
      const search = item.local ? [path.dirname(from), ...dirs] : dirs
      const target = search.map((dir) => path.join(dir, item.name)).find((file) => texts.has(file))
      if (target) add(refs, from, target, item)
    }
  }
}

function unique(map, key, value) {
  map.set(key, map.has(key) ? null : value)
}

function linkPackages(units, refs, packages, index, targets) {
  for (const [from, unit] of units) {
    const outside = new Set()
    for (const item of unit.imports) {
      if (!index.has(item.name)) outside.add(item.name)
      else for (const id of targets(index.get(item.name), unit, item)) add(refs, from, id, item)
    }
    if (outside.size) packages.set(from, [...outside].sort())
  }
}

function namespaced(root, grammar) {
  const imports = []
  const spaces = new Set()
  const types = new Map()
  const shadowed = new Set()
  const namespaces = []
  const nodes = {
    c_sharp: [
      'using_directive',
      'namespace_declaration',
      'file_scoped_namespace_declaration',
      'variable_declaration',
      'object_creation_expression',
      'parameter',
      'method_declaration',
      'property_declaration',
      'base_list',
      'type_parameter',
    ],
    php: ['namespace_definition', 'namespace_use_clause'],
    kotlin: ['package_header', 'import'],
  }
  for (const node of root.descendantsOfType(nodes[grammar])) {
    if (!node.isNamed) continue
    const line = lineOf(node)
    switch (node.type) {
      case 'package_header':
      case 'namespace_declaration':
      case 'file_scoped_namespace_declaration':
      case 'namespace_definition':
        namespaces.push(field(node, 'name') ?? node.firstNamedChild?.text)
        break
      case 'namespace_use_clause': {
        if (node.hasError) break
        const group =
          node.parent.type === 'namespace_use_group' ? node.parent.parent.firstNamedChild.text + '\\' : ''
        imports.push({ name: (group + node.firstNamedChild.text).replace(/^\\/, ''), line })
        break
      }
      case 'import':
        if (!node.hasError && node.firstNamedChild && node.lastChild?.type !== '*')
          imports.push({ name: node.firstNamedChild.text, line })
        break
      case 'using_directive':
        if (field(node, 'name')) shadowed.add(field(node, 'name'))
        else if (!node.hasError && !node.children.some((c) => c.type === 'static'))
          spaces.add(node.lastNamedChild.text)
        break
      case 'type_parameter':
        shadowed.add(field(node, 'name'))
        break
      default: {
        const tokens =
          node.type === 'base_list'
            ? node.namedChildren
            : [node.childForFieldName('type') ?? node.childForFieldName('returns')]
        for (const token of tokens)
          if (token?.type === 'identifier' && !types.has(token.text)) types.set(token.text, lineOf(token))
      }
    }
  }
  for (const name of shadowed) types.delete(name)
  const [namespace] = namespaces
  if (namespace) spaces.add(namespace)
  return { imports, namespace, spaces, types, ambiguous: namespaces.length > 1 }
}

function linkNames(units, texts, refs, packages) {
  const index = new Map()
  for (const unit of units.values()) {
    if (unit.ambiguous) continue
    const separator = unit.grammar === 'php' ? '\\' : '.'
    for (const symbol of unit.symbols)
      if (!symbol.owner)
        unique(index, unit.namespace ? unit.namespace + separator + symbol.name : symbol.name, symbol.id)
  }
  linkPackages(units, refs, packages, index, (id) => (id ? [id] : []))
  for (const [file, unit] of units) {
    if (unit.ambiguous) continue
    for (const [name, line] of unit.types ?? []) {
      const matches = [...unit.spaces]
        .map((space) => index.get(space + '.' + name))
        .filter((id) => id !== undefined)
      const [id] = matches
      if (matches.length === 1 && id && !unit.symbols.some((s) => s.name === name))
        refs.push({ from: file, to: id, line, text: name, type: '类型', runtime: false })
    }
  }
}

function literal(node) {
  if (!node || !['string', 'string_literal'].includes(node.type) || node.hasError) return
  const text = node.text
  if (
    !['"', "'"].includes(text[0]) ||
    text.includes('\\') ||
    node.namedChildren.some((c) => c.type.includes('interpolation'))
  )
    return
  return text.slice(1, -1)
}

// 函数和回调里的延迟加载保留依赖，但不构成初始化循环。
const delayed = new Set([
  'method',
  'singleton_method',
  'function_definition',
  'function_declaration',
  'block',
  'do_block',
  'lambda',
])
function immediate(node) {
  for (let scope = node.parent; scope; scope = scope.parent) if (delayed.has(scope.type)) return false
  return true
}

// 只接受唯一绑定的顶层局部变量。重新赋值或参数遮蔽时不推断调用目标。
function luaBindings(root) {
  const names = new Map()
  for (const node of root.descendantsOfType(['variable_list', 'parameters', 'function_declaration'])) {
    const tokens =
      node.type === 'function_declaration' ? [node.childForFieldName('name')] : node.namedChildren
    for (const token of tokens) if (token?.type === 'identifier') unique(names, token.text, token.id)
  }
  return names
}

function modules(root, grammar) {
  const imports = []
  const tags = {
    zig: 'builtin_function',
    lua: 'function_call',
    ruby: 'call',
    dart: 'uri',
    swift: 'import_declaration',
  }
  const bindings = grammar === 'lua' && luaBindings(root)
  if (bindings && bindings.has('require')) return { imports }
  const calls = { zig: ['@import'], lua: ['require'], ruby: ['require', 'require_relative'] }
  for (const node of root.descendantsOfType(tags[grammar])) {
    if (node.hasError) continue
    const line = lineOf(node)
    if (grammar === 'swift') {
      const name = node.lastNamedChild?.firstNamedChild?.text
      if (name) imports.push({ name, line })
      continue
    }
    if (grammar === 'dart') {
      if (node.parent.type === 'configurable_uri' && node.parent.namedChildCount !== 1) continue
      if (!['configurable_uri', 'part_directive'].includes(node.parent.type)) continue
      const name = literal(node.firstNamedChild)
      if (name) imports.push({ name, line })
      continue
    }
    const callee = node.firstNamedChild?.text
    if (!calls[grammar].includes(callee) || node.childForFieldName('receiver')) continue
    const args = node.lastNamedChild
    const name = args.namedChildCount === 1 && literal(args.firstNamedChild)
    if (!name || path.isAbsolute(name)) continue
    const decl = node.parent
    const item = { name, line }
    if (grammar === 'zig') {
      if (
        decl.type === 'variable_declaration' &&
        decl.parent.id === root.id &&
        decl.children.some((c) => c.type === 'const')
      )
        item.alias = decl.firstNamedChild.text
    } else {
      if (bindings && decl.type === 'expression_list' && decl.namedChildCount === 1) {
        const assignment = decl.parent
        const local = assignment.parent
        const token = assignment.firstNamedChild?.firstNamedChild
        if (
          local?.type === 'variable_declaration' &&
          local.parent.id === root.id &&
          token &&
          bindings.get(token.text) === token.id
        )
          item.alias = token.text
      }
      item.relative = callee === 'require_relative'
      item.runtime = immediate(node)
    }
    imports.push(item)
  }
  const last = root.lastNamedChild
  const result = bindings && last?.type === 'return_statement' && last.firstNamedChild?.firstNamedChild
  const table = result?.type === 'identifier' && bindings.get(result.text) ? result.text : undefined
  return { imports, table }
}

function dartPackages(texts) {
  const libraries = new Map()
  for (const [file, text] of texts) {
    if (path.basename(file) !== 'pubspec.yaml') continue
    const doc = parseDocument(text)
    const name = doc.get('name')
    if (!doc.errors.length && typeof name === 'string')
      unique(libraries, name, path.join(path.dirname(file), 'lib'))
  }
  return libraries
}

function luaPaths(root) {
  const { config } = ts.readConfigFile(path.join(root, '.luarc.json'), ts.sys.readFile)
  const libraries = config?.workspace?.library ?? config?.['workspace.library']
  const paths = config?.runtime?.path ?? config?.['runtime.path']
  const roots = ['', ...(Array.isArray(libraries) ? libraries : [])]
  const patterns = Array.isArray(paths) ? paths : ['?.lua', '?/init.lua']
  return roots
    .filter((dir) => typeof dir === 'string' && !path.isAbsolute(dir))
    .flatMap((dir) =>
      patterns.filter((p) => typeof p === 'string' && p.includes('?')).map((p) => path.join(dir, p)),
    )
}

function moduleResolver(grammar, texts, root) {
  if (grammar === 'dart') {
    const libraries = dartPackages(texts)
    return (dir, { name }) => {
      if (!name.includes(':')) return [path.join(dir, name)]
      if (!name.startsWith('package:')) return []
      const [key, ...rest] = name.slice(8).split('/')
      const lib = libraries.get(key)
      return lib ? [path.join(lib, ...rest)] : []
    }
  }
  if (grammar === 'lua') {
    const search = luaPaths(root)
    return (_, { name }) => search.map((pattern) => pattern.replaceAll('?', () => name.replaceAll('.', '/')))
  }
  if (grammar === 'ruby')
    return (dir, { name, relative }) =>
      relative ? [path.join(dir, name.endsWith('.rb') ? name : name + '.rb')] : []
  if (grammar === 'zig') return (dir, { name }) => (name.endsWith('.zig') ? [path.join(dir, name)] : [])
  return () => []
}

function linkModules(units, texts, refs, packages, grammar, root) {
  const resolve = moduleResolver(grammar, texts, root)
  for (const [file, unit] of units) {
    const aliases = new Map()
    const external = new Set()
    for (const item of unit.imports) {
      const { name } = item
      const targets = resolve(path.dirname(file), item)
      const matches = [...new Set(targets.filter((target) => units.has(target)))]
      if (!targets.length || (!matches.length && grammar === 'lua')) external.add(name)
      if (matches.length !== 1 || matches[0] === file) continue
      const target = units.get(matches[0])
      add(refs, file, target.id, item)
      if (item.alias) unique(aliases, item.alias, target)
    }
    for (const call of unit.calls ?? []) {
      const target = aliases.get(call.alias)
      const to = target?.exports.get(call.name)
      if (to)
        refs.push({ from: call.from, to, type: '调用', text: call.name, line: call.line, runtime: false })
    }
    if (external.size) packages.set(file, [...external].sort())
  }
}

const qualified = { read: namespaced, link: linkNames }
const local = { read: modules, link: linkModules }
function linkGo(units, texts, refs, packages) {
  const modules = new Map()
  for (const [file, unit] of units) {
    const key = goPath(file, texts)
    if (!key) continue
    if (!modules.has(key)) modules.set(key, new Map())
    const members = modules.get(key)
    for (const symbol of unit.symbols) {
      if (symbol.kind === '方法' || symbol.owner) continue
      unique(members, symbol.name, { namespace: unit.namespace, id: symbol.id })
    }
  }
  linkPackages(units, refs, packages, modules, function* (members, unit, { alias }) {
    for (const [symbol, target] of members)
      if (target && unit.uses.get(alias ?? target.namespace)?.has(symbol)) yield target.id
  })
}

const includes = { read: headers, link: linkHeaders }
export const dependencies = {
  c: includes,
  cpp: includes,
  java: { read: java, link: linkNames },
  c_sharp: qualified,
  php: qualified,
  kotlin: qualified,
  zig: local,
  lua: local,
  ruby: local,
  dart: local,
  swift: local,
  rust: { read: rust, link: linkRust },
  go: { read: go, link: linkGo },
}
