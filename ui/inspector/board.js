import { t } from '../../i18n/index.js'
import * as edit from '../../board/edit.js'
import { ruleInput } from '../../board/format.js'
import { dependencyWeights } from '../../board/graph.js'
import { copy, fileNode, section, input, lines, link, note } from './nodes.js'
import { findings, quality, strays, strongest, violations } from './quality.js'

export function overview(s) {
  const { board, graph, commit, theme } = s
  const files = graph.files.filter((f) => !f.resource)
  const parts = Array.from(
    Map.groupBy(files, (f) => f.language),
    ([name, list]) => {
      const value = list.reduce((sum, file) => sum + file.lines, 0)
      const paint = theme.paints[list[0].paint]
      return {
        name,
        value,
        color: `color-mix(in srgb, ${paint.flow} 76%, ${paint.ink})`,
        title: t('{{name}} · {{files}} 个文件 · {{lines}} 行', {
          name,
          files: list.length,
          lines: value.toLocaleString(),
        }),
      }
    },
  )
    .filter((part) => part.value)
    .sort((a, b) => b.value - a.value)
  const resources = graph.files.length - files.length
  return {
    title: board.title,
    note: board.note,
    parts,
    other: t('其他'),
    chart: t('各语言行数占比'),
    totals: [
      ['files', files.length, t('{{count}} 个源码文件', { count: files.length })],
      resources > 0 && ['file-media', resources, t('{{count}} 个资源', { count: resources })],
      ['code', parts.reduce((n, p) => n + p.value, 0), t('源文件总行数')],
    ].filter(Boolean),
    actions: {
      rename: input(t('重命名'), board.title, (title) => commit({ ...board, title })),
      note: note(board.note, (note) => commit({ ...board, note })),
      copy: copy(s),
      [s.baseline ? 'updateBaseline' : 'saveBaseline']: { run: s.saveBaseline },
    },
    rows: quality(s),
  }
}

function summary(s, item, weights) {
  const { sources, cardCount } = item
  const total = (map) => [...map.values()].reduce((a, b) => a + b, 0)
  return {
    title: item.title,
    note: item.note,
    chart: t('依赖项'),
    info: [
      cardCount != null && t('{{count}} 张卡片', { count: cardCount }),
      t('{{count}} 个文件', { count: sources.length }),
      lines(sources.reduce((sum, file) => sum + s.view.index.files.get(file).lines, 0)),
    ].filter(Boolean),
    parts: weights && [
      { name: t('内部依赖'), value: weights.within, color: s.theme.chosen },
      { name: t('对外依赖'), value: total(weights.out), color: s.theme.out },
      { name: t('外部引用'), value: total(weights.into), color: s.theme.into },
    ],
    actions: { copy: sources.length && copy(s) },
  }
}

export function scope(s) {
  const { scope, subject, blocks, index, files, includes } = s.view
  const frame = scope.type === 'frame'
  const weights = dependencyWeights(index, files, includes)
  const external = (key, map) =>
    section(key, map.size, () =>
      [...map]
        .sort((a, b) => b[1] - a[1])
        .map(([file, value]) =>
          fileNode(s, file, value, files.has(file) ? () => s.openSource(file) : undefined),
        ),
    )
  return {
    ...summary(s, subject, weights),
    rows: [
      section(frame ? 'cards' : 'files', blocks.length, () =>
        blocks
          .map((b) => ({
            file: b.file,
            label: b.title,
            count: frame ? b.sources.length : b.symbolCount,
            run: () => s.focusBlock(b.id),
          }))
          .sort((a, b) => b.count - a.count),
      ),
      violations(s, frame ? null : scope.id),
      findings(s),
      external('out', weights.out),
      external('into', weights.into),
      strongest(s),
    ],
  }
}

export function box(s, item, type) {
  const { id, sources, includes } = item
  const change = (values) => (type === 'frame' ? s.changeFrame(id, values) : s.changeBlock(id, values))
  const data = summary(s, item, includes && dependencyWeights(s.overview.index, sources, includes))
  data.actions.rename = input(t('重命名'), item.title, (title) => title && change({ title }))
  data.actions.note = note(item.note, (note) => change({ note }))
  if (item.preview) data.actions.preview = { run: () => s.preview(item.preview) }
  function neighbours(key, side, other) {
    const list = s.view.bundles.filter((b) => b[side] === id)
    return section(key, list.length, () =>
      list
        .sort((a, b) => b.weight - a.weight)
        .map((b) => ({
          label: s.view.titles.get(b[other]),
          count: b.weight,
          run: () => s.selectOne('bundle', b.id),
        })),
    )
  }
  if (type === 'frame') {
    const cards = s.view.blocks.filter((b) => b.frame === id)
    data.rows = [
      section('cards', cards.length, () => cards.map((b) => link(b.title, () => s.focusBlock(b.id)))),
    ]
  } else {
    data.actions.rules = input(t('架构规则'), item.rules?.text ?? '', (text) =>
      change({ rules: ruleInput(text) }),
    )
    data.rows = [
      ...s.overview.problems
        .filter((p) => item.rules && p.item === item.rules)
        .map((p) => ({ label: p.text, icon: 'error' })),
      violations(s, id),
      neighbours('out', 'from', 'to'),
      neighbours('into', 'to', 'from'),
      strays(s, id),
    ]
  }
  return data
}

const shapes = { rect: '矩形', ellipse: '椭圆', text: '文本', arrow: '箭头', line: '线', pen: '画笔' }
const toggle = (label, value, save) =>
  link(label, () => save(!value || undefined), value ? 'check' : 'circle-outline')
export function shape(s, item) {
  const update = (values) => s.commit(edit.updateShape(s.board, item.id, values))
  return {
    title: t(shapes[item.type]),
    note: item.text,
    actions: { text: item.type !== 'pen' && input(t('编辑文本'), item.text, (text) => update({ text })) },
    rows: [
      item.size && toggle(t('填充底色'), item.fill, (fill) => update({ fill })),
      item.type !== 'text' && toggle(t('虚线'), item.dashed, (dashed) => update({ dashed })),
    ],
  }
}
export function connection(s, edge) {
  const update = (values) => s.commit(edit.updateLink(s.board, edge, values))
  return {
    title: t('手动连线'),
    note: edge.item.note,
    actions: { note: s.can.edit && note(edge.item.note, (note) => update({ note })) },
    rows: s.can.edit
      ? [toggle(t('虚线'), edge.item.dashed, (dashed) => update({ dashed }))]
      : [link(t('查看来源'), () => s.follow(edge.from.id)), link(t('查看目标'), () => s.follow(edge.to.id))],
  }
}

export function many(s, keys) {
  const files = s.filesOf(keys)
  return {
    title: t('选中') + ' ' + keys.length + ' ' + t('项'),
    actions: { copy: files.length && copy(s) },
    rows: [
      s.page === 'canvas' && s.groupSelection && link(t('创建卡片'), s.groupSelection, 'new-file'),
      s.page === 'canvas' && s.frameSelection && link(t('创建模块'), s.frameSelection, 'new-folder'),
      section('files', files.length, () =>
        files.map((file) => fileNode(s, file, s.view.index.files.get(file).lines)),
      ),
    ],
  }
}
