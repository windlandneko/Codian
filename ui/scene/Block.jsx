import { ChevronRight } from 'lucide-react'
import { memo, useContext } from 'react'
import { FONT, HEAD, LINE, SHADOW, SIDE, STAT_ICON, TEXT_X, cardHeader } from '../../board/cards.js'
import { RADIUS } from '../../board/layout.js'
import { FONTS } from '../../board/theme.js'
import { Lines } from './Lines.jsx'
import { Interactive, Lod } from './Lod.jsx'
import { OpenPreview } from './OpenPreview.jsx'
import { Row } from './Row.jsx'

export const Block = memo(function Block({ block, theme, scale, marks, dim, selected, resizable }) {
  const paint = theme.paints[block.color ?? 'gray']
  const interactive = useContext(Interactive)
  const opacity = dim && !marks ? theme.dim : 1
  return (
    <g fontFamily={FONTS.ui}>
      <g opacity={opacity}>
        <Shell {...{ block, paint }} highlight={interactive && selected ? theme.out : undefined} />
        {/* 边框在端口和箭头下方，拖动时优先命中可见控件。 */}
        {resizable && interactive && (
          <g stroke="transparent" strokeWidth={12}>
            <line data-resize="w" y2={block.height - SHADOW} vectorEffect="non-scaling-stroke" />
            <line
              data-resize="e"
              x1={block.width}
              x2={block.width}
              y2={block.height - SHADOW}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )}
        <Lod at="map">
          <Distant {...{ block, paint, scale }} />
        </Lod>
        {['near', 'mid', 'map'].map((level) => (
          <Lod key={level} at={level}>
            <CardTitle {...{ block, paint, level }} />
          </Lod>
        ))}
      </g>
      <Lod at="near mid">
        <g opacity={opacity}>
          <Remarks block={block} color={theme.soft} />
        </g>
        {block.rows.map((row) => (
          <Row
            key={row.id}
            {...{ row, paint, theme }}
            mark={marks?.get(row.id)}
            dim={dim && !marks?.has(row.id)}
          />
        ))}
      </Lod>
    </g>
  )
}, sameBlock)

function Shell({ block, paint, highlight }) {
  const { width } = block
  const height = block.height - SHADOW
  const r = RADIUS
  const top = `M0 ${HEAD}V${r}a${r} ${r} 0 0 1 ${r} ${-r}H${width - r}a${r} ${r} 0 0 1 ${r} ${r}V${HEAD}z`
  return (
    <g className="shell">
      <rect y={SHADOW} width={width} height={height} rx={r} fill={paint.shadow} />
      <rect width={width} height={height} rx={r} fill={paint.card} />
      <Lod at="map">
        <rect width={width} height={height} rx={r} fill={paint.fill} />
      </Lod>
      <Lod at="near mid">
        {height > HEAD ? (
          <path d={top} fill={paint.bar} />
        ) : (
          <rect width={width} height={height} rx={r} fill={paint.bar} />
        )}
      </Lod>
      <rect
        x={0.5}
        y={0.5}
        width={width - 1}
        height={height - 1}
        rx={r - 0.5}
        fill="none"
        stroke={highlight ?? paint.line}
        strokeWidth={highlight && 1.5}
        vectorEffect={highlight && 'non-scaling-stroke'}
      />
    </g>
  )
}

const titleTarget = (block) => (block.type === 'file' ? { 'data-go': block.id } : { 'data-edit': block.hit })

function CardTitle({ block, paint, level }) {
  const interactive = useContext(Interactive)
  const far = level === 'map'
  const { title, end, facts, path, pathX, size, left, x, start } = cardHeader(block, level, interactive)
  const y = (far ? block.height : HEAD) / 2
  const baseline = y + size * 0.36
  const arrow = far ? 24 : 14
  return (
    <>
      {interactive && block.foldable && (
        <g data-fold={block.id} aria-expanded={!block.fold} transform={`translate(${start - left} ${y})`}>
          <rect y={-HEAD / 2} width={left} height={HEAD} fill="transparent" />
          <ChevronRight
            x={(left - arrow) / 2}
            y={-arrow / 2}
            size={arrow}
            color={paint.ink}
            strokeWidth={2.5}
          />
        </g>
      )}
      <text
        {...titleTarget(block)}
        x={x}
        y={baseline}
        textAnchor={far ? 'middle' : undefined}
        fontSize={size}
        fontWeight={600}
        fill={paint.ink}
      >
        {title}
      </text>
      {facts && (
        <g color={paint.soft} fill={paint.soft} fontSize={FONT.meta} transform={`translate(0 ${y})`}>
          {path && (
            <text x={pathX} dy="0.36em">
              {path}
            </text>
          )}
          {facts.map(({ icon, label, text, x, width }) => (
            <g key={icon} transform={`translate(${x} 0)`}>
              <title>{label}</title>
              <use href={'#' + icon} y={-STAT_ICON / 2} width={STAT_ICON} height={STAT_ICON} />
              <text x={width} dy="0.36em" textAnchor="end">
                {text}
              </text>
            </g>
          ))}
        </g>
      )}
      <OpenPreview box={block} x={end} y={y} color={paint.ink} far={far} />
    </>
  )
}

function Remarks({ block, color }) {
  const { noteLines, names } = block
  return (
    <>
      <Lines
        x={SIDE}
        lines={noteLines}
        y={HEAD + (block.rows.length ? 19 : 18)}
        size={FONT.note}
        color={color}
        step={LINE}
      />
      <Lines
        x={TEXT_X}
        lines={names}
        y={HEAD + 18 + noteLines.length * LINE}
        size={FONT.detail}
        color={color}
        step={LINE}
      />
    </>
  )
}

function Distant({ block, paint, scale }) {
  return block.rows.map(({ id, type, lines, x, y, width }) =>
    (type === 'file' || type === 'symbol') && lines > 0 ? (
      <rect
        key={id}
        x={x + SIDE}
        y={y + 7}
        width={Math.max(6, Math.sqrt(lines / scale) * (width - SIDE * 2))}
        height={11}
        rx={3}
        fill={paint.bar}
        opacity={0.6}
      />
    ) : null,
  )
}

// 拖动时每张卡片都会换新对象，但只有位置变了，里面不用重画
function sameBlock(before, after) {
  return (
    before.block.rows === after.block.rows &&
    before.block.width === after.block.width &&
    ['theme', 'scale', 'marks', 'dim', 'selected', 'resizable'].every((name) => before[name] === after[name])
  )
}
