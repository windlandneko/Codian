import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lodOf } from '../board/cards.js'
import { attach, compose } from '../board/compose.js'
import { layout } from '../board/layout.js'
import { add } from './add.js'
import { editorFor } from './editing.js'
import { Editor } from './Editor.jsx'
import { svgOf } from './export.js'
import { focusOf } from './focus.js'
import { Overlay, selectionBounds } from './Overlay.jsx'
import { Interactive } from './scene/Lod.jsx'
import { Scene } from './scene/Scene.jsx'
import { useStudio } from './studio.js'
import { useStore } from './store.js'
import { aspectOf, useCamera } from './useCamera.js'
import { useMotion } from './useMotion.js'
import { usePointer } from './usePointer.js'
import { World } from './World.jsx'
import './style/canvas.css'
import './style/scene.css'

const IDLE = {}

export function Canvas({ ref }) {
  const studio = useStudio()
  // 只在第一次排版前量一次，展开侧栏或返回上层都不打乱卡片位置。
  if (studio.view.scope && !studio.view.aspect)
    return (
      <div
        className="canvas"
        ref={(element) => {
          if (element) studio.change({ aspect: aspectOf(element) })
        }}
      />
    )
  return <Drawing ref={ref} studio={studio} />
}

function Drawing({ ref, studio }) {
  const { view, viewport, theme, selection, tool, zoom, can, hidden } = studio
  const frame = useRef(null)
  const scene = useRef(null)
  const { camera, jump, toWorld, framed, glide, zoomBy, reveal } = useCamera(
    frame,
    viewport,
    zoom,
    studio.wheelAction,
  )
  const level = useStore(camera, (now) => now && lodOf(now.z))
  const [overlay, setOverlay] = useState(IDLE)
  const [hover, setHover] = useState(null)
  const [editing, setEditing] = useState(null)

  const { plan, wiring, shapes, focus, trace } = useScene(scene, studio, overlay, hover, level)
  const { blocks } = plan
  const { boxes } = wiring
  const positions = () => new Map(blocks.map((block) => [block.id, [block.x, block.y]]))
  function focusKeys(keys, fit) {
    const bounds = selectionBounds(keys, boxes)
    if (!bounds) return
    if (fit) glide(framed(bounds, { largest: 1.4 }))
    else reveal(bounds)
  }

  const pointer = usePointer(
    frame,
    {
      ...studio,
      frames: plan.frames,
      blocks,
      boxes,
      camera,
      toWorld,
      jump,
      setOverlay,
      setEditing,
      askWhat: (options) => add(studio, options),
    },
    () => setOverlay(IDLE),
    setHover,
  )

  const drawing = <Scene selection={selection} {...{ plan, wiring, theme, focus, trace, hidden }} />
  const fit = () => framed(wiring.bounds, view.scope ? { largest: 2 } : { high: true })
  useImperativeHandle(ref, () => ({
    fit: () => glide(fit()),
    fitSelection: () => focusKeys(selection, true),
    reset: () => zoomBy(1 / camera.get().z),
    zoomBy,
    reveal: (keys) => focusKeys(keys),
    edit: setEditing,
    positions,
    add() {
      const { left, top, width } = frame.current.getBoundingClientRect()
      add(studio, { point: toWorld({ clientX: left + width / 2, clientY: top + 120 }) })
    },
    svg: () => svgOf(drawing, wiring.bounds, theme.page),
  }))

  useLayoutEffect(() => {
    if (!camera.get()) jump(fit())
  }, [])
  const editor = editing && editorFor(editing, { ...studio, ...wiring, flows: plan.flows })
  return (
    <div
      ref={frame}
      className="canvas"
      data-tool={tool}
      data-lod={level}
      data-wiring={can.edit || undefined}
      {...pointer}
    >
      <svg>
        <World camera={camera}>
          <g ref={scene}>{level && <Interactive value={camera}>{drawing}</Interactive>}</g>
          {level && <Overlay {...{ overlay, theme, camera, boxes, selection, shapes }} />}
        </World>
      </svg>
      {editor && (
        <Editor
          key={typeof editing === 'object' ? 'new' : editing}
          {...editor}
          target={editing}
          scene={scene}
          camera={camera}
          theme={theme}
          close={() => setEditing(null)}
        />
      )}
    </div>
  )
}

function useScene(scene, studio, overlay, hover, level) {
  const { view, selection, smell, tool, hidden, settle, shapes: visible } = studio
  const shapes = useMemo(() => withDrafts(visible, overlay.shapes), [visible, overlay.shapes])
  const groups = !hidden.has('bundle')
  const links = !hidden.has('link')
  const { positions: held, widths, frames } = overlay
  const settled = settle(view, groups)
  // 总览拖动只更新模块连线，隐藏的卡片连线在松手或切回近景时更新。
  const flows = level !== 'near' && settled.frames.length ? settled.flows : undefined
  const plan = useMemo(
    () =>
      held
        ? compose(view, layout(view, { positions: held, widths }), { settled, groups, frames, flows })
        : settled,
    [view, held, widths, settled, groups, frames, flows],
  )
  const wiring = useMemo(() => attach(plan, shapes, links), [plan, shapes, links])
  const movable = useMemo(() => [...plan.blocks, ...plan.frames], [plan])
  useMotion(scene, movable, plan.flows, Boolean(held))
  const selected = useMemo(() => focusOf(view, selection, null, smell), [view, selection, smell])
  const point = overlay === IDLE && tool === 'select' ? hover : null
  const focus = useMemo(
    () => (point && !smell && (!selected || selected.detail) ? focusOf(view, selection, point) : selected),
    [view, selection, point, selected, smell],
  )

  return { plan, wiring, shapes, focus, trace: selected ?? focus }
}

function withDrafts(shapes, drafts) {
  if (!drafts) return shapes
  const known = new Set(shapes.map(({ id }) => id))
  return [
    ...shapes.map((shape) => drafts.get(shape.id) ?? shape),
    ...[...drafts.values()].filter(({ id }) => !known.has(id)),
  ]
}
