import { send } from './api.js'
import { t } from '../i18n/index.js'
import { downloadSvg, copyPng } from './export.js'
import { keyOf } from './selection.js'

export function imageActions(name, svg) {
  return {
    async copyImage() {
      try {
        await copyPng(svg())
        send('info', t('已复制图片'))
      } catch (error) {
        send('error', error.message)
      }
    },
    exportSvg: () => downloadSvg(svg(), name),
  }
}

export function menuFor({ key, point }, studio, canvas) {
  const { can } = studio
  if (!key)
    return [
      can.edit && { label: t('创建卡片'), hint: ['G'], run: () => studio.createBlock(point) },
      can.draw && { label: t('添加文本'), hint: ['T'], run: () => canvas.edit({ at: point }) },
      can.edit && '-',
      { label: t('自动缩放'), hint: ['Shift', '1'], run: canvas.fit },
      { label: t('重置排版'), run: studio.arrange },
      '-',
      { label: t('复制为图片'), run: studio.copyImage },
      { label: t('导出为 SVG'), run: studio.exportSvg },
    ]
  const actions = selectionCommands(studio, canvas, key)
  const { open, local, source, symbols, select, edit, group, frame, ungroup, relations, copy, remove } =
    actions
  const items = [open, local, source, symbols, select, edit, group, frame, ungroup, relations, copy].filter(
    Boolean,
  )
  return [...items, remove && items.length > 0 && '-', remove]
}

const REMOVALS = {
  block: '删除卡片',
  frame: '删除模块',
  link: '删除手动连线',
  shape: '删除图形',
  file: '从卡片移除文件',
  symbol: '从卡片移除符号',
  text: '删除文本',
}

function removal(studio) {
  if (!studio.can.edit) return
  const labels = new Set()
  for (const key of studio.selection) {
    const { type, item } = studio.lookup(key)
    if (!item || (type === 'row' && !item.binding)) continue
    const kind = type === 'row' || item.type === 'text' ? item.type : type
    if (REMOVALS[kind]) labels.add(t(REMOVALS[kind]))
  }
  if (!labels.size) return
  const label = labels.size > 1 ? t('删除所选项') : [...labels][0]
  return { label, hint: ['Backspace'], run: studio.remove }
}

function editAction(type, item, run) {
  if (type === 'frame' || type === 'block') return { label: t('重命名'), hint: ['F2'], run }
  if (type === 'shape' && item.type === 'pen') return
  if (type === 'shape' || item.type === 'text') return { label: t('编辑文本'), hint: ['Enter'], run }
  if (type === 'edge' || item.type === 'more') return
  const note = type === 'bundle' ? item.link?.item.note : type === 'link' ? item.item.note : item.note
  return { label: note ? t('编辑备注') : t('添加备注'), hint: ['Enter'], run }
}

export function selectionCommands(studio, canvas, key) {
  const { view, can, selection } = studio
  const files = studio.filesOf([...selection])
  const actions = {
    copy: (selection.size ? files.length > 0 : view.scope) && {
      label: t('复制提示词'),
      hint: ['Command', 'C'],
      run: studio.copyForAgent,
    },
    remove: removal(studio),
    frame: studio.frameSelection && {
      label: t('创建模块'),
      hint: ['Command', 'G'],
      run: studio.frameSelection,
    },
    ungroup: studio.ungroupSelection && {
      label: t('取消分组'),
      hint: ['Command', 'Shift', 'G'],
      run: studio.ungroupSelection,
    },
    group: studio.groupSelection && {
      label: t('创建卡片'),
      hint: ['Command', 'G'],
      run: studio.groupSelection,
    },
  }
  if (!key) return actions
  const { type, id, item } = studio.lookup(key)
  if (!item) return actions
  if (item.file)
    actions.source = { label: t('查看源码'), run: () => studio.follow(type === 'block' ? item.file : id) }
  if (item.type === 'more')
    actions.symbols = {
      label: item.open ? t('收起文件') : t('展开文件'),
      run: () => studio.toggle(id),
    }
  if (type === 'link') actions.relations = { label: t('查看手动连线'), run: () => studio.showRelations(key) }
  if (item.preview)
    actions.open = {
      label: item.preview.openLabel,
      run: () => studio.preview(item.preview),
    }
  if (item.preview?.board && (item.sources.length || item.cardCount))
    actions.local = {
      label: type === 'frame' ? t('预览本板模块') : t('预览本板卡片'),
      run: () => studio.preview({ ...item.preview, board: undefined }),
    }
  if (type === 'edge' || type === 'bundle')
    actions.relations = { label: t('查看引用'), run: () => studio.showRelations(key) }
  if (!can.edit) return actions
  actions.edit = editAction(type, item, () => canvas.edit(key))
  if (type === 'row' && item.expandable)
    actions.symbols = {
      label: item.open ? t('收起符号') : t('展开符号'),
      hint: [t('双击')],
      run: () => studio.toggle(item.file),
    }
  if (type === 'block')
    actions.select = {
      label: t('选择全部文件'),
      run: () =>
        studio.select(item.rows.filter((row) => row.type === 'file').map((row) => keyOf('row', row.id))),
    }
  return actions
}
