import { t } from '../../i18n/index.js'

export const section = (key, count, children, description) =>
  count !== 0 && { key: 'codian.' + key, count, children, description }

export const group = (label, icon, count, children, open = false) =>
  count !== 0 && { label, icon, count, children, open }

export const fileNode = (studio, file, count, run) => ({
  file,
  count,
  run: run ?? (() => studio.focusFile(file)),
})

export const input = (prompt, value, run) => ({ input: { prompt, value: value ?? '' }, run })
export const note = (value, run) => input(value ? t('编辑备注') : t('添加备注'), value, run)
export const copy = (studio) => ({ run: studio.copyForAgent })
export const lines = (count) => t('{{size}} 行', { count, size: count.toLocaleString() })
export const link = (label, run, icon, description) => ({ label, run, icon, description })
