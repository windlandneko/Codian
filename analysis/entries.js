import { msg } from '../i18n/index.js'
import { readFileSync } from 'node:fs'
import { basename, dirname, join, matchesGlob } from 'node:path'
import ts from 'typescript'

const knipConfig = /^\.?knip\.(?:jsonc?|[cm]?[jt]s)$/
export const isEntryConfig = (path) => knipConfig.test(basename(path)) || basename(path) === 'package.json'
const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
const meta = (node, name) =>
  ts.isPropertyAccessExpression(node) &&
  ts.isMetaProperty(node.expression) &&
  node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
  node.name.text === name
// CommonJS 的 module 可能由 TypeScript 根据 module.exports 合成。局部同名绑定不算启动守卫。
function unbound(node, checker) {
  const symbol = checker.getSymbolAtLocation(node)
  return !symbol?.declarations?.length || !!(symbol.flags & ts.SymbolFlags.ModuleExports)
}
const mainGuard = (left, right, checker) =>
  ts.isIdentifier(right) &&
  right.text === 'module' &&
  ts.isPropertyAccessExpression(left) &&
  left.name.text === 'main' &&
  ts.isIdentifier(left.expression) &&
  left.expression.text === 'require' &&
  unbound(left.expression, checker) &&
  unbound(right, checker)
const equal = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken])

function select(texts, base, list, add) {
  const exact = new Set()
  const include = []
  const exclude = []
  for (const item of list) {
    const denied = item.startsWith('!')
    const raw = denied ? item.slice(1) : item
    const pattern = raw.startsWith('/') ? raw.slice(1) : join(base, raw)
    if (denied) exclude.push(pattern)
    else if (texts.has(pattern)) exact.add(pattern)
    else include.push(pattern)
  }
  let matched = false
  for (const file of texts.keys()) {
    if (!exact.has(file) && !include.some((p) => matchesGlob(file, p))) continue
    if (exclude.some((p) => matchesGlob(file, p))) continue
    add(file)
    matched = true
  }
  return matched
}

// 只读静态声明。可能的动态目标也从候选中扣除，但不把猜测写成真实的引用。
export function entries(root, paths, texts, locate) {
  const sources = new Map()
  const barrels = new Set()
  const possible = new Map()
  const unresolved = new Map()
  const concerns = []
  const manifests = new Set(paths.filter((path) => basename(path) === 'package.json'))
  const manifest = (path) => ts.findConfigFile(dirname(path), (file) => manifests.has(file), 'package.json')

  function knip(path, config) {
    function apply(base, entry) {
      if (entry === undefined) return
      const patterns = [entry].flat()
      if (patterns.some((p) => typeof p !== 'string')) {
        concerns.push(msg('{{path}} 的 entry 不是静态路径列表', { path }))
        return
      }
      const matched = select(
        texts,
        base,
        patterns.map((p) => p.replace(/!$/, '')),
        (file) => sources.set(file, path),
      )
      if (!matched && patterns.some((p) => !p.startsWith('!')))
        concerns.push(msg('{{path}} 的 entry 在 {{base}} 没有匹配到可分析的文件', { path, base }))
    }
    if (!record(config)) {
      concerns.push(msg('{{path}} 没有可读取的静态配置', { path }))
      return
    }
    const base = dirname(path)
    apply(base, config.entry)
    if (config.workspaces === undefined) return
    if (!record(config.workspaces)) {
      concerns.push(msg('{{path}} 的 workspaces 不是静态配置表', { path }))
      return
    }
    for (const [pattern, workspace] of Object.entries(config.workspaces)) {
      if (!record(workspace)) {
        concerns.push(msg('{{path}} 的工作区 {{pattern}} 没有可读取的配置', { path, pattern }))
        continue
      }
      for (const manifest of manifests) {
        const folder = dirname(manifest)
        if (matchesGlob(folder, join(base, pattern))) apply(folder, workspace.entry)
      }
    }
  }

  for (const path of paths.filter(isEntryConfig)) {
    if (!/\.jsonc?$/.test(path)) {
      concerns.push(msg('{{path}} 需要运行代码，未读取其中的入口', { path }))
      continue
    }
    const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(join(root, path), 'utf8'))
    if (error || !config) {
      concerns.push(msg('{{path}} 无法解析入口声明', { path }))
      continue
    }
    if (basename(path) !== 'package.json') {
      knip(path, config)
      continue
    }
    if (config.knip !== undefined) knip(path, config.knip)
    // 包入口可为字符串、数组、条件导出或多命令映射。scripts 只读取字面路径参数。
    function add(value) {
      if (typeof value === 'string') {
        const hit = locate('./' + value.replace(/^\.\//, ''), path)
        if (hit) sources.set(hit, path)
        else if (value.startsWith('./') && value.includes('*'))
          select(texts, dirname(path), [value], (file) => sources.set(file, path))
      } else if (value && typeof value === 'object') Object.values(value).forEach(add)
    }
    for (const key of ['main', 'module', 'browser', 'bin', 'exports', 'types', 'typings']) add(config[key])
    for (const script of Object.values(config.scripts ?? {}))
      if (typeof script === 'string')
        for (const word of script.split(/\s+/)) if (/[./]/.test(word)) add(word.replace(/^['"]|['"]$/g, ''))
  }

  function inspect(node, file, checker) {
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) barrels.add(file)
    if (
      ts.isBinaryExpression(node) &&
      equal.has(node.operatorToken.kind) &&
      (mainGuard(node.left, node.right, checker) || mainGuard(node.right, node.left, checker))
    )
      sources.set(file, 'require.main === module')
    if (meta(node, 'main')) sources.set(file, 'import.meta.main')
    if (!ts.isCallExpression(node)) return
    const glob = meta(node.expression, 'glob')
    if (!glob && node.expression.kind !== ts.SyntaxKind.ImportKeyword) return
    const arg = node.arguments[0]
    if (!arg || (!glob && ts.isStringLiteralLike(arg))) return
    const patterns = []
    let unknown = false
    for (const value of ts.isArrayLiteralExpression(arg) ? arg.elements : [arg]) {
      if (ts.isStringLiteralLike(value)) patterns.push(value.text)
      else if (ts.isTemplateExpression(value) && value.head.text) {
        const pattern = value.head.text + value.templateSpans.map((span) => '*' + span.literal.text).join('')
        patterns.push(glob ? pattern : pattern.replace(/[?#].*$/, ''))
      } else unknown = true
    }
    if (patterns.length) select(texts, dirname(file), patterns, (path) => possible.set(path, file))
    // 已知的 glob 可以只包含图片等未收录资源，不能当成未解析的代码加载。
    if (unknown && !unresolved.has(file))
      unresolved.set(file, node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1)
  }
  const plugins = (file, patterns) => select(texts, '.', patterns, (path) => possible.set(path, file))
  return { sources, barrels, manifest, possible, unresolved, concerns, inspect, plugins }
}
