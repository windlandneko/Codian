import { analyzeFiles, fixture } from './fixture.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyze } from '../analysis/index.js'

test('重复逻辑跳过导入和表格，保留混合表里的函数和改过常量的计算', async () => {
  const { root, write } = fixture()
  const rows = (item) => Array.from({ length: 10 }, (_, i) => item(i)).join('\n')
  for (const n of [1, 2]) {
    write(
      n + '.ts',
      `
${rows((i) => `import { alpha${i}, beta${i}, gamma${i} } from './lib${i}'`)}
const table = {
${rows((i) => `  'item${i}': new Row('label', { width: ${i * n}, height: 2, color: base, angle: 30, weight: 1 }),`)}
  compute(items) {
    let total = 0
    for (const item of items) {
      const price = item.discount ? item.price * RATE : item.price
      const tax = Math.round(price * item.country.tax) / ${n}
      total += (price + tax) * item.count
      report(item.name, price, tax)
    }
    return total
  }
}
`,
    )
    write(
      n + '.py',
      `
${rows((i) => `from lib${i} import alpha${i}, beta${i}, gamma${i}`)}
table = {
${rows((i) => `  'item${i}': Row('label', width=${i * n}, height=2, color=base, angle=30, weight=1),`)}
}
def compute(points):
  result = []
  for point in points:
    delta = point.x * point.y + point.z
    scale = max(${n}, round(delta / gap))
    position = project(point, delta, scale)
    result.append(position)
  return result
`,
    )
  }
  const graph = await analyze(root)
  assert.deepEqual(graph.warnings, [])
  const duplicates = graph.smells.filter(({ kind }) => kind === '重复代码')
  assert.equal(duplicates.length, 2)
  assert.deepEqual(duplicates.map(({ at }) => at).sort(), [
    ['1.py', '2.py'],
    ['1.ts', '2.ts'],
  ])
  for (const { text } of duplicates) assert.match(text, /:2[34]–/)
})

test('两边都要有足够的代码行，Python 整除和字符串中的井号不截断匹配', async () => {
  const body = [
    'base = width // max(1, layout.columns + layout.gap)',
    'size = height // max(1, layout.rows + layout.margin)',
    'offset = combine(base, size, frame.border, frame.padding)',
    "color = mix('#000', palette.primary, offset, palette.secondary)",
    'output.append(draw(color, base, size, offset))',
  ]
  async function matches(lines) {
    const graph = await analyzeFiles({
      'a.py': lines.join('\n'),
      'b.py': lines.join('\n\n# comment\n').replace('#000', '#fff'),
    })
    return graph.smells.filter(({ kind }) => kind === '重复代码')
  }
  assert.equal((await matches(body.slice(0, 4))).length, 0)
  assert.equal((await matches(body)).length, 1)
})
