import type { PersonWithOrg } from '@/services/api-persons'
import { describe, expect, it } from 'vitest'
import { mergePersonResults } from './person-search-merge'

// 最小伪造对象:合并只读 id,其余人员字段与本函数无关(不依赖 expand)
const person = (id: string): PersonWithOrg =>
  ({ id, last_name: id, first_name: '' }) as unknown as PersonWithOrg

describe('mergePersonResults', () => {
  it('按 id 去重，直查结果在前', () => {
    const d1 = person('d1')
    const d2 = person('d2')
    const m1 = person('m1')
    const m2 = person('m2')

    const result = mergePersonResults([d1, d2], [m2, d2, m1])

    // 直查按原顺序整体在前;纪要召回里未出现过的按原顺序追加
    expect(result).toEqual([d1, d2, m2, m1])
    expect(result.map((p) => p.id)).toEqual(['d1', 'd2', 'm2', 'm1'])
  })

  it('matched 为空时原样返回 direct', () => {
    const d1 = person('d1')
    const d2 = person('d2')

    const result = mergePersonResults([d1, d2], [])

    expect(result).toEqual([d1, d2])
    expect(result[0]).toBe(d1)
    expect(result[1]).toBe(d2)
  })

  it('direct 为空时返回 matched 去重结果', () => {
    const m1 = person('m1')
    const m2 = person('m2')

    const result = mergePersonResults([], [m1, m2, m1])

    expect(result).toEqual([m1, m2])
  })

  it('matched 内部重复按首次出现去重，保持原顺序', () => {
    const m1 = person('m1')
    const m2 = person('m2')

    const result = mergePersonResults([], [m2, m1, m2, m1])

    expect(result.map((p) => p.id)).toEqual(['m2', 'm1'])
  })

  it('两侧都为空时返回空数组', () => {
    expect(mergePersonResults([], [])).toEqual([])
  })

  it('不修改入参，返回新数组且元素引用不变', () => {
    const d1 = person('d1')
    const m1 = person('m1')
    // 冻结入参:实现若排序/反转/赋值/push 到入参会在严格模式下直接抛错
    const direct = Object.freeze([d1]) as unknown as PersonWithOrg[]
    const matched = Object.freeze([m1, d1]) as unknown as PersonWithOrg[]

    const result = mergePersonResults(direct, matched)

    expect(result).not.toBe(direct)
    expect(result).not.toBe(matched)
    expect(direct).toHaveLength(1)
    expect(matched).toHaveLength(2)
    expect(result.map((p) => p.id)).toEqual(['d1', 'm1'])
    // 元素原样透传,不克隆、不改字段
    expect(result[0]).toBe(d1)
    expect(result[1]).toBe(m1)
  })
})
