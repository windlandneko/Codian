export function Lines({ lines, x, y, step, size, color, edit }) {
  return lines.map((line, i) => (
    <text
      data-edit={edit}
      data-step={edit && step}
      key={i}
      x={x}
      y={y + i * step}
      fontSize={size}
      fill={color}
    >
      {line}
    </text>
  ))
}
