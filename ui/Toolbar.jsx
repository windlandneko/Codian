import { t } from '../i18n/index.js'
import { COLORS } from '../board/format.js'
import { Eye, EyeOff, Square, Network, Maximize, Plus, Minus } from 'lucide-react'
import { useStore } from './store.js'
import { useStudio } from './studio.js'
import { DRAWING, POINTING } from './tools.js'
import './style/toolbar.css'

const COLOR_NAMES = {
  gray: '灰',
  red: '红',
  orange: '橙',
  yellow: '黄',
  green: '绿',
  cyan: '青',
  blue: '蓝',
  purple: '紫',
}

export function Toolbar({ viewer }) {
  const { page, setPage, arrange } = useStudio()
  const drawing = page === 'canvas'
  return (
    <div className="toolbar" role="toolbar">
      <div className="tools">
        {drawing && (
          <>
            <Tools />
            <i />
            <Colors />
          </>
        )}
        <span className="space" />
        {drawing && <Display />}
        {drawing && (
          <button className="minor" title={t('重置排版，恢复自动位置和卡片宽度')} onClick={() => arrange()}>
            <Network />
          </button>
        )}
        <button className="minor" title={t('自动缩放　⇧1')} onClick={() => viewer.current.fit()}>
          <Maximize />
        </button>
        <span className="zoom">
          <button title={t('缩小　⌘−')} onClick={() => viewer.current.zoomBy(0.8)}>
            <Minus />
          </button>
          <button className="percent" title={t('恢复默认缩放　⇧0')} onClick={() => viewer.current.reset()}>
            <Percent />
          </button>
          <button title={t('放大　⌘+')} onClick={() => viewer.current.zoomBy(1.25)}>
            <Plus />
          </button>
        </span>
        <span className="switch" role="tablist">
          {[
            ['canvas', t('画布')],
            ['matrix', t('矩阵')],
          ].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={page === id} onClick={() => setPage(id)}>
              {label}
            </button>
          ))}
        </span>
      </div>
    </div>
  )
}

// 缩放时每帧都变，单独订阅，整条工具栏不用跟着重画
const Percent = () => useStore(useStudio().zoom, (z) => Math.round(z * 100)) + '%'

const LAYERS = [
  ['bundle', '卡片间依赖'],
  ['edge', '文件与符号依赖'],
  ['link', '手动连线'],
  ['sketch', '手绘线条'],
  ['labels', '连线标签'],
]

function Display() {
  const { hidden, showLayers } = useStudio()
  const Icon = hidden.size ? EyeOff : Eye
  return (
    <>
      <button title={t('显示')} aria-label={t('显示')} popoverTarget="display">
        <Icon />
      </button>
      <div id="display" popover="auto">
        <strong>{t('连线')}</strong>
        {LAYERS.map(([id, label]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={!hidden.has(id)}
              onChange={() => showLayers(hidden.symmetricDifference(new Set([id])))}
            />
            {t(label)}
          </label>
        ))}
        <hr />
        <button onClick={() => showLayers(new Set(hidden.size ? [] : LAYERS.map(([id]) => id)))}>
          {hidden.size ? t('全部显示') : t('全部隐藏')}
        </button>
      </div>
    </>
  )
}

function Tools() {
  const { tool, pickTool, can } = useStudio()
  const button = ([id, key, label, Glyph]) => (
    <button
      key={id}
      className="tool"
      title={`${t(label)}　${key}`}
      disabled={!can.tool(id)}
      aria-pressed={tool === id}
      onClick={() => (pickTool(id), document.activeElement.blur())}
    >
      <Glyph />
      <kbd>{key}</kbd>
    </button>
  )
  const active = DRAWING.find(([id]) => id === tool)
  const Active = active?.[3] ?? Square
  return (
    <>
      {POINTING.map(button)}
      <Cluster
        className="shapes"
        face={
          <button className="tool" disabled={!can.draw} title={t('绘图')} aria-pressed={Boolean(active)}>
            <Active />
          </button>
        }
      >
        {DRAWING.map(button)}
      </Cluster>
    </>
  )
}

function Colors() {
  const { theme, color, pickColor, can } = useStudio()
  const chip = (name) => (
    <span style={{ background: theme.paints[name].bar, borderColor: theme.paints[name].flow }} />
  )
  return (
    <Cluster
      className="colors"
      face={
        <button className="swatch" title={t('颜色')} disabled={!can.edit}>
          {chip(color)}
        </button>
      }
    >
      {COLORS.map((name) => (
        <button
          key={name}
          className="swatch"
          disabled={!can.edit}
          title={t('{{color}}色', { color: t(COLOR_NAMES[name]) })}
          aria-pressed={color === name}
          onClick={() => (pickColor(name), document.activeElement.blur())}
        >
          {chip(name)}
        </button>
      ))}
    </Cluster>
  )
}

const Cluster = ({ className, face, children }) => (
  <div className={'cluster ' + className} tabIndex={-1}>
    <div className="face">{face}</div>
    <div className="rest">{children}</div>
  </div>
)
