import { dirname, extname, join } from 'node:path'
import { build } from 'rolldown'
import { ResolverFactory } from 'rolldown/experimental'
import ts from 'typescript'

export function* resolveImports(root, imports) {
  const resolver = new ResolverFactory({
    conditionNames: ['module', 'import', 'browser', 'default'],
    mainFields: ['browser', 'module', 'main'],
  })
  for (const entry of imports) {
    const { path } = resolver.sync(dirname(join(root, entry.file)), entry.specifier)
    if (path) yield { ...entry, path, css: extname(path) === '.css' }
  }
}

// 只在内存中裁出实际引用的导出。不加载项目配置，也不执行包里的代码。
export async function loadComponents(path, names) {
  const input = '\0bindings'
  const picks = [...names].map((name) => JSON.stringify(name))
  const entry = 'export { ' + picks.join(',') + ' } from ' + JSON.stringify(path)
  let result
  try {
    result = await build({
      input,
      write: false,
      platform: 'browser',
      tsconfig: false,
      logLevel: 'silent',
      external: (id, importer, resolved) =>
        importer && importer !== input && !resolved && !id.startsWith('.') && !id.startsWith('/'),
      plugins: [
        {
          name: 'bindings',
          resolveId: (id) => (id === input ? input : null),
          load: (id) => (id === input ? entry : null),
        },
      ],
    })
  } catch {
    // 有些包依赖构建插件或原生资源，无法静态分析。
    return
  }
  const chunk = result.output.find((item) => item.type === 'chunk' && item.isEntry)
  if (chunk && /\bclassName\b|["']class["']|\bclass\s*:/.test(chunk.code)) return classReader(chunk.code)
}

function returned(fn) {
  const body = fn?.body
  if (!body || !ts.isBlock(body)) return body
  return body.statements.findLast(ts.isReturnStatement)?.expression
}

const joinsWords = (node) =>
  node &&
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'join' &&
  node.arguments[0]?.text === ' '

// 每个包入口只解析一次，调用关系和实参则按页面隔离。
function classReader(code) {
  const options = { allowJs: true, noResolve: true, noLib: true, types: [] }
  const host = ts.createCompilerHost(options)
  const source = ts.createSourceFile('bundle.js', code, ts.ScriptTarget.Latest, true)
  host.getSourceFile = () => source
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker()
  const module = checker.getSymbolAtLocation(source)
  if (!module) return
  const exports = new Map()
  for (const binding of checker.getExportsOfModule(module)) {
    const symbol = binding.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(binding) : binding
    exports.set(binding.name, symbol.valueDeclaration)
  }
  return (names) =>
    collect(
      checker,
      [...names].map((name) => exports.get(name)),
    )
}

// 虚拟节点可用调用或元组表示，只从标签的属性里取类。
export function elementProps(node) {
  if (ts.isJsxSpreadAttribute(node)) return node.expression
  if (!ts.isCallExpression(node) && !ts.isArrayLiteralExpression(node)) return
  const [tag, props] = node.arguments ?? node.elements
  if (props && ts.isStringLiteralLike(tag)) return props
}

// 先记录导出声明可达的调用，再从 class / className 反向追踪实参。
function collect(checker, roots) {
  function declaration(node) {
    if (ts.isShorthandPropertyAssignment(node))
      return checker.getShorthandAssignmentValueSymbol(node)?.valueDeclaration
    if (ts.isIdentifier(node)) return checker.getSymbolAtLocation(node)?.valueDeclaration
  }
  function callable(node) {
    const decl = declaration(node)
    return decl?.initializer ?? decl
  }
  const inputs = new Map()
  const attributes = []
  function bind(fn, args) {
    fn?.parameters?.forEach((parameter, i) => {
      if (!args[i]) return
      if (!inputs.has(parameter)) inputs.set(parameter, [])
      inputs.get(parameter).push(args[i])
    })
  }
  // 打包器会保留有副作用的顶层语句。只从选中的导出追踪声明，避免捎带无关组件。
  const visited = new Set()
  function visit(node) {
    if (!node || visited.has(node)) return
    visited.add(node)
    const ref = declaration(node)
    if (ref) visit(ref)
    if (ts.isCallExpression(node)) bind(callable(node.expression), node.arguments)
    const attrs = elementProps(node)
    if (attrs) attributes.push(attrs)
    else if (ts.isCallExpression(node) || ts.isArrayLiteralExpression(node)) {
      const [tag, props] = node.arguments ?? node.elements
      if (props && ts.isObjectLiteralExpression(props)) {
        const fn = callable(tag)
        if (fn) bind(ts.isCallExpression(fn) ? fn.arguments[0] : fn, [props])
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const root of roots) visit(root)

  function* values(node, path = [], seen = new Set(), args = new Map()) {
    if (!node || seen.has(node)) return
    seen.add(node)
    const follow = (other, route = path, locals = args) => values(other, route, seen, locals)
    const decl = declaration(node)
    if (decl) {
      yield* follow(decl.initializer)
      if (ts.isParameter(decl)) yield* follow(decl)
      if (ts.isBindingElement(decl))
        yield* follow(decl.parent.parent, [(decl.propertyName ?? decl.name).text, ...path])
    } else if (ts.isParameter(node)) {
      for (const arg of args.get(node) ?? inputs.get(node) ?? []) yield* follow(arg)
    } else if (ts.isPropertyAccessExpression(node)) {
      yield* follow(node.expression, [node.name.text, ...path])
    } else if (ts.isObjectLiteralExpression(node) && path.length) {
      yield* properties(node, path, follow)
    } else if (ts.isConditionalExpression(node)) {
      yield* follow(node.whenTrue)
      yield* follow(node.whenFalse)
    } else if (ts.isParenthesizedExpression(node) || ts.isSpreadElement(node)) yield* follow(node.expression)
    else if (ts.isCallExpression(node)) yield* call(node, follow, path, args)
    else if (ts.isBinaryExpression(node)) yield* binary(node, follow)
    else if (!path.length) yield* strings(node, follow)
    seen.delete(node)
  }
  function* call(node, follow, path, args) {
    if (joinsWords(node)) return yield* follow(node.expression.expression)
    const fn = callable(node.expression)
    const output = returned(fn)
    if (!output) return
    if (joinsWords(output) && fn.parameters[0]?.dotDotDotToken) {
      for (const arg of node.arguments) yield* follow(arg)
      return
    }
    const locals = new Map(args)
    fn.parameters.forEach((param, i) => locals.set(param, [node.arguments[i]]))
    yield* follow(output, path, locals)
  }

  const classes = new Set()
  for (const props of attributes) {
    for (const key of ['class', 'className'])
      for (const text of values(props, [key]))
        for (const token of text.split(/\s+/)) if (token) classes.add('.' + token)
  }
  return classes
}

function* properties(node, [key, ...rest], follow) {
  for (const member of node.properties) {
    if (ts.isSpreadAssignment(member)) {
      yield* follow(member.expression)
      continue
    }
    const { name } = member
    const keys = ts.isComputedPropertyName(name) ? [...follow(name.expression, [])] : [name.text]
    if (keys.includes(key)) yield* follow(member.initializer ?? member, rest)
  }
}

function* strings(node, follow) {
  if (ts.isStringLiteralLike(node)) yield node.text
  else if (ts.isTemplateExpression(node) && node.templateSpans.length === 1) {
    const [part] = node.templateSpans
    for (const value of follow(part.expression)) yield node.head.text + value + part.literal.text
  } else if (ts.isArrayLiteralExpression(node)) {
    for (const element of node.elements) yield* follow(element)
  }
}

function* binary(node, follow) {
  const { left, right, operatorToken } = node
  const { AmpersandAmpersandToken, BarBarToken, QuestionQuestionToken, PlusToken } = ts.SyntaxKind
  if ([BarBarToken, QuestionQuestionToken].includes(operatorToken.kind)) {
    yield* follow(left)
    yield* follow(right)
  } else if (operatorToken.kind === AmpersandAmpersandToken) yield* follow(right)
  else if (operatorToken.kind === PlusToken && ts.isStringLiteralLike(left))
    for (const value of follow(right)) yield left.text + value
}
