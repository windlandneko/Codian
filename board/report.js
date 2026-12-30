import { packBaseline } from './baseline.js'
import { t } from '../i18n/index.js'
import { boardFile, parse } from './format.js'
import { claim, matcher } from './claim.js'
import { violations } from './rules.js'
import { dependencyWeights, indexOf, strength, targetsOf } from './graph.js'
import { project, rowFilter } from './project.js'

const DETAIL = 120

// 右栏只展示无诊断文件的比例。同一文件关联多项提示也只计一次，不用于基线。
export function diagnosticScore(index) {
  const { files, warnings, smells } = index.graph
  if (warnings.length) return
  const checked = files.filter((file) => !file.test && !file.resource)
  if (!checked.length) return
  const affected = new Set(smells.flatMap(({ at }) => at.map(index.fileOf)))
  const clear = checked.filter(({ path }) => !affected.has(path)).length
  return { clear, total: checked.length, score: Math.round((100 * clear) / checked.length) }
}

// 原始结果完整保留，展示时在选中范围内取前五名。
export function topHotspots(graph, inside = () => true) {
  return graph.hotspots.filter(({ file }) => inside(file)).slice(0, 5)
}

export function scan(graph, focus = []) {
  const index = indexOf(graph)
  const all = [...index.files.values()]
  const inside = (path) =>
    !focus.length || focus.some((prefix) => path === prefix || path.startsWith(prefix.replace(/\/?$/, '/')))
  const files = all.filter(({ path }) => inside(path))
  if (!files.length) return t('没有匹配的源码文件：{{paths}}', { paths: focus.join(' ') })
  const languages = [...Map.groupBy(files, ({ language }) => language)].sort(
    (a, b) => b[1].length - a[1].length,
  )
  const total = files.reduce((sum, { lines }) => sum + lines, 0)
  const out = [
    t('# {{project}}{{scope}}：{{files}} 个文件，{{total}} 行（{{languages}}）', {
      project: graph.project,
      scope: focus.length ? ' / ' + focus.join(' ') : '',
      files: files.length,
      total,
      languages: languages.map(([name, list]) => `${name} ${list.length}`).join(t('，')),
    }),
  ]
  const detailed = files.length <= DETAIL
  out.push(...(detailed ? fileList(index, files) : folderList(index, files)))
  out.push(...(detailed ? fileLinks(index, files, inside) : folderLinks(index, files)))
  const unknown = files.filter((file) => file.dynamicImport)
  if (graph.entryWarnings || unknown.length) out.push('', t('## 入口分析'), ...(graph.entryWarnings ?? []))
  if (unknown.length)
    out.push(
      t('动态加载目标未确定（{{files}} 个文件）：', { files: unknown.length }) +
        list(
          unknown.map((f) => f.path + ':' + f.dynamicImport),
          6,
        ),
    )
  const hotspots = topHotspots(graph, inside)
  if (hotspots.length) {
    out.push(
      '',
      t('## 重构热点'),
      t('最近 {{recentCommits}} 次非合并提交，按文件修改次数和函数最高认知复杂度排序', {
        recentCommits: graph.recentCommits,
      }),
    )
    for (const { file, line, name, cognitive, changes, dependents, coupled } of hotspots)
      out.push(
        t(
          '- {{file}}:{{line}}　{{name}} {{cognitive}} 分，文件改过 {{changes}} 次，{{dependents}} 个文件直接引用{{coupled}}',
          {
            file,
            line,
            name,
            cognitive,
            changes,
            dependents,
            coupled: coupled.length ? t('，共同变更') + ' ' + list(coupled, 3) : '',
          },
        ),
      )
  }
  out.push('', ...findings(graph, inside, detailed ? 12 : 6))
  if (!detailed) out.push('', t('文件较多，这里只到目录一级。用 codian scan <目录…> 看某一块的细节。'))
  return out.join('\n')
}

const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1) || './'
const list = (names, limit) =>
  names.slice(0, limit).join(' ') +
  (names.length > limit ? t(' 等 {{total}} 个', { total: names.length }) : '')

function fileList(index, files) {
  const out = ['', t('## 文件'), t('每行：行数，←被几个文件使用，→使用几个文件，主要符号')]
  for (const [folder, own] of Map.groupBy(files, ({ path }) => folderOf(path))) {
    out.push(folder)
    for (const { path, lines, packages, bytes, parser } of own) {
      const names = (index.symbolsIn.get(path) ?? [])
        .filter(({ owner, exposed }) => !owner && (exposed || parser === 'tree'))
        .map(({ name }) => name)
      const parts = [
        path.slice(folder === './' ? 0 : folder.length),
        bytes == null ? lines : bytes + ' B',
        '←' + (index.into.get(path)?.size ?? 0),
        '→' + (index.out.get(path)?.size ?? 0),
      ]
      const outside = packages.length ? t('（用到 {{packages}}）', { packages: list(packages, 5) }) : ''
      out.push(`  ${parts.join(' ')}${names.length ? t('：') + list(names, 10) : ''}${outside}`)
    }
  }
  return out
}

function fileLinks(index, files, inside) {
  const out = ['', t('## 依赖')]
  for (const { path } of files) {
    for (const [to, refs] of index.out.get(path) ?? []) out.push(`${path} → ${to}${namesOf(index, refs)}`)
    // 只看局部时，外面谁在用它也要列出来
    for (const [from, refs] of index.into.get(path) ?? [])
      if (!inside(from)) out.push(`${from} → ${path}${namesOf(index, refs)}`)
  }
  return out.length > 2 ? out : [...out, t('文件之间没有依赖')]
}

function namesOf(index, refs) {
  const names = [...targetsOf(index, refs)].map(({ name }) => name)
  return names.length ? t('：') + list(names, 8) : ''
}

function folderList(index, files) {
  const out = ['', t('## 目录'), t('每行：文件数，行数，体量或关联最大的几个文件')]
  const weight = ({ path, lines }) =>
    lines / 100 + (index.into.get(path)?.size ?? 0) + (index.out.get(path)?.size ?? 0)
  for (const [folder, own] of Map.groupBy(files, ({ path }) => folderOf(path))) {
    const top = own
      .toSorted((a, b) => weight(b) - weight(a))
      .map(({ path, lines }) => `${path.slice(folder === './' ? 0 : folder.length)}(${lines})`)
    out.push(
      t('{{folder}} {{files}} 个，{{lines}} 行：{{top}}', {
        folder,
        files: own.length,
        lines: own.reduce((sum, { lines }) => sum + lines, 0),
        top: list(top, 4),
      }),
    )
  }
  return out
}

function folderLinks(index, files) {
  const pairs = new Map()
  for (const { path } of files)
    for (const [to, refs] of index.out.get(path) ?? []) {
      const key = folderOf(path) + ' → ' + folderOf(to)
      if (folderOf(path) !== folderOf(to)) pairs.set(key, (pairs.get(key) ?? 0) + strength(index, refs))
    }
  const sorted = [...pairs].sort((a, b) => b[1] - a[1])
  return [
    '',
    t('## 目录间依赖（文件对权重之和）'),
    ...sorted.slice(0, 60).map(([key, count]) => `${key} ${count}`),
    ...(sorted.length > 60 ? [t('另有 {{links}} 条较弱的', { links: sorted.length - 60 })] : []),
  ]
}

function findings(graph, inside, limit) {
  const index = indexOf(graph)
  const own = graph.smells.filter(({ at }) => at.some((id) => inside(index.fileOf(id))))
  const errors = analysisErrors(graph)
  const out = [t('## 诊断'), ...errors]
  if (!own.length && !errors.length) out.push(t('没有发现明显问题'))
  for (const [kind, items] of Map.groupBy(own, ({ kind }) => kind)) {
    out.push(`${t(kind)} ${items.length}`)
    for (const { text, hint } of items.slice(0, limit))
      out.push(`- ${text}${hint ? t('（{{hint}}）', { hint }) : ''}`)
    if (items.length > limit) out.push(t('- 另有 {{remaining}} 条', { remaining: items.length - limit }))
  }
  return out
}

// 文件与同卡片内的其他文件没有直接依赖，且双向依赖权重集中在另一张卡片。只提供线索，共用文件未必需要移动。
export function misplaced(view) {
  const { index, rows } = view
  const found = []
  for (const { type, file, block } of rows.values()) {
    if (type !== 'file' || index.files.get(file).entry) continue
    const pull = new Map()
    for (const links of [index.into, index.out])
      for (const [other, refs] of links.get(file) ?? []) {
        const home = rows.get(other)?.block ?? null
        pull.set(home, (pull.get(home) ?? 0) + strength(index, refs))
      }
    if (pull.has(block) || !pull.size) continue
    const total = [...pull.values()].reduce((sum, weight) => sum + weight, 0)
    const [to, weight] = [...pull].reduce((a, b) => (b[1] > a[1] ? b : a))
    if (to && weight >= 3 && weight >= total * 0.8) {
      const detail = t('与「{{to}}」的依赖权重占 {{percent}}%（{{weight}}/{{total}}）', {
        to,
        percent: Math.round((100 * weight) / total),
        weight,
        total,
      })
      found.push({ file, from: block, to, weight, share: weight / total, detail })
    }
  }
  return found.sort((a, b) => b.weight - a.weight)
}

// 找出两张卡片互相依赖时，较弱方向上的引用。改掉这几处，依赖就只剩一个方向。
export function tangles(view) {
  const known = new Map(view.bundles.map((bundle) => [bundle.id, bundle]))
  return view.bundles
    .filter(({ from, to, weight, mutual }) => {
      const back = mutual && known.get(to + '\n' + from)
      return back && (weight < back.weight || (weight === back.weight && from < to))
    })
    .map((bundle) => {
      const pairs = bundle.pairs.map(({ from, to }) => `${from} → ${to}`)
      return { ...bundle, pairs, names: bundle.targets.map((target) => target.name) }
    })
    .sort((a, b) => a.weight - b.weight)
}

export function ruleStatus(previous) {
  const known = new Map(previous?.map((item) => [item.id, item]))
  return ({ id, refs }) => {
    if (!previous) return ''
    const old = known.get(id)
    if (!old) return t('新增 ')
    return refs.length > old.value ? t('恶化 ') : ''
  }
}

function analysisErrors(graph) {
  return (graph.warnings ?? []).map(({ file, line, text }) => `${file}:${line} ${text}`)
}

export function check(graph, board, previous) {
  const view = project(graph, board)
  const paths = [...view.index.files.keys()]
  const total = graph.files.filter((f) => !f.resource).length
  const errors = analysisErrors(graph)
  for (const { line, missing, text } of view.problems) {
    const close = missing && nearest(missing, paths)
    errors.push(
      t('第 {{line}} 行：{{text}}{{suggestion}}', {
        line,
        text,
        suggestion: close ? t('，是不是 {{close}}', { close }) : '',
      }),
    )
  }
  const status = ruleStatus(previous)
  for (const issue of view.issues) errors.push(status(issue) + issue.text)
  const tips = []
  const { uncovered } = view
  // 专题画板本来就只收录一小部分，不必把剩下的都列出来
  const names = uncovered.length > 40 ? '' : t('：') + list(uncovered, 40)
  if (uncovered.length) tips.push(t('未收录 {{files}} 个文件{{names}}', { files: uncovered.length, names }))
  for (const { file, from, detail } of misplaced(view))
    tips.push(t('{{file}} 在卡片「{{from}}」内没有直接依赖，{{detail}}', { file, from, detail }))
  for (const { from, to, pairs, names } of tangles(view).slice(0, 12))
    tips.push(
      t('{{from}}⇄{{to}} 互相依赖，较弱的一边是 {{pairs}}：{{names}}', {
        from,
        to,
        pairs: list(pairs, 2),
        names: list(names, 4),
      }),
    )
  return { view, errors, tips, covered: total - uncovered.length, total }
}

function nearest(wanted, paths) {
  const name = (path) => path.split('/').at(-1).toLowerCase()
  const scored = paths.map((path) => [
    path,
    Math.min(distance(path.toLowerCase(), wanted.toLowerCase()), distance(name(path), name(wanted)) + 1),
  ])
  const [path, score] = scored.sort((a, b) => a[1] - b[1])[0] ?? []
  return score <= Math.max(2, wanted.length / 4) ? path : undefined
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]
}

export function snapshot(graph, texts = {}, compact = false) {
  const index = indexOf(graph)
  const rules = Object.create(null)
  const errors = analysisErrors(graph)
  for (const [name, text] of Object.entries(texts)) {
    const board = parse(text)
    if (!board.blocks.some((block) => block.rules)) continue
    const claimed = claim(index, board, matcher(index))
    rules[name] = violations(index, board, claimed).map(({ id, text, file, refs }) => ({
      id,
      text,
      file,
      line: refs[0].line,
      value: refs.length,
      unit: '处',
    }))
    for (const { line, text } of claimed.problems)
      errors.push(t('「{{name}}」第 {{line}} 行：{{text}}', { name, line, text }))
  }
  if (errors.length) return { errors }
  // 展示时合并的列表按各自的声明或选择器比较，删掉一项不能把其余项变成新增。
  const diagnostics = graph.smells.flatMap(
    ({ id, kind, text, at, line, value, unit, symbol, name, members }) => {
      const file = index.fileOf(at[0])
      if (members)
        return members.map(({ key, ...part }) => ({ id: JSON.stringify([kind, key]), kind, file, ...part }))
      return { id, kind, text, file, line: line ?? index.symbols.get(at[0])?.line, value, unit, symbol, name }
    },
  )
  if (compact) return packBaseline(index, rules, diagnostics)
  const pairs = index.pairs.map(({ from, to }) => `${from} → ${to}`).sort()
  // 也记下未超标的分数，便于说明一个新问题究竟增加了多少。
  const scores = Object.fromEntries(index.functions.map((fn) => [fn.id, fn.cognitive]))
  return { pairs, rules, diagnostics, scores }
}

function issues(data) {
  const all = new Map()
  for (const issue of data.diagnostics) all.set(issue.id, { ...issue, type: 'diagnostic' })
  for (const [board, list] of Object.entries(data.rules))
    for (const issue of list)
      all.set(JSON.stringify(['rule', board, issue.id]), { ...issue, type: 'rule', board })
  return all
}

export function compare(graph, baseline, texts) {
  const now = snapshot(graph, texts)
  if (now.errors) return now
  const changed = { added: [], removed: [], worsened: [], improved: [] }
  const before = issues(baseline)
  for (const [id, item] of issues(now)) {
    const old = before.get(id)
    if (!old) {
      if (item.symbol) item.previous = baseline.scores[item.symbol]
      changed.added.push(item)
    } else if (item.unit && old.unit === item.unit && old.value !== item.value) {
      const list = item.value > old.value ? changed.worsened : changed.improved
      list.push({ ...item, previous: old.value })
    }
    before.delete(id)
  }
  changed.removed = [...before.values()]
  function dependencies(a, b, list) {
    const known = new Set(b)
    for (const text of a) if (!known.has(text)) list.push({ type: 'dependency', text })
  }
  dependencies(now.pairs, baseline.pairs, changed.added)
  dependencies(baseline.pairs, now.pairs, changed.removed)
  return changed
}

// 普通文件对变化只供查看，自动检查只拦新增问题与已有问题恶化。
export const regressions = ({ added, worsened }) => ({
  added: added.filter((item) => item.type !== 'dependency'),
  worsened,
})

export function changeGroups(change) {
  const { added, worsened } = regressions(change)
  const groups = [
    { key: 'added', label: t('新增'), items: added },
    { key: 'worsened', label: t('恶化'), items: worsened },
  ]
  if (change.removed) {
    const dependency = (item) => item.type === 'dependency'
    groups.push(
      { key: 'improved', label: t('改善'), items: change.improved },
      { key: 'removed', label: t('消失'), items: change.removed.filter((item) => !dependency(item)) },
      { key: 'incoming', dependency: true, label: t('新增依赖'), items: change.added.filter(dependency) },
      { key: 'outgoing', dependency: true, label: t('移除依赖'), items: change.removed.filter(dependency) },
    )
  }
  return groups
}

export function changeText({ board, kind, text, name, file, line, previous, value, unit }) {
  if (unit) unit = t(unit)
  const scope = board ? `「${board}」` : kind ? t(kind) + '　' : ''
  if (name && previous !== undefined)
    return `${scope}${file}:${line}　${name}　${previous} → ${value} ${unit}`
  const delta =
    previous === undefined ? '' : t('（{{previous}} → {{value}} {{unit}}）', { previous, value, unit })
  return scope + text + delta
}

// 复制定位信息。能从画板和源码重新取得的成员、引用明细和诊断不展开。
export function brief(overview, targets, name, view = overview) {
  const { index, board } = overview
  const location = name ? boardFile(name) : t('草稿「{{title}}」', { title: board.title })
  const chosen = targets.map((target) => subject(view, target, overview.rows)).filter(Boolean)
  if (!chosen.length && view.scope) chosen.push(subject(overview, view.scope, overview.rows))
  const labels = chosen.map((item) => item.label)
  const boardNeeded = !chosen.length || chosen.some((item) => item.onBoard)
  const lines = [[index.graph.project, boardNeeded && location, list(labels, 5)].filter(Boolean).join(' · ')]
  if (chosen.length !== 1) return lines[0]
  const [{ note, files, includes }] = chosen
  if (note) lines.push(note.split('\n')[0].slice(0, 72))
  const { out } = dependencyWeights(index, files, includes)
  const top = [...out].sort((a, b) => b[1] - a[1]).slice(0, 2)
  if (top.length) lines.push(t('主要依赖 ') + top.map(([path]) => path).join(t('、')))
  return lines.join('\n')
}

function subject(view, { type, id }, rows) {
  const { blocks, board } = view
  if (type === 'block' || type === 'frame') {
    const items = type === 'block' ? blocks : board.frames
    const item = items.find((box) => box.id === id)
    if (item.type === 'file') return sourceSubject(view, item.file, rows)
    const kind = type === 'block' ? t('卡片') : t('模块')
    return {
      label: t('{{kind}}「{{id}}」', { kind, id }),
      onBoard: true,
      note: item.note,
      files: item.sources,
      includes: item.includes,
    }
  }
  if (type === 'row') return sourceSubject(view, id, rows)
}

function sourceSubject(view, id, rows) {
  const { index } = view
  const symbol = index.symbols.get(id)
  if (!symbol && !index.files.has(id)) return
  const path = index.fileOf(id)
  return {
    label: symbol ? `${path}:${symbol.line} ${symbol.name}` : path,
    note: (!view.scope || view.includes(id)) && rows.get(id)?.note,
    files: [path],
    includes: rowFilter(view, id),
  }
}
