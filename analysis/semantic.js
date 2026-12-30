import { execFile, spawn } from 'node:child_process'
import { existsSync, globSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, sep, delimiter, isAbsolute } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createMessageConnection, StreamMessageReader } from 'vscode-jsonrpc/node'
import which from 'which'

const rust = 'rust-analyzer'
const environment = {
  ...process.env,
  CARGO_NET_OFFLINE: 'true',
  RUSTUP_AUTO_INSTALL: '0',
  RUSTC_WRAPPER: '',
  RUSTC_WORKSPACE_WRAPPER: '',
}

async function executable(tool) {
  const path = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter)
  const binary = path && (await which(tool, { path, nothrow: true }))
  if (tool !== rust) return binary
  // rustup 的代理程序存在时，当前工具链未必装了组件。
  if (binary) {
    try {
      await promisify(execFile)(binary, ['--version'], { env: environment, timeout: 1200 })
      return binary
    } catch {}
  }
  const file = process.platform === 'win32' ? 'rust-analyzer.exe' : rust
  return globSync('rust-lang.rust-analyzer-*/server/' + file, {
    cwd: join(homedir(), '.vscode', 'extensions'),
    withFileTypes: true,
  })
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .at(-1)
}

async function initialize(connection, tool, root) {
  const ready = Promise.withResolvers()
  connection.onNotification('experimental/serverStatus', (status) => {
    if (status.quiescent) ready.resolve(status.health)
  })
  const rootUri = pathToFileURL(root).href
  await connection.sendRequest('initialize', {
    processId: process.pid,
    rootUri,
    capabilities: {
      general: { positionEncodings: ['utf-16'] },
      experimental: { serverStatusNotification: true },
    },
    initializationOptions:
      tool === rust
        ? {
            cargo: { buildScripts: { enable: false }, noDeps: true },
            procMacro: { enable: false },
            checkOnSave: false,
          }
        : undefined,
  })
  await connection.sendNotification('initialized', {})
  if (tool === rust && (await ready.promise) === 'error') throw new Error('workspace')
}

async function definition(connection, document, call, root, documents, tool) {
  const { row, column } = call.position
  const result = await connection.sendRequest(
    tool === rust ? 'textDocument/definition' : 'textDocument/declaration',
    {
      textDocument: { uri: document.uri },
      position: { line: row, character: column },
    },
  )
  const location = Array.isArray(result) ? result.length === 1 && result[0] : result
  if (!location?.uri?.startsWith('file:')) return
  const file = relative(root, fileURLToPath(location.uri)).split(sep).join('/')
  if (file === document.file) return
  const { line, character } = location.range.start
  const target = documents.get(file)?.definitions.get(line + ':' + character)
  if (target)
    return {
      from: call.from,
      to: target.id,
      line: row + 1,
      column: column + 1,
      text: call.text,
      type: '调用',
      semantic: tool,
      runtime: false,
    }
}

async function query(connection, tool, root, documents, texts, progress) {
  await initialize(connection, tool, root)
  const files = [...documents.values()].filter((d) => d.calls.length)
  const checks = new Map()
  connection.onNotification('textDocument/publishDiagnostics', ({ uri, diagnostics }) => {
    checks.get(uri)?.resolve(!diagnostics.some((d) => d.severity === 1))
  })
  const pending = files.entries()
  const results = []
  let done = 0
  let skipped = 0
  async function read(document) {
    const { file, grammar, calls } = document
    const found = []
    document.uri = pathToFileURL(join(root, file)).href
    const textDocument = { uri: document.uri }
    if (tool !== rust) checks.set(document.uri, Promise.withResolvers())
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { ...textDocument, languageId: grammar, version: 1, text: texts.get(file) },
    })
    const valid = tool === rust || (await checks.get(document.uri).promise)
    checks.delete(document.uri)
    if (!valid) skipped++
    for (let i = 0; valid && i < calls.length; i += 64) {
      const batch = await Promise.all(
        calls.slice(i, i + 64).map((call) => definition(connection, document, call, root, documents, tool)),
      )
      found.push(...batch.filter(Boolean))
    }
    await connection.sendNotification('textDocument/didClose', { textDocument })
    return found
  }
  async function worker() {
    for (const [i, file] of pending) {
      results[i] = await read(file)
      progress?.(tool, ++done, files.length)
    }
  }
  const width = tool === rust ? 1 : 8
  await Promise.all(Array.from({ length: width }, worker))
  return { refs: results.flat(), skipped }
}

async function run(tool, root, documents, texts, progress) {
  const command = await executable(tool)
  if (!command) return { status: 'unavailable' }
  const args =
    tool === rust ? [] : ['--enable-config=0', '--background-index=0', '--pch-storage=memory', '-j=8']
  progress?.(tool)
  const child = spawn(command, args, { cwd: root, env: environment, stdio: ['pipe', 'pipe', 'ignore'] })
  const reader = new StreamMessageReader(child.stdout)
  // 由整次扫描控制超时。进程在消息中途退出时不保留分片重试计时器。
  reader.partialMessageTimeout = 0
  const connection = createMessageConnection(reader, child.stdin)
  const stopped = Promise.withResolvers()
  child.once('error', () => stopped.resolve({ status: 'failed' }))
  let completed
  child.once('exit', () => stopped.resolve(completed ?? { status: 'failed' }))
  const timer = setTimeout(() => stopped.resolve({ status: 'timeout' }), 15000)
  try {
    connection.listen()
    const complete = query(connection, tool, root, documents, texts, progress).then(async (result) => {
      await connection.sendRequest('shutdown')
      completed = { status: 'ok', ...result }
      await connection.sendNotification('exit')
      return stopped.promise
    })
    return await Promise.race([complete, stopped.promise])
  } finally {
    clearTimeout(timer)
    connection.dispose()
    if (child.exitCode === null) child.kill('SIGKILL')
  }
}

export async function resolveCalls(graph, documents, texts, progress) {
  const groups = Map.groupBy(documents.values(), (d) => (d.grammar === 'rust' ? rust : 'clangd'))
  for (const [tool, files] of groups) {
    if (!files.some((d) => d.calls.length)) continue
    if (
      tool === rust &&
      !['Cargo.toml', 'rust-project.json'].some((name) => existsSync(join(graph.root, name)))
    )
      continue
    const group = new Map(files.map((d) => [d.file, d]))
    const {
      status,
      refs = [],
      skipped = 0,
    } = await run(tool, realpathSync(graph.root), group, texts, progress).catch(() => ({ status: 'failed' }))
    for (const ref of refs) graph.refs.push(ref)
    graph.semantic ??= {}
    graph.semantic[tool] = { status, calls: refs.length, skipped }
  }
}
