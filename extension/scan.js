import { parentPort, workerData } from 'node:worker_threads'
import { relative, sep } from 'node:path'
import { analyze, isSource } from '../analysis/index.js'
import { isEntryConfig } from '../analysis/entries.js'
import { i18n } from '../i18n/index.js'

const { root, language } = workerData
await i18n.changeLanguage(language)
process.env.CODIAN_SEMANTIC = 'off'
const assets = new Set()
let running = false
let pending = false
let timer
let last = 0
function progress(stage, done, total) {
  const now = performance.now()
  if (now - last < 100 && done !== total) return
  last = now
  parentPort.postMessage({ type: 'progress', data: { stage, done, total } })
}
async function scan() {
  clearTimeout(timer)
  if (running) {
    pending = true
    return
  }
  running = true
  assets.clear()
  try {
    const data = await analyze(root, assets, progress)
    parentPort.postMessage({ type: 'graph', data })
  } catch (error) {
    parentPort.postMessage({ type: 'error', data: error.message })
  } finally {
    running = false
    if (pending) {
      pending = false
      scan()
    }
  }
}
parentPort.on('message', (file) => {
  if (!file) return scan()
  const path = relative(root, file).split(sep).join('/')
  if (path !== '.luarc.json' && !assets.has(file) && !isEntryConfig(path) && !isSource(path)) return
  clearTimeout(timer)
  timer = setTimeout(scan, 450)
})
scan()
