import { t } from '../i18n/index.js'
// 浏览器与导出共用鸿蒙黑体 Medium 的 ASCII 字宽，单位为字号的 1%。
const LATIN = (
  '27 25 38 66 58 80 72 20 36 36 44 58 25 49 24 40 58 58 58 58 58 58 58 58 58 58 27 28 58 58 58 45 98 ' +
  '68 66 66 72 60 57 71 76 28 48 70 57 87 75 77 61 77 66 58 58 74 68 98 68 64 58 36 40 36 49 44 32 ' +
  '55 61 50 61 55 36 61 59 25 25 54 25 86 59 59 61 61 39 46 39 59 53 79 51 54 48 38 20 38 58'
)
  .split(' ')
  .map(Number)
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/
const CLOSING = /^[，。、；：？！）】》」』”’…,.;:?!)\]}]/
const OPENING = /[（【《「『“‘([{]$/

export function textWidth(text, size) {
  let units = 0
  for (const char of text) units += LATIN[char.codePointAt(0) - 32] ?? (WIDE.test(char) ? 100 : 60)
  return (units * size) / 100
}

export function wrap(text, width, size) {
  const lines = []
  for (const paragraph of text.split('\n')) {
    const first = lines.length
    let line = ''
    for (const piece of paragraph.match(/[\w@#$%&*+=/\\<>~^.:-]+|\s+|./gu) ?? []) {
      const over = textWidth(line + piece.trimEnd(), size) > width
      if (over && line && !CLOSING.test(piece)) {
        const held = line.match(OPENING)?.[0] ?? ''
        lines.push(line.slice(0, line.length - held.length).trimEnd())
        line = held + piece.trimStart()
      } else line += piece
      while (
        textWidth(line, size) > width &&
        line.length > 1 &&
        !/\s/.test(line.trim()) &&
        !WIDE.test(line)
      ) {
        let cut = line.length - 1
        while (cut > 1 && textWidth(line.slice(0, cut), size) > width) cut--
        lines.push(line.slice(0, cut))
        line = line.slice(cut)
      }
    }
    lines.push(line.trimEnd())
    // 最后一行只剩一个字时，从上一行匀一个下来
    const [above, last] = lines.slice(-2)
    const lonely = lines.length - first > 1 && WIDE.test(last[0]) && last.replace(CLOSING, '').length < 2
    if (lonely && WIDE.test(above.at(-1))) lines.splice(-2, 2, above.slice(0, -1), above.at(-1) + last)
  }
  return lines
}

export function clip(text, width, size) {
  if (textWidth(text, size) <= width) return text
  for (let keep = text.length - 1; keep > 4; keep--) {
    const head = Math.ceil(keep * 0.55)
    const short = text.slice(0, head) + '…' + text.slice(text.length - (keep - head))
    if (textWidth(short, size) <= width) return short
  }
  return text.slice(0, 3) + '…'
}

export function clipHead(path, width, size) {
  if (textWidth(path, size) <= width) return path
  for (let from = 1; from < path.length - 3; from++)
    if (textWidth('…' + path.slice(from), size) <= width) return '…' + path.slice(from)
  return ''
}

export function nameLine(items, suffix = '') {
  return { items, suffix, text: items.map((item) => item.name).join(', ') + suffix }
}

export function listNames(items, width, size, count) {
  const lines = []
  let row = []
  const tail = t(' 等 {{total}} 个', { total: items.length })
  const more = textWidth(tail, size) + size * 4 <= width ? tail : ''
  for (const [i, item] of items.entries()) {
    const last = lines.length === count - 1
    const next = nameLine([...row, item], last && i + 1 < items.length ? more : '')
    if (textWidth(next.text, size) <= width) row.push(item)
    else if (last && row.length) return [...lines, nameLine(row, more)]
    else {
      if (row.length) lines.push(nameLine(row, ','))
      // 换到最后一行时先给数量留位置，再截断长名称。
      const suffix = lines.length === count - 1 && i + 1 < items.length ? more : ''
      const name = clip(item.name, width - textWidth(suffix, size), size)
      row = [{ ...item, name }]
      if (suffix && name !== item.name) return [...lines, nameLine(row, suffix)]
    }
  }
  if (row.length) lines.push(nameLine(row))
  return lines
}
