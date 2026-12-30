import ts from 'typescript'
import { elementProps } from './externalStyles.js'
import { complexity } from './branches.js'
import { scriptExclusions } from './clones.js'
import { keyOf, ownership } from './ownership.js'
import { existsSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const BASE = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  // 仅加载推断异步导入和集合回调所需的标准库。
  lib: ['lib.esnext.d.ts'],
  types: [],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.Latest,
}
const WORD = /[\p{L}\p{N}_-]+/gu
const CLASS_HELPERS = /^(clsx|classnames|classNames|cn|cx|twMerge)$/
const COMPONENT_WRAPPERS = /^(memo|forwardRef|observer|lazy)$/

export function scripts(root, sources, locate, scoped, inspect, inspectShader, progress) {
  const paths = new Map()
  for (const [path, { extension = '' }] of sources) paths.set(resolve(root, path) + extension, path)
  const program = ts.createProgram([...paths.keys()], BASE, createHost(root, sources, paths))
  const modules = [...paths]
    .map(([name, path]) => [path, program.getSourceFile(name)])
    .filter(([, source]) => source)
  const found = {
    symbols: [],
    refs: [],
    classes: [],
    colors: [],
    packages: new Map(),
    imports: [],
    inline: [],
    words: new Set(),
    nested: new Map(),
    warnings: [],
  }
  const context = { ...lookup(program.getTypeChecker()), locate, found, scoped, inspect, inspectShader }
  context.state = ownership(context)
  // 要先登记完所有文件的声明，引用才能对得上
  for (const [i, [file, source]] of modules.entries()) {
    // 模板中的脚本可能还含服务端插值，只报告原生脚本的语法错误。
    const error = !sources.get(file).extension && program.getSyntacticDiagnostics(source)[0]
    if (error)
      found.warnings.push({
        file,
        line: lineIn(source, error.start),
        text: ts.flattenDiagnosticMessageText(error.messageText, '\n'),
      })
    declare(context, file, source)
    progress?.('解析JS/TS声明', i + 1, modules.length)
  }
  for (const [i, [file, source]] of modules.entries()) {
    collect(context, file, source, sources.get(file).tags)
    progress?.('追踪JS/TS引用', i + 1, modules.length)
  }
  context.state.finish()
  found.exclusions = new Map(modules.map(([file, source]) => [file, scriptExclusions(source, isRequire)]))
  return found
}

function lookup(checker) {
  const owners = new Map()
  // 一路追到真正的声明：别名、CommonJS 的 module.exports = { a } 都要展开
  function real(symbol) {
    if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const declaration = symbol?.valueDeclaration
    if (!declaration) return symbol
    if (ts.isShorthandPropertyAssignment(declaration))
      return checker.getShorthandAssignmentValueSymbol(declaration) ?? symbol
    if (ts.isPropertyAssignment(declaration) && ts.isIdentifier(declaration.initializer))
      return checker.getSymbolAtLocation(declaration.initializer) ?? symbol
    return symbol
  }
  function ownerOf(node) {
    for (; node; node = node.parent) if (owners.has(node)) return owners.get(node)
  }
  // 转导符号仍指向原声明，同时保留调用方选用的入口。
  function entryOf(node, file) {
    let binding = checker.getSymbolAtLocation(node)?.declarations?.[0]
    if (binding && ts.isExportSpecifier(binding) && !binding.parent.parent.moduleSpecifier)
      binding = checker.getExportSpecifierLocalTargetSymbol(binding)?.declarations?.[0]
    if (!binding || !isImported(binding)) return
    const statement = ts.findAncestor(binding, (t) => ts.isImportDeclaration(t) || ts.isExportDeclaration(t))
    if (!statement?.moduleSpecifier) return
    const target = checker.getSymbolAtLocation(statement.moduleSpecifier)?.valueDeclaration
    const entry = target && ownerOf(target)?.file
    if (entry && entry !== file) return { entry }
  }
  const symbolAt = (node) => real(checker.getSymbolAtLocation(node))
  function starExports(statement, module, path) {
    if (!module || !ts.isExportDeclaration(statement) || statement.exportClause || statement.isTypeOnly)
      return
    const reexports = new Set()
    for (const item of checker.getExportsOfModule(module)) {
      if (item.escapedName === ts.InternalSymbolName.Default || checker.getTypeOnlyAliasDeclaration(item))
        continue
      const declaration = owners.get(real(item)?.valueDeclaration)
      if (declaration?.file === path) reexports.add(declaration.id)
    }
    if (reexports.size) return { reexports: [...reexports] }
  }

  function typeBinding(node) {
    if (ts.isTypeOnlyImportOrExportDeclaration(node)) return true
    // JSDoc 的 typedef 可能和运行时导出合并，只有纯类型声明可以排除。
    const declarations = symbolAt(node.name)?.declarations
    return (
      declarations?.length &&
      declarations.every((d) => ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d))
    )
  }

  function importType(binding) {
    if (isImported(binding)) return typeBinding(binding) ? '类型' : '导入'
  }

  function isTypeOnly(statement) {
    if (ts.isLiteralTypeNode(statement)) return true
    if (ts.isExternalModuleReference(statement)) return statement.parent.isTypeOnly
    const { importClause, exportClause } = statement
    if (statement.isTypeOnly || importClause?.isTypeOnly) return true
    if (importClause?.name && !typeBinding(importClause)) return false
    const bindings = importClause?.namedBindings ?? exportClause
    if (!bindings) return !!importClause?.name
    return bindings.elements?.length && bindings.elements.every(typeBinding)
  }

  return {
    checker,
    owners,
    ownerOf,
    real,
    entryOf,
    symbolAt,
    starExports,
    isTypeOnly,
    importType,
  }
}

const lineIn = (source, position) => source.getLineAndCharacterOfPosition(position).line + 1

function declare({ checker, owners, real, symbolAt, found }, file, source) {
  owners.set(source, { id: file, file })
  const module = checker.getSymbolAtLocation(source)
  const exported = new Set(module ? checker.getExportsOfModule(module).map(real) : [])
  const taken = new Map()
  declarations(source, (node, name, kind, parent, body = node) => {
    const full = parent ? `${parent.name}.${name}` : name
    const count = (taken.get(full) ?? 0) + 1
    taken.set(full, count)
    const visible = !(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Private)
    const record = {
      id: `${file}#${full}${count > 1 ? ':' + count : ''}`,
      file,
      name: full,
      ...(parent && { owner: parent.id, member: name }),
      kind,
      line: lineIn(source, node.getStart(source)),
      position: node.name && source.getLineAndCharacterOfPosition(node.name.getStart(source)),
      end: lineIn(source, body.end),
      exposed: parent ? parent.exposed && visible : name === 'default' || exported.has(symbolAt(node.name)),
    }
    owners.set(node, record).set(body, record)
    if (kind === '函数' || kind === '方法') {
      const fn = unwrapped(body.initializer ?? (ts.isExportAssignment(body) ? body.expression : body))
      if (fn) owners.set(fn, record)
    }
    found.symbols.push(record)
    return record
  })
}

// 匿名回调按调用目标和实参位置编号，插入别处的回调不改变基线键。
function callbackSlot(node) {
  const call = node.parent
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) return null
  const index = call.arguments?.indexOf(node)
  if (!(index >= 0)) return null
  const path = []
  let target = call.expression
  while (ts.isPropertyAccessExpression(target)) {
    path.unshift(target.name.text)
    target = target.expression
  }
  if (ts.isIdentifier(target)) path.unshift(target.text)
  return [path, index]
}

function measurements({ owners, symbolAt, found }, source, lineOf) {
  const counts = new Map()
  return function measure(node, from) {
    const metric = complexity(node.body, lineOf, symbolAt)
    if (owners.has(node)) return Object.assign(from, metric)
    if (!metric.cognitive) return
    const name =
      ts.getNameOfDeclaration(node)?.text ?? (ts.isConstructorDeclaration(node) ? 'constructor' : null)
    const slot = name ?? callbackSlot(node)
    const key = JSON.stringify([from.id, slot])
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    const id = JSON.stringify([from.id, slot, count])
    const label = name ?? (slot?.[0].length ? slot[0].join('.') + ' 回调' : '回调')
    const display = (from.name ? from.name + ' › ' : '') + label + (count > 1 ? '·' + count : '')
    const nested = (from.nested ??= [])
    nested.push({
      id,
      name: display,
      line: lineOf(node),
      end: lineIn(source, node.end),
      ...metric,
    })
    if (from === owners.get(source)) found.nested.set(from.file, nested)
  }
}

// 只有原文插入 DOM 后，页面样式才能匹配其中的节点。图片 URL 和普通文本不参与。
function inserted(node) {
  const value = ts.isTemplateSpan(node.parent) ? node.parent.parent : node
  const expr = value.parent
  if (
    ts.isBinaryExpression(expr) &&
    expr.right === value &&
    expr.operatorToken.kind === ts.SyntaxKind.EqualsToken
  )
    return (
      ts.isPropertyAccessExpression(expr.left) && ['innerHTML', 'outerHTML'].includes(expr.left.name.text)
    )
  return (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.arguments[1] === value &&
    calleeName(expr) === 'insertAdjacentHTML'
  )
}

// 按源文件记录导入。外部组件只带实际用到的导出名，别名和命名空间沿绑定找回。
function moduleImports(context, file, tags, add, addClass) {
  const { checker, ownerOf, scoped, found } = context
  const { packages, imports } = found
  const styleModules = new Map()
  const external = []
  function specifier(node, from) {
    const module = checker.getSymbolAtLocation(node)
    const target = module?.valueDeclaration
    const path = (target && ownerOf(target)?.file) ?? context.locate(node.text, file)
    const clause = ts.isImportDeclaration(node.parent) && node.parent.importClause
    if (path) {
      const bindings = clause?.namedBindings
      const named = bindings ? ts.isNamedImports(bindings) && bindings.elements.length : clause?.name
      const details = named ? { namedImport: true } : context.starExports(node.parent, module, path)
      add(from, path, context.isTypeOnly(node.parent) ? '类型' : '加载', node, details)
    } else if (/^(@[\w.-]+\/)?[\w-]/.test(node.text) && !/^[@~]\//.test(node.text) && !isBuiltin(node.text)) {
      const name = node.text.match(/^(@[^/]+\/)?[^/]+/)[0]
      packages.set(file, (packages.get(file) ?? new Set()).add(name))
      if (ts.isImportDeclaration(node.parent) && !context.isTypeOnly(node.parent))
        external.push({ specifier: node.text, clause })
    }
    if (path && /\.module\.\w+$/.test(path) && clause?.name) {
      scoped.add(path)
      styleModules.set(checker.getSymbolAtLocation(clause.name), path)
    }
  }

  const used = new Set()
  const members = new Map()
  function visit(node, symbol, type, from) {
    if (!(symbol?.flags & ts.SymbolFlags.Alias)) return
    const [binding] = symbol.declarations
    if (ts.isImportClause(binding) && inserted(node)) {
      const [specifier, query] = binding.parent.moduleSpecifier.text.split('?')
      if (new URLSearchParams(query).has('raw'))
        found.inline.push({
          file,
          specifier,
          from: from.id,
          line: lineIn(node.getSourceFile(), node.getStart()),
        })
    }
    const access = ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node
    if (access && ts.isNamespaceImport(binding)) {
      if (usage(node.parent) !== '渲染') return
      if (!members.has(binding)) members.set(binding, new Set())
      members.get(binding).add(node.parent.name.text)
    } else if (!access && (type === '渲染' || type === '引用')) used.add(binding)
  }
  function names(clause) {
    const active = (item) => used.has(item) || tags?.has(item.name.text.toLowerCase())
    const result = clause?.name && active(clause) ? ['default'] : []
    const bindings = clause?.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements)
        if (!item.isTypeOnly && active(item)) result.push((item.propertyName ?? item.name).text)
    } else if (members.has(bindings)) result.push(...members.get(bindings))
    return result
  }
  function finish() {
    for (const { specifier, clause } of external) imports.push({ file, specifier, names: names(clause) })
  }
  function styleClass(node, from) {
    const key = styleModules.size && keyOf(node)
    if (!key || !ts.isIdentifier(node.expression)) return
    const sheet = styleModules.get(checker.getSymbolAtLocation(node.expression))
    if (!sheet) return
    addClass(from, key, key.text, sheet)
    return true
  }
  return { styleClass, specifier, visit, finish }
}

function collect(context, file, source, tags) {
  const { checker, owners, ownerOf, real, found, state, inspect } = context
  const { refs, classes, colors, words } = found
  const lineOf = (node) => lineIn(source, node.getStart(source))
  const measure = measurements(context, source, lineOf)
  const add = (from, to, type, node, extra) => {
    if (to && to !== from.id)
      refs.push({
        from: from.id,
        to,
        type,
        line: lineOf(node),
        column: source.getLineAndCharacterOfPosition(node.getStart(source)).character + 1,
        text: node.text,
        ...extra,
      })
  }
  const addClass = (from, node, name, target = file, optional = false) =>
    classes.push({ from: from.id, file: target, name, line: lineOf(node), optional })

  const imports = moduleImports(context, file, tags, add, addClass)

  function literal(node, from) {
    const { text } = node
    if (isSpecifier(node)) return imports.specifier(node, from)
    // 对象键、属性访问和模板片段都不是独立的资源路径。
    const parent = node.parent
    const key =
      parent.name === node || ts.isComputedPropertyName(parent) || ts.isElementAccessExpression(parent)
    if (!key && ts.isStringLiteralLike(node) && /^[\w@./-]+\.\w+$/.test(text)) {
      const path = context.locate(text, file)
      if (path && path !== file) return add(from, path, '路径', node)
    }
    if (/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(text))
      colors.push({ file, line: lineOf(node), text, scope: from })
    for (const token of text.match(WORD) ?? []) words.add(token)
    const use = classUse(node)
    if (use) {
      for (const name of wholeWords(node)) addClass(from, node, name, file, use.optional)
      if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) {
        const prefix = text.match(/(?:^|\s)([\w-]+[-_])$/)?.[1]
        if (prefix) classes.push({ file, name: prefix, partial: true })
      }
    }
    // innerHTML = `<div class="a b">` 里的类名
    for (const [, list] of text.matchAll(/\bclass=["']([^"'<>]*)["']/g))
      for (const name of list.match(WORD) ?? []) addClass(from, node, name)
  }

  function destructured(node, from) {
    const member = real(checker.getPropertyOfType(checker.getTypeAtLocation(node.parent.parent), node.text))
    if (!member && !node.parent.dotDotDotToken) state.read(node.parent.parent.parent.initializer, node)
    const target = member?.declarations?.find((place) => owners.has(place))
    if (target) add(from, owners.get(target).id, '引用', node)
  }

  function identifier(node, from) {
    const { parent } = node
    if (isPicked(node)) return destructured(node, from)
    const imported = context.importType(parent)
    const property = ts.isPropertyAccessExpression(parent) && parent.name === node
    const shorthand = ts.isShorthandPropertyAssignment(parent)
    if (parent.propertyName === node || (parent.name === node && !imported && !property && !shorthand)) {
      const use = ts.isPropertyAssignment(parent) && classUse(parent)
      if (use) addClass(from, node, node.text, file, use.optional)
      return
    }
    const local = shorthand
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : checker.getSymbolAtLocation(node)
    const symbol = real(local)
    const places = symbol?.declarations ?? []
    const declaration = places.find((place) => owners.has(place)) ?? symbol?.valueDeclaration ?? places[0]
    // 解析不出来的属性名先记下来，之后判断“未使用”时按同名放过
    if (!declaration && property) words.add(node.text)
    const to = declaration && ownerOf(declaration)
    const type = imported ?? usage(property ? parent : node)
    if (!imported) imports.visit(node, local, type, from)
    if (property && !declaration && type !== '写入') state.read(parent.expression, node, type)
    if (type === '写入') {
      state.visit(property ? parent : node, from)
      if (property) return
    }
    if (!to || !(owners.has(declaration) || isMember(declaration))) return
    add(
      from,
      to.id,
      type,
      node,
      to.file !== file && context.entryOf(property ? parent.expression : node, to.file),
    )
  }

  function visit(node, from) {
    inspect?.(node, file, checker)
    context.inspectShader?.(node, context)
    from = owners.get(node) ?? from
    if (ts.isFunctionLike(node) && node.body) measure(node, from)
    if (ts.isJsxClosingElement(node) || imports.styleClass(node, from)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) state.visit(node, from)
    if (ts.isElementAccessExpression(node)) {
      const type = usage(node)
      if (type === '写入') state.visit(node, from)
      else if (ts.isStringLiteralLike(node.argumentExpression))
        state.read(node.expression, node.argumentExpression, type)
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isTemplateHead(node))
      literal(node, from)
    else if (ts.isIdentifier(node)) identifier(node, from)
    ts.forEachChild(node, (child) => visit(child, from))
  }
  // 先登记导入绑定，引用可以写在 import 之前。
  for (const node of source.statements) if (ts.isImportDeclaration(node)) visit(node, owners.get(source))
  for (const node of source.statements) if (!ts.isImportDeclaration(node)) visit(node, owners.get(source))
  imports.finish()
}

const isImported = (node) =>
  ts.isImportSpecifier(node) ||
  ts.isImportClause(node) ||
  ts.isNamespaceImport(node) ||
  ts.isExportSpecifier(node)

const isPicked = (node) => {
  const { parent } = node
  return (
    ts.isBindingElement(parent) &&
    ts.isObjectBindingPattern(parent.parent) &&
    (parent.propertyName ?? parent.name) === node
  )
}

function createHost(root, sources, paths) {
  const host = ts.createCompilerHost(BASE)
  const { readFile, fileExists } = host
  host.readFile = (name) => sources.get(paths.get(name))?.text ?? readFile(name)
  host.fileExists = (name) => paths.has(name) || fileExists(name)

  // 只跟进项目内的文件。第三方包只需要知道名字，读它们的类型声明又慢又没有用处。
  const configs = new Map()
  host.resolveModuleNameLiterals = (literals, from) =>
    literals.map(({ text }) => {
      const { options, cache } = nearestConfig(root, dirname(from), configs)
      const { resolvedModule } = ts.resolveModuleName(text, from, options, host, cache)
      return { resolvedModule: paths.has(resolvedModule?.resolvedFileName) ? resolvedModule : undefined }
    })
  return host
}

function nearestConfig(root, dir, configs) {
  if (configs.has(dir)) return configs.get(dir)
  const file = ['tsconfig.json', 'jsconfig.json'].map((name) => join(dir, name)).find(existsSync)
  let entry
  if (file) {
    const read = (path) => {
      const { config = {} } = ts.readConfigFile(path, ts.sys.readFile)
      const host = { ...ts.sys, readDirectory: () => [] }
      return { config, options: ts.parseJsonConfigFileContent(config, host, dirname(path)).options }
    }
    const main = read(file)
    const extra = (main.config.references ?? [])
      .map(({ path }) => resolve(dir, path.endsWith('.json') ? path : join(path, 'tsconfig.json')))
      .filter(existsSync)
      .map((path) => read(path).options)
    const { baseUrl, paths, pathsBasePath } =
      [main.options, ...extra].find((options) => options.paths) ?? main.options
    const options = { ...BASE, baseUrl, paths, pathsBasePath }
    entry = { options, cache: ts.createModuleResolutionCache(dir, (name) => name, options) }
  } else if (dir.length > root.length) entry = nearestConfig(root, dirname(dir), configs)
  else entry = { options: BASE, cache: ts.createModuleResolutionCache(dir, (name) => name, BASE) }
  configs.set(dir, entry)
  return entry
}

function declarations(source, add) {
  function statement(node) {
    if (ts.isFunctionDeclaration(node)) {
      // 没有函数体的是重载签名，只登记实现
      if (node.body) add(node, node.name?.text ?? 'default', '函数')
    } else if (ts.isClassDeclaration(node)) members(node, add(node, node.name?.text ?? 'default', '类'))
    else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node))
      add(node, node.name.text, '类型')
    else if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(variable)
    else if (ts.isModuleDeclaration(node) && node.body?.statements) node.body.statements.forEach(statement)
    else if (ts.isExportAssignment(node) && shape(node.expression) !== '变量')
      add(node, 'default', shape(node.expression))
    else if (ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression)) {
      const { left, right } = node.expression
      if (ts.isPropertyAccessExpression(left) && /^(module\.)?exports$/.test(left.expression.getText()))
        add(left, left.name.text, shape(right), undefined, right)
    }
  }
  function variable(node) {
    if (node.initializer && isRequire(node.initializer)) return
    if (!ts.isIdentifier(node.name)) return node.name.elements.forEach((item) => item.name && variable(item))
    const kind = shape(node.initializer)
    const record = add(node, node.name.text, kind)
    if (kind === '类') members(unwrapped(node.initializer), record)
  }
  function members(node, parent) {
    // 继承来的约定由基类或框架调用，静态看不到调用者
    const inherited = Boolean(node.heritageClauses)
    for (const member of node.members) {
      const callable =
        ts.isMethodDeclaration(member) ||
        ts.isAccessor(member) ||
        (ts.isPropertyDeclaration(member) && shape(member.initializer) === '函数')
      if (callable && ts.isIdentifier(member.name))
        add(member, member.name.text, '方法', parent).external = inherited
    }
  }
  source.statements.forEach(statement)
}

function unwrapped(node) {
  if (!node) return
  if (ts.isParenthesizedExpression(node)) return unwrapped(node.expression)
  if (ts.isCallExpression(node) && COMPONENT_WRAPPERS.test(calleeName(node)))
    return unwrapped(node.arguments[0])
  return node
}

function shape(value) {
  const node = unwrapped(value)
  if (!node) return '变量'
  if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) return '函数'
  return ts.isClassExpression(node) ? '类' : '变量'
}

const calleeName = ({ expression }) => (expression?.name ?? expression)?.text ?? ''

const isRequire = (node) =>
  ts.isPropertyAccessExpression(node)
    ? isRequire(node.expression)
    : ts.isCallExpression(node) && node.expression.text === 'require'

function isSpecifier(node) {
  const { parent } = node
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return true
  if (ts.isExternalModuleReference(parent)) return true
  if (ts.isLiteralTypeNode(parent)) return ts.isImportTypeNode(parent.parent)
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== node) return false
  return parent.expression.kind === ts.SyntaxKind.ImportKeyword || isRequire(parent)
}

// 接口字段、枚举值、类字段，以及 const api = { get() {} } 这种对象里的成员，都算在所属声明头上
function isMember(node) {
  return (
    ts.isPropertyDeclaration(node) ||
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isEnumMember(node) ||
    (ts.isObjectLiteralElement(node) && ts.isVariableDeclaration(node.parent.parent))
  )
}

function usage(node) {
  const { parent } = node
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) return '调用'
  if (ts.isTaggedTemplateExpression(parent)) return '调用'
  if (ts.isJsxOpeningLikeElement(parent) && parent.tagName === node) return '渲染'
  if (ts.isPartOfTypeNode(node)) return '类型'
  if (ts.isExpressionWithTypeArguments(parent) && ts.isHeritageClause(parent.parent)) return '继承'
  return ts.isAssignmentTarget(node) || ts.isDeleteExpression(parent) ? '写入' : '引用'
}

// `size-${n} card` 里，紧挨着 ${…} 的半截词不是完整的类名
function wholeWords(node) {
  let { text } = node
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) text = text.replace(/[\w-]+$/, '')
  if (ts.isTemplateMiddleOrTemplateTail(node)) text = text.replace(/^[\w-]+/, '')
  return text.match(WORD) ?? []
}

const requiredClass = { optional: false }
const possibleClass = { optional: true }

function classUse(node) {
  for (let i = 0; node.parent && i < 12; node = node.parent, i++) {
    const { parent } = node
    if (ts.isJsxAttribute(parent)) return /^class(Name)?$/.test(parent.name.getText()) && requiredClass
    if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
      const props = parent.parent
      if (elementProps(props.parent) === props)
        return /^class(Name)?$/.test(parent.name.text) && requiredClass
      // 封装组件可以转交 className。未确认用途时只关联可见样式，不报缺失。
      return parent.name.text === 'className' && possibleClass
    }
    if (ts.isBinaryExpression(parent) && parent.left.name?.text === 'className')
      return parent.right === node && requiredClass
    if (ts.isBinaryExpression(parent) && /[=!]==?/.test(parent.operatorToken.getText())) return
    if (ts.isCallExpression(parent) && parent.arguments.includes(node))
      return (
        (CLASS_HELPERS.test(calleeName(parent)) || calleeName(parent.expression) === 'classList') &&
        requiredClass
      )
  }
}
