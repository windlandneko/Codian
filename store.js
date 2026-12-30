import { encodeBaseline, decodeBaseline } from './board/baseline.js'
import { messageError } from './i18n/index.js'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { BOARD_FOLDER, boardFile } from './board/format.js'

export function store(root) {
  const folder = join(root, BOARD_FOLDER)
  const fileOf = (name) => {
    if (!name || /[/\\]|^\./.test(name))
      throw messageError('画板名不能包含斜杠或以点开头：{{name}}', { name })
    return join(root, boardFile(name))
  }
  const read = (name) => {
    const file = fileOf(name)
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  }
  const baseline = join(folder, 'baseline.json')
  const save = (path, text) => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(path, text)
  }
  return {
    root,
    folder,
    defaultName: basename(root).replace(/^\.+/, ''),
    baselinePath: baseline,
    path: fileOf,
    read,
    boards() {
      const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')) : []
      return Object.fromEntries(
        names.sort().map((name) => [name.slice(0, -3), readFileSync(join(folder, name), 'utf8')]),
      )
    },
    write: (name, text) => save(fileOf(name), text),
    remove: (name) => rmSync(fileOf(name), { force: true }),
    baseline() {
      if (!existsSync(baseline)) return null
      const data = JSON.parse(readFileSync(baseline, 'utf8'))
      return decodeBaseline(data)
    },
    saveBaseline: (data) => (data ? save(baseline, encodeBaseline(data)) : rmSync(baseline, { force: true })),
  }
}
