import { describe, expect, it } from 'vitest'
import { EDIT_MENU_ITEMS } from './person-detail'

// 「编辑」下拉收敛为两项:编辑联系人 / 新增事件。
// 「新增任职」及分隔线已删除(id 不可用,并列位次的录入改到联系人编辑页「当前任职」)。
describe('PersonDetail 编辑下拉', () => {
  it('只有「编辑联系人」「新增事件」两项', () => {
    expect(EDIT_MENU_ITEMS.map((item) => item.label)).toEqual([
      '编辑联系人',
      '新增事件'
    ])
  })

  it('不再包含「新增任职」入口', () => {
    expect(EDIT_MENU_ITEMS.some((item) => item.label.includes('任职'))).toBe(
      false
    )
  })

  it('两项的 key 唯一且稳定', () => {
    const keys = EDIT_MENU_ITEMS.map((item) => item.key)
    expect(keys).toEqual(['edit-person', 'add-event'])
    expect(new Set(keys).size).toBe(keys.length)
  })
})
