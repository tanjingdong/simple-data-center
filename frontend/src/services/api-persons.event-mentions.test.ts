import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getFullList } = vi.hoisted(() => ({ getFullList: vi.fn() }))

vi.mock('./pocketbase', () => ({
  pb: { collection: () => ({ getFullList }) }
}))

import {
  emptyPersonFilters,
  personsByIdsQueryOptions,
  personsMentionedInEventsQueryOptions
} from './api-persons'

// PocketBase 15 位 id(人物/组织各一个,用于验证只取人物 token)
const P1 = 'abc123def456ghi'
const P2 = 'bbb222ccc333ddd'
const O1 = 'zzz999yyy888xxx'

function event(id: string, summary: string) {
  return { id, happen_at: '2026-05-01 08:00:00.000Z', type: '', summary }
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

// queryOptions 的 queryFn 在测试里直接调用(不经过 QueryClient)
function run<T>(options: { queryFn?: unknown }): Promise<T> {
  return (options.queryFn as () => Promise<T>)()
}

// 取记录到的 getFullList 参数
function filterOf(callIndex = 0): string {
  const arg = getFullList.mock.calls[callIndex]?.[0] as
    | { filter?: string }
    | undefined
  return arg?.filter ?? ''
}

describe('personsMentionedInEventsQueryOptions(事件纪要召回人物)', () => {
  beforeEach(() => {
    getFullList.mockReset()
  })

  it('用 summary~ 关键词过滤并以 getFullList 取全量', async () => {
    getFullList.mockResolvedValue([
      event('evt000000000001', `与[[p:${P1}|张三]]谈合作`)
    ])

    const options = personsMentionedInEventsQueryOptions('合作')
    expect(options.enabled).toBe(true)

    const ids = await run<string[]>(options)

    expect(ids).toEqual([P1])
    expect(getFullList).toHaveBeenCalledTimes(1)
    expect(getFullList).toHaveBeenCalledWith({ filter: "summary~'合作'" })
  })

  it('只提取 p token 的 id:同纪要中的组织 token 不混入,跨纪要去重保序', async () => {
    getFullList.mockResolvedValue([
      event('evt000000000001', `与[[p:${P1}|张三]]在[[o:${O1}|龙餐馆]]吃饭`),
      event(
        'evt000000000002',
        `[[o:${O1}|龙餐馆]]与[[p:${P2}|李四]]、[[p:${P1}|张三]]`
      ),
      event('evt000000000003', `又与[[p:${P2}|李四]]吃饭`)
    ])

    const ids = await run<string[]>(
      personsMentionedInEventsQueryOptions('吃饭')
    )

    // 组织 id O1 一次都不应出现;P1 出现两次只保留首次
    expect(ids).toEqual([P1, P2])
    expect(ids).not.toContain(O1)
  })

  it('关键词为空(含纯空白)时不查询,enabled=false', async () => {
    const blank = personsMentionedInEventsQueryOptions('')
    const spaced = personsMentionedInEventsQueryOptions('   ')

    expect(blank.enabled).toBe(false)
    expect(spaced.enabled).toBe(false)
    await expect(run<string[]>(blank)).resolves.toEqual([])
    await expect(run<string[]>(spaced)).resolves.toEqual([])
    expect(getFullList).not.toHaveBeenCalled()
  })

  it('关键词去首尾空白并转义单引号', async () => {
    getFullList.mockResolvedValue([])

    await run<string[]>(personsMentionedInEventsQueryOptions(" it's 王 "))

    expect(filterOf()).toBe("summary~'it\\'s 王'")
  })
})

describe('personsByIdsQueryOptions(按 id 回查人员)', () => {
  beforeEach(() => {
    getFullList.mockReset()
  })

  it('filter 包含 id 集合与其余筛选条件,且不含原 query 字符串', async () => {
    getFullList.mockResolvedValue([personRow(P1)])

    const options = personsByIdsQueryOptions([P1, P2], {
      ...emptyPersonFilters,
      query: '张三',
      nativePlace: '湖南',
      trustLevel: '4'
    })

    const persons = await run<{ id: string }[]>(options)

    expect(persons.map((p) => p.id)).toEqual([P1])
    expect(getFullList).toHaveBeenCalledTimes(1)
    expect(filterOf()).toBe(
      `(id='${P1}' || id='${P2}') && (native_place~'湖南') && (trust_level=4)`
    )
    // 检索词已由 persons 直查 + 事件召回承担,回查不得再按 search_text 过滤
    expect(filterOf()).not.toContain('张三')
    expect(filterOf()).not.toContain('search_text')
  })

  it('无其它筛选条件时只保留 id 集合(不出现多余 &&)', async () => {
    getFullList.mockResolvedValue([])

    await run<unknown[]>(personsByIdsQueryOptions([P1], emptyPersonFilters))

    expect(filterOf()).toBe(`(id='${P1}')`)
  })

  it('ids 为空时不发请求:enabled=false 且 queryFn 返回空数组', async () => {
    const options = personsByIdsQueryOptions([], emptyPersonFilters)

    expect(options.enabled).toBe(false)
    await expect(run<unknown[]>(options)).resolves.toEqual([])
    expect(getFullList).not.toHaveBeenCalled()
  })

  it('id 集合变化时 queryKey 变化(不会命中旧缓存)', () => {
    const a = personsByIdsQueryOptions([P1], emptyPersonFilters)
    const b = personsByIdsQueryOptions([P2], emptyPersonFilters)

    expect(a.queryKey).not.toEqual(b.queryKey)
  })
})
