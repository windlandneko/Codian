import { Resvg } from '@resvg/resvg-js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { runnerImport } from 'vite'
import { fileURLToPath } from 'node:url'
import { attach, compose } from './board/compose.js'
import { layout } from './board/layout.js'
import { project } from './board/project.js'
import { themes } from './board/theme.js'

const MARGIN = 32

export async function render(
  graph,
  board,
  { mode = 'light', type = 'png', lod = 'near', focus, groups, modules } = {},
) {
  const view = { ...project(graph, board, { groups, modules }), lod }
  const root = fileURLToPath(new URL('.', import.meta.url))
  const load = (path) => runnerImport(path, { root, configFile: false, logLevel: 'error' })
  const [{ module }, { module: sprite }] = [
    await load('./ui/scene/Scene.jsx'),
    await load('./ui/scene/Sprite.jsx'),
  ]
  const theme = themes[mode]
  const plan = compose(view, layout(view))
  const wiring = attach(plan, view.board.shapes)
  const box = wiring.bounds
  const width = Math.ceil(box.width + MARGIN * 2)
  const height = Math.ceil(box.height + MARGIN * 2)
  const frame = { x: box.x - MARGIN, y: box.y - MARGIN, width, height }
  const svg = renderToStaticMarkup(
    createElement(
      'svg',
      { xmlns: 'http://www.w3.org/2000/svg', width, height, viewBox: Object.values(frame).join(' ') },
      createElement('rect', { ...frame, fill: theme.page }),
      createElement(sprite.Sprite, graph),
      createElement(
        module.Detail,
        { value: lod },
        createElement(module.Scene, { plan, wiring, theme, focus }),
      ),
    ),
  )
  if (type === 'svg') return svg

  const scale = Math.min(2, 4000 / Math.max(width, height))
  return new Resvg(svg, { fitTo: { mode: 'zoom', value: scale } }).render().asPng()
}
