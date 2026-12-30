import i18n from 'i18next'
import en from './en.json' with { type: 'json' }

if (!i18n.isInitialized)
  i18n.init({
    lng: typeof document === 'undefined' ? 'zh' : document.documentElement.lang,
    resources: {
      en: { translation: en },
      zh: {
        translation: {
          行标签: '行',
          被使用较多: '被较多文件引用',
          文件单位: '文件',
          卡片列表: '卡片',
        },
      },
    },
    fallbackLng: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    initAsync: false,
  })

export { i18n }
export const t = (key, values) => i18n.t(key, values)

// 分析结果跨进程传输时保留文案参数，切换语言无需重新扫描。
export const msg = (key, values) => ({ key, values })
export function messageError(key, values) {
  return Object.assign(new Error(t(key, values)), { detail: msg(key, values) })
}

export function formatMessage(value) {
  if (Array.isArray(value)) return value.map(formatMessage).join(t('、'))
  if (!value?.key) return value
  const { key, values } = value
  return t(key, values && Object.fromEntries(Object.entries(values).map(([k, v]) => [k, formatMessage(v)])))
}

function finding(item) {
  const result = { ...item, text: formatMessage(item.text) }
  if (item.hint !== undefined) result.hint = formatMessage(item.hint)
  if (item.members) result.members = item.members.map(finding)
  return result
}

export function localize(graph) {
  const result = { ...graph, smells: graph.smells.map(finding), warnings: graph.warnings.map(finding) }
  if (graph.entryWarnings) result.entryWarnings = graph.entryWarnings.map(formatMessage)
  return result
}
