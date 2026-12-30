import { t } from '../i18n/index.js'
import * as edit from '../board/edit.js'
import { pick } from './api.js'

export function add(studio, { point, from, way }) {
  const { view, board, commit, color, can, createBlock, bringFiles } = studio
  const { index, available } = view
  const linked = index[way]?.get(from?.file) ?? new Map()
  const files = available.map((path) => ({
    label: path,
    detail: linked.has(path) ? (way === 'out' ? t('依赖项') : t('调用者')) : '',
    linked: linked.has(path),
    run: () => place(path),
  }))
  const folders = new Set(
    available.flatMap((path) =>
      path
        .split('/')
        .slice(0, -1)
        .map((_, i, parts) => parts.slice(0, i + 1).join('/') + '/'),
    ),
  )
  const existing = from
    ? view.blocks
        .filter(({ id }) => from.type !== 'block' || id !== from.id)
        .map(({ title, id }) => ({
          label: t('连到「{{title}}」', { title }),
          detail: title !== id ? id : undefined,
          run: () => commit(link(board, id)),
        }))
    : []
  const items = [
    { label: t('创建卡片'), alwaysShow: true, run: (title) => createBlock(spot, title, link) },
    ...(can.draw ? [{ label: t('添加文本'), alwaysShow: true, run: write }] : []),
    ...files.filter(({ linked }) => linked),
    ...existing,
    ...files.filter(({ linked }) => !linked),
    ...[...folders].map((path) => ({
      label: path,
      detail: t('整个目录'),
      run: () => place(path),
    })),
  ]
  const spot = [way === 'into' ? point[0] - 200 : point[0], point[1] - 13]
  const link = (next, id) => {
    if (!from) return next
    const ends = way === 'into' ? [id, from.ref] : [from.ref, id]
    return edit.addLink(next, ...ends)
  }
  function place(path) {
    const known = linked.has(path)
    bringFiles([path], null, spot, known ? undefined : link)
  }
  function write(text) {
    const id = edit.newId(board)
    commit(edit.addShape(board, { type: 'text', id, points: [point], text: text || t('文本'), color }))
  }
  pick(from ? t('选择连线目标') : can.draw ? t('添加文件、卡片或文本') : t('添加文件或卡片'), items)
}
