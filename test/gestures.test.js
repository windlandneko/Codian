import assert from 'node:assert/strict'
import { test } from 'node:test'
import { place, unpin } from '../board/edit.js'
import { format, parse } from '../board/format.js'
import { framesAround } from '../board/layout.js'
import { dragObjects, resize } from '../ui/moving.js'

function scene() {
  const board = parse('# Canvas\n# A\n## One\n- a.js\n# B\n## Two\n- b.js')
  const blocks = board.blocks.map((block, i) => ({
    ...block,
    x: i * 400,
    y: i * 300,
    width: 180,
    height: 100,
  }))
  const frames = framesAround(board.frames, blocks)
  return {
    board,
    blocks,
    frames,
    boxes: ({ id }) => frames.find((frame) => frame.id === id),
    shapes: [{ id: 'note', type: 'text', text: 'Label', points: [[700, 500]] }],
    camera: { z: 1 },
    toWorld: ({ x, y }) => [x, y],
    setOverlay(next) {
      this.overlay = next
    },
    place(next) {
      this.board = place(this.board, next)
    },
  }
}

test('模块吸附外框和独立文本，忽略内部卡片，Alt 暂停吸附', () => {
  const stage = scene()
  const drag = dragObjects(stage, [0, 0], ['frame:A'])
  const move = (x, altKey = false) => {
    drag.move({ x, y: 21, altKey })
    return stage.overlay.positions.get('One')[0]
  }
  const [a, b] = stage.frames
  const aligned = b.x - a.x - a.width
  assert.equal(move(aligned + 3), aligned)
  assert.equal(move(aligned + 3, true), aligned + 3)
  assert.equal(move(400 - 180 + 3), 223)
  assert.equal(move(700 - a.x - 3), 700 - a.x)
})

test('拖动模块左上角后保留卡片位置，重新打开仍保持外框，重置排版清除留白', () => {
  const stage = scene()
  const original = stage.frames[0]
  const drag = resize(stage, [0, 0], 'frame:A', 'nw')
  drag.move({ x: -50, y: -30 })
  drag.up()
  const board = parse(format(stage.board))
  assert.deepEqual(board.blocks[0].at, [0, 0])
  const [resized] = framesAround(board.frames, stage.blocks)
  assert.equal(resized.x, original.x - 50)
  assert.equal(resized.y, original.y - 30)
  assert.equal(resized.x + resized.width, original.x + original.width)
  assert.deepEqual(framesAround(unpin(board).frames, stage.blocks)[0], original)
})
