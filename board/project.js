import { t } from '../i18n/index.js'
import { violations } from './rules.js'
import { blankBoard, parse } from './format.js'
import { claim, matcher, splitTarget } from './claim.js'
import { indexOf, isModuleReference, labelsOf, strength } from './graph.js'

const ROW_LIMIT = 28 // 一个通配符带进来太多文件时，先显示关联最多的这些

const targetOf = (type, { id, title, board }) => ({
  type,
  id,
  title,
  board,
  openLabel: board ? t('打开画板「{{board}}」', { board }) : type === 'frame' ? t('打开模块') : t('打开卡片'),
})

export function containingBoards(graph, boards, file, current) {
  const index = indexOf(graph)
  const match = matcher(index)
  const includes = (name) => {
    const { claims, symbols } = claim(index, parse(boards[name]), match)
    return claims.has(file) || [...symbols.values()].some((symbol) => symbol.file === file)
  }
  if (current && includes(current)) return [current]
  return Object.keys(boards).filter((name) => name !== current && includes(name))
}

export function project(graph, source, { expanded = new Map(), groups = [], modules = [] } = {}) {
  const index = indexOf(graph)
  const match = matcher(index)
  const claimed = claim(index, source, match)
  const issues = violations(index, source, claimed)
  const { blocks, rows, home } = fill(index, source, claimed, expanded)
  // 同一个符号可能出现在许多条引用里。先补齐未展开符号所属的显示行。
  for (const id of index.symbols.keys()) {
    if (home.has(id)) continue
    const row = home.get(claimed.unit(id))
    if (row) home.set(id, row)
  }
  const rowFor = (id) => home.get(id)
  const { links, lost } = resolveLinks(source, rows, match, rowFor)
  const diagram = diagramOf(index, issues, rows, rowFor, links)
  const members = Map.groupBy(blocks, (block) => block.frame)
  const frames = source.frames.map((frame) => {
    const cards = members.get(frame.id) ?? []
    return {
      ...frame,
      cardCount: cards.length,
      sources: [...new Set(cards.flatMap((card) => card.sources))],
      includes: (id) => claimed.owner(id)?.frame === frame.id,
      preview: cards.length ? targetOf('frame', frame) : null,
    }
  })
  const parents = new Map(frames.map((frame) => [frame.id, frame.preview]))
  for (const block of blocks) if (block.preview) block.preview.parent = parents.get(block.frame)
  const available = [...index.files.keys()].filter((path) => !claimed.claims.has(path))
  const overview = {
    index,
    board: { ...source, frames },
    ...diagram,
    ...range(blocks, diagram),
    cardOf: claimed.owner,
    includes: (id) => Boolean(claimed.owner(id)),
    pairs: index.pairs,
    issues,
    problems: [...claimed.problems, ...lost],
    available,
    uncovered: available.filter((path) => !index.files.get(path).resource),
  }
  if (!groups.length && !modules.length) return overview
  checkNames(groups, blocks, t('卡片'))
  checkNames(modules, frames, t('模块'))
  return subset(overview, groups, modules)
}

export function preview(overview, target) {
  if (target?.type === 'frame') {
    const frame = overview.board.frames.find(({ id }) => id === target.id)
    if (frame?.preview) return subset(overview, [], [frame.id], frame)
  }
  if (target?.type === 'block') {
    const block = overview.blocks.find(({ id }) => id === target.id)
    if (block?.preview) return detail(overview, block)
  }
  return overview
}

// 同一文件可以按符号分给不同卡片。右栏和提示词只统计当前范围里的声明。
export function rowFilter({ index, files, scope, includes }, id) {
  if (!index.files.has(id)) return (key) => key === id
  const local = scope && files.has(id)
  return (key) => index.fileOf(key) === id && (!local || includes(key))
}

function range(blocks, { bundles, rowFor }, subject = null) {
  const files = new Set(blocks.flatMap(({ sources }) => sources))
  // 文件没有独立一行时也能跳转。单列的符号只提供位置，不改变文件归属。
  const locations = new Map()
  for (const block of blocks.toSorted((a, b) => Boolean(a.fold) - Boolean(b.fold))) {
    if (block.type === 'file') locations.set(block.file, { type: 'block', id: block.id })
    else
      for (const row of block.rows)
        if (row.type === 'symbol' && !rowFor(row.file) && !locations.has(row.file))
          locations.set(row.file, { type: 'row', id: row.id })
  }
  function locate(id) {
    const row = rowFor(id)
    return locations.get(id) ?? (row ? { type: 'row', id: row } : undefined)
  }
  const titles = new Map(blocks.map(({ id, title }) => [id, title]))
  return {
    scope: subject?.preview ?? null,
    subject,
    blocks,
    titles,
    files,
    outer: outerLinks(blocks, bundles),
    locate,
  }
}

function checkNames(names, items, kind) {
  const ids = items.map((item) => item.id)
  for (const name of names)
    if (!ids.includes(name))
      throw new Error(
        t('没有{{kind}}「{{name}}」。可选{{kind}}：{{choices}}', {
          kind,
          name,
          choices: ids.join(t('、')) || t('无'),
        }),
      )
}

// 模块预览和局部导出共享已解析的归属与连线，不在局部重新匹配通配符。
function subset(overview, groups, modules, subject = null) {
  const blocks = overview.blocks
    .filter((block) => groups.includes(block.id) || modules.includes(block.frame))
    .map(({ at: _at, newline: _newline, frame, width, ...block }) =>
      subject ? block : { ...block, width, frame: modules.includes(frame) ? frame : undefined },
    )
  if (!blocks.length) throw new Error(t('所选模块内没有卡片'))
  const frames = overview.board.frames.filter((frame) => modules.includes(frame.id))
  const board = subject ? blankBoard() : { ...overview.board, frames, shapes: [], note: '' }
  const ids = new Set(blocks.map((block) => block.id))
  const rows = new Map([...overview.rows].filter(([, row]) => ids.has(row.block)))
  const rowFor = (id) => {
    const row = overview.rowFor(id)
    if (rows.has(row)) return row
  }
  const inside = ({ type, id }) => (type === 'block' ? ids.has(id) : type === 'row' && rows.has(id))
  const bundles = overview.bundles.filter(({ from, to }) => ids.has(from) && ids.has(to))
  const includes = (id) => ids.has(overview.cardOf(id)?.id)
  return {
    ...overview,
    ...range(blocks, { bundles, rowFor }, subject),
    board: { ...board, blocks },
    rows,
    rowFor,
    includes,
    bundles,
    edges: overview.edges.filter(({ from, to }) => rows.has(from) && rows.has(to)),
    links: overview.links.filter(({ from, to }) => inside(from) && inside(to)),
    pairs: overview.pairs.flatMap((pair) => {
      const refs = pair.refs.filter(({ from, to }) => includes(from) && includes(to))
      return refs.length ? [{ ...pair, refs }] : []
    }),
  }
}

// 卡片内部按文件排版。单列符号只带入归它的成员，不能顺带引入整个文件。
function detail(overview, block) {
  const { index, issues } = overview
  const rows = new Map()
  const blocks = block.sources.map((file) => {
    const source = index.files.get(file)
    const symbols = (index.symbolsIn.get(file) ?? []).filter(({ id }) => block.includes(id))
    const items = symbols.map((symbol) => ({
      ...symbolRow(symbol, symbol.owner && block.includes(symbol.owner) ? 1 : 0),
      note: symbol.exposed ? t('导出') + t(symbol.kind) : t(symbol.kind),
    }))
    if (block.includes(file))
      items.unshift({ id: file, type: 'file', name: t('顶层'), icon: source.icon, file })
    for (const row of items) {
      Object.assign(row, { block: file, into: 0, out: 0, unit: '节点', contents: [] })
      rows.set(row.id, row)
    }
    return {
      id: file,
      type: 'file',
      file,
      title: index.label(file),
      folder: '',
      color: block.color,
      files: [file],
      sources: [file],
      size: source.lines,
      symbolCount: symbols.length,
      rows: items,
    }
  })
  const rowFor = (id) => (rows.has(id) ? id : undefined)
  const anchor = ({ target }) => {
    if (rows.has(target)) return { type: index.files.has(target) ? 'block' : 'row', id: target }
  }
  const links = overview.links.flatMap(({ id, item, from, to }) => {
    const start = anchor(from)
    const end = anchor(to)
    return start && end ? [{ id, item, from: start, to: end }] : []
  })
  // 从索引取出目标在当前卡片的引用，包含总览中合到同一行的文件内调用。
  const refs = rows.keys().flatMap((id) => index.usedBy.get(id) ?? [])
  const diagram = diagramOf(index, issues, rows, rowFor, links, refs)
  for (const { from, to } of diagram.edges) {
    const source = rows.get(from)
    const target = rows.get(to)
    source.out++
    target.into++
    source.contents.push({ id: to, name: index.symbols.get(to)?.name ?? index.label(to) })
  }
  for (const block of blocks) {
    const top = block.rows[0]
    if (top?.type === 'file' && !top.into && !top.out && block.symbolCount) {
      block.rows.shift()
      rows.delete(top.id)
    }
  }
  return {
    ...overview,
    ...diagram,
    ...range(blocks, diagram, block),
    board: { ...blankBoard(), blocks },
    includes: block.includes,
    pairs: diagram.bundles,
  }
}

function diagramOf(index, issues, rows, rowFor, links, refs = index.graph.refs) {
  for (const { kind, at } of index.graph.smells)
    for (const id of at) {
      const row = rows.get(id)
      if (row) (row.alerts ??= new Set()).add(kind)
    }
  for (const { refs } of issues) {
    const row = rows.get(rowFor(refs[0].from))
    if (row) (row.alerts ??= new Set()).add('架构违规')
  }
  const { edges, bundles } = connect(index, rows, rowFor, refs)
  // 手动连线与自动依赖重合时，直接在依赖线上标注说明。
  for (const link of links) {
    const bundle =
      link.from.type === 'block' && link.to.type === 'block' && bundles.get(link.from.id + '\n' + link.to.id)
    if (bundle) [bundle.link, link.bundle] = [link, bundle.id]
  }
  return { rows, rowFor, links, edges: [...edges.values()], bundles: [...bundles.values()] }
}

function symbolRow(symbol, depth = 0) {
  return {
    id: symbol.id,
    type: 'symbol',
    kind: symbol.kind,
    icon: symbol.icon,
    name: depth && symbol.owner ? symbol.member : symbol.name,
    file: symbol.file,
    depth,
    lines: symbol.lines,
  }
}

function contentsOf(index, path) {
  const top = (index.symbolsIn.get(path) ?? []).filter(({ owner }) => !owner)
  const offered = top.filter(({ exposed }) => exposed)
  return (offered.length ? offered : top)
    .map((symbol) => ({ ...symbol, plain: symbol.kind === '变量', uses: usersOf(index, symbol.id).size }))
    .sort((a, b) => a.plain - b.plain || b.uses - a.uses)
}

function usersOf(index, id) {
  const users = new Set((index.usedBy.get(id) ?? []).map(({ from }) => index.fileOf(from)))
  users.delete(index.fileOf(id))
  return users
}

function fileRow(index, path, item, base) {
  const shown = path.slice(base.length)
  const cut = shown.lastIndexOf('/') + 1
  return {
    id: path,
    type: 'file',
    file: path,
    dir: shown.slice(0, cut),
    name: shown.slice(cut),
    icon: index.files.get(path).icon,
    lines: index.files.get(path).lines,
    contents: contentsOf(index, path),
    into: index.into.get(path)?.size ?? 0,
    out: index.out.get(path)?.size ?? 0,
    item,
  }
}

function fill(index, board, { claims, symbols, problems, owner, unit }, expanded) {
  const filesOf = Map.groupBy(claims.keys(), (file) => claims.get(file).item)
  const degree = (file) => (index.into.get(file)?.size ?? 0) + (index.out.get(file)?.size ?? 0)
  const broken = new Set(problems.map(({ item }) => item))
  const rows = new Map()
  const home = new Map() // 文件或符号 → 它显示在哪一行

  function showFile(path, item, single, base, push) {
    const members = (index.symbolsIn.get(path) ?? []).filter((inner) => unit(inner.id) === path)
    const open = expanded.get(path) ?? Boolean(single && item.open)
    push({
      ...fileRow(index, path, item, base),
      binding: claims.get(path).binding,
      color: item.color,
      expandable: members.length > 0,
      open,
      ...(single && { note: item.note }),
    })
    if (!open) return
    for (const inner of members) push({ ...symbolRow(inner, inner.owner ? 2 : 1), item })
  }

  function expand(item, id, base, push) {
    const { note, color } = item
    if (item.type === 'section') return push({ id, type: 'section', name: item.title, item })
    if (item.type === 'link' || item.pattern.startsWith('!')) return
    const symbol = symbols.get(item)
    if (symbol)
      return push({
        ...symbolRow(symbol),
        binding: 'direct',
        item,
        note,
        color,
        contents: [{ id: symbol.file, name: index.label(symbol.file) }],
      })
    const files = (filesOf.get(item) ?? []).toSorted()
    if (!files.length)
      return push({
        id,
        type: 'text',
        binding: 'direct',
        name: item.pattern,
        note,
        color,
        missing: broken.has(item),
        item,
      })

    const single = files.length === 1
    if (!single && note) push({ id, type: 'note', name: '', note, item })
    const more = id + '+'
    const crowded = files.length > ROW_LIMIT + 4
    const top =
      crowded && !expanded.get(more)
        ? files.toSorted((a, b) => degree(b) - degree(a)).slice(0, ROW_LIMIT)
        : files
    for (const path of top.toSorted()) showFile(path, item, single, base, push)
    if (!crowded) return
    push({
      id: more,
      type: 'more',
      open: top === files,
      name: top === files ? t('收起') : t('另有 {{files}} 个文件', { files: files.length - top.length }),
      item,
    })
    for (const path of files) if (!home.has(path)) home.set(path, more)
  }

  const blocks = board.blocks.map((block) => {
    const files = block.items.flatMap((item) => filesOf.get(item) ?? [])
    const base = commonFolder(files)
    const list = []
    const push = (row) => {
      if (row.type === 'symbol') row.into = usersOf(index, row.id).size
      list.push({ ...row, block: block.id })
      rows.set(row.id, list.at(-1))
      if (row.type === 'file' || row.type === 'symbol') home.set(row.id, row.id)
    }
    block.items.forEach((item, i) => expand(item, `${block.id}/${i}`, base, push))
    const folder = [`${block.title}/`, `${block.frame}/${block.title}/`].includes(base) ? '' : base
    const contents = files
      .toSorted((a, b) => degree(b) - degree(a))
      .map((id) => ({ id, name: index.label(id) }))
    const size = files.reduce((sum, file) => sum + index.files.get(file).lines, 0)
    const includes = (id) => owner(id) === block
    const sources = new Set(files)
    for (const item of block.items) {
      const symbol = symbols.get(item)
      if (symbol && includes(symbol.id)) sources.add(symbol.file)
    }
    return {
      ...block,
      type: 'group',
      folder,
      size,
      rows: list,
      foldable: list.length > 0,
      files,
      contents,
      includes,
      sources: [...sources],
      preview: sources.size || block.board ? targetOf('block', block) : null,
    }
  })
  return { blocks, rows, home }
}

// 排版和缩略图共享模块间的有向依赖，模块外的卡片保留自己的端点。
function outerLinks(blocks, bundles) {
  const outer = new Map(blocks.map(({ id, frame }) => [id, frame ? 'frame:' + frame : 'block:' + id]))
  const links = new Map()
  for (const bundle of bundles) {
    const from = outer.get(bundle.from)
    const to = outer.get(bundle.to)
    if (from === to) continue
    const id = from + '\n' + to
    const link = links.get(id) ?? { id, from, to, weight: 0, members: [] }
    link.weight += bundle.slight ? bundle.weight / 10 : bundle.weight
    link.members.push(bundle.id)
    links.set(id, link)
  }
  return links
}

function connect(index, rows, rowFor, refs) {
  const edges = new Map()
  const bundles = new Map()
  for (const ref of refs) {
    const from = rowFor(ref.from)
    const to = rowFor(ref.to)
    if (!from || !to || from === to) continue
    const id = from + '\n' + to
    if (!edges.has(id)) edges.set(id, { id, from, to, refs: [] })
    edges.get(id).refs.push(ref)
  }
  for (const edge of edges.values()) {
    const from = rows.get(edge.from).block
    const to = rows.get(edge.to).block
    if (from === to) continue
    const id = from + '\n' + to
    if (!bundles.has(id)) bundles.set(id, { id, from, to, edges: [] })
    const bundle = bundles.get(id)
    edge.bundle = id
    bundle.edges.push(edge)
    edge.weight = strength(index, edge.refs)
    if (!bundle.main || edge.weight > bundle.main.weight) bundle.main = edge
  }
  for (const bundle of bundles.values()) {
    bundle.refs = bundle.edges.flatMap((edge) => edge.refs)
    const pairs = Map.groupBy(bundle.refs, (ref) => index.fileOf(ref.from) + '\n' + index.fileOf(ref.to))
    bundle.pairs = [...pairs.values()].map((refs) => ({
      from: index.fileOf(refs[0].from),
      to: index.fileOf(refs[0].to),
      refs,
    }))
    bundle.weight = bundle.pairs.reduce((sum, { refs }) => sum + strength(index, refs), 0)
    bundle.targets = labelsOf(index, bundle.refs)
    bundle.slight = bundle.refs.every(({ type }) => type === '样式')
  }
  const dependency = (ref) => ref.type !== '样式' && isModuleReference(ref)
  for (const bundle of bundles.values()) {
    const back = bundles.get(bundle.to + '\n' + bundle.from)
    bundle.mutual = Boolean(back) && bundle.refs.some(dependency) && back.refs.some(dependency)
  }
  return { edges, bundles }
}

function resolveLinks(board, rows, match, rowFor) {
  const shapes = new Set(board.shapes.map(({ id }) => '#' + id))
  const cards = new Set(board.blocks.map((block) => block.id))
  const texts = new Map(
    [...rows.values()].filter(({ type }) => type === 'text').map(({ name, id }) => [name, id]),
  )
  function locate(name) {
    if (cards.has(name)) return { type: 'block', id: name }
    if (shapes.has(name)) return { type: 'shape', id: name.slice(1) }
    if (texts.has(name)) return { type: 'row', id: texts.get(name) }
    const [path, symbol] = splitTarget(name)
    const { files } = match(path)
    if (files.length !== 1) return
    const target = symbol ? `${files[0]}#${symbol}` : files[0]
    const row = rowFor(target)
    return row ? { type: 'row', id: row, target } : undefined
  }
  const links = []
  const lost = []
  const resolve = (item, home) => {
    if (item.type !== 'link') return
    const from = item.from ? locate(item.from) : home
    const to = locate(item.to)
    if (from && to) links.push({ id: `link/${links.length}`, from, to, item })
    else
      lost.push({
        line: item.line,
        item,
        text: t('连线找不到「{{target}}」', { target: from ? item.to : item.from }),
      })
  }
  for (const item of board.links) resolve(item)
  for (const { id, items } of board.blocks) for (const item of items) resolve(item, { type: 'block', id })
  return { links, lost }
}

function commonFolder(paths) {
  if (!paths.length) return ''
  const folders = paths.map((path) => path.split('/').slice(0, -1))
  const shared = folders[0].filter((part, i) =>
    folders.every((other) => other.slice(0, i + 1).join('/') === folders[0].slice(0, i + 1).join('/')),
  )
  return shared.length ? shared.join('/') + '/' : ''
}
