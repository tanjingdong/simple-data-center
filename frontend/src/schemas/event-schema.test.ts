import { EMPLOYMENT_TYPE, eventTypeSuggestions } from '@/schemas/event-schema'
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
