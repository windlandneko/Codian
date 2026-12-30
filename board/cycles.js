// Tarjan 强连通分量。next(id) 返回后继，结果按“被依赖的在前”的拓扑顺序排列。
export function components(ids, next) {
  const index = new Map()
  const low = new Map()
  const stack = []
  const active = new Set()
  const groups = []
  for (const root of ids) {
    if (index.has(root)) continue
    const calls = [open(root)]
    while (calls.length) {
      const call = calls.at(-1)
      const child = call.queue.pop()
      if (child === undefined) {
        calls.pop()
        const parent = calls.at(-1)
        if (parent) low.set(parent.id, Math.min(low.get(parent.id), low.get(call.id)))
        if (low.get(call.id) === index.get(call.id)) {
          const group = stack.splice(stack.indexOf(call.id))
          for (const id of group) active.delete(id)
          groups.push(group)
        }
      } else if (!index.has(child)) calls.push(open(child))
      else if (active.has(child)) low.set(call.id, Math.min(low.get(call.id), index.get(child)))
    }
  }
  return groups

  function open(id) {
    index.set(id, index.size)
    low.set(id, index.get(id))
    stack.push(id)
    active.add(id)
    return { id, queue: [...next(id)].reverse() }
  }
}

// 广度优先搜索从 start 出发、留在同一分量内的最短环。
function cycleFrom(start, inside, next, limit) {
  const from = new Map([[start, null]])
  const queue = [start]
  for (const id of queue) {
    if (queue.length > limit) break
    for (const child of next(id)) {
      if (child === start) {
        const path = []
        for (let at = id; at !== null; at = from.get(at)) path.push(at)
        return path.reverse()
      }
      if (!inside.has(child) || from.has(child)) continue
      from.set(child, id)
      queue.push(child)
    }
  }
}

export function shortestCycle(group, next) {
  const inside = new Set(group)
  let best
  for (const start of group) {
    const path = cycleFrom(start, inside, next, best ? 5000 : Infinity)
    if (path && (!best || path.length < best.length)) best = path
    if (best?.length === 2) break
  }
  return best
}

// Eades 排序：汇点靠右，源点靠左，其余按净流出权重选择。
export function untangle(ids, bundles) {
  const left = []
  const right = []
  const rest = new Set(ids)
  const outgoing = Map.groupBy(bundles, (edge) => edge.from)
  const incoming = Map.groupBy(bundles, (edge) => edge.to)
  const weight = (edges, other) =>
    (edges ?? []).reduce((sum, edge) => sum + (rest.has(edge[other]) ? edge.weight : 0), 0)
  while (rest.size) {
    let best
    let peak = -Infinity
    for (const id of rest) {
      const out = weight(outgoing.get(id), 'to')
      if (!out) {
        rest.delete(id)
        right.push(id)
        best = undefined
        break
      }
      const into = weight(incoming.get(id), 'from')
      const score = into ? out - into : Infinity
      if (score > peak) [best, peak] = [id, score]
    }
    if (best !== undefined) {
      rest.delete(best)
      left.push(best)
    }
  }
  return left.concat(right.reverse())
}
