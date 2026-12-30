// 路径来自图索引。只在文件内折叠重复的路径文本，读取后还原原始键和值。
function shorten(text, file) {
  return file && text?.includes(file) ? text.split(file) : text
}
const expand = (value, file) => (Array.isArray(value) ? value.join(file) : value)

export function packBaseline(index, rules, diagnostics) {
  const files = [...index.files.keys()].sort()
  const ids = new Map(files.map((file, i) => [file, i]))
  const dependencies = files.map(() => [])
  const scores = files.map(() => [])
  for (const { from, to } of index.pairs) dependencies[ids.get(from)].push(ids.get(to))
  for (const { file, id, cognitive } of index.functions)
    scores[ids.get(file)].push(shorten(id, file), cognitive)
  const issues = diagnostics.map(({ file, id, kind, text, line, value, unit, symbol, name }) => {
    const row = [
      ids.get(file),
      shorten(id, file),
      kind,
      shorten(text, file),
      line,
      value,
      unit,
      shorten(symbol, file),
      name,
    ]
    while (row.length && row.at(-1) == null) row.pop()
    return row
  })
  return { files, dependencies, scores, issues, rules }
}

export function encodeBaseline(data) {
  const lines = Object.entries(data).map(([key, rows]) => {
    const value =
      Array.isArray(rows) && rows.length
        ? '[\n    ' + rows.map((row) => JSON.stringify(row)).join(',\n    ') + '\n  ]'
        : JSON.stringify(rows)
    return '  ' + JSON.stringify(key) + ': ' + value
  })
  return '{\n' + lines.join(',\n') + '\n}\n'
}

export function decodeBaseline(data) {
  const { files, dependencies, issues, rules } = data
  const pairs = []
  const scores = Object.create(null)
  for (const [i, file] of files.entries()) {
    for (const target of dependencies[i]) pairs.push(file + ' → ' + files[target])
    const list = data.scores[i]
    for (let j = 0; j < list.length; j += 2) scores[expand(list[j], file)] = list[j + 1]
  }
  const diagnostics = issues.map(([i, id, kind, text, line, value, unit, symbol, name]) => {
    const file = files[i]
    return {
      file,
      id: expand(id, file),
      kind,
      text: expand(text, file),
      line: line ?? undefined,
      value: value ?? undefined,
      unit: unit ?? undefined,
      symbol: expand(symbol, file) ?? undefined,
      name,
    }
  })
  return { pairs: pairs.sort(), scores, diagnostics, rules }
}
