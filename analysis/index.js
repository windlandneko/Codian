import { parse as toml } from 'smol-toml'
import { msg, localize } from '../i18n/index.js'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { clones } from './clones.js'
import { entries, isEntryConfig } from './entries.js'
import { history, hotspots } from './history.js'
import { drawings, iconOf, SYMBOLS } from './icons.js'
import { scripts } from './scripts.js'
import { smells } from './smells.js'
import { inlineMarkup, linkStyles, styles } from './styles.js'
import { fileType, readSources } from './languages.js'
import { shaders, shaderBundles } from './wgsl.js'

const SKIPPED =
  /(^|\/)(node_modules|bower_components|vendor|third_party|dist|build|out|coverage|\.[^/]+|__pycache__|venv)\//
const GENERATED = /\.min\.\w+$|\.d\.[cm]?ts$/
// 由工具或框架启动的文件，没人引用是正常的
const LAUNCHED =
  /(^|\/)(index\.html?|main\.\w+|manage\.py|setup\.py|conftest\.py|__main__\.py|[^/]*\.config\.\w+|\+[\w.]+)$|(^|\/)app\/(.*\/)?(page|layout|route|loading|error|not-found)\.[jt]sx?$|(^|\/)(tests?|__tests__|specs?|e2e|pages|routes|scripts|bin|examples?)\/|[._-](test|spec|stories)\.\w+$|(^|\/)test_[^/]*\.py$/

const TEST = /(^|\/)(tests?|__tests__|specs?|e2e)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]*\.py$/

export const isSource = (path) => !!fileType(path) && !SKIPPED.test(path) && !GENERATED.test(path)

export async function analyze(...args) {
  return localize(await collect(...args))
}

export async function collect(root, assets = new Set(), progress) {
  progress?.('查找项目文件')
  const paths = projectFiles(root, assets)
  const { files, texts, code, sheet, pages, scoped, templates, python, wgsl, trees } = readSources(
    root,
    paths.filter(isSource),
    progress,
  )
  // Python 解析和 Git 历史可以跟脚本分析并行。
  const pending = python.length ? rememberPython(root, python, texts, progress) : null
  const locate = locator(texts)
  const pendingHistory = history(root, texts)
  const graph = { project: basename(root), root, refs: [] }
  const uses = []
  const words = new Set()
  const packages = new Map()
  const remember = (list) => list.forEach((word) => words.add(word))
  const link = (from, path, line, type) => {
    const to = locate(path, from, pages.has(from))
    if (to && to !== from) graph.refs.push({ from, to, type, line, text: path })
    return to
  }

  const launch = entries(root, paths, texts, locate)
  for (const [path, part] of templates) {
    if (pages.has(path) && (code.has(path) || part.links.some((link) => link.type === '加载')))
      launch.sources.set(path, 'HTML')
    remember(part.words)
    for (const { path: target, line, type } of part.links) link(path, target, line, type)
    for (const use of part.selectors) uses.push({ from: path, file: path, type: '样式', ...use })
  }

  const bundles = wgsl.size ? shaderBundles(wgsl, locate) : null
  if (code.size) progress?.('初始化JS/TS编译器')
  const script = scripts(root, code, locate, scoped, launch.inspect, bundles?.visit, progress)
  graph.warnings = script.warnings
  graph.symbols = script.symbols
  graph.refs = graph.refs.concat(script.refs)
  uses.push(...script.classes.map(asStyle))
  inlineMarkup(root, paths, script.inline, uses, assets)
  remember(script.words)
  for (const [file, names] of script.packages) packages.set(file, [...names].sort())

  if (trees.size) {
    const { syntax } = await import('./syntax.js')
    await syntax(graph, trees, texts, script.exclusions, packages, progress)
  }
  if (bundles) shaders(graph, wgsl, bundles.groups)
  const scanned = await pending
  if (scanned) mergePython(graph, scanned, { launch, script, uses, packages, remember, locate })

  progress?.('合并依赖关系')
  const { variables, rules, colors } = readStyles(graph, sheet, uses, link)
  const missing = await linkStyles(graph, uses, { pages, scoped, variables, imports: script.imports })

  const { companions, recent, commits } = await pendingHistory
  graph.recentCommits = commits
  describe(graph, { files, templates, code, texts, launch, packages, script, scanned, recent })
  progress?.('检查重复代码和依赖')
  graph.smells = smells(graph, {
    rules,
    colors: script.colors.concat(colors),
    missing,
    words,
    clones: clones(texts, graph.files, script.exclusions),
    companions,
  })
  graph.hotspots = hotspots(graph)
  graph.icons = drawings(graph.files.map(({ icon }) => icon))
  return graph
}

function mergePython(graph, scanned, { launch, script, uses, packages, remember, locate }) {
  for (const [file, line] of Object.entries(scanned.dynamic)) launch.unresolved.set(file, line)
  for (const [file, patterns] of Object.entries(scanned.plugins)) launch.plugins(file, patterns)
  // 条数可能有十几万，展开成参数会超出上限
  graph.symbols = graph.symbols.concat(scanned.symbols)
  graph.refs = graph.refs.concat(scanned.refs)
  graph.warnings.push(...scanned.warnings)
  uses.push(...scanned.classes.map(asStyle))
  remember(scanned.words)
  for (const [file, ranges] of Object.entries(scanned.exclusions)) script.exclusions.set(file, ranges)
  for (const [file, names] of Object.entries(scanned.packages)) packages.set(file, names)
  for (const { from, file, path, line } of scanned.links) {
    const to = locate(path, file)
    if (to && to !== file) graph.refs.push({ from, to, type: '路径', line, text: path })
  }
}

function readStyles(graph, sheet, uses, link) {
  const variables = new Map()
  const rules = []
  const colors = []
  for (const [path, text] of sheet) {
    try {
      const part = styles(path, text)
      graph.symbols.push(...part.symbols)
      uses.push(...part.uses)
      rules.push(...part.rules)
      colors.push(...part.colors)
      for (const [id, scope] of part.variables) variables.set(id, scope)
      for (const { path: target, line, type } of part.loads) link(path, target, line, type)
    } catch (error) {
      graph.warnings.push({ file: path, line: error.line ?? 1, text: error.reason ?? error.message })
    }
  }
  return { variables, rules, colors }
}

function describe(graph, { files, templates, code, texts, launch, packages, script, scanned, recent }) {
  // 模板里直接写了名字的函数和变量，不能算没人用
  for (const symbol of graph.symbols) {
    const template = templates.get(symbol.file)?.words
    const kebab = symbol.name.replace(/\B[A-Z]/g, '-$&').toLowerCase() // Vue 里 vFocus 写作 v-focus
    if (template?.has(symbol.name) || template?.has(kebab)) symbol.external = true
    symbol.icon = SYMBOLS[symbol.kind]
    symbol.lines ??= symbol.end - symbol.line + 1
  }
  for (const file of scanned?.mains ?? []) launch.sources.set(file, '__main__')
  const standalone = new Set(scanned?.entries)
  const exporting = new Set(graph.symbols.filter(({ exposed }) => exposed).map(({ file }) => file))
  for (const [path, text] of texts) if (text.startsWith('#!')) launch.sources.set(path, 'shebang')
  graph.files = [...texts].map(([path, text]) => {
    const spec = files.get(path)
    const launched = launch.sources.has(path) || launch.possible.has(path) || LAUNCHED.test(path)
    // 顶层执行的 Python、没有导出声明的脚本可能单独运行，继续免于“未使用”检查。
    const implicit = !launched && (standalone.has(path) || (code.has(path) && !exporting.has(path)))
    return {
      path,
      ...spec,
      icon: iconOf(path, spec.icon),
      lines: spec.resource ? 0 : text.trimEnd().split('\n').length,
      entry: launched || implicit,
      implicitEntry: implicit ? (launch.barrels.has(path) ? 'barrel' : 'script') : undefined,
      manifest: spec.language !== 'Python' ? launch.manifest(path) : undefined,
      entrySource: launch.sources.get(path),
      possibleEntry: launch.possible.get(path),
      dynamicImport: launch.unresolved.get(path),
      test: TEST.test(path),
      changes: graph.recentCommits ? (recent.get(path) ?? 0) : undefined,
      packages: packages.get(path) ?? [],
      nested: script.nested.get(path) ?? scanned?.nested?.[path],
    }
  })
  if (graph.files.length > 1 && !graph.files.some((file) => file.entrySource && !file.test))
    launch.concerns.push(msg('未找到可确认的入口，已跳过入口可达性检查'))
  if (launch.concerns.length) graph.entryWarnings = [...new Set(launch.concerns)]
}

// Cargo 的本地依赖目录由项目配置指定。
function projectFiles(root, assets) {
  const paths = list(root)
  const config = ['config', 'config.toml'].map((file) => join(root, '.cargo', file)).find(existsSync)
  if (!config) return paths
  assets.add(config)
  let source
  try {
    source = toml(readFileSync(config, 'utf8')).source
  } catch {
    return paths
  }
  const dirs = new Set()
  for (const item of Object.values(source ?? {})) {
    if (typeof item.directory !== 'string') continue
    const dir = relative(root, resolve(root, item.directory))
    if (dir && !isAbsolute(dir) && dir.split(sep)[0] !== '..') dirs.add(dir)
  }
  if (!dirs.size) return paths
  return paths.filter((file) => {
    for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) if (dirs.has(dir)) return false
    return true
  })
}

function list(root) {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-coz', '--exclude-standard', '--deduplicate'], {
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
    })
    const paths = out.split('\0').filter((path) => path && existsSync(join(root, path)))
    if (paths.some(isSource)) return paths.sort()
  } catch {}
  return globSync(['**/*', '**/.knip.*'], {
    cwd: root,
    exclude: (path) => !isEntryConfig(path) && SKIPPED.test(path + '/'),
  })
    .filter((path) => statSync(join(root, path), { throwIfNoEntry: false })?.isFile())
    .sort()
}

function locator(texts) {
  const extensions = [
    '',
    '.js',
    '.ts',
    '.jsx',
    '.tsx',
    '.vue',
    '.svelte',
    '.css',
    '.scss',
    '/index.js',
    '/index.ts',
  ]
  return (path, from, page = false) => {
    path = path.replace(/[?#].*$/, '')
    if (!path || /^(\w+:|\/\/)/.test(path)) return
    const beside = join(dirname(from), path)
    const relative = /^\.\.?\//.test(path)
    const bases = relative
      ? [beside]
      : path.startsWith('/')
        ? [...(page ? [beside] : []), path.slice(1), 'public' + path]
        : /^[@~]\//.test(path)
          ? ['src/' + path.slice(2), path.slice(2)]
          : page
            ? [beside]
            : [beside, path]
    for (const base of bases) {
      for (const extension of extensions) {
        const hit = normalize(base + extension)
        if (texts.has(hit)) return hit
      }
      const partial = join(dirname(base), '_' + basename(base, '.scss') + '.scss')
      if (texts.has(partial)) return partial
    }
  }
}

// Python 源码未变时复用解析结果。
let last = { key: null, result: null }
function rememberPython(root, files, texts, progress) {
  const hash = createHash('sha1').update(root)
  for (const file of files) hash.update(file).update(texts.get(file))
  const key = hash.digest('hex')
  // 重新扫描时可能沿用还没跑完的 Python 子进程，进度转给当前扫描。
  if (last.key === key) last.progress = progress
  else {
    last = { key, progress }
    last.result = runPython(root, files, last)
  }
  return last.result
}

async function runPython(root, files, job) {
  const script = fileURLToPath(new URL('./python.py', import.meta.url))
  const args = ['-IB', script]
  const stdio = ['pipe', 'pipe', 'inherit']
  if (job.progress) {
    args.push('--progress')
    stdio.push('pipe')
  }
  const child = spawn('python3', args, { cwd: root, stdio })
  if (job.progress) {
    createInterface({ input: child.stdio[3] }).on('line', (line) => {
      const [stage, done, total] = line.split('\t')
      job.progress?.(stage, Number(done), Number(total))
    })
  }
  const failed = new Promise((_, reject) => child.on('error', reject))
  child.stdin.on('error', () => {}) // 启动失败时管道会断，原因已经由 error 事件给出
  child.stdin.end(JSON.stringify(files))
  try {
    const chunks = await Promise.race([Array.fromAsync(child.stdout), failed])
    const result = JSON.parse(Buffer.concat(chunks))
    if (result.error) throw new Error(result.error)
    return result
  } catch (error) {
    const text =
      error.code === 'ENOENT'
        ? msg('没有找到 python3，需要 Python 3.10+')
        : msg('Python 解析失败：{{error}}', { error: error.message })
    const warnings = [{ file: files[0], line: 1, text }]
    return {
      symbols: [],
      refs: [],
      links: [],
      classes: [],
      entries: [],
      nested: {},
      mains: [],
      dynamic: {},
      plugins: {},
      words: [],
      packages: {},
      exclusions: {},
      warnings,
    }
  }
}

const asStyle = (use) => ({ ...use, name: '.' + use.name, type: '样式' })
