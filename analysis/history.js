import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { indexOf } from '../board/graph.js'

const DEPTH = 3000
const WINDOW = 300
const SWEEP = 20 // 大批量整理不说明文件之间有关系

async function log(root, ...args) {
  const options = [
    '-C',
    root,
    'log',
    '--no-merges',
    '--relative',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    '-z',
    '--format=%x00%H',
  ]
  const result = await promisify(execFile)('git', [...options, ...args], {
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
    maxBuffer: 1 << 28,
  }).catch(() => null)
  if (!result?.stdout) return []
  // 提交之间两个 NUL，文件之间一个。仅提交头后有换行，路径本身也可能含换行。
  return result.stdout
    .slice(1, -1)
    .split('\0\0')
    .map((commit) => commit.replace('\0\n', '\0').split('\0'))
}

const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)

export async function history(root, known) {
  const all = await log(root, '--name-only', '-n', String(DEPTH))
  const changes = new Map()
  const pairs = new Map()
  const inspect = []
  const commits = Math.min(WINDOW, all.length)
  for (const [i, [sha, ...paths]] of all.entries()) {
    const files = paths.filter((path) => known.has(path)).sort()
    if (i < commits && paths.length <= SWEEP && files.length) inspect.push(sha)
    for (const file of files) bump(changes, file)
    if (files.length > SWEEP) continue
    files.forEach((a, i) => files.slice(i + 1).forEach((b) => bump(pairs, a + '\0' + b)))
  }
  const companions = [...pairs].map(([key, times]) => {
    const files = key.split('\0')
    return { files, times, share: times / Math.min(...files.map((file) => changes.get(file))) }
  })

  // 只对窗口内的小提交展开差异。排除创建、删除、二进制、仅权限和空白变化。
  const recent = new Map()
  if (inspect.length) {
    const stats = await log(
      root,
      '--no-walk',
      '--numstat',
      '--diff-filter=M',
      '--ignore-all-space',
      ...inspect,
    )
    for (const [, ...rows] of stats)
      for (const row of rows) {
        const match = row.match(/^(\d+)\t(\d+)\t(.+)$/s)
        if (match && +match[1] + +match[2] && known.has(match[3])) bump(recent, match[3])
      }
  }
  return { companions, recent, commits }
}

// 热点按文件排序，次数属于文件，最高复杂度函数提供排查起点。名次不计入诊断。
export function hotspots(graph) {
  if (!graph.recentCommits) return []
  const index = indexOf(graph)
  const peaks = new Map()
  for (const fn of index.functions) {
    const { file, cognitive } = fn
    const { changes, test } = index.files.get(file)
    if (cognitive <= 15 || changes < 3 || test) continue
    if (!peaks.has(file) || cognitive > peaks.get(file).cognitive) peaks.set(file, fn)
  }
  const coupled = new Map([...peaks.keys()].map((file) => [file, []]))
  for (const {
    kind,
    at: [a, b],
  } of graph.smells)
    if (kind === '变更耦合') {
      coupled.get(a)?.push(b)
      coupled.get(b)?.push(a)
    }
  const ranked = [...peaks.values()].map(({ file, id, name, at, line, cognitive }) => {
    return {
      file,
      symbol: id,
      name,
      at,
      line,
      cognitive,
      changes: index.files.get(file).changes,
      dependents: index.dependents(file),
      coupled: coupled.get(file),
    }
  })
  return ranked.sort(
    (a, b) =>
      b.changes * b.cognitive - a.changes * a.cognitive ||
      b.coupled.length - a.coupled.length ||
      b.dependents - a.dependents ||
      a.file.localeCompare(b.file),
  )
}
