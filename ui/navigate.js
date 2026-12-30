import { send } from './api.js'
import { keyOf } from './selection.js'

export function navigation(workspace, { showOnCanvas, inspect, setPage, setTool }) {
  const { view, overview, select, change, expand } = workspace
  function openSource(file, lines = []) {
    send('source', { file, lines })
    change({ current: file })
  }
  const openSymbol = ({ file, line }) => openSource(file, [line])
  function preview(target) {
    setTool('select')
    workspace.preview(target)
  }
  function focus(id) {
    const local = view.locate(id)
    if (!local && view.scope) preview(null)
    const location = local ?? overview.locate(id)
    const target = location && keyOf(location.type, location.id)
    const symbol = location && view.index.symbols.has(location.id) && view.index.files.has(id)
    const key = location?.type === 'block' || symbol ? target : keyOf('row', id)
    select([key])
    setPage('canvas')
    showOnCanvas({ keys: target && target !== key ? [key, target] : [key] })
  }
  return {
    preview,
    back() {
      setTool('select')
      workspace.back()
    },
    language: (data) => send('source', data),
    openSource,
    openSymbol,
    focusFile: focus,
    focusBlock(id) {
      const keys = [keyOf('block', id)]
      select(keys)
      setPage('canvas')
      showOnCanvas({ keys })
    },
    focusSymbol(symbol) {
      focus(symbol.id)
      if (!view.rows.has(symbol.id)) expand(symbol.file)
    },
    focusSmell(smell) {
      change({ smell, selection: new Set(), flash: null })
      if (!smell) return
      const keys = smell.at.flatMap((id) => {
        const location = view.locate(id)
        return location ? keyOf(location.type, location.id) : []
      })
      if (keys.length) {
        setPage('canvas')
        showOnCanvas({ keys })
      }
    },
    showRelations(key, tone) {
      select([key])
      inspect()
      if (tone) change({ flash: { tone } })
    },
    follow(id) {
      const symbol = view.index.symbols.get(id)
      if (symbol) openSymbol(symbol)
      else openSource(id)
    },
  }
}
