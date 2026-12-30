import { createRoot } from 'react-dom/client'
import { t } from '../i18n/index.js'
import { send, listen } from './api.js'
import { Guard } from './Guard.jsx'
import './style/base.css'
import './style/motion.css'

const root = createRoot(document.getElementById('root'))

root.render(
  <div className="app loading" role="status" aria-label={t('正在分析代码…')}>
    <div aria-hidden>
      <i />
      <i />
      <i />
    </div>
  </div>,
)

function failure(message) {
  root.render(<pre className="failure">{message}</pre>)
}

listen('error', failure)
try {
  const { App } = await import('./App.jsx')
  listen('initial', (initial) =>
    root.render(
      <Guard>
        <App initial={initial} />
      </Guard>,
    ),
  )
  send('ready')
} catch (error) {
  failure(error.message)
}
