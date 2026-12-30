export const keyOf = (type, id) => type + ':' + id
export function readKey(key) {
  const at = key.indexOf(':')
  return { type: key.slice(0, at), id: key.slice(at + 1) }
}

export const idsOf = (selection, type) =>
  [...selection].flatMap((key) => {
    const item = readKey(key)
    return item.type === type ? [item.id] : []
  })

export function resolveKey(view, key) {
  const { type, id } = readKey(key)
  return { type, id, item: objectAt(view, type, id) }
}

function objectAt(view, type, id) {
  if (type === 'row') return view.rows.get(id)
  const items = {
    block: view.blocks,
    frame: view.board.frames,
    shape: view.board.shapes,
    bundle: view.bundles,
    edge: view.edges,
    pair: view.pairs,
    link: view.links,
  }[type]
  return items?.find((item) => item.id === id)
}

export const isEntry = (row) => row && ['file', 'symbol', 'text'].includes(row.type)
export const rowsOf = (view, selection) =>
  idsOf(selection, 'row')
    .map((id) => view.rows.get(id))
    .filter(isEntry)

export function limits(scope) {
  const edit = scope?.type !== 'block'
  const draw = !scope
  return {
    edit,
    draw,
    modules: !scope,
    tool: (id) => id === 'select' || id === 'hand' || (id === 'block' ? edit : draw),
  }
}
