import { t } from '../i18n/index.js'
import { clip, clipHead, listNames, textWidth, wrap } from './text.js'

export const SIDE = 12 // 左右留白，要放得下骑在边框上的接口
export const HEAD = 28
export const SHADOW = 2.5
export const ICON = 14
export const FONT = { title: 15, name: 13, detail: 12, note: 12.5, meta: 11, remark: 11 }
export const LINE = 17
export const REMARK_LINE = 15
// 从 100% 逐档缩小，80% 和 64% 显示文件名，51% 进入总览。
export const lodOf = (z) => (z >= 0.88 ? 'near' : z >= 0.6 ? 'mid' : 'map')
const HEIGHT = { file: 25, text: 25, symbol: 21, more: 23, section: 28, note: 21 }
const ICON_GAP = 7
const INDENT = 14
const BODY_TOP = 5
const BODY_BOTTOM = 9
const META_RIGHT = SIDE + 3
export const TEXT_X = SIDE + ICON + ICON_GAP
export const previewSpace = ({ preview }, far = false) => (preview ? (far ? 42 : 24) : 0)
const GAP = 24
const GUTTER = 40 // 并排两列之间，两边的接口都放得下
const COLUMN = 18

const detailWidth = (count) => (count <= 12 ? 176 : count <= 24 ? 132 : 96)

function contentWidth(units, compact) {
  const limit = detailWidth(units.length)
  if (!compact) return limit
  const space = ({ contents = [] }) =>
    textWidth(contents.map((item) => item.name).join(', '), FONT.detail) + 16
  return Math.min(limit, Math.max(92, ...units.map(space)))
}

export function measure(block, compact = false) {
  if (block.fold || !block.rows.length) return closed(block)

  const units = block.rows.filter(({ type }) => type === 'file' || type === 'symbol')
  const names = Math.min(210, Math.max(60, ...units.map(nameWidth)))
  const meta = Math.max(0, ...units.map(metaWidth))
  const fixed = TEXT_X + SIDE + names + GAP + meta + 10
  let width = Math.round(Math.max(fixed + contentWidth(units, compact), headWidth(block)))

  const total = block.rows.reduce((sum, row) => sum + heightOf(row), 0)
  let columns = Math.min(4, Math.max(1, Math.round(total / (COLUMN * HEIGHT.file))))
  if (block.width) {
    // 手动拉过宽度：能放几列放几列，再把每列摊匀
    columns = Math.max(1, Math.floor((block.width + GUTTER) / (fixed + 60 + GUTTER)))
    width = Math.max(150, (block.width - (columns - 1) * GUTTER) / columns)
  }
  const whole = columns * width + (columns - 1) * GUTTER
  const noteLines = remark(block.note, whole - SIDE * 2)
  let y = HEAD + (noteLines.length ? noteLines.length * LINE + 11 : BODY_TOP)

  const rows = []
  for (const { head, units } of split(block.rows)) {
    if (head) {
      const spots = { name: SIDE, end: whole - SIDE }
      const heading = measureRow(head, whole, spots)
      rows.push({ ...heading, x: 0, y })
      y += heading.height
    }
    const measured = units.map((row) => {
      const indent = row.depth ? INDENT : 0
      return measureRow(row, width, {
        icon: SIDE + indent,
        name: TEXT_X + indent,
        detail: TEXT_X + names + GAP,
        end: width - META_RIGHT,
      })
    })
    y += flow(measured, columns, (row, column, offset) => {
      const x = column * (width + GUTTER)
      rows.push({ ...row, x, y: y + offset })
    })
  }
  const height = Math.round(y + BODY_BOTTOM) + SHADOW
  return { ...block, width: Math.round(whole), height, noteLines, names: [], rows, hidden: [] }
}

function measureRow(row, width, spots) {
  const lineHeight = heightOf(row)
  const noteLines = row.note ? wrap(row.note, spots.end - spots.name, FONT.remark) : []
  const extra = row.type === 'note' ? noteLines.length - 1 : noteLines.length
  return { ...row, width, spots, lineHeight, noteLines, height: lineHeight + extra * REMARK_LINE }
}

function closed(block) {
  const span = block.fold ? [1, 12, 45].filter((limit) => block.files.length >= limit).length : 0
  const width = block.width ?? Math.max(headWidth(block), block.note || span ? 216 + span * 16 : 140)
  const noteLines = remark(block.note, width - SIDE * 2)
  const names = span
    ? listNames(block.contents, width - TEXT_X - SIDE, FONT.detail, span).map((line) => line.text)
    : []
  const lines = noteLines.length + names.length
  const height = HEAD + SHADOW + (lines ? lines * LINE + 13 : 0)
  return { ...block, width: Math.round(width), height, noteLines, names, rows: [], hidden: block.rows }
}

const STAT_GAP = 10
export const STAT_ICON = 13
function factsOf({ files, size, symbolCount }) {
  if (symbolCount === undefined && !files.length) return []
  const stat = (icon, label, count) => {
    const text = count.toLocaleString()
    return { icon, label, text, width: STAT_ICON + 4 + textWidth(text, FONT.meta) }
  }
  return [
    symbolCount === undefined
      ? stat('files', t('文件数'), files.length)
      : stat('symbol-misc', t('符号数'), symbolCount),
    stat('code', t('源文件总行数'), size),
  ]
}

const factsWidth = (facts) => (facts.length ? facts[0].width + STAT_GAP + facts[1].width : 0)
const titleWidth = (title, size = FONT.title) => textWidth(title, size) * 1.05
const titleGap = (block) => previewSpace(block) || (block.files.length ? 6 : 0)
const titleLeft = (block, far = false) => (block.foldable ? (far ? 34 : 22) : SIDE)
const headWidth = (block) =>
  Math.ceil(
    titleLeft(block) + META_RIGHT + titleWidth(block.title) + titleGap(block) + factsWidth(factsOf(block)),
  )

export function cardHeader(block, level = 'near', interactive = false) {
  const left = interactive ? titleLeft(block, level === 'map') : SIDE
  if (level === 'map') {
    const { title, width, height } = block
    const space = previewSpace(block, true)
    const units = textWidth(title, 1.05)
    const size = Math.min(26, (width - left - SIDE - space) / units, height * 0.42)
    const half = (units * size) / 2
    const center = Math.max(left + half, Math.min(width / 2, width - SIDE - space - half))
    return { title, size, left, x: center, start: center - half, end: center + half }
  }
  const room = block.width - left - META_RIGHT - titleGap(block)
  const size = level === 'mid' ? 19 : FONT.title
  const title = cut(block.title, room / 1.05, size)
  const width = titleWidth(title, size)
  const head = { title, size, left, x: left, start: left, end: left + width }
  if (level === 'mid') return head
  const facts = factsOf(block)
  const space = room - width - factsWidth(facts)
  if (!facts.length || space < 0) return head
  const path = clipHead(block.folder, space - STAT_GAP, FONT.meta)
  let right = block.width - META_RIGHT
  for (const fact of facts.toReversed()) {
    fact.x = right - fact.width
    right = fact.x - STAT_GAP
  }
  const pathX = head.end + STAT_GAP
  return { ...head, facts, path, pathX, end: path ? pathX + textWidth(path, FONT.meta) : head.end }
}

const nameWidth = ({ dir = '', name, depth }) => textWidth(dir + name, FONT.name) + (depth ? INDENT : 0)
const metaWidth = ({ lines }) => (lines ? textWidth(String(lines), FONT.meta) : 0)
const heightOf = ({ type, depth }) => HEIGHT[depth ? 'symbol' : type]

function remark(note, room) {
  const lines = note ? wrap(note, room, FONT.note) : []
  return lines.length > 2 ? [lines[0], cut(lines.slice(1).join(''), room, FONT.note)] : lines
}

// 小节标题和整段说明横跨整张卡片，把行隔成几段
function split(rows) {
  const bands = [{ units: [] }]
  for (const row of rows) {
    if (row.type === 'section' || row.type === 'note') bands.push({ head: row, units: [] })
    else bands.at(-1).units.push(row)
  }
  return bands
}

function flow(rows, columns, place) {
  const goal = rows.reduce((sum, row) => sum + row.height, 0) / columns
  let column = 0
  let used = 0
  let tallest = 0
  for (const row of rows) {
    if (used && column < columns - 1 && !row.depth && used + row.height / 2 > goal) {
      column++
      used = 0
    }
    place(row, column, used)
    used += row.height
    tallest = Math.max(tallest, used)
  }
  return tallest
}

export function wordsOf(row, names = row.contents ?? []) {
  const { dir = '', spots, type } = row
  if (type !== 'file' && type !== 'symbol')
    return { folder: '', name: cut(row.name, spots.end - spots.name, FONT.name), detail: '' }
  const room = spots.detail - spots.name - 8
  const name = clip(row.name, room, FONT.name)
  const folder = clipHead(dir, room - textWidth(name, FONT.name), FONT.name)
  const space = spots.end - spots.detail - (row.lines ? metaWidth(row) + 10 : 0)
  const detail = space > 30 && listNames(names, space, FONT.detail, 1)[0]
  return { folder, name, detail }
}

export function cut(text, room, size) {
  if (textWidth(text, size) <= room) return text
  let end = text.length
  while (end > 1 && textWidth(text.slice(0, end) + '…', size) > room) end--
  return text.slice(0, end) + '…'
}

export const portRadius = (count, height) =>
  height ? (height - 1) / 2 : count > 99 ? 10 : count > 9 ? 9 : 7.5

export const reachOf = (count, height) => (count || height ? portRadius(count, height) + 0.5 : 0)
