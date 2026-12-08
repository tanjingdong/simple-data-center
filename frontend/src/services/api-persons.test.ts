import type { TagPool } from '@/lib/person-tags'
import { queryClient } from '@/lib/query-client'
import { personFormSchema, personResponseSchema } from '@/schemas/person-schema'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// mock api-social 的数据读取与写入:本文件只验证 api-persons 的客户端筛选/缓存编排,
// 不重复验证 api-social 自己的请求形态(见 api-social.test.ts)。
const {
  fetchPersons,
  fetchPerson,
  createPersonRecord,
  updatePersonRecord,
  deletePersonRecord
} = vi.hoisted(() => ({
  fetchPersons: vi.fn(),
  fetchPerson: vi.fn(),
  createPersonRecord: vi.fn(),
  updatePersonRecord: vi.fn(),
  deletePersonRecord: vi.fn()
}))

vi.mock('./api-social', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api-social')>()
  return {
    ...actual,
    fetchPersons,
    fetchPerson,
    createPerson: createPersonRecord,
    updatePerson: updatePersonRecord,
    deletePerson: deletePersonRecord
  }
})

import {
  createPerson,
  createPersonMinimal,
  deletePerson,
  duplicatePersonCandidatesQueryOptions,
  emptyPersonFilters,
  hasDuplicateCriteria,
  matchesDuplicatePerson,
  matchesPersonFilters,
  oneMonthAgoIso,
  personDetailQueryOptions,
  personTagPoolQueryOptions,
  personsQueryOptions,
  updatePerson
} from './api-persons'
import type { PersonWithAccess } from './api-social'
import { socialKeys } from './api-social'

const DAY_MS = 24 * 60 * 60 * 1000

let seq = 0

// 15 位小写字母数字 id(与 PocketBase id 约束一致)
function nextId(prefix = 'pers'): string {
  seq += 1
  return `${prefix}${String(seq).padStart(15 - prefix.length, '0')}`
}

// 线上 `updated` 是 PocketBase 线格式(空格分隔),不是 ISO 的 'T'
function pbTime(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS).toISOString().replace('T', ' ')
}

function makePerson(overrides: Record<string, unknown> = {}): PersonWithAccess {
  return personResponseSchema.parse({
    id: nextId(),
    last_name: '张',
    first_name: '三',
    search_text: '张三',
    ...overrides
  })
}

// 让 queryFn 上下文只需要 client:测试直接调用 queryFn,不经过 QueryClient 的调度。
function runQuery<T>(
  options: { queryFn?: unknown },
  client: QueryClient
): Promise<T> {
  const queryFn = options.queryFn as (context: {
    client: QueryClient
  }) => Promise<T>
  return queryFn({ client })
}

// staleTime:Infinity 让 setQueryData 预热的全量缓存被视为新鲜,
// 用来验证「命中缓存时不再请求 fetchPersons」。
function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
}

beforeEach(() => {
  fetchPersons.mockReset()
  fetchPerson.mockReset()
  createPersonRecord.mockReset()
  updatePersonRecord.mockReset()
  deletePersonRecord.mockReset()
  // 写操作会失效全局单例里的全量缓存,逐用例清空避免互相污染
  queryClient.clear()
})

describe('matchesPersonFilters', () => {
  it('空过滤条件匹配任何人', () => {
    expect(matchesPersonFilters(makePerson(), emptyPersonFilters)).toBe(true)
  })

  it('查询词按聚合检索列做大小写不敏感的子串匹配', () => {
    const person = makePerson({ search_text: 'Alice Zhang' })

    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, query: 'alice' })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, query: '  Zhang ' })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, query: '王五' })
    ).toBe(false)
  })

  it('查询词也命中手机号(旧 filter 的 mobile~ 分支)', () => {
    const person = makePerson({ search_text: '', mobile: '13900001234' })

    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, query: '0000123' })
    ).toBe(true)
  })

  it('人脉标签 / 社会标签 / 籍贯 / 毕业学校各自做子串匹配', () => {
    const person = makePerson({
      person_tags: '同事,客户',
      social_tags: '校友',
      native_place: '湖南长沙',
      graduate_school: '中南大学'
    })

    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        personTags: '客户'
      })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        socialTags: '校友'
      })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        nativePlace: '长沙'
      })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        graduateSchool: '中南'
      })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        graduateSchool: '北大'
      })
    ).toBe(false)
  })

  it('信任评级按等值匹配(字符串与数字归一)', () => {
    const person = makePerson({ trust_level: 4 })

    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, trustLevel: '4' })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, { ...emptyPersonFilters, trustLevel: '3' })
    ).toBe(false)
  })

  it('多个条件必须同时满足', () => {
    const person = makePerson({
      search_text: '张三',
      native_place: '湖南',
      trust_level: 4
    })

    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        query: '张',
        nativePlace: '湖南',
        trustLevel: '4'
      })
    ).toBe(true)
    expect(
      matchesPersonFilters(person, {
        ...emptyPersonFilters,
        query: '张',
        nativePlace: '湖北'
      })
    ).toBe(false)
  })
})

describe('oneMonthAgoIso', () => {
  it('返回 30 天前(非闰年 3 月 15 日 → 2 月 13 日)', () => {
    const now = new Date('2026-03-15T12:00:00.000Z')
    expect(oneMonthAgoIso(now)).toBe('2026-02-13T12:00:00.000Z')
  })
})

describe('personsQueryOptions(viewMode = all)', () => {
  it('从全量缓存读取并只返回命中筛选条件的人,同时把全量写入 social 缓存', async () => {
    const zhang = makePerson({ search_text: '张三' })
    const li = makePerson({
      last_name: '李',
      first_name: '四',
      search_text: '李四'
    })
    fetchPersons.mockResolvedValue([zhang, li])
    const client = makeClient()

    const data = await runQuery<PersonWithAccess[]>(
      personsQueryOptions({ ...emptyPersonFilters, query: '李' }),
      client
    )

    expect(fetchPersons).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(socialKeys.persons)).toHaveLength(2)
    expect(data.map((p) => p.id)).toEqual([li.id])
  })

  it('命中全量缓存时不再请求 fetchPersons', async () => {
    const zhang = makePerson()
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [zhang])
    fetchPersons.mockRejectedValue(new Error('不应重复拉取全量联系人'))

    const data = await runQuery<PersonWithAccess[]>(
      personsQueryOptions(emptyPersonFilters),
      client
    )

    expect(fetchPersons).not.toHaveBeenCalled()
    expect(data.map((p) => p.id)).toEqual([zhang.id])
  })

  it('all 视图保持缓存顺序,不额外按 updated 重排', async () => {
    const old = makePerson({ updated: pbTime(90) })
    const fresh = makePerson({ updated: pbTime(1) })
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [old, fresh])

    const data = await runQuery<PersonWithAccess[]>(
      personsQueryOptions(emptyPersonFilters),
      client
    )

    expect(data.map((p) => p.id)).toEqual([old.id, fresh.id])
  })

  it('查询键保留 ["persons", "list", ...] 前缀,既有失效逻辑仍然有效', () => {
    const options = personsQueryOptions(emptyPersonFilters, 'all')

    expect(options.queryKey.slice(0, 2)).toEqual(['persons', 'list'])
  })
})

describe('personsQueryOptions(viewMode = recent)', () => {
  it('只保留 30 天内更新过的人,并按 updated 倒序', async () => {
    const yesterday = makePerson({ updated: pbTime(1) })
    const tenDaysAgo = makePerson({ updated: pbTime(10) })
    const twoMonthsAgo = makePerson({ updated: pbTime(60) })
    const noUpdated = makePerson({ updated: '' })
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [
      tenDaysAgo,
      twoMonthsAgo,
      yesterday,
      noUpdated
    ])

    const data = await runQuery<PersonWithAccess[]>(
      personsQueryOptions(emptyPersonFilters, 'recent'),
      client
    )

    expect(data.map((p) => p.id)).toEqual([yesterday.id, tenDaysAgo.id])
  })

  it('recent 视图仍先套用筛选条件', async () => {
    const match = makePerson({ search_text: '李四', updated: pbTime(2) })
    const other = makePerson({ search_text: '王五', updated: pbTime(1) })
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [match, other])

    const data = await runQuery<PersonWithAccess[]>(
      personsQueryOptions({ ...emptyPersonFilters, query: '李' }, 'recent'),
      client
    )

    expect(data.map((p) => p.id)).toEqual([match.id])
  })
})

describe('personTagPoolQueryOptions', () => {
  it('取最近更新的 10 人聚合标签,更早的人不参与', async () => {
    const people = Array.from({ length: 12 }, (_, index) =>
      makePerson({
        updated: pbTime(index),
        person_tags: `tag${index}`,
        social_tags: index % 2 === 0 ? '常见' : ''
      })
    )
    const client = makeClient()
    client.setQueryData(socialKeys.persons, people)

    const pool = await runQuery<TagPool>(personTagPoolQueryOptions(), client)

    expect(pool.person).toHaveLength(10)
    expect(pool.person.map((entry) => entry.tag).sort()).toEqual(
      [
        'tag0',
        'tag1',
        'tag2',
        'tag3',
        'tag4',
        'tag5',
        'tag6',
        'tag7',
        'tag8',
        'tag9'
      ].sort()
    )
    expect(pool.person.some((entry) => entry.tag === 'tag10')).toBe(false)
    expect(pool.person.some((entry) => entry.tag === 'tag11')).toBe(false)
  })

  it('updated 缺失或非法的人排在最后,不会挤进最近 10 人', async () => {
    const people = [
      ...Array.from({ length: 10 }, (_, index) =>
        makePerson({ updated: pbTime(index + 1), person_tags: `tag${index}` })
      ),
      makePerson({ updated: '', person_tags: '无更新时间' }),
      makePerson({ updated: 'not-a-date', person_tags: '非法时间' })
    ]
    const client = makeClient()
    client.setQueryData(socialKeys.persons, people)

    const pool = await runQuery<TagPool>(personTagPoolQueryOptions(), client)

    expect(pool.person).toHaveLength(10)
    expect(
      pool.person.some(
        (entry) => entry.tag === '无更新时间' || entry.tag === '非法时间'
      )
    ).toBe(false)
  })
})

describe('personDetailQueryOptions', () => {
  it('按 id 走 api-social 的详情读取,查询键保持 ["persons", "detail", id]', async () => {
    const person = makePerson()
    fetchPerson.mockResolvedValue(person)

    const options = personDetailQueryOptions(person.id)

    expect(options.queryKey).toEqual(['persons', 'detail', person.id])
    await expect(runQuery(options, makeClient())).resolves.toBe(person)
    expect(fetchPerson).toHaveBeenCalledWith(person.id)
  })
})

describe('CRUD 委托 api-social', () => {
  const form = personFormSchema.parse({ last_name: '李', first_name: '明' })

  it('createPerson 透传表单字段', async () => {
    const created = makePerson(form)
    createPersonRecord.mockResolvedValue(created)

    await expect(createPerson(form)).resolves.toBe(created)
    expect(createPersonRecord).toHaveBeenCalledWith(form)
  })

  it('updatePerson 透传 id 与表单字段', async () => {
    const updated = makePerson(form)
    updatePersonRecord.mockResolvedValue(updated)

    await expect(updatePerson('pers00000000001', form)).resolves.toBe(updated)
    expect(updatePersonRecord).toHaveBeenCalledWith('pers00000000001', form)
  })

  it('deletePerson 透传 id', async () => {
    deletePersonRecord.mockResolvedValue(undefined)

    await deletePerson('pers00000000001')

    expect(deletePersonRecord).toHaveBeenCalledWith('pers00000000001')
  })

  it('createPersonMinimal 提交姓/名、默认信任评级与私有可见性', async () => {
    const created = makePerson({ last_name: '欧阳', first_name: '锋' })
    createPersonRecord.mockResolvedValue(created)

    await expect(
      createPersonMinimal({ last_name: '欧阳', first_name: '锋' })
    ).resolves.toEqual({ id: created.id, label: '欧阳锋' })
    expect(createPersonRecord).toHaveBeenCalledWith({
      last_name: '欧阳',
      first_name: '锋',
      trust_level: 3,
      visibility: 'private'
    })
  })
})

// 回归(R11):ensureQueryData 只在「无数据」时拉取,缓存被 invalidateQueries 标记失效后
// 仍返回旧快照;列表查询改用 fetchQuery 后必须重新拉全量。否则新建/编辑后列表一直是旧数据。
describe('写操作失效全量缓存', () => {
  const form = personFormSchema.parse({ last_name: '李', first_name: '明' })

  it('createPerson 后,列表查询重新拉取全量人员', async () => {
    const cached = makePerson({ last_name: '旧', first_name: '人' })
    fetchPersons.mockResolvedValue([cached])
    const options = personsQueryOptions(emptyPersonFilters)

    const before = await runQuery<PersonWithAccess[]>(options, queryClient)
    expect(before.map((person) => person.id)).toEqual([cached.id])
    expect(fetchPersons).toHaveBeenCalledTimes(1)

    createPersonRecord.mockResolvedValue(makePerson())
    await createPerson(form)

    const after = await runQuery<PersonWithAccess[]>(options, queryClient)
    expect(fetchPersons).toHaveBeenCalledTimes(2)
    expect(after.map((person) => person.id)).toEqual([cached.id])
  })

  it('createPersonMinimal / updatePerson / deletePerson 同样触发重新拉取', async () => {
    fetchPersons.mockResolvedValue([makePerson()])
    const options = personsQueryOptions(emptyPersonFilters)
    await runQuery(options, queryClient)
    expect(fetchPersons).toHaveBeenCalledTimes(1)

    createPersonRecord.mockResolvedValue(makePerson())
    await createPersonMinimal({ last_name: '欧阳', first_name: '锋' })
    await runQuery(options, queryClient)
    expect(fetchPersons).toHaveBeenCalledTimes(2)

    updatePersonRecord.mockResolvedValue(makePerson())
    await updatePerson('pers00000000001', form)
    await runQuery(options, queryClient)
    expect(fetchPersons).toHaveBeenCalledTimes(3)

    deletePersonRecord.mockResolvedValue(undefined)
    await deletePerson('pers00000000001')
    await runQuery(options, queryClient)
    expect(fetchPersons).toHaveBeenCalledTimes(4)
  })
})

describe('duplicatePersonCandidatesQueryOptions', () => {
  const params = { lastName: '李', firstName: '文', mobile: '' }

  it('无有效条件时禁用查询', () => {
    const options = duplicatePersonCandidatesQueryOptions({
      lastName: ' ',
      firstName: '',
      mobile: ''
    })

    expect(options.enabled).toBe(false)
  })

  it('有有效条件时启用查询,短缓存', () => {
    const options = duplicatePersonCandidatesQueryOptions(params)

    expect(options.enabled).toBe(true)
    expect(options.staleTime).toBe(10 * 1000)
    expect(options.queryKey).toEqual(['persons', 'duplicates', params])
  })
})

describe('hasDuplicateCriteria', () => {
  it('姓、名、手机号全为空(含纯空白)时视为无检查条件', () => {
    expect(
      hasDuplicateCriteria({ lastName: '', firstName: '', mobile: '' })
    ).toBe(false)
    expect(
      hasDuplicateCriteria({ lastName: ' ', firstName: '', mobile: ' ' })
    ).toBe(false)
  })

  it('任一侧姓名或手机号非空即视为有检查条件', () => {
    expect(
      hasDuplicateCriteria({ lastName: '李', firstName: '', mobile: '' })
    ).toBe(true)
    expect(
      hasDuplicateCriteria({ lastName: '', firstName: '文', mobile: '' })
    ).toBe(true)
    expect(
      hasDuplicateCriteria({ lastName: '', firstName: '', mobile: '135' })
    ).toBe(true)
  })
})

describe('matchesDuplicatePerson', () => {
  it('录入边界不同但拼接相同视为重复', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '欧', first_name: '阳锋', mobile: '' },
        { fullName: '欧阳锋', mobile: '' }
      )
    ).toBe(true)
  })

  it('单填姓「李文」可命中库中「李」「文」', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '李', first_name: '文', mobile: '' },
        { fullName: '李文', mobile: '' }
      )
    ).toBe(true)
  })

  it('「名 空格 姓」形态相同也视为重复', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '文', first_name: '李', mobile: '' },
        { fullName: 'ZZZ', reversedName: '李 文', mobile: '' }
      )
    ).toBe(true)
  })

  it('拼接后不等的不算重复', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '李', first_name: '明明', mobile: '' },
        { fullName: '李明', mobile: '' }
      )
    ).toBe(false)
  })

  it('手机号完全相等即命中', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '康', first_name: '勇', mobile: '13500000000' },
        { fullName: '张三', mobile: '13500000000' }
      )
    ).toBe(true)
  })

  it('无姓名且无手机号时不命中', () => {
    expect(
      matchesDuplicatePerson(
        { last_name: '', first_name: '', mobile: '' },
        { fullName: '', mobile: '' }
      )
    ).toBe(false)
  })
})
