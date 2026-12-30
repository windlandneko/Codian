import { SquareArrowOutUpRight } from 'lucide-react'
import { useContext } from 'react'
import { HEAD, previewSpace } from '../../board/cards.js'
import { Interactive } from './Lod.jsx'

export function OpenPreview({ box, x, y, color, far = false }) {
  const interactive = useContext(Interactive)
  if (!interactive || !box.preview) return null
  const label = box.preview.openLabel
  const space = previewSpace(box, far)
  const height = Math.max(HEAD, space)
  const size = Math.round(space * 0.67)
  return (
    <g data-open-preview="" aria-label={label} transform={`translate(${x} ${y})`} opacity={0}>
      <title>{label}</title>
      <rect y={-height / 2} width={space} height={height} rx={5} fill={color} opacity={0} />
      <SquareArrowOutUpRight x={(space - size) / 2} y={-size / 2} size={size} color={color} />
    </g>
  )
}
