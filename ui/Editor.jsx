import { useLayoutEffect, useRef, useState } from 'react'
import { FONTS } from '../board/theme.js'
import { useStore } from './store.js'

// SVG 给出基线，textarea 需要行框顶边。用同字体的空行读取浏览器实际基线。
function baseline(field) {
  const line = document.createElement('div')
  const mark = document.createElement('span')
  line.style.cssText = 'position:absolute;visibility:hidden;font:' + getComputedStyle(field).font
  mark.style.display = 'inline-block'
  line.append(mark)
  field.after(line)
  const offset = mark.offsetTop
  line.remove()
  return offset
}

export function Editor({
  target,
  scene,
  value,
  multiline,
  apply,
  camera,
  theme,
  close,
  at,
  size = 13,
  font = FONTS.ui,
  center = false,
  width = 200,
}) {
  const [text, setText] = useState(value)
  const input = useRef(null)
  const done = useRef(false)
  const { x, y, z } = useStore(camera)
  useLayoutEffect(() => {
    const field = input.current
    const nodes =
      typeof target === 'string'
        ? [...scene.current.querySelectorAll(`[data-edit="${CSS.escape(target)}"]`)].filter(
            (node) => node.checkVisibility() && getComputedStyle(node).pointerEvents !== 'none',
          )
        : []
    const source = nodes[0]
    const style = field.style
    let centered = center
    let transform
    if (source && source.getNumberOfChars()) {
      const css = getComputedStyle(source)
      centered = css.textAnchor === 'middle'
      const first = source.getStartPositionOfChar(0)
      const step = Number(source.dataset.step) || source.getExtentOfChar(0).height
      style.fontFamily = css.fontFamily
      style.fontSize = css.fontSize
      style.fontWeight = css.fontWeight
      style.lineHeight = step + 'px'
      const origin = field.offsetParent.getBoundingClientRect()
      const matrix = new DOMMatrix().translate(-origin.left, -origin.top).multiply(source.getScreenCTM())
      const left = centered ? source.getBBox().x + source.getBBox().width / 2 : first.x
      transform = matrix.translate(left, first.y - baseline(field))
      for (const node of nodes) node.style.visibility = 'hidden'
    } else if (at) {
      transform = new DOMMatrix()
        .translate(x, y)
        .scale(z)
        .translate(...at)
    } else return
    style.textAlign = centered ? 'center' : 'left'
    style.transform = transform.toString() + (centered ? ' translateX(-50%)' : '')
    return () => {
      for (const node of nodes) node.style.removeProperty('visibility')
    }
  }, [target, scene, x, y, z, at, center])

  function finish(keep) {
    if (done.current) return
    done.current = true
    if (keep && text !== value) apply(text)
    close()
  }
  function keys(event) {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') finish(multiline)
    else if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      finish(true)
    }
  }
  return (
    <textarea
      ref={input}
      className="editor"
      autoFocus
      rows={1}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={keys}
      style={{
        [center && multiline ? 'width' : 'minWidth']: width,
        fontSize: size,
        fontFamily: font,
        color: theme.text,
        background: theme.page,
      }}
    />
  )
}
