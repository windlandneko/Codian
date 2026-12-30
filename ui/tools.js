import { MousePointer2, Hand, SquarePlus, Type, Square, Circle, MoveUpRight, Pencil } from 'lucide-react'

export const POINTING = [
  ['select', 'V', '选择', MousePointer2],
  ['hand', 'H', '平移（右键拖动）', Hand],
  ['block', 'G', '创建卡片', SquarePlus],
]

export const DRAWING = [
  ['text', 'T', '添加文本', Type],
  ['rect', 'R', '矩形', Square],
  ['ellipse', 'O', '椭圆', Circle],
  ['arrow', 'A', '箭头', MoveUpRight],
  ['pen', 'P', '画笔', Pencil],
]

export const TOOL_KEYS = new Map([...POINTING, ...DRAWING].map(([id, key]) => [key.toLowerCase(), id]))
