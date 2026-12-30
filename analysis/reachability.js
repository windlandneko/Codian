import { msg } from '../i18n/index.js'
import { components } from '../board/cycles.js'

// 从已知和可能的入口一起向外走。无论加载、转导、类型还是资源引用，都算使用。
// Python 和网页可独立成项目；只看到一边的入口时不判断另一边。
const runtime = (file) => (file.language === 'Python' ? 'python' : (file.manifest ?? 'web'))

export function unreachable({ files, index }) {
  const active = new Set(files.filter((file) => file.entrySource && !file.test).map(runtime))
  const reached = new Set()
  for (const file of files) {
    // 转导层和相互导入的脚本本身都不能证明有启动者。
    const root = file.implicitEntry
      ? file.implicitEntry === 'script' && !index.into.has(file.path)
      : file.entry
    if (file.skipUsage || root || file.test || !active.has(runtime(file))) reached.add(file.path)
  }
  for (const file of reached) for (const to of index.out.get(file)?.keys() ?? []) reached.add(to)
  const idle = new Set(files.filter((file) => !reached.has(file.path)).map((file) => file.path))
  const next = (id) => [...(index.out.get(id)?.keys() ?? [])].filter((file) => idle.has(file))
  const around = (id) => [...next(id), ...(index.into.get(id)?.keys() ?? [])].filter((file) => idle.has(file))
  const found = []
  for (const group of components(idle, around)) {
    if (group.length < 2) continue // 单个文件由“未使用”报告
    const parts = components(group, next)
    const owner = new Map(parts.flatMap((part) => part.map((id) => [id, part])))
    const roots = parts
      .filter((part) =>
        part.every((id) => [...(index.into.get(id)?.keys() ?? [])].every((from) => owner.get(from) === part)),
      )
      .map((part) => part.sort()[0])
      .sort()
    const at = group.sort()
    const text = msg('从已知入口到不了 {{files}} 个相互关联的文件，先看 {{roots}}{{more}}', {
      files: at.length,
      roots: roots.slice(0, 3),
      more: roots.length > 3 ? msg(' 等') : '',
    })
    const hint = msg('检查动态加载、外部调用或遗漏的启动配置')
    found.push({ kind: '入口不可达', at, roots, text, hint, weight: at.length })
  }
  return found.sort((a, b) => b.weight - a.weight)
}
