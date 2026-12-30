import * as vscode from 'vscode'
import { Worker } from 'node:worker_threads'
import { basename, dirname, relative, sep } from 'node:path'
import { store } from '../store.js'
import { diagnostics, navigate } from './language.js'
import { containingBoards } from '../board/project.js'
import { draft } from '../board/draft.js'
import { blankBoard, boardFile, format } from '../board/format.js'
import { i18n, t } from '../i18n/index.js'
import { createInspector } from './inspector.js'
import { mount } from './webview.js'

const { window, workspace, commands, Uri } = vscode
const language = vscode.env.language.split('-')[0] === 'zh' ? 'zh' : 'en'
const execute = commands.executeCommand
function send(view, type, data) {
  return view?.webview.postMessage({ type, data })
}
const showError = (error) => window.showErrorMessage(error.message)
const open = (uri) => execute('vscode.openWith', uri, 'codian.canvas', { preview: false })

function scanProgress() {
  const task = Promise.withResolvers()
  window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Codian' }, (progress) => {
    task.progress = progress
    progress.report({ message: t('正在分析代码…') })
    return task.promise
  })
  return task
}

function project(root, update) {
  const boards = store(root)
  const worker = new Worker(new URL('./scan.js', import.meta.url), { workerData: { root, language } })
  const watcher = workspace.createFileSystemWatcher(new vscode.RelativePattern(Uri.file(root), '**/*'))
  const panels = new Set()
  const problems = diagnostics(root)
  const state = {
    boards,
    panels,
    scan: scanProgress(),
    requests: 0,
    worker,
    root,
    problems,
    dispose() {
      state.scan?.resolve()
      problems.dispose()
      watcher.dispose()
      worker.terminate()
    },
  }
  function changed(uri) {
    if (uri.fsPath === boards.baselinePath) update(state, 'baseline', boards.baseline())
    else if (dirname(uri.fsPath) === boards.folder) update(state, 'boards', texts(state))
    else worker.postMessage(uri.fsPath)
  }
  watcher.onDidChange(changed)
  watcher.onDidCreate(changed)
  watcher.onDidDelete(changed)
  worker.on('message', ({ type, data }) => update(state, type, data))
  worker.on('error', (error) => update(state, 'error', error.message))
  return state
}

function texts(project) {
  const result = project.boards.boards()
  for (const doc of workspace.textDocuments) {
    if (dirname(doc.uri.fsPath) === project.boards.folder && doc.uri.fsPath.endsWith('.md'))
      result[basename(doc.uri.fsPath, '.md')] = doc.getText()
  }
  return result
}

const wheelSetting = 'codian.canvas.mouseWheelAction'
const wheelAction = (uri) => workspace.getConfiguration(undefined, uri).get(wheelSetting)

function initial({ project, name, doc }) {
  return {
    name,
    graph: project.graph,
    boards: texts(project),
    baseline: project.boards.baseline(),
    wheelAction: wheelAction(doc.uri),
  }
}

async function edit(editor, { before, after }) {
  const { doc } = editor
  if (doc.getText() === before) {
    const change = new vscode.WorkspaceEdit()
    change.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(before.length)), after)
    if (await workspace.applyEdit(change)) return
  }
  send(editor.panel, 'boards', texts(editor.project))
  window.showWarningMessage(t('画板已更改，请重试'))
}

async function create(boards, name, text) {
  const uri = Uri.file(boards.path(name))
  await workspace.fs.createDirectory(Uri.file(dirname(uri.fsPath)))
  const edit = new vscode.WorkspaceEdit()
  edit.createFile(uri, { overwrite: false })
  edit.insert(uri, new vscode.Position(0, 0), text)
  if (await workspace.applyEdit(edit)) {
    const doc = await workspace.openTextDocument(uri)
    await doc.save()
    await open(uri)
  }
}

function action(editor, method, ...args) {
  send(editor.panel, 'action', { method, args })
}
function pick(panel, { items, placeHolder }) {
  const picker = window.createQuickPick()
  picker.placeholder = placeHolder
  picker.matchOnDescription = true
  picker.items = items
  let index
  picker.onDidAccept(() => {
    index = picker.selectedItems[0]?.index
    picker.hide()
  })
  picker.onDidHide(() => {
    send(panel, 'picked', { index, value: picker.value.trim() || undefined })
    picker.dispose()
  })
  picker.show()
}

async function dispatch(editor, { type, data }) {
  const { project, panel } = editor
  const { root, graph, boards } = project
  switch (type) {
    case 'edit':
      editor.writes = editor.writes.then(() => edit(editor, data)).catch(showError)
      return
    case 'undo':
    case 'redo':
      return execute(type)
    case 'open':
      return open(Uri.file(boards.path(data)))
    case 'inspect':
      return execute('codian.inspector.focus')
    case 'pick':
      return pick(panel, data)
    case 'info':
      window.showInformationMessage(data)
      return
    case 'warning':
      window.showWarningMessage(data)
      return
    case 'error':
      window.showErrorMessage(data)
      return
    case 'baseline':
      boards.saveBaseline(data.snapshot)
      window.showInformationMessage(data.update ? t('已更新基线') : t('已保存基线'))
      return
    case 'source':
      return navigate(editor, data)
    case 'copyPrompt':
      return copyText(data, t('已复制提示词'))
    case 'export': {
      const uri = await window.showSaveDialog({
        defaultUri: Uri.file(root + '/' + basename(data.name) + '.svg'),
        filters: { SVG: ['svg'] },
      })
      if (uri) await workspace.fs.writeFile(uri, Buffer.from(data.text))
      return
    }
    case 'drop': {
      const paths = data.uris.map((uri) => relative(root, Uri.parse(uri).fsPath).split(sep).join('/'))
      const files = paths.filter((path) => graph.files.some((file) => file.path === path))
      if (files.length) action(editor, 'bringFiles', files, data.target, data.point)
    }
  }
}

async function copyText(text, message) {
  await vscode.env.clipboard.writeText(text)
  window.showInformationMessage(message)
}

function copyBoardPrompt(boards) {
  const file = boardFile(boards.defaultName)
  const prompt = [
    t(
      '阅读项目入口和核心源码，在项目根目录创建 Codian 画板 {{file}}。已有同名文件时另取文件名，只新增这张画板。',
      { file },
    ),
    t(
      '第一行写「# 项目名」，用「# 模块名」分组，按职责创建「## 卡片名」，每张卡片下用「- 相对路径」逐行列出关键文件。',
    ),
    t('核对路径相对于项目根目录且文件存在。Codian 会自动连线。完成后给我画板的文件链接。'),
  ]
  return copyText(prompt.join('\n'), t('已复制提示词'))
}

async function newBoard(boards, withProject) {
  const existing = boards.boards()
  const name = await window.showInputBox({
    prompt: withProject ? t('从项目生成画板') : t('新建空白画板'),
    value: boards.defaultName,
    validateInput: (next) => {
      if (!next || /[/\\]|^\./.test(next)) return t('名称里不能有斜杠或以点开头')
      if (Object.hasOwn(existing, next)) return t('已经有「{{next}}」了', { next })
    },
  })
  if (!name) return
  if (!withProject) return create(boards, name, format(blankBoard(name)))
  return withProject(boards.root, ({ graph }) => create(boards, name, format(draft(graph, name))))
}

async function revealFile(state, path, current) {
  const names = containingBoards(state.graph, texts(state), path, current?.name)
  if (!names.length) return window.showInformationMessage(t('没有画板收录此文件'))
  const name = names.length === 1 ? names[0] : await window.showQuickPick(names)
  if (!name) return
  const find = () => [...state.panels].find((item) => item.name === name)
  let editor = current?.name === name ? current : find()
  if (editor) editor.panel.reveal(editor.panel.viewColumn)
  else {
    await open(Uri.file(state.boards.path(name)))
    editor = find()
  }
  if (editor.selection) action(editor, 'focusFile', path)
  else editor.reveal = path
}

function registerCommands(register, current, withProject) {
  const command = (id, run) => register(commands.registerCommand('codian.' + id, run))
  function canvasCommand(id, method = id, ...args) {
    command(id, () => {
      const editor = current()
      if (editor?.selection) action(editor, method, ...args)
    })
  }
  for (const id of [
    'back',
    'goTo',
    'fit',
    'add',
    'frameSelection',
    'arrange',
    'switchView',
    'copyImage',
    'exportSvg',
    'copyForAgent',
  ])
    canvasCommand(id)
  canvasCommand('collapseCards', 'foldAll', true)
  canvasCommand('expandCards', 'foldAll')
  canvasCommand('collapseSymbols', 'toggleMany', false)
  canvasCommand('expandSymbols', 'toggleMany', true)
  command('copyMarkdown', () => {
    const editor = current()
    if (editor) return copyText(editor.doc.getText(), t('已复制 Markdown'))
  })
  command('inspect', () => execute(current() ? 'codian.inspector.focus' : 'codian.welcome.focus'))
  command('refresh', () => current()?.project.worker.postMessage(null))
  function boardCommand(id, run) {
    command(id, async () => {
      const editor = current()
      if (editor?.panel.active) return run(editor.project.boards)
      const folders = workspace.workspaceFolders
      const folder = folders?.length === 1 ? folders[0] : await window.showWorkspaceFolderPick()
      if (folder) return run(store(folder.uri.fsPath))
    })
  }
  boardCommand('create', newBoard)
  boardCommand('draft', (boards) => newBoard(boards, withProject))
  boardCommand('copyBoardPrompt', copyBoardPrompt)
  command('reveal', (uri = window.activeTextEditor?.document.uri) => {
    if (!uri) return
    const root = workspace.getWorkspaceFolder(uri)?.uri.fsPath
    if (!root) return
    const path = relative(root, uri.fsPath).split(sep).join('/')
    return withProject(root, (state) =>
      revealFile(state, path, current()?.project === state ? current() : undefined),
    )
  })
}

export async function activate(context) {
  await i18n.changeLanguage(language)
  const projects = new Map()
  let active
  const inspector = createInspector(context, language)
  const register = (subscription) => context.subscriptions.push(subscription)
  register(
    workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(wheelSetting)) return
      for (const project of projects.values())
        for (const { panel, doc } of project.panels) send(panel, 'wheelAction', wheelAction(doc.uri))
    }),
  )
  function getProject(root) {
    if (!projects.has(root)) projects.set(root, project(root, update))
    return projects.get(root)
  }
  function release(state) {
    if (state.panels.size || state.requests) return
    state.dispose()
    projects.delete(state.root)
  }
  function update(project, type, data) {
    if (type === 'progress') {
      const { stage, done, total } = data
      project.scan ??= scanProgress()
      const message = total ? `${t(stage)} (${done}/${total})` : t(stage)
      project.scan.progress?.report({ message })
      return
    }
    if (type === 'graph') {
      project.graph = data
      project.problems.update(data)
    }
    if (type === 'error') {
      project.graph = null
      project.error = data
    }
    if (type === 'graph' || type === 'error') {
      project.scan?.resolve()
      project.scan = null
    }
    for (const editor of project.panels) {
      if (type === 'error') editor.started = false
      if (!editor.ready) continue
      if (type === 'graph' && !editor.started) start(editor)
      else send(editor.panel, type, data)
    }
  }
  function start(editor) {
    if (!editor.ready) return
    if (!editor.project.graph) {
      if (editor.project.error) send(editor.panel, 'error', editor.project.error)
      return
    }
    editor.started = true
    if (active === editor) updateContext(editor.selection, null)
    editor.selection = null
    send(editor.panel, 'initial', initial(editor))
  }
  function updateContext(previous, next) {
    if (previous?.page !== next?.page) execute('setContext', 'codian.page', next?.page)
    if (previous?.frame !== next?.frame) execute('setContext', 'codian.frame', next?.frame)
    if (previous?.preview !== next?.preview) execute('setContext', 'codian.preview', next?.preview)
  }
  function select(editor) {
    if (active === editor) return
    if (!!active !== !!editor) execute('setContext', 'codian.hasBoard', !!editor)
    updateContext(active?.selection, editor?.selection)
    active = editor
    inspector.show(active)
  }
  function receive(editor, message) {
    if (message.type === 'ready') {
      editor.ready = true
      return start(editor)
    }
    if (message.type === 'selection') {
      if (editor === active) updateContext(editor.selection, message.data)
      editor.selection = message.data
      if (editor === active) inspector.show(editor)
      if (editor.reveal) {
        action(editor, 'focusFile', editor.reveal)
        editor.reveal = null
      }
      return
    }
    if (message.type === 'children') return inspector.children(message.data)
    dispatch(editor, message).catch(showError)
  }
  register(
    window.registerCustomEditorProvider(
      'codian.canvas',
      {
        resolveCustomTextEditor(doc, panel) {
          const root = dirname(dirname(doc.uri.fsPath))
          const state = getProject(root)
          const editor = {
            project: state,
            doc,
            panel,
            name: basename(doc.uri.fsPath, '.md'),
            writes: Promise.resolve(),
          }
          state.panels.add(editor)
          panel.webview.onDidReceiveMessage((message) => receive(editor, message))
          panel.onDidChangeViewState(() => {
            if (panel.active) select(editor)
          })
          panel.onDidDispose(() => {
            state.panels.delete(editor)
            if (active === editor) select(undefined)
            release(state)
          })
          if (panel.active || !active) select(editor)
          mount(panel.webview, context.extensionUri, 'canvas', language)
        },
      },
      { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true },
    ),
  )
  register(
    workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (!contentChanges.length) return
      const state = projects.get(dirname(dirname(document.uri.fsPath)))
      if (state && dirname(document.uri.fsPath) === state.boards.folder) update(state, 'boards', texts(state))
    }),
  )
  async function withProject(root, run) {
    const state = getProject(root)
    state.requests++
    try {
      if (!state.graph) await state.scan?.promise
      if (!state.graph) return window.showErrorMessage(state.error)
      await run(state)
    } finally {
      state.requests--
      release(state)
    }
  }
  registerCommands(register, () => active, withProject)

  register({
    dispose() {
      for (const state of projects.values()) state.dispose()
    },
  })
}
