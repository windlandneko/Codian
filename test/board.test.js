import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fixture } from './fixture.js'
import { store } from '../store.js'
import { focusOf } from '../ui/focus.js'
import { listNames, textWidth } from '../board/text.js'
import { impact, indexOf, labelsOf } from '../board/graph.js'
import { draft } from '../board/draft.js'
import * as edit from '../board/edit.js'
import { format, parse } from '../board/format.js'
import { containingBoards, project } from '../board/project.js'
import { attach, compose } from '../board/compose.js'
import { layout } from '../board/layout.js'
import { matrixOf } from '../board/matrix.js'
import { connect, route } from '../board/routes.js'
import { pill } from '../board/ribbons.js'
import { check, diagnosticScore } from '../board/report.js'

const paths = ['ui/app.js', 'ui/list.js', 'ui/item.js', 'core/sort.js', 'core/find.js', 'main.js']
const graph = {
  project: 'demo',
  files: paths.map((path) => ({ path, language: 'JavaScript', lines: 10, packages: [] })),
  symbols: paths.map((file) => ({
    id: file + '#run',
    file,
    name: 'run',
    kind: '函数',
    line: 1,
    end: 9,
    lines: 9,
    exposed: true,
  })),
  refs: [
    ['main.js', 'ui/app.js'],
    ['ui/app.js', 'ui/list.js'],
    ['ui/list.js', 'ui/item.js'],
    ['ui/list.js', 'core/sort.js'],
    ['core/find.js', 'core/sort.js'],
  ].map(([from, to]) => ({ from: from + '#run', to: to + '#run', type: '调用', line: 3, text: 'run' })),
  smells: [],
}

test('从源码定位画板时复用通配符、排除项和单列符号，只优先选择收录文件的当前画板', () => {
  const boards = {
    总览: '## 界面\n- ui/**\n- !ui/item.js',
    入口: '## 启动\n- ui/app.js#run',
    工具: '## 排序\n- core/sort.js',
  }
  assert.deepEqual(containingBoards(graph, boards, 'ui/app.js', '工具'), ['总览', '入口'])
  assert.deepEqual(containingBoards(graph, boards, 'ui/app.js', '入口'), ['入口'])
  assert.deepEqual(containingBoards(graph, boards, 'ui/item.js'), [])
})

test('概览分按文件去重，跳过测试文件，分析不完整时不打分', () => {
  const sample = {
    ...graph,
    files: graph.files.map((file, i) => ({ ...file, test: i === 5 })),
    smells: [{ at: [paths[0] + '#run', paths[1]] }, { at: [paths[0], paths[5]] }],
    warnings: [],
  }
  assert.deepEqual(diagnosticScore(indexOf(sample)), { clear: 3, total: 5, score: 60 })
  assert.equal(diagnosticScore(indexOf({ ...sample, warnings: [{ file: paths[0] }] })), undefined)
})

const TEXT = `# 总览

先看入口。

- #note -> 界面 : 这里

## 入口 {blue}
- main.js — 只有一行
- -> 界面 : 启动 {red dashed}

# 主体 {gray}
两块

## 界面 {@400,60 w260}
- ui/**
- ui/item.js — 单独说一句 {red}

---

## 核心 {fold}

### 查找
- core/find.js
- core/*.{js,ts}
- 以后再拆

\`\`\`sketch
rect #note 0,300 200x80 red fill "改\\"这里\\""
arrow #s2 1,2 30,40 dashed
\`\`\`
`

function planOf(board) {
  const view = project(graph, board)
  return compose(view, layout(view))
}

test('画板上级和模块、卡片的跳转在改名与保存后仍指向原板', () => {
  const target = '画布 "交互" {A}'
  const text = `# 总览 {parent="总索引"}

# 界面 {blue board="交互界面"}

## 画布 {blue w300 board=${JSON.stringify(target)}}
- 仅文字
`
  const board = parse(text)
  assert.equal(format(board), text)
  const [renamed] = edit.updateBox(board, 'block', '画布', { title: '画布交互', color: 'green' })
  const view = project(graph, parse(format(renamed)))
  assert.equal(view.board.parent, '总索引')
  assert.equal(view.board.frames[0].preview.board, '交互界面')
  const [link] = view.blocks
  assert.equal(link.title, '画布交互')
  assert.equal(link.preview.board, target)
})

test('错位、未知或转义不合法的跳转属性整体保留在正文', () => {
  for (const suffix of ['parent="上级"', 'unknown="目标"', 'board="无效\\q"']) {
    const title = '例子 {' + suffix + '}'
    const block = parse('# 总览\n## ' + title).blocks[0]
    assert.equal(block.title, title)
    assert.equal(block.board, undefined)
  }
})

test('写得越具体越优先，每个文件只出现一次', () => {
  const board = parse(TEXT)
  assert.equal(format(board), TEXT)
  const view = project(graph, board)
  const [, ui, core] = view.blocks
  const files = (block) => block.rows.flatMap((row) => row.file ?? [])
  assert.deepEqual(files(ui), ['ui/app.js', 'ui/list.js', 'ui/item.js'])
  assert.deepEqual(files(core), ['core/find.js', 'core/sort.js'])
  assert.deepEqual(view.uncovered, [])
})

test('路径拼写错误时提示相近文件', () => {
  const { errors } = check(graph, parse('# t\n## 组\n* `ui/lisst.js`: 入口\n- 界面 → 没有的'))
  assert.match(errors[0], /第 3 行.*ui\/list\.js/)
  assert.match(errors[1], /界面/)
})

test('CLI 用项目名生成画板，切换语言后检查大量根目录文件和单文件子目录的覆盖', () => {
  const { root, write } = fixture({ '示例 App/tools/build.js': 'export const build = 1' })
  for (let i = 0; i < 31; i++) write(`示例 App/file${i}.js`, 'export const n = 1')
  const project = join(root, '示例 App')
  const run = (...args) =>
    execFileSync(process.execPath, ['cli.js', '-C', project, ...args], { encoding: 'utf8' })
  run('init', '--lang', 'en')
  assert.equal(parse(store(project).read('示例 App')).title, '示例 App')
  assert.equal(JSON.parse(run('check', '--lang', 'zh', '--json')).covered, 32)
})

test('自动排版互不重叠，模块正好包住内部卡片', () => {
  for (const board of [
    draft(graph),
    parse(TEXT),
    parse('# t\n## a {@0,0}\n- ui/**\n## b {@10,10}\n- core/**\n## c\n- main.js'),
  ]) {
    const { blocks, frames } = planOf(board)
    for (const a of blocks)
      for (const b of blocks)
        assert.ok(
          a === b ||
            a.x >= b.x + b.width ||
            b.x >= a.x + a.width ||
            a.y >= b.y + b.height ||
            b.y >= a.y + a.height,
          `${a.id} 和 ${b.id} 重叠`,
        )
    for (const frame of frames)
      for (const block of blocks.filter((other) => other.frame === frame.id))
        assert.ok(block.x > frame.x && block.y > frame.y)
  }
})

test('把通配符带进来的文件拖走，只在目标里多写一行', () => {
  const board = parse(TEXT)
  const view = project(graph, board)
  const [moved] = edit.insert(board, { rows: [view.rows.get('ui/app.js')], target: '核心' })
  const after = project(graph, parse(format(moved)))
  assert.equal(after.rows.get('ui/app.js').block, '核心')
  assert.match(format(moved), /- 以后再拆\n- ui\/app\.js/)

  const removed = edit.removeKeys(board, view, [
    { type: 'row', id: 'ui/app.js' },
    { type: 'shape', id: 'note' },
  ])
  assert.match(format(removed), /- !ui\/app\.js/)
  assert.doesNotMatch(format(removed), /#note/)
})

test('移动单列文件保留备注和颜色，插入位置与新卡片归属由操作指定', () => {
  const board = parse(TEXT)
  const { rows } = project(graph, board)
  const [next] = edit.insert(board, {
    rows: [rows.get('ui/item.js')],
    target: '入口',
    before: rows.get('main.js'),
  })
  assert.match(format(next), /- ui\/item\.js — 单独说一句 \{red\}\n- main\.js/)
  const [created, id] = edit.insert(next, { files: ['new.js'], frame: '主体' })
  const card = parse(format(created)).blocks.find((block) => block.id === id)
  assert.equal(card.frame, '主体')
})

test('目录末尾省略斜杠时，编辑和移除只作用于选中的文件', () => {
  const board = parse('# 图\n## 界面\n- ui')
  const view = project(graph, board)
  const row = view.rows.get('ui/app.js')
  const noted = edit.updateRow(board, row, { note: '入口' })
  assert.match(format(noted), /- ui\n- ui\/app.js — 入口/)
  const selected = [{ type: 'row', id: row.id }]
  const removed = edit.removeKeys(board, view, selected)
  assert.deepEqual(new Set(project(graph, removed).blocks[0].files), new Set(['ui/item.js', 'ui/list.js']))
  assert.equal(format(edit.removeKeys(noted, project(graph, noted), selected)), format(removed))
})

test('文件可以临时收起默认展开的符号，已单列的符号不再提供展开入口', () => {
  const board = parse('# 图\n## 界面\n- ui/app.js {open}\n- ui/list.js\n- ui/list.js#run')
  const view = project(graph, board)
  assert.equal(view.rows.get('ui/list.js').expandable, false)
  assert.ok(view.rows.has('ui/app.js#run'))
  const closed = project(graph, board, { expanded: new Map([['ui/app.js', false]]) })
  assert.ok(!closed.rows.has('ui/app.js#run'))
})

test('移除单列符号时，选中的展开符号不会连带移除所属文件', () => {
  const board = parse('# 图\n## 界面\n- ui/**\n- core/sort.js#run')
  const view = project(graph, board, { expanded: new Map([['ui/app.js', true]]) })
  const changed = edit.removeKeys(board, view, [
    { type: 'row', id: 'ui/app.js#run' },
    { type: 'row', id: 'core/sort.js#run' },
  ])
  assert.equal(format(changed), '# 图\n\n## 界面\n- ui/**\n')
})

test('同名模块和卡片保留各自的标识，重命名时避开已有标识', () => {
  const board = parse('# 图\n# 界面\n## 导航\n# 界面\n## 导航\n## 搜索')
  const [edited] = edit.updateBox(board, 'frame', '界面·2', { note: '第二个模块' })
  const [noted] = edit.updateBox(edited, 'block', '导航·2', { note: '第二张卡片' })
  const [renamed, actual] = edit.updateBox(noted, 'block', '搜索', { title: '导航·2' })
  assert.equal(renamed.frames[1].id, '界面·2')
  assert.equal(renamed.blocks[1].frame, '界面·2')
  assert.equal(renamed.blocks[1].id, '导航·2')
  assert.notEqual(actual, '导航·2')
  assert.equal(renamed.blocks[2].title, actual)
})

test('长备注完整换行，连线仍对准文件名', () => {
  const note = '文件说明'.repeat(18)
  const plan = planOf(parse('# t\n## 甲 {w240}\n- main.js — ' + note + '\n- ui/app.js'))
  const [file, next] = plan.blocks[0].rows
  assert.ok(file.noteLines.length > 2)
  assert.equal(file.noteLines.join(''), note)
  assert.equal(next.y, file.y + file.height)
  const { boxes } = attach(plan, [])
  const port = (id) => boxes({ type: 'row', id }).port
  assert.equal(port(next.id) - port(file.id), file.height)
})

test('连线从行的右侧出、左侧进，依赖带不穿过其他卡片', () => {
  const plan = planOf(parse('# t\n## 甲\n- ui/**\n## 乙\n- main.js\n## 丙\n- core/**'))
  const { blocks, flows } = plan
  const { boxes } = attach(plan, [])
  const [from, to] = ['ui/list.js', 'ui/item.js'].map((id) => boxes({ type: 'row', id }))
  const { dots } = connect(blocks, [{ id: 'z', from, to }]).get('z')
  assert.ok(dots[0][0] >= from.x + from.width)
  assert.ok(dots.at(-1)[0] <= to.x)
  for (const flow of flows)
    for (const block of blocks)
      assert.ok(
        !flow.dots.some(
          ([x, y]) =>
            x > block.x + 2 &&
            x < block.x + block.width - 2 &&
            y > block.y + 2 &&
            y < block.y + block.height - 2,
        ),
      )
})

test('绕回同侧端口时，线身从箭尾后方接入，不折回箭头内部', () => {
  const a = { x: 400, y: 0, width: 200, height: 95 }
  const b = { x: 100, y: 140, width: 200, height: 95 }
  const start = { box: a, side: 'left', x: 392, y: 50 }
  const end = { box: b, side: 'left', x: 87.5, y: 195 }
  const { dots } = route([a, b], [{ id: 'link', start, end, head: 11 }]).get('link')
  const [[px, py], [x, y]] = dots.slice(-2)
  assert.deepEqual([x, y], [end.x - 11, end.y])
  assert.ok(px < x && py === y)
})

test('矩阵：没有环时，依赖都落在右上半边', () => {
  const { files, cells } = matrixOf(project(graph, parse('# t\n## 甲\n- core/**\n## 乙\n- ui/**\n- main.js')))
  assert.equal(files.length, 6)
  assert.equal(cells.length, 5)
  assert.ok(cells.every(({ i, j }) => i < j))
})

test('影响按跨文件最短距离计算，保留符号边界，同文件递归不会多算', () => {
  const files = ['a', 'b', 'c', 'd', 'e'].map((path) => ({ path }))
  const symbols = ['a#run', 'b#helper', 'b#run', 'b#other', 'c#run', 'd#run', 'e#run'].map((id) => ({
    id,
    file: id.split('#')[0],
  }))
  const refs = [
    ['b#helper', 'a#run'],
    ['b#run', 'b#helper'],
    ['b#helper', 'b#run'],
    ['c#run', 'b#run'],
    ['d#run', 'b#other'],
    ['e#run', 'c#run'],
    ['e#run', 'b#helper'],
  ].map(([from, to]) => ({ from, to }))
  const index = indexOf({ files, symbols, refs })
  assert.deepEqual(Object.fromEntries(impact(index, 'a#run')), { b: 1, c: 2, e: 2 })
})

test('跨卡片依赖提示给出双向依赖权重占比，保留少数关联', () => {
  const refs = paths.slice(1).map((from) => ({ from, to: paths[0] }))
  const board = parse(
    '# t\n## 共用\n- ui/app.js\n## 外壳\n- ui/list.js\n- ui/item.js\n- core/**\n## 入口\n- main.js',
  )
  const { tips } = check({ ...graph, refs }, board)
  assert.equal(tips.length, 1)
  assert.match(tips[0], /外壳.*80%/)
})

test('普通代码围栏和缩进在保存后仍然保留，块内的列表不是画板条目', () => {
  const source =
    '# 图\n\n## 界面\n```mermaid\nflowchart LR\n  A --> B\n```\n```\n- ui/list.js\n```\n- ui/app.js\n'
  const saved = format(parse(source))
  assert.equal(saved, source)
  assert.equal(parse(saved).blocks[0].items.length, 1)
})

test('局部导出保留原有归属和内部连线，独立排版', () => {
  const board = parse(TEXT)
  const part = project(graph, board, { modules: ['主体'] })
  assert.equal(part.blocks[0].at, undefined)
  assert.equal(part.bundles.length, 1)
  assert.equal(part.links.length, 0)
  assert.throws(() => project(graph, board, { groups: ['不存在'] }))
  const single = project(graph, parse('# 表\n## 所有\n- ui/**\n## 单列\n- ui/item.js'), { groups: ['所有'] })
  assert.equal(single.rowFor('ui/item.js#run'), undefined)
})

test('同名、截断和含分隔符的标签仍指向原声明', () => {
  const targets = labelsOf(indexOf(graph), graph.refs)
  const [line] = listNames(targets, 400, 12, 1)
  assert.equal(new Set(line.items.map((item) => item.id)).size, 4)
  const item = { id: 'a.js#run', name: 'long, long, long function name +2' }
  const [short] = listNames([item], 50, 12, 1)
  assert.ok(short.text.includes('…'))
  assert.equal(short.items[0].id, item.id)
  const [, last] = listNames([item, item, item], 125, 12, 2)
  assert.ok(textWidth(last.text, 12) <= 125)
})

test('展开卡片间依赖只显示所属的行间引用，点细线可保持展开', () => {
  const view = project(
    graph,
    parse(
      '# 图\n## A {fold}\n- ui/app.js\n- ui/item.js\n- core/sort.js\n## B {fold}\n- ui/list.js\n## C\n- main.js\n- core/find.js',
    ),
  )
  const bundle = view.bundles.find(({ from, to }) => from === 'B' && to === 'A')
  const selection = new Set(['bundle:' + bundle.id])
  const detail = focusOf(view, selection)
  assert.equal(detail.edges.length, 3)
  const [first, second] = bundle.edges
  const key = 'edge:' + first.id
  const hover = focusOf(view, selection, key)
  assert.equal(hover.active, first)
  assert.equal(hover.marks.get('A').has(second.to), false)
  assert.equal(focusOf(view, new Set([key])).active, first)
})

test('连线说明避让已有标签，完全被挡时保留原文供悬停查看', () => {
  const line = { at: (share) => [share * 300, 0] }
  const taken = []
  const note = '发送动作'
  const first = pill({ note }, line, [], taken)
  const next = pill({ note }, line, [], taken)
  assert.ok(Math.abs(first.x - next.x) >= first.width)
  const wall = { x: -200, y: -100, width: 700, height: 200 }
  const blocked = pill({ note }, line, [wall], taken)
  assert.equal(blocked.hidden, true)
  assert.equal(blocked.note, note)
})

test('同名卡片的手动连线在重排、重命名和删除后仍指向原卡片', () => {
  let board = parse('# 图\n## A\n## A\n## B')
  const [first, second, other] = board.blocks
  board = edit.addLink(board, second.id, other.id)
  board = edit.addLink(board, other.id, first.id)
  board = edit.addLink(board, first.id, second.id)
  const ends = (board) => project(graph, parse(format(board))).links.map(({ from, to }) => [from.id, to.id])
  board = parse(format({ ...board, blocks: board.blocks.toReversed() }))
  const expected = (id) => [
    [other.id, id],
    [second.id, other.id],
    [id, second.id],
  ]
  assert.deepEqual(ends(board), expected(first.id))
  const [renamed] = edit.updateBox(board, 'block', first.id, { title: 'C' })
  assert.deepEqual(ends(renamed), expected('C'))
  const removed = edit.removeKeys(board, project(graph, board), [{ type: 'block', id: first.id }])
  assert.deepEqual(ends(removed), [[second.id, other.id]])
})

test('重复单列符号会报告冲突行，首张卡片保留唯一归属', () => {
  const board = parse('# 图\n## 甲\n- main.js#run\n## 乙\n- main.js#run')
  const { errors, view } = check(graph, board)
  assert.match(errors[0], /第 5 行.*main.js#run.*甲/)
  assert.equal(view.rows.get('main.js#run').block, '甲')
})
