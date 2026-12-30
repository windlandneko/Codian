import { analyzeFiles } from './fixture.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'

async function scan(files) {
  const graph = await analyzeFiles(files)
  assert.deepEqual(graph.warnings, [])
  return {
    graph,
    file: (path) => graph.files.find((file) => file.path === path),
    islands: graph.smells.filter((item) => item.kind === '入口不可达'),
  }
}

test('入口走不到的环和链分别成组，根节点不随下游扩展变化，单文件留给未使用', async () => {
  const { graph, islands } = await scan({
    'package.json': '{"main":"start"}',
    'start.js': "export * from './live.js'",
    'live.js': "import './start.js'",
    'b.js': "import './a.js'",
    'a.js': "import './b.js'\nimport './0-leaf.js'",
    '0-leaf.js': 'export const leaf = 0',
    'head.js': "export * from './child.js'",
    'child.js': 'export const end = 1',
    'solo.js': 'export const alone = 2',
  })
  assert.deepEqual(
    islands.map(({ at, roots }) => [at, roots]),
    [
      [['0-leaf.js', 'a.js', 'b.js'], ['a.js']],
      [['child.js', 'head.js'], ['head.js']],
    ],
  )
  const unused = graph.smells.filter((item) => item.kind === '未使用').flatMap((item) => item.at)
  assert.ok(unused.includes('solo.js'))
  assert.ok(!unused.includes('head.js') && !unused.includes('child.js#end'))
})

test('静态入口和动态加载按实际范围展开，解析不了的配置与导入保留位置', async () => {
  const { graph, file, islands } = await scan({
    '.knip.jsonc': `{
      // production
      "entry": ["boot.ts!", "public.css"],
      "workspaces": { "packages/*": { "entry": "entry/*.ts" } },
    }`,
    'public.css': '.external-only {}',
    'packages/a/package.json': '{}',
    'packages/a/entry/view.ts': 'export const view = true',
    'outside/package.json': '{}',
    'outside/knip.ts': "throw new Error('must not run')",
    'outside/index.ts': "export * from './library'",
    'outside/library.ts': 'export const y = 1',
    'extra/package.json': '{"knip":{"entry":["visible.ts"]}}',
    'extra/visible.ts': 'export const visible = true',
    'bad/package.json': '{"knip":{"entry":[false]}}',
    'boot.ts': [
      "import.meta.glob(['./parts/*.ts', '!./parts/skip.ts'])",
      'export const load = id => import(`./modes/${id}.ts`)',
      'export const other = path => import(path)',
    ].join('\n'),
    'modes/fast.ts': 'export const fast = true',
    'parts/in.ts': "export const included = import.meta.glob('./data/*.png')",
    'parts/skip.ts': "export * from '../unused'",
    'unused.ts': 'export const x = 1',
  })
  assert.equal(file('boot.ts').entrySource, '.knip.jsonc')
  assert.ok(!graph.smells.some((s) => s.at.includes('public.css#.external-only')))
  assert.equal(file('packages/a/entry/view.ts').entrySource, '.knip.jsonc')
  assert.equal(file('extra/visible.ts').entrySource, 'extra/package.json')
  assert.equal(file('parts/in.ts').possibleEntry, 'boot.ts')
  assert.equal(file('parts/in.ts').dynamicImport, undefined)
  assert.equal(file('modes/fast.ts').possibleEntry, 'boot.ts')
  assert.equal(file('boot.ts').dynamicImport, 3)
  assert.match(graph.entryWarnings[0], /bad\/package\.json/)
  assert.match(graph.entryWarnings[1], /outside\/knip\.ts/)
  assert.deepEqual(
    islands.map(({ at }) => at),
    [['parts/skip.ts', 'unused.ts']],
  )
})

test('Python 静态导入、交给文件加载器的清单和 glob 能保护插件，别的文件不受影响', async () => {
  const { graph, file, islands } = await scan({
    'run.py': `from importlib.util import spec_from_file_location as spec
from importlib import import_module as load

def plugin(name):
  return spec('choice', name)

def start():
  import glob
  from os import path
  folder = path.join(path.dirname(__file__), 'pkg')
  names = ['first.py']
  for item in names:
    plugin(path.join(folder, item))
  for item in glob.glob(path.join(folder, 'hook_*.py')):
    plugin(item)
  path.join(folder, 'other.py')
  load('pkg.literal')

if __name__ == '__main__':
  start()`,
    'pkg/first.py': 'import shared',
    'pkg/hook_x.py': 'import shared',
    'pkg/literal.py': 'import shared',
    'known.py': "import importlib.util as util\nutil.spec_from_file_location('fixed', 'pkg/fixed.py')",
    'pkg/fixed.py': 'import shared',
    'pkg/shared.py': 'x = 1',
    'pkg/other.py': 'import helper',
    'pkg/helper.py': 'x = 2',
    'left.js': "export * from './right.js'",
    'right.js': 'export const right = 1',
  })
  assert.equal(file('run.py').entrySource, '__main__')
  assert.ok(graph.refs.some((ref) => ref.type === '加载' && ref.to === 'pkg/literal.py'))
  assert.equal(file('known.py').dynamicImport, undefined)
  assert.equal(file('pkg/fixed.py').possibleEntry, 'known.py')
  assert.equal(file('pkg/first.py').possibleEntry, 'run.py')
  assert.equal(file('pkg/hook_x.py').possibleEntry, 'run.py')
  assert.deepEqual(
    islands.map(({ at }) => at),
    [['pkg/helper.py', 'pkg/other.py']],
  )
})

test('只有启动守卫的文本时不推断整库不可达，CommonJS 真守卫可以启动检查', async () => {
  const library = {
    'public.js': "export * from './core.js'",
    'core.js': "export const label = 'import.meta.main'",
  }
  const bare = await scan({
    ...library,
    'shadow.js': 'export function run(require, module) { if (require.main === module) start() }',
  })
  assert.deepEqual(bare.islands, [])
  assert.match(bare.graph.entryWarnings[0], /已跳过入口可达性检查/)
  const app = await scan({
    ...library,
    'run.cjs': 'if (module === require.main) start()\nmodule.exports = {}',
  })
  assert.deepEqual(
    app.islands.map(({ roots }) => roots),
    [['public.js']],
  )
})
