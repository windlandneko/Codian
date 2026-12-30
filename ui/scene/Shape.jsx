import { pencilEllipse, pencilLine, pencilRect, smooth } from '../../board/pencil.js'
import { TEXT_SIZE, boxOf } from '../../board/shapes.js'
import { wrap } from '../../board/text.js'
import { FONTS } from '../../board/theme.js'

export function Shape({ shape, theme, labels }) {
  const { type, id, points } = shape
  const paint = theme.paints[shape.color ?? 'gray']
  const color = paint.ink
  const box = boxOf(shape)
  const line = {
    fill: 'none',
    stroke: color,
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeDasharray: shape.dashed ? '7 6' : undefined,
  }
  const hit = 'shape:' + id
  if (type === 'text')
    return (
      <text
        data-edit={hit}
        data-step={(shape.font ?? TEXT_SIZE) * 1.4}
        data-hit={hit}
        fontSize={shape.font ?? TEXT_SIZE}
        fontFamily={FONTS.hand}
        fill={color}
      >
        {shape.text.split('\n').map((text, i) => (
          <tspan key={i} x={box.x} y={box.y + (shape.font ?? TEXT_SIZE) * (1.05 + i * 1.4)}>
            {text}
          </tspan>
        ))}
      </text>
    )
  if (type === 'rect' || type === 'ellipse') {
    const lines = shape.text ? wrap(shape.text, box.width - 20, 15) : []
    const top = box.y + box.height / 2 - (lines.length * 21) / 2
    return (
      <g data-hit={hit}>
        {shape.fill &&
          (type === 'rect' ? (
            <rect x={box.x} y={box.y} width={box.width} height={box.height} fill={paint.fill} />
          ) : (
            <ellipse
              cx={box.x + box.width / 2}
              cy={box.y + box.height / 2}
              rx={box.width / 2}
              ry={box.height / 2}
              fill={paint.fill}
            />
          ))}
        <path d={type === 'rect' ? pencilRect(box, id) : pencilEllipse(box, id)} {...line} />
        {lines.map((text, i) => (
          <text
            data-edit={hit}
            data-step={21}
            key={i}
            x={box.x + box.width / 2}
            y={top + 16 + i * 21}
            fontSize={15}
            fontFamily={FONTS.hand}
            fill={color}
            textAnchor="middle"
          >
            {text}
          </text>
        ))}
      </g>
    )
  }
  const path = type === 'pen' ? smooth(points) : pencilLine(points, id, type === 'arrow')
  const [a, b] = [points[Math.floor((points.length - 1) / 2)], points[Math.ceil((points.length - 1) / 2)]]
  return (
    <g data-hit={hit}>
      <path d={path} {...line} />
      {labels && shape.text && (
        <text
          data-edit={hit}
          x={(a[0] + b[0]) / 2}
          y={(a[1] + b[1]) / 2 + 5}
          fontSize={14}
          fontFamily={FONTS.hand}
          fill={color}
          textAnchor="middle"
          stroke={theme.page}
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {shape.text}
        </text>
      )}
    </g>
  )
}
