// 手绘线条：轻微弯曲、端点略有出入。抖动由 id 决定，重绘时不会跳动。
function randomness(seed) {
  let state = 2166136261
  for (const char of seed) state = Math.imul(state ^ char.codePointAt(0), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1
  }
}
const n = (value) => Math.round(value * 10) / 10

function stroke([x1, y1], [x2, y2], random) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const [nx, ny] = [-(y2 - y1) / length, (x2 - x1) / length]
  const bow = Math.min(3, length * 0.012)
  const point = (t, amount) => [n(x1 + (x2 - x1) * t + nx * amount), n(y1 + (y2 - y1) * t + ny * amount)]
  const near = ([x, y]) => [n(x + random() * 0.9), n(y + random() * 0.9)]
  return `M${near([x1, y1])}C${point(0.3, random() * bow)} ${point(0.7, random() * bow)} ${near([x2, y2])}`
}

export function pencilRect({ x, y, width, height }, seed) {
  const random = randomness(seed)
  const corners = [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ]
  return corners.map((corner, i) => stroke(corner, corners[(i + 1) % 4], random)).join('')
}

export function pencilEllipse({ x, y, width, height }, seed) {
  const random = randomness(seed)
  const steps = 10
  const start = -Math.PI / 2 + random() * 0.2
  const points = Array.from({ length: steps + 2 }, (_, i) => {
    const angle = start + (i / steps) * Math.PI * 2
    const loose = 1 + random() * 0.012
    return [
      x + width / 2 + (width / 2) * loose * Math.cos(angle),
      y + height / 2 + (height / 2) * loose * Math.sin(angle),
    ]
  })
  return smooth(points)
}

export function pencilLine(points, seed, arrow) {
  const random = randomness(seed)
  const parts = points.slice(1).map((point, i) => stroke(points[i], point, random))
  if (arrow) parts.push(pencilTip(points.at(-1), points.at(-2), random))
  return parts.join('')
}

function pencilTip(end, before, random = () => 0) {
  const angle = Math.atan2(end[1] - before[1], end[0] - before[0])
  const wing = (turn) => [end[0] - 12 * Math.cos(angle + turn), end[1] - 12 * Math.sin(angle + turn)]
  return stroke(wing(0.42), end, random) + stroke(end, wing(-0.42), random)
}

// 过所有点的平滑曲线（Catmull-Rom 转贝塞尔），画笔和椭圆都用它
export function smooth(points) {
  if (points.length < 3) return `M${points.map((point) => point.map(n)).join('L')}`
  let path = `M${points[0].map(n)}`
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [
      points[i - 1] ?? points[i],
      points[i],
      points[i + 1],
      points[i + 2] ?? points[i + 1],
    ]
    const c1 = [n(b[0] + (c[0] - a[0]) / 6), n(b[1] + (c[1] - a[1]) / 6)]
    const c2 = [n(c[0] - (d[0] - b[0]) / 6), n(c[1] - (d[1] - b[1]) / 6)]
    path += `C${c1} ${c2} ${c.map(n)}`
  }
  return path
}
