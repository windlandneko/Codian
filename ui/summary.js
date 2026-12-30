import { send, listen } from './api.js'
import './style/summary.css'

const compact = matchMedia('(max-height: 171px)')
const measure = document.createElement('canvas').getContext('2d')

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })

function percentage(share) {
  if (share < 0.0005) return '<0.1%'
  if (share >= 0.9995 && share < 1) return '>99.9%'
  return percent.format(share)
}

// 从色段右端引线。标签下方若还有一根线经过，就让后者落到下一行。
function labels(parts, width, expanded) {
  measure.font = getComputedStyle(document.body).font
  const total = parts.reduce((n, part) => n + part.value, 0)
  const items = parts.filter((p) => p.value).map((p) => ({ ...p, share: p.value / total }))
  // 给极小的色段留出引线位置，百分比仍按原值计算。
  const weight = (p) => Math.max(5, width * p.share)
  const sum = items.reduce((n, item) => n + weight(item), 0)
  const placed = []
  let left = 0
  for (const item of items) {
    const right = left + (weight(item) * width) / sum
    const ratio = percentage(item.share)
    const toggle = item === items.at(-1) && expanded !== undefined
    const size = measure.measureText(item.name + ratio).width + (toggle ? 26 : 12)
    const x = Math.round(right) - 1.5
    const tip = Math.max(x, size + 10, (placed.at(-1)?.tip ?? 0) + 4)
    const end = Math.min(tip - 10, (left + tip + size) / 2)
    let row = 0
    for (const other of placed) if (other.tip + 6 > end - size) row = Math.max(row, other.row + 1)
    placed.push({
      ...item,
      toggle,
      size,
      ratio,
      left,
      right,
      x,
      tip,
      end,
      row,
      y: compact.matches ? 17.5 + row * 15 : 22.5 + row * 18,
    })
    left = right
  }
  return placed
}

const root = document.querySelector('#root')
let data,
  expanded = false

function add(parent, tag, text, cls) {
  const element = document.createElement(tag)
  if (cls) element.className = cls
  if (text) element.textContent = text
  parent.append(element)
  return element
}
function svg(parent, tag, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  if (text) node.textContent = text
  parent.append(node)
  return node
}

function chart(parts) {
  const rest = parts.slice(3)
  const more = rest.length > 1
  const visible =
    more && !expanded
      ? [
          ...parts.slice(0, 3),
          {
            name: data.other,
            color: 'var(--soft)',
            value: rest.reduce((sum, p) => sum + p.value, 0),
            title: rest.map((p) => p.title).join('\n'),
          },
        ]
      : parts
  const items = labels(visible, root.clientWidth, more ? expanded : undefined)
  if (!items.length) return
  const box = add(root, more ? 'button' : 'div', null, 'chart')
  box.setAttribute('aria-label', data.chart + ' · ' + items.map((p) => p.name + ' ' + p.ratio).join(', '))
  if (more) {
    box.setAttribute('aria-expanded', expanded)
    box.onclick = () => {
      expanded = !expanded
      render()
      root.querySelector('.chart').focus({ preventScroll: true })
    }
  }
  const image = svg(box, 'svg', { width: '100%', height: Math.max(...items.map((p) => p.y + 10)) })
  for (const { name, color, title, left, right, x, y, end, ratio, tip, toggle, size } of items) {
    const g = svg(image, 'g', { color })
    svg(g, 'title', {}, title ?? name + ' ' + ratio)
    svg(g, 'rect', { x: left, width: right - left - 1, height: 7, rx: 1.5, fill: 'currentColor' })
    svg(g, 'path', {
      d: `M${x} 6 L${tip} 13 V${y - 3} q0 3 -3 3 H${end + 4}`,
      stroke: 'currentColor',
      fill: 'none',
    })
    if (toggle)
      svg(g, 'path', {
        d: 'M-4 -2L0 2L4 -2',
        transform: `translate(${end - size + 5} ${y}) rotate(${expanded ? 180 : 0})`,
        stroke: 'var(--soft)',
        fill: 'none',
      })
    const label = svg(g, 'text', { x: end, y, dy: '.34em', 'text-anchor': 'end', fill: 'var(--soft)' }, name)
    svg(label, 'tspan', { dx: 5, fill: 'var(--text)', 'font-weight': 600 }, ratio)
  }
}

function render() {
  root.replaceChildren()
  if (!data) return
  const heading = add(root, 'div', null, 'subject')
  const h = add(heading, 'h1', data.run ? '' : data.title)
  if (data.run) add(h, 'button', data.title).onclick = () => send('open', data.version)
  if (data.path) add(root, 'p', data.path)
  if (data.note) {
    if (compact.matches && data.parts?.length) h.title = data.note
    else add(root, 'p', data.note, 'note').title = data.note
  }
  if (data.info?.length) add(root, 'p', data.info.join(' · '))
  if (data.totals) {
    const stats = add(root, 'div', null, 'totals')
    for (const [name, value, title] of data.totals) {
      const span = add(stats, 'span')
      span.title = title
      svg(svg(span, 'svg', { width: 14, height: 14 }), 'use', { href: '#' + name })
      span.append(value.toLocaleString())
    }
  }
  if (data.parts?.length) chart(data.parts)
}
compact.addEventListener('change', render)
let width = 0
new ResizeObserver(() => {
  if (width === root.clientWidth) return
  width = root.clientWidth
  render()
}).observe(root)
listen('summary', (value) => {
  data = value
  render()
})
send('ready')
