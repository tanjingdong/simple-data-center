import {
  EMPLOYMENT_TYPE,
  eventFormSchema,
  eventResponseSchema,
  eventTypeSuggestions
} from '@/schemas/event-schema'
import { describe, expect, it } from 'vitest'

// 类型建议项的收敛锁(并列岗位改造):
// 只有「任职」参与单位/职务派生,所以 datalist 只能提示「任职」。
// 提示出别的类型会引导用户写出无人读取的数据(行政职务/技术职称曾被误加)。
describe('eventTypeSuggestions', () => {
  it('恰为 [任职](toEqual 钉住完整列表与顺序,不用 toContain)', () => {
    expect(eventTypeSuggestions).toEqual([EMPLOYMENT_TYPE])
  })

  it('不含已删除的职务类型:行政职务 / 技术职称', () => {
    expect(eventTypeSuggestions).not.toContain('行政职务')
    expect(eventTypeSuggestions).not.toContain('技术职称')
  })
})

describe('eventResponseSchema 新字段', () => {
  it('importance 缺省 0、tags 为 null 时归一为空数组', () => {
    const parsed = eventResponseSchema.parse({
      id: 'evts00000000001',
      happen_at: '2026-12-01',
      summary: 'x'
    })
    expect(parsed.importance).toBe(0)
    expect(parsed.tags).toEqual([])
  })
})

describe('eventFormSchema 等级与可见性', () => {
  const base = { happen_at: '2026-12-01', summary: 'x', tags: [] }

  it('1–5 且显式可见性通过', () => {
    expect(
      eventFormSchema.safeParse({
        ...base,
        visibility: 'public',
        importance: 3
      }).success
    ).toBe(true)
  })

  it('importance=0 被拒(不允许空)', () => {
    expect(
      eventFormSchema.safeParse({
        ...base,
        visibility: 'public',
        importance: 0
      }).success
    ).toBe(false)
  })

  it('缺少 visibility 被拒(必须显式声明)', () => {
    expect(eventFormSchema.safeParse({ ...base, importance: 3 }).success).toBe(
      false
    )
  })
})
