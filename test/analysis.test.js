import { analyzeFiles } from './fixture.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'

async function analyzed(files) {
  const graph = await analyzeFiles(files)
  const links = (type) =>
    graph.refs.filter((ref) => !type || ref.type === type).map(({ from, to }) => `${from} > ${to}`)
  const smells = (kind) => graph.smells.filter((s) => s.kind === kind)
  const unused = smells('未使用').flatMap((s) => s.at)
  const missing = smells('缺少定义').flatMap((s) => s.members.map((m) => m.key))
  return { graph, links, smells, unused, missing }
}

test('JS：导入、别名、动态导入和 CommonJS 都能找到真正的声明', async () => {
  const { links } = await analyzed({
    'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./lib/*"]}}}',
    'lib/math.ts': 'export function add(a: number, b: number) { return a + b }\nexport const PI = 3',
    'lib/index.ts': "export { add as plus } from './math'",
    'old.js': 'function hello() {}\nmodule.exports = { hello }',
    'legacy.js': "const { hello } = require('./old')\nexports.start = function () { hello() }",
    'main.ts': `import { plus } from '@/index'
      export async function run() {
        const { PI } = await import('./lib/math')
        return plus(PI, 1)
      }`,
  })
  const found = links()
  assert.ok(found.includes('main.ts#run > lib/math.ts#add'))
  assert.ok(found.includes('main.ts#run > lib/math.ts#PI'))
  assert.ok(found.includes('legacy.js#start > old.js#hello'))
  assert.ok(found.includes('main.ts > lib/index.ts'))
})

test('Python：包内导入、实例方法、self 属性、同名局部变量', async () => {
  const { links } = await analyzed({
    'src/app/__init__.py': 'from .store import Store',
    'src/app/store.py':
      'class Base:\n  def close(self): pass\n\nclass Store(Base):\n  def load(self): return self.close()\n',
    'src/app/main.py': `from app import Store
from . import store
class App:
  def __init__(self, db: Store): self.db = db
  def run(self):
    self.db.load()
    store.Store().close()
def shadow(Store): return Store()`,
  })
  const calls = links('调用')
  assert.ok(calls.includes('src/app/main.py#App.run > src/app/store.py#Store.load'))
  assert.ok(calls.includes('src/app/main.py#App.run > src/app/store.py#Base.close'))
  assert.ok(calls.includes('src/app/store.py#Store.load > src/app/store.py#Base.close'))
  assert.ok(!links().some((link) => link.startsWith('src/app/main.py#shadow')))
})

test('Python：包在 __init__ 里导入子模块，外面经由包名使用', async () => {
  const { links, smells, unused } = await analyzed({
    'site/__init__.py': 'from . import court, lining\n',
    'site/court.py': 'from . import lining\n\ndef build(): return lining.wall()\n',
    'site/lining.py':
      'from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n  from .court import build\n\ndef wall(): return 1\n',
    'main.py':
      'import site\nfrom site import court\n\ndef run(): return site.lining.wall(), court.build()\n\nrun()\n',
  })
  const found = links()
  assert.ok(found.includes('site/__init__.py > site/court.py'))
  assert.ok(!found.includes('site/court.py > site/__init__.py'), '兄弟模块之间的导入不算依赖 __init__')
  assert.deepEqual(unused, [])
  assert.deepEqual(smells('循环依赖'), [], '只给类型用的导入不构成环')
})

test('CSS：组件用到的类名连到样式表，没用到的和写重的会报出来', async () => {
  const { links, smells, unused, missing } = await analyzed({
    'index.html':
      '<link rel="stylesheet" href="a.css"><div id="hero" class="page"><i id="control"></i></div><script type="module" src="./app.jsx"></script>',
    'app.jsx': [
      "const App = ({ on }) => <p className={on === 'yes' ? 'card on' : `size-${on}`} />",
      'start(<App />)',
      "log({class: 'item', className: 'label'})",
      "button(onClick, {className: 'action'})",
      "h('span', {class: 'badge'})",
    ].join('\n'),
    'a.css':
      '.page {}\n#hero {}\n.card { color: var(--ink) }\n.card { top: 0 }\n.on {}\n.badge {}\n.action {}\n.size-big {}\n.ghost {}\n:root { --ink: #112233; --idle: 1px }',
  })
  assert.ok(links('样式').includes('app.jsx > a.css#.action'))
  assert.ok(links('样式').includes('app.jsx > a.css#.badge'))
  assert.ok(links('样式').includes('app.jsx#App > a.css#.card'))
  assert.ok(links('样式').includes('index.html > a.css#.page'))
  assert.ok(links('样式').includes('index.html > a.css##hero'))
  assert.ok(links().includes('a.css#.card > a.css#--ink'))
  assert.deepEqual(unused.sort(), ['a.css#--idle', 'a.css#.ghost'])
  assert.equal(smells('样式重复').length, 1)
  assert.deepEqual(missing, [])
})

test('外部组件只认当前页面实际引用的导出及其生成的类，不能按包名或普通字符串放行', async () => {
  const { unused } = await analyzed({
    'node_modules/@sample/illustrations/package.json': JSON.stringify({
      type: 'module',
      exports: './index.js',
      sideEffects: false,
    }),
    'node_modules/@sample/illustrations/index.js': [
      'track("init", { className: "side-effect" })',
      'const wrap = render => render',
      'const Mark = wrap(({ data }) => h("svg", {',
      '  className: ["stamp", `shape-${data.slug}`].join(" "),',
      '  title: "caption", aliases: {class: "metadata"}',
      '}))',
      'const make = data => () => h(Mark, { data })',
      'export const Pen = /* @__PURE__ */ make({ slug: "ink" })',
      'export const Brush = /* @__PURE__ */ make({ slug: "oil" })',
      'export const Pencil = /* @__PURE__ */ make({ slug: "lead" })',
    ].join('\n'),
    'a.html': '<link rel="stylesheet" href="a.css"><script src="a.jsx"></script>',
    'a.jsx':
      "import { Pen as Write, Pencil } from '@sample/illustrations'\nconsole.log('shape-')\nrender(<Write />)",
    'a.css':
      '.stamp {} .shape-ink {} .shape-oil {} .shape-lead {} .shape-inkk {} .illustrations-junk {} .caption {} .metadata {} .side-effect {}',
    'b.html': '<link rel="stylesheet" href="b.css"><script src="b.jsx"></script>',
    'b.jsx': "import * as tools from '@sample/illustrations'\nrender(<tools.Brush />)",
    'b.css': '.shape-ink {} .shape-oil {}',
  })
  assert.deepEqual(unused.sort(), [
    'a.css#.caption',
    'a.css#.illustrations-junk',
    'a.css#.metadata',
    'a.css#.shape-inkk',
    'a.css#.shape-lead',
    'a.css#.shape-oil',
    'a.css#.side-effect',
    'b.css#.shape-ink',
  ])
})

test('外部样式表按实际导入和页面生效，普通路径字符串不能补齐缺少的类', async () => {
  const { unused, missing } = await analyzed({
    'node_modules/paints/package.json': '{"exports":{"./theme":"./theme.css"}}',
    'node_modules/paints/theme.css': '.accent {} .swatch {color:var(--paper)} :root{--paper:white}',
    'a.html': '<script src="a.js"></script><p class="swatch"></p>',
    'a.js': "import 'paints/theme'\nimport './a.css'",
    'a.css': '.local { color:var(--paper) } .local .accent {} .local .accentt {}',
    'b.html': '<link rel="stylesheet" href="b.css"><script src="b.js"></script><p class="swatch"></p>',
    'b.css': '.accent {}',
    'b.js': "console.log('paints/theme.css')",
  })
  assert.deepEqual(missing, [['b.html', '.swatch']])
  assert.deepEqual(unused.sort(), ['a.css#.accentt', 'a.css#.local', 'b.css#.accent'])
})

test('Vue：脚本、模板和样式合在一个文件里也能拆开看', async () => {
  const { graph, links, unused } = await analyzed({
    'main.ts': "import App from './App.vue'\nApp",
    'App.vue': [
      '<script setup lang="ts">',
      "import { load } from './load'",
      'const go = () => load()',
      '</script>',
      '<template><button class="go" :class="`go-${size}`" @click="go">x</button></template>',
      '<style>.go { top: 0 } .go-small { font-size: 10px }</style>',
    ].join('\n'),
    'load.ts': 'export const load = () => 1',
  })
  assert.ok(links('调用').includes('App.vue#go > load.ts#load'))
  assert.ok(links('样式').includes('App.vue > App.vue#.go'))
  assert.equal(graph.symbols.find(({ name }) => name === 'go').line, 3)
  assert.deepEqual(unused, [])
})

test('只关联真实资源路径，忽略对象键、拼接片段和错误目录下的同名文件', async () => {
  const { links, smells } = await analyzed({
    'main.js': [
      "const pages = { 'web/index.html': 1, ['computed.html']: 2 }",
      "pages['home.html']",
      'const file = `preview.js${suffix}`',
      "new URL('./worker.js', import.meta.url)",
      "new URL('./missing.js', import.meta.url)",
    ].join('\n'),
    'tools/paths.py': "from pathlib import Path\nREPORT = Path('archive') / 'index.html'",
    'tools/index.html': '<link rel="stylesheet" href="missing.css">',
    'web/index.html': '<main></main>',
    'web/missing.css': 'body {}',
    'preview.js': 'export const preview = 1',
    'home.html': '<div/>',
    'computed.html': '<div/>',
    'other/missing.js': 'export const other = 1',
    'worker.js': "import './main.js'\npostMessage(1)",
  })
  assert.deepEqual(smells('循环依赖'), [])
  assert.deepEqual(links('路径'), ['main.js > worker.js'])
  assert.deepEqual(links('样式'), [])
})

test('SCSS 变量不能指向同名的 JavaScript 函数', async () => {
  const { links, missing } = await analyzed({
    'theme.js': 'export function $tone() {}',
    'app.scss': '.title { color: $tone }',
  })
  assert.deepEqual(links(), [])
  assert.deepEqual(missing, [['app.scss', '$tone']])
})

test('同名类的成员保留各自的声明 ID', async () => {
  const { graph } = await analyzed({
    'models.ts':
      'namespace A { export class Box { open(){} } }\nnamespace B { export class Box { open(){} } }',
  })
  const methods = graph.symbols.filter((symbol) => symbol.member === 'open')
  assert.equal(new Set(methods.map((m) => m.owner)).size, 2)
})

test('独立页面同名变量不串联，共享样式在两页解析结果不同时不猜归属', async () => {
  const { graph } = await analyzed({
    'canvas/index.html':
      '<link href="/theme.css" rel="stylesheet"><script src="boot.js"></script><a href="../matrix/index.html">矩阵</a>',
    'canvas/theme.css': 'body { --ink:black }',
    'canvas/boot.js': "export function boot(){return import('./panel.js')}",
    'canvas/panel.js': "import './panel.css'",
    'canvas/panel.css': '@import url(../shared.css); .panel {color:var(--ink)}',
    'matrix/index.html':
      '<link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="../shared.css">',
    'matrix/theme.css': ':root { --ink:white }',
    'shared.css': '.shared { color:var(--ink) }',
    'unknown.css': '.orphan { color:var(--ink) }',
  })
  assert.deepEqual(
    graph.refs.filter((r) => r.text === '--ink').map((r) => [r.from, r.to]),
    [['canvas/panel.css#.panel', 'canvas/theme.css#--ink']],
  )
})

test('CSS 变量只沿已知的 DOM 祖先继承，组件局部样式不泄漏到页面', async () => {
  const { links } = await analyzed({
    'index.html':
      '<link rel="stylesheet" href="a.css"><link rel="stylesheet" href="b.css"><script src="main.js"></script><div class="panel"><span class="child"></span></div><p class="other"></p>',
    'main.js': "import './App.vue'",
    'App.vue': '<template><p class="other"></p></template><style scoped>.other {display:block}</style>',
    'a.css': '.panel { --ink: black }',
    'b.css': '.child { color:var(--ink) } .other { color:var(--ink) }',
  })
  assert.ok(links().includes('b.css#.child > a.css#--ink'))
  assert.ok(!links().includes('b.css#.other > a.css#--ink'))
  assert.ok(!links().includes('index.html > App.vue#.other'))
})

test('调用方填充新建数据不提示，改共享对象和带方法的对象仍提示', async () => {
  const { graph, smells } = await analyzed({
    'data.js': `export const create = () => ({ index: 0 })
      const shared = { current: 0 }
      export function reuse() { return shared }
      export function controller() { return { active: true, stop() { this.active = false } } }`,
    'app.js': `import { create, reuse, controller } from './data.js'
      const draft = create()
      draft.index++
      const view = reuse()
      view.current++
      const service = controller()
      service.active = false`,
  })
  assert.deepEqual(
    graph.refs.filter((r) => r.writeContext).map((r) => r.property),
    ['index'],
  )
  assert.equal(smells('跨文件改写')[0].value, 2)
})

test('只弱化原模块调用的空回调注册，覆盖实际方法仍提示', async () => {
  const { graph, smells } = await analyzed({
    'source.js': `export const hooks = { notify() {}, save() { return 1 }, unused() {} }
      export function fire() { hooks.notify(); hooks.save() }`,
    'app.js': `import { hooks } from './source.js'
      hooks.notify = () => 1
      hooks.save = () => 2
      hooks.unused = () => 3`,
    'mock.test.js': "import { hooks } from './source.js'\nhooks.save = () => 0",
  })
  assert.deepEqual(
    graph.refs.filter((r) => r.writeContext).map((r) => r.property),
    ['notify'],
  )
  assert.ok(graph.refs.some((r) => r.type === '写入' && r.from === 'mock.test.js' && r.property === 'save'))
  assert.equal(smells('跨文件改写').length, 1)
  assert.equal(smells('跨文件改写')[0].value, 2)
})

test('Python 按作用域追踪函数内的导入，推导式和嵌套函数的同名变量不串联', async () => {
  const { links, unused } = await analyzed({
    'lib.py': "def run(): pass\ndef save(): pass\ndef public(): pass\n__all__ = ['public']",
    'other.py': 'def run(): pass\ndef save(): pass',
    'main.py': `from lib import run
import other
def work():
  from lib import save as commit
  def later(run):
    return run()
  return run(), commit(), [run() for run in tasks]
def load():
  import other as lib
  lib.run()
def unrelated(save):
  return save()
work()
load()`,
  })
  assert.deepEqual(
    links('调用').filter((link) => link.startsWith('main.py#')),
    ['main.py#work > lib.py#run', 'main.py#work > lib.py#save', 'main.py#load > other.py#run'],
  )
  assert.deepEqual(unused.sort(), ['other.py#save'])
})

test('未使用先报告整份文件，公开清单与交给动态消费者的模块保留', async () => {
  const { unused } = await analyzed({
    'main.py': "import events\nimport data\nprint(getattr(events, 'send')(), data.total)",
    'events.py': 'def send(): pass',
    'data.py': "total = 1\npublic = 2\n__all__ = ['public']",
    'unused.py': 'x = 1\ny = 2',
  })
  assert.deepEqual(unused.sort(), ['unused.py'])
})

test('插入 DOM 的原文关联当前页样式，图片网址、未插入的文本和其他页面不混用', async () => {
  const { links, unused } = await analyzed({
    'index.html': '<link rel="stylesheet" href="./a.css"><script type="module" src="./app.js"></script>',
    'other.html': '<link rel="stylesheet" href="./b.css">',
    'a.css': '.badge{} #title{} .image{} .unused{}',
    'b.css': '.badge{}',
    'app.js':
      "import badge from './badge.svg?raw'\nimport icon from './icon.svg'\nimport text from './text.svg?raw'\nroot.innerHTML = `<p>${badge}</p>`\nroot.insertAdjacentHTML('beforeend', icon)\nconsole.log(text)",
    'badge.svg': '<svg class="badge"><text id="title"></text></svg>',
    'icon.svg': '<svg class="image"/>',
    'text.svg': '<svg class="unused"/>',
  })
  assert.deepEqual(links('样式').sort(), ['app.js > a.css##title', 'app.js > a.css#.badge'])
  assert.deepEqual(unused.sort(), ['a.css#.image', 'a.css#.unused', 'b.css#.badge'])
})

test('相近颜色按同一属性或脚本声明比较，共用色不串组也不遮住有效组', async () => {
  const { smells } = await analyzed({
    'main.js':
      "const palette = ['#343434', '#353535', '#363636']\nconst accent = '#717171'\nconsole.log(palette, accent)",
    'theme.css':
      'a{border-color:#111111;color:#121212}b{border-color:#121212;color:#131313}i{color:#141414;background:#727272;box-shadow:0 0 1px #737373}',
  })
  const colors = smells('颜色相近').map((s) => s.text)
  assert.deepEqual(colors.sort(), ['#121212 #131313 #141414', '#343434 #353535 #363636'])
})

test('Python 命名空间包按显式导入链解析，实例保存类不算改写原类', async () => {
  const { graph, links, smells } = await analyzed({
    'pkg/layers/model.py': 'class Model: pass\nsize = 2',
    'pkg/tools/work.py': 'def work(): return 1',
    'main.py': `import pkg.layers.model
import pkg.tools.work
class App:
  def __init__(self):
    self.model = pkg.layers.model.Model
  def run(self):
    return pkg.tools.work.work()
pkg.layers.model.size = 3
App().run()`,
  })
  assert.ok(links('调用').includes('main.py#App.run > pkg/tools/work.py#work'))
  assert.ok(links('引用').includes('main.py#App.__init__ > pkg/layers/model.py#Model'))
  assert.deepEqual(links('写入'), ['main.py > pkg/layers/model.py#size'])
  assert.equal(smells('跨文件改写').length, 1)
  assert.ok(graph.refs.every(({ to }) => to !== 'pkg' && to !== 'pkg/layers'))
})

test('CSS Modules 按导入绑定识别点号和静态下标，忽略遮蔽变量与动态下标', async () => {
  const { links } = await analyzed({
    'cards.module.css': '.card {} .tile {} .ghost {} .key {}',
    'app.jsx': `export function App(key) {
      return <div className={styles['tile']}>{styles.card}{styles[key]}</div>
    }
    import styles from './cards.module.css'
    export function Other(styles) { return <p className={styles['ghost']}>{styles.ghost}</p> }`,
  })
  assert.deepEqual(links('样式').sort(), [
    'app.jsx#App > cards.module.css#.card',
    'app.jsx#App > cards.module.css#.tile',
  ])
})

test('Python 菱形继承优先命中后一个基类的覆盖，不跳到共同祖先', async () => {
  const { links } = await analyzed({
    'base.py': 'class A:\n  def work(self): pass\nclass B(A): pass',
    'extra.py': 'from base import A\nclass C(A):\n  def work(self): pass',
    'main.py': 'from base import B\nfrom extra import C\nclass D(B, C): pass\nD().work()',
  })
  assert.ok(links('调用').includes('main.py > extra.py#C.work'))
  assert.ok(!links('调用').includes('main.py > base.py#A.work'))
})
