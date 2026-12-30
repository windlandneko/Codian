import { send } from './api.js'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

// 图标的图形在页面别处，导出时一起带上
export function svgOf(scene, box, background, margin = 32) {
  const [x, y, width, height] = [
    box.x - margin,
    box.y - margin,
    box.width + margin * 2,
    box.height + margin * 2,
  ]
  const frame = `x="${x}" y="${y}" width="${width}" height="${height}"`
  const copy = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const root = createRoot(copy)
  flushSync(() => root.render(scene))
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}"><rect ${frame} fill="${background}"/>${document.getElementById('icons').innerHTML}${copy.innerHTML}</svg>`
  root.unmount()
  return { text, width, height }
}

export function downloadSvg({ text }, name) {
  send('export', { name, text })
}

export async function copyPng({ text, width, height }) {
  const picture = new Image()
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text)
  await picture.decode()
  const canvas = document.createElement('canvas')
  const scale = Math.min(2, 8000 / Math.max(width, height))
  canvas.width = width * scale
  canvas.height = height * scale
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve))
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}
