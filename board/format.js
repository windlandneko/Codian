import { t } from '../i18n/index.js'
export const BOARD_FOLDER = '.codian'
export const boardFile = (name) => `${BOARD_FOLDER}/${name}.md`
export const COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple']
const SHAPES = ['rect', 'ellipse', 'text', 'arrow', 'line', 'pen']
const FLAGS = ['fold', 'open', 'dashed', 'fill']

export function ruleInput(text) {
  const json = text.replace(/^```rules\s*\n([\s\S]*?)\n\s*```$/, '$1').trim()
  if (/^\s*```/m.test(json)) throw new Error(t('请只粘贴 JSON 或一个完整的 rules 代码块'))
  return json ? { text: json } : undefined
}

export function parse(source) {
  const board = { ...blankBoard(), title: '' }
  let text = source.replace(/\r\n?/g, '\n')
  const front = text.match(/^---\n((?:[\w-]+\s*:.*\n)+)---\n/)
  let skipped = 0
  if (front) {
    board.meta = front[1].trimEnd()
    skipped = front[0].split('\n').length - 1
    text = text.slice(front[0].length)
  }

  const titles = new Set()
  const frames = new Set()
  let titled = false
  let frame = null
  let block = null
  let fence = null
  let rule
  let newline = false
  const append = (line) => {
    const target = block ?? frame ?? board
    target.note += (target.note ? '\n' : '') + line
  }
  function fenced(raw, line, number) {
    const mark = line.match(/^```\s*(\w*)/)
    if (rule) {
      if (line === '```') {
        delete rule.unclosed
        rule.text = rule.text.trim()
        rule = null
      } else rule.text += raw + '\n'
      return
    }
    if (fence === null && line === '```rules' && block) {
      rule = block.rules ??= { line: number, text: '' }
      rule.unclosed = true
      return
    }
    if (mark) {
      const language = fence ?? mark[1]
      fence = fence === null ? language : null
      // 其他代码块连同围栏按原文保留。
      if (language !== 'sketch') append(raw)
      return
    }
    if (fence === 'sketch') {
      const shape = parseShape(line, board.shapes.length)
      if (shape) board.shapes.push(shape)
      return
    }
    append(raw)
  }

  function addHeading(heading) {
    const level = heading[1].length
    const first = level === 1 && !titled
    const { text: title, ...attributes } = attributesOf(
      heading[2],
      first ? ['parent'] : level === 1 ? ['board'] : level === 2 ? ['board', 'id'] : [],
    )
    if (first) {
      titled = true
      board.title = title
      if (attributes.parent) board.parent = attributes.parent
      return
    }
    if (level > 2 && block) return block.items.push({ type: 'section', title })
    const id = distinct(attributes.id ?? title, level === 1 ? frames : titles)
    const made = { ...attributes, id, title, note: '' }
    if (newline && (board.blocks.length || board.frames.length)) made.newline = true
    newline = false
    if (level === 1) {
      block = null
      return board.frames.push((frame = made))
    }
    block = { ...made, items: [] }
    if (frame) block.frame = frame.id
    return board.blocks.push(block)
  }

  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    const number = index + 1 + skipped
    if (rule || fence !== null || line.startsWith('```')) return fenced(raw, line, number)
    if (/^([-*_])\1{2,}$/.test(line)) return (newline = true)
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) return addHeading(heading)
    const item = line.match(/^[-*+]\s+(.+)$/)
    if (!item) return line && append(line.replace(/^>\s?/, ''))
    const parsed = { ...parseItem(item[1]), line: number }
    if (block) block.items.push(parsed)
    else if (parsed.type === 'link') board.links.push(parsed)
    else append(raw)
  })
  return board
}

export const blankBoard = (title = '') => ({
  meta: '',
  title,
  note: '',
  links: [],
  frames: [],
  blocks: [],
  shapes: [],
})

function distinct(title, taken) {
  let id = title
  for (let i = 2; taken.has(id); i++) id = `${title}·${i}`
  taken.add(id)
  return id
}

function parseItem(source) {
  const { text, ...attributes } = attributesOf(source)
  const dash = text.match(/^(.*?)\s+(?:—+|–|--)\s+(.*)$/s)
  let [head, note] = dash ? [dash[1], dash[2]] : [text, '']
  const arrow = head.match(/^(.*?)\s*(?:-+>|→|=>)\s*(.+)$/)
  if (arrow) {
    const [, to, label] = arrow[2].match(/^(.+?)(?:\s*[:：]\s*(.*))?$/)
    return { type: 'link', from: unquote(arrow[1]), to: unquote(to), note: label ?? note, ...attributes }
  }
  const colon = !note && head.match(/^(`[^`]+`|[^\s:：]*[./*#][^\s:：]*)\s*[:：]\s*(.+)$/)
  if (colon) [head, note] = [colon[1], colon[2]]
  return { type: 'entry', pattern: unquote(head), note, ...attributes }
}

const unquote = (text) => text.trim().replace(/^`(.+)`$/, '$1')

// 行尾的 {blue @120,40 w260 fold}。有一个词不认识，就当它是正文的一部分。
function attributesOf(line, keys) {
  const match = line.match(/^(.*?)\s*\{((?:[^{}"]|"(?:\\.|[^"\\])*")+)\}$/)
  const tokens = match?.[2].match(/(?:[^\s"]|"(?:\\.|[^"\\])*")+/g)
  const attributes = tokens?.map((token) => readToken(token, keys))
  return attributes?.every(Boolean) ? Object.assign({ text: match[1] }, ...attributes) : { text: line }
}

function readToken(token, keys) {
  const link = keys?.find((key) => token.startsWith(key + '="'))
  if (link) {
    try {
      const name = JSON.parse(token.slice(link.length + 1))
      if (name.trim()) return { [link]: name }
    } catch {
      // 引号或转义不完整，保留原文。
    }
    return
  }
  if (COLORS.includes(token)) return { color: token }
  if (FLAGS.includes(token)) return { [token]: true }
  const point = token.match(/^@(-?\d+),(-?\d+)$/)
  if (point) return { at: [+point[1], +point[2]] }
  const padding = token.match(/^pad=(\d+),(\d+),(\d+),(\d+)$/)
  if (padding) return { padding: padding.slice(1).map(Number) }
  const width = token.match(/^w(\d+)$/)
  if (width) return { width: +width[1] }
}

function parseShape(line, index) {
  const [type, ...tokens] = line.match(/"(?:\\.|[^"\\])*"|\S+/g) ?? []
  if (!SHAPES.includes(type)) return
  const shape = { type, id: `s${index + 1}`, points: [], text: '' }
  for (const token of tokens) {
    const pair = token.match(/^(-?[\d.]+)([,x])(-?[\d.]+)$/)
    if (pair?.[2] === ',') shape.points.push([+pair[1], +pair[3]])
    else if (pair) shape.size = [+pair[1], +pair[3]]
    else if (token.startsWith('"')) shape.text = JSON.parse(token)
    else if (token.startsWith('#')) shape.id = token.slice(1)
    else if (/^\d+px$/.test(token)) shape.font = parseInt(token)
    else Object.assign(shape, readToken(token))
  }
  return shape.points.length ? shape : undefined
}

export function format(board) {
  const out = []
  if (board.meta) out.push('---', board.meta, '---', '')
  out.push(`# ${board.title || t('未命名')}` + formatAttributes({ parent: board.parent }), '')
  if (board.note) out.push(board.note, '')
  if (board.links.length) out.push(...board.links.map(formatItem), '')
  const known = new Set(board.frames.map(({ id }) => id))
  const heading = (level, box) => {
    if (box.newline) out.push('---', '')
    const id = level === '##' && box.id !== box.title ? box.id : undefined
    out.push(level + ' ' + box.title + formatAttributes(box, id))
    if (box.note) out.push(box.note)
  }
  const write = (block) => {
    heading('##', block)
    if (block.rules) out.push('```rules', block.rules.text, '```')
    for (const item of block.items) {
      if (item.type === 'section') out.push('', '### ' + item.title)
      else out.push(formatItem(item))
    }
    out.push('')
  }
  board.blocks.filter(({ frame }) => !known.has(frame)).forEach(write)
  for (const frame of board.frames) {
    const own = board.blocks.filter((block) => block.frame === frame.id)
    if (!own.length && !frame.board) continue
    heading('#', frame)
    out.push('')
    own.forEach(write)
  }
  if (board.shapes.length) out.push('```sketch', ...board.shapes.map(formatShape), '```', '')
  return out.join('\n')
}

function formatItem(item) {
  const note = item.note?.replace(/\s*\n\s*/g, ' ')
  if (item.type === 'link')
    return `- ${item.from ? item.from + ' ' : ''}-> ${item.to}${note ? ' : ' + note : ''}${formatAttributes(item)}`
  return `- ${item.pattern}${note ? ' — ' + note : ''}${formatAttributes(item)}`
}

function formatAttributes({ color, at, width, padding, board, parent, ...flags }, id) {
  const tokens = [
    id && 'id=' + JSON.stringify(id),
    color,
    at && '@' + at.map(Math.round),
    width && 'w' + Math.round(width),
    padding?.some(Boolean) && 'pad=' + padding.join(','),
    ...FLAGS.filter((flag) => flags[flag]),
    board && 'board=' + JSON.stringify(board),
    parent && 'parent=' + JSON.stringify(parent),
  ].filter(Boolean)
  return tokens.length ? ` {${tokens.join(' ')}}` : ''
}

function formatShape(shape) {
  return [
    shape.type,
    '#' + shape.id,
    ...shape.points.map((point) => point.map(Math.round).join(',')),
    shape.size && shape.size.map(Math.round).join('x'),
    shape.font && shape.font + 'px',
    shape.color,
    ...FLAGS.filter((flag) => shape[flag]),
    shape.text && JSON.stringify(shape.text),
  ]
    .filter(Boolean)
    .join(' ')
}
