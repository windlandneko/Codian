import { parseDocument, DomUtils } from 'htmlparser2'

const INCLUDE = /\{%-?\s*(?:extends|include|import|from)\s+["']([^"']+)["']/g

// 只抹掉字符、保留换行，拆出来的脚本和样式行号就和原文件一致。
const blank = (text) => text.replace(/[^\n]/g, ' ')

export function markup(source) {
  const text = source.replace(/<!--[\s\S]*?-->/g, blank)
  const dom = parseDocument(text, { withStartIndices: true, withEndIndices: true })
  const part = {
    dom,
    script: '',
    extension: '.js',
    style: '',
    links: [],
    selectors: [],
    tags: new Set(),
  }
  const lineAt = lineCounter(text)
  let template = text
  for (const { name: tag, attribs, firstChild, startIndex } of DomUtils.findAll(() => true, dom.children)) {
    attributes(part, tag, attribs, lineAt(startIndex))
    if ((tag !== 'script' && tag !== 'style') || !firstChild) continue
    const start = firstChild.startIndex
    const end = firstChild.endIndex + 1
    const body = text.slice(start, end)
    template = template.slice(0, start) + blank(body) + template.slice(end)
    if (tag === 'style' && ('scoped' in attribs || 'module' in attribs)) part.scoped = true
    if (tag === 'script') {
      if (
        attribs.type &&
        !['module', 'text/javascript', 'text/babel', 'application/javascript'].includes(attribs.type)
      )
        continue
      if (['ts', 'tsx', 'jsx'].includes(attribs.lang)) part.extension = '.' + attribs.lang
    }
    const previous = part[tag] || blank(text)
    part[tag] = previous.slice(0, start) + body + previous.slice(end)
  }
  for (const match of template.matchAll(INCLUDE))
    part.links.push({ path: match[1], line: lineAt(match.index), type: '加载' })
  part.words = new Set(template.match(/[\w-]+|\$[\w$]+/g))
  return part
}

function attributes(part, tag, attribs, line) {
  part.tags.add(tag)
  const stylesheet =
    tag === 'link' &&
    attribs.rel?.toLowerCase().split(/\s+/).includes('stylesheet') &&
    !('disabled' in attribs)
  for (const [name, value] of Object.entries(attribs)) {
    if (name === 'id') part.selectors.push({ name: '#' + value, line, optional: true })
    else if (name === 'class')
      part.selectors.push(...plainWords(value).map((word) => ({ name: '.' + word, line })))
    else if (name === ':class' || name === 'v-bind:class') {
      for (const [, prefix] of value.matchAll(/`([\w-]+[-_])\$\{/g))
        part.selectors.push({ name: '.' + prefix, partial: true, line })
    } else if (name.startsWith('class:')) part.selectors.push({ name: '.' + name.slice(6), line })
    else if (name === 'src' || name === 'href') {
      const load = (tag === 'script' && name === 'src') || (stylesheet && name === 'href')
      part.links.push({ path: staticPath(value), line, type: load ? '加载' : '路径' })
    }
  }
}

// 去掉 {{ … }} 和 {…} 这类动态部分，只留下写死的类名
const plainWords = (value) =>
  value
    .replace(/\{+[^}]*\}+/g, ' ')
    .split(/\s+/)
    .filter((word) => /^-?[_a-zA-Z][\w-]*$/.test(word))

// {{ url_for('static', filename='app.css') }} 里真正的路径是最后一个引号内的内容
const staticPath = (value) =>
  /\{[{%]/.test(value) ? (value.match(/["']([^"']+\.\w+)["']/)?.[1] ?? '') : value

function lineCounter(text) {
  let line = 1
  let seen = 0
  return (index) => {
    if (index < seen) line = 1 + (seen = 0)
    for (; seen < index; seen++) if (text[seen] === '\n') line++
    return line
  }
}
