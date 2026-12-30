import { fixture } from './fixture.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { history, hotspots } from '../analysis/history.js'
import { analyze } from '../analysis/index.js'
import { topHotspots } from '../board/report.js'

test('历史只计文件的实质修改，忽略初建、空白和一次涉及过多文件的提交', async () => {
  const { root, write } = fixture()
  const git = (args, input) => execFileSync('git', ['-C', root, ...args], { input })
  git(['init', '-q', '-b', 'sample'])
  const file = '业务/带 空格.js'
  const known = new Set([file])
  assert.equal((await history(root, known)).commits, 0)
  const revisions = ['x=1', 'x = 1', 'x = 2', 'x=3', 'x=4', 'x=5']
  const batch = Array.from({ length: 20 }, (_, i) => `M 100644 inline ${i}.txt\ndata 1\nx\n`).join('')
  git(
    ['fast-import', '--quiet'],
    revisions
      .map(
        (text, i) =>
          `commit refs/heads/sample\ncommitter Test <test@example.org> ${i + 1} +0000\ndata 1\nz\n` +
          `M 100644 inline ${file}\ndata ${text.length}\n${text}\n` +
          (i === 4 ? batch : '') +
          '\n',
      )
      .join(''),
  )
  write(file, revisions.at(-1))
  const graph = await analyze(root)
  assert.equal(graph.recentCommits, revisions.length)
  assert.equal(graph.files[0].changes, 3)
  assert.deepEqual(graph.hotspots, [])
})

test('热点取每个文件最复杂的函数，结合变更、耦合和实际引用，排除测试和孤立指标', () => {
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((path, i) => ({
    path,
    test: path === 'f',
    changes: [4, 4, 7, 1, 100, 200, 3, 3, 3][i],
  }))
  const symbols = files.map(({ path }, i) => ({
    id: path + '#run',
    name: 'run',
    file: path,
    line: 1,
    cognitive: [2, 30, 20, 70, 5, 100, 18, 17, 16][i],
  }))
  symbols[0].nested = [{ id: 'a#run.step', name: 'step', line: 4, cognitive: 30 }]
  const refs = ['d', 'f'].map((from) => ({ from, to: 'b' }))
  const smells = [{ kind: '变更耦合', at: ['a', 'e'] }]
  const graph = { files, symbols, refs, smells, recentCommits: 300 }
  const ranked = hotspots(graph)
  assert.deepEqual(
    ranked.map((r) => r.file),
    ['c', 'a', 'b', 'g', 'h', 'i'],
  )
  assert.equal(ranked[1].symbol, 'a#run.step')
  assert.equal(ranked[1].line, 4)
  assert.deepEqual(ranked[1].coupled, ['e'])
  assert.equal(ranked[2].dependents, 1)
  assert.deepEqual(hotspots({ ...graph, recentCommits: 0 }), [])
  const expanded = { hotspots: ranked }
  assert.equal(topHotspots(expanded).length, 5)
  assert.deepEqual(
    topHotspots(expanded, (file) => file === 'i'),
    [ranked[5]],
  )
})
