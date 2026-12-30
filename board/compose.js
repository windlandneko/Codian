import { SHADOW, reachOf } from './cards.js'
import { framesAround, headerOf, signsOf, union } from './layout.js'
import { pill, ribbons } from './ribbons.js'
import { connect } from './routes.js'
import { boxOf } from './shapes.js'

export function compose(
  view,
  blocks,
  { settled, flows, groups = true, frames = framesAround(view.board.frames, blocks) } = {},
) {
  const header = headerOf(view, [...frames, ...blocks])
  const signs = signsOf(header, frames)
  flows ??= groups ? ribbons(blocks, view.bundles, signs, settled) : []
  const bounds = boundsOf(header, blocks, frames, flows)
  return { view, header, blocks, signs, frames, flows, bounds }
}

// 草图拖动时每帧都在变，所以和上面分开：boxes 查每样东西的位置，lines 是手动连线的走法
export function attach(plan, shapes, manual = true) {
  const boxes = boxFinder(plan, shapes)
  const links = manual ? plan.view.links.filter(({ bundle }) => !bundle || !plan.flows.length) : []
  const wires = links.map(({ id, from, to }) => ({ id, from: boxes(from), to: boxes(to), head: 12 }))
  const lines = connect(plan.blocks, wires, plan.signs)
  const bounds = [plan.bounds, ...shapes.map(boxOf)]
  const walls = [...plan.blocks, ...plan.signs, ...shapes.map(boxOf)]
  const taken = plan.flows.flatMap((flow) => flow.space)
  for (const { id, item } of links) {
    const line = lines.get(id)
    if (!line) continue
    bounds.push(pathBounds(line))
    if (item.note) {
      line.label = pill({ note: item.note }, line, walls, taken)
      if (!line.label.hidden) bounds.push(taken.at(-1))
    }
  }
  return { shapes, boxes, links, lines, bounds: union(bounds) }
}

function boxFinder({ blocks, frames }, shapes) {
  const found = new Map(frames.map((frame) => [frame.hit, frame]))
  for (const block of blocks) {
    const { x, y, width } = block
    found.set(block.hit, block)
    // 折叠时按原行序分散端点，避免多条明细线完全重合。
    for (const [i, row] of block.hidden.entries()) {
      const height = block.height - SHADOW
      const port = y + (height * (i + 1)) / (block.hidden.length + 1)
      found.set('row:' + row.id, { x, y, width, height, port, block, into: 0, out: 0 })
    }
    for (const { id, x: dx, y: dy, width, height, lineHeight, into, out } of block.rows)
      found.set('row:' + id, {
        x: x + dx,
        y: y + dy,
        width,
        height,
        lineHeight,
        port: y + dy + lineHeight / 2,
        block,
        into: reachOf(into),
        out: reachOf(out),
      })
  }
  for (const shape of shapes) found.set('shape:' + shape.id, boxOf(shape))
  return ({ type, id }) => found.get(type + ':' + id)
}

const pathBounds = ({ bounds: { left, right, top, bottom }, width = 1.5 }) => ({
  x: left - width,
  y: top - width,
  width: right - left + width * 2,
  height: bottom - top + width * 2,
})

function boundsOf(header, blocks, frames, flows) {
  const boxes = [...blocks, ...frames, ...flows.map(pathBounds)]
  if (header) boxes.push(header)
  return union(boxes)
}
