import { t } from '../../i18n/index.js'
import { ChevronRight } from 'lucide-react'
import { memo, useContext } from 'react'
import { FONT, ICON, REMARK_LINE, SIDE, cut, portRadius, wordsOf } from '../../board/cards.js'
import { textWidth } from '../../board/text.js'
import { Interactive, Lod } from './Lod.jsx'
import { Lines } from './Lines.jsx'
import { Names } from './Names.jsx'

export const Row = memo(function Row({ row, paint, theme, mark, dim }) {
  const { type, x, y, width, height, color } = row
  const opacity = dim ? theme.dim : 1
  if (type === 'section' || type === 'note') return <Heading {...{ row, theme }} opacity={opacity} />
  const middle = row.lineHeight / 2
  const self = mark?.way === 'self'
  const tint = color && theme.paints[color]
  const accent = !self && mark?.way !== 'plain' ? theme[mark?.way] : undefined
  const ink = self ? theme.card : undefined
  const colors = {
    strong: ink ?? accent ?? tint?.ink ?? theme.text,
    soft: ink ?? accent ?? tint?.ink ?? theme.soft,
    faint: ink ?? tint?.ink ?? theme.faint,
    bad: ink ?? theme.bad,
  }
  return (
    <g data-hit={'row:' + row.id} transform={`translate(${x} ${y})`}>
      <g opacity={opacity}>
        <rect
          className={self || accent || tint ? undefined : 'row'}
          // 占满整行，行与行之间不能有缝，否则指针划过去时高亮会断一下
          width={width}
          height={height}
          // 透明度写在颜色里（21 约为 13%），分开写的话过渡时两者不同步，会闪一下实色
          fill={self ? theme.chosen : accent ? accent + '21' : (tint?.bar ?? 'transparent')}
        />
        <Icon {...{ row, middle }} color={colors.strong} />
        <Lod at="mid">
          <Name {...{ row, middle }} color={colors.strong} />
        </Lod>
        <Lod at="near">
          <Words {...{ row, theme, mark, middle, colors }} />
        </Lod>
        {row.note && (
          <Lines
            lines={row.noteLines}
            x={row.spots.name}
            y={row.lineHeight + 9}
            size={FONT.remark}
            step={REMARK_LINE}
            color={colors.soft}
            edit={type === 'text' ? undefined : 'row:' + row.id}
          />
        )}
      </g>
      <Lod at="near">
        <Ports {...{ row, paint, theme, middle, self, accent, opacity }} />
      </Lod>
    </g>
  )
})

function Heading({ row: { type, name, noteLines, x, y, width, height, spots }, theme, opacity }) {
  if (type === 'note')
    return (
      <g opacity={opacity}>
        <Lines
          lines={noteLines}
          x={x + spots.name}
          y={y + 14}
          size={FONT.remark}
          step={REMARK_LINE}
          color={theme.soft}
        />
      </g>
    )
  const start = x + spots.name + textWidth(name, 12.5) + 8
  return (
    <g opacity={opacity}>
      <text
        x={x + spots.name}
        y={y + height - 8}
        fontSize={12}
        fontWeight={600}
        fill={theme.soft}
        opacity={0.85}
      >
        {name}
      </text>
      <path d={`M${start} ${y + height - 12}H${x + width - SIDE}`} stroke={theme.rule} />
    </g>
  )
}

function Icon({ row, color, middle }) {
  const interactive = useContext(Interactive)
  if (!row.icon) return null
  const size = ICON
  const position = { x: row.spots.icon, y: middle - size / 2 }
  const icon = <use href={'#' + row.icon} color={color} {...position} width={size} height={size} />
  if (!interactive || !row.expandable) return icon
  return (
    <g className="disclosure" data-symbols={row.id} aria-expanded={row.open} color={color}>
      <title>{row.open ? t('收起符号') : t('展开符号')}</title>
      <rect x={position.x - 2} width={size + 4} height={row.lineHeight} fill="transparent" />
      {icon}
      <ChevronRight {...position} size={size} />
    </g>
  )
}

function Name({ row, middle, color }) {
  const size = 16
  const left = row.spots.name
  return (
    <text
      data-edit={row.type === 'text' ? 'row:' + row.id : undefined}
      data-go={row.file && row.id}
      x={left}
      y={middle + size * 0.36}
      fontSize={size}
      fontWeight={500}
      fill={color}
    >
      {cut(row.name, row.width - left - 10, size)}
    </text>
  )
}

function Words({ row, theme, mark, middle, colors }) {
  const { alerts, lines, spots, type, depth } = row
  const { folder, name, detail } = wordsOf(row, mark?.names)
  const baseline = middle + 4.6
  const from = spots.name + textWidth(folder, FONT.name)
  const end = from + textWidth(name, FONT.name)
  const size = depth ? 12 : FONT.name
  const huge = alerts?.has('体量过大')
  return (
    <>
      <text
        data-edit={type === 'text' ? 'row:' + row.id : undefined}
        x={spots.name}
        y={baseline}
        fontSize={size}
        fontWeight={depth || type === 'text' ? 400 : 500}
        fill={row.missing ? theme.bad : colors.strong}
      >
        {folder && (
          <tspan fontWeight={400} fill={colors.soft}>
            {folder}
          </tspan>
        )}
        <tspan data-go={row.file && row.id}>{name}</tspan>
      </text>
      {detail && (
        <text
          x={spots.detail}
          y={baseline}
          fontSize={FONT.detail}
          fill={mark?.names ? colors.strong : colors.soft}
        >
          <Names line={detail} />
        </text>
      )}
      {lines > 0 && (
        <text
          x={spots.end}
          y={baseline}
          fontSize={FONT.meta}
          textAnchor="end"
          fontWeight={huge ? 600 : 400}
          fill={huge ? colors.bad : colors.faint}
        >
          {lines}
        </text>
      )}
      {alerts?.has('未使用') && <path d={`M${from} ${baseline - 4.5}H${end}`} stroke={colors.strong} />}
      {(alerts?.has('循环依赖') || alerts?.has('架构违规')) && (
        <path d={squiggle(from, baseline + 3.5, end - from)} fill="none" stroke={colors.bad} />
      )}
    </>
  )
}

function Ports({ row, paint, theme, middle, accent, self, opacity }) {
  const unit = (count) => t(row.unit ?? '文件单位', { count })
  const port = (way, count, x, hot, label) => {
    const big = portRadius(count, row.lineHeight)
    return (
      <g className={self ? 'port picked' : 'port'} data-way={way} opacity={count || self ? 1 : 0}>
        <title>{label}</title>
        <circle
          cx={x}
          cy={middle}
          r={self ? big : portRadius(count)}
          style={{ '--radius': big + 'px' }}
          strokeWidth={self ? 1.5 : 1}
          fill={paint.card}
          stroke={self ? theme.chosen : hot ? theme.bad : (accent ?? paint.flow)}
          strokeOpacity={opacity * (hot || accent || self ? 1 : 0.75)}
        />
        <text
          x={x}
          y={middle}
          opacity={opacity}
          dy="0.34em"
          fontSize={count >= 100 ? 9.5 : 10.5}
          className={count ? undefined : 'none'}
          fontWeight={!count ? 400 : self ? 800 : 600}
          textAnchor="middle"
          fill={!count ? theme.faint : hot ? theme.bad : (accent ?? paint.ink)}
        >
          {count > 999 ? '1k+' : count || 0}
        </text>
      </g>
    )
  }
  return (
    <>
      {port(
        'into',
        row.into,
        0,
        row.alerts?.has('被使用较多'),
        t('被 {{files}} 个{{unit}}引用', { files: row.into || 0, unit: unit(row.into || 0) }),
      )}
      {port(
        'out',
        row.out,
        row.width,
        row.alerts?.has('依赖项较多'),
        row.out === undefined
          ? t('拖出连线')
          : t('依赖 {{out}} 个{{unit}}', { out: row.out, unit: unit(row.out) }),
      )}
    </>
  )
}

const squiggle = (x, y, width) =>
  `M${x} ${y}q1.5 -2.4 3 0${'t3 0'.repeat(Math.max(1, Math.round(width / 3) - 1))}`
