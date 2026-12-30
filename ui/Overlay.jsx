import { t } from '../i18n/index.js'
import { HEAD } from '../board/cards.js'
import { RADIUS, union } from '../board/layout.js'
import { bend } from '../board/routes.js'
import { FONTS } from '../board/theme.js'
import { useStore } from './store.js'
import { readKey } from './selection.js'

export function selectionBounds(keys, boxes) {
  const visible = [...keys].map((key) => boxes(readKey(key))).filter(Boolean)
  if (visible.length) return union(visible)
}

export function Overlay({ overlay, theme, camera, boxes, selection, shapes }) {
  const z = useStore(camera, (now) => now.z)
  const { marquee, guides, ghost, drop, wire, aim } = overlay
  const thin = { fill: 'none', stroke: theme.out, vectorEffect: 'non-scaling-stroke' }
  const chosen = [...selection].filter((key) => ['block', 'shape', 'frame'].includes(readKey(key).type))
  const bounds = chosen.length > 1 && selectionBounds(chosen, boxes)
  const group = bounds && grow(bounds, 6 / z)
  return (
    <g>
      {chosen.map((key) => {
        const target = readKey(key)
        if (target.type === 'block') return null
        const box = boxes(target)
        if (!box) return null
        const gap = target.type === 'shape' ? 4 : 0
        return (
          <rect
            key={key}
            {...grow(box, gap)}
            rx={gap ? 3 : target.type === 'frame' ? RADIUS + 4 : RADIUS}
            {...thin}
            strokeWidth={1.5}
            pointerEvents="none"
          />
        )
      })}
      {group && (
        <g>
          <rect {...group} {...thin} strokeDasharray="5 4" />
          <rect
            {...group}
            {...thin}
            stroke="transparent"
            strokeWidth={10}
            data-drag-selection=""
            style={{ cursor: 'move' }}
          />
        </g>
      )}
      {selection.size === 1 && chosen.length === 1 && !ghost && (
        <Handles target={chosen[0]} {...{ boxes, shapes, theme, z }} />
      )}
      {marquee && <rect {...marquee} {...thin} fill={theme.out} fillOpacity={0.07} />}
      {guides?.map(([x1, y1, x2, y2], i) => (
        <line key={i} {...{ x1, y1, x2, y2 }} {...thin} stroke={theme.into} />
      ))}
      {aim && (
        <rect {...grow(boxes(readKey(aim)), 2)} rx={6} {...thin} strokeWidth={2} pointerEvents="none" />
      )}
      {wire && <Wire {...wire} theme={theme} />}
      {drop?.block && (
        <>
          <rect
            x={drop.block.x}
            y={drop.block.y}
            width={drop.block.width}
            height={drop.block.height}
            rx={RADIUS}
            {...thin}
            strokeWidth={2}
          />
          <line
            x1={drop.line.x}
            x2={drop.line.x + drop.line.width}
            y1={drop.line.y}
            y2={drop.line.y}
            {...thin}
            strokeWidth={2.5}
          />
        </>
      )}
      {drop?.at && (
        <rect
          x={drop.at[0] - 20}
          y={drop.at[1] - 12}
          width={200}
          height={54}
          rx={6}
          {...thin}
          strokeDasharray="5 4"
        />
      )}
      {ghost && <Ghost {...ghost} theme={theme} z={z} />}
    </g>
  )
}

const grow = ({ x, y, width, height }, by) => ({
  x: x - by,
  y: y - by,
  width: width + by * 2,
  height: height + by * 2,
})

function Handles({ target, boxes, shapes, theme, z }) {
  const { type, id } = readKey(target)
  const box = boxes({ type, id })
  if (!box || type === 'block') return null
  if (type === 'frame') return <Edges {...{ box, target, z }} />
  const shape = shapes.find((shape) => shape.id === id)
  if (shape.size) return <Edges box={grow(box, 4)} {...{ target, z }} />
  const spots = cornersOf(shape, box)
  const size = 8 / z
  return spots.map(([x, y, corner]) => (
    <rect
      key={corner}
      data-hit={target}
      data-corner={corner}
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      rx={2 / z}
      fill={theme.page}
      stroke={theme.out}
      strokeWidth={1.25 / z}
      style={{ cursor: corner === 1 || corner === 2 ? 'nesw-resize' : 'nwse-resize' }}
    />
  ))
}

function Edges({ box, target, z }) {
  const { x, y, width, height } = box
  const side = 5 / z
  const edge = (direction, x, y, width, height) => (
    <rect
      data-hit={target}
      data-resize={direction}
      {...{ x, y, width, height }}
      style={{ cursor: direction + '-resize' }}
    />
  )
  return (
    <g fill="transparent">
      {edge('w', x - side, y, side * 2, height)}
      {edge('e', x + width - side, y, side * 2, height)}
      {edge('n', x, y - side, width, side * 2)}
      {edge('s', x, y + height - side, width, side * 2)}
      {edge('nw', x - side, y - side, side * 2, side * 2)}
      {edge('ne', x + width - side, y - side, side * 2, side * 2)}
      {edge('sw', x - side, y + height - side, side * 2, side * 2)}
      {edge('se', x + width - side, y + height - side, side * 2, side * 2)}
    </g>
  )
}

function cornersOf(shape, box) {
  if (!shape || shape.type === 'pen') return []
  if (shape.type === 'text') return [[box.x + box.width + 4, box.y + box.height + 4, 3]]
  return shape.points.map(([x, y], i) => [x, y, i])
}

const portOf = (box) => box.port ?? box.y + Math.min(box.height, HEAD) / 2

function Wire({ from, to, way, theme }) {
  if (!from) return null
  const [a, b] = way === 'out' ? [from, to] : [to, from]
  const start = [a.x + a.width, a.width ? portOf(a) : a.y]
  const end = [b.x, b.width ? portOf(b) : b.y]
  const [near, far] = bend(start, 'right', end, 'left')
  return (
    <g pointerEvents="none">
      <path d={`M${start}C${near} ${far} ${end}`} fill="none" stroke={theme[way]} strokeWidth={2} />
      <circle cx={end[0]} cy={end[1]} r={3.5} fill={theme[way]} />
    </g>
  )
}

function Ghost({ at, names, theme, z }) {
  const shown = names.slice(0, 4)
  const size = 12 / Math.min(z, 1)
  return (
    <g
      transform={`translate(${at[0] + 12 / z} ${at[1] + 6 / z})`}
      pointerEvents="none"
      fontSize={size}
      fontFamily={FONTS.mono}
    >
      {shown.map((name, i) => (
        <text
          key={i}
          y={(i + 1) * size * 1.5}
          fill={theme.out}
          stroke={theme.page}
          strokeWidth={size / 3}
          paintOrder="stroke"
        >
          {name}
          {i === 3 && names.length > 4 ? t(' 等 {{total}} 个', { total: names.length }) : ''}
        </text>
      ))}
    </g>
  )
}
