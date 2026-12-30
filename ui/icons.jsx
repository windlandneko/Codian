import { ArrowBigUp, Command, CornerDownLeft, Delete } from 'lucide-react'

const KEYS = { Enter: CornerDownLeft, Backspace: Delete, Command, Shift: ArrowBigUp }

export function Shortcut({ keys }) {
  return (
    <kbd aria-label={keys.join('+')}>
      {keys.map((key) => {
        const Glyph = KEYS[key]
        return Glyph ? <Glyph key={key} /> : key
      })}
    </kbd>
  )
}
