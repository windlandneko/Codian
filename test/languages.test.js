import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyze } from '../analysis/index.js'
import { analyzeFiles, fixture } from './fixture.js'
import { parse } from '../board/format.js'
import { check } from '../board/report.js'

test('着色器按真实拼接关系解析调用、类型和资源，片段互引不构成模块循环', async () => {
  const graph = await analyzeFiles({
    'lib.wgsl': 'struct Config { value: f32, }\nfn scale() -> f32 { return params.value; }',
    'main.wgsl': [
      '@group(1) @binding(0) var<uniform> params: Config;',
      '#if FEATURE',
      'fn read(params: f32) -> f32 { return params; }',
      '#endif',
      '@compute @workgroup_size(1) fn run() {',
      '  if (scale() > 0.) { let block = read(',
      '    1.); }',
      '}',
    ].join('\n'),
    'other.wgsl': 'fn scale()->f32 {return 0.;}',
    'app.js':
      "import a from './lib.wgsl?raw'\nimport b from './main.wgsl?raw'\nimport other from './other.wgsl?raw'\nconst header = a\nexport const source = header + b",
  })
  assert.deepEqual(graph.warnings, [])
  const symbol = (id) => graph.symbols.find((s) => s.id === id)
  const entry = symbol('main.wgsl#run')
  assert.deepEqual([entry.stage, entry.line, entry.end, entry.cognitive], ['compute', 5, 8, 1])
  assert.equal(symbol('main.wgsl#params').binding, '0')
  const refs = graph.refs.filter((r) => r.composition)
  assert.deepEqual(
    refs.map((r) => [r.type, r.to, r.composition.line]).sort(),
    [
      ['引用', 'main.wgsl#params', 5],
      ['调用', 'lib.wgsl#scale', 5],
      ['类型', 'lib.wgsl#Config', 5],
    ].sort(),
  )
  assert.ok(!graph.refs.some((r) => r.from === 'main.wgsl#read'))
  assert.ok(graph.refs.some((r) => r.from === entry.id && r.to === 'main.wgsl#read' && r.line === 6))
  assert.ok(!graph.smells.some((s) => s.kind === '循环依赖'))
  assert.deepEqual(check(graph, parse('# Demo\n## GPU\n- main.wgsl#run')).errors, [])
})

test('有冲突的拼接和独立的管线不推断来源，语法出错不影响其他文件', async () => {
  const graph = await analyzeFiles({
    'a.wgsl': 'fn sample()->f32 {return 1.;}',
    'b.wgsl': 'fn sample()->f32 {return 2.;}',
    'use.wgsl': 'fn read()->f32 {return sample();}',
    'broken.wgsl': 'fn wrong( {',
    'app.js':
      "import a from './a.wgsl?raw'\nimport b from './b.wgsl?raw'\nimport use from './use.wgsl?raw'\nexport const first=a+use, second=b+use",
  })
  assert.deepEqual(
    graph.warnings.map((w) => w.file),
    ['broken.wgsl'],
  )
  assert.ok(graph.symbols.some((s) => s.id === 'use.wgsl#read'))
  assert.ok(!graph.refs.some((r) => r.composition))
})

test('仅登记文件的语言不报未使用，资源可单列和追踪，不计源码行与覆盖率', async () => {
  const graph = await analyzeFiles({
    'build/ignored.java': '',
    'Build.java': 'class Build {}',
    'mod.pyx': 'cdef int n',
    'meson.build': "project('demo')",
    'start.command': '#!/bin/zsh\nexit',
    'app.js': "import './config.json'\nimport('./kernel.wasm?source')",
    'kernel.wasm': Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
    'config.json': '{"key":1}',
  })
  assert.deepEqual(
    graph.files
      .filter((f) => f.parser === 'file')
      .map((f) => f.language)
      .sort(),
    ['Cython', 'Meson', 'Shell'],
  )
  assert.deepEqual(
    graph.files.filter((f) => f.parser === 'resource').map((f) => f.lines),
    [0, 0],
  )
  assert.ok(graph.refs.some((r) => r.to === 'kernel.wasm'))
  assert.ok(!graph.smells.some((s) => s.kind === '未使用'))
  const result = check(graph, parse('# Demo\n## 文件\n- app.js\n- kernel.wasm'))
  assert.deepEqual(result.errors, [])
  assert.deepEqual([result.covered, result.total], [1, 5])
  assert.ok(result.view.available.includes('config.json'))
})

test('模块、包和头文件按声明解析，重名与未知来源不连线', async () => {
  const graph = await analyzeFiles({
    'src/lib.rs': 'mod data; mod api; pub fn run() {}',
    'src/data.rs': 'pub struct Item; pub fn get() {}',
    'src/api.rs': 'use crate::data::{self, Item, get}; fn read() { get(); }',
    'go.mod': 'module example.org/app',
    'lib/util.go': 'package core\nfunc Read() {}',
    'lib/other.go': 'package core\nfunc Write() {}',
    'app.go': 'package main\nimport x "example.org/app/lib"\nfunc main() { x.Read() }',
    'lib/Item.java': 'package model; public class Item {}',
    'View.java': 'import model.Item; import other.Item2; class View {}',
    'compile_flags.txt': '-Iinclude',
    'include/lib.hpp': 'struct Lib { void f() {} };',
    'src/main.cpp': '#include <lib.hpp>\nint main() { return 0; }',
    'src/app.c': '#include "local.h"\n#include "unknown.h"\nint run(void) { return 0; }',
    'src/local.h': 'int run(void); int (*callback)(int);',
    'other/unknown.h': 'int unrelated(void);',
  })
  assert.deepEqual(
    graph.refs.map((r) => [r.from, r.to]).sort(),
    [
      ['src/lib.rs', 'src/data.rs'],
      ['src/lib.rs', 'src/api.rs'],
      ['src/api.rs', 'src/data.rs'],
      ['src/api.rs', 'src/data.rs#Item'],
      ['src/api.rs', 'src/data.rs#get'],
      ['app.go', 'lib/util.go#Read'],
      ['View.java', 'lib/Item.java#Item'],
      ['src/main.cpp', 'include/lib.hpp'],
      ['src/app.c', 'src/local.h'],
    ].sort(),
  )
  assert.deepEqual(
    graph.symbols.filter((s) => s.file === 'src/local.h').map((s) => s.name),
    ['run'],
  )
  assert.equal(graph.symbols.find((s) => s.name === 'Lib.f').owner, 'include/lib.hpp#Lib')
  assert.equal(graph.smells.filter((s) => s.kind === '未使用').length, 0)
})

test('嵌套分支按函数计分，重载方法保留独立位置，跳过 Go 自动生成的源码', async () => {
  const graph = await analyzeFiles({
    'Test.java': 'class Test {\n void f() { if (true) { while (true) {} } }\n void f(int i) {}\n}',
    'generated.go': '// Code generated by tool. DO NOT EDIT.\npackage p\nfunc F(){}',
    'real.go': 'package p\nfunc F(){ if true {} }',
  })
  const methods = graph.symbols.filter((s) => s.owner === 'Test.java#Test')
  assert.deepEqual(
    methods.map((s) => [s.line, s.cognitive]),
    [
      [2, 3],
      [3, 0],
    ],
  )
  assert.notEqual(methods[0].id, methods[1].id)
  assert.deepEqual(
    graph.symbols.filter((s) => s.name === 'F').map((s) => s.file),
    ['real.go'],
  )
})

test('类型互引保留在依赖图里，不当作运行时循环', async () => {
  const graph = await analyzeFiles({
    'A.java': 'package a; import b.B; class A { B b; }',
    'B.java': 'package b; import a.A; class B { A a; }',
  })
  assert.equal(graph.refs.length, 2)
  assert.ok(!graph.smells.some((item) => item.kind === '循环依赖'))
})

test('Zig 只从实际导入的文件解析公开函数', async () => {
  const { root, write } = fixture({
    'main.zig': 'const lib = @import("lib.zig");\npub fn main() void { lib.run(); lib.hidden(); }',
    'lib.zig': 'pub fn run() void {} fn hidden() void {}',
    'other.zig': 'pub fn run() void {}',
  })
  const graph = await analyze(root)
  assert.deepEqual(
    graph.refs.map(({ from, to, line }) => [from, to, line]),
    [
      ['main.zig', 'lib.zig', 1],
      ['main.zig#main', 'lib.zig#run', 2],
    ],
  )
  assert.deepEqual(await analyze(root), graph)
  write('lib.zig', 'pub fn new() void {} fn hidden() void {}')
  assert.deepEqual((await analyze(root)).refs, graph.refs.slice(0, 1))
})

test('按命名空间和导入解析类型，跳过同名候选和通配符', async () => {
  const graph = await analyzeFiles({
    'a.cs': 'namespace One; class Model {} class Item {}',
    'b.cs': 'namespace Two; class Item {}',
    'view.cs': 'using One; using Two; class View { Model data; Item other; }',
    'lib.kt': 'package lib\nclass A\nclass B',
    'view.kt': 'import lib.A as Model\nimport lib.*',
    'lib.php': '<?php namespace Lib; class A {}',
    'view.php': '<?php use Lib\\A as Model;',
    'view.swift': 'import Foundation\nstruct Box { func load() { if true { start() } } }',
  })
  assert.deepEqual(graph.refs.map((r) => r.to).sort(), ['a.cs#Model', 'lib.kt#A', 'lib.php#A'])
  assert.equal(graph.symbols.find((s) => s.id === 'view.swift#Box.load').cognitive, 1)
})

test('显式包路径和相对导入可定位，回调中的加载不构成初始化循环', async () => {
  const graph = await analyzeFiles({
    'pkg/pubspec.yaml': 'name: example',
    'pkg/lib/a.dart': 'void run() {}',
    'main.dart': "import 'package:example/a.dart';",
    'main.rb': "require_relative 'a'\nrequire_relative name",
    'a.rb': 'def run; end',
    '.luarc.json': '{"workspace":{"library":["src"]}}',
    'app.lua': "local a=require 'a'\na.go()",
    'src/a.lua': "local M={}\nfunction M.go() require('app') end\nreturn M",
    'generated.dart': '// AUTO GENERATED FILE, DO NOT EDIT.\nvoid go() {}',
  })
  assert.deepEqual(graph.refs.map((r) => r.to).sort(), [
    'a.rb',
    'app.lua',
    'pkg/lib/a.dart',
    'src/a.lua',
    'src/a.lua#M.go',
  ])
  assert.ok(!graph.smells.some((s) => s.kind === '循环依赖'))
  assert.ok(!graph.files.some((f) => f.path === 'generated.dart'))
})
