import { useEffect, useMemo, useState } from 'react'
import { format, parse } from '../board/format.js'
import { send, listen } from './api.js'

export function useBoards(initial) {
  const { name } = initial
  const [graph, setGraph] = useState(initial.graph)
  const [baseline, setBaseline] = useState(initial.baseline)
  const [texts, setTexts] = useState(initial.boards)
  const text = texts[name]
  const board = useMemo(() => parse(text), [text])
  useEffect(() => listen('boards', setTexts), [])
  useEffect(() => listen('graph', setGraph), [])
  useEffect(() => listen('baseline', setBaseline), [])
  return {
    graph,
    baseline,
    texts,
    name,
    board,
    names: Object.keys(texts),
    open: (key) => send('open', key),
    saveBaseline: (snapshot) => send('baseline', { snapshot, update: Boolean(baseline) }),
    undo: () => send('undo'),
    redo: () => send('redo'),
    commit(next) {
      const after = typeof next === 'string' ? next : format(next)
      if (after === text) return
      setTexts({ ...texts, [name]: after })
      send('edit', { before: text, after })
      return { before: text, after }
    },
  }
}
