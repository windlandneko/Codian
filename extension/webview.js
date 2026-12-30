import { Uri } from 'vscode'
import { codicon } from '../analysis/icons.js'

const icons = ['files', 'file-media', 'code']
  .map(codicon)
  .map(({ name, size, body }) => `<symbol id="${name}" viewBox="0 0 ${size} ${size}">${body}</symbol>`)
  .join('')

export function mount(webview, extension, view, language) {
  const folder = Uri.joinPath(extension, 'dist/web')
  webview.options = { enableScripts: true, localResourceRoots: [folder] }
  const url = (file) => webview.asWebviewUri(Uri.joinPath(folder, file))
  const origin = webview.cspSource
  const nonce = crypto.randomUUID()
  // libavoid 的 Emscripten 绑定在初始化时构造函数。只在画布允许，脚本仍由 nonce 限定。
  const summary = view === 'inspector'
  const content = summary ? `<svg id="icons">${icons}</svg>` : ''
  const bindings = view === 'canvas' ? "'unsafe-eval'" : ''
  webview.html = `<!doctype html><html lang="${language}"><head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'strict-dynamic' ${bindings}; style-src ${origin} 'unsafe-inline'; connect-src ${origin}; img-src data: blob:">
    <link rel="stylesheet" href="${url('style.css')}">
</head>
    <body data-view="${view}">${content}<div id="root"></div><script nonce="${nonce}" type="module" src="${url(summary ? 'summary.js' : 'main.js')}"></script></body></html>`
}
