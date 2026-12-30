#!/usr/bin/env node
import { i18n, t } from './i18n/index.js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { analyze } from './analysis/index.js'
import { draft } from './board/draft.js'
import { format, parse } from './board/format.js'
import { impact, indexOf } from './board/graph.js'
import { changeGroups, changeText, check, compare, regressions, scan, snapshot } from './board/report.js'
import { store } from './store.js'

const zhHelp = `用法：codian [命令] [-C 目录]

  （无）               显示帮助
  scan [路径…]         输出结构、依赖和诊断摘要，支持 --json
  impact 文件[#符号]   沿反向引用追踪影响，按最短跳数列出文件，支持 --json
  init [名称]          按目录和依赖生成一份画板初稿，写到 .codian/名称.md
  check [名称]         检查路径、收录范围和架构规则，支持 --json
  render [名称]        导出图片。-o 指定 .png 或 .svg，--dark 用深色
                       --group 卡片名、--module 模块名 可重复或混用
  diff                 比较诊断、架构违规和依赖变化，支持 --json。--save 保存当前基线
  diff --check         只检查新增和恶化的问题，有问题时返回 1。支持 --json
  guide                画板格式说明

画板名称默认为项目文件夹名。-C 指定要分析的目录，默认当前目录。`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    lang: { type: 'string', default: process.env.CODIAN_LANG || 'auto' },
    dir: { type: 'string', short: 'C', default: process.env.CODIAN_ROOT || '.' },
    out: { type: 'string', short: 'o' },
    group: { type: 'string', multiple: true },
    module: { type: 'string', multiple: true },
    dark: { type: 'boolean' },
    'no-semantic': { type: 'boolean' },
    save: { type: 'boolean' },
    check: { type: 'boolean' },
    force: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
})
const [command = 'help', ...rest] = positionals
if (values['no-semantic']) process.env.CODIAN_SEMANTIC = 'off'
const root = resolve(values.dir)
const home = fileURLToPath(new URL('.', import.meta.url))
const boards = store(root)
const locale = Intl.DateTimeFormat().resolvedOptions().locale
const language =
  values.lang === 'auto' ? (new Intl.Locale(locale).language === 'zh' ? 'zh' : 'en') : values.lang
if (!['zh', 'en'].includes(language)) {
  console.error('--lang: auto | en | zh')
  process.exit(1)
}
await i18n.changeLanguage(language)
const HELP =
  language === 'zh'
    ? zhHelp +
      '\n--lang auto|zh|en  设置语言，默认跟随系统。\n--no-semantic      不启动 rust-analyzer 或 clangd。'
    : `Usage: codian [command] [-C directory] [--lang auto|en|zh]

  (no command)        Show help.
  scan [paths…]       List files, dependencies and diagnostics.
  impact file[#name]  Trace dependents by shortest distance.
  init [name]         Create a board in .codian/ from folders and dependencies.
  check [name]        Check paths, coverage and architecture rules.
  render [name]       Export to -o file.png or file.svg. Use --dark for dark mode.
                      Repeat --group card or --module module to select a subset.
  diff                Compare diagnostics, architecture and dependencies.
  diff --save         Save the current baseline.
  diff --check        Exit with status 1 for new or worsened issues.
  guide               Show the board format.

Board names default to the project folder name. -C defaults to the current directory.
Use --json with scan, impact, check or diff.
Use --no-semantic to skip rust-analyzer and clangd.`
const name = rest[0] ?? boards.defaultName

function load() {
  const texts = boards.boards()
  if (!Object.hasOwn(texts, name))
    throw new Error(
      t('没有画板「{{name}}」。先运行 init {{argument}}', { name, argument: rest[0] ?? '' }).trimEnd(),
    )
  return parse(texts[name])
}
function fail(message) {
  const errors = Array.isArray(message) ? message : [message]
  process.exitCode = 1
  if (values.json) console.log(JSON.stringify({ errors }))
  else console.error(errors.join('\n'))
}

const commands = {
  async scan() {
    const graph = await analyze(root)
    if (values.json) {
      delete graph.icons
      return console.log(JSON.stringify(graph))
    }
    console.log(scan(graph, rest))
  },
  async impact() {
    if (rest.length !== 1) return fail(t('请指定一个文件或符号，例如 codian impact ui/api.js#listen'))
    const [target] = rest
    const index = indexOf(await analyze(root))
    if (!index.files.has(target) && !index.symbols.has(target)) return fail(t('找不到文件或符号：') + target)
    const reached = impact(index, target)
    if (values.json) return console.log(JSON.stringify(Object.fromEntries(reached)))
    console.log(t('{{target}} 的潜在影响范围共 {{count}} 个文件', { target, count: reached.size }))
    for (const [depth, files] of Map.groupBy(reached, ([, depth]) => depth))
      console.log(
        t('{{depth}} 跳（{{total}}） {{files}}', {
          depth,
          total: files.length,
          files: files.map(([file]) => file).join(t('、')),
        }),
      )
  },
  async init() {
    if (!values.force && Object.hasOwn(boards.boards(), name))
      return fail(t('「{{name}}」已经存在，加 --force 覆盖', { name }))
    const board = draft(await analyze(root), name)
    boards.write(name, format(board))
    console.log(
      t('已写入 {{path}}，{{count}} 张卡片。', {
        path: relative(process.cwd(), boards.path(name)),
        count: board.blocks.length,
      }),
    )
  },
  async check() {
    const board = load()
    const baseline = boards.baseline()
    const { errors, tips, covered, total, view } = check(
      await analyze(root),
      board,
      baseline && (baseline.rules[name] ?? []),
    )
    if (errors.length) process.exitCode = 1
    if (values.json) return console.log(JSON.stringify({ errors, tips, covered, total, issues: view.issues }))
    console.log(
      t('「{{name}}」{{count}} 张卡片，收录 {{covered}}/{{total}} 个文件', {
        name,
        count: view.blocks.length,
        covered,
        total,
      }),
    )
    for (const line of errors) console.log(t('错误  ') + line)
    for (const line of tips) console.log(t('提示  ') + line)
  },
  async render() {
    const { render } = await import('./render.js')
    const out = values.out ?? `${name}.png`
    const type = out.split('.').at(-1)
    if (!['png', 'svg'].includes(type)) return fail(t('只能导出 .png 或 .svg'))
    const board = load()
    const graph = await analyze(root)
    writeFileSync(
      out,
      await render(graph, board, {
        mode: values.dark ? 'dark' : 'light',
        type,
        groups: values.group,
        modules: values.module,
      }),
    )
    console.log(t('已导出 {{out}}', { out }))
    process.exit()
  },
  async diff() {
    if (values.save && values.check) return fail(t('--save 与 --check 不能同时使用'))
    if (values.save) {
      const data = snapshot(await analyze(root), boards.boards(), true)
      if (data.errors) return fail(data.errors)
      boards.saveBaseline(data)
      return console.log(t('已保存基线'))
    }
    const baseline = boards.baseline()
    if (!baseline) return fail(t('还没有基线。用 diff --save 保存当前状态'))
    const graph = await analyze(root)
    const result = compare(graph, baseline, boards.boards())
    if (result.errors) return fail(result.errors)
    const changes = values.check ? regressions(result) : result
    if (values.check && (changes.added.length || changes.worsened.length)) process.exitCode = 1
    if (values.json) return console.log(JSON.stringify(changes))
    const groups = changeGroups(changes)
    for (const { label, items } of groups)
      for (const item of items) console.log(label + '  ' + changeText(item))
    console.log(groups.map(({ label, items }) => label + ' ' + items.length).join(t('，')))
  },
  guide() {
    process.stdout.write(
      readFileSync(
        resolve(
          home,
          'skills/codian/references',
          language === 'en' ? 'board-format.en.md' : 'board-format.md',
        ),
      ),
    )
  },
}

if (values.help || command === 'help') console.log(HELP)
else if (!existsSync(root)) fail(t('目录不存在：') + root)
else if (!Object.hasOwn(commands, command)) fail(t('没有命令 {{command}}\n\n{{HELP}}', { command, HELP }))
else {
  try {
    await commands[command]()
  } catch (error) {
    fail(error.message)
  }
}
