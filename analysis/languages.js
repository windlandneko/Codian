import { readFileSync, statSync } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { markup } from './markup.js'

// 文件名和扩展名只在这里注册。资源参与文件引用，不作为源码计行。
const types = new Map()
function register(language, parser, paint, icon, keys, { binary, grammar, config } = {}) {
  const resource = parser === 'resource'
  const skipUsage = resource || parser === 'file' || parser === 'wgsl' || parser === 'tree'
  const spec = { language, parser, paint, icon: 'file-type-' + icon, resource, binary, grammar, skipUsage }
  for (const key of keys) types.set(key, { spec, read: !resource || config })
}

register('JavaScript', 'script', 'yellow', 'js-official', ['.js', '.mjs', '.cjs'])
register('JavaScript', 'script', 'yellow', 'reactjs-official', ['.jsx'])
register('TypeScript', 'script', 'blue', 'typescript-official', ['.ts', '.mts', '.cts'])
register('TypeScript', 'script', 'blue', 'reactts-official', ['.tsx'])
register('Python', 'python', 'green', 'python', ['.py'])
register('HTML', 'markup', 'orange', 'html', ['.html', '.htm'])
register('Vue', 'markup', 'cyan', 'vue', ['.vue'])
register('Svelte', 'markup', 'red', 'svelte', ['.svelte'])
for (const type of ['css', 'scss', 'less']) register('CSS', 'style', 'purple', type, ['.' + type])
register('WGSL', 'wgsl', 'cyan', 'wgsl', ['.wgsl'])
register('Rust', 'tree', 'orange', 'rust', ['.rs'], { grammar: 'rust' })
register('Go', 'tree', 'cyan', 'go', ['.go'], { grammar: 'go' })
register('Java', 'tree', 'red', 'java', ['.java'], { grammar: 'java' })
register('C', 'tree', 'blue', 'c', ['.c'], { grammar: 'c' })
register('C/C++', 'tree', 'purple', 'cheader', ['.h'], { grammar: 'cpp' })
register('C++', 'tree', 'blue', 'cpp', ['.cpp', '.cc', '.cxx', '.C', '.cppm', '.ixx'], { grammar: 'cpp' })
register('C++', 'tree', 'purple', 'cppheader', ['.hpp', '.hh', '.hxx', '.inl', '.tpp'], { grammar: 'cpp' })
register('Zig', 'tree', 'orange', 'zig', ['.zig'], { grammar: 'zig' })
register('C#', 'tree', 'purple', 'csharp', ['.cs'], { grammar: 'c_sharp' })
register('Kotlin', 'tree', 'purple', 'kotlin', ['.kt', '.kts'], { grammar: 'kotlin' })
register('Swift', 'tree', 'orange', 'swift', ['.swift'], { grammar: 'swift' })
register('Lua', 'tree', 'blue', 'lua', ['.lua'], { grammar: 'lua' })
register('Dart', 'tree', 'cyan', 'dartlang', ['.dart'], { grammar: 'dart' })
register('PHP', 'tree', 'purple', 'php', ['.php'], { grammar: 'php' })
register('Ruby', 'tree', 'red', 'ruby', ['.rb'], { grammar: 'ruby' })
register('Go module', 'resource', null, 'go', ['go.mod'], { config: true })
register('Clang', 'resource', null, 'cpp', ['compile_flags.txt'], { config: true })
register('Cython', 'file', 'blue', 'cython', ['.pyx', '.pxd', '.pxi'])
register('Shell', 'file', 'gray', 'shell', ['.sh', '.bash', '.zsh', '.command'])
register('Meson', 'file', 'orange', 'meson', ['meson.build', 'meson.options'])
register('JSON', 'resource', null, 'json', ['.json', '.jsonc'])
register('TOML', 'resource', null, 'toml', ['.toml'])
register('YAML', 'resource', null, 'yaml', ['.yaml', '.yml'])
register('SVG', 'resource', null, 'svg', ['.svg'])
register('WebAssembly', 'resource', null, 'wasm', ['.wasm'], { binary: true })

register('YAML', 'resource', null, 'yaml', ['pubspec.yaml'], { config: true })

export const grammars = new Set([...types.values()].map(({ spec }) => spec.grammar).filter(Boolean))
const registration = (path) => types.get(basename(path)) ?? types.get(extname(path))
export const fileType = (path) => registration(path)?.spec

function generated(text, spec) {
  if (spec.grammar && /^\s*(?:\/\/|#|--)\s*(?:auto[ -]?)?generated\b[^\n]*\bdo not edit\b/i.test(text))
    return true
  if (text.length >= 5000 && text.length / text.split('\n').length >= 250) return true
  return (
    spec.grammar === 'go' &&
    /^\/\/ Code generated .* DO NOT EDIT\.\r?$/m.test(text.split(/^package\s/m, 1)[0])
  )
}

function readSource(root, path) {
  const { spec, read } = registration(path)
  const file = join(root, path)
  const text = read ? readFileSync(file, 'utf8') : ''
  if (spec.resource) return { spec: { ...spec, bytes: statSync(file).size }, text }
  if (!generated(text, spec)) return { spec, text }
}

export function readSources(root, paths, progress) {
  const files = new Map()
  const texts = new Map()
  const code = new Map()
  const sheet = new Map()
  const pages = new Map()
  const scoped = new Set()
  const templates = new Map()
  const python = []
  const wgsl = new Map()
  const trees = new Map()
  for (const [i, path] of paths.entries()) {
    progress?.('读取项目文件', i, paths.length)
    const source = readSource(root, path)
    if (!source) continue
    const { spec, text } = source
    const { language, parser } = spec
    files.set(path, spec)
    texts.set(path, text)
    if (spec.grammar) trees.set(path, spec.grammar)
    else if (parser === 'python') python.push(path)
    else if (parser === 'script') code.set(path, { text })
    else if (parser === 'style') sheet.set(path, text)
    else if (parser === 'wgsl') wgsl.set(path, text)
    else if (parser === 'markup') {
      const part = markup(text)
      if (language === 'HTML') pages.set(path, part.dom)
      if (part.scoped || language === 'Svelte') scoped.add(path)
      if (part.script.trim())
        code.set(path, { text: part.script, extension: part.extension, tags: part.tags })
      if (part.style.trim()) sheet.set(path, part.style)
      templates.set(path, part)
    }
  }
  if (paths.length) progress?.('读取项目文件', paths.length, paths.length)
  return { files, texts, code, sheet, pages, scoped, templates, python, wgsl, trees }
}
