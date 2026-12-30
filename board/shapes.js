import { union } from './layout.js'
import { textWidth } from './text.js'

export const TEXT_SIZE = 16

// 带底色的框垫在最下面，当作圈住一片区域的容器
export const isBackdrop = ({ type, fill }) => fill && (type === 'rect' || type === 'ellipse')

export const isStroke = ({ type }) => type === 'arrow' || type === 'line' || type === 'pen'

export function boxOf(shape) {
  const [[x, y]] = shape.points
  if (shape.size) return { x, y, width: shape.size[0], height: shape.size[1] }
  if (shape.type === 'text') {
    const size = shape.font ?? TEXT_SIZE
    const lines = shape.text.split('\n')
    return {
      x,
      y,
      width: Math.max(size, ...lines.map((line) => textWidth(line, size))),
      height: lines.length * size * 1.4,
    }
  }
  return union(shape.points.map(([x, y]) => ({ x, y, width: 0, height: 0 })))
}
