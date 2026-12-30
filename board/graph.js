const cache = new WeakMap()

// 注入对象上的写入和同一编译单元内的引用都不表示加载了对方模块。
export const isModuleReference = ({ type, property, composition }) =>
  !composition && (type !== '写入' || property === undefined)

export function indexOf(graph) {
  if (cache.has(graph)) return cache.get(graph)
  const files = new Map(graph.files.map((file) => [file.path, file]))
  // 仅供显示。重名时保留项目相对路径，跳转和统计仍使用完整 id。
  const basename = (path) => path.slice(path.lastIndexOf('/') + 1)
  const names = Map.groupBy(files.keys(), basename)
  const label = (path) => (names.get(basename(path)).length > 1 ? path : basename(path))
  const symbols = new Map(graph.symbols.map((symbol) => [symbol.id, symbol]))
  const symbolsIn = Map.groupBy(graph.symbols, ({ file }) => file)
  const usedBy = Map.groupBy(graph.refs, ({ to }) => to)
  const fileOf = (id) => symbols.get(id)?.file ?? id
  const out = new Map() // 文件 → 它用到的文件 → 引用
  const into = new Map() // 文件 → 用到它的文件 → 引用
  const pairs = []
  const dependents = new Map()
  for (const ref of graph.refs) {
    const from = fileOf(ref.from)
    const to = fileOf(ref.to)
    if (from === to || !files.has(from) || !files.has(to)) continue
    // 一对文件只建一个引用列表，正向查、反向查和逐对遍历都指向它。
    if (!out.has(from)) out.set(from, new Map())
    let refs = out.get(from).get(to)
    if (!refs) {
      refs = []
      out.get(from).set(to, refs)
      if (!into.has(to)) into.set(to, new Map())
      into.get(to).set(from, refs)
      pairs.push({ id: from + '\n' + to, from, to, refs })
    }
    refs.push(ref)
  }
  // 完整图保留所有边。统计时每个非测试调用方只记一次。
  for (const { from, to, refs } of pairs) {
    if (!files.get(from).test && refs.some(isModuleReference))
      dependents.set(to, (dependents.get(to) ?? 0) + 1)
  }
  const index = {
    graph,
    files,
    symbols,
    symbolsIn,
    functions: functionsOf(graph),
    usedBy,
    fileOf,
    out,
    into,
    dependents: (file) => dependents.get(file) ?? 0,
    pairs,
    label,
  }
  cache.set(graph, index)
  return index
}

// 内层函数独立计分，仍在所属声明或文件上定位，不改变已有依赖图。
function functionsOf(graph) {
  const functions = []
  function collect(record, file, at) {
    if (record.cognitive !== undefined) functions.push({ ...record, at })
    for (const fn of record.nested ?? []) functions.push({ ...fn, file, at })
  }
  for (const symbol of graph.symbols) collect(symbol, symbol.file, symbol.id)
  for (const file of graph.files) collect(file, file.path, file.path)
  return functions
}

// 只按声明去重。同名符号可能来自不同文件。
export function targetsOf(index, refs) {
  const found = new Set()
  for (const { to } of refs) {
    const symbol = index.symbols.get(to)
    if (symbol) found.add(symbol)
  }
  return found
}

// 引用整个文件但没有指向具体符号时，依赖权重为 1。
export function strength(index, refs) {
  return refs.length ? targetsOf(index, refs).size || 1 : 0
}

export function related(links, side, matches) {
  const list = []
  for (const [file, refs] of links ?? []) {
    const found = refs.filter((ref) => matches(ref[side]))
    if (found.length) list.push([file, found])
  }
  return list
}

// 按真实端点划分引用，单列一个符号不等于收录了整个文件。
export function dependencyWeights(index, files, includes) {
  let within = 0
  const out = new Map()
  const into = new Map()
  function add(weights, file, refs) {
    if (refs.length) weights.set(file, (weights.get(file) ?? 0) + strength(index, refs))
  }
  for (const file of files) {
    for (const [to, refs] of related(index.out.get(file), 'from', includes)) {
      const inside = refs.filter((ref) => includes(ref.to))
      within += strength(index, inside)
      const outside = refs.filter((ref) => !includes(ref.to))
      add(out, to, outside)
    }
    for (const [from, refs] of related(index.into.get(file), 'to', includes)) {
      const outside = refs.filter((ref) => !includes(ref.from))
      add(into, from, outside)
    }
  }
  return { within, out, into }
}

export function labelsOf(index, refs) {
  const count = new Map()
  for (const { to } of refs) count.set(to, (count.get(to) ?? 0) + 1)
  const named = [...count].filter(([id]) => index.symbols.has(id))
  if (!named.length) return [...count.keys()].map((id) => ({ id, name: index.label(id) }))
  const plain = (id) => {
    const symbol = index.symbols.get(id)
    return symbol.kind === '变量' || !!symbol.style
  }
  named.sort(([a, x], [b, y]) => plain(a) - plain(b) || y - x)
  return named.map(([id]) => index.symbols.get(id))
}

// 只沿被引用的符号回溯。文件内转调不增加距离，跨文件才算一跳。
export function impact(index, id) {
  const reached = new Map()
  const home = index.fileOf(id)
  let front = new Set([id])
  if (index.files.has(id)) for (const s of index.symbolsIn.get(id) ?? []) front.add(s.id)
  const seen = new Set()
  for (let depth = 0; front.size; depth++) {
    const next = new Set()
    // Set 迭代也会访问本轮追加的同文件符号，先走完这一层再向外扩展。
    for (const target of front) {
      if (seen.has(target)) continue
      seen.add(target)
      const file = index.fileOf(target)
      if (file !== home && !reached.has(file)) reached.set(file, depth)
      for (const { from } of index.usedBy.get(target) ?? []) {
        if (seen.has(from)) continue
        const layer = index.fileOf(from) === file ? front : next
        layer.add(from)
      }
    }
    front = next
  }
  return reached
}
