import { memo } from 'react'
import { LABEL } from '../../board/ribbons.js'
import { extend, tip } from '../../board/routes.js'
import { FONTS } from '../../board/theme.js'
import { Lod } from './Lod.jsx'
import { Names } from './Names.jsx'

export const Wires = memo(function Wires({ wires, outline }) {
  if (!wires.length) return null
  return (
    <g fill="none">
      {wires.map(({ key, ...wire }) => (
        <Wire key={key} outline={outline} {...wire} />
      ))}
    </g>
  )
})

const Wire = memo(function Wire({ line, width, outline, color, dash, hit, move, opacity, half, title }) {
  return (
    <g data-hit={hit} data-move={move} opacity={opacity} pointerEvents={hit ? undefined : 'none'}>
      {title && <title>{title}</title>}
      {hit && <path d={line.path} stroke="transparent" strokeWidth={width + 7} />}
      {outline && (
        <path
          d={line.path}
          stroke={outline}
          strokeOpacity={0.55}
          strokeWidth={width + 2}
          strokeDasharray={dash}
        />
      )}
      <path d={line.path} stroke={color} strokeWidth={width} strokeDasharray={dash} />
      <Tips line={line} color={color} width={width} half={half} />
    </g>
  )
})

function Tips({ line, color, width, half }) {
  const far = extend(line)
  const arrows = (path) => (
    <>
      <polygon points={tip(path, half)} fill={color} />
      {line.back && <polygon points={tip(path, half, true)} fill={color} />}
    </>
  )
  if (!far.path) return arrows(line)
  return (
    <>
      <Lod at="near">{arrows(line)}</Lod>
      <Lod at="mid map">
        <path d={far.path} stroke={color} strokeWidth={width} />
        {arrows(far)}
      </Lod>
    </>
  )
}

export const RibbonLabel = memo(function RibbonLabel({ flow, label = flow.label, paint: own, title, hot }) {
  const { x, y, angle, width, height, note, lines, lift, hidden } = label
  if (hidden && !hot) return null
  const framed = !lift || hot
  const top = (framed ? 0 : -lift) - height / 2
  return (
    <g
      data-hit={'bundle:' + flow.id}
      transform={`translate(${x} ${y}) rotate(${angle})`}
      fontSize={framed ? LABEL : LABEL - 0.5}
      textAnchor="middle"
      fontFamily={FONTS.ui}
    >
      <title>{title}</title>
      {/* 胶囊出现后原来写字的地方也算在里面，指针不会一碰就滑出去 */}
      <rect x={-width / 2} y={-lift - height / 2} width={width} height={lift + height} fill="transparent" />
      {framed && (
        <rect
          x={-width / 2}
          y={top}
          width={width}
          height={height}
          rx={Math.min(8.5, height / 2)}
          fill={own.deep}
          stroke={own.deep}
          strokeWidth={1}
        />
      )}
      {note && (
        <text data-edit={'bundle:' + flow.id} y={top + 12.5} fontWeight={500} fill={own.on}>
          {note}
        </text>
      )}
      {lines.map((line, i) => (
        <text
          key={i}
          y={top + 12.5 + (note ? i + 1 : i) * 14}
          fontWeight={framed ? 500 : 400}
          fill={framed ? own.on : own.soft}
        >
          <Names line={line} />
        </text>
      ))}
    </g>
  )
})

export function LinkLabel({ hit, line, note, paint }) {
  const { x, y, width, dx, dy } = line.label
  return (
    <g data-hit={hit} transform={`translate(${x} ${y})`} fontSize={LABEL} fontFamily={FONTS.ui}>
      <title>{note}</title>
      {(dx !== 0 || dy !== 0) && (
        <line x1={-dx} y1={-dy} x2={0} y2={0} stroke={paint.deep} strokeWidth={1.5} />
      )}
      <rect x={-width / 2} y={-8.5} width={width} height={17} rx={8.5} fill={paint.deep} />
      <text data-edit={hit} y={4} fontWeight={500} textAnchor="middle" fill={paint.on}>
        {line.label.note}
      </text>
    </g>
  )
}
