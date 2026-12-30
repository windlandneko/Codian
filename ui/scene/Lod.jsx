import { createContext, useContext } from 'react'

export const Detail = createContext('near')
export const Interactive = createContext(false)

// 画布复用各档节点，缩放时只切换 CSS。导出只生成指定档位。
export function Lod({ at, children }) {
  const level = useContext(Detail)
  const interactive = useContext(Interactive)
  if (!interactive) return at.split(' ').includes(level) ? children : null
  return <g className={'lod ' + at}>{children}</g>
}
