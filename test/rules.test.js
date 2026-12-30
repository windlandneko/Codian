import { analyzeFiles, scriptGraph } from './fixture.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse, format, ruleInput } from '../board/format.js'
import { removeKeys, updateBox } from '../board/edit.js'
import { check, compare, snapshot } from '../board/report.js'

const source = `# 结构

## 交互
\`\`\`rules
{"depends":["状态"]}
\`\`\`
- ui.js

## 状态
\`\`\`rules
{"public":["data.js#state"],"writers":[{"target":"data.js#state","property":"x","allow":["同步"]}]}
\`\`\`
- data.js

## 同步
- sync.js
`
const read = { from: 'ui.js', to: 'data.js#state', type: '引用', line: 3 }
const write = { ...read, type: '写入', property: 'x', line: 6 }
const graph = {
  files: ['ui.js', 'data.js', 'sync.js'].map((path) => ({ path, lines: 10 })),
  symbols: ['state', 'hidden'].map((name) => ({ file: 'data.js', id: 'data.js#' + name, name })),
  refs: [{ ...read, to: 'data.js', type: '加载', namedImport: true }, read],
  smells: [],
}
test('卡片规则使用实际声明，按写入字段和来源卡片检查', () => {
  const board = parse(source)
  assert.deepEqual(check(graph, board).errors, [])
  const refs = [
    ...graph.refs,
    write,
    { ...write, property: 'y' },
    { ...write, from: 'sync.js' },
    { ...read, to: 'data.js#hidden', type: '调用' },
    { ...read, to: 'sync.js' },
  ]
  const { view, errors } = check({ ...graph, refs }, parse(format(board)))
  assert.deepEqual(
    view.issues.map((i) => i.kind),
    ['越权写入', '非公共接口', '越层依赖'],
  )
  assert.match(errors[0], /ui.js:6 写入 data.js#state.x/)
  assert.deepEqual(check({ ...graph, refs }, parse(source.replaceAll(/```rules[^]*?```/g, ''))).errors, [])
})

test('公开 setter 留作权限检查证据，同一实例的普通字段仍提示直接改写', async () => {
  const result = await analyzeFiles({
    'data.js': `export class State {
      raw = 0
      get x() { return this.raw }
      set x(v) { this.raw = Math.max(0, v) }
    }`,
    'ui.js': `import { State } from './data.js'
      const state = new State()
      state.x++
      state.raw++`,
    'sync.js': '',
  })
  const [issue] = result.smells.filter((s) => s.kind === '跨文件改写')
  assert.equal(issue.line, 4)
  assert.equal(issue.value, 1)
  const { view } = check(result, parse(source.replaceAll('data.js#state', 'data.js#State')))
  const denied = view.issues.find((item) => item.kind === '越权写入')
  assert.equal(denied.refs[0].line, 3)
  assert.equal(denied.refs[0].writeContext, '访问器')
})

test('重命名卡片同步规则，删除卡片不放宽约束', () => {
  const [storage] = updateBox(parse(source), 'block', '状态', { title: '存储' })
  let [board] = updateBox(storage, 'block', '同步', { title: '网络' })
  board = parse(format(board))
  assert.deepEqual(check(graph, board).errors, [])
  assert.match(board.blocks[1].rules.text, /网络/)
  const next = removeKeys(board, {}, [{ type: 'block', id: '网络' }])
  assert.deepEqual(JSON.parse(next.blocks[1].rules.text).writers[0].allow, [])
})

test('错误配置定位到画板，保留输入供修正', () => {
  for (const text of ['{', '{"unknown":[]}', '{"depends":["不存在"]}', '{"public":["data.js"]}']) {
    const board = parse(source.replace('{"depends":["状态"]}', text))
    assert.match(check(graph, board).errors[0], /第 4 行/)
    assert.equal(parse(format(board)).blocks[0].rules.text, text)
  }
})

test('规则基线能识别新增违规，忽略行号变化，配置错误时中止比较', () => {
  const boards = { 示例: source }
  const before = snapshot(graph, boards)
  const changed = { ...graph, refs: [...graph.refs, write] }
  const after = snapshot(changed, boards)
  assert.equal(compare(changed, before, boards).added.length, 1)
  assert.equal(compare(graph, after, boards).removed.length, 1)
  assert.deepEqual(compare({ ...changed, refs: [read, { ...write, line: 7 }] }, after, boards), {
    added: [],
    removed: [],
    worsened: [],
    improved: [],
  })
  const invalid = { 示例: source.replace('writers', 'writer') }
  assert.ok(compare(changed, after, invalid).errors.length)
})

test('公开入口允许经转导调用，仍能定位绕过入口的访问和状态写入', () => {
  const data = scriptGraph({
    'api.js': "export {read, state} from './data.js'",
    'data.js': 'export const state = { x: 0 }; export function read(){ return state.x }',
    'ui.js': "import {read, state} from './api.js'\nread()\nstate.x++",
    'sync.js': "import {read} from './data.js'\nread()",
  })
  const board = parse(
    source.replace('- data.js', '- data.js\n- api.js').replace('["data.js#state"]', '["api.js"]'),
  )
  const { view } = check(data, board)
  assert.deepEqual(
    view.issues.filter((i) => i.file === 'ui.js').map((i) => i.kind),
    ['越权写入'],
  )
  assert.ok(
    view.issues.some((i) => i.file === 'sync.js' && i.kind === '非公共接口' && i.refs[0].type === '调用'),
  )
})

test('纯状态写入保留在图和权限检查中，只有真正的反向引用才提示双向依赖', () => {
  const reverse = { from: 'data.js', to: 'ui.js', type: '加载' }
  const refs = [reverse, { ...write, writeContext: '委托' }]
  const result = check({ ...graph, refs }, parse(source))
  assert.equal(result.view.bundles.length, 2)
  assert.deepEqual(
    result.view.issues.map((item) => item.kind),
    ['越权写入'],
  )
  assert.deepEqual(result.tips, [])
  const linked = check({ ...graph, refs: [...refs, read] }, parse(source))
  assert.match(linked.tips[0], /互相依赖/)
})

test('粘贴规则代码块保留后续卡片，拒绝多余围栏', () => {
  const board = parse(source)
  const input = '```rules\n{"depends":["同步"]}\n```'
  const [next] = updateBox(board, 'block', '交互', { rules: ruleInput(input) })
  assert.equal(format(next), format(board).replace('"depends":["状态"]', '"depends":["同步"]'))
  assert.throws(() => ruleInput(input + '\n```'), /rules/)
})
