import {
  commands,
  EventEmitter,
  ThemeColor,
  ThemeIcon,
  TreeItem,
  TreeItemCollapsibleState as State,
  Uri,
  window,
} from 'vscode'
import { mount } from './webview.js'

function itemActions({ definition, source, run, children, file }) {
  if (definition) return 'codian.reference'
  if (source) return 'codian.symbol'
  if (!run) return
  if (children) return file ? 'codian.relation' : 'codian.finding'
  if (file) return 'codian.file'
}

function treeItem(node) {
  const { file, label, count, description, icon, color, children, open, run } = node
  const uri = file && Uri.joinPath(node.root, file)
  const name = label ?? file.split('/').at(-1)
  const row = new TreeItem(
    count == null ? name : name + ' (' + count.toLocaleString() + ')',
    children ? (open ? State.Expanded : State.Collapsed) : State.None,
  )
  row.description = description ?? (file && file.slice(0, Math.max(0, file.lastIndexOf('/'))))
  row.tooltip = node.tooltip ?? file ?? label
  row.resourceUri = uri
  if (icon) row.iconPath = new ThemeIcon(icon, color ? new ThemeColor(color) : undefined)
  else if (file) row.iconPath = ThemeIcon.File

  if (run && !children) row.command = { command: 'codian.invoke', title: name, arguments: [node] }
  row.contextValue = itemActions(node)
  return row
}

function createSummary(context, language, current, invoke) {
  let summary
  function render() {
    const data = current()
    summary?.webview.postMessage({
      type: 'summary',
      data: data ? { ...data.summary, version: data.version } : null,
    })
  }
  context.subscriptions.push(
    window.registerWebviewViewProvider('codian.inspector', {
      resolveWebviewView(view) {
        summary = view
        view.onDidDispose(() => {
          if (summary === view) summary = undefined
        })
        view.webview.onDidReceiveMessage((message) => {
          if (message.type === 'ready') render()
          if (message.type === 'open') {
            const data = current()
            if (data && message.data === data.version) invoke(data.summary)
          }
        })
        mount(view.webview, context.extensionUri, 'inspector', language)
      },
    }),
  )
  return render
}

export function createInspector(context, language) {
  const register = (entry) => context.subscriptions.push(entry)
  let editor,
    data,
    sequence = 0
  const pending = new Map()
  const cache = new Map()
  const send = (message) =>
    editor.panel.webview.postMessage({ type: 'invoke', data: { version: data.version, ...message } })
  const command = (id, run) => register(commands.registerCommand('codian.' + id, run))
  const trees = new Map()
  function createTree(key) {
    const changes = new EventEmitter()
    const tree = window.createTreeView(key, {
      showCollapseAll: ['codian.baseline', 'codian.findings', 'codian.impact', 'codian.refs'].includes(key),
      treeDataProvider: {
        onDidChangeTreeData: changes.event,
        getChildren(node) {
          if (node && node.version !== generation) return []
          node ??= data?.sections[key]
          if (!node?.children) return []
          if (!cache.has(node.children)) {
            const request = ++sequence
            cache.set(node.children, new Promise((resolve) => pending.set(request, resolve)))
            send({ id: node.children, request })
          }
          return cache.get(node.children)
        },
        getTreeItem: treeItem,
      },
    })
    register(changes)
    register(tree)
    const entry = { changes, tree }
    trees.set(key, entry)
    return entry
  }
  let generation = 0

  async function invoke(node) {
    if (!node?.run || (node.version && node.version !== generation)) return
    const before = data
    const value = node.input ? await window.showInputBox(node.input) : undefined
    if (before !== data || (node.input && value === undefined)) return
    send({ id: node.run, value })
  }
  command('invoke', invoke)
  command('source', (node) => {
    if (node?.version !== generation) return
    if (node.source) send({ id: node.source })
    else
      editor.panel.webview.postMessage({ type: 'action', data: { method: 'openSource', args: [node.file] } })
  })
  command('definition', (node) => {
    if (node?.version === generation) send({ id: node.definition })
  })
  for (const key of [
    'copy',
    'rename',
    'note',
    'text',
    'rules',
    'outline',
    'incoming',
    'outgoing',
    'references',
    'preview',
    'saveBaseline',
    'updateBaseline',
  ]) {
    command('detail.' + key, () => invoke(data?.tools[key]))
  }

  createTree('codian.welcome')
  const render = createSummary(context, language, () => data, invoke)
  return {
    children({ request, rows }) {
      if (!pending.has(request)) return
      const root = Uri.file(editor.project.root)
      for (const node of rows) {
        node.version = generation
        node.root = root
      }
      pending.get(request)(rows)
      pending.delete(request)
    },
    show(next) {
      const previous = data?.tools ?? {}
      const old = data?.sections ?? {}
      generation++
      editor = next
      data = next?.selection
      for (const resolve of pending.values()) resolve([])
      pending.clear()
      cache.clear()
      const tools = data?.tools ?? {}
      for (const key of new Set([...Object.keys(previous), ...Object.keys(tools)])) {
        if (!!tools[key] !== !!previous[key])
          commands.executeCommand('setContext', 'codian.detail.' + key, !!tools[key])
      }
      render()
      const sections = data?.sections ?? {}
      for (const key of Object.keys(old))
        if (!sections[key]) commands.executeCommand('setContext', key, false)
      for (const [key, section] of Object.entries(sections)) {
        const { tree, changes } = trees.get(key) ?? createTree(key)
        tree.description = [
          section.count == null ? '' : '(' + section.count.toLocaleString() + ')',
          section.description,
        ]
          .filter(Boolean)
          .join('  ')
        if (!old[key]) commands.executeCommand('setContext', key, true)
        changes.fire()
      }
      if (data?.focus && sections['codian.' + data.focus])
        commands.executeCommand('codian.' + data.focus + '.focus')
    },
  }
}
