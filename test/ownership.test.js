import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeFiles, scriptGraph } from './fixture.js'

const writes = (files) => scriptGraph(files).refs.filter((ref) => ref.type === '写入')

test('继承字段写在自身或自身别名上时不跨文件，修改另一个实例仍算', () => {
  const refs = writes({
    'base.js': 'export class Base { value = 0 }',
    'child.js': `import { Base } from './base.js'
    class Child extends Base {
      run() {
        this.value++
        const self = this
        self.value += 1
        const other = new Base()
        other.value--
      }
    }`,
  })
  assert.equal(refs.length, 1)
  assert.partialDeepStrictEqual(refs[0], { to: 'base.js#Base', line: 8 })
})

test('异步工厂、转发参数、嵌套解构和别名保留字段归属及实参位置', () => {
  const refs = writes({
    'state.js': 'export class State { reset() { this.value = 0 } }',
    'factory.js': `import { State } from './state.js'
    export async function create() { return { data: { state: new State() } } }`,
    'setup.js': `import { change as apply } from './feature.js'
    export function setup(input) { apply(input) }`,
    'feature.js': `export function change({ data: { state: selected } }) {
      const target = selected
      target['value']++
      target.value = 1
      target.unknown = 1
    }`,
    'app.js': `import { setup } from './setup.js'
    import { create } from './factory.js'
    setup(await create())`,
  })
  assert.equal(refs.length, 2)
  for (const ref of refs) {
    assert.equal(ref.from, 'feature.js#change')
    assert.equal(ref.to, 'state.js#State')
    assert.equal(ref.property, 'value')
    assert.deepEqual(ref.via, [
      { file: 'setup.js', line: 2 },
      { file: 'app.js', line: 3 },
    ])
  }
})

test('实参归属有冲突、参数重新绑定或只有接口声明时不推断跨文件写入', () => {
  const refs = writes({
    'state.ts': 'export interface Shape { count: number }; export const state = { count: 0 }',
    'change.ts': `import type { Shape } from './state'
    export function ambiguous(s) { s.count++ }
    export function rebound(s) { s = {}; s.count++ }
    export function unknown(s: Shape) { s.count++ }
    export function defaults(s = { count: 1 }) { s.count++ }`,
    'app.ts': `import { state } from './state'
    import { ambiguous, rebound, defaults } from './change'
    ambiguous(state)
    ambiguous({ count: 1 })
    defaults(state)
    defaults()
    rebound(state)`,
  })
  assert.deepEqual(refs, [])
})

test('转发和解构按实参实例归属，缺少调用点时不从参数类型推断', () => {
  const refs = writes({
    'base.ts': 'export class Base { count = 0 }',
    'child.ts': "import { Base } from './base'; export class Child extends Base {}",
    'feature.ts': `import { Base } from './base'
      function write({ options: { state } }) { state.count++ }
      export function change(this: void, input: Base) {
        const options = { state: input }
        write({ options })
        input.count--
      }
      export function unpack({s}: {s: Base}) { s.count++ }
      export function move(input?: {s: Base}) { if (input) input.s.count++ }
      export function unused(input: Base) { input.count++ }`,
    'app.ts': `import { Child } from './child'
      import { change, unpack, move } from './feature'
      change(new Child())
      unpack({s:new Child()})
      move()
      move({s:new Child()})`,
  })
  assert.deepEqual(refs.map((r) => r.from).sort(), [
    'feature.ts#change',
    'feature.ts#move',
    'feature.ts#unpack',
    'feature.ts#write',
  ])
  assert.ok(refs.every((r) => r.to === 'child.ts#Child'))
})

test('无声明字段只认同一实例的读取，保留解构、回调与写入位置', () => {
  const refs = writes({
    'model.js': `export class Model {
      update() {
        const {mode: current} = this
        this.notify?.(current)
        return this['count'] + inspect(this)
      }
    }
    class Other { read() { return this.extra } }
    function inspect(model) { return model.data }
    export function consume() { return new Model().foreign }`,
    'app.js': `import {Model} from './model.js'
      const model = new Model()
      model.mode = 1
      model.notify = () => 0
      model.count++
      model.data = 2
      model.extra = true
      model.foreign = false`,
  })
  assert.deepEqual(
    refs.map(({ property, readAt, writeContext }) => [property, readAt, writeContext]),
    [
      ['mode', { file: 'model.js', line: 3 }, undefined],
      ['notify', { file: 'model.js', line: 4 }, '回调注册'],
      ['count', { file: 'model.js', line: 5 }, undefined],
      ['data', { file: 'model.js', line: 9 }, undefined],
    ],
  )
})

test('自己持有的协作者和同步转交算委托，外部创建、异步和混合调用仍提示', async () => {
  const graph = await analyzeFiles({
    'owner.js': `import {Helper, step, mixed} from './helper.js'
      export class Owner {
        value = 0
        helper = new Helper(this)
        run() { step(this); mixed(this) }
      }`,
    'helper.js': `import {Detached} from './separate.js'
      export class Helper {
        constructor(model) { this.model = model }
        update() { this.model.value++ }
        later() { return () => this.model.value++ }
        async wait() { await 0; this.model.value++ }
      }
      export function mixed(m) { m.value++ }
      function forward(m) { m.value++ }
      export function step(m) { forward(m); return new Detached(m) }`,
    'app.js': `import {Owner} from './owner.js'
      import {mixed} from './helper.js'
      mixed(new Owner())`,
    'separate.js': `export class Detached {
        constructor(model) { this.model = model }
        update() { this.model.value++ }
      }`,
  })
  const issues = graph.smells.filter((s) => s.kind === '跨文件改写')
  assert.deepEqual(issues.map((s) => s.value).sort(), [1, 3])
  const delegated = graph.refs.filter((r) => r.writeContext === '委托')
  assert.deepEqual(delegated.map((r) => r.from).sort(), ['helper.js#Helper.update', 'helper.js#forward'])
})

test('标准 Object.assign 追踪明确的字段和构造注入，跳过同名函数与不明键', () => {
  const refs = writes({
    'state.js': 'export class State { active = false; count = 0; run() { this.end() } }',
    'app.js': `import { State } from './state.js'
      const state = new State()
      const count = 2
      Object.assign(state, { count, end: () => {}, [key]: 1, unknown: 0 })
      function other(Object) { Object.assign(state, { active: true }) }
      class Task {
        constructor(input) { Object.assign(this, { model: input }) }
        step() { this.model.active = true }
      }
      new Task(state).step()`,
  })
  assert.deepEqual(
    refs.map(({ property, line, writeContext }) => [property, line, writeContext]),
    [
      ['count', 4, undefined],
      ['end', 4, '回调注册'],
      ['active', 8, undefined],
    ],
  )
})

test('创建方等待辅助函数填充新记录算委托，外部共享、延迟或未等待的写入仍提示', () => {
  const refs = writes({
    'source.js': `import {fill, later, background, change} from './steps.js'
      const shared = { n: 0 }
      export async function create() {
        const draft = { n: 0 }
        await fill(draft)
        later(draft)
        background(draft)
        change(shared)
        return draft
      }`,
    'steps.js': `export async function fill(d) { await 0; d.n++ }
      export function later(d) { queueMicrotask(() => d.n++) }
      export async function background(d) { await 0; d.n++ }
      export function change(d) { d.n++ }`,
  })
  assert.equal(refs.length, 4)
  assert.deepEqual(
    refs.filter((r) => r.writeContext).map((r) => r.from),
    ['steps.js#fill'],
  )
})

test('括号、解构和循环中的赋值目标都算写入，右侧读取不算', () => {
  const refs = writes({
    'state.js': 'export const state = { count: 0 }',
    'use.js': `import {state} from './state.js'
    (state.count) = 1;
    ({ count: state.count } = source);
    [state['count']] = values;
    for (state.count of values) {}
    for (state.count in source) {}
    consume({ count: state.count }, [state.count])`,
  })
  assert.deepEqual(
    refs.map((r) => r.line),
    [2, 3, 4, 5, 6],
  )
})
