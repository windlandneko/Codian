import { analyzeFiles, scriptGraph } from './fixture.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { removeKeys, updateBox } from '../board/edit.js'
import { format, parse } from '../board/format.js'
import { check, compare, snapshot } from '../board/report.js'

const source = `# 依赖

## 界面
\`\`\`rules
{"forbidReach":["存储"]}
\`\`\`
- ui.ts
- -> 存储

## 中间层
- a.ts
- b.ts

## 存储
- db.ts
`

test('转导不跳过入口，显示经过未收录模块的最短路径，循环不会重复报警', () => {
  const graph = scriptGraph({
    'ui.ts': "import {read} from './a'\nread()",
    'a.ts': "import './b'\nimport {read as load} from './hidden'\nexport {load as read}",
    'b.ts': "import './ui'\nimport './extra'",
    'extra.ts': "import './hidden'",
    'hidden.ts': "\n\nexport {read} from './db'",
    'db.ts': 'export function read() {}',
  })
  const { view, errors } = check(graph, parse(source))
  assert.equal(errors.length, 1)
  const [issue] = view.issues
  assert.equal(issue.kind, '禁止依赖')
  assert.deepEqual(
    issue.path.map(({ from, line }) => [from, line]),
    [
      ['ui.ts', 1],
      ['a.ts', 2],
      ['hidden.ts', 3],
    ],
  )
  const boards = { 依赖: source }
  const saved = snapshot(graph, boards)
  const refs = [...graph.refs, { from: 'ui.ts', to: 'db.ts', type: '加载', line: 4 }]
  const direct = check({ ...graph, refs }, parse(source)).view.issues
  assert.equal(direct.length, 1)
  assert.equal(direct[0].path.length, 1)
  const diff = compare({ ...graph, refs }, saved, boards)
  assert.deepEqual(diff.added, [])
  assert.deepEqual(diff.worsened, [])
})

test('星号转导能到达单列命名导出，不会带入默认导出或私有声明', () => {
  const graph = scriptGraph({
    'ui.ts': "import {read} from './a'; read()",
    'a.ts': "export * from './db'",
    'db.ts': `export function read() {}
export default function save() {}
function local() {}
class Shape {}
export type {Shape}`,
  })
  const named = (id) => parse(source.replace('- b.ts\n', '').replace('- db.ts', '- db.ts#' + id))
  assert.match(check(graph, named('read')).errors[0], /ui.ts:1 → a.ts:1 → db.ts#read/)
  for (const id of ['save', 'local', 'Shape']) assert.deepEqual(check(graph, named(id)).errors, [])
})

test('同一卡片内的文件不会自动连通，类型、样式、路径字面量、注入写入和手动连线不充当中转', () => {
  const graph = scriptGraph({
    'ui.ts':
      "import './a'\nimport type { Row } from './db'\nexport function view(item: Row) { return item.data }",
    'a.ts': 'export const n = 1',
    'b.ts': "import './db'",
    'db.ts': 'export interface Row { data: number }',
  })
  for (const type of ['路径', '样式', '写入']) graph.refs.push({ type, from: 'a.ts', to: 'b.ts', line: 1 })
  assert.deepEqual(check(graph, parse(source)).errors, [])
  graph.refs.push({ type: '调用', from: 'a.ts', to: 'b.ts', line: 2 })
  const issues = check({ ...graph }, parse(source)).view.issues
  assert.equal(issues[0].path.length, 3)
})

test('类型转导、导入类型表达式和 implements 不会让类型变成运行时依赖', () => {
  const graph = scriptGraph({
    'ui.ts': `export { type Model } from './db'
export type T = import('./db').Model
import type { Model as Contract } from './db'
export class View implements Contract {}
import Shape from './db'
export type S = Shape`,
    'db.ts': 'export class Model {}\nexport default interface Shape {}',
  })
  assert.ok(graph.refs.every((r) => r.type === '类型'))
  assert.deepEqual(check(graph, parse(source.split('## 中间层')[0] + '## 存储\n- db.ts')).errors, [])
  const mixed = scriptGraph({
    'app.js': "import {Box} from './box.js'; new Box()",
    'box.js': 'class Box {}\n/** @typedef {object} Box~Options */\nexport {Box}',
    'ui.ts': "import {type Model, value} from './db'",
    'db.ts': 'export class Model {}\nexport const value = 1',
  })
  assert.equal(mixed.refs.find((r) => r.to === 'db.ts#Model').type, '类型')
  for (const file of ['db.ts', 'box.js']) assert.equal(mixed.refs.find((r) => r.to === file).type, '加载')
})

test('单列符号不受同文件其他函数影响，重命名和删除卡片同步更新禁止列表', () => {
  const graph = scriptGraph({
    'ui.ts': "import {read} from './db'\nexport function load() { read() }\nexport function draw() {}",
    'db.ts': 'export function read() {}',
  })
  const board = source.replace('## 中间层\n- a.ts\n- b.ts', '').replace('- db.ts', '- db.ts#read')
  assert.deepEqual(check(graph, parse(board.replace('- ui.ts', '- ui.ts#draw'))).errors, [])
  const selected = parse(board.replace('- ui.ts', '- ui.ts#load'))
  const [updated] = updateBox(selected, 'block', '存储', { title: '读写' })
  const renamed = parse(format(updated))
  assert.match(check(graph, renamed).errors[0], /界面 → 读写.*ui.ts:2 → db.ts#read/)
  const removed = removeKeys(renamed, {}, [{ type: 'block', id: '读写' }])
  assert.deepEqual(check(graph, removed).errors, [])
})

test('未知、重名及自身目标报告规则所在行，不把未收录文件识别为目标', () => {
  const graph = scriptGraph({ 'ui.ts': "import './outside'", 'outside.ts': '' })
  for (const target of ['不存在', '界面', '重复']) {
    const board = parse(
      source
        .split('## 中间层')[0]
        .replace('["存储"]', JSON.stringify([target]))
        .replace('- -> 存储', '## 重复\n## 重复'),
    )
    const { errors, view } = check(graph, board)
    assert.match(errors[0], /第 4 行/)
    assert.equal(view.issues.length, 0)
  }
})

test('Python 类型守卫区分别名、反向分支和名称相似的普通变量', async () => {
  const graph = await analyzeFiles({
    'guards.py': `from typing import TYPE_CHECKING as only
import typing as t
if only:
  from helper import State
  State()
if not t.TYPE_CHECKING:
  import impl
else:
  import cache
CUSTOM_TYPE_CHECKING = True
if CUSTOM_TYPE_CHECKING:
  import api`,
    'helper.py': 'class State: pass',
    'impl.py': '',
    'cache.py': '',
    'api.py': '',
  })
  const guards = graph.refs.filter((r) => r.from === 'guards.py')
  assert.deepEqual(
    guards.filter((r) => r.type === '加载').map((r) => r.to),
    ['impl.py', 'api.py'],
  )
  assert.ok(guards.some((r) => r.type === '类型' && r.to === 'cache.py'))
  assert.ok(!guards.some((r) => r.type === '调用'))
})

test('Python 转导保留实际入口，调用注入参数的方法不会带入其模块的其他依赖', async () => {
  const graph = await analyzeFiles({
    'ui.py': `from api import read as get
import api
from typing import TYPE_CHECKING
if TYPE_CHECKING:
  from helper import State
def touch(state: State):
  state.draw()
get()
api.read()`,
    'alternate.py': 'from api import *\nread()',
    'api.py': 'from impl import *',
    'impl.py': "__all__ = ['read']\ndef read(): return 1\ndef hidden(): pass",
    'helper.py': 'import cache\nclass State:\n  def draw(self): pass',
    'cache.py': 'size = 42',
  })
  const board = parse(`# 依赖
## 界面
\`\`\`rules
{"forbidReach":["存储","缓存"]}
\`\`\`
- ui.py
## 存储
- impl.py#read
## 缓存
- impl.py#hidden
- cache.py`)
  assert.ok(graph.refs.some((r) => r.type === '调用' && r.to === 'helper.py#State.draw'))
  assert.ok(graph.refs.some((r) => r.from === 'alternate.py' && r.type === '调用' && r.entry === 'api.py'))
  const { errors, view } = check(graph, board)
  assert.equal(errors.length, 1)
  assert.deepEqual(
    view.issues[0].path.map((r) => r.from),
    ['ui.py', 'api.py'],
  )
})
