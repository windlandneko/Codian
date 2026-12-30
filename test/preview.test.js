import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse } from '../board/format.js'
import { brief } from '../board/report.js'
import { layout } from '../board/layout.js'
import { matrixOf } from '../board/matrix.js'
import { preview, project } from '../board/project.js'

const graph = {
  project: 'demo',
  files: ['ui/start.js', 'ui/widget.js', 'ui/outside.js', 'plugins/tool.js'].map((path) => ({
    path,
    lines: 12,
  })),
  symbols: [
    ['ui/start.js', 'start'],
    ['ui/widget.js', 'Widget'],
    ['ui/widget.js', 'Widget.draw', { owner: 'ui/widget.js#Widget', member: 'draw' }],
    ['ui/widget.js', 'helper'],
    ['plugins/tool.js', 'run'],
    ['plugins/tool.js', 'secret'],
  ].map(([file, name, fields]) => ({ id: file + '#' + name, file, name, line: 3, ...fields })),
  refs: [
    ['ui/start.js#start', 'ui/widget.js#Widget.draw'],
    ['ui/start.js#start', 'ui/widget.js#helper'],
    ['ui/start.js', 'ui/widget.js#helper'],
    ['ui/widget.js#Widget.draw', 'plugins/tool.js#run'],
    ['ui/widget.js#helper', 'plugins/tool.js#secret'],
    ['ui/widget.js#helper', 'ui/outside.js'],
  ].map(([from, to]) => ({ from, to, type: '调用', line: 1 })),
  smells: [],
}

const board = parse(`# 总览
- ui/start.js#start -> ui/widget.js#helper : 辅助函数
- ui/start.js -> ui/widget.js : 加载
## 其他
- ui/outside.js
# 页面
## 页面 {blue @830,510 w700 fold}
\`\`\`rules
{"depends":["控件"]}
\`\`\`
- ui/**
- -> 控件 : 渲染
- -> 其他
## 控件 {red @15,80}
- ui/widget.js#Widget
- plugins/tool.js#run
`)

test('模块独立排版，沿用总览的归属、规则和内部连线，临时拖动不改总览', () => {
  const overview = project(graph, board)
  const before = layout(overview)
  const view = preview(overview, overview.board.frames[0].preview)
  assert.equal(view.rowFor('ui/outside.js'), undefined)
  assert.equal(view.rowFor('ui/widget.js#Widget.draw'), 'ui/widget.js#Widget')
  assert.deepEqual(
    view.issues.map(({ to }) => to),
    ['其他'],
  )
  assert.deepEqual(
    view.links.map(({ item }) => item.note),
    ['辅助函数', '加载', '渲染'],
  )
  const [first] = layout(view)
  assert.notEqual(first.width, 700)
  const [moved] = layout(view, { positions: new Map([['页面', [48, 42]]]) })
  assert.deepEqual([moved.x, moved.y], [48, 42])
  assert.deepEqual(layout(overview), before)
})

test('单列符号预览只带所属成员，矩阵不混入同文件的其他依赖', () => {
  const overview = project(graph, board, { expanded: new Map([['ui/widget.js', true]]) })
  const frame = preview(overview, overview.board.frames[0].preview)
  const view = preview(overview, frame.blocks[1].preview)
  assert.ok(!frame.blocks[0].rows.some((row) => row.id === 'ui/widget.js#Widget'))
  assert.deepEqual(
    [...view.rows.keys()],
    ['ui/widget.js#Widget', 'ui/widget.js#Widget.draw', 'plugins/tool.js#run'],
  )
  for (const part of [frame, view]) {
    const { files, cells } = matrixOf(part)
    const pair = cells.find(
      ({ i, j }) => files[i].path === 'ui/widget.js' && files[j].path === 'plugins/tool.js',
    )
    assert.equal(pair.weight, 1)
  }
})

test('卡片按真实引用展开文件和符号，保留手动连线端点，隐藏空顶层后仍能定位文件', () => {
  const overview = project(graph, board)
  const view = preview(overview, overview.blocks[1].preview)
  assert.equal(view.rowFor('ui/widget.js'), undefined)
  assert.deepEqual(view.locate('ui/widget.js'), { type: 'block', id: 'ui/widget.js' })
  assert.equal(view.rowFor('ui/widget.js#Widget.draw'), undefined)
  assert.deepEqual(view.links[0].from, { type: 'row', id: 'ui/start.js#start' })
  assert.deepEqual(view.links[0].to, { type: 'row', id: 'ui/widget.js#helper' })
  assert.equal(view.links.length, 2)
})

test('多个卡片各列同一文件的部分符号时，优先定位可见行，矩阵只占一列', () => {
  const source = parse('# 图\n# 模块\n## 甲 {fold}\n- plugins/tool.js#secret\n## 乙\n- plugins/tool.js#run')
  const overview = project(graph, source)
  const view = preview(overview, overview.board.frames[0].preview)
  assert.deepEqual(view.locate('plugins/tool.js'), { type: 'row', id: 'plugins/tool.js#run' })
  assert.equal(matrixOf(view).files.length, 1)
})

test('提示词只带选中符号的依赖，多选时省略明细', () => {
  const overview = project(graph, board)
  const text = brief(overview, [{ type: 'row', id: 'ui/widget.js#Widget.draw' }], '设计图')
  assert.match(text, /widget\.js:3/)
  assert.match(text, /tool\.js/)
  assert.doesNotMatch(text, /outside\.js/)
  const all = graph.symbols.map(({ id }) => ({ type: 'row', id }))
  assert.doesNotMatch(brief(overview, all, '设计图'), /secret|outside\.js/)
})
