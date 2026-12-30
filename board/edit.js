import { t } from '../i18n/index.js'
import { mapGroups } from './rules.js'
import { boxOf } from './shapes.js'

const mapBlocks = (board, change) => ({
  ...board,
  blocks: board.blocks.map((block) => change(block) ?? block),
})
const mapItems = (board, change) =>
  mapBlocks({ ...board, links: board.links.flatMap(change) }, (block) => ({
    ...block,
    items: block.items.flatMap(change),
  }))

function uniqueTitle(items, wanted, except) {
  const taken = new Set(items.flatMap((item) => (item === except ? [] : [item.title, item.id])))
  let title = wanted
  for (let i = 2; taken.has(title); i++) title = `${wanted} ${i}`
  return title
}

// 规则按唯一标题引用，仍有同名卡片时保留原引用。
function updateGroupNames(board, title, replacement) {
  if (board.blocks.some((block) => block.title === title)) return board
  return mapBlocks(board, (block) => mapGroups(block, (name) => (name === title ? replacement : name)))
}

// Markdown 允许同名，只有真正重命名时才换标识。把确定的标识交还选区和布局。
export function updateBox(board, type, id, change) {
  const field = type === 'frame' ? 'frames' : 'blocks'
  const items = board[field]
  const old = items.find((item) => item.id === id)
  const updated = { ...old, ...change, id, title: old.title }
  const wanted = change.title?.trim()
  if (wanted && wanted !== old.title) {
    const title = uniqueTitle(items, wanted, old)
    if (title === wanted || type === 'block') updated.id = updated.title = title
  }
  const next = { ...board, [field]: items.map((item) => (item === old ? updated : item)) }
  if (updated.title === old.title) return [next, id]
  if (type === 'frame') {
    const moved = mapBlocks(next, (block) => (block.frame === id ? { ...block, frame: updated.id } : block))
    return [moved, updated.id]
  }
  const rename = (name) => (name === id ? updated.id : name)
  const renamed = mapItems(updateGroupNames(next, old.title, updated.title), (item) =>
    item.type === 'link' ? { ...item, from: rename(item.from), to: rename(item.to) } : item,
  )
  return [renamed, updated.id]
}

const replaceItem = (board, old, next) => mapItems(board, (item) => (item === old ? next : item))

const entry = (pattern) => ({ type: 'entry', pattern, note: '' })
const hasEntry = ({ binding }) => binding === 'direct' || binding === 'override'

// 目录或通配符带出的文件和展开的符号，单独列出后才能编辑备注和颜色。
export function updateRow(board, row, change) {
  if (hasEntry(row)) return replaceItem(board, row.item, { ...row.item, ...change })
  return replaceItem(board, row.item, [row.item, { ...entry(row.id), ...change }])
}

function takeOut(board, row) {
  if (row.binding === 'direct') return replaceItem(board, row.item, [])
  // 带备注等单独列出的文件仍会命中同一卡片的通配符。
  if (row.binding === 'override') return replaceItem(board, row.item, entry('!' + row.file))
  if (row.binding === 'pattern') return replaceItem(board, row.item, [row.item, entry('!' + row.file)])
  return board
}

// 空卡片、文件树和画布选区在这里插入。通配符只补单列条目，显式条目随移动保留备注。
export function insert(board, { rows = [], files = [], target, before, title, at, frame }) {
  const items = rows.map((row) => (hasEntry(row) ? row.item : entry(row.id)))
  const moving = new Set(rows.filter(hasEntry).map((row) => row.item))
  const next = moving.size ? mapItems(board, (item) => (moving.has(item) ? [] : item)) : board
  items.push(...files.map(entry))
  if (!target) {
    const name =
      files.length === 1
        ? files[0]
            .replace(/\/\**$/, '')
            .split('/')
            .at(-1)
        : t('新卡片')
    const id = uniqueTitle(next.blocks, title ?? name)
    const block = { id, title: id, note: '', at, frame, items }
    return [{ ...next, blocks: [...next.blocks, block] }, id]
  }
  const changed = mapBlocks(next, (block) => {
    if (block.id !== target) return
    const index = before ? block.items.indexOf(before.item) : -1
    return { ...block, items: block.items.toSpliced(index < 0 ? block.items.length : index, 0, ...items) }
  })
  return [changed, target]
}

export function addFrame(board, ids) {
  const title = uniqueTitle(board.frames, t('新模块'))
  const next = mapBlocks(board, (block) => (ids.has(block.id) ? { ...block, frame: title } : block))
  return [{ ...next, frames: [...board.frames, { id: title, title, note: '' }] }, title]
}

const removeFrame = (board, id) => ({
  ...mapBlocks(board, (block) => (block.frame === id ? { ...block, frame: undefined } : block)),
  frames: board.frames.filter((frame) => frame.id !== id),
})

// 一次手势同时移动卡片和图形，松手时只遍历一次。移出模块时归属显式变为空。
export function place(board, { positions, widths, homes, shapes, padding }) {
  if (padding) board = updateBox(board, 'frame', padding.id, { padding: padding.values })[0]
  const next = shapes?.size
    ? { ...board, shapes: board.shapes.map((shape) => shapes.get(shape.id) ?? shape) }
    : board
  return mapBlocks(next, (block) => {
    const { id } = block
    if (!positions?.has(id) && !widths?.has(id) && !homes?.has(id)) return
    return {
      ...block,
      at: positions?.get(id) ?? block.at,
      width: widths?.get(id) ?? block.width,
      frame: homes?.has(id) ? homes.get(id) : block.frame,
    }
  })
}

export function unpin(board) {
  const frames = board.frames.map(({ padding: _padding, ...frame }) => frame)
  return mapBlocks({ ...board, frames }, ({ at: _at, width: _width, ...block }) => block)
}

export const addLink = (board, from, to, color, note = '') => {
  const link = { type: 'link', from, to, note, color }
  const home = board.blocks.find(({ id }) => id === from)
  if (!home) return { ...board, links: [...board.links, link] }
  return mapBlocks(board, (block) =>
    block === home ? { ...block, items: [...block.items, { ...link, from: '' }] } : block,
  )
}

export const updateLink = (board, link, change) => replaceItem(board, link.item, { ...link.item, ...change })

export function newId(board) {
  const taken = new Set(board.shapes.map(({ id }) => id))
  for (let i = board.shapes.length + 1; ; i++) if (!taken.has('s' + i)) return 's' + i
}

export const addShape = (board, shape) => ({ ...board, shapes: [...board.shapes, { text: '', ...shape }] })
export const updateShape = (board, id, change) => ({
  ...board,
  shapes: board.shapes.map((shape) => (shape.id === id ? { ...shape, ...change } : shape)),
})
export const shiftShape = (shape, dx, dy) => ({
  ...shape,
  points: shape.points.map(([x, y]) => [x + dx, y + dy]),
})

export function resizeShape(shape, handle, dx, dy) {
  if (shape.type === 'text') {
    const { width, height } = boxOf(shape)
    const scale = 1 + Math.max(dx / width, dy / height)
    return { ...shape, font: Math.round(Math.min(96, Math.max(10, (shape.font ?? 16) * scale))) }
  }
  if (!shape.size) {
    const [x, y] = shape.points[handle]
    return { ...shape, points: shape.points.with(handle, [x + dx, y + dy]) }
  }
  const { x, y, width, height } = boxOf(shape)
  const w = Math.max(16, width + (handle.includes('w') ? -dx : handle.includes('e') ? dx : 0))
  const h = Math.max(16, height + (handle.includes('n') ? -dy : handle.includes('s') ? dy : 0))
  const left = handle.includes('w') ? x + width - w : x
  const top = handle.includes('n') ? y + height - h : y
  return { ...shape, points: [[left, top]], size: [w, h] }
}

export function removeKeys(board, view, keys) {
  let next = board
  for (const { type, id } of keys) {
    if (type === 'shape') {
      next = { ...next, shapes: next.shapes.filter((shape) => shape.id !== id) }
      next = mapItems(next, (item) =>
        item.type === 'link' && [item.from, item.to].includes('#' + id) ? [] : item,
      )
    } else if (type === 'block') {
      const { title } = board.blocks.find((block) => block.id === id)
      next = { ...next, blocks: next.blocks.filter((block) => block.id !== id) }
      next = updateGroupNames(next, title, [])
      next = mapItems(next, (item) => (item.type === 'link' && [item.from, item.to].includes(id) ? [] : item))
    } else if (type === 'link') next = replaceItem(next, view.links.find((link) => link.id === id).item, [])
    else if (type === 'frame') next = removeFrame(next, id)
    else if (type === 'row') next = takeOut(next, view.rows.get(id))
  }
  return next
}

export function paint(board, view, keys, color) {
  let next = board
  for (const { type, id } of keys) {
    if (type === 'shape') next = updateShape(next, id, { color })
    else if (type === 'block' || type === 'frame') next = updateBox(next, type, id, { color })[0]
    else if (type === 'link')
      next = updateLink(
        next,
        view.links.find((link) => link.id === id),
        { color },
      )
    else if (type === 'row') next = updateRow(next, view.rows.get(id), { color })
  }
  return next
}
