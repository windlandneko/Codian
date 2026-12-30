import ts from 'typescript'
import { simpleValue } from './clones.js'

const { SyntaxKind: K } = ts
const and = (node) => node.operatorToken?.kind === K.AmpersandAmpersandToken
const value = (node) => node.kind === K.ThisKeyword || simpleValue(node, value)

function selector(test, symbolAt) {
  if (!ts.isBinaryExpression(test)) return
  const { left, operatorToken, right } = test
  if (operatorToken.kind === K.BarBarToken) {
    const key = selector(left, symbolAt)
    return key && key === selector(right, symbolAt) && key
  }
  if (
    ts.isIdentifier(left) &&
    [K.EqualsEqualsEqualsToken, K.EqualsEqualsToken].includes(operatorToken.kind) &&
    value(right)
  )
    return symbolAt(left)
}

// 连续判等并直接返回数据、赋给同一变量或按字段回填，按一组查表计。
// 比较源和目标按绑定区分，遇到调用、嵌套或别的语句就断开。
function mapping(node, symbolAt) {
  if (!ts.isIfStatement(node) || node.elseStatement) return
  const branch = node.thenStatement
  const [action, more] = ts.isBlock(branch) ? branch.statements : [branch]
  if (more || !action?.expression) return
  const expr = action.expression
  const test = node.expression
  const key = selector(test, symbolAt)
  if (key && ts.isReturnStatement(action) && value(expr)) return [key]
  if (!ts.isExpressionStatement(action) || expr.operatorToken?.kind !== K.EqualsToken || !value(expr.right))
    return
  if (key && ts.isIdentifier(expr.left)) {
    const target = symbolAt(expr.left)
    if (target) return [key, target]
  }
  if (
    !ts.isPropertyAccessExpression(expr.left) ||
    !ts.isPropertyAccessExpression(expr.right) ||
    ![K.ExclamationEqualsEqualsToken, K.ExclamationEqualsToken].includes(test.operatorToken?.kind) ||
    !value(test.right) ||
    !ts.isPropertyAccessExpression(test.left) ||
    !ts.isSameEntityName(test.left, expr.right)
  )
    return
  const source = symbolAt(expr.right.expression)
  const target = expr.left.expression.kind === K.ThisKeyword ? K.ThisKeyword : symbolAt(expr.left.expression)
  if (source && target) return [source, target]
}

function dataTable(node) {
  const parent = ts.isPropertyAssignment(node.parent) ? node.parent.parent : node.parent
  if (
    (ts.isArrayLiteralExpression(parent) || ts.isObjectLiteralExpression(parent)) &&
    value(node.condition) &&
    value(node.whenTrue) &&
    value(node.whenFalse)
  )
    return parent
}

// 复用当前 TS 语法树。子函数由 collect 单独登记，复杂度从零开始。
export function complexity(body, lineOf, symbolAt) {
  const points = new Map()
  const rows = new Set()
  const loops = []
  let decisions = 0
  const add = (node, amount = 1, branch = true) => {
    if (branch) decisions++
    const line = lineOf(node)
    points.set(line, (points.get(line) ?? 0) + amount)
  }
  function block(node, depth) {
    let previous
    for (const statement of node.statements) {
      const row = mapping(statement, symbolAt)
      if (!row || row[0] !== previous?.[0] || row[1] !== previous?.[1]) walk(statement, depth)
      previous = row
    }
  }
  function control(node, depth) {
    const loop = ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node)
    const start = loops.length
    if (loop) loops.push([node, depth])
    add(node, depth + 1, !loop)
    const before = decisions
    const branch = node.statement ?? node.caseBlock ?? node.block
    ts.forEachChild(node, (child) => walk(child, child === branch ? depth + 1 : depth))
    // 纯遍历只保留最外层与父分支之间的嵌套加分。
    if (loop && decisions === before) {
      for (const [child, extra] of loops.splice(start + 1)) add(child, -extra, false)
    } else loops.length = start
  }
  function walk(node, depth) {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return
    if (ts.isBlock(node)) return block(node, depth)
    if (ts.isIfStatement(node)) {
      add(node, node.parent.elseStatement === node ? 1 : depth + 1)
      walk(node.expression, depth)
      walk(node.thenStatement, depth + 1)
      const other = node.elseStatement
      if (!other) return
      if (ts.isIfStatement(other)) return walk(other, depth)
      add(other)
      return walk(other, depth + 1)
    }
    if (ts.isConditionalExpression(node)) {
      const table = dataTable(node)
      if (table && rows.has(table)) return
      if (table) rows.add(table)
      add(node.questionToken, depth + 1)
      walk(node.condition, depth)
      walk(node.whenTrue, depth + 1)
      return walk(node.whenFalse, depth + 1)
    }
    if (ts.isIterationStatement(node, false) || ts.isSwitchStatement(node) || ts.isCatchClause(node))
      return control(node, depth)
    if ((ts.isBreakStatement(node) || ts.isContinueStatement(node)) && node.label) add(node)
    // 逻辑与连续使用只算一段。JSX 条件渲染、默认值和可选链不计。
    if (and(node)) {
      const parent = ts.walkUpParenthesizedExpressions(node.parent)
      if (!and(parent) && !ts.isJsxExpression(parent)) add(node.operatorToken)
    }
    ts.forEachChild(node, (child) => walk(child, depth))
  }
  walk(body, 0)
  return branchScore(points)
}

export function branchScore(points) {
  const cognitive = [...points.values()].reduce((a, b) => a + b, 0)
  const branches =
    cognitive >= 8
      ? [...points]
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])
          .slice(0, 3)
          .map(([line, points]) => ({ line, points }))
      : undefined
  return { cognitive, branches }
}
