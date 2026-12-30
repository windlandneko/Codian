import { t } from '../i18n/index.js'
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { matrixOf } from '../board/matrix.js'
import { clip, textWidth } from '../board/text.js'
import { FONTS } from '../board/theme.js'
import { useStore } from './store.js'
import { useStudio } from './studio.js'
import { useCamera } from './useCamera.js'
import { World } from './World.jsx'
import './style/matrix.css'

const CELL = 20
const NAMED = 11

function fileLabel(name, width) {
  if (textWidth(name, 12) <= width) return name
  const parts = name.split('/')
  for (let i = 2; i < parts.length; i++) {
    const short = [parts[0], '…', ...parts.slice(i)].join('/')
    if (textWidth(short, 12) <= width) return short
  }
  return clip(name, width, 12)
}

export function Matrix({ ref }) {
  const { view, theme, viewport, selection, select, zoom, wheelAction } = useStudio()
  const [hover, setHover] = useState(null)
  const frame = useRef(null)
  const press = useRef(null)
  const { camera, jump, toWorld, framed, glide, zoomBy } = useCamera(frame, viewport, zoom, wheelAction)
  const { files, groups, cells, cellAt, label } = useMemo(() => {
    const matrix = matrixOf(view)
    const names = [...matrix.files.map((file) => file.name), ...matrix.groups.map((group) => group.id)]
    const label = Math.min(230, Math.max(110, ...names.map((name) => textWidth(name, 12) + 20)))
    for (const file of matrix.files) file.label = fileLabel(file.name, label - 20)
    for (const group of matrix.groups) group.label = clip(group.id, label - 20, 12)
    return { ...matrix, label }
  }, [view])
  const spot = hover?.files === files ? hover : null
  const size = files.length * CELL
  const named = useStore(camera, (now) => now && now.z * CELL >= NAMED)
  const all = { x: 0, y: 0, width: size, height: size }

  useImperativeHandle(ref, () => ({
    fit: () => glide(framed(all)),
    reset: () => zoomBy(1 / camera.get().z),
    zoomBy,
  }))
  useLayoutEffect(() => {
    if (!camera.get()) jump(framed(all, { largest: 1.4 }))
  }, [])

  const at = (event) => {
    const [x, y] = toWorld(event).map((value) => Math.floor(value / CELL))
    return files[x] && files[y] ? { i: y, j: x, cell: cellAt(y, x), files } : null
  }
  const pointer = {
    onContextMenu: (event) => event.preventDefault(),
    onPointerDown(event) {
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      jump(camera.get())
      setHover(null)
      press.current = {
        x: event.clientX,
        y: event.clientY,
        camera: camera.get(),
        select: event.button === 0 && frame.current.contains(event.target),
        moved: false,
      }
    },
    onPointerMove(event) {
      const from = press.current
      if (!from) {
        const next = frame.current.contains(event.target) ? at(event) : null
        return setHover((old) =>
          old?.files === next?.files && old?.i === next?.i && old?.j === next?.j ? old : next,
        )
      }
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      from.moved ||= Math.hypot(dx, dy) > 4
      if (from.moved) jump({ ...from.camera, x: from.camera.x + dx, y: from.camera.y + dy })
    },
    onPointerUp(event) {
      const from = press.current
      press.current = null
      if (!from?.select || from.moved) return
      const cell = at(event)?.cell
      select(cell ? [cell.id] : [])
    },
    onPointerCancel: () => {
      press.current = null
    },
    onPointerLeave: () => setHover(null),
  }
  return (
    <div className="matrix" style={{ '--label': label + 'px' }} {...pointer}>
      {files.length ? <Corner {...{ files, spot }} /> : <div className="corner">{t('画板为空')}</div>}
      {named !== null && <Heads {...{ files, groups, camera, named, spot, theme, label, frame }} />}
      <div ref={frame} className="cells">
        <svg>
          <World camera={camera}>
            {groups.map(({ id, color, start, length }) => (
              <rect
                key={id}
                x={start * CELL}
                y={start * CELL}
                width={length * CELL}
                height={length * CELL}
                fill={theme.paints[color ?? 'gray'].fill}
                stroke={theme.paints[color ?? 'gray'].line}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <FileGrid camera={camera} size={size} color={theme.text} />
            <path
              d={groups
                .slice(1)
                .map(({ start }) => `M0 ${start * CELL}H${size}M${start * CELL} 0V${size}`)
                .join('')}
              stroke={theme.text}
              strokeOpacity={0.12}
              vectorEffect="non-scaling-stroke"
            />
            {spot && (
              <g fill={theme.text} fillOpacity={0.06}>
                <rect y={spot.i * CELL} width={size} height={CELL} />
                <rect x={spot.j * CELL} width={CELL} height={size} />
              </g>
            )}
            <path d={`M0 0L${size} ${size}`} stroke={theme.rule} strokeWidth={CELL * 0.3} />
            <Cells {...{ cells, selection, theme }} />
          </World>
        </svg>
      </div>
    </div>
  )
}

const Cells = memo(function Cells({ cells, selection, theme }) {
  return cells.map(({ i, j, weight, id }) => (
    <rect
      key={id}
      x={j * CELL + 1}
      y={i * CELL + 1}
      width={CELL - 2}
      height={CELL - 2}
      rx={2}
      fill={j < i ? theme.bad : theme.out}
      fillOpacity={Math.min(1, 0.3 + weight * 0.1)}
      stroke={selection.has(id) ? theme.text : 'none'}
      strokeWidth={2.5}
    />
  ))
})

function Corner({ files, spot }) {
  if (!spot)
    return (
      <div className="corner">
        <div className="axes">
          <b>{t('行标签')}</b>
          <span>{t('引用方')}</span>
          <b>{t('列')}</b>
          <span>{t('被引用方')}</span>
        </div>
      </div>
    )
  const { i, j, cell } = spot
  return (
    <div className="corner">
      <b>{files[i].name}</b>
      {i !== j && <span>{cell ? t('依赖权重 {{weight}}', { weight: cell.weight }) : t('无直接依赖')}</span>}
      {i !== j && <b>{files[j].name}</b>}
    </div>
  )
}

function FileGrid({ camera, size, color }) {
  const z = useStore(camera, (now) => now?.z)
  if (!(z > 1)) return null
  return (
    <>
      <pattern id="matrix-grid" patternUnits="userSpaceOnUse" width={CELL} height={CELL}>
        <path d={`M0 ${CELL}V0H${CELL}`} fill="none" stroke={color} strokeWidth={2 / z} />
      </pattern>
      <rect width={size} height={size} fill="url(#matrix-grid)" opacity={0.07 * Math.min(1, z - 1)} />
    </>
  )
}

function Heads({ files, groups, camera, named, spot, theme, label, frame }) {
  const { x, y, z } = useStore(camera)
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBounds(entry.contentRect))
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [frame])
  const step = CELL * z
  const fontSize = named ? Math.min(12, step * 0.72) : 12
  function axis(top) {
    const offset = top ? x : y
    const limit = top ? bounds.width : bounds.height
    const text = (key, name, at, color, full) => (
      <text
        key={key}
        fill={color}
        transform={top ? `translate(${at} ${label - 8}) rotate(-90)` : `translate(${label - 8} ${at})`}
      >
        <title>{full}</title>
        {name}
      </text>
    )
    if (named) {
      const start = Math.max(0, Math.floor(-offset / step))
      const end = Math.min(files.length, Math.ceil((limit - offset) / step))
      const items = []
      for (let i = start; i < end; i++) {
        const { path, label: name } = files[i]
        items.push(
          text(
            path,
            name,
            offset + (i + 0.5) * step,
            (top ? spot?.j : spot?.i) === i ? theme.text : theme.soft,
            path,
          ),
        )
      }
      return items
    }
    return groups.map(({ id, color, start, length, label: name }) => {
      const left = Math.max(0, offset + start * step)
      const right = Math.min(limit, offset + (start + length) * step)
      if (right - left < NAMED) return null
      return text(id, name, (left + right) / 2, color ? theme.paints[color].ink : theme.soft, id)
    })
  }
  const font = { fontSize, fontFamily: FONTS.ui, dominantBaseline: 'central' }
  return (
    <>
      <svg className="top" {...font}>
        {axis(true)}
      </svg>
      <svg className="side" textAnchor="end" {...font}>
        {axis(false)}
      </svg>
    </>
  )
}
