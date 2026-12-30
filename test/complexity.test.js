import { analyzeFiles } from './fixture.js'
import { indexOf } from '../board/graph.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'

async function scan(files) {
  const graph = await analyzeFiles(files)
  return { graph, functions: indexOf(graph).functions }
}

test('两种语言的循环、连续与、分支链和嵌套按同一口径计分', async () => {
  const { functions, graph } = await scan({
    'task.ts': `class Task {
  run(items: number[]) {
    for (const n of items) {
      if (n && ready && open) {
        if (active) send(n)
      } else if (retry) save(n)
      else skip(n)
    }
  }
}`,
    'task.py': `class Task:
  async def run(self, items):
    async for n in items:
      if n and ready and open:
        if active: send(n)
      elif retry: save(n)
      else: skip(n)`,
  })
  assert.deepEqual(graph.warnings, [])
  assert.equal(functions.length, 2)
  for (const method of functions) {
    assert.equal(method.name, 'Task.run')
    assert.equal(method.cognitive, 9)
    assert.deepEqual(method.branches.slice(0, 2), [
      { line: 4, points: 3 },
      { line: 5, points: 3 },
    ])
  }
})

test('内层函数单独报告且归到外层声明，移动行号不改变基线键', async () => {
  const files = {
    'pane.vue': `<script lang="tsx">
export const Pane = memo(() => {
  const inner = () => {
${'    if (ready)\n'.repeat(7)}    send()
  }
  return <div>{ready && active && <button onClick={inner} />}</div>
})
</script>`,
    'pane.py': `def pane():
  def inner():
${Array.from({ length: 7 }, (_, i) => '  '.repeat(i + 2) + 'if ready:\n').join('')}                  send()
  return inner`,
  }
  const { functions, graph } = await scan(files)
  const nested = functions.filter((fn) => fn.id !== fn.at)
  assert.deepEqual(
    graph.symbols.map((s) => s.cognitive),
    [0, 0],
  )
  assert.equal(nested.length, 2)
  for (const fn of nested) {
    assert.equal(fn.cognitive, 28)
    const issue = graph.smells.find((s) => s.kind === '认知复杂度高' && s.key === fn.id)
    assert.deepEqual(issue.at, [fn.at])
    assert.deepEqual(issue.branches[0], { line: fn.line + 7, points: 7 })
  }
  const moved = await scan({ 'pane.vue': '\n' + files['pane.vue'] })
  const inner = moved.functions.find((fn) => fn.id !== fn.at)
  assert.equal(inner.id, nested[0].id)
  assert.equal(inner.line, nested[0].line + 1)
})

test('静态选择和纯遍历降权，调用、不同判断目标和带分支的循环照常计', async () => {
  const { functions } = await scan({
    'data.ts': `function mapping(k, other, a, b) {
  const rows = [a ? 1 : 2, b ? 3 : 4, a ? send() : save()]
  if (k === 1) return { n: 1 }
  if (k === 2 || k === 3) return { n: 2 }
  if (other === 4) return 4
  if (other === 5) return send()
}
function loops(grid) {
  for (const row of grid) for (const x of row) send(x)
  for (const row of grid) for (const x of row) if (x) save(x)
  for (const row of grid) if (row)
    for (const group of row) for (const x of group) for (const n of x) send(n)
}`,
    'data.py': `def mapping(k, other, a, b):
  rows = [1 if a else 2, 3 if b else 4, send() if a else save()]
  if k == 1: return {'n': 1}
  if k == 2: return {'n': 2}
  if other == 4: return 4
  if other == 5: return send()
def loops(grid):
  for row in grid:
    for x in row: send(x)
  for row in grid:
    for x in row:
      if x: save(x)
  for row in grid:
    if row:
      for group in row:
        for x in group:
          for n in x: send(n)`,
  })
  assert.deepEqual(
    functions.map((fn) => fn.cognitive),
    [5, 16, 5, 16],
  )
})

test('同一调用位置前插其他回调不改变身份，原生脚本单独报告首个语法错误', async () => {
  const run = (prefix) =>
    scan({
      'work.js': `function run(xs) {
  ${prefix}
  xs.map(x => x ? (x.ready ? send(x) : skip(x)) : null)
}`,
      'broken.js': '\nexport function broken(',
      'page.html': '<script>const x = {{ data|tojson }}</script>',
    })
  const before = await run('')
  const after = await run('xs.map(x => x)\n  xs.forEach(x => { if (x) save(x) })')
  const key = ({ functions }) => functions.find((fn) => fn.cognitive === 3).id
  assert.equal(key(before), key(after))
  assert.deepEqual(
    after.graph.warnings.map(({ file, line }) => [file, line]),
    [['broken.js', 2]],
  )
})
