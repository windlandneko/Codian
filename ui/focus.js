import { idsOf, readKey } from './selection.js'
import { labelsOf } from '../board/graph.js'

export function reverseOf(view, bundle) {
  if (bundle.mutual) return view.bundles.find(({ from, to }) => from === bundle.to && to === bundle.from)
}

export function focusOf(view, selection, hover, smell) {
  if (smell) return aroundSmell(view, smell)
  const chosen = idsOf(selection, 'row')
  if (chosen.length) return aroundRows(view, chosen, true)
  const target = hover && readKey(hover)
  const [selected] = idsOf(selection, 'edge')
  const current = selected && view.edges.find((edge) => edge.id === selected)
  const ids = new Set(current ? [current.bundle] : idsOf(selection, 'bundle'))
  if (ids.size) {
    for (const bundle of view.bundles) {
      if (!ids.has(bundle.id)) continue
      const back = reverseOf(view, bundle)
      if (back) ids.add(back.id)
    }
    const edges = view.bundles.filter((bundle) => ids.has(bundle.id)).flatMap((bundle) => bundle.edges)
    if (edges.length) return insideBundles(view, edges, current, target, ids)
  }
  const blocks = idsOf(selection, 'block')
  if (blocks.length === 1) return aroundBlock(view, blocks[0])
  if (target?.type === 'row') return aroundRows(view, [target.id], false)
  if (target?.type === 'outer')
    return { dim: false, edges: [], marks: new Map(), flows: new Set(view.outer.get(target.id)?.members) }
  if (target?.type === 'bundle')
    return { dim: false, edges: [], marks: new Map(), flows: new Set([target.id]) }
  return null
}

function collect(view) {
  const marks = new Map()
  const refs = new Map()
  return {
    marks,
    mark(id, way, used = []) {
      const block = view.rows.get(id)?.block
      if (!block) return
      if (!marks.has(block)) marks.set(block, new Map())
      const own = marks.get(block)
      if (own.get(id)?.way === 'self') return
      refs.set(id, [...(refs.get(id) ?? []), ...used])
      own.set(id, { way, names: used.length ? labelsOf(view.index, refs.get(id)) : undefined })
    },
  }
}

// 展开一批文件时只遍历一次可见行，单列到其他卡片的符号仍是独立端点。
function endpoints(view, chosen) {
  const self = new Set(chosen)
  const opened = new Set(chosen.filter((id) => view.rows.get(id)?.open))
  if (opened.size) {
    for (const row of view.rows.values()) {
      if (row.type === 'symbol' && opened.has(row.file) && row.item === view.rows.get(row.file).item)
        self.add(row.id)
    }
  }
  return self
}

function aroundRows(view, chosen, dim) {
  const { marks, mark } = collect(view)
  const self = endpoints(view, chosen)
  const edges = []
  for (const edge of view.edges) {
    const [from, to] = [self.has(edge.from), self.has(edge.to)]
    if (from === to) continue
    const way = from ? 'out' : 'into'
    edges.push({ edge, way })
    mark(from ? edge.to : edge.from, way, edge.refs)
  }
  if (dim || edges.length) for (const id of chosen) mark(id, dim ? 'self' : 'out')
  if (!marks.size) return null
  if (!dim) for (const id of chosen) marks.get(view.rows.get(id)?.block)?.delete(id)
  // 指针扫过几百个文件都在用的模块时，只标出是哪些，不画线
  return { dim, edges: dim || edges.length <= 60 ? edges : [], marks, flows: new Set(), own: new Set(chosen) }
}

function insideBundles(view, members, current, target, flows) {
  const { marks, mark } = collect(view)
  const active = (target?.type === 'edge' && members.find((edge) => edge.id === target.id)) || current
  for (const edge of active ? [active] : members) {
    mark(edge.from, 'into', edge.refs)
    mark(edge.to, 'out', edge.refs)
  }
  const edges = members.map((edge) => ({ edge, way: 'faint', hot: edge === active }))
  return { dim: true, detail: true, active, edges, marks, flows }
}

function aroundBlock(view, id) {
  const { marks, mark } = collect(view)
  const flows = new Set(
    view.bundles.filter(({ from, to }) => from === id || to === id).map((bundle) => bundle.id),
  )
  for (const row of view.blocks.find((block) => block.id === id)?.rows ?? []) mark(row.id, 'plain')
  for (const { from, to, refs } of view.edges) {
    const [a, b] = [view.rows.get(from).block, view.rows.get(to).block]
    if (a === id && b !== id) mark(to, 'out', refs)
    if (b === id && a !== id) mark(from, 'into', refs)
  }
  return { dim: true, edges: [], marks, flows }
}

function aroundSmell(view, smell) {
  const { marks, mark } = collect(view)
  const rows = smell.at.map(view.rowFor)
  for (const id of rows) if (id) mark(id, 'bad')
  if (!marks.size) return null
  if (smell.roots) {
    const members = new Set(smell.at)
    const inside = (id) => members.has(view.rows.get(id).file)
    const edges = view.edges.filter(({ from, to }) => inside(from) && inside(to))
    return { dim: true, edges: edges.map((edge) => ({ edge, way: 'bad' })), marks, flows: new Set() }
  }
  // 循环依赖按顺序首尾相接，其余的只连前两个
  const steps =
    smell.kind === '循环依赖' ? rows.map((id, i) => [id, rows[(i + 1) % rows.length]]) : [[rows[0], rows[1]]]
  const edges = steps
    .map(([from, to]) => view.edges.find((edge) => edge.from === from && edge.to === to))
    .filter(Boolean)
    .map((edge) => ({ edge, way: 'bad' }))
  return { dim: true, edges, marks, flows: new Set() }
}
