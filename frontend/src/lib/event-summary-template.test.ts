import {
  EMPLOYMENT_SUMMARY_TEMPLATE,
  shouldShowSummaryTemplate
} from '@/lib/event-summary-template'
import { describe, expect, it } from 'vitest'

// 任职纪要的「每行一个岗位」模板提示。
// 组件级静态渲染不可行(Radix Dialog 走 portal,react-dom/server 不支持;
// 项目未引入 RTL/jsdom),故把文案与显示条件抽成纯模块在此锁住。
describe('EMPLOYMENT_SUMMARY_TEMPLATE', () => {
  it('文案与解析规则一致:每行一个岗位 / 无单位的省略 @单位', () => {
    expect(EMPLOYMENT_SUMMARY_TEMPLATE).toBe(
      '每行一个岗位：@本人 担任 @单位 职务；同时多个岗位就换行写；职称等无单位的省略 @单位'
    )
  })
})

describe('shouldShowSummaryTemplate', () => {
  it('类型为「任职」时显示', () => {
    expect(shouldShowSummaryTemplate('任职')).toBe(true)
  })

  it('类型为空时不显示(新建事件的默认态)', () => {
    expect(shouldShowSummaryTemplate('')).toBe(false)
  })

  it('其它类型不显示:送礼 / 电话 / 已删除的职务类型', () => {
    expect(shouldShowSummaryTemplate('送礼')).toBe(false)
    expect(shouldShowSummaryTemplate('电话')).toBe(false)
    expect(shouldShowSummaryTemplate('行政职务')).toBe(false)
    expect(shouldShowSummaryTemplate('技术职称')).toBe(false)
  })

  it('前后空白不影响判断', () => {
    expect(shouldShowSummaryTemplate(' 任职 ')).toBe(true)
  })
})
