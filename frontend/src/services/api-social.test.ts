import { personFormSchema } from '@/schemas/person-schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// mock 共享 pb 单例:只保留 send,断言每个 REST 调用的路径、方法与请求体。
const { send, invalidateQueries } = vi.hoisted(() => ({
  send: vi.fn(),
  invalidateQueries: vi.fn()
}))

vi.mock('@/services/pocketbase', () => ({ pb: { send } }))
// 服务层写操作会通过全局 QueryClient 失效缓存;这里只断言失效键,不真正重取。
vi.mock('@/lib/query-client', () => ({
  queryClient: { invalidateQueries }
}))

import {
  commitMerge,
  createPerson,
  deletePerson,
  fetchEmploymentEvents,
  fetchEventsByOrg,
  fetchEventsByPerson,
  fetchMergePreview,
  fetchOrganizations,
  fetchPersons,
  searchEvents,
  updatePerson,
  type MergeInput
} from './api-social'

const PERSON_ID = 'person000000001'
const ORG_ID = 'orgs00000000001'
const EVENT_ID = 'evts00000000001'
const OWNER_ID = 'user00000000001'

// 服务端 /api/social 的完整记录形态:基础字段 + 权限/审计字段。
function personRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: PERSON_ID,
    last_name: '张',
    first_name: '三',
    owner: OWNER_ID,
    visibility: 'share',
    access: 'share',
    ownerName: '李四',
    updated: '2026-12-01 08:00:00.000Z',
    ...overrides
  }
}

function eventRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: EVENT_ID,
    happen_at: '2026-12-01 08:00:00.000Z',
    type: 'employment',
    summary: `任 [[p:${PERSON_ID}|张三]]`,
    owner: OWNER_ID,
    visibility: 'private',
    access: 'own',
    ownerName: '李四',
    updated: '2026-12-01 08:00:00.000Z',
    ...overrides
  }
}

function emptyPage(overrides: Record<string, unknown> = {}) {
  return {
    items: [],
    page: 1,
    perPage: 50,
    totalItems: 0,
    totalPages: 0,
    ...overrides
  }
}

beforeEach(() => {
  send.mockReset()
  invalidateQueries.mockReset()
})

describe('persons', () => {
  it('fetchPersons 以 GET 取列表并解析 items', async () => {
    send.mockResolvedValue({ items: [personRecord()] })

    const persons = await fetchPersons()

    expect(send).toHaveBeenCalledWith('/api/social/persons', { method: 'GET' })
    expect(persons).toHaveLength(1)
    expect(persons[0]).toMatchObject({
      id: PERSON_ID,
      owner: OWNER_ID,
      visibility: 'share',
      access: 'share',
      ownerName: '李四',
      updated: '2026-12-01 08:00:00.000Z'
    })
  })

  it('旧响应缺少权限字段时用 catch 默认值解析,不抛错', async () => {
    send.mockResolvedValue({
      items: [{ id: PERSON_ID, last_name: '张', first_name: '三' }]
    })

    const [legacy] = await fetchPersons()

    expect(legacy).toMatchObject({
      owner: '',
      visibility: 'private',
      access: 'share',
      ownerName: '',
      updated: ''
    })
  })

  it('createPerson 以 POST 透传表单请求体', async () => {
    const form = personFormSchema.parse({ last_name: '张', first_name: '三' })
    send.mockResolvedValue(personRecord({ visibility: 'private' }))

    await createPerson(form)

    expect(send).toHaveBeenCalledWith('/api/social/persons', {
      method: 'POST',
      body: form
    })
  })

  it('updatePerson 以 PATCH 更新指定记录', async () => {
    send.mockResolvedValue(personRecord({ first_name: '四' }))

    await updatePerson(PERSON_ID, { first_name: '四' })

    expect(send).toHaveBeenCalledWith(`/api/social/persons/${PERSON_ID}`, {
      method: 'PATCH',
      body: { first_name: '四' }
    })
  })

  it('deletePerson 以 DELETE 删除指定记录', async () => {
    send.mockResolvedValue(undefined)

    await deletePerson(PERSON_ID)

    expect(send).toHaveBeenCalledWith(`/api/social/persons/${PERSON_ID}`, {
      method: 'DELETE'
    })
  })
})

describe('organizations', () => {
  it('fetchOrganizations 以 GET 取列表并解析 items', async () => {
    send.mockResolvedValue({
      items: [{ id: ORG_ID, name: '甲公司' }]
    })

    const orgs = await fetchOrganizations()

    expect(send).toHaveBeenCalledWith('/api/social/organizations', {
      method: 'GET'
    })
    expect(orgs[0]).toMatchObject({
      name: '甲公司',
      visibility: 'private',
      access: 'share'
    })
  })
})

describe('events', () => {
  it('fetchEventsByPerson 以 person 查询参数 GET 事件列表', async () => {
    send.mockResolvedValue(emptyPage())

    await fetchEventsByPerson('p1')

    expect(send).toHaveBeenCalledWith(
      '/api/social/events?person=p1&perPage=200',
      { method: 'GET' }
    )
  })

  it('fetchEventsByPerson 指定页码时带上 page 参数', async () => {
    send.mockResolvedValue(
      emptyPage({ page: 2, totalItems: 51, totalPages: 2 })
    )

    const page = await fetchEventsByPerson('p1', 2)

    expect(send).toHaveBeenCalledWith(
      '/api/social/events?person=p1&page=2&perPage=200',
      { method: 'GET' }
    )
    expect(page).toMatchObject({ page: 2, totalItems: 51, totalPages: 2 })
  })

  it('fetchEmploymentEvents 以 type=employment 取任职事件并返回 items', async () => {
    send.mockResolvedValue(emptyPage({ items: [eventRecord()] }))

    const events = await fetchEmploymentEvents()

    expect(send).toHaveBeenCalledWith(
      '/api/social/events?type=employment&perPage=200',
      { method: 'GET' }
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      id: EVENT_ID,
      access: 'own',
      ownerName: '李四'
    })
  })

  it('fetchEmploymentEvents 按 totalPages 取回全部页并拼接 items', async () => {
    const secondEventId = 'evts00000000002'
    send.mockImplementation(async (path: string) => {
      if (path === '/api/social/events?type=employment&perPage=200') {
        return emptyPage({
          items: [eventRecord()],
          page: 1,
          perPage: 1,
          totalItems: 2,
          totalPages: 2
        })
      }
      if (path === '/api/social/events?type=employment&page=2&perPage=200') {
        return emptyPage({
          items: [eventRecord({ id: secondEventId })],
          page: 2,
          perPage: 1,
          totalItems: 2,
          totalPages: 2
        })
      }
      throw new Error(`unexpected path: ${path}`)
    })

    const events = await fetchEmploymentEvents()

    expect(events.map((event) => event.id)).toEqual([EVENT_ID, secondEventId])
    expect(send).toHaveBeenNthCalledWith(
      1,
      '/api/social/events?type=employment&perPage=200',
      { method: 'GET' }
    )
    expect(send).toHaveBeenNthCalledWith(
      2,
      '/api/social/events?type=employment&page=2&perPage=200',
      { method: 'GET' }
    )
  })

  it('fetchEventsByOrg 以 org 查询参数 GET 事件列表', async () => {
    send.mockResolvedValue(emptyPage())

    await fetchEventsByOrg('o1')

    expect(send).toHaveBeenCalledWith('/api/social/events?org=o1&perPage=200', {
      method: 'GET'
    })
  })

  it('searchEvents 以 q 查询参数 GET 搜索接口', async () => {
    send.mockResolvedValue(emptyPage())

    await searchEvents('abc')

    expect(send).toHaveBeenCalledWith(
      '/api/social/events/search?q=abc&perPage=200',
      { method: 'GET' }
    )
  })
})

describe('merge', () => {
  const input: MergeInput = {
    kind: 'persons',
    editingId: 'editing00000001',
    otherId: 'other0000000001',
    fields: { last_name: '李', first_name: '明' }
  }

  it('fetchMergePreview 以 POST 调用预览接口,透传请求体与响应', async () => {
    const preview = {
      kind: 'persons' as const,
      survivorId: 'editing00000001',
      survivorIsEditing: true,
      deletedId: 'other0000000001',
      survivorCreated: '2026-11-01T08:00:00Z',
      deletedCreated: '2026-11-02T08:00:00Z',
      survivorOwner: OWNER_ID,
      survivorOwnerName: '李四',
      survivorVisibility: 'private',
      fields: [
        {
          key: 'last_name',
          a: '李',
          b: '李',
          result: '李',
          rule: 'same' as const
        }
      ]
    }
    send.mockResolvedValue(preview)

    await expect(fetchMergePreview(input)).resolves.toEqual(preview)
    expect(send).toHaveBeenCalledWith('/api/social/merge/preview', {
      method: 'POST',
      body: input
    })
  })

  it('commitMerge 以 POST 调用合并接口,返回保留者 id', async () => {
    send.mockResolvedValue({ survivorId: 'editing00000001' })

    await expect(commitMerge(input)).resolves.toEqual({
      survivorId: 'editing00000001'
    })
    expect(send).toHaveBeenCalledWith('/api/social/merge', {
      method: 'POST',
      body: input
    })
  })

  it('commitMerge 成功后失效整个 social 缓存前缀', async () => {
    send.mockResolvedValue({ survivorId: 'editing00000001' })

    await commitMerge(input)

    // 失效的 queryKey 必须前缀覆盖 ['social','persons'] 与 ['social','organizations']
    // 两个全量缓存键(以及事件派生),否则合并后最多 60s 仍读到旧数据。
    const invalidatedKeys: readonly (readonly unknown[])[] =
      invalidateQueries.mock.calls.map(
        (call) => (call[0] as { queryKey?: readonly unknown[] })?.queryKey ?? []
      )
    const covers = (key: readonly unknown[]): boolean =>
      invalidatedKeys.some(
        (candidate) =>
          candidate.length <= key.length &&
          candidate.every((part, index) => part === key[index])
      )

    expect(invalidatedKeys.length).toBeGreaterThan(0)
    expect(covers(['social', 'persons'])).toBe(true)
    expect(covers(['social', 'organizations'])).toBe(true)
  })
})
