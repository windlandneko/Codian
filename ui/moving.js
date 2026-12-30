import * as edit from '../board/edit.js'
import { BESIDE, frameBounds, layout, separate, union } from '../board/layout.js'
import { boxOf, isBackdrop } from '../board/shapes.js'
import { isEntry, keyOf, readKey } from './selection.js'

// 每个手势返回 { move, up }。过程画在临时层上，松手才提交一次，撤销也就只有一步。
const inside = (box, [x, y]) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
const contains = (outer, inner) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height
const spots = (blocks) => new Map(blocks.map((block) => [block.id, [block.x, block.y]]))

export function pan(stage, event) {
  const { x, y, z } = stage.camera
  return {
    move: (now) => stage.jump({ x: x + now.clientX - event.clientX, y: y + now.clientY - event.clientY, z }),
  }
}

export function marquee(stage, start, kept) {
  return {
    move(event) {
      const [x, y] = stage.toWorld(event)
      const box = {
        x: Math.min(x, start[0]),
        y: Math.min(y, start[1]),
        width: Math.abs(x - start[0]),
        height: Math.abs(y - start[1]),
      }
      const keys = new Set(kept)
      const enclosed = new Set(stage.frames.filter((frame) => contains(box, frame)).map((frame) => frame.id))
      for (const id of enclosed) keys.add(keyOf('frame', id))
      for (const block of stage.blocks) {
        if (enclosed.has(block.frame)) continue
        if (contains(box, block)) keys.add(keyOf('block', block.id))
        else
          for (const row of block.rows)
            if (
              isEntry(row) &&
              inside(box, [block.x + row.x + row.width / 2, block.y + row.y + row.height / 2])
            )
              keys.add(keyOf('row', row.id))
      }
      for (const shape of stage.shapes) if (contains(box, boxOf(shape))) keys.add(keyOf('shape', shape.id))
      stage.setOverlay({ marquee: box })
      if (keys.size !== stage.selection.size || !keys.isSubsetOf(stage.selection)) stage.select(keys)
    },
  }
}

export function dragObjects(stage, start, keys) {
  const { blocks } = stage
  const picked = new Set(keys)
  const alone = blocks.filter(
    ({ id, frame }) => picked.has(keyOf('block', id)) && !(frame && picked.has(keyOf('frame', frame))),
  )
  // 用拖动前的模块判定归属，松手后再让卡片避让和模块收放。
  const selectedFrame = (frame) => picked.has(keyOf('frame', frame.id))
  const movingFrames = stage.frames.filter(selectedFrame)
  const frames = stage.frames.filter((frame) => !selectedFrame(frame))
  const frameAt = (point) => frames.find((frame) => inside(frame, point))
  for (const block of blocks)
    if (block.frame && picked.has(keyOf('frame', block.frame))) picked.add(keyOf('block', block.id))
  for (const frame of stage.shapes.filter(
    (shape) => isBackdrop(shape) && picked.has(keyOf('shape', shape.id)),
  )) {
    for (const block of blocks) if (contains(boxOf(frame), block)) picked.add(keyOf('block', block.id))
    for (const shape of stage.shapes)
      if (contains(boxOf(frame), boxOf(shape))) picked.add(keyOf('shape', shape.id))
  }
  const own = blocks.filter(({ id }) => picked.has(keyOf('block', id)))
  const shapes = stage.shapes.filter(({ id }) => picked.has(keyOf('shape', id)))
  const byFrame = movingFrames.length > 0
  const others = [
    ...(byFrame ? frames : blocks.filter((block) => !own.includes(block))),
    ...stage.shapes
      .filter((shape) => !shapes.includes(shape) && (!byFrame || shape.type === 'text'))
      .map(boxOf),
  ]
  const box = union([...movingFrames, ...(byFrame ? alone : own), ...shapes.map(boxOf)])
  let moved
  return {
    move(event) {
      const [x, y] = stage.toWorld(event)
      const free = [x - start[0], y - start[1]]
      const { dx, dy, guides } = event.altKey
        ? { dx: free[0], dy: free[1], guides: [] }
        : snap(box, free, others, 6 / stage.camera.z)
      const positions = spots(blocks)
      for (const block of own) positions.set(block.id, [block.x + dx, block.y + dy])
      moved = {
        positions,
        shapes: new Map(shapes.map((shape) => [shape.id, edit.shiftShape(shape, dx, dy)])),
      }
      const target = alone.length === 1 && frameAt([x, y])
      stage.setOverlay({
        ...moved,
        guides,
        frames: alone.length === own.length && own.length ? frames : undefined,
        aim: target && keyOf('frame', target.id),
      })
    },
    up(event) {
      if (!moved) return
      const homes = new Map()
      if (own.length) {
        for (const block of alone) {
          const [x, y] = moved.positions.get(block.id)
          const point =
            alone.length === 1 ? stage.toWorld(event) : [x + block.width / 2, y + block.height / 2]
          const home = frameAt(point)
          const last =
            block.frame && !blocks.some((other) => other.frame === block.frame && !alone.includes(other))
          homes.set(block.id, home?.id ?? (last ? block.frame : undefined))
        }
        const placed = separate(layout(stage.view, moved), new Set(own.map(({ id }) => id)))
        moved.positions = spots(placed)
      }
      stage.place({ positions: own.length ? moved.positions : null, homes, shapes: moved.shapes })
    },
  }
}

function snap(box, [dx, dy], others, reach) {
  const near = (low, size, delta, axis, span) => {
    let best = null
    for (const mine of [0, size / 2, size])
      for (const other of others)
        for (const theirs of [0, other[span] / 2, other[span]]) {
          const line = other[axis] + theirs
          const gap = line - (low + delta + mine)
          if (Math.abs(gap) < Math.abs(best?.gap ?? reach)) best = { gap, line, other }
        }
    return best
  }
  const across = near(box.x, box.width, dx, 'x', 'width')
  const down = near(box.y, box.height, dy, 'y', 'height')
  const settled = { ...box, x: box.x + dx + (across?.gap ?? 0), y: box.y + dy + (down?.gap ?? 0) }
  const guides = []
  if (across) {
    const all = union([settled, across.other])
    guides.push([across.line, all.y - 12, across.line, all.y + all.height + 12])
  }
  if (down) {
    const all = union([settled, down.other])
    guides.push([all.x - 12, down.line, all.x + all.width + 12, down.line])
  }
  return { dx: dx + (across?.gap ?? 0), dy: dy + (down?.gap ?? 0), guides }
}

function slotIn(block, [x, y]) {
  const rows = block.rows.filter((row) => isEntry(row) && !row.depth)
  if (!rows.length)
    return { line: { x: block.x + 8, y: block.y + block.height - 7, width: block.width - 16 } }
  const near = rows.reduce((a, b) => (away(block, b, x) < away(block, a, x) ? b : a))
  const column = rows.filter((row) => row.x === near.x)
  const before = column.find((row) => block.y + row.y + row.height / 2 > y)
  const last = column.at(-1)
  const line = {
    x: block.x + last.x + 8,
    width: last.width - 16,
    y: block.y + (before ? before.y : last.y + last.height),
  }
  return { before: before ?? rows[rows.indexOf(last) + 1], line }
}
const away = (block, row, x) => Math.abs(block.x + row.x + row.width / 2 - x)

export function dragRows(stage, rows) {
  const { blocks } = stage
  let drop
  return {
    move(event) {
      const point = stage.toWorld(event)
      const target = blocks.find((block) => inside(block, point))
      const { before, line } = target ? slotIn(target, point) : {}
      drop = { target, before, point }
      stage.setOverlay({
        ghost: { at: point, names: rows.map(({ name }) => name) },
        drop: target ? { block: target, line } : { at: point },
      })
    },
    up() {
      if (!drop) return
      const { target, before, point } = drop
      if (before && rows.some((row) => row.id === before.id)) return
      stage.moveRows(rows, target?.id ?? null, [point[0] - 20, point[1] - 12], before)
    },
  }
}

export function resize(stage, start, key, handle) {
  const target = readKey(key)
  const { id, type } = target
  const box = stage.boxes(target)
  const draft =
    type === 'frame'
      ? resizeFrame(stage, box, handle)
      : type === 'block'
        ? resizeBlock(stage, box, handle)
        : resizeShape(stage, id, handle)
  let change
  return {
    move(event) {
      const point = stage.toWorld(event)
      change = draft(Math.round(point[0] - start[0]), Math.round(point[1] - start[1]))
      stage.setOverlay(change)
    },
    up: () => change && stage.place(change),
  }
}

function resizeShape(stage, id, corner) {
  const shape = stage.shapes.find((item) => item.id === id)
  return (dx, dy) => ({ shapes: new Map([[id, edit.resizeShape(shape, corner, dx, dy)]]) })
}

function resizeFrame(stage, frame, edge) {
  const { frames: originalFrames } = stage
  const positions = spots(stage.blocks)
  const content = union(stage.blocks.filter((block) => block.frame === frame.id))
  const original = frame.padding ?? [0, 0, 0, 0]
  return (dx, dy) => {
    const offsets = [-dy, dx, dy, -dx]
    const values = original.map((value, i) =>
      Math.max(0, value + (edge.includes('nesw'[i]) ? offsets[i] : 0)),
    )
    const bounds = frameBounds({ ...frame, padding: values }, content)
    const frames = originalFrames.map((item) => (item.id === frame.id ? { ...frame, ...bounds } : item))
    return { positions, frames, padding: { id: frame.id, values } }
  }
}

function resizeBlock(stage, box, edge) {
  const { blocks } = stage
  const left = edge === 'w'
  const wall = Math.max(
    -Infinity,
    ...blocks
      .filter(({ x, y, height }) => x < box.x && y < box.y + box.height && box.y < y + height)
      .map(({ x, width }) => x + width + BESIDE),
  )
  return (dx) => {
    const reach = left ? box.width - Math.max(dx, Math.min(0, wall - box.x)) : box.width + dx
    const width = Math.max(150, Math.round(reach))
    const positions = spots(blocks)
    if (left) positions.set(box.id, [box.x + box.width - width, box.y])
    return { widths: new Map([[box.id, width]]), positions }
  }
}
