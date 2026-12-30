import { useLayoutEffect, useState } from 'react'
import { themeOf, themes } from '../board/theme.js'

function readTheme() {
  const body = document.body
  const kind = body.dataset.vscodeThemeKind
  const dark = kind === 'vscode-dark' || kind === 'vscode-high-contrast'
  const highContrast = body.classList.contains('vscode-high-contrast')
  const style = getComputedStyle(body)
  // SVG 和导出共用不透明的十六进制颜色。把半透明边框合成到编辑器背景上。
  const ctx = document.createElement('canvas').getContext('2d')
  const colors = {}
  for (const [key, base] of Object.entries(themes.light)) {
    if (typeof base !== 'string') continue
    const value = style.getPropertyValue('--' + key).trim()
    if (!value) continue
    if (/^#[0-9a-f]{6}$/i.test(value)) {
      colors[key] = value
      continue
    }
    ctx.fillStyle = colors.page
    ctx.fillRect(0, 0, 1, 1)
    ctx.fillStyle = value
    ctx.fillRect(0, 0, 1, 1)
    colors[key] =
      '#' +
      Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (n) => n.toString(16).padStart(2, '0')).join(
        '',
      )
  }
  return themeOf(Number(dark), colors, highContrast)
}

export function useTheme() {
  const [theme, setTheme] = useState(readTheme)
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()))
    observer.observe(document.documentElement, { attributeFilter: ['style'] })
    observer.observe(document.body, { attributeFilter: ['class', 'data-vscode-theme-id'] })
    return () => observer.disconnect()
  }, [])
  return theme
}
