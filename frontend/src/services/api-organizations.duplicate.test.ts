import { organizationResponseSchema } from '@/schemas/organization-schema'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 疑似重复组织改为在「全量组织缓存」上做客户端判定:mock fetchOrganizations,
// 断言不再下发 PocketBase filter,精确判定与排除自身都在本地完成。
const { fetchOrganizations } = vi.hoisted(() => ({
  fetchOrganizations: vi.fn()
}))

vi.mock('./api-social', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api-social')>()
  return { ...actual, fetchOrganizations }
})

import {
  duplicateOrgCandidatesQueryOptions,
  findDuplicateOrgCandidates,
  matchesDuplicateOrg
} from './api-organizations'
import type { OrganizationWithAccess } from './api-social'
import { socialKeys } from './api-social'

function org(overrides: Record<string, unknown> = {}): OrganizationWithAccess {
  return organizationResponseSchema.parse({
    id: 'orgs00000000001',
    name: '甲',
    ...overrides
  })
}

// 每个用例都用独立 client,避免全量缓存跨用例复用影响 fetch 次数断言
function makeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

describe('matchesDuplicateOrg', () => {
  it('双方 trim 后完全相等即命中', () => {
    expect(matchesDuplicateOrg({ name: ' 甲 ' }, '甲')).toBe(true)
  })

  it('名称不同不命中', () => {
    expect(matchesDuplicateOrg({ name: '甲' }, '乙')).toBe(false)
  })

  it('空名称(含纯空白)不命中', () => {
    expect(matchesDuplicateOrg({ name: '  ' }, '  ')).toBe(false)
  })
})

describe('duplicateOrgCandidatesQueryOptions', () => {
  it('无有效名称时禁用查询', () => {
    expect(duplicateOrgCandidatesQueryOptions({ name: '  ' }).enabled).toBe(
      false
    )
  })

  it('有效名称时启用查询,短缓存,查询键保持 ["organizations", "duplicates", ...]', () => {
    const options = duplicateOrgCandidatesQueryOptions({ name: '甲' })

    expect(options.enabled).toBe(true)
    expect(options.staleTime).toBe(10 * 1000)
    expect(options.queryKey).toEqual([
      'organizations',
      'duplicates',
      { name: '甲' }
    ])
  })
})

describe('findDuplicateOrgCandidates', () => {
  beforeEach(() => {
    fetchOrganizations.mockReset()
  })

  it('从全量缓存里只返回 trim 后完全相等的组织', async () => {
    fetchOrganizations.mockResolvedValue([
      org({ id: 'orgexact0000001', name: '甲' }),
      org({ id: 'orglonger000001', name: '甲乙' }),
      org({ id: 'orgpadded000001', name: ' 甲 ' }),
      org({ id: 'orgother0000001', name: '乙' })
    ])

    const result = await findDuplicateOrgCandidates(
      { name: ' 甲 ' },
      makeClient()
    )

    expect(result.map((item) => item.id)).toEqual([
      'orgexact0000001',
      'orgpadded000001'
    ])
    expect(fetchOrganizations).toHaveBeenCalledTimes(1)
  })

  it('编辑模式排除自身', async () => {
    fetchOrganizations.mockResolvedValue([
      org({ id: 'orgexact0000001', name: '甲' })
    ])

    const result = await findDuplicateOrgCandidates(
      { name: '甲', excludeId: 'orgexact0000001' },
      makeClient()
    )

    expect(result).toEqual([])
  })

  it('读取的是同一份全量缓存:已预热时不再调用 fetchOrganizations', async () => {
    const cached = org({ id: 'orgexact0000001', name: '甲' })
    const client = makeClient()
    client.setQueryData(socialKeys.organizations, [cached])
    fetchOrganizations.mockRejectedValue(new Error('应复用全量缓存'))

    const result = await findDuplicateOrgCandidates({ name: '甲' }, client)

    expect(result.map((item) => item.id)).toEqual([cached.id])
    expect(fetchOrganizations).not.toHaveBeenCalled()
  })

  it('名称为空时不请求全量缓存并返回空数组', async () => {
    const result = await findDuplicateOrgCandidates({ name: ' ' }, makeClient())

    expect(result).toEqual([])
    expect(fetchOrganizations).not.toHaveBeenCalled()
  })
})
