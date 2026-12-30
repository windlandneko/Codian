import { t } from '../../i18n/index.js'
import { memo, useContext, useMemo } from 'react'
import { labelsOf } from '../../board/graph.js'
import { reachOf } from '../../board/cards.js'
import {
  FRAME_HEAD,
  HEADER_SCALE,
  INSET,
  RADIUS,
  TITLE,
  SUBTITLE,
  TITLE_STEP,
  titleScale,
  frameHeader,
  signsOf,
} from '../../board/layout.js'
import { overviewPaths } from '../../board/ribbons.js'
import { connect } from '../../board/routes.js'
import { isBackdrop } from '../../board/shapes.js'
import { FONTS } from '../../board/theme.js'
import { Block } from './Block.jsx'
import { Lines } from './Lines.jsx'
import { useStore } from '../store.js'
import { Detail, Interactive, Lod } from './Lod.jsx'
import { LinkLabel, RibbonLabel, Wires } from './links.jsx'
import { OpenPreview } from './OpenPreview.jsx'
import { Shape } from './Shape.jsx'

export { Detail }

const place = ({ hit, x, y }) => ({
  'data-hit': hit,
  'data-move': hit,
  transform: `translate(${x} ${y})`,
})

const ALL_VISIBLE = new Set()
export const Scene = memo(function Scene({
  plan,
  wiring,
  theme,
  focus,
  selection,
  trace = focus,
  hidden = ALL_VISIBLE,
}) {
  const showEdges = !hidden.has('edge')
  const detail = focus?.detail && showEdges
  const labels = !hidden.has('labels')
  const { view, blocks, frames, header } = plan
  const { lines } = wiring
  const flows = detail ? [] : plan.flows
  const links = detail ? [] : wiring.links
  const shapes = detail ? wiring.shapes.filter((shape) => shape.type !== 'arrow') : wiring.shapes
  const scale = Math.max(1, ...view.index.graph.files.map(({ lines }) => lines))
  const [below, above] = [shapes.filter(isBackdrop), shapes.filter((shape) => !isBackdrop(shape))]
  const highlighted = focus?.flows.size ? focus.flows : null
  const dim = Boolean(focus?.dim)
  const contextOpacity = dim ? theme.dim : 1
  const ribbons = useMemo(
    () => groupWires(flows, blocks, theme, highlighted, dim),
    [flows, blocks, theme, highlighted, dim],
  )
  const manual = links
    .filter((link) => lines.has(link.id))
    .map(({ id, item }) => {
      const paint = theme.paints[item.color ?? 'gray']
      const key = 'link:' + id
      return {
        key,
        hit: key,
        line: lines.get(id),
        width: 1.5,
        half: 5,
        title: item.note,
        color: paint.deep,
        paint,
        note: item.note,
        dash: item.dashed ? '7 6' : undefined,
      }
    })
  // 已展开的依赖组里，悬停只改高亮，不重算所有明细线的走法。
  const routes = useMemo(
    () => (showEdges && trace?.edges.length ? traceRoutes(plan, wiring.boxes, trace) : null),
    [plan, wiring.boxes, trace, showEdges],
  )
  const traces = routes ? traceWires(view, routes, focus, theme) : []
  return (
    <>
      <g opacity={contextOpacity}>
        {header && <Title header={header} theme={theme} />}
        {frames.map((frame) => (
          <Frame key={frame.id} frame={frame} theme={theme} />
        ))}
        {below.map((shape) => (
          <Shape key={shape.id} shape={shape} theme={theme} labels={labels} />
        ))}
      </g>
      <Lod at={frames.length ? 'near' : 'near mid map'}>
        <Wires wires={ribbons} outline={theme.card} />
      </Lod>
      {frames.length > 0 && flows.length > 0 && (
        <Lod at="mid map">
          <FrameWires {...{ plan, theme, highlighted, dim }} />
        </Lod>
      )}
      {blocks.map((block) => (
        <g key={block.id} {...place(block)}>
          <Block
            selected={selection?.has(block.hit)}
            resizable={selection?.size === 1 && selection.has(block.hit)}
            {...{ block, theme, scale }}
            marks={focus?.marks.get(block.id)}
            dim={dim}
          />
        </g>
      ))}
      {labels && (
        <Lod at="near">
          {ribbons
            .filter(({ line, hot }) => line.major || hot)
            .map(({ key, line, paint, hot, move, opacity, title }) => (
              <g key={key} data-move={move} opacity={opacity}>
                <RibbonLabel flow={line} paint={paint} title={title} hot={hot} />
                {line.backLabel && (
                  <RibbonLabel
                    flow={line.back}
                    label={line.backLabel}
                    paint={theme.paints[line.back.link.item.color ?? 'gray']}
                    title={title}
                    hot={hot}
                  />
                )}
              </g>
            ))}
        </Lod>
      )}
      <g opacity={contextOpacity}>
        <Wires wires={manual} outline={theme.card} />
        {labels &&
          manual
            .filter((wire) => wire.note && !wire.line.label.hidden)
            .map(({ key, hit, line, note, paint }) => (
              <LinkLabel key={key} hit={hit} line={line} note={note} paint={paint} />
            ))}
        {above.map((shape) => (
          <Shape key={shape.id} shape={shape} theme={theme} labels={labels} />
        ))}
      </g>
      <Wires wires={traces} />
    </>
  )
})

function FrameWires({ plan, theme, highlighted, dim }) {
  const lines = useMemo(() => {
    const boxes = [...plan.frames, ...plan.blocks.filter((block) => !block.frame)].map((box) => ({
      ...box,
      id: box.hit,
    }))
    return overviewPaths(boxes, plan.view.outer, signsOf(plan.header, []))
  }, [plan])
  const wires = lines.map((line) => {
    const { source, target, members, width } = line
    const hot = members.some((id) => highlighted?.has(id))
    const paint = theme.paints[source.color ?? 'gray']
    const key = 'outer:' + line.id
    return {
      key,
      hit: key,
      line,
      width,
      half: width * 0.58 + 4.8,
      color: hot ? paint.deep : paint.flow,
      opacity: dim && !hot ? 0.12 : 1,
      title: t('{{title}} → {{target}} · {{count}} 对卡片', {
        title: source.title,
        target: target.title,
        count: members.length,
      }),
    }
  })
  return <Wires wires={wires} outline={theme.card} />
}

function groupWires(flows, blocks, theme, highlighted, dim) {
  const colors = new Map(blocks.map((block) => [block.id, block.color]))
  return flows.map((flow) => {
    const hot = highlighted?.has(flow.id) || (flow.back && highlighted?.has(flow.back.id))
    const paint = theme.paints[flow.link?.item.color ?? colors.get(flow.from) ?? 'gray']
    const width = flow.width + (hot ? 1.2 : 0)
    const color = hot || (!flow.label.lift && !flow.label.hidden) ? paint.deep : paint.flow
    const key = 'bundle:' + flow.id
    return {
      key,
      hit: key,
      move: 'flow:' + flow.id,
      title: [flow, flow.back]
        .filter(Boolean)
        .map((item) =>
          [
            t('{{from}} → {{to}} · {{pairs}} 对文件 · {{refs}} 处引用', {
              from: item.from,
              to: item.to,
              pairs: item.pairs.length,
              refs: item.refs.length,
            }),
            item.link?.item.note,
            item.targets.map((t) => t.name).join(', '),
          ]
            .filter(Boolean)
            .join(' · '),
        )
        .join('\n'),
      line: flow,
      width,
      half: width * 0.58 + 4.8,
      color,
      paint,
      hot,
      opacity: dim && !hot ? 0.12 : 1,
    }
  })
}

function traceRoutes(plan, boxes, { edges, own }) {
  // 选中和悬停的那一行，圈是放大的，线要接到放大后的圈上
  const row = (id, flexible) => {
    const box = boxes({ type: 'row', id })
    if (box && flexible && own?.size === 1) return { ...box, flexible: true }
    if (!box || !own?.has(id) || box.block.fold) return box
    const { into, out } = plan.view.rows.get(id)
    return { ...box, into: reachOf(into, box.lineHeight), out: reachOf(out, box.lineHeight) }
  }
  return connect(
    plan.blocks,
    edges.map(({ edge, way }) => ({
      id: edge.id,
      from: row(edge.from, way === 'into'),
      to: row(edge.to, way === 'out'),
      head: 11,
      margin: way === 'into' ? 22 : 15,
    })),
    plan.signs,
  )
}

function traceWires(view, lines, { edges, detail, active }, theme) {
  return edges
    .filter(({ edge }) => lines.has(edge.id))
    .map(({ edge, way, hot }) => ({
      key: 'edge:' + edge.id,
      hit: detail ? 'edge:' + edge.id : undefined,
      line: lines.get(edge.id),
      color: theme[way],
      width: hot ? 2.8 : 1.7,
      opacity: active && !hot ? 0.22 : 1,
      half: hot ? 5.8 : 5,
      title: detail ? edgeTitle(view, edge) : undefined,
    }))
}

function edgeTitle({ index, rows }, edge) {
  const endpoints = [edge.from, edge.to].map((id) => rows.get(id).name)
  const names = labelsOf(index, edge.refs).map((target) => target.name)
  return [endpoints.join(' → '), names.join(', '), t('{{count}} 处引用', { count: edge.refs.length })]
    .filter(Boolean)
    .join('\n')
}

function ZoomTitle({ camera, children }) {
  const scale = useStore(camera, ({ z }) => titleScale(z))
  return <g transform={`scale(${scale})`}>{children}</g>
}

function Title({ header, theme }) {
  const camera = useContext(Interactive)
  const level = useContext(Detail)
  const text = (
    <g fontFamily={FONTS.ui}>
      <text
        data-edit="board:title"
        data-hit="board:title"
        y={TITLE}
        fontSize={TITLE}
        fontWeight={700}
        fill={theme.text}
      >
        {header.title}
      </text>
      <g data-hit="board:note">
        <Lines
          edit="board:note"
          lines={header.lines}
          x={0}
          y={TITLE + 10 + SUBTITLE}
          step={TITLE_STEP}
          size={SUBTITLE}
          color={theme.soft}
        />
      </g>
    </g>
  )
  return (
    <g transform={`translate(0 ${header.y})`}>
      {camera ? (
        <ZoomTitle camera={camera}>{text}</ZoomTitle>
      ) : (
        <g transform={`scale(${HEADER_SCALE[level]})`}>{text}</g>
      )}
    </g>
  )
}

const Frame = memo(function Frame({ frame, theme }) {
  const { width, height, noteLines } = frame
  const paint = theme.paints[frame.color ?? 'gray']
  return (
    <g {...place(frame)} fontFamily={FONTS.ui}>
      <rect
        width={width}
        height={height}
        rx={RADIUS + 4}
        fill={paint.zone}
        stroke={paint.flow}
        strokeOpacity={0.6}
      />
      {['near', 'mid', 'map'].map((level) => (
        <Lod key={level} at={level}>
          <FrameTitle frame={frame} color={paint.ink} level={level} />
        </Lod>
      ))}
      <Lod at="near mid">
        <Lines lines={noteLines} x={INSET} y={FRAME_HEAD} step={18} size={13} color={theme.soft} />
      </Lod>
    </g>
  )
})

function FrameTitle({ frame, color, level }) {
  const { title, size, end } = frameHeader(frame, level)
  return (
    <>
      <text
        data-edit={frame.hit}
        x={INSET}
        y={FRAME_HEAD / 2 + size * 0.36}
        fontSize={size}
        fontWeight={600}
        fill={color}
      >
        {title}
      </text>
      <OpenPreview box={frame} x={end} y={FRAME_HEAD / 2} color={color} far={level === 'map'} />
    </>
  )
}
