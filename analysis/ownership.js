import ts from 'typescript'

export const keyOf = (node) =>
  ts.isPropertyAccessExpression(node)
    ? node.name
    : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression
      : undefined

const publicSetter = (decl) =>
  ts.isSetAccessorDeclaration(decl) &&
  decl.body &&
  !ts.isPrivateIdentifier(decl.name) &&
  !(ts.getCombinedModifierFlags(decl) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))

// 先收集调用点，再从写入对象逆推。参数可能在另一个文件的调用点才有具体类型。
export function ownership(context) {
  const { checker, ownerOf, entryOf, found, symbolAt } = context
  const calls = new Map()
  const writes = []
  const rebound = new Set()
  const reads = new Map()
  const object = checker.resolveName('Object', undefined, ts.SymbolFlags.Value, false)
  const assign = object && checker.getPropertyOfType(checker.getTypeOfSymbol(object), 'assign')?.declarations
  const initial = new Map()
  const trace = receivers(context, calls, rebound, location, initial)

  // 未声明字段必须在归属文件内被同一个对象读取。读写两端复用同一条实参追踪链。
  function read(receiver, key, type) {
    if (!receiver) return
    if (!reads.has(key.text)) reads.set(key.text, [])
    reads.get(key.text).push({ receiver, key, call: type === '调用' })
  }

  function observed(type, name) {
    if (type.getConstructSignatures().length) return
    const symbol = type.getSymbol()
    const source = symbol.valueDeclaration.getSourceFile()
    let evidence
    for (const { receiver, key, call } of reads.get(name) ?? []) {
      if (key.getSourceFile() !== source) continue
      const value = trace(receiver)?.type
      if (value?.getSymbol() !== symbol) continue
      if (!value.isThisType && !ts.isObjectLiteralExpression(symbol.valueDeclaration)) continue
      if (call) return { at: location(key), call }
      evidence ??= { at: location(key), call }
    }
    return evidence
  }

  function visit(node, from) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const fn = checker.getResolvedSignature(node)?.declaration
      if (assign?.includes(fn)) return assignFields(checker, initial, writes, node, from)
      if (!fn?.body || !node.arguments) return
      if (!calls.has(fn)) calls.set(fn, [])
      calls.get(fn).push(node)
    } else if (ts.isIdentifier(node)) rebound.add(symbolAt(node))
    else {
      const key = keyOf(node)
      const { expression: receiver, parent } = node
      if (!key || receiver.kind === ts.SyntaxKind.ThisKeyword) return
      const value =
        ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ? parent.right
          : undefined
      writes.push({ receiver, key, from, value })
    }
  }

  function location(node) {
    const source = node.getSourceFile()
    return {
      file: ownerOf(source).file,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    }
  }

  function finish() {
    for (const write of writes) {
      const { receiver, from, key } = write
      const target = trace(receiver)
      if (!target || target.to === from.id || target.to === from.owner) continue
      const member = checker.getPropertyOfType(target.type, key.text)
      const read = !member && observed(target.type, key.text)
      if (!member && !read) continue
      const { to, via } = target
      found.refs.push({
        from: from.id,
        to,
        via,
        readAt: read?.at,
        writeContext: writeContext(context, calls, write, target, member, read),
        ...entryOf(receiver, target.file),
        type: '写入',
        line: location(key).line,
        property: key.text,
        text: key.text,
      })
    }
  }
  return { visit, read, finish }
}

// 只处理标准库实际选中的重载。属性和实参都取自对象字面量，动态键和展开不推测。
function assignFields(checker, initial, writes, call, from) {
  const [receiver, ...sources] = call.arguments
  if (!receiver || ts.isSpreadElement(receiver)) return
  const props = sources.filter(ts.isObjectLiteralExpression).flatMap((source) => source.properties)
  const fields = props.filter(
    (prop) =>
      (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)),
  )
  if (receiver.kind !== ts.SyntaxKind.ThisKeyword) {
    for (const prop of fields)
      writes.push({ receiver, key: prop.name, from, value: prop.initializer ?? prop.name })
    return
  }
  const owner = checker.getTypeAtLocation(receiver).getSymbol()
  if (!owner) return
  if (!initial.has(owner)) initial.set(owner, new Map())
  const stored = initial.get(owner)
  const ctor = ts.findAncestor(call, ts.isFunctionLike)
  const direct =
    ctor && ts.isConstructorDeclaration(ctor) && sources.length === 1 && fields.length === props.length
  for (const prop of fields) {
    const key = prop.name.text
    stored.set(key, direct && !stored.has(key) ? (prop.initializer ?? prop.name) : undefined)
  }
}

function constructorField(prop) {
  return (
    ts.isBinaryExpression(prop) &&
    prop.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(prop.left) &&
    prop.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
    ts.findAncestor(prop, ts.isFunctionLike)?.kind === ts.SyntaxKind.Constructor
  )
}

// 只有直接调用才沿用委托。类上的异步方法和嵌套回调有独立生命周期。
function runsIn(node, scope) {
  if (!scope) return false
  const fn = ts.findAncestor(node, ts.isFunctionLike)
  if (fn === scope) return true
  return (
    fn &&
    ts.isClassLike(scope) &&
    fn.parent === scope &&
    !fn.asteriskToken &&
    !(ts.getCombinedModifierFlags(fn) & (ts.ModifierFlags.Async | ts.ModifierFlags.Static))
  )
}

function plainRecord(checker, literal) {
  return (
    ts.isObjectLiteralExpression(literal) &&
    literal.properties.every(
      (prop) =>
        (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
        !checker.getTypeAtLocation(prop.initializer ?? prop.name).getCallSignatures().length,
    )
  )
}

// 解构时把绑定还原成参数或变量上的静态访问路径。
function bindingSource(decl, path) {
  while (ts.isBindingElement(decl)) {
    const key = decl.propertyName ?? decl.name
    if (
      !ts.isObjectBindingPattern(decl.parent) ||
      (!ts.isIdentifier(key) && !ts.isStringLiteralLike(key)) ||
      decl.dotDotDotToken ||
      decl.initializer
    )
      return
    path = [key.text, ...path]
    decl = decl.parent.parent
  }
  return { decl, path }
}

function receivers({ checker, symbolAt, real, ownerOf }, calls, rebound, location, initial) {
  function delegated(call, arg, hit) {
    const origin = hit.type.getSymbol().valueDeclaration
    if (ts.isCallExpression(call)) {
      if (runsIn(call, hit.delegate)) return true
      if (arg.kind === ts.SyntaxKind.ThisKeyword) {
        const caller = ownerOf(call)
        return caller?.owner === hit.to || caller?.id === hit.to
      }
      // 创建方直接把本次调用新建的记录交给辅助函数填充。
      const caller = ts.findAncestor(call, ts.isFunctionLike)
      return !!caller && ts.findAncestor(origin, ts.isFunctionLike) === caller && plainRecord(checker, origin)
    }
    if (arg.kind !== ts.SyntaxKind.ThisKeyword) return false
    // 只有对象亲自构造并保存在自身字段上的协作者才算委托。
    const slot = call.parent
    return (
      ((ts.isPropertyDeclaration(slot) && slot.initializer === call) ||
        (constructorField(slot) && slot.right === call)) &&
      ts.findAncestor(call, ts.isClassLike) === origin
    )
  }

  function trace(node, path = [], seen = new Set()) {
    if (!node || seen.has(node)) return
    seen.add(node)
    const symbol = ts.isIdentifier(node) && symbolAt(node)
    if (symbol && rebound.has(symbol)) return
    const decl = symbol?.valueDeclaration
    if (decl && (ts.isParameter(decl) || ts.isBindingElement(decl))) return binding(symbol, path, seen)
    const key = keyOf(node)
    if (key) return trace(node.expression, [key.text, ...path], seen)
    if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
      const init = decl.initializer
      if (
        ts.isIdentifier(init) ||
        keyOf(init) ||
        ts.isNewExpression(init) ||
        init.kind === ts.SyntaxKind.ThisKeyword
      )
        return trace(init, path, seen)
    }

    // 类型接口只说明形状。只有类和创建对象的字面量能确定归属。
    const target = instance(node, path, seen)
    if (target) return target
    if (symbol) return binding(symbol, path, seen)
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node))
      return trace(node.expression, path, seen)
  }

  function instance(node, path, seen) {
    let type = checker.getTypeAtLocation(node)
    for (const [i, name] of path.entries()) {
      const member = checker.getPropertyOfType(type, name)
      const stored = initial.get(type.getSymbol())
      if (!member) return trace(stored?.get(name), path.slice(i + 1), seen)
      if (stored?.has(name)) return
      type = checker.getTypeOfSymbolAtLocation(member, node)
      const prop = member.valueDeclaration
      if (!prop) continue
      // 构造函数把实参存进实例字段，后续方法再取用。多处赋值时不认定单一来源。
      if (
        member.declarations?.length === 1 &&
        constructorField(prop) &&
        (ts.isIdentifier(prop.right) || keyOf(prop.right))
      )
        return trace(prop.right, path.slice(i + 1), seen)
      if (ts.isPropertyAssignment(prop)) return trace(prop.initializer, path.slice(i + 1), seen)
      if (ts.isShorthandPropertyAssignment(prop))
        return binding(real(checker.getShorthandAssignmentValueSymbol(prop)), path.slice(i + 1), seen)
    }
    const declaration = type?.getSymbol()?.valueDeclaration
    if (declaration && (ts.isClassLike(declaration) || ts.isObjectLiteralExpression(declaration))) {
      const target = ownerOf(declaration)
      if (target) return { to: target.id, type, file: target.file }
    }
  }

  function binding(symbol, keys, seen) {
    const name = symbol?.valueDeclaration
    if (!name || rebound.has(symbol) || seen.has(name)) return
    seen.add(name)
    const source = bindingSource(name, keys)
    if (!source) return
    const { decl, path } = source
    if (ts.isVariableDeclaration(decl)) return trace(decl.initializer, path, seen)
    if (!ts.isParameter(decl) || decl.dotDotDotToken) return
    const fn = decl.parent
    const index =
      fn.parameters.indexOf(decl) - Number(!!checker.getSignatureFromDeclaration(fn)?.thisParameter)
    if (index < 0) return
    const isAsync = ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async
    let trusted = !path.length && !fn.asteriskToken
    let result
    for (const call of calls.get(fn) ?? []) {
      const arg = call.arguments[index]
      if (call.arguments.slice(0, index + 1).some(ts.isSpreadElement)) return
      // 无默认值且省略的实参是 undefined，不可能成为本次写入的对象。
      if (!arg) {
        if (decl.initializer) return
        continue
      }
      const hit = trace(arg, path, new Set(seen))
      if (!hit || (result && hit.type.getSymbol() !== result.type.getSymbol())) return
      trusted &&= (!isAsync || ts.isAwaitExpression(call.parent)) && delegated(call, arg, hit)
      result ??= { ...hit, via: [location(call), ...(hit.via ?? [])] }
    }
    if (result) result.delegate = trusted ? (ts.isConstructorDeclaration(fn) ? fn.parent : fn) : undefined
    return result
  }

  return trace
}

function writeContext({ checker, symbolAt }, calls, { receiver, key, value }, target, member, read) {
  // 赋给实现了公开 setter 的属性时，实际更新由对象自己的代码执行。
  if (member?.declarations?.some(publicSetter)) return '访问器'
  if (runsIn(key, target.delegate)) return '委托'
  // 为原对象实际调用的空方法或未初始化字段安装回调。
  const method = member?.valueDeclaration
  if (
    (read?.call ||
      (method &&
        ts.isMethodDeclaration(method) &&
        ts.isObjectLiteralExpression(method.parent) &&
        method.body?.statements.length === 0 &&
        calls.get(method)?.some((call) => call.getSourceFile() === method.getSourceFile()))) &&
    value &&
    checker.getTypeAtLocation(value).getCallSignatures().length
  )
    return '回调注册'

  // 直接返回的普通记录每次调用都新建。只放过调用方本地绑定上的写入。
  if (!ts.isIdentifier(receiver)) return
  const decl = symbolAt(receiver)?.valueDeclaration
  if (
    !decl ||
    !ts.isVariableDeclaration(decl) ||
    decl.getSourceFile() !== key.getSourceFile() ||
    !decl.initializer ||
    !ts.isCallExpression(decl.initializer)
  )
    return
  const factory = checker.getResolvedSignature(decl.initializer)?.declaration
  const literal = target.type.getSymbol()?.valueDeclaration
  if (!factory?.body || !literal || !plainRecord(checker, literal)) return
  const parent = ts.walkUpParenthesizedExpressions(literal.parent)
  if (
    parent !== factory &&
    !(ts.isReturnStatement(parent) && ts.findAncestor(parent, ts.isFunctionLike) === factory)
  )
    return
  return '本地数据'
}
