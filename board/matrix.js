import { components, untangle } from './cycles.js'
import { strength } from './graph.js'

export function matrixOf(view) {
  const { files, groups } = ordered(view)
  const column = new Map(files.map(({ path }, i) => [path, i]))
  const cells = []
  const rows = files.map(() => new Map())
  for (const { id, from, to, refs } of view.pairs) {
    const i = column.get(from)
    const j = column.get(to)
    if (i === undefined || j === undefined) continue
    const cell = { i, j, weight: strength(view.index, refs), id: 'pair:' + id }
    cells.push(cell)
    rows[i].set(j, cell)
  }
  return { files, groups, cells, cellAt: (i, j) => rows[i]?.get(j) }
}

function ordered(view) {
  const claimed = new Set(view.blocks.flatMap(({ files }) => files))
  const every = view.scope ? view.files : claimed
  const out = Map.groupBy(view.pairs, ({ from }) => from)
  const next = (path) => (out.get(path) ?? []).map(({ to }) => to).filter((other) => every.has(other))
  // components 的结果是被依赖的在前，反过来就是使用者在前
  const rank = new Map(
    components(every, next)
      .reverse()
      .flat()
      .map((path, i) => [path, i]),
  )
  const byRank = (a, b) => rank.get(a) - rank.get(b)
  const blocks = view.blocks
    .filter(({ files }) => files.length)
    .map(({ id, color, files }) => ({ id, color, files: files.toSorted(byRank) }))
  // 卡片之间的先后和画布从左到右的顺序用同一个算法，逆向的依赖最少
  const order = untangle(
    blocks.map(({ id }) => id),
    view.bundles,
  )
  blocks.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  let start = 0
  const groups = blocks.map(({ id, color, files }) => ({
    id,
    color,
    start: (start += files.length) - files.length,
    length: files.length,
  }))
  // 预览中只列出部分符号的文件也占一列，不把整个文件归给某个符号所在的卡片。
  const paths = blocks.flatMap(({ files }) => files)
  paths.push(...[...every.difference(claimed)].sort(byRank))
  const files = paths.map((path) => ({ path, name: view.index.label(path) }))
  return { groups, files }
}
