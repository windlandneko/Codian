import { useStore } from './store.js'

export function World({ camera, children }) {
  const transform = useStore(camera, (now) => now && `translate(${now.x} ${now.y}) scale(${now.z})`)
  return <g transform={transform ?? undefined}>{children}</g>
}
