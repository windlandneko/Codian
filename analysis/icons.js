import codicons from '@iconify-json/codicon/icons.json' with { type: 'json' }
import set from '@iconify-json/vscode-icons/icons.json' with { type: 'json' }

const RULES = [
  [/(^|\/)vite\.config\.\w+$/, 'file-type-vite'],
  [/[._-](test|spec)\.[cm]?tsx?$/, 'file-type-testts'],
  [/[._-](test|spec)\.[cm]?jsx?$/, 'file-type-testjs'],
  [/\.config\.\w+$/, 'file-type-config'],
]
const FOLDERS = ['default-folder', 'default-folder-opened']

export const iconOf = (path, icon) => RULES.find(([pattern]) => pattern.test(path))?.[1] ?? icon

export const SYMBOLS = {
  函数: 'symbol-method',
  方法: 'symbol-method',
  类: 'symbol-class',
  类型: 'symbol-interface',
  变量: 'symbol-variable',
  样式: 'symbol-color',
  动画: 'symbol-event',
  混入: 'symbol-snippet',
}

export function codicon(name) {
  const { body, width = 16, height = 16 } = codicons.icons[name]
  return { name, size: Math.max(width, height), body }
}

export const drawings = (names) => [
  ...Array.from(new Set([...FOLDERS, ...names]), (name) => ({ name, size: 32, body: set.icons[name].body })),
  ...Array.from(new Set(['files', 'code', 'symbol-misc', ...Object.values(SYMBOLS)]), codicon),
]
