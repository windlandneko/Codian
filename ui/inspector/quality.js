import { t } from '../../i18n/index.js'
import {
  changeGroups,
  changeText,
  compare,
  diagnosticScore,
  misplaced,
  ruleStatus,
  tangles,
  topHotspots,
} from '../../board/report.js'
import { strength } from '../../board/graph.js'
import { fileNode, group, section, link } from './nodes.js'

const marks = {
  added: ['add', 'charts.red'],
  worsened: ['arrow-down', 'charts.red'],
  improved: ['arrow-up', 'charts.green'],
  removed: ['check', 'charts.green'],
  incoming: ['add', 'charts.blue'],
  outgoing: ['remove', 'charts.blue'],
}

function changes(s) {
  if (!s.baseline) return section('baseline', null, () => [link(t('保存基线'), s.saveBaseline, 'save')])
  return section('baseline', null, () => {
    const diff = compare(s.graph, s.baseline, s.boards.texts)
    const rows = (diff.errors ?? []).map((label) => ({ label, icon: 'error' }))
    if (diff.added)
      for (const { key, label, items } of changeGroups(diff)) {
        if (!items.length) continue
        const [icon, color] = marks[key]
        rows.push({
          ...group(label, icon, items.length, () =>
            items.map((item) => ({
              label: changeText(item),
              tooltip: changeText(item),
              run:
                key !== 'removed' && item.file
                  ? () => s.openSource(item.file, item.line ? [item.line] : [])
                  : undefined,
            })),
          ),
          color,
        })
      }
    return rows.length ? rows : [{ label: t('无差异'), icon: 'check' }]
  })
}

function finding(s, item) {
  const { view, overview } = s
  const missing = [...new Set(item.at.filter((id) => !overview.includes(id)).map(view.index.fileOf))]
  const files = [...new Set(item.at.map(view.index.fileOf))].filter((path) => view.index.files.has(path))
  const active = s.smell?.id === item.id
  return {
    label: item.text,
    tooltip: [item.text, item.hint].filter(Boolean).join('\n'),
    icon: active ? 'target' : 'warning',
    run: () => s.focusSmell(active ? null : item),
    children: () => [
      ...files.map((file) => fileNode(s, file, undefined, () => s.focusFile(file))),
      ...(item.branches ?? []).map(({ line, points }) =>
        link(
          t('第 {{line}} 行贡献 {{points}} 分', { line, points }),
          () => s.openSource(item.file, [line]),
          'git-branch',
        ),
      ),
      item.branches &&
        link(
          t('查看函数与主要分支'),
          () => s.openSource(item.file, [item.line, ...item.branches.map((b) => b.line)]),
          'symbol-method',
        ),
      s.page === 'canvas' &&
        s.can.edit &&
        missing.length > 0 &&
        link(
          t('添加') + ' ' + t('{{count}} 个未收录文件', { count: missing.length }),
          () => s.bringFiles(missing),
          'add',
        ),
    ],
  }
}

export function findings(s, items) {
  const scoped = s.view.scope
  const smells =
    items ?? (scoped ? s.graph.smells.filter(({ at }) => at.some(s.view.includes)) : s.graph.smells)
  const warnings = items || scoped ? [] : (s.graph.entryWarnings ?? [])
  if (!smells.length && !warnings.length) return
  const score = !items && !scoped && diagnosticScore(s.view.index)
  return {
    ...section('findings', smells.length || null, () => [
      ...warnings.map((label) => ({ label, icon: 'warning' })),
      ...Array.from(
        Map.groupBy(smells, (item) => item.kind),
        ([kind, list]) =>
          group(
            t(kind),
            'warning',
            list.length,
            () => list.map((item) => finding(s, item)),
            kind === s.smell?.kind,
          ),
      ),
    ]),
    description: score ? t('约') + ' ' + score.score + ' ' + t('分') : undefined,
    tooltip: score ? t('未关联诊断的非测试文件占比 · {{clear}} / {{total}}', score) : undefined,
  }
}

export function violations(s, card) {
  const { view, overview, baseline, name } = s
  const ids = new Set(card ? [card] : view.blocks.map((b) => b.id))
  const issues = overview.issues.filter(({ from, to }) => ids.has(from) || ids.has(to))
  const status = ruleStatus(baseline && (baseline.rules[name] ?? []))
  return section('violations', issues.length, () =>
    issues.map((issue) => {
      const { text, refs, path, target } = issue
      const first = refs[0]
      const last = target ?? first.to
      return {
        ...group(text, 'warning', null, () => [
          ...(path ?? [first]).map((step) => {
            const file = view.index.fileOf(step.from)
            return {
              ...fileNode(s, file, null, () =>
                s.openSource(file, path ? [step.line] : refs.map((r) => r.line)),
              ),
              description: t('第 {{line}} 行', { line: step.line }),
            }
          }),
          fileNode(s, view.index.fileOf(last), null, () => s.follow(last)),
        ]),
        description: status(issue),
      }
    }),
  )
}

export function strays(s, id) {
  const found = misplaced(s.overview).filter(({ from }) => !id || from === id)
  return section('strays', found.length, () =>
    found.map(({ file, to, share, detail }) => ({
      ...fileNode(s, file),
      description: '→ ' + to + ' · ' + Math.round(share * 100) + '%',
      tooltip: detail,
    })),
  )
}

export function strongest(s) {
  const { index, pairs } = s.view
  const limit = 20
  return section('weight', Math.min(pairs.length, limit), () =>
    pairs
      .map(({ id, from, to, refs }) => ({
        label: index.label(from) + ' → ' + index.label(to),
        count: strength(index, refs),
        tooltip: from + ' → ' + to,
        run: () => s.selectOne('pair', id),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit),
  )
}

export function quality(s) {
  const { view, graph } = s
  const mutual = tangles(view)
  const hotspots = topHotspots(graph)
  return [
    section('invalid', view.problems.length, () =>
      view.problems.map(({ line, text }) => ({ label: text, line })),
    ),
    changes(s),
    violations(s),
    findings(s),
    section('hotspots', hotspots.length, () =>
      hotspots.map(({ file, name, line, changes, cognitive, dependents, coupled }) => ({
        ...fileNode(s, file, null, () => s.openSource(file, [line])),
        description: name + ' · ' + t('复杂度') + ' ' + cognitive,
        tooltip: [
          file + ':' + line,
          t('修改') + ' ' + changes,
          t('引用数') + ' ' + dependents,
          ...coupled,
        ].join('\n'),
      })),
    ),
    section('mutual', mutual.length, () =>
      mutual.map(({ id, from, to, pairs, names }) => ({
        label: from + ' ⇄ ' + to,
        description: names.join(t('、')),
        tooltip: pairs.join('\n'),
        run: () => s.selectOne('bundle', id),
      })),
    ),
    strays(s),
    strongest(s),
    section('uncovered', view.uncovered.length, () => view.uncovered.map((file) => fileNode(s, file))),
  ]
}
