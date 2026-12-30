import { useEffect, useEffectEvent } from 'react'
import { selectionCommands } from './commands.js'
import { TOOL_KEYS } from './tools.js'

export function useShortcuts(studio, viewer) {
  const keys = useEffectEvent((event) => {
    if (
      event.defaultPrevented ||
      event.target.closest?.('input, textarea, select') ||
      (event.key === 'Enter' && event.target.closest?.('button, summary, a')) ||
      document.querySelector(':popover-open')
    )
      return
    const action = find(event, studio, viewer.current)
    if (!action) return
    event.preventDefault()
    action()
  })
  useEffect(() => {
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  }, [])
}

function find(event, studio, viewer) {
  const key = event.key.toLowerCase()
  const { history, can } = studio
  const drawing = studio.page === 'canvas'
  const command = event.metaKey || event.ctrlKey
  if (command) {
    if (key === 'g' && event.shiftKey) return drawing && studio.ungroupSelection
    const common = {
      '=': () => viewer.zoomBy(1.25),
      '+': () => viewer.zoomBy(1.25),
      '-': () => viewer.zoomBy(0.8),
      z: event.shiftKey ? history.redo : history.undo,
      a: drawing && studio.selectAll,
    }
    return common[key] || canvasKey(studio, viewer, 'cmd+' + key)
  }
  if (event.shiftKey)
    return {
      Digit1: viewer.fit,
      Digit2: viewer.fitSelection,
      Digit0: viewer.reset,
      KeyA: drawing && can.edit && viewer.add,
    }[event.code]
  if (event.altKey) return
  if (key === 'escape') return studio.dismiss
  return canvasKey(studio, viewer, key)
}

function canvasKey(studio, viewer, key) {
  if (studio.page !== 'canvas') return
  const tool = TOOL_KEYS.get(key)
  if (tool) return studio.can.tool(tool) && (() => studio.pickTool(tool))
  const { selection } = studio
  if (!selection.size && key !== 'cmd+c') return
  const [only] = selection.size === 1 ? selection : []
  const actions = selectionCommands(studio, viewer, only)
  return {
    'cmd+c': !getSelection().toString() && actions.copy,
    'cmd+g': actions.group || actions.frame,
    c: actions.frame,
    enter: actions.edit || actions.source,
    f2: actions.edit,
    delete: actions.remove,
    backspace: actions.remove,
  }[key]?.run
}
