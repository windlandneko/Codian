const DISTANCE = 0.022 // OKLab 距离小于这个值，并排放着也看不出差别
const SAME_HUE = Math.cos(Math.PI / 9)

// 先按用途分开，避免共用色把两组串起来。重叠时优先保留证据更完整的一组。
export function similarColors(colors) {
  const candidates = [...Map.groupBy(colors, (use) => use.scope).values()].flatMap(palettes)
  const shown = new Set()
  const groups = []
  for (const palette of candidates.sort((a, b) => b.length - a.length)) {
    const fresh = palette.filter(({ text }) => !shown.has(text))
    if (fresh.length < 3) continue
    groups.push(fresh)
    for (const { text } of fresh) shown.add(text)
  }
  return groups
}

function palettes(colors) {
  const full = (text) => (text.length < 6 ? text.replace(/[^#]/g, '$&$&') : text).toLowerCase()
  const all = [...Map.groupBy(colors, ({ text }) => full(text))]
    .map(([text, uses]) => ({ text, lab: oklab(text), files: uses.map(({ file }) => file) }))
    .filter(({ lab }) => lab)
  const groups = []
  for (const color of all) {
    const home = groups.find((group) => group.every((other) => near(color, other)))
    if (home) home.push(color)
    else groups.push([color])
  }
  return groups.filter((group) => group.length > 2)
}

function near({ lab: a }, { lab: b }) {
  const [ha, hb] = [hue(a), hue(b)]
  // 色相明显不同的浅色是有意区分的，例如浅红和浅橙，不算
  if (ha !== null && hb !== null && Math.cos(ha - hb) < SAME_HUE) return false
  return Math.hypot(...a.map((value, i) => value - b[i])) < DISTANCE
}
const hue = ([, a, b]) => (Math.hypot(a, b) > 0.008 ? Math.atan2(b, a) : null)

function oklab(text) {
  const hex = text.slice(1)
  if (hex.length === 8 && hex.slice(6) !== 'ff') return null
  const [r, g, b] = [0, 2, 4].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
