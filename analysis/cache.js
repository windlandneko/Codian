import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deserialize, serialize } from 'node:v8'
import { BOARD_FOLDER } from '../board/format.js'

// 解析结果含 Map、Set。分析器或语法包变化后，磁盘上的旧结果不再命中。
const source = createHash('sha256')
for (const file of ['syntax.js', 'imports.js', 'branches.js'])
  source.update(readFileSync(new URL(file, import.meta.url)))
source.update(readFileSync(new URL(import.meta.resolve('web-tree-sitter/web-tree-sitter.wasm'))))
const versions = new Map()

export function syntaxCache(root, wasm, semantic) {
  let db
  try {
    const dir = join(root, BOARD_FOLDER, 'cache')
    mkdirSync(dir, { recursive: true })
    const ignore = join(dir, '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' })
    db = new DatabaseSync(join(dir, 'index.sqlite'))
    db.exec(`
      PRAGMA page_size = 4096;
      PRAGMA max_page_count = 8192;
      CREATE TABLE IF NOT EXISTS units (file TEXT PRIMARY KEY, hash TEXT, data BLOB);
    `)
    const read = db.prepare('SELECT data FROM units WHERE file = ? AND hash = ?')
    const missing = new Map()
    if (!versions.has(wasm)) versions.set(wasm, source.copy().update(readFileSync(new URL(wasm))))
    const version = versions.get(wasm).copy().update(String(semantic))
    return {
      get(file, text) {
        const key = version.copy().update(text).digest('hex')
        try {
          const row = read.get(file, key)
          if (row) return deserialize(row.data)
        } catch {}
        missing.set(file, key)
      },
      save(units) {
        if (!missing.size) return
        try {
          const write = db.prepare('INSERT OR REPLACE INTO units VALUES (?, ?, ?)')
          db.exec('BEGIN')
          for (const [file, key] of missing) write.run(file, key, serialize(units.get(file)))
          db.exec('COMMIT')
        } catch {
          // 缓存已满或被占用时，关闭连接会回滚写入。
        }
      },
      close: () => db.close(),
    }
  } catch {
    db?.close()
  }
}
