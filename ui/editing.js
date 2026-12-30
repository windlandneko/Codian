import * as edit from '../board/edit.js'
import { TEXT_SIZE, boxOf } from '../board/shapes.js'
import { FONTS } from '../board/theme.js'
import { isEntry, readKey } from './selection.js'

const TARGETS = { board, block, frame, row, shape, link }

export function editorFor(target, context) {
  if (typeof target === 'object') return newText(target.at, context)
  const { type, id } = readKey(target)
  const { links, flows, boxes } = context
  if (type === 'bundle') {
    const flow = flows.find((item) => item.id === id || item.back?.id === id)
    return flow && bundle(id, flow, context)
  }
  const there =
    type === 'board' || (type === 'link' ? links.some((other) => other.id === id) : boxes({ type, id }))
  return there ? TARGETS[type]?.(id, context) : undefined
}

function newText(at, { board, color, commit }) {
  const apply = (text) =>
    text.trim() &&
    commit(
      edit.addShape(board, {
        type: 'text',
        id: edit.newId(board),
        points: [at],
        text: text.trimEnd(),
        color,
      }),
    )
  return { at, value: '', font: FONTS.hand, size: TEXT_SIZE, multiline: true, apply }
}

function board(id, { board, commit }) {
  return {
    value: board[id],
    width: id === 'title' ? 320 : 640,
    multiline: id === 'note',
    apply: (text) => commit({ ...board, [id]: text.trim() }),
  }
}

function block(id, { changeBlock, boxes }) {
  const { width, title } = boxes({ type: 'block', id })
  return { width, value: title, apply: (title) => changeBlock(id, { title }) }
}

function frame(id, { changeFrame, boxes }) {
  const { title } = boxes({ type: 'frame', id })
  return { value: title, apply: (title) => changeFrame(id, { title }) }
}

function row(id, { board, view, boxes, commit }) {
  const { x, port, width } = boxes({ type: 'row', id })
  const row = view.rows.get(id)
  if (!isEntry(row)) return
  const change = (values) => commit(edit.updateRow(board, row, values))
  if (row.type === 'text')
    return { value: row.name, apply: (text) => text.trim() && change({ pattern: text.trim() }) }
  return { at: [x + width / 2, port], value: row.note ?? '', apply: (note) => change({ note: note.trim() }) }
}

function shape(id, { board, view, commit }) {
  const shape = board.shapes.find((other) => other.id === id)
  if (shape.type === 'pen') return
  const { type, text: value } = shape
  const { x, y, width, height } = boxOf(shape)
  const apply = (text) => commit(edit.updateShape(board, id, { text: text.trimEnd() }))
  if (type === 'text')
    return {
      value,
      multiline: true,
      apply: (text) =>
        text.trim() ? apply(text) : commit(edit.removeKeys(board, view, [{ type: 'shape', id }])),
    }
  return {
    value,
    at: [x + width / 2, y + height / 2],
    font: FONTS.hand,
    center: true,
    width: shape.size && width - 20,
    multiline: !!shape.size,
    apply,
  }
}

function link(id, { board, view, lines, commit }) {
  const link = view.links.find((other) => other.id === id)
  return {
    at: lines.get(id).at(0.5),
    center: true,
    value: link.item.note,
    apply: (note) => commit(edit.updateLink(board, link, { note: note.trim() })),
  }
}

export function bundleNote({ link, from, to }, { board, commit }) {
  return (text) => {
    const note = text.trim()
    commit(link ? edit.updateLink(board, link, { note }) : edit.addLink(board, from, to, undefined, note))
  }
}

function bundle(id, flow, context) {
  const back = flow.back?.id === id
  const direction = back ? flow.back : flow
  const label = back && flow.backLabel ? flow.backLabel : flow.label
  const apply = bundleNote(direction, context)
  return { at: [label.x, label.y], center: true, value: direction.link?.item.note ?? '', apply }
}
