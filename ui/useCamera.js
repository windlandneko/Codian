import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'

const MARGIN = 40
const GLIDE = 85 // 每过这么多毫秒，离目标的距离缩短到约三分之一
const clamp = (z) => Math.min(4, Math.max(0.08, z))
export const calm = matchMedia('(prefers-reduced-motion: reduce)')

export function aspectOf({ clientWidth, clientHeight }) {
  return Math.max(1, clientWidth - MARGIN * 2) / Math.max(1, clientHeight - MARGIN * 2)
}

export function useCamera(frame, { camera, key: memory }, zoom, wheelAction) {
  const chase = useRef({ goal: null, last: 0, id: 0 })

  useEffect(() => {
    let timer
    const save = () => memory && camera.get() && sessionStorage.setItem(memory, JSON.stringify(camera.get()))
    const follow = () => {
      zoom.set(camera.get()?.z ?? 1)
      if (!memory) return
      clearTimeout(timer)
      timer = setTimeout(save, 200)
    }
    follow()
    const stop = camera.subscribe(follow)
    addEventListener('pagehide', save)
    return () => {
      removeEventListener('pagehide', save)
      stop()
      clearTimeout(timer)
      save()
      cancelAnimationFrame(chase.current.id)
    }
  }, [camera, memory, zoom])

  const size = () => frame.current.getBoundingClientRect()

  function jump(next) {
    cancelAnimationFrame(chase.current.id)
    chase.current.id = 0
    camera.set(next)
  }
  function glide(goal) {
    if (!camera.get() || calm.matches) return jump(goal)
    chase.current.goal = goal
    if (chase.current.id) return
    chase.current.last = 0
    chase.current.id = requestAnimationFrame(step)
  }
  // 按真实的帧间隔推进，60 和 120 赫兹的屏幕上一样快
  function step(time) {
    const { goal, last } = chase.current
    const elapsed = last ? Math.min(64, time - last) : 1000 / 60
    const next = toward(camera.get(), goal, 1 - Math.exp(-elapsed / GLIDE))
    const arrived = next === goal
    chase.current.last = time
    chase.current.id = arrived ? 0 : requestAnimationFrame(step)
    camera.set(next)
  }

  function toWorld(event) {
    const { left, top } = size()
    const { x, y, z } = camera.get()
    return [(event.clientX - left - x) / z, (event.clientY - top - y) / z]
  }
  // high 是整张画板的看法：像文档一样靠上放，不居中悬在半空
  function framed(box, { largest = 1, high = false } = {}) {
    const { width, height } = size()
    const z = clamp(
      Math.min(
        largest,
        (width - MARGIN * 2) / Math.max(box.width, 1),
        (height - MARGIN * 2) / Math.max(box.height, 1),
      ),
    )
    const spare = (height - box.height * z) / 2
    return {
      x: (width - box.width * z) / 2 - box.x * z,
      y: (high ? Math.min(spare, MARGIN) : spare) - box.y * z,
      z,
    }
  }
  function zoomBy(factor) {
    const { width, height } = size()
    const now = camera.get()
    const base = chase.current.id ? chase.current.goal.z : now.z
    glide(zoomAt(now, width / 2, height / 2, base * factor))
  }
  function reveal(box) {
    const { width, height } = size()
    const { x, y, z } = camera.get()
    const [left, top] = [box.x * z + x, box.y * z + y]
    const visible = left > 0 && top > 0 && left + box.width * z < width && top + box.height * z < height
    if (!visible || z < 0.5) glide(framed(box, { largest: Math.max(1, z) }))
  }

  const move = useEffectEvent(jump)
  useLayoutEffect(() => {
    const element = frame.current
    const wheel = (event) => {
      event.preventDefault()
      const [dx, dy] = pixels(event)
      const now = camera.get()
      const { x, y, z } = now
      if (event.shiftKey) return move({ x: x - (dy || dx), y, z })
      const modified = event.metaKey || event.ctrlKey
      if (!dy || (!modified && wheelAction === 'pan')) return move({ x: x - dx, y: y - dy, z })
      const { left, top } = element.getBoundingClientRect()
      const step = modified ? 0.008 : 0.0016
      const factor = Math.exp(-Math.max(-0.25, Math.min(0.25, dy * step)))
      move(zoomAt(now, event.clientX - left, event.clientY - top, z * factor))
    }
    // React 挂的 wheel 是 passive 的，拦不住页面缩放，只能自己挂
    element.addEventListener('wheel', wheel, { passive: false })
    let width = element.clientWidth
    const resize = new ResizeObserver(() => {
      if (!element.clientWidth) return
      const now = camera.get()
      if (now && width && width !== element.clientWidth)
        move({ ...now, x: now.x + (element.clientWidth - width) / 2 })
      width = element.clientWidth
    })
    resize.observe(element)
    return () => {
      resize.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [camera, wheelAction])

  return { camera, jump, toWorld, framed, glide, zoomBy, reveal }
}

// 缩放按倍数走，每一帧看起来才一样快。x、y 跟着 z 的进度，指针底下的点全程不动。
function toward(now, goal, share) {
  const ratio = goal.z / now.z
  const still = Math.abs(ratio - 1) < 1e-4
  const near = Math.abs(goal.x - now.x) < 0.4 && Math.abs(goal.y - now.y) < 0.4
  if (still && near) return goal
  const z = now.z * ratio ** share
  const part = still ? share : (z - now.z) / (goal.z - now.z)
  return { x: now.x + (goal.x - now.x) * part, y: now.y + (goal.y - now.y) * part, z }
}

// 有的浏览器按行或按页报告滚动量，统一成像素
function pixels({ deltaX, deltaY, deltaMode }) {
  const unit = [1, 33, 400][deltaMode]
  return [deltaX * unit, deltaY * unit]
}

function zoomAt({ x, y, z }, cx, cy, target) {
  const next = clamp(target)
  return { x: cx - ((cx - x) * next) / z, y: cy - ((cy - y) * next) / z, z: next }
}
