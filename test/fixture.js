import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after } from 'node:test'
import { scripts } from '../analysis/scripts.js'
import { analyze } from '../analysis/index.js'

export function fixture(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'codian-'))
  after(() => rmSync(root, { recursive: true, force: true }))
  function write(file, text) {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  for (const [path, text] of Object.entries(files)) write(path, text)
  return { root, write }
}

export const analyzeFiles = (files) => analyze(fixture(files).root)

export function scriptGraph(files) {
  const input = new Map(Object.entries(files).map(([path, text]) => [path, { text }]))
  const { symbols, refs } = scripts(process.cwd(), input, () => {}, new Set())
  return { files: [...input.keys()].map((path) => ({ path, lines: 1 })), symbols, refs, smells: [] }
}
