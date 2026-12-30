import { msg } from '../i18n/index.js'
import { hash } from 'node:crypto'
import { unreachable } from './reachability.js'
import { components, shortestCycle } from '../board/cycles.js'
import { indexOf, isModuleReference, targetsOf } from '../board/graph.js'
import { similarColors } from './colors.js'

// 文件越多，正常的扇入扇出也越大，门槛跟着项目规模放宽
const limitsFor = (count) => ({
  sharedSymbols: 10,
  commons: Math.max(12, count * 0.04), // 被这么多文件使用的是公共库，用它很多符号是正常的
  dependencies: Math.max(10, Math.round(Math.sqrt(count) * 0.6)),
  hub: Math.max(5, Math.round(Math.sqrt(count) * 0.45)),
  cognitive: 25,
  functionLines: 120,
  fileLines: 600,
  methods: 25,
})
// 每条规则返回若干 { kind, at, text, hint, weight }，at 是相关的文件或符号 id。
const RULES = [
  cycles,
  remoteWrites,
  complexFunctions,
  manySymbols,
  dependencyCounts,
  changeCoupling,
  duplicates,
  oversize,
  unused,
  repeatedStyles,
  blurredColors,
  undefinedStyles,
]

export function smells(graph, extra) {
  const index = indexOf(graph)
  const islands = unreachable({ files: graph.files, index })
  for (const item of islands) {
    item.key = item.roots
    item.value = item.at.length
    item.unit = '个文件'
  }
  const facts = {
    isolated: new Set(islands.flatMap((item) => item.at)),
    ...graph,
    ...extra,
    index,
    limits: limitsFor(graph.files.filter((file) => !file.test && !file.resource).length),
    mentioned: mentions(extra.words),
  }
  const findings = [
    ...islands,
    ...RULES.flatMap((rule) => rule(facts).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))),
  ]
  // 标识只取规则和真实目标。排序权重、文案、行号不参与基线身份。
  for (const item of findings) item.id = JSON.stringify([item.kind, item.key ?? item.at])
  return findings
}

function cycles({ files, index }) {
  const runtime = (ref) => {
    const target = index.symbols.get(ref.to)
    return (
      ref.runtime !== false &&
      isModuleReference(ref) &&
      ref.type !== '路径' &&
      ref.type !== '类型' &&
      target?.kind !== '类型' &&
      !target?.style
    )
  }
  const next = (file) =>
    [...(index.out.get(file) ?? [])]
      .filter(([, refs]) => refs.some(runtime))
      .map(([to]) => to)
      .sort()
  const groups = components(
    files.map(({ path }) => path),
    next,
  ).filter((group) => group.length > 1)
  return groups.map((group) => {
    const at = shortestCycle(group.sort(), next)
    const steps = at.map((from, i) => {
      const to = at[(i + 1) % at.length]
      const refs = index.out.get(from).get(to).filter(runtime)
      return { from, to, refs, symbols: targetsOf(index, refs) }
    })
    const cost = (pair) => pair.symbols.size * 1000 + pair.refs.length
    const weakest = steps.reduce((a, b) => (cost(b) < cost(a) ? b : a))
    const more =
      group.length > at.length ? msg('，同一强连通分量共 {{files}} 个文件', { files: group.length }) : ''
    const names =
      [...weakest.symbols].map(({ name }) => name).join('、') ||
      msg('{{count}} 处引用', { count: weakest.refs.length })
    // 函数内导入不一定在模块初始化时执行
    const localImport = steps.find(({ refs }) => {
      const loads = refs.filter(({ type }) => type === '加载' || type === '导入')
      return loads.length && loads.every(({ from }) => index.symbols.has(from))
    })
    const lazy = localImport ? msg('。{{from}} 在函数内导入', { from: localImport.from }) : ''
    return {
      kind: '循环依赖',
      at,
      text: msg('{{cycle}}{{more}}', { cycle: [...at, at[0]].join(' → '), more }),
      hint: msg('核对 {{from}} → {{to}}，涉及 {{names}}{{lazy}}', {
        from: weakest.from,
        to: weakest.to,
        names,
        lazy,
      }),
      key: at.toSorted(),
      value: group.length,
      unit: '个文件',
      weight: group.length,
    }
  })
}

function remoteWrites({ index }) {
  return index.pairs.flatMap(({ from, to, refs }) => {
    if (index.files.get(from).test) return []
    const writes = refs.filter(
      (ref) => ref.type === '写入' && !ref.writeContext && index.symbols.get(ref.to)?.kind !== '类型',
    )
    if (!writes.length) return []
    const text = msg('{{from}} 直接修改 {{to}} 的 {{fields}}', {
      from,
      to,
      fields: unique(writes.map((ref) => ref.text)),
    })
    const route = writes.find((ref) => ref.via)?.via
    const evidence = route
      ? msg('，实参来自 {{route}}', { route: route.map(({ file, line }) => `${file}:${line}`).join(' ← ') })
      : ''
    const reads = writes.flatMap((ref) => (ref.readAt ? [ref.readAt.line] : []))
    const observed = reads.length ? msg('，对方在第 {{lines}} 行读取', { lines: unique(reads) }) : ''
    const hint = msg('第 {{lines}} 行{{evidence}}{{observed}}。检查是否绕过了对象自身的状态更新逻辑', {
      lines: unique(writes.map((ref) => ref.line)),
      evidence,
      observed,
    })
    return {
      kind: '跨文件改写',
      at: [from, to],
      text,
      hint,
      line: writes[0].line,
      value: writes.length,
      unit: '处',
      weight: writes.length,
    }
  })
}

function complexFunctions({ index, limits }) {
  const found = []
  for (const fn of index.functions) {
    if (fn.cognitive <= limits.cognitive || index.files.get(fn.file).test) continue
    const { id, name, file, line, cognitive, branches, at } = fn
    const reasons = branches.map(({ line, points }) => msg('第 {{line}} 行 +{{points}}', { line, points }))
    found.push({
      kind: '认知复杂度高',
      key: id,
      symbol: id,
      name,
      at: [at],
      file,
      line,
      branches,
      text: msg('{{file}}:{{line}}　{{name}}　{{cognitive}} 分', { file, line, name, cognitive }),
      hint: msg('分支与嵌套贡献较大的是{{reasons}}', { reasons }),
      value: cognitive,
      unit: '分',
      weight: cognitive,
    })
  }
  return found
}

// 共享常量不计入接口耦合。
function manySymbols({ index, limits }) {
  return index.pairs.flatMap(({ from, to, refs }) => {
    const others = index.dependents(to) - 1
    if (refs.length < limits.sharedSymbols || others >= limits.commons || index.files.get(from).test)
      return []
    const shared = [...targetsOf(index, refs.filter(isModuleReference))].filter(
      ({ style, kind }) => !style && kind !== '变量',
    )
    if (shared.length < limits.sharedSymbols) return []
    const advice = others
      ? msg('另外 {{others}} 个非测试文件也在同时使用', { others })
      : msg('非测试文件中只有它引用，可检查对外接口是否过宽')
    return {
      kind: '引用符号较多',
      at: [from, to],
      text: msg('{{from}} 用了 {{to}} 的 {{symbols}} 个符号', { from, to, symbols: shared.length }),
      hint: msg('{{advice}}。{{names}}', { advice, names: unique(shared.map(({ name }) => name)) }),
      value: shared.length,
      unit: '个声明',
      weight: shared.length,
    }
  })
}

function dependencyCounts({ files, index, limits }) {
  const found = []
  for (const { path, test } of files) {
    if (test) continue
    const outgoing = [...(index.out.get(path)?.values() ?? [])].filter((refs) => refs.some(isModuleReference))
    const out = outgoing.length
    const into = index.dependents(path)
    const hub = into >= limits.hub && out >= limits.hub
    if (hub || into >= limits.commons)
      found.push({
        kind: '被使用较多',
        at: [path],
        text: msg('{{path}} 被 {{into}} 个非测试文件引用', { path, into }),
        hint: msg('修改对外接口前，先查看哪些文件引用了它'),
        value: into,
        unit: '个文件',
        weight: into,
      })
    if (!hub && out < limits.dependencies) continue
    if (
      outgoing.every((refs) =>
        refs.every((ref) => !isModuleReference(ref) || ref.type === '加载' || ref.type === '导入'),
      )
    )
      continue
    found.push({
      kind: '依赖项较多',
      at: [path],
      text: msg('{{path}} 直接依赖 {{out}} 个文件', { path, out }),
      hint: msg('检查入口是否混入业务逻辑'),
      value: out,
      unit: '个文件',
      weight: out,
    })
  }
  return found
}

// 频繁共同变更且没有直接引用的文件，可能共享未写明的约定。
function changeCoupling({ companions, index }) {
  return companions.flatMap(({ files: [a, b], times, share }) => {
    if (times < 5 || share < 0.6 || index.out.get(a)?.has(b) || index.out.get(b)?.has(a)) return []
    if (
      [a, b].some((path) => {
        const file = index.files.get(path)
        return file.test || file.resource || file.language === 'CSS' || file.language === 'HTML'
      })
    )
      return []
    return {
      kind: '变更耦合',
      at: [a, b],
      text: msg('{{a}} 和 {{b}} 一起改过 {{times}} 次', { a, b, times }),
      hint: msg('无直接引用，检查是否共享隐式约定'),
      weight: times,
    }
  })
}

function duplicates({ clones }) {
  return clones.map(({ size, places, fingerprint }) => ({
    kind: '重复代码',
    key: fingerprint,
    line: places[0].line,
    value: places.length,
    unit: '处',
    at: [...new Set(places.map(({ file }) => file))],
    text: unique(
      places.map(({ file, line, end }) => `${file}:${line}–${end}`),
      4,
    ),
    hint: msg('{{size}} 行结构相似，共 {{places}} 处', { size, places: places.length }),
  }))
}

function oversize({ files, symbols, limits, index }) {
  const found = []
  const add = (id, text, value, limit, unit = '行') =>
    found.push({ kind: '体量过大', at: [id], text, hint: '', value, unit, weight: value / limit })
  const { fileLines, functionLines } = limits
  for (const { path, lines } of files)
    if (lines >= fileLines) add(path, msg('{{path}} 有 {{lines}} 行', { path, lines }), lines, fileLines)
  for (const { id, file, name, kind, lines } of symbols)
    if (/函数|方法/.test(kind) && lines >= functionLines)
      add(id, msg('{{file}} 的 {{name}} 有 {{lines}} 行', { file, name, lines }), lines, functionLines)
  for (const [id, methods] of Map.groupBy(
    symbols.filter((s) => s.owner),
    (s) => s.owner,
  )) {
    if (methods.length < limits.methods) continue
    const { file, name } = index.symbols.get(id)
    add(
      id,
      msg('{{file}} 的 {{name}} 有 {{methods}} 个方法', { file, name, methods: methods.length }),
      methods.length,
      limits.methods,
      '个方法',
    )
  }
  return found
}

function mentions(words) {
  const prefixes = [...words].filter((word) => /[-_]$/.test(word))
  return (full, kind) => {
    const name = full.replace(/^[.#@]/, '')
    // Vue 的 <Transition name="fade"> 会自动拼出 fade-enter-active 这些类名
    const base = name.replace(/-(enter|leave|appear|move)(-(active|from|to))?$/, '')
    if (words.has(base)) return true
    return kind !== '样式' && /[-_]/.test(name) && prefixes.some((prefix) => name.startsWith(prefix))
  }
}

function unused({ files, symbols, index, mentioned, isolated }) {
  const idle = []
  const surplus = []
  // 先核对文件的入口。没有使用方时，逐条判断导出和选择器会重复提示，外部消费者也无从验证。
  const orphans = files.filter(
    ({ path, entry, skipUsage }) => !skipUsage && !entry && !isolated.has(path) && !index.into.has(path),
  )
  const detached = new Set(orphans.map((file) => file.path))
  for (const symbol of symbols) {
    if (isolated.has(symbol.file) || detached.has(symbol.file) || symbol.external || symbol.dynamic) continue
    const file = index.files.get(symbol.file)
    // 对外发布的样式表同样是公共接口。组件内的样式仍按真实使用方检查。
    if (file.skipUsage || (file.entrySource && file.language === 'CSS')) continue
    const offered = symbol.exposed && !symbol.style
    if (mentioned(symbol.member ?? symbol.name, symbol.kind)) continue
    if (offered && file.entry) continue // 入口导出的东西由外部使用
    const uses = index.usedBy.get(symbol.id)
    if (!uses) idle.push(symbol)
    // Python 没有显式的导出，类的方法也谈不上单独导出
    else if (
      offered &&
      symbol.kind !== '方法' &&
      file.language !== 'Python' &&
      uses.every(({ from }) => index.fileOf(from) === file.path)
    )
      surplus.push(symbol)
  }
  const list = (kind, found, hint) =>
    [...Map.groupBy(found, ({ file }) => file)].map(([file, own]) => ({
      kind,
      key: file,
      at: own.map(({ id }) => id),
      members: own.map(({ id, line, name }) => ({
        key: id,
        line,
        text: msg('{{file}}：{{names}}', { file, names: name }),
      })),
      text: msg('{{file}}：{{names}}', { file, names: unique(own.map(({ name }) => name)) }),
      hint: own.some((s) => s.unpacked) ? msg('解包时需要保留对应位置，未读取的名称可用占位符替代') : hint,
      weight: own.length,
    }))
  return [
    ...list('未使用', idle, ''),
    ...orphans.map(({ path }) => ({
      kind: '未使用',
      at: [path],
      text: msg('{{path}} 未发现项目内引用', { path }),
      hint: msg('检查部署配置、独立运行方式或项目外的使用方'),
    })),
    ...list('多余导出', surplus, msg('只在自己的文件里面用到可以不导出')),
  ]
}

function repeatedStyles({ rules }) {
  const several = (list, keyOf) => [...Map.groupBy(list, keyOf).values()].filter((group) => group.length > 1)
  return [...Map.groupBy(rules, ({ file }) => file)].flatMap(([file, own]) => {
    const found = []
    const add = (text, hint, key, evidence) =>
      found.push({ kind: '样式重复', at: [file], text, hint, key: [file, key], ...evidence })
    const repeated = several(own, ({ scope, selector }) => JSON.stringify([scope, selector]))
    const where = (group) =>
      msg('{{selector}}（{{lines}} 行）', {
        selector: group[0].selector,
        lines: group.map(({ line }) => line),
      })
    if (repeated.length)
      add(
        msg('{{file}} 里面的 {{selectors}} 个选择器写了不止一次', { file, selectors: repeated.length }),
        repeated.map(where),
        'selectors',
        {
          members: repeated.map((group) => ({
            key: [file, group[0].scope, group[0].selector],
            line: group[0].line,
            text: msg('{{file}}：{{names}}', { file, names: where(group) }),
            value: group.length,
            unit: '处',
          })),
        },
      )
    const long = own.filter(({ body }) => body.length >= 4)
    for (const group of several(long, ({ scope, body }) => scope + body.join(';')))
      if (new Set(group.map(({ selector }) => selector)).size > 1)
        add(
          msg('{{file}} 的声明完全相同', { file }),
          group.map((rule) => where([rule])),
          hash('sha256', JSON.stringify([group[0].scope, group[0].body])).slice(0, 16),
          { line: group[0].line, value: group.length, unit: '处' },
        )
    return found
  })
}

function blurredColors({ colors }) {
  return similarColors(colors).map((group) => {
    const swatches = group.map(({ text }) => text)
    return {
      kind: '颜色相近',
      at: [...new Set(group.flatMap(({ files }) => files))],
      swatches,
      key: swatches.toSorted(),
      members: group.map(({ text, files }) => ({
        key: text,
        file: files[0],
        text: msg('{{text}} 与 {{colors}} 相近', {
          text,
          colors: swatches.filter((color) => color !== text).join(' '),
        }),
      })),
      text: swatches.join(' '),
      hint: msg('{{colors}} 个同类颜色相近，检查是否需要分别保留', { colors: group.length }),
    }
  })
}

function undefinedStyles({ symbols, missing, index, mentioned }) {
  const classes = new Set(missing.map(({ name }) => name).filter((name) => name.startsWith('.')))
  // 未定义的类名比定义过的还多，多半用了 Tailwind 这类工具，不逐个报
  const utility = classes.size > symbols.filter(({ name }) => name.startsWith('.')).length
  const wanted = missing.filter(
    ({ file, name }) => !index.files.get(file).test && (name.startsWith('.') ? !utility : !mentioned(name)),
  )
  return [...Map.groupBy(wanted, ({ file }) => file)].map(([file, own]) => ({
    kind: '缺少定义',
    key: file,
    members: [...Map.groupBy(own, (item) => item.name)].map(([name, refs]) => ({
      key: [file, name],
      text: msg('{{file}}：{{names}}', { file, names: name }),
      line: refs[0].line,
      value: refs.length,
      unit: '处',
    })),
    at: [file],
    text: msg('{{file}}：{{names}}', { file, names: unique(own.map(({ name }) => name)) }),
    hint: msg('被使用，但项目里未定义'),
  }))
}

function unique(names, limit = 12) {
  const all = [...new Set(names)]
  return all.length > limit
    ? msg('{{names}} 等 {{total}} 个', { names: all.slice(0, limit), total: all.length })
    : all
}
