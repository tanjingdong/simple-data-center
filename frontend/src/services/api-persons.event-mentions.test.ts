import { personResponseSchema } from '@/schemas/person-schema'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 纪要召回改为委托 api-social 的 searchEvents(分页接口),不再直接拼 PB filter。
const { fetchPersons, searchEvents } = vi.hoisted(() => ({
  fetchPersons: vi.fn(),
  searchEvents: vi.fn()
}))

// 按 id 回查人员改为读「全量人员缓存」,故 mock api-social 的全量拉取与事件搜索。
vi.mock('./api-social', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api-social')>()
  return { ...actual, fetchPersons, searchEvents }
})

import {
  emptyPersonFilters,
  personsByIdsQueryOptions,
  personsMentionedInEventsQueryOptions
} from './api-persons'
import type { PersonWithAccess } from './api-social'
import { socialKeys } from './api-social'

// PocketBase 15 位 id(人物/组织各一个,用于验证只取人物 token)
const P1 = 'abc123def456ghi'
const P2 = 'bbb222ccc333ddd'
const P3 = 'ccc333ddd444eee'
const O1 = 'zzz999yyy888xxx'

function event(id: string, summary: string) {
  return { id, happen_at: '2026-05-01 08:00:00.000Z', type: '', summary }
}

function page(items: ReturnType<typeof event>[], pageNo = 1, totalPages = 1) {
  return {
    items,
    page: pageNo,
    perPage: items.length,
    totalItems: items.length,
    totalPages
  }
}

function personRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    last_name: '张',
    first_name: '三',
    search_text: '张三',
    mobile: '',
    trust_level: 3,
    ...extra
  }
}

function parsePerson(id: string, extra: Record<string, unknown> = {}) {
  return personResponseSchema.parse(personRow(id, extra)) as PersonWithAccess
}

// queryOptions 的 queryFn 在测试里直接调用(不经过 QueryClient)
function run<T>(
  options: { queryFn?: unknown },
  client: QueryClient
): Promise<T> {
  return (options.queryFn as (context: { client: QueryClient }) => Promise<T>)({
    client
  })
}

// staleTime:Infinity 让 setQueryData 预热的全量缓存被视为新鲜
function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
}

describe('personsMentionedInEventsQueryOptions(事件纪要召回人物)', () => {
  beforeEach(() => {
    searchEvents.mockReset()
  })

  it('委托 searchEvents(keyword),从 summary 提取 p token id', async () => {
    searchEvents.mockResolvedValueOnce(
      page([event('evt000000000001', `与[[p:${P1}|张三]]谈合作`)])
    )

    const options = personsMentionedInEventsQueryOptions('合作')
    expect(options.enabled).toBe(true)
    expect(options.queryKey).toEqual(['persons', 'event-mentions', '合作'])

    const ids = await run<string[]>(options, makeClient())

    expect(ids).toEqual([P1])
    expect(searchEvents).toHaveBeenCalledTimes(1)
    expect(searchEvents).toHaveBeenNthCalledWith(1, '合作')
  })

  it('按 totalPages 翻完搜索页,只提取 p token 且跨页去重保序', async () => {
    searchEvents
      .mockResolvedValueOnce(
        page(
          [
            event(
              'evt000000000001',
              `与[[p:${P1}|张三]]在[[o:${O1}|龙餐馆]]吃饭`
            ),
            event(
              'evt000000000002',
              `[[o:${O1}|龙餐馆]]与[[p:${P2}|李四]]、[[p:${P1}|张三]]`
            )
          ],
          1,
          2
        )
      )
      .mockResolvedValueOnce(
        page([event('evt000000000003', `又与[[p:${P2}|李四]]吃饭`)], 2, 2)
      )

    const ids = await run<string[]>(
      personsMentionedInEventsQueryOptions('吃饭'),
      makeClient()
    )

    // 组织 id O1 一次都不应出现;P1 出现两次只保留首次
    expect(ids).toEqual([P1, P2])
    expect(ids).not.toContain(O1)
    expect(searchEvents).toHaveBeenCalledTimes(2)
    expect(searchEvents).toHaveBeenNthCalledWith(1, '吃饭')
    expect(searchEvents).toHaveBeenNthCalledWith(2, '吃饭', 2)
  })

  it('关键词为空(含纯空白)时不查询,enabled=false', async () => {
    const blank = personsMentionedInEventsQueryOptions('')
    const spaced = personsMentionedInEventsQueryOptions('   ')

    expect(blank.enabled).toBe(false)
    expect(spaced.enabled).toBe(false)
    await expect(run<string[]>(blank, makeClient())).resolves.toEqual([])
    await expect(run<string[]>(spaced, makeClient())).resolves.toEqual([])
    expect(searchEvents).not.toHaveBeenCalled()
  })

  it('关键词去首尾空白后再查询', async () => {
    searchEvents.mockResolvedValueOnce(page([]))

    await run<string[]>(
      personsMentionedInEventsQueryOptions(" it's 王 "),
      makeClient()
    )

    expect(searchEvents).toHaveBeenCalledTimes(1)
    expect(searchEvents).toHaveBeenCalledWith("it's 王")
  })
})

describe('personsByIdsQueryOptions(按 id 回查人员)', () => {
  beforeEach(() => {
    fetchPersons.mockReset()
  })

  it('从全量缓存里挑出 id 集合 ∩ 其余筛选条件,忽略检索词', async () => {
    const p1 = parsePerson(P1, { native_place: '湖南', trust_level: 4 })
    const p2 = parsePerson(P2, { native_place: '湖北', trust_level: 4 })
    const p3 = parsePerson(P3)
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [p1, p2, p3])
    fetchPersons.mockRejectedValue(new Error('不应重复拉取全量联系人'))

    const options = personsByIdsQueryOptions([P1, P2], {
      ...emptyPersonFilters,
      query: '张三',
      nativePlace: '湖南',
      trustLevel: '4'
    })

    const persons = await run<PersonWithAccess[]>(options, client)

    expect(persons.map((p) => p.id)).toEqual([P1])
    expect(fetchPersons).not.toHaveBeenCalled()
  })

  it('无其它筛选条件时只按 id 集合回查', async () => {
    const p1 = parsePerson(P1)
    const p2 = parsePerson(P2)
    const p3 = parsePerson(P3)
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [p1, p2, p3])

    const persons = await run<PersonWithAccess[]>(
      personsByIdsQueryOptions([P1, P2], emptyPersonFilters),
      client
    )

    expect(persons.map((p) => p.id)).toEqual([P1, P2])
  })

  it('ids 为空时不发请求:enabled=false 且 queryFn 返回空数组', async () => {
    const options = personsByIdsQueryOptions([], emptyPersonFilters)

    expect(options.enabled).toBe(false)
    await expect(run<unknown[]>(options, makeClient())).resolves.toEqual([])
    expect(fetchPersons).not.toHaveBeenCalled()
  })

  it('id 集合变化时 queryKey 变化(不会命中旧缓存)', () => {
    const a = personsByIdsQueryOptions([P1], emptyPersonFilters)
    const b = personsByIdsQueryOptions([P2], emptyPersonFilters)

    expect(a.queryKey).not.toEqual(b.queryKey)
  })
})
