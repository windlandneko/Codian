import { aim, onSide, route, touches } from './routes.js'
import { clip, nameLine, textWidth } from './text.js'

export const LABEL = 11.5
const CROWDED = 40 // 带子比这更多时，只给最粗的这些标名字，其余选中再看

// 分析和明细仍各自有向，只有总图共享一条路径。优先保留带手写说明的方向。
function paired(bundles) {
  const byId = new Map(bundles.map((b) => [b.id, b]))
  const result = []
  for (const bundle of bundles) {
    if (!byId.has(bundle.id)) continue
    const back = bundle.mutual && byId.get(bundle.to + '\n' + bundle.from)
    if (!back) result.push(bundle)
    else {
      byId.delete(back.id)
      const reverse = !bundle.link && back.link
      result.push(reverse ? { ...back, back: bundle } : { ...bundle, back })
    }
  }
  return result
}

export function ribbons(blocks, directed, signs = [], settled) {
  const bundles = paired(directed)
  const walls = [...blocks, ...signs]
  const solid = (box) => ({ ...box, x: box.x - 13, width: box.width + 26 })
  // 拖动时只重排端点移动、路径或标签被挡住的线。松手后的新画板完整排一次。
  const fixed = new Map()
  if (settled) {
    const old = [...settled.blocks, ...settled.signs]
    const moved = walls.filter(
      (box, i) =>
        box.x !== old[i].x ||
        box.y !== old[i].y ||
        box.width !== old[i].width ||
        box.height !== old[i].height,
    )
    if (!moved.length) return settled.flows
    const ids = new Set(moved.map((box) => box.id))
    const occupied = moved.map(solid)
    for (const flow of settled.flows) {
      if (ids.has(flow.from) || ids.has(flow.to) || touches(flow, moved)) continue
      if (!flow.space.some((cell) => occupied.some((box) => hit(box, cell)))) fixed.set(flow.id, flow)
    }
  }
  const { list, lines } = paths(
    blocks,
    bundles.filter((bundle) => !fixed.has(bundle.id)),
    walls,
  )
  // 标签也不能盖住骑在边框上的数字
  const obstacles = walls.map(solid)

  const least = bundles.map(({ weight }) => weight).sort((a, b) => b - a)[CROWDED - 1] ?? 0
  const taken = []
  for (const line of lines.values())
    line.cells = new Set(line.dots.flatMap(between).map(([x, y]) => spotOf(x, y)))
  for (const flow of fixed.values()) {
    lines.set(flow.id, flow)
    taken.push(...flow.space)
  }
  const traffic = new Map()
  for (const [id, line] of lines) {
    for (const cell of line.cells) traffic.set(cell, traffic.has(cell) ? null : id)
  }
  const busy = (id) => (x, y) => {
    const owner = traffic.get(spotOf(x, y))
    return owner !== undefined && owner !== id
  }
  const priority = ({ bundle }) => (bundle.link?.item.note ? 2 : bundle.back ? 1 : 0)
  list.sort((a, b) => priority(b) - priority(a) || b.width - a.width)
  for (const { bundle, width, id } of list) {
    const line = lines.get(id)
    const start = taken.length
    const major = Boolean(bundle.back || bundle.link || bundle.weight >= least)
    const words = labelOf(bundle)
    const label =
      words.note || bundle.back
        ? pill(words, line, obstacles, taken)
        : (major && along(words, line, obstacles, taken, width, busy(id))) || hiddenLabel(words, line)
    const back = bundle.back
    const backLabel = back?.link?.item.note && pill(labelOf(back), line, obstacles, taken)
    lines.set(id, {
      ...bundle,
      ...line,
      width,
      label,
      space: taken.slice(start),
      major,
      backLabel,
    })
  }
  return bundles.map((bundle) => lines.get(bundle.id))
}

export function overviewPaths(boxes, links, signs) {
  const { list, lines } = paths(boxes, [...links.values()], [...boxes, ...signs], {
    clearance: 8,
    scale: 2,
  })
  return list.map(({ bundle, id, width, start, end }) => ({
    ...bundle,
    ...lines.get(id),
    width,
    source: start.box,
    target: end.box,
  }))
}

function paths(blocks, bundles, walls, { clearance, scale = 1 } = {}) {
  const boxes = new Map(blocks.map((block) => [block.id, block]))
  const heightOf = (block, id) => {
    if (!id) return
    const row = block.rows.find((row) => row.id === id)
    return row && block.y + row.y + row.lineHeight / 2
  }
  const list = bundles.map((bundle) => {
    const width = scale * Math.min(7, 1.4 + 0.75 * Math.sqrt(bundle.weight))
    const [from, to] = [boxes.get(bundle.from), boxes.get(bundle.to)]
    const wish = { from: heightOf(from, bundle.main?.from), to: heightOf(to, bundle.main?.to) }
    const ends = aim(walls, from, to, wish)
    return { bundle, id: bundle.id, width, head: 11 + width * 1.15, ...ends }
  })
  const ends = list.flatMap((ribbon) => [
    { ribbon, name: 'start', other: ribbon.end.box, ...ribbon.start },
    { ribbon, name: 'end', other: ribbon.start.box, ...ribbon.end },
  ])
  const index = new Map(blocks.map((block, i) => [block, i]))
  for (const group of Map.groupBy(ends, ({ box, side }) => index.get(box) + side).values()) spread(group)
  return { lines: route(walls, list, clearance), list }
}

function spread(group) {
  const { box, side } = group[0]
  const upright = side === 'left' || side === 'right'
  const [low, size] = upright ? [box.y, box.height] : [box.x, box.width]
  const [top, bottom] = [low + 6, low + size - 6]
  const middle = (other, along) =>
    along === upright ? other.y + other.height / 2 : other.x + other.width / 2
  for (const end of group) end.at = upright ? end.y : end.x
  group.sort((a, b) => a.at - b.at || middle(a.other, true) - middle(b.other, true))
  const thick = ({ ribbon }) => ribbon.width
  const needed = group.reduce((sum, end) => sum + thick(end) + 5, -5)
  if (needed > bottom - top)
    group.forEach((end, i) => (end.at = top + ((i + 0.5) / group.length) * (bottom - top)))
  else {
    let cursor = top
    for (const end of group) {
      end.at = Math.max(end.at, cursor + thick(end) / 2)
      cursor = end.at + thick(end) / 2 + 5
    }
    let floor = bottom
    for (const end of group.toReversed()) {
      end.at = Math.min(end.at, floor - thick(end) / 2)
      floor = end.at - thick(end) / 2 - 5
    }
  }
  for (const end of group)
    end.ribbon[end.name] = onSide(box, side, end.at, end.name === 'end' || end.ribbon.bundle.mutual)
}

function labelOf({ targets, link }) {
  const shown = targets.slice(0, 2).map(({ id, name }) => ({ id, name: clip(name, 140, LABEL) }))
  const suffix = (n) => (targets.length > n ? ` +${targets.length - n}` : '')
  const full = nameLine(shown, suffix(shown.length))
  const split = shown.map((item, i) => nameLine([item], i ? full.suffix : ''))
  const choices = shown.length === 1 ? [full] : [full, nameLine(shown.slice(0, 1), suffix(1))]
  return { note: link?.item.note, full, split, choices }
}

function sizeOf(note, lines) {
  const width =
    Math.max(textWidth(note ?? '', LABEL), ...lines.map((line) => textWidth(line.text, LABEL))) + 16
  const height = (lines.length + Number(Boolean(note))) * 14 + 3
  return { width, height, note, lines, angle: 0, lift: 0 }
}

function hiddenLabel({ note, split = [] }, line) {
  const [x, y] = line.at(0.5)
  return { ...sizeOf(note, split), x, y, hidden: true }
}

// 从中点交替往两端找，完整说明优先。极短的线仍可悬停或点选查看。
export function pill(words, line, walls, taken) {
  const { note, full, split, choices } = words
  const variants = []
  if (full) {
    variants.push(sizeOf(note, [full]))
    if (split.length > 1) variants.push(sizeOf(note, split), sizeOf(note, [choices.at(-1)]))
  }
  if (note) {
    variants.push(sizeOf(note, []))
    if (textWidth(note, LABEL) > 64) variants.push(sizeOf(clip(note, 64, LABEL), []))
  }
  variants.push(sizeOf(note ? '…' : '', note ? [] : [nameLine([], '↔')]))
  for (const variant of variants) {
    const { width, height } = variant
    const offsets =
      note && !full
        ? [
            [0, 0],
            [0, -23],
            [0, 23],
            [-width / 2 - 8, 0],
            [width / 2 + 8, 0],
            [-width / 2 - 64, 0],
            [width / 2 + 64, 0],
          ]
        : [[0, 0]]
    for (const [dx, dy] of offsets)
      for (const share of SPOTS) {
        const [a, b] = line.at(share)
        const x = a + dx
        const y = b + dy
        const box = { x: x - width / 2 - 2, y: y - height / 2 - 2, width: width + 4, height: height + 4 }
        if (walls.some((other) => hit(other, box)) || taken.some((other) => hit(other, box))) continue
        taken.push(box)
        return { ...variant, x, y, dx, dy }
      }
  }
  return hiddenLabel(words, line)
}
const SPOT = 10
const spotOf = (x, y) => Math.floor(x / SPOT) + ',' + Math.floor(y / SPOT)
const between = ([x, y], i, dots) => {
  const [px, py] = dots[i - 1] ?? [x, y]
  const count = Math.ceil(Math.hypot(x - px, y - py) / SPOT) || 1
  return Array.from({ length: count }, (_, k) => [
    px + ((x - px) * (k + 1)) / count,
    py + ((y - py) * (k + 1)) / count,
  ])
}
const STEEP = 0.32
const SPOTS = [0.5, ...Array.from({ length: 11 }, (_, i) => [(12 - i) / 25, (13 + i) / 25]).flat()]

function along({ choices }, line, walls, taken, thickness, busy) {
  for (const labelLine of choices) {
    const width = textWidth(labelLine.text, LABEL) + 12
    const half = width / 2 / line.length
    let best = null
    for (let share = half + 0.03; share < 0.97 - half; share += 0.04) {
      const [a, b] = [line.at(share - half), line.at(share + half)]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      const straight = [-0.5, 0, 0.5].every((step) => {
        const [x, y] = line.at(share + half * step)
        return Math.abs((b[0] - a[0]) * (a[1] - y) - (a[0] - x) * (b[1] - a[1])) / length < 2.5
      })
      if (!straight) continue
      let angle = Math.atan2(b[1] - a[1], b[0] - a[0])
      if (Math.abs(angle) > Math.PI / 2 + 0.01) angle -= Math.sign(angle) * Math.PI
      if (Math.abs(angle) > STEEP) continue
      const lift = thickness / 2 + 8
      const middle = line.at(share)
      const x = middle[0] + Math.sin(angle) * lift
      const y = middle[1] - Math.cos(angle) * lift
      const count = Math.ceil(width / 12)
      const cells = Array.from({ length: count + 1 }, (_, i) => {
        const at = (i / count - 0.5) * width
        return { x: x + Math.cos(angle) * at - 6, y: y + Math.sin(angle) * at - 6, width: 12, height: 12 }
      })
      const crowd = cells.filter((cell) => [-3, 6, 15].some((y) => busy(cell.x + 6, cell.y + y))).length
      if (crowd > 2) continue
      const cost = Math.abs(angle) + Math.abs(share - 0.5) + crowd * 0.3
      if (best && cost >= best.cost) continue
      const w = Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * 17 + 4
      const h = Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * 17 + 4
      const box = { x: x - w / 2, y: y - h / 2, width: w, height: h }
      if (walls.some((other) => hit(other, box)) || taken.some((other) => hit(other, box))) continue
      const label = {
        x: middle[0],
        y: middle[1],
        angle: (angle * 180) / Math.PI,
        width,
        height: 17,
        note: '',
        lines: [labelLine],
        lift,
      }
      best = { cost, box, label }
    }
    if (!best) continue
    taken.push(best.box)
    return best.label
  }
  return null
}

const hit = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
