import { grammars } from '../analysis/languages.js'
import { build } from 'rolldown'
import { createVSIX } from '@vscode/vsce'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import manifest from '../package.json' with { type: 'json' }

const cwd = mkdtempSync('dist/vsix-')
const target = process.platform + '-' + process.arch
try {
  for (const path of [
    'analysis',
    'board',
    'dist/web',
    'extension',
    'i18n',
    'store.js',
    'package.nls.json',
    'package.nls.zh-cn.json',
    'pnpm-lock.yaml',
    'LICENSE',
    'NOTICE',
  ]) {
    cpSync(path, join(cwd, path), { recursive: true })
  }
  await build({
    input: 'board/rules.js',
    platform: 'node',
    external: ['../i18n/index.js'],
    output: { file: join(cwd, 'board/rules.js'), format: 'esm', minify: true },
  })
  cpSync('node_modules/zod/LICENSE', join(cwd, 'licenses/zod.txt'))
  const extension = structuredClone(manifest)
  for (const key of ['scripts', 'files', 'bin', 'devDependencies']) delete extension[key]
  for (const name of [
    '@resvg/resvg-js',
    'libavoid-js',
    'lucide-react',
    'memoize-one',
    'react',
    'react-dom',
    'vite',
    'vscode-jsonrpc',
    'which',
    'zod',
  ])
    delete extension.dependencies[name]
  writeFileSync(join(cwd, 'package.json'), JSON.stringify(extension, null, 2))
  // VS Code 加载解压后的文件，不能依赖开发目录里的 pnpm 符号链接。
  execFileSync(
    'pnpm',
    [
      'install',
      '--prod',
      '--offline',
      '--no-frozen-lockfile',
      '--ignore-scripts',
      '--config.node-linker=hoisted',
    ],
    { cwd, stdio: 'inherit', shell: process.platform === 'win32' },
  )
  cpSync('extension/README.md', join(cwd, 'README.md'))
  rmSync(join(cwd, 'pnpm-lock.yaml'))
  writeFileSync(
    join(cwd, '.vscodeignore'),
    [
      '**/*.map',
      '**/*.d.{ts,cts,mts}',
      'node_modules/rolldown/dist/cli.mjs',
      'analysis/semantic.js',
      'extension/README.md',
      'node_modules/@repomix/tree-sitter-wasms/out/*.wasm',
      ...Array.from(grammars, (id) => `!node_modules/@repomix/tree-sitter-wasms/out/tree-sitter-${id}.wasm`),
      '!node_modules/typescript/lib/lib*.d.ts',
      'node_modules/typescript/lib/_tsc.js',
      'node_modules/typescript/lib/tsserver*',
      'node_modules/typescript/lib/*/diagnosticMessages.generated.json',
    ].join('\n'),
  )
  await createVSIX({ cwd, target, packagePath: resolve('dist/codian-' + target + '.vsix') })
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
