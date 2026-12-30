import { send } from './api.js'
import * as edit from '../board/edit.js'
import { brief, snapshot } from '../board/report.js'
import { idsOf, isEntry, keyOf, readKey, rowsOf } from './selection.js'

function placed(layout, positions, widths) {
  const next = new Map(layout)
  for (const [id, at] of positions) next.set(id, { ...next.get(id), at })
  if (widths) for (const [id, width] of widths) next.set(id, { ...next.get(id), width })
  return next
}

export function filesOf({ view, lookup }, keys) {
  const files = keys.flatMap((key) => {
    const { type, id, item } = lookup(key)
    if (type === 'block' || type === 'frame') return item.sources
    const file = type === 'row' && view.index.fileOf(id)
    return view.index.files.has(file) ? [file] : []
  })
  return [...new Set(files)]
}

export function selectionActions(studio) {
  const { view, board, commit, selection, select, canvas, showOnCanvas, layout, can } = studio
  const selected = () =>
    [...selection].map(readKey).filter(({ type, id }) => type !== 'row' || isEntry(view.rows.get(id)))
  const rows = can.edit ? rowsOf(view, selection) : []
  const blocks = new Set(can.modules ? idsOf(selection, 'block') : [])
  const frames = new Set(can.modules ? idsOf(selection, 'frame') : [])
  function rename(type, id) {
    const key = keyOf(type, id)
    select([key])
    canvas.current.edit(key)
  }

  // 插入和拖放共用一条写入路径。只有画板固定位置，模块只记录归属。
  function insert({ at, target, link, ...contents }) {
    const positions = canvas.current.positions()
    const { scope } = view
    const source = scope ? board : edit.place(board, { positions })
    const [next, id] = edit.insert(source, { ...contents, target, ...(scope ? { frame: scope.id } : { at }) })
    if (scope && !target && at) positions.set(id, at)
    commit(link ? link(next, id) : next, scope ? placed(layout, positions) : layout)
    if (!target) showOnCanvas({ keys: [keyOf('block', id)] })
    return id
  }
  function changeBox(type, id, values) {
    const [next, renamed] = edit.updateBox(board, type, id, values)
    if (renamed === id) return commit(next)
    const spots = new Map(layout)
    if (type === 'block' && spots.has(id)) {
      spots.set(renamed, spots.get(id))
      spots.delete(id)
    }
    commit(next, spots, [keyOf(type, id), keyOf(type, renamed)])
  }
  const changeBlock = (id, values) => changeBox('block', id, values)
  const changeFrame = (id, values) => changeBox('frame', id, values)
  function moveRows(rows, target, at, before) {
    const id = insert({ rows, before, at, target })
    if (!target) rename('block', id)
  }
  return {
    filesOf: (keys) => filesOf(studio, keys),
    changeBlock,
    changeFrame,
    moveRows,
    place(change) {
      if (!view.scope) return commit(edit.place(board, change))
      commit(null, placed(layout, change.positions ?? canvas.current.positions(), change.widths))
    },
    fold(id) {
      const block = board.blocks.find((block) => block.id === id)
      changeBlock(id, { fold: !block.fold || undefined })
    },
    foldAll(fold) {
      const ids = new Set(view.blocks.map((block) => block.id))
      commit({
        ...board,
        blocks: board.blocks.map((block) => (ids.has(block.id) ? { ...block, fold } : block)),
      })
    },
    createBlock(at, title, link) {
      const id = insert({ title, at, link })
      if (title === undefined) rename('block', id)
    },
    remove() {
      commit(edit.removeKeys(board, view, selected()))
      select([])
    },
    groupSelection:
      rows.length > 0 &&
      (() => {
        const [x, y] = canvas.current.positions().get(rows[0].block)
        moveRows(rows, null, [x + 260, y + 40])
      }),
    ungroupSelection:
      frames.size > 0 &&
      frames.size === selection.size &&
      (() => {
        const source = edit.place(board, { positions: canvas.current.positions() })
        commit(edit.removeKeys(source, view, selected()))
        select(
          view.blocks.filter((block) => frames.has(block.frame)).map((block) => keyOf('block', block.id)),
        )
      }),
    frameSelection:
      blocks.size > 0 &&
      (() => {
        const [next, id] = edit.addFrame(edit.place(board, { positions: canvas.current.positions() }), blocks)
        commit(next)
        rename('frame', id)
      }),
    bringFiles(files, target, at, link) {
      const id = insert({ files, target, at, link })
      if (!at) rename('block', id)
    },
    paint(color) {
      if (can.edit && selection.size)
        commit(edit.paint(board, view, selected(), color === 'gray' ? undefined : color))
    },
    arrange() {
      if (view.scope) {
        if (layout.size) commit(null, new Map())
      } else commit(edit.unpin(board))
      showOnCanvas({ fit: true })
    },
  }
}

export function boardActions(boards, { overview, view, selection }) {
  const { graph, name } = boards
  return {
    copyForAgent() {
      const text = brief(overview, [...selection].map(readKey), name, view)
      send('copyPrompt', text)
    },
    saveBaseline() {
      const data = snapshot(graph, boards.texts, true)
      if (data.errors) return send('error', data.errors[0])
      return boards.saveBaseline(data)
    },
  }
}
