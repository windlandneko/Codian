import { t } from '../i18n/index.js'
import { blankBoard } from './format.js'
import { project } from './project.js'

const HUES = ['blue', 'orange', 'green', 'purple', 'cyan', 'yellow']
const LISTED = 30

export function draft(graph, title = graph.project) {
  const pathsOf = (files) => files.map(({ path }) => path)
  const tests = pathsOf(graph.files.filter(({ test }) => test))
  const code = pathsOf(graph.files.filter(({ test }) => !test))
  const groups = divide(code)
  if (tests.length) groups.push({ title: t('测试'), files: tests, patterns: tests })
  const frames = enclose(groups)

  const blocks = groups.map(({ title, files, patterns, frame }) => ({
    id: title,
    title,
    note: '',
    frame,
    items: (files.length <= LISTED ? files : patterns).map((pattern) => ({
      type: 'entry',
      pattern,
      note: '',
    })),
  }))
  const board = { ...blankBoard(title), frames, blocks }
  const sent = new Map()
  for (const { from, weight } of project(graph, board).bundles) sent.set(from, (sent.get(from) ?? 0) + weight)
  const heaviest = [...sent].sort((a, b) => b[1] - a[1]).slice(0, HUES.length)
  heaviest.forEach(([id], i) => (blocks.find((block) => block.id === id).color = HUES[i]))
  return board
}

// 同一目录下的多张卡片放进一个模块，卡片名就不必重复上级目录
function enclose(groups) {
  const parentOf = ({ folder = '', title }) =>
    title + '/' === folder ? folder.split('/').slice(0, -2).join('/') : ''
  const parents = Map.groupBy(groups, parentOf)
  const taken = new Set(groups.map(({ title }) => title))
  const frames = []
  for (const [parent, own] of parents) {
    if (!parent || own.length < 3 || own.length === groups.length) continue
    const itself = groups.find(({ title }) => title === parent)
    for (const group of [...(itself ? [itself] : []), ...own]) {
      group.frame = parent
      const short = group.title.split('/').at(-1)
      if (!taken.has(short)) taken.add((group.title = short))
    }
    frames.push({ id: parent, title: parent, note: '' })
  }
  return frames
}

const ENOUGH = 20
const COMFORTABLE = 14

function divide(paths) {
  const groups = split(paths, '')
  const settled = new Set()
  while (true) {
    const nested = ({ folder, files }) => files.some((path) => path.slice(folder.length).includes('/'))
    const [largest] = groups
      .filter((group) => group.files.length > COMFORTABLE && !settled.has(group) && nested(group))
      .sort((a, b) => b.files.length - a.files.length)
    if (!largest) return groups
    const parts = split(largest.files, largest.folder)
    if (parts.length < 2 || groups.length + parts.length > ENOUGH) settled.add(largest)
    else groups.splice(groups.indexOf(largest), 1, ...parts)
  }
}

function split(paths, folder) {
  const direct = paths.filter((path) => !path.slice(folder.length).includes('/'))
  const inner = Map.groupBy(
    paths.filter((path) => !direct.includes(path)),
    (path) => folder + path.slice(folder.length).split('/')[0] + '/',
  )
  // 只有一个子目录就直接进去，例如所有代码都在 src/ 里
  if (inner.size === 1 && !direct.length) return split(paths, [...inner.keys()][0])
  const groups = []
  const rest = [...direct]
  for (const [name, files] of inner) {
    if (files.length < 2) rest.push(...files)
    else groups.push({ title: name.slice(0, -1), folder: name, files, patterns: [name + '**'] })
  }
  // 剩下的零散文件不再往下拆，所以 folder 指向一个不会再有下级的位置
  if (rest.length)
    groups.unshift({
      title: folder.slice(0, -1) || t('根目录'),
      folder: folder || './',
      files: rest.sort(),
      patterns:
        direct.length > LISTED ? [folder + '*', ...rest.filter((path) => !direct.includes(path))] : rest,
    })
  return groups
}
