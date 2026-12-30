import { useEffect, useRef } from 'react'
import { listen, send } from '../api.js'
import { overview, box, many, scope, shape, connection } from './board.js'
import { bundle, edge, pair, source } from './code.js'

function inspect(studio) {
  const keys = [...studio.selection]
  if (keys.length > 1) return many(studio, keys)
  if (keys.length) {
    const { type, id, item } = studio.lookup(keys[0])
    if (type === 'row') {
      const data = source(studio, id)
      if (data) return data
    }
    if (item) {
      if (type === 'block' && item.type === 'file') return source(studio, item.file)
      if (type === 'block' || type === 'frame') return box(studio, item, type)
      const panel = { bundle, edge, pair, shape, link: connection }[type]
      if (panel) return panel(studio, item)
    }
  }
  return studio.view.scope ? scope(studio) : overview(studio)
}

// 回调只在当前选择内有效。树展开时才生成该组子项。
export function useInspector(studio) {
  const version = useRef(0)
  const { selection, view, page, theme, baseline, boards, flash, smell } = studio
  useEffect(() => {
    const revision = ++version.current
    const callbacks = []
    const encode = (node) =>
      Object.fromEntries(
        Object.entries(node).map(([key, value]) => [
          key,
          typeof value === 'function' ? callbacks.push(value) : value,
        ]),
      )
    const list = (nodes) => nodes.filter((n) => n && (n.label || n.file)).map(encode)
    const { rows, actions = {}, ...summary } = inspect(studio)
    const sections = {}
    const properties = []
    for (const row of rows.filter(Boolean)) {
      if (row.key) sections[row.key] = encode(row)
      else properties.push(row)
    }
    if (properties.length) sections['codian.properties'] = encode({ children: () => properties })
    const tools = Object.fromEntries(
      Object.entries(actions)
        .filter(([, node]) => node)
        .map(([key, node]) => [key, encode(node)]),
    )
    const stop = listen('invoke', ({ version, id, value, request }) => {
      if (version !== revision) return
      try {
        const result = callbacks[id - 1](value)
        if (request) send('children', { request, rows: list(result) })
      } catch (error) {
        if (request) send('children', { request, rows: [] })
        send('error', error.message)
      }
    })
    send('selection', {
      version: revision,
      summary: encode(summary),
      sections,
      tools,
      page,
      preview: view.scope?.type,
      frame: !!studio.frameSelection,
      focus: flash?.tone,
    })
    return stop
  }, [selection, view, page, theme, baseline, boards.texts, flash, smell])
}
