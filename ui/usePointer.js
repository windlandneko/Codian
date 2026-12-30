import { useEffect, useMemo, useRef, useState } from 'react'
import { send } from './api.js'
import { press } from './press.js'

const SLACK = 4

const keyUnder = (element) => element?.closest('[data-hit]')?.dataset.hit

const keyAt = (event) => keyUnder(document.elementFromPoint(event.clientX, event.clientY))

// 手势横跨多帧。保留同一个入口，指针移动或松开时读取最新画布。
function useStage(context) {
  const latest = useRef()
  latest.current = {
    ...context,
    keyAt,
    get camera() {
      return context.camera.get()
    },
  }
  return useMemo(() => new Proxy({}, { get: (_, key) => latest.current[key] }), [])
}

export function usePointer(frame, context, reset, setHover) {
  const stage = useStage(context)
  const gesture = useRef(null)
  const [grabbing, setGrabbing] = useState(false)

  function finish(event, cancelled) {
    const current = gesture.current
    if (!current) return
    if (frame.current.hasPointerCapture(current.id)) frame.current.releasePointerCapture(current.id)
    gesture.current = null
    setGrabbing(false)
    if (!cancelled) (current.moved ? current.up : current.click)?.(event)
    reset()
  }

  useEffect(() => {
    const link = (event) => frame.current.toggleAttribute('data-link', event.metaKey || event.ctrlKey)
    const keys = (event) => {
      link(event)
      if (event.key === 'Escape' && event.type === 'keydown' && gesture.current) {
        event.preventDefault()
        finish(event, true)
      }
      if (event.code !== 'Space' || event.target.closest('input, textarea')) return
      event.preventDefault()
      frame.current.toggleAttribute('data-space', event.type === 'keydown')
    }
    addEventListener('keydown', keys)
    addEventListener('keyup', keys)
    addEventListener('pointermove', link) // 切到别的窗口再松开时收不到 keyup
    return () => {
      removeEventListener('keydown', keys)
      removeEventListener('keyup', keys)
      removeEventListener('pointermove', link)
    }
  }, [])

  return {
    'data-grabbing': grabbing || undefined,
    onContextMenu: (event) => event.preventDefault(),
    onDoubleClick: (event) => doubleClick(stage, event),
    ...(stage.can.edit && fileDrop(stage, reset)),
    onPointerDown(event) {
      if (gesture.current || event.target.closest('.editor')) return
      event.preventDefault()
      document.activeElement?.blur()
      stage.jump(stage.camera)
      const next = press(stage, event, keyUnder(event.target), frame.current.hasAttribute('data-space'))
      if (next.move) frame.current.setPointerCapture(event.pointerId)
      gesture.current = { ...next, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
    },
    onPointerMove(event) {
      const current = gesture.current
      if (!current) return setHover(keyUnder(event.target) ?? null)
      if (!current.moved) {
        if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < SLACK) return
        current.moved = true
        setGrabbing(true)
      }
      current.move?.(event)
    },
    onPointerUp: finish,
    onPointerCancel: (event) => finish(event, true),
    onPointerLeave: () => setHover(null),
  }
}

function doubleClick(stage, event) {
  const target = document.elementFromPoint(event.clientX, event.clientY)
  const key = keyUnder(target)
  if (
    stage.tool !== 'select' ||
    target?.closest(
      '[data-way], [data-open-preview], [data-symbols], [data-fold], [data-corner], [data-resize], [data-drag-selection], .editor',
    )
  )
    return
  if (!key) {
    if (stage.can.edit) stage.askWhat({ point: stage.toWorld(event) })
    return
  }
  const { type, id, item } = stage.lookup(key)
  if (!stage.can.edit) {
    if (item?.file) stage.follow(type === 'block' ? item.file : id)
    return
  }
  if (type === 'row' && item.type === 'file') return item.expandable && stage.toggle(id)
  if (item?.type !== 'more') stage.setEditing(key)
}

const blockAt = (blocks, [x, y]) =>
  blocks.find(
    (block) => x >= block.x && x <= block.x + block.width && y >= block.y && y <= block.y + block.height,
  )

function fileDrop(stage, reset) {
  return {
    onDragOver(event) {
      if (!event.dataTransfer.types.includes('text/uri-list')) return
      event.preventDefault()
      const point = stage.toWorld(event)
      const block = blockAt(stage.blocks, point)
      const line = block && { x: block.x + 8, y: block.y + block.height - 7, width: block.width - 16 }
      stage.setOverlay({ drop: block ? { block, line } : { at: point } })
    },
    onDragLeave: reset,
    onDrop(event) {
      event.preventDefault()
      reset()
      const point = stage.toWorld(event)
      const uris = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(Boolean)
      send('drop', { uris, point, target: blockAt(stage.blocks, point)?.id })
    },
  }
}
