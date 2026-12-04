import type { EventWithAccess } from '@/services/api-social'
import { describe, expect, it } from 'vitest'
import {
  countSummaryParts,
  emptyChronicleFilters,
  filterChronicleEvents,
  groupEventsByYear,
  importanceBreakdown,
  recentMonthKeys,
  sortChronicleEvents,
  tagOptionsOf,
  userOptionsOf
} from './chronicle-filters'

function ev(overrides: Partial<EventWithAccess> = {}): EventWithAccess {
  return {
    id: 'evt000000000001',
    happen_at: '2026-05-01',
    type: '',
    summary: '',
    importance: 3,
    tags: [],
    owner: 'u1',
    visibility: 'public',
    access: 'own',
    ownerName: '甲',
    updated_by: 'u1',
    updatedByName: '甲',
    updated: '2026-05-01 00:00:00.000Z',
    ...overrides
  }
}

const filters = (overrides = {}) => ({ ...emptyChronicleFilters, ...overrides })

describe('filterChronicleEvents', () => {
  it('关键词命中 summary/type/tags,但不命中人名', () => {
    const events = [
      ev({ id: 'a', summary: '年度考核' }),
      ev({ id: 'b', type: '党建活动' }),
      ev({ id: 'c', tags: ['表彰'] }),
      ev({ id: 'd', ownerName: '张三', summary: '无关' })
    ]
    expect(
      filterChronicleEvents(events, filters({ keyword: '考核' }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['a'])
    expect(
      filterChronicleEvents(events, filters({ keyword: '表彰' }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['c'])
    expect(
      filterChronicleEvents(events, filters({ keyword: '张三' }), 'u1')
    ).toHaveLength(0)
  })

  it('按起止日期(含端点)与重要等级多选过滤', () => {
    const events = [
      ev({ id: 'a', happen_at: '2025-01-01', importance: 5 }),
      ev({ id: 'b', happen_at: '2026-01-01', importance: 2 }),
      ev({ id: 'c', happen_at: '2026-02-01', importance: 4 }),
      ev({ id: 'd', happen_at: '2026-03-01', importance: 3 })
    ]
    expect(
      filterChronicleEvents(
        events,
        filters({ from: '2026-01-01', to: '2026-02-01' }),
        'u1'
      ).map((e) => e.id)
    ).toEqual(['b', 'c'])
    expect(
      filterChronicleEvents(events, filters({ from: '2026-02-01' }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['c', 'd'])
    expect(
      filterChronicleEvents(events, filters({ levels: [2, 4] }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['b', 'c'])
  })

  it('标签精确匹配(不做子串)', () => {
    const events = [
      ev({ id: 'a', tags: ['党建'] }),
      ev({ id: 'b', tags: ['党建活动'] })
    ]
    expect(
      filterChronicleEvents(events, filters({ tags: ['党建'] }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['a'])
  })

  it('owner 与 updated_by 分别过滤', () => {
    const events = [
      ev({ id: 'a', owner: 'u1', updated_by: 'u2', updatedByName: '乙' }),
      ev({ id: 'b', owner: 'u2', updated_by: 'u1' })
    ]
    expect(
      filterChronicleEvents(events, filters({ ownerId: 'u2' }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['b'])
    expect(
      filterChronicleEvents(events, filters({ updatedById: 'u2' }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['a'])
  })

  it('mine 只看当前用户记录的', () => {
    const events = [ev({ id: 'a', owner: 'u1' }), ev({ id: 'b', owner: 'u2' })]
    expect(
      filterChronicleEvents(events, filters({ mine: true }), 'u1').map(
        (e) => e.id
      )
    ).toEqual(['a'])
  })

  it('组合条件同时生效,无命中返回空数组', () => {
    const events = [
      ev({ id: 'a', happen_at: '2026-01-01', importance: 5, tags: ['表彰'] }),
      ev({ id: 'b', happen_at: '2026-01-01', importance: 2, tags: ['表彰'] })
    ]
    expect(
      filterChronicleEvents(
        events,
        filters({
          from: '2026-01-01',
          to: '2026-12-31',
          levels: [5],
          tags: ['表彰'],
          mine: true
        }),
        'u1'
      ).map((e) => e.id)
    ).toEqual(['a'])
    expect(
      filterChronicleEvents(events, filters({ keyword: '不存在' }), 'u1')
    ).toEqual([])
  })
})

describe('sortChronicleEvents', () => {
  it('倒序最新在前,正序最早在前,同日按 id 稳定', () => {
    const events = [
      ev({ id: 'b', happen_at: '2026-03-02' }),
      ev({ id: 'a', happen_at: '2026-03-01' }),
      ev({ id: 'c', happen_at: '2025-12-31' })
    ]
    expect(sortChronicleEvents(events, 'desc').map((e) => e.id)).toEqual([
      'b',
      'a',
      'c'
    ])
    expect(sortChronicleEvents(events, 'asc').map((e) => e.id)).toEqual([
      'c',
      'a',
      'b'
    ])
  })
})

describe('groupEventsByYear', () => {
  const events = [
    ev({ id: 'b', happen_at: '2026-03-02' }),
    ev({ id: 'a', happen_at: '2026-03-01' }),
    ev({ id: 'c', happen_at: '2025-12-31' }),
    ev({ id: 'd', happen_at: '2026-01-05' })
  ]

  it('年份跟随排序方向,组内日期跟随排序方向', () => {
    const desc = groupEventsByYear(events, 'desc')
    expect(desc.map((g) => g.label)).toEqual(['2026 年', '2025 年'])
    expect(desc[0].items.map((e) => e.id)).toEqual(['b', 'a', 'd'])

    const asc = groupEventsByYear(events, 'asc')
    expect(asc.map((g) => g.label)).toEqual(['2025 年', '2026 年'])
    expect(asc[1].items.map((e) => e.id)).toEqual(['d', 'a', 'b'])
  })
})

describe('importanceBreakdown / countSummaryParts', () => {
  it('按等级 5→1 统计,只保留非零项,标签去掉「事件」后缀', () => {
    const rows = importanceBreakdown([
      ev({ importance: 4 }),
      ev({ importance: 4 }),
      ev({ importance: 2 }),
      ev({ importance: 5 })
    ])
    expect(rows.map((r) => [r.value, r.count])).toEqual([
      [5, 1],
      [4, 2],
      [2, 1]
    ])
    expect(rows[0].label).toBe('重大历史性')
    expect(rows[1].label).toBe('档案级')
    expect(rows[0].textClass).toContain('text-red')
  })

  it('0/未知等级归为未定级', () => {
    const rows = importanceBreakdown([ev({ importance: 0 })])
    expect(rows).toHaveLength(1)
    expect(rows[0].label).toBe('未定级')
  })

  it('折叠摘要:总数 + 各级条数与文字色', () => {
    const summary = countSummaryParts([
      ev({ importance: 5 }),
      ev({ importance: 2 }),
      ev({ importance: 2 })
    ])
    expect(summary.total).toBe(3)
    expect(summary.items.map((item) => [item.label, item.count])).toEqual([
      ['重大历史性', 1],
      ['记录级', 2]
    ])
    for (const item of summary.items) {
      expect(item.textClass).toMatch(/^text-/)
    }
  })

  it('空集合只有总数', () => {
    const summary = countSummaryParts([])
    expect(summary).toEqual({ total: 0, items: [] })
  })
})

describe('recentMonthKeys', () => {
  it('取当前月与上一个月,跨年正确', () => {
    expect(recentMonthKeys(2, new Date(2026, 0, 15))).toEqual([
      '2026-01',
      '2025-12'
    ])
    expect(recentMonthKeys(2, new Date(2026, 2, 1))).toEqual([
      '2026-03',
      '2026-02'
    ])
  })

  it('只取 1 个月时返回当前月', () => {
    expect(recentMonthKeys(1, new Date(2026, 5, 30))).toEqual(['2026-06'])
  })
})

describe('筛选选项', () => {
  it('标签去重排序', () => {
    expect(
      tagOptionsOf([ev({ tags: ['党建', '表彰'] }), ev({ tags: ['党建'] })])
    ).toEqual(['表彰', '党建'])
  })

  it('用户选项分别按 owner / updated_by 去重', () => {
    const events = [
      ev({
        owner: 'u1',
        ownerName: '甲',
        updated_by: 'u2',
        updatedByName: '乙'
      }),
      ev({
        owner: 'u1',
        ownerName: '甲',
        updated_by: 'u2',
        updatedByName: '乙'
      })
    ]
    expect(userOptionsOf(events, 'owner')).toEqual([{ id: 'u1', name: '甲' }])
    expect(userOptionsOf(events, 'updatedBy')).toEqual([
      { id: 'u2', name: '乙' }
    ])
  })
})
