import { useLayoutEffect, useRef } from 'react'
import { calm } from './useCamera.js'

const GLIDE = { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
const FADE = { duration: 340, easing: 'ease-out' }

// 画板数据已经是最终结果，动画只盖在上面，中途再改也从当前看到的位置接着走。
export function useMotion(scene, boxes, flows, held) {
  const last = useRef(new Map())
  useLayoutEffect(() => {
    const before = last.current
    const after = new Map([
      ...boxes.map(({ hit, x, y }) => [hit, { value: `translate(${x}px, ${y}px)`, slide: true }]),
      ...flows.map(({ id, path }) => ['flow:' + id, { value: path, slide: false }]),
    ])
    last.current = after
    if (held || !before.size || calm.matches) return
    for (const element of scene.current.querySelectorAll('[data-move]')) {
      const { move } = element.dataset
      const from = before.get(move)?.value
      const { value: to, slide } = after.get(move)
      if (from === to) continue
      const [running] = element.getAnimations().filter(({ id }) => id === 'move')
      const shown = running && getComputedStyle(element).transform
      running?.cancel()
      const slides = from && slide
      const frames = slides ? [{ transform: shown ?? from }, { transform: to }] : [{ opacity: 0 }, {}]
      element.animate(frames, slides ? GLIDE : FADE).id = 'move'
    }
  }, [scene, boxes, flows, held])
}
