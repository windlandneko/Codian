import { store } from '../store.js'
import { fixture } from './fixture.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { indexOf } from '../board/graph.js'
import { analyze } from '../analysis/index.js'
import { parse } from '../board/format.js'
import { check, compare, regressions, snapshot } from '../board/report.js'

const decide = (score) => `export function decide(value) {
${Array.from({ length: score }, (_, i) => `  if (value.enabled(${i})) value.run(${i})`).join('\n')}
}`

test('基线记录阈值下的旧分，区分新增、恶化、改善和消失，行号与热点名次不计', async () => {
  const { root, write } = fixture()
  write('main.js', decide(12))
  const before = await analyze(root)
  const low = snapshot(before)
  write('main.js', decide(31))
  const now = await analyze(root)
  const high = JSON.parse(JSON.stringify(snapshot(now)))
  const result = compare(now, low)
  assert.equal(result.added.length, 1)
  assert.partialDeepStrictEqual(result.added[0], { previous: 12, value: 31 })
  assert.equal(compare(before, high).removed.length, 1)
  write('main.js', '\n\n' + decide(31))
  const moved = await analyze(root)
  moved.hotspots = [{ file: 'main.js', changes: 8 }]
  assert.deepEqual(regressions(compare(moved, high)), { added: [], worsened: [] })
  write('main.js', decide(36))
  const worse = await analyze(root)
  assert.equal(compare(worse, high).worsened[0].previous, 31)
  assert.equal(compare(now, snapshot(worse)).improved[0].previous, 36)
})

test('新增引用不让检查失败，相同违规多出调用点算恶化，未完整解析时不能更新基线', async () => {
  const { root, write } = fixture()
  write('main.js', 'export function run() {}')
  write('service.js', 'export function use() {}')
  const base = snapshot(await analyze(root))
  const call = "import { use } from './service.js'\nuse()"
  write('main.js', call)
  const now = await analyze(root)
  assert.ok(compare(now, base).added.some(({ type }) => type === 'dependency'))
  assert.deepEqual(regressions(compare(now, base)), { added: [], worsened: [] })
  const boards = { 主页: '# 主页\n## 入口\n```rules\n{"depends":[]}\n```\n- main.js\n## 服务\n- service.js' }
  const saved = snapshot(now, boards)
  write('main.js', call + '\nuse()')
  const after = await analyze(root)
  const change = regressions(compare(after, saved, boards))
  assert.deepEqual(change.added, [])
  assert.equal(change.worsened.length, 1)
  assert.partialDeepStrictEqual(change.worsened[0], { previous: 1, value: 2 })
  write('broken.py', 'def broken(')
  const broken = await analyze(root)
  const errors = check(broken, parse('# 图')).errors
  assert.match(errors[0], /broken.py/)
  assert.deepEqual(snapshot(broken).errors, errors)
  assert.ok(compare(broken, saved, boards).errors.length)
})

test('diff --check 的退出码与 JSON 一致，误用 --save 不会覆盖文件', () => {
  const { root, write } = fixture()
  const run = (...args) =>
    spawnSync(process.execPath, ['cli.js', 'diff', '-C', root, ...args], { encoding: 'utf8' })
  const file = '.codian/baseline.json'
  write('main.js', decide(28))
  const missing = run('--check', '--json', '--lang', 'zh')
  assert.equal(missing.status, 1)
  assert.ok(JSON.parse(missing.stdout).errors.length)
  assert.equal(run('--save', '--lang', 'zh').status, 0)
  assert.equal(run('--check', '--lang', 'en').status, 0)
  const saved = readFileSync(join(root, file), 'utf8')
  write('main.js', decide(32))
  const fail = run('--check', '--json', '--lang', 'en')
  assert.equal(fail.status, 1)
  const result = JSON.parse(fail.stdout)
  assert.deepEqual(result.added, [])
  assert.partialDeepStrictEqual(result.worsened[0], { previous: 28, value: 32 })
  assert.equal(run('--save', '--check').status, 1)
  assert.equal(readFileSync(join(root, file), 'utf8'), saved)
})

test('删掉同组问题或交换顺序都不报新增，替换为另一个未使用声明仍能看出', async () => {
  const { root, write } = fixture()
  write('main.js', 'function a() {}\nfunction b() {}')
  write('style.css', '.a{} .b{} .a{} .b{}')
  const saved = snapshot(await analyze(root))
  write('main.js', 'function b() {}\nfunction a() {}')
  write('style.css', '.b{} .a{} .b{} .a{}')
  const reordered = compare(await analyze(root), saved)
  assert.equal(reordered.added.length + reordered.removed.length, 0)
  write('main.js', 'function a() {}')
  write('style.css', '.a{} .a{}')
  const reduced = compare(await analyze(root), saved)
  assert.deepEqual(reduced.added, [])
  assert.ok(reduced.removed.some((item) => item.kind === '未使用' && item.line === 2))
  assert.ok(reduced.removed.some((item) => item.kind === '样式重复' && item.text.includes('.b')))
  write('main.js', 'function a() {}\nfunction c() {}')
  const [added] = compare(await analyze(root), saved).added
  assert.partialDeepStrictEqual(added, { kind: '未使用', file: 'main.js', line: 2 })
})

test('同一分量里有多条同长的环，交换 import 次序不换身份，环吸收新文件会恶化', async () => {
  const { root, write } = fixture()
  const incoming = "import './a.js'"
  write('a.js', "import './b.js'\nimport './c.js'")
  write('b.js', incoming)
  write('c.js', incoming)
  const before = snapshot(await analyze(root))
  assert.equal(before.diagnostics.filter((d) => d.kind === '循环依赖').length, 1)
  write('a.js', "import './c.js'\nimport './b.js'")
  assert.deepEqual(regressions(compare(await analyze(root), before)), { added: [], worsened: [] })
  write('d.js', incoming)
  write('a.js', "import './b.js'\nimport './c.js'\nimport './d.js'")
  const [change] = compare(await analyze(root), before).worsened
  assert.equal(change.kind, '循环依赖')
  assert.equal(change.value, 4)
})

test('测试引用留在图里，只有非测试调用方增加才让依赖数新增或恶化', async () => {
  const { root, write } = fixture({ 'shared.js': 'export function run() {}' })
  const add = (name) => write(name + '.js', "import { run } from './shared.js'\nrun(); run()")
  for (let i = 0; i < 8; i++) add('app' + i)
  for (let i = 0; i < 4; i++) add('app' + i + '.test')
  const before = await analyze(root)
  assert.equal(indexOf(before).into.get('shared.js').size, 12)
  assert.equal(indexOf(before).dependents('shared.js'), 8)
  for (let i = 8; i < 12; i++) add('app' + i)
  const shared = await analyze(root)
  const fanIn = (item) => item.kind === '被使用较多' && item.file === 'shared.js'
  assert.equal(compare(shared, snapshot(before)).added.find(fanIn).value, 12)
  add('extra.test')
  assert.deepEqual(compare(await analyze(root), snapshot(shared)).worsened, [])
  add('extra')
  assert.equal(compare(await analyze(root), snapshot(shared)).worsened.find(fanIn).value, 13)
})

test('压缩基线保留含特殊字符的路径、函数旧分和诊断，读写前后对比结果一致', async () => {
  const { root, write } = fixture({
    'lib → #.js': decide(12),
    'main.js': "import './lib → #.js'",
    'extra.js': decide(28),
  })
  const boards = store(root)
  const before = await analyze(root)
  const previous = snapshot(before)
  boards.saveBaseline(snapshot(before, {}, true))
  const compact = boards.baseline()
  assert.deepEqual(JSON.parse(JSON.stringify(compact)), JSON.parse(JSON.stringify(previous)))
  write('lib → #.js', decide(41))
  const graph = await analyze(root)
  assert.deepEqual(
    JSON.parse(JSON.stringify(compare(graph, compact))),
    JSON.parse(JSON.stringify(compare(graph, previous))),
  )
})
