import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeFiles } from './fixture.js'

test('按 Cargo 配置排除本地依赖，保留同名前缀的项目源码', async () => {
  const graph = await analyzeFiles({
    '.cargo/config.toml': '[source.local]\ndirectory = "deps"',
    'deps/lib.rs': 'pub fn external() {}',
    'deps_extra/lib.rs': 'pub fn local() {}',
  })
  assert.deepEqual(
    graph.symbols.map((s) => s.id),
    ['deps_extra/lib.rs#local'],
  )
})

test('clangd 区分同一行重载，跳过缺少头文件的调用方', async (t) => {
  const graph = await analyzeFiles({
    'math.hpp': 'inline int twice(int x) { return x*2; } inline int twice(double x) { return 0; }',
    'main.cpp': '#include "math.hpp"\nint main() { /*汉字🍀*/ return twice(12) + twice(1.0); }',
    'bad.cpp': '#include "missing.hpp"\n#include "math.hpp"\nint run(){return twice(3);}',
  })
  const result = graph.semantic?.clangd
  if (!result || result.status === 'unavailable') return t.skip('clangd unavailable')
  assert.equal(result.status, 'ok')
  assert.equal(result.skipped, 1)
  const calls = graph.refs.filter((r) => r.semantic)
  assert.deepEqual(
    calls.map((r) => [r.from, r.column, r.to]),
    [
      ['main.cpp#main', 30, 'math.hpp#twice'],
      ['main.cpp#main', 42, 'math.hpp#twice:1:40'],
    ],
  )
})
