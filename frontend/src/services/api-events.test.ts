import { buildOrgFilter, buildPersonFilter } from '@/lib/event-tokens'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getFullList, getList } = vi.hoisted(() => ({
  getFullList: vi.fn(),
  getList: vi.fn()
}))

vi.mock('./pocketbase', () => ({
  pb: { collection: () => ({ getFullList, getList }) }
}))

import {
  buildOrgPeopleFilter,
  employmentEventsQueryOptions,
  orgPeopleEventsQueryOptions
} from './api-events'

const ID = 'abc123def456ghi'

// 每个用例从干净的 mock 计数开始:下面各用例都断言「只走了 getList 或只走了 getFullList」
beforeEach(() => {
  getFullList.mockClear()
  getList.mockClear()
})

describe('events 反查 filter', () => {
  it('人反查用 summary~ token 子串', () => {
    expect(buildPersonFilter(ID)).toBe(`summary~'[[p:${ID}|'`)
  })
  it('组织反查用 summary~ token 子串', () => {
    expect(buildOrgFilter(ID)).toBe(`summary~'[[o:${ID}|'`)
  })
})

// 「相关人员」的字面语义 = 全部提及该组织且含人物 token 的事件(会议/送礼等也算),
// 不再按类型收窄:类型只剩「任职」一种后,按类型过滤会漏掉人际往来事件。
describe('buildOrgPeopleFilter(组织相关人员)', () => {
  it('组织 token 子串 + 人物 token 子串,不收窄类型', () => {
    expect(buildOrgPeopleFilter('abc')).toBe(
      `summary~'[[o:abc|' && summary~'[[p:'`
    )
  })
  it('复用组织反查的 token 子串(与 buildOrgFilter 的组织半边一致)', () => {
    expect(buildOrgPeopleFilter(ID)).toBe(
      `${buildOrgFilter(ID)} && summary~'[[p:'`
    )
  })
  it('orgId 为空时返回永不匹配的合法 filter,不产生残缺 token 表达式', () => {
    expect(buildOrgPeopleFilter('')).toBe(`id=''`)
  })
})

describe('orgPeopleEventsQueryOptions(组织相关人员)', () => {
  it('键挂在 organizations/orgId/people 下,取该组织全部含人事件并倒序', async () => {
    getList.mockResolvedValue({
      items: [
        {
          id: 'aaaaaaaaaaaaaaa',
          happen_at: '2026-05-01 08:00:00.000Z',
          type: '碰面',
          summary:
            '与 [[p:abc123def456ghi|张三]] 在 [[o:abc123def456ghi|龙餐馆]] 吃饭'
        }
      ]
    })

    const options = orgPeopleEventsQueryOptions(ID)
    expect(options.queryKey).toEqual(['organizations', ID, 'people'])

    const queryFn = options.queryFn as unknown as () => Promise<unknown[]>
    const events = await queryFn()
    expect(events).toEqual([
      {
        id: 'aaaaaaaaaaaaaaa',
        happen_at: '2026-05-01',
        type: '碰面',
        summary:
          '与 [[p:abc123def456ghi|张三]] 在 [[o:abc123def456ghi|龙餐馆]] 吃饭'
      }
    ])

    expect(getList).toHaveBeenCalledTimes(1)
    expect(getList).toHaveBeenCalledWith(1, 100, {
      filter: `summary~'[[o:${ID}|' && summary~'[[p:'`,
      sort: '-happen_at'
    })
  })
})

// 单位/职务派生(buildPositionIndex)与共事块(buildColleagueGroups)共用这一份「全体任职事件」:
// 「取第一条 = 最新」是 buildPositionIndex 的既有契约(见 position-slots.test.ts),
// 因此必须锁住查询层的倒序与全量取数:若 sort 被改,概况会静默显示最旧单位。
// 同时要求 -created 兜底:同日多条只按 happen_at 排序时,先后取决于 SQLite 扫描顺序,
// 「当前单位/职务」会随刷新抖动。再加 -id 次级键,与迁移脚本 merge-positions.mjs 的
// `ORDER BY happen_at DESC, created DESC, id DESC` 同口径(--happen_at,-created,-id 逐级倒序),
// 避免「迁移写进了 A 条、前端却把 B 条当最新」。
// 共事块口径(见 person-peers.ts 的 buildColleagueGroups):入参必须是全体「任职」事件,
// 且本人任职事件要按时间倒序靠前才能让显示名取到最新名。锁住查询层的全量取数与倒序。
describe('employmentEventsQueryOptions(共事派生事件)', () => {
  it('用 getFullList 取全体任职事件,键挂在 persons 前缀下并倒序', async () => {
    getFullList.mockResolvedValue([
      {
        id: 'aaaaaaaaaaaaaaa',
        happen_at: '2026-05-01 08:00:00.000Z',
        type: '任职',
        summary: '任 [[p:abc123def456ghi|张三]][[o:abc123def456ghi|龙餐馆]]'
      }
    ])

    const options = employmentEventsQueryOptions()
    expect(options.queryKey).toEqual(['persons', 'employment-events'])

    const queryFn = options.queryFn as unknown as () => Promise<unknown[]>
    const events = await queryFn()
    expect(events).toEqual([
      {
        id: 'aaaaaaaaaaaaaaa',
        happen_at: '2026-05-01',
        type: '任职',
        summary: '任 [[p:abc123def456ghi|张三]][[o:abc123def456ghi|龙餐馆]]'
      }
    ])

    expect(getFullList).toHaveBeenCalledTimes(1)
    // 只取任职:单位/职务的并列位次与共事分组都由这一类型承载
    expect(getFullList).toHaveBeenCalledWith({
      filter: `type='任职'`,
      sort: '-happen_at,-created,-id'
    })
    expect(getList).not.toHaveBeenCalled()
  })
})
