import { send } from './api.js'
import { t } from '../i18n/index.js'
import memoizeOne from 'memoize-one'
import { useMemo, useState } from 'react'
import { compose } from '../board/compose.js'
import { layout } from '../board/layout.js'
import { preview, project } from '../board/project.js'
import { isStroke } from '../board/shapes.js'
import { createStore, useStoredState } from './store.js'
import { keyOf, resolveKey, limits } from './selection.js'

// 只有总览的镜头跨刷新保存。切换层级或矩阵时，父层的镜头和选择留在原处。
function layer(target, projectName, name) {
  const camera = (page) => {
    const key = !target && `${projectName}:camera:${page}:${name}`
    return { key, camera: createStore(key ? JSON.parse(sessionStorage.getItem(key)) : null) }
  }
  return {
    target,
    canvas: camera('canvas'),
    matrix: camera('matrix'),
    // 每层只保留上次计算结果，退出预览或从矩阵切回时复用。
    expandedView: memoizeOne((graph, board, expanded) => project(graph, board, { expanded })),
    projectTarget: memoizeOne(preview),
    place: memoizeOne(withLayout),
    settle: memoizeOne((view, groups) => compose(view, layout(view), { groups })),
    selection: new Set(),
    expanded: new Map(),
    current: null,
    smell: null,
    flash: null,
    layout: new Map(),
    undo: [],
    redo: [],
  }
}

function withLayout(view, layout, aspect) {
  if (!view.scope) return view
  return {
    ...view,
    aspect,
    blocks: view.blocks.map((block) =>
      layout.has(block.id) ? { ...block, ...layout.get(block.id) } : block,
    ),
  }
}

function selectionChange(view, keys) {
  const selection = keys instanceof Set ? keys : new Set(keys)
  const next = { selection, smell: null, flash: null }
  if (selection.size === 1) {
    const [key] = selection
    const { type, id, item } = resolveKey(view, key)
    const file = type === 'row' ? view.index.fileOf(id) : item?.file
    if (view.index.files.has(file)) next.current = file
  }
  return next
}

function valid(view, selection) {
  const kept = [...selection].filter((key) => {
    const { type, id, item } = resolveKey(view, key)
    if (type === 'row' && (view.index.files.has(id) || view.index.symbols.has(id))) return true
    return item
  })
  return kept.length === selection.size ? selection : new Set(kept)
}

function renamed(layer, [from, to]) {
  if (!layer.selection.has(from)) return layer
  const selection = new Set(layer.selection)
  selection.delete(from)
  selection.add(to)
  return { ...layer, selection }
}

function useLayers(view, selection, select) {
  const [hidden, setHidden] = useStoredState(localStorage, 'codian:hidden', new Set())
  const sketch = hidden.has('sketch')
  const shapes = useMemo(
    () => (sketch ? view.board.shapes.filter((shape) => !isStroke(shape)) : view.board.shapes),
    [view.board.shapes, sketch],
  )
  function showLayers(next) {
    setHidden(next)
    const kept = [...selection].filter((key) => {
      const { type, item } = resolveKey(view, key)
      if (type === 'shape') return !next.has('sketch') || !isStroke(item)
      return !next.has(type)
    })
    if (kept.length !== selection.size) select(kept)
  }
  function selectAll() {
    select([
      ...view.blocks.map(({ id }) => keyOf('block', id)),
      ...shapes.map(({ id }) => keyOf('shape', id)),
    ])
  }
  return { hidden, shapes, showLayers, selectAll }
}

function expansion(view, expanded, change) {
  const expand = (id, open = true) => change({ expanded: new Map(expanded).set(id, open) })
  return {
    expand,
    toggle: (id) => expand(id, !view.rows.get(id).open),
    toggleMany: (open) => change({ expanded: new Map(Array.from(view.files, (id) => [id, open])) }),
  }
}

export function useWorkspace(boards, page) {
  const { graph, board, name } = boards
  const [stack, setStack] = useState(() => [layer(null, graph.project, name)])
  const current = stack.at(-1)
  const { target, expanded, layout, aspect, expandedView, projectTarget, place, settle } = current
  const [base] = useState(() => memoizeOne(project))
  const overview = expanded.size ? expandedView(graph, board, expanded) : base(graph, board)
  const view = place(projectTarget(overview, target), layout, aspect)
  const { scope } = view
  const selection = useMemo(() => valid(view, current.selection), [view, current.selection])
  if (target && !scope) setStack(stack.slice(0, -1))
  else if (selection !== current.selection) change({ selection })

  function change(values, rename) {
    setStack((stack) => {
      const active = stack.at(-1)
      const next = stack.with(-1, { ...active, ...(typeof values === 'function' ? values(active) : values) })
      return rename ? next.map((item) => renamed(item, rename)) : next
    })
  }
  function open(next) {
    if (next?.board) {
      if (!boards.names.includes(next.board))
        return send('warning', t('找不到画板「{{name}}」', { name: next.board }))
      if (next.board === name) return open(null)
      return boards.open(next.board)
    }
    const path = [stack[0]]
    if (!next) return setStack(path)
    const existing = (target) =>
      stack.find((item) => item.target?.type === target.type && item.target.id === target.id) ??
      layer(target, graph.project, name)
    if (next.parent) path.push(existing(next.parent))
    path.push(existing(next))
    setStack(path)
  }
  const select = (keys) => change(selectionChange(view, keys))

  // 排版只存本层。撤销内容前还要确认画板未被别处改动。
  function commit(next, placement = layout, rename) {
    const edit = next && boards.commit(next)
    if (!scope) {
      if (rename) change({}, rename)
      return
    }
    if (!edit && placement === layout) return
    change({ layout: placement, undo: [...current.undo, { layout, edit, rename }], redo: [] }, rename)
  }
  function pending(direction) {
    const last = current[direction].at(-1)
    if (!last?.edit || last.edit[direction === 'undo' ? 'after' : 'before'] === boards.texts[name])
      return last
  }
  function step(from, to) {
    const item = pending(from)
    if (!item) return
    if (item.edit) boards[from]()
    const rename = item.rename?.toReversed()
    change(
      {
        layout: item.layout,
        [from]: current[from].slice(0, -1),
        [to]: [...current[to], { layout, edit: item.edit, rename }],
      },
      rename,
    )
  }
  const history = scope
    ? {
        undo: () => step('undo', 'redo'),
        redo: () => step('redo', 'undo'),
      }
    : boards
  return {
    ...useLayers(view, selection, select),
    overview,
    view,
    can: limits(scope),
    viewport: current[page],
    settle,
    history,
    commit,
    layout,
    preview: open,
    back: () => target && setStack(stack.slice(0, -1)),
    selection,
    select,
    lookup: (key) => resolveKey(view, key),
    selectOne: (type, id) => select([keyOf(type, id)]),
    current: current.current,
    smell: current.smell && graph.smells.find((item) => item.id === current.smell.id),
    flash: current.flash,
    change,
    ...expansion(view, expanded, change),
  }
}
