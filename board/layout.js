import { cut, measure, previewSpace } from './cards.js'
import { untangle } from './cycles.js'
import { textWidth, wrap } from './text.js'

export const RADIUS = 8
const GAP = { column: 124, row: 44, line: 64 }

export const TITLE = 28
export const SUBTITLE = 15
export const TITLE_STEP = 21
// 交互画布按最大补偿预留空间，缩放只改变标题的变换。
const HEADER_GAP = 28
export const HEADER_SCALE = { near: 1, mid: 1.4, map: 1.8 }
export const titleScale = (zoom) => Math.min(HEADER_SCALE.map, Math.max(1, 1 / zoom))

export function headerOf({ board, scope, lod = 'map' }, boxes = []) {
  if (scope) return null
  const scale = HEADER_SCALE[lod]
  const lines = board.note ? wrap(board.note, 640, SUBTITLE) : []
  const width =
    scale * Math.max(textWidth(board.title, TITLE) * 1.05, ...lines.map((line) => textWidth(line, SUBTITLE)))
  const height = scale * (TITLE + (lines.length ? 10 + lines.length * TITLE_STEP : 0))
  // 手动定位的模块可能紧贴原点，标题向上让位，保留卡片坐标。
  let y = 0
  for (const box of boxes)
    if (box.x < width && box.x + box.width > 0 && box.y + box.height > 0)
      y = Math.min(y, box.y - height - HEADER_GAP)
  return { title: board.title, lines, x: 0, y, width, height }
}

const sizes = new WeakMap()

// 写了坐标的按坐标放；有 --- 的一行一行排；什么都没写就按依赖方向从左到右分层。
// held 是拖动过程中的临时坐标，此时允许暂时重叠。
export function layout(view, held) {
  const header = headerOf(view)
  const top = header ? header.height + HEADER_GAP : 0
  const compact = !!view.scope
  const blocks = view.blocks.map((block) => {
    const width = held?.widths?.get(block.id)
    if (!width && !sizes.has(block)) sizes.set(block, measure(block, compact))
    const size = width ? measure({ ...block, width }, compact) : sizes.get(block)
    return { ...size, hit: 'block:' + block.id, at: held?.positions?.get(block.id) ?? block.at }
  })
  const pinned = blocks.filter((block) => block.at)
  if (!pinned.length) {
    arrangeFrames(view, blocks, top)
    return blocks
  }
  for (const block of pinned) place(block, ...block.at)
  if (!held) separate(spaced(pinned))
  const all = union(pinned)
  inRows(
    blocks.filter((block) => !block.at),
    all.x,
    all.y + all.height + GAP.line,
  )
  return blocks
}

const place = (box, x, y) => ([box.x, box.y] = [Math.round(x), Math.round(y)])

function arrange(boxes, links, left, top, options) {
  if (boxes.some((box) => box.newline)) inRows(boxes, left, top)
  else inLayers(boxes, links, left, top, options)
}

// 先排好模块内的卡片，再把模块作为整体与其余卡片一起排
function arrangeFrames(view, blocks, top) {
  const {
    board: { frames },
    bundles,
    outer,
    scope,
    aspect,
  } = view
  const crates = []
  for (const frame of frames) {
    const own = blocks.filter((block) => block.frame === frame.id)
    if (!own.length) continue
    const crate = { id: 'frame:' + frame.id, own, newline: frame.newline }
    const ids = new Set(own.map((block) => block.id))
    arrange(
      own,
      bundles
        .filter(({ from, to }) => ids.has(from) && ids.has(to))
        .map(({ from, to, weight, slight }) => ({ from, to, weight: slight ? weight / 10 : weight })),
      0,
      0,
      { wide: 760 },
    )
    const { x, y, width, height } = frameBounds(frame, union(own))
    crates.push({ ...crate, width, height, left: -x, head: -y })
  }
  const loose = blocks.filter((block) => !block.frame).map((block) => ({ ...block, id: block.hit, block }))
  arrange([...loose, ...crates], [...outer.values()], 0, top, { aspect: scope ? (aspect ?? 1) : null })
  for (const { block, x, y } of loose) place(block, x, y)
  for (const crate of crates)
    for (const block of crate.own)
      place(block, block.x + crate.x + crate.left, block.y + crate.y + crate.head)
}

export const INSET = 22
export const FRAME_HEAD = 58
const frameNote = (frame) => (frame.note ? wrap(frame.note, 440, 13) : [])
const frameHead = (frame) => FRAME_HEAD + (frame.note ? frameNote(frame).length * 18 + 6 : 0)

export function frameBounds(frame, box) {
  const [top, right, bottom, left] = frame.padding ?? [0, 0, 0, 0]
  const head = frameHead(frame)
  return {
    x: box.x - INSET - left,
    y: box.y - head - top,
    width: box.width + INSET * 2 + left + right,
    height: box.height + head + INSET + top + bottom,
  }
}

export function framesAround(frames, blocks) {
  return frames.flatMap((frame) => {
    const own = blocks.filter((block) => block.frame === frame.id)
    if (!own.length) return []
    return {
      ...frame,
      hit: 'frame:' + frame.id,
      noteLines: frameNote(frame),
      ...frameBounds(frame, union(own)),
    }
  })
}

export function frameHeader(frame, level = 'near') {
  const far = level === 'map'
  const space = previewSpace(frame, far)
  const room = frame.width - 2 * INSET - space
  const size = far ? Math.min(32, room / textWidth(frame.title, 1.05)) : level === 'mid' ? 24 : 18
  const title = far ? frame.title : cut(frame.title, room / 1.05, size)
  const width = textWidth(title, size) * 1.05
  return { title, size, end: INSET + width, width: width + space }
}

export function signsOf(header, frames) {
  const heads = frames.map((frame) => {
    const { x, y, noteLines } = frame
    const { width } = frameHeader(frame)
    return {
      x: x + INSET - 4,
      y: y + FRAME_HEAD / 2 - 12,
      width: Math.max(width, ...noteLines.map((line) => textWidth(line, 13))) + 8,
      height: 24 + (noteLines.length ? noteLines.length * 18 + 4 : 0),
    }
  })
  if (header) heads.unshift(header)
  return heads
}

export function union(boxes) {
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}

function inRows(blocks, left, top) {
  let x = left
  let y = top
  let height = 0
  for (const block of blocks) {
    if (block.newline && x > left) {
      y += height + GAP.line
      x = left
      height = 0
    }
    place(block, x, y)
    x += block.width + GAP.column
    height = Math.max(height, block.height)
  }
}

export const BESIDE = 72
// 位置固定之后卡片还会变宽，空隙不够就把右边的往右推
function spaced(blocks) {
  const settled = []
  for (const block of blocks.toSorted((a, b) => a.x - b.x)) {
    const beside = settled.filter(({ y, height }) => y < block.y + block.height && block.y < y + height)
    block.x = Math.max(block.x, ...beside.map(({ x, width }) => x + width + BESIDE))
    settled.push(block)
  }
  return blocks
}

// 重叠时让位：firm 里的（刚被拖过来的）不动，其余的往下挪到不相交为止。
export function separate(blocks, firm = new Set()) {
  const order = blocks.toSorted((a, b) => firm.has(b.id) - firm.has(a.id) || a.y - b.y)
  const settled = []
  for (const block of order) {
    let hit
    while ((hit = !firm.has(block.id) && settled.find((other) => overlaps(block, other))))
      block.y = hit.y + hit.height + 16
    settled.push(block)
  }
  return blocks
}

const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

function layersOf(blocks, bundles) {
  const next = Map.groupBy(bundles, ({ from }) => from)
  const previous = Map.groupBy(bundles, ({ to }) => to)
  const isolated = blocks.filter(({ id }) => !next.has(id) && !previous.has(id))
  const linked = blocks.filter((block) => !isolated.includes(block))
  const order = new Map(
    untangle(
      linked.map(({ id }) => id),
      bundles,
    ).map((id, i) => [id, i]),
  )
  const forward = bundles.filter(({ from, to }) => order.get(from) < order.get(to))

  const depth = new Map()
  for (const id of order.keys())
    depth.set(
      id,
      Math.max(0, ...forward.filter(({ to }) => to === id).map(({ from }) => depth.get(from) + 1)),
    )
  for (const id of [...order.keys()].reverse()) {
    if (forward.some(({ to }) => to === id)) continue
    const below = forward.filter(({ from }) => from === id).map(({ to }) => depth.get(to))
    if (below.length) depth.set(id, Math.min(...below) - 1)
  }

  const layers = [...Map.groupBy(linked, ({ id }) => depth.get(id))]
    .sort(([a], [b]) => a - b)
    .map(([, layer]) => layer)
  // 每层内按上下游的平均位置排序，来回几遍减少交叉
  const rank = new Map()
  const settle = (layer) => layer.forEach(({ id }, i) => rank.set(id, (i + 0.5) / layer.length))
  layers.forEach(settle)
  for (let pass = 0; pass < 6; pass++) {
    const sweep = pass % 2 ? layers.toReversed() : layers
    for (const layer of sweep) {
      const pull = ({ id }) => {
        const near = [
          ...(next.get(id) ?? []).map(({ to, weight }) => [rank.get(to), weight]),
          ...(previous.get(id) ?? []).map(({ from, weight }) => [rank.get(from), weight]),
        ]
        const total = near.reduce((sum, [, weight]) => sum + weight, 0)
        return total ? near.reduce((sum, [at, weight]) => sum + at * weight, 0) / total : rank.get(id)
      }
      layer.sort((a, b) => pull(a) - pull(b))
      settle(layer)
    }
  }
  if (isolated.length) layers.push(isolated)

  return layers
}

function columnsOf(items, limit, gap) {
  const columns = []
  let column
  for (const block of items) {
    if (!column || column.height + GAP.row + block.height > limit) {
      column = { items: [], width: 0, height: -GAP.row, gap: columns.length ? gap : GAP.column }
      columns.push(column)
    }
    column.items.push(block)
    column.height += block.height + GAP.row
    column.width = Math.max(column.width, block.width)
  }
  return columns
}

function inLayers(blocks, bundles, left, top, { wide = 1300, aspect }) {
  const layers = layersOf(blocks, bundles)
  // 太宽就把相邻两层叠成一列，单列太高就拆成并排几列。
  const tall = (layer) => layer.reduce((sum, { height }) => sum + height + GAP.row, 0)
  const broad = (layer) => Math.max(...layer.map(({ width }) => width)) + GAP.column
  const area = blocks.reduce((sum, block) => sum + (block.width + GAP.column) * (block.height + GAP.row), 0)
  const limit = Math.max(Math.sqrt(area / (aspect ?? 1.6)), ...blocks.map(({ height }) => height)) * 1.3
  while (layers.length > 2) {
    const width = layers.reduce((sum, layer) => sum + broad(layer), 0)
    if (width < Math.max(wide, ((aspect ?? 1.6) + 0.3) * Math.max(...layers.map(tall)))) break
    const joints = layers.slice(1).map((layer, i) => tall(layer) + tall(layers[i]))
    const least = Math.min(...joints)
    if (least > limit) break
    const at = joints.indexOf(least)
    layers.splice(at, 2, [...layers[at], ...layers[at + 1]])
  }
  let columns = layers.flatMap((layer) => columnsOf(layer, limit, GAP.row))
  // 预览还可以沿相同顺序跨层排紧，按实际视口选能放得更大的一种。
  if (aspect && columns.length > 1) {
    const fit = (cols) =>
      Math.max(
        (cols.reduce((sum, col) => sum + col.width + col.gap, 0) - GAP.column) / aspect,
        ...cols.map((col) => col.height),
      )
    const ideal = Math.sqrt(area / aspect)
    for (const height of [ideal, ideal * 1.3]) {
      const packed = columnsOf(layers.flat(), height, GAP.column)
      if (fit(packed) < fit(columns)) columns = packed
    }
  }
  let x = left - GAP.column
  for (const column of columns) {
    x += column.gap
    let y = top
    for (const block of column.items) {
      place(block, x, y)
      y += block.height + GAP.row
    }
    x += column.width
  }
}
