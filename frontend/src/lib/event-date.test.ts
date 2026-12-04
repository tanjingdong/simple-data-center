import { describe, expect, it } from 'vitest'
import {
  backdateConfirmMessage,
  eventBackdateConfirm,
  formatLocalDate,
  shouldConfirmBackdate,
  todayLocalDate
} from './event-date'

describe('formatLocalDate', () => {
  it('按本地时区输出 yyyy-MM-dd:本地凌晨的 UTC 时间戳不跨日', () => {
    const local = new Date(2026, 5, 3, 0, 30)
    expect(formatLocalDate(local.toISOString())).toBe('2026-06-03')
  })

  it('空值/非法值返回空串', () => {
    expect(formatLocalDate('')).toBe('')
    expect(formatLocalDate('not-a-date')).toBe('')
  })
})

// 新建事件默认日期:本地日历的今天(不经 UTC,避免跨时区偏一天)
describe('todayLocalDate', () => {
  it('按本地年月日输出 yyyy-MM-dd(补零)', () => {
    expect(todayLocalDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(todayLocalDate(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31')
  })

  it('使用本地时间:本地午夜前后不因 UTC 偏移换日', () => {
    // 刻意构造本地 00:30 与 23:30,输出必须与本地日期一致
    expect(todayLocalDate(new Date(2026, 6, 1, 0, 30))).toBe('2026-07-01')
    expect(todayLocalDate(new Date(2026, 6, 1, 23, 30))).toBe('2026-07-01')
  })

  it('默认参数为当前时间，输出格式合法', () => {
    expect(todayLocalDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

// 保存前判断:所选日期早于该人最新任职事件日期 → 需要二次确认
describe('shouldConfirmBackdate', () => {
  it('早于最新任职事件日期 → true', () => {
    expect(shouldConfirmBackdate('2026-03-01', '2026-03-02')).toBe(true)
    expect(shouldConfirmBackdate('2025-12-31', '2026-01-01')).toBe(true)
  })

  it('与最新任职事件同日 → false(不会改变「最新」的选取)', () => {
    expect(shouldConfirmBackdate('2026-03-02', '2026-03-02')).toBe(false)
  })

  it('晚于最新任职事件日期 → false', () => {
    expect(shouldConfirmBackdate('2026-03-03', '2026-03-02')).toBe(false)
  })

  it('没有最新任职事件(首条任职) → false', () => {
    expect(shouldConfirmBackdate('2026-03-01', undefined)).toBe(false)
    expect(shouldConfirmBackdate('2026-03-01', '')).toBe(false)
  })

  it('日期为空(交给 schema 校验) → false', () => {
    expect(shouldConfirmBackdate('', '2026-03-02')).toBe(false)
  })
})

describe('backdateConfirmMessage', () => {
  it('文案包含最新事件日期与「仍要保存吗」', () => {
    const message = backdateConfirmMessage('2026-03-02')

    expect(message).toContain('2026-03-02')
    expect(message).toContain('该日期早于当前最新任职事件')
    expect(message).toContain('保存后概况不会有变化')
    expect(message).toContain('仍要保存吗？')
  })
})

// 保存前的最终判定:编辑模式不提示(改日期不会另建「最新」),且只有「任职」类型才提示
// (确认文案讲的是任职概况,送礼/电话等回溯没有意义)。
describe('eventBackdateConfirm', () => {
  const base = {
    isEditing: false,
    date: '2026-03-01',
    latestDate: '2026-03-02'
  }

  it('任职类型 + 回溯 → 返回确认文案', () => {
    expect(eventBackdateConfirm({ ...base, type: '任职' })).toBe(
      backdateConfirmMessage('2026-03-02')
    )
  })

  it('非任职类型 + 回溯 → null(不该弹任职概况的确认)', () => {
    expect(eventBackdateConfirm({ ...base, type: '送礼' })).toBeNull()
    expect(eventBackdateConfirm({ ...base, type: '电话' })).toBeNull()
    expect(eventBackdateConfirm({ ...base, type: '' })).toBeNull()
  })

  it('类型按 trim 后精确匹配「任职」', () => {
    expect(eventBackdateConfirm({ ...base, type: ' 任职 ' })).toBe(
      backdateConfirmMessage('2026-03-02')
    )
    // 只 trim 后全等,不做「包含」匹配
    expect(eventBackdateConfirm({ ...base, type: '任职助理' })).toBeNull()
  })

  it('任职类型但日期不早于最新 → null(直接保存)', () => {
    expect(
      eventBackdateConfirm({
        ...base,
        type: '任职',
        date: '2026-03-02'
      })
    ).toBeNull()
    expect(
      eventBackdateConfirm({
        ...base,
        type: '任职',
        date: '2026-03-03'
      })
    ).toBeNull()
  })

  it('编辑模式 → null(即使日期更早也不提示)', () => {
    expect(
      eventBackdateConfirm({
        isEditing: true,
        type: '任职',
        date: '2026-01-01',
        latestDate: '2026-03-02'
      })
    ).toBeNull()
  })

  it('没有最新任职事件(首条任职) → null', () => {
    expect(
      eventBackdateConfirm({
        isEditing: false,
        type: '任职',
        date: '2026-03-01',
        latestDate: undefined
      })
    ).toBeNull()
    expect(
      eventBackdateConfirm({
        isEditing: false,
        type: '任职',
        date: '2026-03-01',
        latestDate: ''
      })
    ).toBeNull()
  })
})
