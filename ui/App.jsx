import { t } from '../i18n/index.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useInspector } from './inspector/index.js'
import { useTheme } from './useTheme.js'
import { send, listen, pick } from './api.js'
import { boardActions, selectionActions } from './actions.js'
import { Canvas } from './Canvas.jsx'
import { imageActions, menuFor } from './commands.js'
import { Guard } from './Guard.jsx'
import { Matrix } from './Matrix.jsx'
import { Menu } from './Menu.jsx'
import { navigation } from './navigate.js'

import { Sprite } from './scene/Sprite.jsx'
import { useShortcuts } from './shortcuts.js'
import { Studio } from './studio.js'
import { Toolbar } from './Toolbar.jsx'
import { createStore, useStoredState } from './store.js'
import { useBoards } from './useBoards.js'
import { useWorkspace } from './useWorkspace.js'

export function App({ initial }) {
  const theme = useTheme()
  const [wheelAction, setWheelAction] = useState(initial.wheelAction)
  useEffect(() => listen('wheelAction', setWheelAction), [])
  const inspect = () => send('inspect')
  const boards = useBoards(initial)
  const { graph, baseline, board, name } = boards
  const [tool, setTool] = useState('select')
  const [color, setColor] = useState('gray')
  const [page, setPage] = useStoredState(sessionStorage, graph.project + ':page', 'canvas')
  const workspace = useWorkspace(boards, page)
  const { view, can, select } = workspace
  const [menu, setMenu] = useState(null)
  const [zoom] = useState(() => createStore(1))
  const canvas = useRef(null)
  const matrix = useRef(null)
  const viewer = page === 'canvas' ? canvas : matrix
  const [destination, showOnCanvas] = useState(null)
  useLayoutEffect(() => {
    if (!destination || !canvas.current) return
    if (destination.fit) canvas.current.fit()
    else canvas.current.reveal(destination.keys)
    showOnCanvas(null)
  }, [destination, view.aspect])

  const editing = selectionActions({ ...workspace, board, canvas, showOnCanvas })
  const studio = {
    ...workspace,
    graph,
    boards,
    board,
    name,
    baseline,
    theme,
    tool,
    setTool,
    color,
    page,
    setPage,
    zoom,
    wheelAction,
    ...imageActions(view.scope?.title ?? name, () => canvas.current.svg()),
    ...navigation(workspace, { showOnCanvas, inspect, setPage, setTool }),
    ...editing,
    ...boardActions(boards, workspace),
    fit: () => viewer.current.fit(),
    add: () => canvas.current.add(),
    switchView: () => setPage(page === 'canvas' ? 'matrix' : 'canvas'),
    goTo() {
      const { board, blocks } = workspace.overview
      const items = [...board.frames, ...blocks]
        .filter((item) => item.preview)
        .map(({ preview }) => ({
          label: preview.title,
          detail: preview.openLabel,
          run: () => studio.preview(preview),
        }))
      pick(t('转到模块或卡片'), items)
    },
    openMenu: setMenu,
    pickTool(next) {
      if (!can.tool(next)) return
      if (next === 'block' && editing.groupSelection) return editing.groupSelection()
      setPage('canvas')
      setTool(next)
    },
    pickColor(next) {
      setColor(next)
      editing.paint(next)
    },
    dismiss() {
      if (view.scope) return studio.back()
      setTool('select')
      select([])
    },
  }
  useShortcuts(studio, viewer)
  useInspector(studio)
  useEffect(() => listen('action', ({ method, args }) => studio[method]?.(...args)), [studio])

  return (
    <Studio value={studio}>
      <svg id="icons" aria-hidden>
        <Sprite icons={graph.icons} />
      </svg>
      <div className="app">
        {!view.scope && <Toolbar viewer={viewer} />}
        <main>
          <Guard key={JSON.stringify([page, name, view.scope?.type, view.scope?.id])}>
            {page === 'canvas' ? <Canvas ref={canvas} /> : <Matrix ref={matrix} />}
          </Guard>
        </main>
      </div>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          items={menu.items ?? menuFor(menu, studio, canvas.current)}
          close={() => setMenu(null)}
        />
      )}
    </Studio>
  )
}
