import { beforeEach, describe, expect, it, vi } from 'vitest'
// Vite 的 ?raw 在构建/测试时直接读入源码文本,用于静态锁定「不再直接访问 PocketBase」。
import apiEventsSource from './api-events.ts?raw'

// 事件查询改为委托 api-social(分页接口 + 全量缓存模型),不再直接访问 PocketBase。
// 这里只验证 api-events 的查询编排:翻页、客户端过滤、查询键与 CRUD 委托。
const {
  createEventRecord,
  deleteEventRecord,
  fetchEmploymentEvents,
  fetchEventsByOrg,
  fetchEventsByPerson,
  searchEventsMock,
  updateEventRecord
} = vi.hoisted(() => ({
  createEventRecord: vi.fn(),
  deleteEventRecord: vi.fn(),
  fetchEmploymentEvents: vi.fn(),
  fetchEventsByOrg: vi.fn(),
  fetchEventsByPerson: vi.fn(),
  searchEventsMock: vi.fn(),
  updateEventRecord: vi.fn()
}))

vi.mock('./api-social', () => ({
  createEvent: createEventRecord,
  deleteEvent: deleteEventRecord,
  fetchEmploymentEvents,
  fetchEventsByOrg,
  fetchEventsByPerson,
  searchEvents: searchEventsMock,
  updateEvent: updateEventRecord
}))

import * as apiEvents from './api-events'
import {
  chronicleEventsQueryOptions,
  createEvent,
  deleteEvent,
  employmentEventsQueryOptions,
  eventsOfOrgQueryOptions,
  eventsOfPersonQueryOptions,
  orgPeopleEventsQueryOptions,
  updateEvent
} from './api-events'

const ID = 'abc123def456ghi'
const P1 = 'bbb222ccc333ddd'
const P2 = 'ccc333ddd444eee'

type EventRow = {
  id: string
  happen_at: string
  type: string
  summary: string
}

function event(id: string, summary: string): EventRow {
  return { id, happen_at: '2026-05-01', type: '', summary }
}

// 与 api-social 的 Paginated<EventWithAccess> 同形;测试不重复校验 schema。
function page(items: EventRow[], pageNo = 1, totalPages = 1) {
  return {
    items,
    page: pageNo,
    perPage: items.length,
    totalItems: items.length,
    totalPages
  }
}

// queryOptions 的 queryFn 在测试里直接调用(api-events 的 queryFn 不用 context)
function run<T>(options: { queryFn?: unknown }): Promise<T> {
  return (options.queryFn as () => Promise<T>)()
}

beforeEach(() => {
  createEventRecord.mockReset()
  deleteEventRecord.mockReset()
  fetchEmploymentEvents.mockReset()
  fetchEventsByOrg.mockReset()
  fetchEventsByPerson.mockReset()
  searchEventsMock.mockReset()
  updateEventRecord.mockReset()
})

describe('chronicleEventsQueryOptions(大事纪全量可见事件)', () => {
  it('查询键为 [chronicle, events] 且翻完所有页', async () => {
    searchEventsMock
      .mockResolvedValueOnce(page([event('evt000000000001', '第一条')], 1, 2))
      .mockResolvedValueOnce(page([event('evt000000000002', '第二条')], 2, 2))

    const options = chronicleEventsQueryOptions()
    expect(options.queryKey).toEqual(['chronicle', 'events'])

    const events = await run<EventRow[]>(options)
    expect(events.map((e) => e.id)).toEqual([
      'evt000000000001',
      'evt000000000002'
    ])
    expect(searchEventsMock).toHaveBeenNthCalledWith(1, '', 1)
    expect(searchEventsMock).toHaveBeenNthCalledWith(2, '', 2)
  })
})

describe('eventsOfPersonQueryOptions(按人反查事件)', () => {
  it('按 totalPages 逐页取回 fetchEventsByPerson 并拼接,保留既有查询键', async () => {
    fetchEventsByPerson
      .mockResolvedValueOnce(page([event('evt000000000001', '第一条')], 1, 3))
      .mockResolvedValueOnce(page([event('evt000000000002', '第二条')], 2, 3))
      .mockResolvedValueOnce(page([event('evt000000000003', '第三条')], 3, 3))

    const options = eventsOfPersonQueryOptions(ID)
    expect(options.queryKey).toEqual(['persons', ID, 'events'])

    const events = await run<EventRow[]>(options)

    expect(events.map((e) => e.id)).toEqual([
      'evt000000000001',
      'evt000000000002',
      'evt000000000003'
    ])
    expect(fetchEventsByPerson).toHaveBeenCalledTimes(3)
    expect(fetchEventsByPerson).toHaveBeenNthCalledWith(1, ID, undefined)
    expect(fetchEventsByPerson).toHaveBeenNthCalledWith(2, ID, 2)
    expect(fetchEventsByPerson).toHaveBeenNthCalledWith(3, ID, 3)
    // 人反查只走按人接口,不串到组织接口
    expect(fetchEventsByOrg).not.toHaveBeenCalled()
  })

  it('只有一页时只请求一次', async () => {
    fetchEventsByPerson.mockResolvedValueOnce(
      page([event('evt000000000001', '唯一一条')], 1, 1)
    )

    const events = await run<EventRow[]>(eventsOfPersonQueryOptions(ID))

    expect(events).toHaveLength(1)
    expect(fetchEventsByPerson).toHaveBeenCalledTimes(1)
  })

  it('id 为空时直接返回空,不发请求(空查询参数会被接口当成不过滤)', async () => {
    await expect(
      run<EventRow[]>(eventsOfPersonQueryOptions(''))
    ).resolves.toEqual([])
    expect(fetchEventsByPerson).not.toHaveBeenCalled()
  })
})

describe('eventsOfOrgQueryOptions(按组织反查事件)', () => {
  it('按 totalPages 逐页取回 fetchEventsByOrg 并拼接,保留既有查询键', async () => {
    fetchEventsByOrg
      .mockResolvedValueOnce(page([event('evt000000000001', '第一条')], 1, 2))
      .mockResolvedValueOnce(page([event('evt000000000002', '第二条')], 2, 2))

    const options = eventsOfOrgQueryOptions(ID)
    expect(options.queryKey).toEqual(['organizations', ID, 'events'])

    const events = await run<EventRow[]>(options)

    expect(events.map((e) => e.id)).toEqual([
      'evt000000000001',
      'evt000000000002'
    ])
    expect(fetchEventsByOrg).toHaveBeenCalledTimes(2)
    expect(fetchEventsByOrg).toHaveBeenNthCalledWith(1, ID, undefined)
    expect(fetchEventsByOrg).toHaveBeenNthCalledWith(2, ID, 2)
    expect(fetchEventsByPerson).not.toHaveBeenCalled()
  })
})

// 「组织相关人员」的字面语义 = 该组织的全部事件中提及了人物的事件(会议/送礼等也算),
// 不再下发 PB filter:组织事件先在客户端全量取回,再按 summary 是否含 `[[p:` 过滤。
describe('orgPeopleEventsQueryOptions(组织相关人员)', () => {
  it('翻完组织事件所有页,只保留 summary 含 [[p: 的事件', async () => {
    fetchEventsByOrg
      .mockResolvedValueOnce(
        page(
          [
            event('evt000000000001', `与[[p:${P1}|张三]]吃饭`),
            event('evt000000000002', '只有组织[[o:abc123def456ghi|龙餐馆]]')
          ],
          1,
          2
        )
      )
      .mockResolvedValueOnce(
        page([event('evt000000000003', `与[[p:${P2}|李四]]通话`)], 2, 2)
      )

    const options = orgPeopleEventsQueryOptions(ID)
    expect(options.queryKey).toEqual(['organizations', ID, 'people'])

    const events = await run<EventRow[]>(options)

    expect(events.map((e) => e.id)).toEqual([
      'evt000000000001',
      'evt000000000003'
    ])
    expect(fetchEventsByOrg).toHaveBeenCalledTimes(2)
    expect(fetchEventsByOrg).toHaveBeenNthCalledWith(1, ID, undefined)
    expect(fetchEventsByOrg).toHaveBeenNthCalledWith(2, ID, 2)
  })

  it('没有含人事件时返回空数组', async () => {
    fetchEventsByOrg.mockResolvedValueOnce(
      page([event('evt000000000002', '只有组织[[o:abc123def456ghi|龙餐馆]]')])
    )

    await expect(
      run<EventRow[]>(orgPeopleEventsQueryOptions(ID))
    ).resolves.toEqual([])
  })

  it('orgId 为空时直接返回空,不发请求', async () => {
    await expect(
      run<EventRow[]>(orgPeopleEventsQueryOptions(''))
    ).resolves.toEqual([])
    expect(fetchEventsByOrg).not.toHaveBeenCalled()
  })
})

describe('employmentEventsQueryOptions(共事派生事件)', () => {
  it('委托 fetchEmploymentEvents(全量翻页在 api-social 内),保留既有查询键', async () => {
    fetchEmploymentEvents.mockResolvedValueOnce([
      event('evt000000000001', `任[[p:${P1}|张三]][[o:${ID}|龙餐馆]]`)
    ])

    const options = employmentEventsQueryOptions()
    expect(options.queryKey).toEqual(['persons', 'employment-events'])
    expect(options.staleTime).toBe(5 * 60 * 1000)

    const events = await run<EventRow[]>(options)

    expect(events.map((e) => e.id)).toEqual(['evt000000000001'])
    expect(fetchEmploymentEvents).toHaveBeenCalledTimes(1)
    expect(fetchEventsByPerson).not.toHaveBeenCalled()
    expect(fetchEventsByOrg).not.toHaveBeenCalled()
  })
})

describe('事件 CRUD 委托 api-social', () => {
  it('createEvent 原样传参并等待写入', async () => {
    createEventRecord.mockResolvedValueOnce(undefined)
    const data = {
      happen_at: '2026-05-01',
      summary: `与[[p:${P1}|张三]]吃饭`,
      visibility: 'private' as const,
      importance: 2,
      tags: []
    }

    await createEvent(data)

    expect(createEventRecord).toHaveBeenCalledTimes(1)
    expect(createEventRecord).toHaveBeenCalledWith(data)
  })

  it('updateEvent 原样传 id 与字段', async () => {
    updateEventRecord.mockResolvedValueOnce(undefined)
    const data = {
      happen_at: '2026-05-02',
      summary: `与[[p:${P1}|张三]]通话`,
      visibility: 'private' as const,
      importance: 2,
      tags: []
    }

    await updateEvent('evt000000000001', data)

    expect(updateEventRecord).toHaveBeenCalledTimes(1)
    expect(updateEventRecord).toHaveBeenCalledWith('evt000000000001', data)
  })

  it('deleteEvent 原样传 id', async () => {
    deleteEventRecord.mockResolvedValueOnce(undefined)

    await deleteEvent('evt000000000001')

    expect(deleteEventRecord).toHaveBeenCalledTimes(1)
    expect(deleteEventRecord).toHaveBeenCalledWith('evt000000000001')
  })
})

describe('api-events 不再直接访问 PocketBase', () => {
  it('源码中不含 pb.collection 调用与 pocketbase 模块导入', () => {
    // 用正则而非字面量:全仓库验收要求 frontend/src 里不存在对 social 三个集合的
    // 直连调用,测试自身也不该把这些直连字面量写回来。
    expect(apiEventsSource).not.toMatch(/pb\s*\.\s*collection\s*\(/)
    expect(apiEventsSource).not.toContain("from './pocketbase'")
  })

  it('不再导出 PB filter 辅助函数', () => {
    expect(apiEvents).not.toHaveProperty('buildOrgPeopleFilter')
  })
})
