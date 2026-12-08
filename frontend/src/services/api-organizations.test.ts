import { queryClient } from '@/lib/query-client'
import {
  organizationFormSchema,
  organizationResponseSchema
} from '@/schemas/organization-schema'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// mock api-social 的组织读写:本文件只验证 api-organizations 的客户端筛选/缓存编排。
const {
  fetchOrganizations,
  fetchOrganization,
  createOrganizationRecord,
  updateOrganizationRecord,
  deleteOrganizationRecord
} = vi.hoisted(() => ({
  fetchOrganizations: vi.fn(),
  fetchOrganization: vi.fn(),
  createOrganizationRecord: vi.fn(),
  updateOrganizationRecord: vi.fn(),
  deleteOrganizationRecord: vi.fn()
}))

vi.mock('./api-social', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api-social')>()
  return {
    ...actual,
    fetchOrganizations,
    fetchOrganization,
    createOrganization: createOrganizationRecord,
    updateOrganization: updateOrganizationRecord,
    deleteOrganization: deleteOrganizationRecord
  }
})

import {
  createOrganization,
  createOrganizationMinimal,
  deleteOrganization,
  emptyOrganizationFilters,
  matchesOrganizationFilters,
  organizationDetailQueryOptions,
  organizationsQueryOptions,
  updateOrganization
} from './api-organizations'
import type { OrganizationWithAccess } from './api-social'
import { socialKeys } from './api-social'

const DAY_MS = 24 * 60 * 60 * 1000

let seq = 0

function nextId(): string {
  seq += 1
  return `orgs${String(seq).padStart(11, '0')}`
}

// 线上 `updated` 是 PocketBase 线格式(空格分隔)
function pbTime(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS).toISOString().replace('T', ' ')
}

function makeOrg(
  overrides: Record<string, unknown> = {}
): OrganizationWithAccess {
  return organizationResponseSchema.parse({
    id: nextId(),
    name: '甲公司',
    type: '企业',
    ...overrides
  })
}

function runQuery<T>(
  options: { queryFn?: unknown },
  client: QueryClient
): Promise<T> {
  const queryFn = options.queryFn as (context: {
    client: QueryClient
  }) => Promise<T>
  return queryFn({ client })
}

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
}

beforeEach(() => {
  fetchOrganizations.mockReset()
  fetchOrganization.mockReset()
  createOrganizationRecord.mockReset()
  updateOrganizationRecord.mockReset()
  deleteOrganizationRecord.mockReset()
  // 写操作会失效全局单例里的全量缓存,逐用例清空避免互相污染
  queryClient.clear()
})

describe('matchesOrganizationFilters', () => {
  it('空过滤条件匹配任何组织', () => {
    expect(
      matchesOrganizationFilters(makeOrg(), emptyOrganizationFilters)
    ).toBe(true)
  })

  it('查询词按名称与类型做大小写不敏感的子串匹配', () => {
    const org = makeOrg({ name: 'Acme Corp', type: '企业' })

    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: 'acme'
      })
    ).toBe(true)
    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: '  Corp '
      })
    ).toBe(true)
    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: '企业'
      })
    ).toBe(true)
    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: '乙公司'
      })
    ).toBe(false)
  })

  it('类型按等值匹配', () => {
    const org = makeOrg({ type: '政府机关' })

    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        type: '政府机关'
      })
    ).toBe(true)
    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        type: '企业'
      })
    ).toBe(false)
  })

  it('查询词与类型必须同时满足', () => {
    const org = makeOrg({ name: '市财政局', type: '政府机关' })

    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: '财政',
        type: '政府机关'
      })
    ).toBe(true)
    expect(
      matchesOrganizationFilters(org, {
        ...emptyOrganizationFilters,
        query: '财政',
        type: '企业'
      })
    ).toBe(false)
  })
})

describe('organizationsQueryOptions', () => {
  it('从全量缓存读取并只返回命中筛选条件的组织,同时写入 social 缓存', async () => {
    const company = makeOrg({ name: '甲公司掉', type: '企业' })
    const gov = makeOrg({ name: '市财政局', type: '政府机关' })
    fetchOrganizations.mockResolvedValue([company, gov])
    const client = makeClient()

    const data = await runQuery<OrganizationWithAccess[]>(
      organizationsQueryOptions({ query: '财政', type: '' }),
      client
    )

    expect(fetchOrganizations).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(socialKeys.organizations)).toHaveLength(2)
    expect(data.map((org) => org.id)).toEqual([gov.id])
  })

  it('命中全量缓存时不再请求 fetchOrganizations', async () => {
    const org = makeOrg()
    const client = makeClient()
    client.setQueryData(socialKeys.organizations, [org])
    fetchOrganizations.mockRejectedValue(new Error('不应重复拉取全量组织'))

    const data = await runQuery<OrganizationWithAccess[]>(
      organizationsQueryOptions(emptyOrganizationFilters),
      client
    )

    expect(fetchOrganizations).not.toHaveBeenCalled()
    expect(data.map((item) => item.id)).toEqual([org.id])
  })

  it('始终按 updated 倒序(与旧列表的 sort=-updated 一致)', async () => {
    const old = makeOrg({ updated: pbTime(30) })
    const fresh = makeOrg({ updated: pbTime(1) })
    const client = makeClient()
    client.setQueryData(socialKeys.organizations, [old, fresh])

    const data = await runQuery<OrganizationWithAccess[]>(
      organizationsQueryOptions(emptyOrganizationFilters),
      client
    )

    expect(data.map((org) => org.id)).toEqual([fresh.id, old.id])
  })

  it('查询键保留 ["organizations", "list", ...] 前缀', () => {
    const options = organizationsQueryOptions(emptyOrganizationFilters)

    expect(options.queryKey.slice(0, 2)).toEqual(['organizations', 'list'])
  })

  it('updated 缺失或非法的组织排在最后', async () => {
    const old = makeOrg({ updated: pbTime(30) })
    const invalid = makeOrg({ updated: 'not-a-date' })
    const missing = makeOrg({ updated: '' })
    const fresh = makeOrg({ updated: pbTime(1) })
    const client = makeClient()
    client.setQueryData(socialKeys.organizations, [
      invalid,
      old,
      missing,
      fresh
    ])

    const data = await runQuery<OrganizationWithAccess[]>(
      organizationsQueryOptions(emptyOrganizationFilters),
      client
    )

    expect(data.map((org) => org.id)).toEqual([
      fresh.id,
      old.id,
      invalid.id,
      missing.id
    ])
  })
})

describe('organizationDetailQueryOptions', () => {
  it('按 id 走 api-social 的详情读取,查询键保持 ["organizations", "detail", id]', async () => {
    const org = makeOrg()
    fetchOrganization.mockResolvedValue(org)

    const options = organizationDetailQueryOptions(org.id)

    expect(options.queryKey).toEqual(['organizations', 'detail', org.id])
    await expect(runQuery(options, makeClient())).resolves.toBe(org)
    expect(fetchOrganization).toHaveBeenCalledWith(org.id)
  })
})

describe('CRUD 委托 api-social', () => {
  const form = organizationFormSchema.parse({ name: '甲公司' })

  it('createOrganization 透传表单字段', async () => {
    const created = makeOrg(form)
    createOrganizationRecord.mockResolvedValue(created)

    await expect(createOrganization(form)).resolves.toBe(created)
    expect(createOrganizationRecord).toHaveBeenCalledWith(form)
  })

  it('updateOrganization 透传 id 与表单字段', async () => {
    const updated = makeOrg(form)
    updateOrganizationRecord.mockResolvedValue(updated)

    await expect(updateOrganization('orgs00000000001', form)).resolves.toBe(
      updated
    )
    expect(updateOrganizationRecord).toHaveBeenCalledWith(
      'orgs00000000001',
      form
    )
  })

  it('deleteOrganization 透传 id', async () => {
    deleteOrganizationRecord.mockResolvedValue(undefined)

    await deleteOrganization('orgs00000000001')

    expect(deleteOrganizationRecord).toHaveBeenCalledWith('orgs00000000001')
  })

  it('createOrganizationMinimal 提交名称、默认资源评级与私有可见性', async () => {
    const created = makeOrg({ name: '甲公司' })
    createOrganizationRecord.mockResolvedValue(created)

    await expect(
      createOrganizationMinimal({ name: '甲公司' })
    ).resolves.toEqual({ id: created.id, label: '甲公司' })
    expect(createOrganizationRecord).toHaveBeenCalledWith({
      name: '甲公司',
      importance_level: 3,
      visibility: 'private'
    })
  })
})

// 回归(R11):ensureQueryData 只在「无数据」时拉取,缓存被 invalidateQueries 标记失效后
// 仍返回旧快照;列表查询改用 fetchQuery 后必须重新拉全量。否则新建/编辑后列表一直是旧数据。
describe('写操作失效全量缓存', () => {
  const form = organizationFormSchema.parse({ name: '甲公司' })

  it('createOrganization 后,列表查询重新拉取全量组织', async () => {
    const cached = makeOrg({ name: '旧组织' })
    fetchOrganizations.mockResolvedValue([cached])
    const options = organizationsQueryOptions(emptyOrganizationFilters)

    const before = await runQuery<OrganizationWithAccess[]>(
      options,
      queryClient
    )
    expect(before.map((org) => org.id)).toEqual([cached.id])
    expect(fetchOrganizations).toHaveBeenCalledTimes(1)

    createOrganizationRecord.mockResolvedValue(makeOrg())
    await createOrganization(form)

    const after = await runQuery<OrganizationWithAccess[]>(options, queryClient)
    expect(fetchOrganizations).toHaveBeenCalledTimes(2)
    expect(after.map((org) => org.id)).toEqual([cached.id])
  })

  it('createOrganizationMinimal / updateOrganization / deleteOrganization 同样触发重新拉取', async () => {
    fetchOrganizations.mockResolvedValue([makeOrg()])
    const options = organizationsQueryOptions(emptyOrganizationFilters)
    await runQuery(options, queryClient)
    expect(fetchOrganizations).toHaveBeenCalledTimes(1)

    createOrganizationRecord.mockResolvedValue(makeOrg())
    await createOrganizationMinimal({ name: '甲公司' })
    await runQuery(options, queryClient)
    expect(fetchOrganizations).toHaveBeenCalledTimes(2)

    updateOrganizationRecord.mockResolvedValue(makeOrg())
    await updateOrganization('orgs00000000001', form)
    await runQuery(options, queryClient)
    expect(fetchOrganizations).toHaveBeenCalledTimes(3)

    deleteOrganizationRecord.mockResolvedValue(undefined)
    await deleteOrganization('orgs00000000001')
    await runQuery(options, queryClient)
    expect(fetchOrganizations).toHaveBeenCalledTimes(4)
  })
})
