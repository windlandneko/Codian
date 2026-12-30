import {
  commands,
  Diagnostic,
  DiagnosticSeverity,
  languages,
  Position,
  Range,
  Selection,
  Uri,
  ViewColumn,
  window,
  workspace,
} from 'vscode'
import { join } from 'node:path'
import { t } from '../i18n/index.js'

const execute = commands.executeCommand

export function diagnostics(root) {
  const collection = languages.createDiagnosticCollection('Codian')
  function update(graph) {
    const items = new Map()
    function add({ file, line, text }, severity) {
      if (!file || !line) return
      if (!items.has(file)) items.set(file, [])
      const item = new Diagnostic(new Range(line - 1, 0, line - 1, Number.MAX_SAFE_INTEGER), text, severity)
      item.source = 'Codian'
      items.get(file).push(item)
    }
    for (const warning of graph.warnings) add(warning, DiagnosticSeverity.Error)
    for (const smell of graph.smells) add(smell, DiagnosticSeverity.Information)
    collection.clear()
    collection.set(Array.from(items, ([file, list]) => [Uri.file(join(root, file)), list]))
  }
  return { update, dispose: () => collection.dispose() }
}

export async function navigate(
  { project: { graph, root }, panel },
  { file, lines = [], symbol, operation, column },
) {
  const source = graph.files.find((f) => f.path === file)
  if (!source) return
  const uri = Uri.file(join(root, file))
  const viewColumn =
    window.visibleTextEditors.find((e) => e.viewColumn !== panel.viewColumn)?.viewColumn ?? ViewColumn.Beside
  if (source.binary) return execute('vscode.open', uri, viewColumn)
  const doc = await workspace.openTextDocument(uri)
  let position = new Position((lines[0] || 1) - 1, (column || 1) - 1)
  if (symbol) {
    const target = graph.symbols.find((s) => s.id === symbol && s.file === file)
    if (!target) return
    if (target.position && !doc.isDirty)
      position = new Position(target.position.line, target.position.character)
    else {
      const symbols = await execute('vscode.executeDocumentSymbolProvider', uri)
      const matches = []
      function visit(items) {
        for (const item of items ?? []) {
          const range = item.range ?? item.location.range
          if (range.start.line === target.line - 1 && range.end.line === target.end - 1)
            matches.push(item.selectionRange ?? range)
          visit(item.children)
        }
      }
      visit(symbols)
      if (matches.length !== 1) return window.showInformationMessage(t('无法定位符号，请在编辑器中选择'))
      position = matches[0].start
    }
  }
  const editor = await window.showTextDocument(doc, { viewColumn, selection: new Range(position, position) })
  if (lines.length > 1)
    editor.selections = [...new Set(lines)].map((line) => new Selection(line - 1, 0, line - 1, 0))
  if (operation === 'outline') return execute('workbench.action.gotoSymbol')
  if (operation === 'incoming' || operation === 'outgoing') {
    await execute('editor.showCallHierarchy')
    return execute(operation === 'incoming' ? 'editor.showIncomingCalls' : 'editor.showOutgoingCalls')
  }
  if (operation === 'references') return execute('editor.action.goToReferences')
  if (operation === 'definition') return execute('editor.action.revealDefinition')
}
