import { t } from '../../i18n/index.js'
import { impact, related, strength } from '../../board/graph.js'
import { rowFilter } from '../../board/project.js'
import { updateRow } from '../../board/edit.js'
import { reverseOf } from '../focus.js'
import { bundleNote } from '../editing.js'
import { findings } from './quality.js'
import { fileNode, group, section, note, input, link, copy, lines } from './nodes.js'

function rowDetails(view, id) {
  const { index, files, scope, includes, rows, edges } = view
  const file = index.files.get(id)
  const symbol = index.symbols.get(id)
  if (!file && !symbol) return
  const path = index.fileOf(id)
  const matches = rowFilter(view, id)
  const local = symbol
    ? edges.filter(
        ({ from, to }) =>
          (from === id || to === id) && rows.get(from).file === path && rows.get(to).file === path,
      )
    : []
  function relations(links, side, other) {
    const nearby = local
      .filter((edge) => edge[side] === id)
      .map((edge) => ({ edge, row: rows.get(edge[other]) }))
    return { nearby, links: related(links.get(path), side, matches) }
  }
  return {
    file,
    symbol,
    path,
    partial: scope && files.has(id) && !includes(id),
    smells: index.graph.smells.filter(({ at }) => at.some(matches)),
    into: relations(index.into, 'to', 'from'),
    out: relations(index.out, 'from', 'to'),
    symbols: (index.symbolsIn.get(id) ?? []).filter((symbol) => matches(symbol.id)),
  }
}

function references(s, refs, file) {
  const { index } = s.view
  return Array.from(
    Map.groupBy(refs, (r) => r.to),
    ([id, uses]) => {
      const { type, text, line, column } = uses[0]
      const lines = [...new Set(uses.map((r) => r.line))]
      return {
        label: index.symbols.get(id)?.name ?? (type === '路径' ? text : index.label(id)),
        description: t(type) + ' · ' + lines.map((n) => 'L' + n).join(', '),
        icon: 'references',
        run: () => s.openSource(file, lines),
        definition: column && (() => s.language({ operation: 'definition', file, lines: [line], column })),
      }
    },
  )
}

function relation(s, file, refs, at) {
  return { ...fileNode(s, file, strength(s.view.index, refs)), children: () => references(s, refs, at) }
}

function relations(s, tone, { links, nearby }, from, packages = []) {
  return section(tone, links.length + nearby.length + packages.length, () => [
    ...nearby.map(({ edge, row }) => ({
      label: row.name,
      count: edge.refs.length,
      icon: s.view.index.symbols.get(row.id)?.icon,
      run: () => s.selectOne('edge', edge.id),
    })),
    ...links.map(([path, refs]) => relation(s, path, refs, from ?? path)),
    ...packages.map((label) => ({ label, icon: 'package', description: t('外部') })),
  ])
}

function reach(s, id) {
  const reached = impact(s.view.index, id)
  return section('impact', reached.size, () =>
    Array.from(
      Map.groupBy(reached.keys(), (file) => reached.get(file)),
      ([depth, files]) =>
        group(
          t('{{count}} 跳', { count: depth }),
          'list-tree',
          files.length,
          () => files.map((file) => fileNode(s, file)),
          depth === 1,
        ),
    ),
  )
}

export function source(s, id) {
  const { view, board, commit } = s
  const row = view.rows.get(id)
  const edit = s.can.edit && row?.item
  const update = (values) => commit(updateRow(board, row, values))
  const actions = { note: edit && note(row.note, (note) => update({ note })) }
  const details = rowDetails(view, id)
  if (!details) {
    if (!edit || row.type !== 'text') return
    actions.rename = input(t('编辑文本'), row.name, (pattern) => pattern && update({ pattern }))
    return {
      title: row.name,
      note: row.note,
      actions,
      rows: row.missing ? [{ label: t('没有找到对应文件'), icon: 'error' }] : [],
    }
  }
  const { file, symbol, path, partial, smells, into, out, symbols } = details
  const navigate = (operation) => ({ run: () => s.language({ operation, file: path, symbol: symbol?.id }) })
  actions.copy = copy(s)
  if (symbol) {
    actions.references = navigate('references')
    if (symbol.kind === '函数' || symbol.kind === '方法') {
      actions.incoming = navigate('incoming')
      actions.outgoing = navigate('outgoing')
    }
  } else if (!file.binary) actions.outline = navigate('outline')
  const info = [
    symbol ? t(symbol.kind) : file.language,
    symbol?.stage,
    symbol?.group != null && t('组') + ' ' + symbol.group,
    symbol?.binding != null && t('绑定') + ' ' + symbol.binding,
    symbol?.cognitive != null && t('认知复杂度') + ' ' + symbol.cognitive + ' ' + t('分'),
    file?.bytes != null
      ? t('{{size}} 字节', { count: file.bytes, size: file.bytes.toLocaleString() })
      : lines((file ?? symbol).lines),
    file?.parser === 'file' && t('仅文件级分析'),
    file?.entrySource && t('入口 ·') + file.entrySource,
    file?.possibleEntry && t('可能由') + file.possibleEntry + t('动态加载'),
  ].filter(Boolean)
  return {
    title: symbol?.name ?? path.split('/').at(-1),
    path: symbol ? path : path.slice(0, Math.max(0, path.lastIndexOf('/'))),
    run: () => s.openSource(path, symbol ? [symbol.line] : []),
    note: row?.note,
    info,
    actions,
    rows: [
      file?.dynamicImport &&
        link(t('动态加载目标未确定'), () => s.openSource(path, [file.dynamicImport]), 'warning'),
      findings(s, smells),
      relations(s, 'into', into),
      relations(s, 'out', out, path, !partial ? file?.packages : undefined),
      !partial && reach(s, id),
      section('symbols', symbols.length, () =>
        symbols.map((item) => ({
          label: item.name,
          icon: item.icon,
          description: [item.stage, lines(item.lines)].filter(Boolean).join(' · '),
          run: () => s.focusSymbol(item),
          source: () => s.openSource(item.file, [item.line]),
        })),
      ),
    ],
  }
}

export function bundle(s, item) {
  const { titles } = s.view
  const directions = [item, reverseOf(s.view, item)].filter(Boolean)
  const title = (b) => titles.get(b.from) + ' → ' + titles.get(b.to)
  return {
    title: title(item),
    info: [t('依赖权重') + ' ' + item.weight, t('{{count}} 处引用', { count: item.refs.length })],
    note: item.link?.item.note,
    actions: { note: item.mutual && s.can.edit && note(item.link?.item.note, bundleNote(item, s)) },
    rows: directions.map((b) =>
      section(
        b === item ? 'refs' : 'reverse',
        b.refs.length,
        () => [
          b !== item &&
            s.can.edit && {
              label: t('编辑备注'),
              icon: 'edit',
              ...note(b.link?.item.note, bundleNote(b, s)),
            },
          ...Array.from(
            Map.groupBy(b.pairs, (p) => p.from),
            ([from, list]) => ({
              ...fileNode(s, from),
              open: true,
              children: () => list.map(({ to, refs }) => relation(s, to, refs, from)),
            }),
          ),
        ],
        title(b),
      ),
    ),
  }
}

export function edge(s, item) {
  const { index, rows } = s.view
  const sites = Map.groupBy(
    item.refs.flatMap((r) => r.composition ?? []),
    (at) => at.file,
  )
  return {
    title: rows.get(item.from).name + ' → ' + rows.get(item.to).name,
    info: [t('{{count}} 处引用', { count: item.refs.length })],
    rows: [
      section('refs', item.refs.length, () => [
        item.bundle && link(t('查看全部引用'), () => s.selectOne('bundle', item.bundle), 'references'),
        ...Array.from(sites, ([file, list]) =>
          link(
            t('查看拼接位置 ·') + index.label(file),
            () =>
              s.openSource(
                file,
                list.map((at) => at.line),
              ),
            'link',
          ),
        ),
        ...Array.from(
          Map.groupBy(item.refs, (r) => index.fileOf(r.from)),
          ([file, refs]) => ({
            file,
            open: true,
            children: () =>
              refs.map(({ to, line, type }) =>
                link(
                  index.symbols.get(to)?.name ?? index.label(to),
                  () => s.openSource(file, [line]),
                  'references',
                  t(type) + ' · L' + line,
                ),
              ),
          }),
        ),
      ]),
    ],
  }
}

export function pair(s, { from, to, refs }) {
  const { index, pairs } = s.view
  const back = pairs.find((p) => p.from === to && p.to === from)
  return {
    title: index.label(from) + ' → ' + index.label(to),
    info: [t('依赖权重') + ' ' + strength(index, refs), t('{{count}} 处引用', { count: refs.length })],
    rows: [
      fileNode(s, from),
      fileNode(s, to),
      section('refs', refs.length, () => references(s, refs, from)),
      back && section('reverse', back.refs.length, () => references(s, back.refs, to)),
    ],
  }
}
