import { Shortcut } from './icons.jsx'
import { useEffect, useLayoutEffect, useRef } from 'react'
import './style/popup.css'

export function Menu({ x, y, items, close }) {
  const box = useRef(null)
  useLayoutEffect(() => {
    const { width, height } = box.current.getBoundingClientRect()
    box.current.style.left = Math.min(x, innerWidth - width - 8) + 'px'
    box.current.style.top = Math.min(y, innerHeight - height - 8) + 'px'
  }, [x, y])
  // 菜单开着时 Esc 只关菜单，不影响画布上的选中
  useEffect(() => {
    const keys = (event) => event.key === 'Escape' && (event.stopPropagation(), close())
    const outside = (event) => {
      if (!box.current.contains(event.target)) close()
    }
    addEventListener('pointerdown', outside, true)
    addEventListener('keydown', keys, true)
    return () => {
      removeEventListener('pointerdown', outside, true)
      removeEventListener('keydown', keys, true)
    }
  })
  return (
    <menu ref={box} onContextMenu={(event) => event.preventDefault()} style={{ left: x, top: y }}>
      {items.filter(Boolean).map((item, i) =>
        item === '-' ? (
          <hr key={i} />
        ) : (
          <button title={item.title} key={i} onClick={() => (close(), item.run())}>
            {item.label}
            {item.hint && <Shortcut keys={item.hint} />}
          </button>
        ),
      )}
    </menu>
  )
}
