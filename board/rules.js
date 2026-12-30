import { t } from '../i18n/index.js'
import { z } from 'zod'

const key = z.string().min(1)
const list = z.array(key)
const schema = z.strictObject({
  depends: list.optional(),
  forbidReach: list.optional(),
  public: list.optional(),
  writers: z.array(z.strictObject({ target: key, property: key.optional(), allow: list })).optional(),
})

function readRules(text, problem) {
  let value
  try {
    value = JSON.parse(text)
  } catch (error) {
    problem(t('JSON 格式错误，') + error.message)
    return
  }
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  problem(t('规则格式错误 ') + issue.path.join('.') + ' ' + issue.message)
}

export function mapGroups(block, change) {
  if (!block.rules) return block
  const rules = readRules(block.rules.text, () => {})
  if (!rules) return block
  const before = JSON.stringify(rules)
  for (const key of ['depends', 'forbidReach']) if (rules[key]) rules[key] = rules[key].flatMap(change)
  for (const writer of rules.writers ?? []) writer.allow = writer.allow.flatMap(change)
  if (before === JSON.stringify(rules)) return block
  return { ...block, rules: { ...block.rules, text: JSON.stringify(rules, null, 2) } }
}

export function violations(index, board, { unit, owner, problems }) {
  if (!board.blocks.some((block) => block.rules)) return []
  const policies = groupPolicies(board, owner, index.fileOf, problems)
  return [...directIssues(index, policies, owner), ...forbiddenPaths(index, policies, unit, owner)]
}

function groupPolicies(board, owner, fileOf, problems) {
  const groups = Map.groupBy(board.blocks, (block) => block.title)
  const policies = new Map()
  for (const block of board.blocks) {
    const item = block.rules
    if (!item) continue
    const problem = (text) => problems.push({ line: item.line, item, text: `「${block.title}」　${text}` })
    if (item.unclosed) {
      problem(t('规则代码块未结束'))
      continue
    }
    const rules = readRules(item.text, problem)
    if (!rules) continue
    const resolve = (names) => {
      const targets = new Set()
      for (const name of names) {
        const matches = groups.get(name)
        if (matches?.length === 1) targets.add(matches[0])
        else problem(t('卡片「') + name + t(matches ? '」重名' : '」不存在'))
      }
      return targets
    }
    const forbidden = rules.forbidReach && resolve(rules.forbidReach)
    if (forbidden?.delete(block)) problem(t('forbidReach 不能包含当前卡片'))
    for (const id of [...(rules.public ?? []), ...(rules.writers ?? []).map((w) => w.target)])
      if (owner(id) !== block) problem(id + ' ' + t('不存在或不属于当前卡片'))
    policies.set(block, {
      depends: rules.depends && resolve(rules.depends),
      forbidden,
      public: rules.public && new Set(rules.public),
      publicFiles: new Set(rules.public?.map(fileOf)),
      writers: (rules.writers ?? []).map((w) => ({ ...w, allow: resolve(w.allow) })),
    })
  }
  return policies
}

function directIssues(index, policies, owner) {
  if (![...policies.values()].some((rule) => rule.depends || rule.public || rule.writers.length)) return []
  const found = new Map()
  for (const ref of index.graph.refs) {
    const from = owner(ref.from)
    const to = owner(ref.to)
    if (!from || !to || from === to) continue
    const source = policies.get(from)
    const target = policies.get(to)
    const file = index.fileOf(ref.from)
    const path = index.fileOf(ref.to)
    function report(kind) {
      const id = JSON.stringify([kind, ref.from, ref.to, ref.type, ref.property])
      if (!found.has(id)) {
        const field = ref.property === undefined ? '' : '.' + ref.property
        const text = `${t(kind)}　${from.title} → ${to.title}　${file}:${ref.line} ${t(ref.type)} ${ref.to}${field}`
        found.set(id, { id, kind, text, file, from: from.id, to: to.id, refs: [] })
      }
      found.get(id).refs.push(ref)
    }
    if (source?.depends && !source.depends.has(to)) report('越层依赖')
    const api = target?.public
    if (
      api &&
      !api.has(ref.entry) &&
      !api.has(path) &&
      !api.has(ref.to) &&
      !api.has(index.symbols.get(ref.to)?.owner)
    ) {
      // 导入符号同时产生的模块加载边不应否决已公开的符号。
      if (!(ref.namedImport && target.publicFiles.has(path))) report('非公共接口')
    }
    if (
      ref.type === '写入' &&
      target?.writers.some(
        (writer) =>
          (writer.target === path || writer.target === ref.to) &&
          (writer.property === undefined || writer.property === ref.property) &&
          !writer.allow.has(from),
      )
    )
      report('越权写入')
  }
  return found.values()
}

// 加载经过整个模块，调用只沿实际声明走，避免把注入对象的类型推断成模块加载。
function forbiddenPaths(index, policies, unit, owner) {
  const starts = new Map()
  for (const [block, policy] of policies) if (policy.forbidden?.size) starts.set(block, new Set())
  if (!starts.size) return []
  const next = new Map()
  function connect(from, to, ref) {
    if (from === to) return
    if (!next.has(from)) {
      next.set(from, new Map())
      starts.get(owner(from))?.add(from)
    }
    const edges = next.get(from)
    const previous = edges.get(to)
    if (!previous || (ref.type === '加载' && previous.type !== '加载')) edges.set(to, ref)
  }
  for (const ref of index.graph.refs) {
    if (!['加载', '导入', '调用', '引用', '继承', '渲染'].includes(ref.type)) continue
    const target = index.symbols.get(ref.to)
    if (target?.kind === '类型' || target?.style || index.files.get(index.fileOf(ref.to))?.language === 'CSS')
      continue
    const load = ref.type === '加载' || ref.type === '导入'
    const end = ref.entry ?? (load ? unit(ref.to) : ref.to)
    connect(ref.from, end, ref)
    if (load && unit(ref.from) !== ref.from) connect(unit(ref.from), end, ref)
    // 星号转导只补画板单列的声明，沿用原导出语句的位置。
    for (const id of ref.reexports ?? []) if (unit(id) === id) connect(ref.from, id, ref)
  }
  return [...starts].flatMap(([from, roots]) => search(from, roots))

  // 多源广度优先，一次遍历为每张目标卡片找一条最短路径。
  function search(from, roots) {
    const issues = []
    const remaining = new Set(policies.get(from).forbidden)
    const reached = new Map([...roots].map((id) => [id, null]))
    for (const [id, prev] of reached) {
      if (!remaining.size) break
      for (const [end, ref] of next.get(id) ?? []) {
        if (reached.has(end)) continue
        reached.set(end, { ref, prev })
        const to = owner(end)
        if (!remaining.delete(to)) continue
        const path = [ref]
        for (let step = prev; step; step = step.prev) path.push(step.ref)
        path.reverse()
        const kind = '禁止依赖'
        const steps = path.map((edge) => `${index.fileOf(edge.from)}:${edge.line}`)
        const text = `${t(kind)}　${from.title} → ${to.title}　${[...steps, end].join(' → ')}`
        issues.push({
          id: JSON.stringify([kind, from.id, to.id]),
          kind,
          text,
          from: from.id,
          to: to.id,
          target: end,
          file: index.fileOf(path[0].from),
          refs: [path[0]],
          path,
        })
      }
    }
    return issues
  }
}
