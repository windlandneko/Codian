// 每个颜色都是 [浅色模式, 深色模式]。由 OKLCH 算出：同一级明度一致，只换色相。
const BASE = {
  page: ['#eceef2', '#131518'],
  panel: ['#f7f8fa', '#1a1c1f'],
  card: ['#ffffff', '#282a2e'],
  rule: ['#dde0e4', '#383b40'],
  hover: ['#e6e9ee', '#2a2e33'],
  text: ['#1b2026', '#e2e5e8'],
  soft: ['#525963', '#a0a5ac'],
  faint: ['#666d78', '#8a9098'],
  out: ['#0e66c8', '#4f8de4'],
  into: ['#a8329b', '#c868b8'],
  bad: ['#c92324', '#ea5f52'],
  chosen: ['#08806a', '#38b89a'],
  dim: [0.42, 0.36],
  zone: [0.5, 0.5],
}
// 依次是卡片底色、强调底色、边框、卡片间的依赖带、文字
const STEPS = ['fill', 'bar', 'line', 'flow', 'ink']
const PAINTS = {
  gray: ['#eff1f3 #dbdee3 #cfd3d9 #abb2bb #282e37', '#1d1f23 #32363b #3c4045 #636972 #dbdee3'],
  red: ['#feedeb #fed4d0 #f3b8b2 #e98c84 #7d2b29', '#2d1b1a #4d2c29 #5f3936 #a75c56 #ffbfb8'],
  orange: ['#fdeee4 #fcd7c0 #eebe9e #e19560 #733801', '#2b1d13 #4b2f1d #5c3d27 #a16336 #f8c5a2'],
  yellow: ['#f6f1e2 #ecdfb9 #d9c895 #c3a74c #5b4802', '#252010 #403616 #504420 #8a7223 #e2d099'],
  green: ['#e8f5e9 #c9eacd #abd6b0 #74bd80 #075a22', '#172419 #243e28 #304d34 #488452 #b0dfb6'],
  cyan: ['#e2f6f8 #b8eaf0 #92d7df #31becc #03555c', '#0f2427 #0e3e43 #194d53 #09848f #95e0e8'],
  blue: ['#e9f2fe #cce2ff #abcbf7 #78acf1 #194a87', '#18212e #253850 #314662 #4c76ae #b4d4fe'],
  purple: ['#f4eefd #e7d8fc #d3beee #ba96e3 #59377b', '#231d2b #3d304b #4c3d5d #8265a3 #dcc5f9'],
}

const pick = (table, mode, read = (value) => value) =>
  Object.fromEntries(Object.entries(table).map(([name, pair]) => [name, read(pair[mode])]))
const steps = (text) => Object.fromEntries(text.split(' ').map((value, i) => [STEPS[i], value]))

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mix = (from, to, share) =>
  '#' +
  channels(from)
    .map((value, i) => Math.round(value + (channels(to)[i] - value) * share))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
const luminance = (hex) =>
  channels(hex)
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

function readable({ flow, bar, ink, fill }, card) {
  const grounds = [bar, card, fill]
  const reach = (wanted) => {
    for (let share = 0.3; share < 1; share += 0.02) {
      const color = mix(grounds[0], ink, share)
      if (grounds.every((ground) => contrast(color, ground) >= wanted)) return color
    }
    return ink
  }
  // deep 是胶囊和高亮线的颜色：浅色模式下线太淡，往同色相的深色调，调到能清楚地写白字为止
  let deep = flow
  if (luminance(ink) < luminance(flow))
    for (let share = 0; contrast('#ffffff', deep) < 4.8 && share <= 1; share += 0.04)
      deep = mix(flow, ink, share)
  const on = contrast('#ffffff', deep) >= 3 ? '#ffffff' : '#14181d'
  return { soft: reach(5.6), faint: reach(4.5), deep, on }
}

export function themeOf(mode, colors, highContrast) {
  const base = { ...pick(BASE, mode), ...colors }
  return {
    ...base,
    paints: pick(PAINTS, mode, (text) => {
      const paint = steps(text)
      if (colors) {
        paint.fill = mix(base.page, paint.fill, 0.5)
        paint.bar = mix(base.page, paint.bar, 0.75)
        if (highContrast) {
          paint.line = paint.ink
          paint.flow = mix(paint.flow, paint.ink, 0.5)
        }
      }
      const card = mode ? mix(base.panel, paint.fill, 0.5) : base.card
      return {
        ...paint,
        ...readable(paint, card),
        card,
        shadow: mode ? mix(card, '#000000', 0.12) : paint.bar,
        zone: mix(base.page, paint.bar, base.zone),
      }
    }),
  }
}
export const themes = { light: themeOf(0), dark: themeOf(1) }

export const FONTS = {
  ui: `'HarmonyOS Sans SC', 'HarmonyOS Sans', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', system-ui, sans-serif`,
  mono: `ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace`,
  hand: `'LXGW WenKai', 'Kaiti SC', STKaiti, KaiTi, serif`,
}
