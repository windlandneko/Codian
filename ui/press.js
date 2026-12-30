import * as drawing from './drawing.js'
import * as moving from './moving.js'
import { keyOf, readKey, rowsOf } from './selection.js'

export function press(stage, event, key, space) {
  const start = stage.toWorld(event)
  if (event.button === 2)
    return { ...moving.pan(stage, event), click: () => openMenu(stage, event, key, start) }
  if (event.button === 1 || stage.tool === 'hand' || space) return moving.pan(stage, event)
  if (stage.tool !== 'select') return draw(stage, start, key)
  const { resize, corner, dragSelection } = event.target.dataset
  if (dragSelection !== undefined) return moving.dragObjects(stage, start, stage.selection)
  if (resize || corner !== undefined) return moving.resize(stage, start, key, resize ?? Number(corner))
  const way = event.target.closest('[data-way]')?.dataset.way
  const command = event.metaKey || event.ctrlKey
  if (way && (command || !stage.can.edit)) return { click: () => stage.showRelations(key, way) }
  if (way) return drawing.wire(stage, start, key, way)
  const link = event.target.closest('[data-go]')
  if (command && link) return { click: () => stage.follow(link.dataset.go) }
  const symbols = event.target.closest('[data-symbols]')
  if (symbols) return { click: () => stage.toggle(symbols.dataset.symbols) }
  if (event.target.closest('[data-open-preview]'))
    return { click: () => stage.preview(stage.lookup(key).item.preview) }
  const fold = event.target.closest('[data-fold]')
  if (fold) return { click: () => stage.fold(fold.dataset.fold) }
  return pick(stage, start, key, command || event.shiftKey)
}

function pick(stage, start, key, several) {
  const { selection, select, view } = stage
  const { type, id } = key ? readKey(key) : {}
  if (type === 'outer')
    return { click: () => select(view.outer.get(id).members.map((id) => keyOf('bundle', id))) }
  if (type === 'edge') return { click: () => stage.showRelations(key) }
  if (!key || (type === 'board' && !several))
    return { ...moving.marquee(stage, start, several ? selection : []), click: () => several || select([]) }
  if (type === 'row' && view.rows.get(id).type === 'more')
    return { click: () => (stage.toggle(id), stage.select([])) }
  if (several) return { click: () => select(selection.symmetricDifference(new Set([key]))) }

  // 拖动保留多选，原地松开改为单选。
  const chosen = selection.has(key) ? selection : new Set([key])
  if (chosen !== selection) select(chosen)
  const click = chosen.size > 1 ? () => select([key]) : undefined
  if (type === 'row') return pressRow(stage, start, view.rows.get(id), chosen, click)
  if (['block', 'shape', 'frame'].includes(type))
    return { ...moving.dragObjects(stage, start, chosen), click }
  return { click }
}

function pressRow(stage, start, row, chosen, click) {
  if (!stage.can.edit) {
    const block = keyOf('block', row.block)
    return { ...moving.dragObjects(stage, start, [block]), click }
  }
  const rows = rowsOf(stage.view, chosen)
  return { ...moving.dragRows(stage, rows), click }
}

function draw(stage, start, key) {
  const { tool } = stage
  if (tool === 'arrow') return drawing.drawArrow(stage, start, drawing.endpoint(key))
  if (tool === 'pen') return drawing.drawPen(stage, start)
  const place = (run) => ({ click: () => (run(), stage.setTool('select')) })
  if (tool === 'text') return place(() => stage.setEditing({ at: start }))
  if (tool === 'block') return place(() => stage.createBlock(start))
  return drawing.drawBox(stage, start, tool)
}

function openMenu(stage, event, key, point) {
  const known = key && !['board', 'outer'].includes(readKey(key).type) ? key : null
  if (known && !stage.selection.has(known)) stage.select([known])
  stage.openMenu({ x: event.clientX, y: event.clientY, key: known, point })
}
