import { selectAll } from 'css-select'
import scss from 'postcss-scss'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { markup } from './markup.js'
import { loadComponents, resolveImports } from './externalStyles.js'

const NAMES = /[.#]-?[_a-zA-Z\u0080-\uffff][\w\u0080-\uffff-]*/g

export function styles(file, text) {
  const symbols = new Map()
  const uses = []
  const loads = []
  const rules = []
  const colors = []
  const variables = new Map()

  function define(name, kind, { source: { start, end } }, leads = true) {
    const lines = leads ? end.line - start.line + 1 : 0
    const known = symbols.get(name)
    if (known) {
      known.lines += lines
      known.leads ||= leads
    } else {
      const id = `${file}#${name}`
      symbols.set(name, {
        id,
        file,
        name,
        kind,
        style: true,
        line: start.line,
        end: end.line,
        lines,
        leads,
        exposed: true,
      })
    }
  }
  function use(node, name, type = '引用') {
    const owner = node.type === 'rule' ? node : node.parent
    const selectors = owner?.type === 'rule' ? expand(owner) : []
    const [first] = namesIn(selectors)
    uses.push({
      selectors,
      from: first ? `${file}#${first}` : file,
      file,
      name,
      type,
      line: node.source.start.line,
    })
  }

  const tree = scss.parse(text)
  tree.walkRules((rule) => {
    if (rule.parent.name?.endsWith('keyframes')) return
    const selectors = expand(rule)
    // 行数只记在打头的类名上，.card strong 算 .card 的
    namesIn(selectors).forEach((name, i) => define(name, '样式', rule, !i))
    const own = rule.nodes.filter((node) => node.type === 'decl')
    rules.push({
      file,
      line: rule.source.start.line,
      selector: selectors.join(', '),
      scope: scopeOf(rule),
      body: own.map((d) => `${d.prop}:${d.value}`).sort(),
    })
  })
  tree.walkDecls((node) => {
    const { prop, value } = node
    if (/^(--|\$)/.test(prop)) {
      define(prop, '变量', node)
      if (prop.startsWith('--')) {
        const id = symbols.get(prop).id
        const scope = variables.get(id) ?? new Set()
        if (node.parent.type === 'rule') for (const selector of expand(node.parent)) scope.add(selector)
        variables.set(id, scope)
      }
      // Tailwind 的 @theme 变量由工具类间接使用
      if (scopeOf(node).startsWith('@theme')) symbols.get(prop).external = true
    }
    for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) use(node, name)
    for (const [name] of value.matchAll(/\$[\w-]+/g)) use(node, name)
    for (const [color] of value.matchAll(/#[\da-f]{3,8}\b/gi))
      colors.push({
        file,
        line: node.source.start.line,
        text: color,
        scope: node.variable ? '变量' : prop.toLowerCase(),
      })
    for (const [, path] of value.matchAll(/url\(\s*["']?([^"')]+)/g)) loads.push({ path, node, type: '路径' })
    if (/^(animation(-name)?$|--)/.test(prop))
      for (const word of value.split(/[\s,]+/)) use(node, '@' + word, '动画')
  })
  tree.walkAtRules((node) => {
    const { name, params } = node
    if (name.endsWith('keyframes')) define('@' + params, '动画', node)
    else if (name === 'mixin' || name === 'function') define('@' + params.match(/[\w-]+/)[0], '混入', node)
    else if (name === 'include') use(node, '@' + params.match(/[\w-]+(?=\s*(\(|$|\{))/)?.[0])
    else if (name === 'extend') use(node, params.trim())
    else if (/^(import|use|forward|reference)$/.test(name))
      for (const [, path] of params.matchAll(/(?:url\(\s*["']?|["'])([^"')\s]+)["']?/g))
        loads.push({ path, node, type: '加载' })
  })
  return {
    symbols: [...symbols.values()].map((s) => ({ ...s, lines: Math.max(1, s.lines) })),
    uses,
    variables,
    loads: loads.map(({ path, node, type }) => ({ path, type, line: node.source.start.line })),
    rules,
    colors,
  }
}

const namesIn = (selectors) => [
  ...new Set(selectors.flatMap((text) => text.replace(/\[[^\]]*\]/g, '').match(NAMES) ?? [])),
]

// 展开嵌套，得到完整选择器
function expand(rule) {
  let parent = rule.parent
  while (parent && parent.type !== 'rule') parent = parent.parent
  if (!parent) return rule.selectors
  return expand(parent).flatMap((outer) =>
    rule.selectors.map((inner) => (inner.includes('&') ? inner.replaceAll('&', outer) : `${outer} ${inner}`)),
  )
}

function scopeOf(node) {
  const chain = []
  for (let at = node.parent; at; at = at.parent)
    if (at.type === 'atrule') chain.push(`@${at.name} ${at.params}`)
  return chain.join(' ')
}

// 每个页面只匹配自己的静态 DOM。动态伪类、框架选择器无法确认时不连线。
function matcher(dom) {
  const cache = new Map()
  return (selector) => {
    if (!cache.has(selector)) {
      let nodes = []
      try {
        nodes = selectAll(selector, dom)
      } catch {}
      cache.set(selector, new Set(nodes))
    }
    return cache.get(selector)
  }
}

function applies(scope, selectors, match) {
  if (!scope) return true
  for (const selector of scope) {
    if ([':root', 'html', 'body', '*'].includes(selector) || selectors.includes(selector)) return true
    if (!match) continue
    const roots = match(selector)
    if (!roots.size) continue
    for (const use of selectors)
      for (const node of match(use)) for (let el = node; el; el = el.parent) if (roots.has(el)) return true
  }
  return false
}

// 只认已解析到项目文件、并且实际插入页面的原文。样式引用落在插入点上。
export function inlineMarkup(root, paths, inline, uses, assets) {
  if (!inline.length) return
  const directory = realpathSync(root)
  const project = new Map(paths.map((file) => [join(directory, file), file]))
  for (const { file, from, line, path } of resolveImports(root, inline)) {
    const asset = project.get(path)
    if (!asset) continue
    assets.add(join(root, asset))
    const { selectors } = markup(readFileSync(path, 'utf8'))
    const names = new Set(selectors.filter((item) => !item.partial).map((item) => item.name))
    for (const name of names) uses.push({ file, from, line, asset, name, type: '样式', optional: true })
  }
}

// 同一个文件可能被多个页面加载。只有各页都能确定同一份定义才建立引用。
export async function linkStyles(graph, uses, { pages, scoped, variables, imports }) {
  const named = Map.groupBy(
    graph.symbols.filter((s) => s.style),
    (s) => s.name,
  )
  const owners = new Map(graph.symbols.map((s) => [s.id, s.file]))
  const loads = new Map()
  for (const { from, to, type } of graph.refs) {
    if (type !== '加载') continue
    const file = owners.get(from) ?? from
    if (!loads.has(file)) loads.set(file, new Set())
    loads.get(file).add(to)
  }
  const contexts = new Map()
  for (const [page, dom] of pages) {
    const files = new Set([page])
    for (const file of files) for (const target of loads.get(file) ?? []) files.add(target)
    const context = { files, match: matcher(dom) }
    for (const file of files) {
      if (!contexts.has(file)) contexts.set(file, [])
      contexts.get(file).push(context)
    }
  }

  function resolve(all, { file, selectors }, { files, match }) {
    const visible = all.filter(
      (s) =>
        (s.file === file || (!scoped.has(s.file) && files?.has(s.file))) &&
        applies(variables.get(s.id), selectors, match),
    )
    const own = visible.find((s) => s.file === file)
    if (own) return own
    const leading = visible.filter((s) => s.leads)
    const candidates = leading.length ? leading : visible
    if (candidates.length === 1) return candidates[0]
  }
  const contextsOf = (file) => contexts.get(file) ?? [{ files: loads.get(file) }]
  function visibleFrom(file) {
    const contexts = contextsOf(file)
    return (sheet) =>
      file === sheet || (!scoped.has(sheet) && contexts.some(({ files }) => files?.has(sheet)))
  }
  const missing = []
  for (const use of uses) {
    const { from, file, name, line, type } = use
    if (use.partial) {
      markDynamic(named, name, visibleFrom(file))
      continue
    }
    const all = named.get(name)
    if (!all) {
      if (type !== '动画' && !use.optional) missing.push({ file, name, line })
      continue
    }
    const [target, ...others] = contextsOf(file).map((context) => resolve(all, use, context))
    if (!target || target.id === from || others.some((other) => other !== target)) continue
    graph.refs.push({ from, to: target.id, type, line, text: name, asset: use.asset })
  }
  return externalStyles(graph, imports, visibleFrom, missing)
}

// 只有在类名表达式中拼出来的片段才匹配动态类。它可能对应多个选择器，不连确定的引用。
function markDynamic(named, prefix, visible) {
  for (const [selector, symbols] of named) {
    if (!selector.startsWith(prefix)) continue
    for (const symbol of symbols) if (visible(symbol.file)) symbol.dynamic = true
  }
}

// 同一入口、同一组可见样式才合并导出，防止相互独立的页面借用对方的组件。
async function externalStyles(graph, imports, visibleFrom, missing) {
  if (!imports.length) return missing
  const used = new Set(graph.refs.map(({ to }) => to))
  const candidates = graph.symbols.filter((s) => s.kind === '样式' && !s.dynamic && !used.has(s.id))
  if (!candidates.length && !missing.length) return missing
  const sheets = Map.groupBy(candidates, (s) => s.file)
  const groups = new Map()
  for (const { file, path, css, specifier, names } of resolveImports(graph.root, imports)) {
    if (!css && !names.length) continue
    const visible = visibleFrom(file)
    const targets = [...sheets.keys()].filter(visible)
    if (css) {
      const definitions = sheetNames(path)
      markClasses(sheets, targets, specifier, definitions)
      missing = missing.filter((use) => !visible(use.file) || !definitions.has(use.name))
      continue
    }
    if (!targets.length) continue
    const key = JSON.stringify([path, specifier, targets])
    if (!groups.has(key)) groups.set(key, { path, specifier, targets, names: new Set() })
    for (const name of names) groups.get(key).names.add(name)
  }
  for (const [path, scopes] of Map.groupBy(groups.values(), (group) => group.path)) {
    const names = new Set(scopes.flatMap((scope) => [...scope.names]))
    const classes = await loadComponents(path, names)
    if (classes)
      for (const scope of scopes) markClasses(sheets, scope.targets, scope.specifier, classes(scope.names))
  }
  return missing
}

function markClasses(sheets, targets, specifier, classes) {
  for (const file of targets) {
    for (const symbol of sheets.get(file)) {
      if (!classes.has(symbol.name)) continue
      symbol.external = true
      symbol.styleSource = specifier
    }
  }
}

function sheetNames(path) {
  try {
    return new Set(styles(path, readFileSync(path, 'utf8')).symbols.map((symbol) => symbol.name))
  } catch {
    return new Set()
  }
}
