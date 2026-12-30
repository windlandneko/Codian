import { t } from '../i18n/index.js'
const isPath = (text) => /^[\w@.+~$()[\]{},*?/-]+$/.test(text) && /[*/]|\.\w+$/.test(text)

export const splitTarget = (text) => text.split(/#(?=[\p{L}\p{N}_$.@-])/u)

export function matcher(index) {
  const paths = [...index.files.keys()]
  return (pattern) => {
    pattern = pattern.replace(/^\.\//, '')
    if (index.files.has(pattern)) return { files: [pattern], binding: 'direct', weight: Infinity }
    if (!/[*?{]/.test(pattern)) {
      const folder = pattern.replace(/\/?$/, '/')
      const inside = paths.filter((path) => path.startsWith(folder))
      if (inside.length) return { files: inside, binding: 'pattern', weight: folder.length }
      // 只写文件名也认，前提是没有重名
      const hits = paths.filter((path) => path.endsWith('/' + pattern))
      return { files: hits.length === 1 ? hits : [], binding: 'direct', weight: Infinity, ambiguous: hits }
    }
    const source = pattern
      .replace(/[.+^$()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*|\?|\{([^}]*)\}/g, (part, list) => {
        if (list !== undefined) return `(${list.replaceAll(',', '|')})`
        return { '**/': '(.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }[part]
      })
    const test = new RegExp(`^${source}$`)
    return {
      files: paths.filter((path) => test.test(path)),
      binding: 'pattern',
      weight: pattern.replace(/[*?{}]/g, '').length,
    }
  }
}

// 每个文件只归一处。完整路径优先，其次是更具体的通配符。
export function claim(index, board, match) {
  const claims = new Map()
  const symbols = new Map()
  const owners = new Map()
  const problems = []
  for (const block of board.blocks) {
    const entries = block.items.filter(({ type }) => type === 'entry')
    const excluded = new Set()
    const covered = new Set()
    for (const { pattern } of entries)
      if (pattern.startsWith('!')) for (const file of match(pattern.slice(1)).files) excluded.add(file)
    for (const item of entries) if (!item.pattern.startsWith('!')) collect(block, item, excluded, covered)
    // 同卡片的目录或通配符也收录了这个文件，移除单列条目后仍需排除它。
    for (const file of covered) {
      const entry = claims.get(file)
      if (entry.block === block && entry.binding === 'direct') entry.binding = 'override'
    }
  }

  // 单列符号及其成员归所在卡片，优先于文件。规则和画布都用这份归属。
  const unit = (id) => {
    if (owners.has(id)) return id
    const parent = index.symbols.get(id)?.owner
    return owners.has(parent) ? parent : index.fileOf(id)
  }
  const owner = (id) => owners.get(unit(id)) ?? claims.get(index.fileOf(id))?.block
  return { claims, symbols, problems, unit, owner }

  function collect(block, item, excluded, covered) {
    const [path, name] = splitTarget(item.pattern)
    const { files, binding, weight, ambiguous = [] } = match(path)
    const problem = (text, missing) => problems.push({ line: item.line, item, text, missing })
    if (!files.length && isPath(path)) {
      if (ambiguous.length)
        problem(t('{{path}} 有 {{matches}} 个同名文件，请使用完整路径', { path, matches: ambiguous.length }))
      else problem(t('{{path}} 没有匹配到文件', { path }), path)
    }
    if (name) {
      if (files.length !== 1) return
      const symbol = index.symbols.get(`${files[0]}#${name}`)
      if (!symbol) return problem(t('{{file}} 里没有 {{name}}', { file: files[0], name }))
      const rival = owners.get(symbol.id)
      if (rival) return problem(t('{{file}} 已经在「{{title}}」里', { file: symbol.id, title: rival.title }))
      symbols.set(item, symbol)
      owners.set(symbol.id, block)
      return
    }
    for (const file of files) {
      if (binding === 'pattern') {
        if (excluded.has(file)) continue
        covered.add(file)
      }
      const rival = claims.get(file)
      if (rival?.weight === Infinity && weight === Infinity)
        problem(t('{{file}} 已经在「{{title}}」里', { file, title: rival.block.title }))
      else if (!rival || weight > rival.weight) claims.set(file, { block, item, weight, binding })
    }
  }
}
