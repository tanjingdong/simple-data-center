import type { PersonWithOrg } from '@/services/api-persons'

// 人员搜索结果合并纯函数(口径见
// docs/superpowers/specs/2026-11-16-social-events-abstraction-design.md):
// 人员搜索改为「persons 直查 + events 纪要召回(按 id 回查 persons)」两路,
// 两路结果可能命中同一个人,本函数按 id 去重合并成一张表供 UI 展示。
//
// 稳定顺序:先输出全部 direct(原顺序),再按原顺序追加 matched 中未出现过的。
// direct 视为直查结果,原样保留(不重排、不克隆、不改字段);去重只作用在 matched 上。
// 纯函数:不 mutate 入参,不排序;任一侧为空时按同一规则自然退化,绝不抛错。

export function mergePersonResults(
  direct: PersonWithOrg[],
  matched: PersonWithOrg[]
): PersonWithOrg[] {
  const seen = new Set<string>(direct.map((person) => person.id))
  const merged = [...direct]

  for (const person of matched) {
    if (seen.has(person.id)) continue
    seen.add(person.id)
    merged.push(person)
  }

  return merged
}
