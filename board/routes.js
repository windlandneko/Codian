import { AvoidLib } from 'libavoid-js'

// 避让算法是 WebAssembly，引用这个模块的地方都会等它加载完
if (!AvoidLib.avoidLib) await AvoidLib.load()

const CLEARANCE = 18
const LANE = 18
const ROUNDNESS = [
  [110, 16],
  [70, 16],
  [44, 10],
  [26, 5],
  [14, 0],
]
const NORMAL = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }

export function connect(blocks, wires, signs = []) {
  const lines = new Map()
  const across = []
  const walls = [...blocks, ...signs]
  for (const wire of wires) {
    const { id, from, to, head = 0 } = wire
    if (!from || !to || from === to) continue
    if (from.port && to.port && from.block === to.block) lines.set(id, within(wire))
    else across.push({ id, head, bundle: wire.bundle, ...aim(walls, from, to) })
  }
  for (const [id, line] of route(walls, across)) lines.set(id, line)
  return lines
}

export function route(walls, wires, clearance = CLEARANCE) {
  const lines = new Map()
  const blocked = []
  for (const wire of wires) {
    const { id, start: origin, end } = wire
    const mutual = wire.bundle?.mutual
    // 两端迎面相接时，留一段线身，箭头不能长过卡片间的空隙。
    const [nx, ny] = NORMAL[origin.side]
    const span = nx * (end.x - origin.x) + ny * (end.y - origin.y)
    const opposite = nx * NORMAL[end.side][0] + ny * NORMAL[end.side][1] < 0
    const head = Math.min(wire.head ?? 0, opposite && span > 0 ? span * (mutual ? 0.42 : 0.8) : Infinity)
    const start = mutual ? { ...origin, x: origin.x + nx * head, y: origin.y + ny * head, origin } : origin
    const line = finish(start, [bend(backed(start, 0), start.side, backed(end, head), end.side)], end, head)
    if (touches(line, walls, [start.box, end.box])) blocked.push({ id, start, end, head })
    else lines.set(id, line)
  }
  for (const [id, line] of detours(walls, blocked, clearance)) lines.set(id, line)
  return lines
}

// wish 是从侧面进出时希望停在的高度。
export function aim(walls, from, to, wish = {}) {
  const [a, b] = [from.block ?? from, to.block ?? to]
  let first
  for (const [out, into] of sidesOf(a, b)) {
    if (from.port && out !== 'right' && !(from.flexible && out === 'left' && from.x <= a.x + 1)) continue
    if (
      to.port &&
      into !== 'left' &&
      !(to.flexible && into === 'right' && to.x + to.width >= b.x + b.width - 1)
    )
      continue
    const port = (row, side, other) => (side === 'left' ? enter(row, other) : leave(row, other))
    const start = from.port ? port(from, out, to) : towards(a, out, b, wish.from)
    const end = to.port ? port(to, into, from) : towards(b, into, a, wish.to, true)
    first ??= { start, end }
    const line = trail([backed(start, 0), bend(backed(start, 0), out, backed(end, 0), into)], end, 0)
    if (!touches(line, walls, [a, b])) return { start, end }
  }
  return first
}

function sidesOf(a, b) {
  const across =
    b.x - a.x - a.width > 24 ? ['right', 'left'] : a.x - b.x - b.width > 24 ? ['left', 'right'] : null
  const down =
    b.y - a.y - a.height > 24 ? ['bottom', 'top'] : a.y - b.y - b.height > 24 ? ['top', 'bottom'] : null
  const corners =
    across && down
      ? [
          [across[0], down[1]],
          [down[0], across[1]],
        ]
      : []
  return [across, down, ...corners, ['right', 'right'], ['left', 'left'], ['right', 'left']].filter(Boolean)
}

const between = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high))

const PORT = 10

// 起点贴着边框，从数字底下伸出来；终点停在数字外面，箭头才看得见
export function onSide(box, side, at, ending) {
  if (side === 'top') return { box, side, x: at, y: box.y }
  if (side === 'bottom') return { box, side, x: at, y: box.y + box.height }
  const gap = ending && box.rows?.length ? PORT : 0
  return { box, side, gap, x: side === 'left' ? box.x - gap : box.x + box.width + gap, y: at }
}

function towards(box, side, other, wish, ending) {
  const upright = side === 'left' || side === 'right'
  const [low, size] = upright ? [box.y, box.height] : [box.x, box.width]
  const middle = upright ? (wish ?? other.y + other.height / 2) : other.x + other.width / 2
  const edge = Math.min(size / 2, 14)
  return onSide(box, side, between(middle, low + edge, low + size - edge), ending)
}

// 行在卡片边缘时直接从端口进出。里面还隔着别的列，就先沿着两行之间的缝走到边上。
function leave(row, to) {
  const { block } = row
  const [edge, right] = [row.x + row.width, block.x + block.width]
  const start = { box: block, side: 'right', gap: row.out, x: right + row.out, y: row.port }
  if (edge >= right - 1) return start
  const lane = to.y > row.y ? row.y + row.height : row.y
  const lead = [
    [edge + row.out, row.port],
    [edge + row.out + 6, row.port],
    [edge + row.out + 6, lane],
  ]
  return { ...start, y: lane, lead }
}
function enter(row, from) {
  const { block } = row
  const end = { box: block, side: 'left', gap: row.into, x: block.x - row.into, y: row.port }
  if (row.x <= block.x + 1) return end
  const lane = from.y > row.y ? row.y + row.height : row.y
  const lead = [
    [row.x - row.into - 6, lane],
    [row.x - row.into - 6, row.port],
    [row.x - row.into, row.port],
  ]
  return { ...end, y: lane, lead }
}

function within({ from, to, head = 0, margin = 14 }) {
  // 同列就沿选中行的一侧回弯，反向的一端仍对准对应行的圆心。
  if ((from.flexible || to.flexible) && from.x === to.x && from.width === to.width) {
    const side = from.flexible ? 'left' : 'right'
    const edge = (row) => (side === 'left' ? row.x - row.into : row.x + row.width + row.out)
    const start = [edge(from), from.port]
    const goal = { side, gap: to[side === 'left' ? 'into' : 'out'], x: edge(to), y: to.port }
    return trail([start, bend(start, side, backed(goal, head), side)], goal, head, {
      side,
      gap: from[side === 'left' ? 'into' : 'out'],
    })
  }
  const start = [from.x + from.width + from.out, from.port]
  const goal = { side: 'left', gap: to.into, x: to.x - to.into, y: to.port }
  const end = backed(goal, head)
  if (end[0] > start[0])
    return trail([start, bend(start, 'right', end, 'left')], goal, head, { side: 'right', gap: from.out })
  const lane = from.port < to.port ? to.y : to.y + to.height
  const [right, left] = [start[0] + margin, end[0] - margin]
  const points = [start, [right, start[1]], [right, lane], [left, lane], [left, end[1]], end]
  return trail(rounded(points, 26), goal, head, { side: 'right', gap: from.out })
}

const backed = ({ x, y, side }, head) => [x + NORMAL[side][0] * head, y + NORMAL[side][1] * head]

function finish(start, parts, end, head) {
  const before = start.lead ? rounded([...start.lead, [start.x, start.y]], 8) : [[start.x, start.y]]
  if (!end.lead) return trail([...before, ...parts], end, head, start)
  const [x, y] = end.lead.at(-1)
  const turn = x - head - 6
  const points = [backed(end, head), [turn, end.y], [turn, y], [x - head, y]]
  return trail(
    [...before, ...parts, ...rounded(points, 8).slice(1)],
    { side: 'left', gap: end.gap, x, y },
    head,
    start,
  )
}

export function bend(from, out, to, into) {
  const [ax, ay] = NORMAL[out]
  const [bx, by] = NORMAL[into]
  const [dx, dy] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])]
  // 控制点沿端口法线放置。相向时不越过中点，同侧回弯按两端沿边的距离展开。
  const same = Math.min(120, 18 + (ax ? dy : dx) * 0.32)
  const reach = (across) => (out === into ? same : Math.min(240, (across ? dx : dy) * 0.48))
  const [r1, r2] = [reach(ax), reach(bx)]
  return [[from[0] + ax * r1, from[1] + ay * r1], [to[0] + bx * r2, to[1] + by * r2], to]
}

// 直接过不去的，找一条绕开所有障碍的折线，再把拐角磨圆。
// 两张卡片间的连线共用主干，两端各自连接。接不上的再单独找路。
function detours(walls, blocked, clearance, round = 1) {
  if (!blocked.length) return []
  const numbers = new Map(blocked.flatMap(({ start, end }) => [start.box, end.box]).map((box, i) => [box, i]))
  const teams = Map.groupBy(blocked, ({ start, end }) =>
    [numbers.get(start.box), start.side, numbers.get(end.box), end.side].join(),
  )
  const groups = [...teams.values()]
  const leads = groups.map(([lead]) => lead)
  const found = []
  const rest = []
  search(walls, leads, clearance).forEach((trunk, i) => {
    for (const wire of groups[i]) {
      const line = smoothest(walls, wire, trunk)
      const fits = wire === leads[i] || round > 3 || !touches(line, walls, [wire.start.box, wire.end.box])
      if (fits) found.push([wire.id, line])
      else rest.push(wire)
    }
  })
  return [...found, ...detours(walls, rest, clearance, round + 1)]
}

function follow(trunk, { start, end, head }, room) {
  const points = trunk.map((point) => [...point])
  const [first, last] = [[start.x, start.y], backed(end, head)]
  if (points.length > 2) {
    align(points[1], points[2], first, start.side, start.origin ? room : 0)
    align(points.at(-2), points.at(-3), last, end.side, head ? room : 0)
  }
  return [first, ...points.slice(1, -1), last]
}

// 避障给出的是到卡片边界的折线。端口和箭头占掉末段以后，转弯仍须留在箭尾外侧。
function align(corner, next, anchor, side, room) {
  const normal = NORMAL[side]
  const axis = normal[0] ? 0 : 1
  corner[1 - axis] = anchor[1 - axis]
  if (!room || corner[axis] !== next[axis]) return
  const distance = normal[axis] * (corner[axis] - anchor[axis])
  if (distance < room) corner[axis] = next[axis] = anchor[axis] + normal[axis] * room
}

function smoothest(walls, wire, trunk) {
  const { start, end, head } = wire
  let line
  // 窄巷里优先避障，逐步让出箭尾的留白。
  for (const [radius, room] of ROUNDNESS) {
    const points = follow(trunk, wire, room)
    line = finish(start, rounded(points, radius).slice(1), end, head)
    if (!touches(line, walls, [start.box, end.box])) break
  }
  return line
}

function search(walls, wires, clearance) {
  const Avoid = AvoidLib.getInstance()
  const { RoutingParameter: P, RoutingOption: O, ConnDirFlag: D } = Avoid
  const directions = { left: D.ConnDirLeft, right: D.ConnDirRight, top: D.ConnDirUp, bottom: D.ConnDirDown }
  const router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting)
  router.setRoutingParameter(P.shapeBufferDistance, clearance)
  router.setRoutingParameter(P.idealNudgingDistance, LANE)
  router.setRoutingParameter(P.segmentPenalty, 70)
  router.setRoutingOption(O.nudgeOrthogonalSegmentsConnectedToShapes, false)
  router.setRoutingOption(O.nudgeSharedPathsWithCommonEndPoint, true)
  // 密集连线下，合并预处理耗时过高。
  router.setRoutingOption(O.performUnifyingNudgingPreprocessingStep, false)

  const boxes = [...new Set([...walls, ...wires.flatMap(({ start, end }) => [start.box, end.box])])]
  const shapes = new Map(
    boxes.map((box) => {
      const { x, y, width, height } = box
      return [box, { ref: router.addShape({ x, y, width, height }), pins: new Map() }]
    }),
  )
  // 同一位置只能有一个接入点，重合的接入点会让整张图都解不出来
  function pin({ box, side, x, y }) {
    const { ref, pins } = shapes.get(box)
    const [px, py] = {
      left: [0, Math.round(y - box.y)],
      right: [box.width, Math.round(y - box.y)],
      top: [Math.round(x - box.x), 0],
      bottom: [Math.round(x - box.x), box.height],
    }[side]
    const key = px + ',' + py
    if (!pins.has(key)) {
      const classId = pins.size + 1
      pins.set(key, classId)
      const made = ref.addPin({ classId, x: px, y: py, proportional: false, directions: directions[side] })
      made.setExclusive(false)
    }
    return { shape: ref, pin: pins.get(key) }
  }
  const lines = wires.map(({ start, end }) => router.addConnector(pin(start), pin(end)))
  router.processTransaction()
  const found = lines.map((line) => line.displayRoute().map(({ x, y }) => [x, y]))
  router.delete()
  return found
}

// 把折线的每个拐角磨圆。两边各自能弯多少弯多少，相邻两个拐角平分中间那段，短线段上自然连成 S 形。
function rounded(points, radius) {
  const parts = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = [points[i - 1], points[i], points[i + 1]]
    const length = (point) => Math.hypot(corner[0] - point[0], corner[1] - point[1]) || 1
    const toward = (point, share) => [0, 1].map((k) => corner[k] + (point[k] - corner[k]) * share)
    const a = Math.min(radius, length(before) * (i === 1 ? 1 : 0.5))
    const b = Math.min(radius, length(after) * (i === points.length - 2 ? 0.65 : 0.5))
    // 限制两臂的比例，窄巷转弯时不把短边挤成尖钩。控制点按四分之一圆放置。
    const enter = toward(before, Math.min(a, 2 * b) / length(before))
    const leave = toward(after, Math.min(b, 2 * a) / length(after))
    parts.push(enter, [toward(enter, 0.447715), toward(leave, 0.447715), leave])
  }
  return [...parts, points.at(-1)]
}

// parts 里的点是直线的终点，三个点一组的是曲线。返回路径、箭头，和按长度取点的函数。
function trail(parts, end, head, { side, gap, origin } = {}) {
  let at = parts[0]
  let path = `M${at.map(round)}`
  const dots = [at]
  for (const part of parts.slice(1)) {
    const straight = !Array.isArray(part[0])
    const [c1, c2, to] = straight ? [null, null, part] : part
    path += straight ? `L${to.map(round)}` : `C${part.map((point) => point.map(round)).join(' ')}`
    const count = Math.max(straight ? 2 : 16, Math.ceil(Math.hypot(to[0] - at[0], to[1] - at[1]) / 14))
    for (let i = 1; i <= count; i++) {
      const [t, u, p] = [i / count, 1 - i / count, at]
      dots.push(
        [0, 1].map((k) =>
          straight
            ? p[k] * u + to[k] * t
            : u ** 3 * p[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * to[k],
        ),
      )
    }
    at = to
  }
  const lengths = [0]
  let [left, top] = dots[0]
  let [right, bottom] = dots[0]
  for (let i = 1; i < dots.length; i++) {
    const [x, y] = dots[i]
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    lengths.push(lengths[i - 1] + Math.hypot(x - dots[i - 1][0], y - dots[i - 1][1]))
  }
  return {
    bounds: { left, right, top, bottom },
    path,
    start: { side, gap, x: origin?.x ?? parts[0][0], y: origin?.y ?? parts[0][1] },
    dots,
    length: lengths.at(-1),
    end,
    head,
    at(share) {
      const goal = share * lengths.at(-1)
      const i = Math.max(
        1,
        lengths.findIndex((length) => length >= goal),
      )
      const step = (goal - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)
      return [0, 1].map((k) => dots[i - 1][k] + (dots[i][k] - dots[i - 1][k]) * step)
    },
  }
}

// 看不见数字圈时，把线两头补到卡片边框上，箭头也跟着移过去
export function extend({ dots, start, end, head }) {
  const along = ([x, y], side, by) => [x + NORMAL[side][0] * by, y + NORMAL[side][1] * by].map(round)
  const tail = [end.x, end.y]
  const parts = []
  if (start.gap) parts.push(`M${dots[0].map(round)}L${along(dots[0], start.side, -start.gap)}`)
  if (end.gap) parts.push(`M${along(tail, end.side, head)}L${along(tail, end.side, head - end.gap)}`)
  const [x, y] = along(tail, end.side, -(end.gap ?? 0))
  const [sx, sy] = along([start.x, start.y], start.side, -(start.gap ?? 0))
  return {
    path: parts.join(''),
    start: { x: sx, y: sy, side: start.side },
    end: { x, y, side: end.side },
    head,
  }
}

export function tip({ start, end, head }, half, reverse = false) {
  const { x, y, side } = reverse ? start : end
  const [nx, ny] = NORMAL[side]
  const [bx, by] = [x + nx * head, y + ny * head]
  return `${round(x)},${round(y)} ${round(bx - ny * half)},${round(by + nx * half)} ${round(bx + ny * half)},${round(by - nx * half)}`
}

const round = (value) => Math.round(value * 10) / 10

// 距离其他卡片不到几个像素就算碰到，连线两端的卡片只要不穿进去
export function touches({ dots, bounds }, walls, ends = []) {
  return walls.some((box) => {
    const gap = ends.includes(box) ? -2 : 6
    const left = box.x - gap
    const right = box.x + box.width + gap
    const top = box.y - gap
    const bottom = box.y + box.height + gap
    if (bounds.right <= left || bounds.left >= right || bounds.bottom <= top || bounds.top >= bottom)
      return false
    return dots.some(([x, y]) => x > left && x < right && y > top && y < bottom)
  })
}
