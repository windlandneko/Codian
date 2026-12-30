import * as edit from '../board/edit.js'
import { readKey } from './selection.js'

export const endpoint = (key) => (key && ['block', 'row', 'shape'].includes(readKey(key).type) ? key : null)

function linkEnd(view, key) {
  const { type, id } = readKey(key)
  if (type === 'shape') return { type, id, ref: '#' + id }
  if (type === 'block') return { type, id, ref: id }
  const row = view.rows.get(id)
  return { type, id, ref: row.type === 'text' ? row.name : id, file: row.file }
}

export function wire(stage, start, key, way, color) {
  let end
  return {
    move(event) {
      const point = stage.toWorld(event)
      const over = stage.keyAt(event)
      const aim = over !== key ? endpoint(over) : null
      end = { point, aim, event }
      stage.setOverlay({
        wire: {
          from: stage.boxes(readKey(key)),
          to: aim ? stage.boxes(readKey(aim)) : { x: point[0], y: point[1], width: 0, height: 0 },
          way,
        },
        aim,
      })
    },
    up() {
      if (!end) return
      const from = linkEnd(stage.view, key)
      if (!end.aim) return stage.askWhat({ point: end.point, from, way })
      const to = linkEnd(stage.view, end.aim)
      const refs = way === 'out' ? [from.ref, to.ref] : [to.ref, from.ref]
      stage.commit(edit.addLink(stage.board, ...refs, color))
    },
  }
}

export function drawArrow(stage, start, key) {
  if (key) return wire(stage, start, key, 'out', stage.color === 'gray' ? undefined : stage.color)
  let shape
  return {
    move(event) {
      shape = {
        type: 'arrow',
        id: edit.newId(stage.board),
        points: [start, stage.toWorld(event)],
        text: '',
        color: stage.color,
      }
      stage.setOverlay({ shapes: new Map([[shape.id, shape]]) })
    },
    up: () => shape && finish(stage, shape),
  }
}

export function drawBox(stage, start, type) {
  const blank = {
    type,
    id: edit.newId(stage.board),
    points: [start],
    size: [160, 80],
    text: '',
    color: stage.color,
  }
  let shape = blank
  return {
    click: () => finish(stage, blank),
    move(event) {
      let [x, y] = stage.toWorld(event)
      if (event.shiftKey) y = start[1] + Math.sign(y - start[1] || 1) * Math.abs(x - start[0])
      shape = {
        ...blank,
        points: [[Math.min(x, start[0]), Math.min(y, start[1])]],
        size: [Math.abs(x - start[0]), Math.abs(y - start[1])],
      }
      stage.setOverlay({ shapes: new Map([[shape.id, shape]]) })
    },
    up: () => finish(stage, shape),
  }
}

function finish(stage, shape) {
  stage.commit(edit.addShape(stage.board, shape))
  stage.selectOne('shape', shape.id)
  stage.setTool('select')
}

export function drawPen(stage, start) {
  const points = [start]
  const shape = { type: 'pen', id: edit.newId(stage.board), points, text: '', color: stage.color }
  return {
    move(event) {
      points.push(stage.toWorld(event))
      stage.setOverlay({ shapes: new Map([[shape.id, { ...shape, points: [...points] }]]) })
    },
    up() {
      if (points.length > 2)
        stage.commit(edit.addShape(stage.board, { ...shape, points: simplify(points, 1.2 / stage.camera.z) }))
    },
  }
}

// Ramer–Douglas–Peucker：去掉几乎在一条直线上的点，文件里只留必要的几个
function simplify(points, tolerance) {
  if (points.length < 3) return points
  const [[x1, y1], [x2, y2]] = [points[0], points.at(-1)]
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  let far = 0
  let index = 0
  points.forEach(([x, y], i) => {
    const gap = Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / length
    if (gap > far) [far, index] = [gap, i]
  })
  if (far <= tolerance) return [points[0], points.at(-1)]
  return [
    ...simplify(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(index), tolerance),
  ]
}
