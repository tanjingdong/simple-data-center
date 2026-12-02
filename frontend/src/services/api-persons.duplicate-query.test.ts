import { personResponseSchema } from '@/schemas/person-schema'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 疑似重复改为在「全量人员缓存」上做客户端判定:这里 mock fetchPersons,
// 断言不再下发任何 PocketBase filter,并且精确判定/排除自身都在本地完成。
const { fetchPersons } = vi.hoisted(() => ({ fetchPersons: vi.fn() }))

vi.mock('./api-social', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api-social')>()
  return { ...actual, fetchPersons }
})

import { findDuplicatePersonCandidates } from './api-persons'
import type { PersonWithAccess } from './api-social'
import { socialKeys } from './api-social'

function person(overrides: Record<string, unknown>): PersonWithAccess {
  return personResponseSchema.parse({
    id: 'pers00000000001',
    last_name: '张',
    first_name: '三',
    ...overrides
  })
}

// 每个用例都用独立 client,避免全量缓存跨用例复用影响 fetch 次数断言
function makeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

describe('findDuplicatePersonCandidates', () => {
  beforeEach(() => {
    fetchPersons.mockReset()
  })

  it('在全量缓存上按姓名拼接/手机号精确判定,不截断也不下发 filter', async () => {
    // 前 24 条是「聚合检索列可能命中但姓名拼接不等」的超集行
    const supersets = Array.from({ length: 24 }, (_, index) =>
      person({
        id: `pers${String(index + 10).padStart(11, '0')}`,
        last_name: '李文',
        first_name: `明${index}`,
        mobile: ''
      })
    )
    const exact = person({
      id: 'pers00000000099',
      last_name: '李',
      first_name: '文',
      mobile: ''
    })
    const sameMobile = person({
      id: 'pers00000000098',
      last_name: '王',
      first_name: '五',
      mobile: '13500000000'
    })
    fetchPersons.mockResolvedValue([...supersets, exact, sameMobile])

    const result = await findDuplicatePersonCandidates(
      { lastName: '李文', firstName: '', mobile: '13500000000' },
      makeClient()
    )

    expect(result.map((p) => p.id)).toEqual([exact.id, sameMobile.id])
    expect(fetchPersons).toHaveBeenCalledTimes(1)
  })

  it('编辑模式排除自身', async () => {
    const self = person({
      id: 'pers00000000001',
      last_name: '李',
      first_name: '文',
      mobile: ''
    })
    fetchPersons.mockResolvedValue([self])

    const result = await findDuplicatePersonCandidates(
      { lastName: '李', firstName: '文', mobile: '', excludeId: self.id },
      makeClient()
    )

    expect(result).toEqual([])
  })

  it('读取的是同一份全量缓存:已预热时不再调用 fetchPersons', async () => {
    const exact = person({
      id: 'pers00000000099',
      last_name: '李',
      first_name: '文',
      mobile: ''
    })
    const client = makeClient()
    client.setQueryData(socialKeys.persons, [exact])
    fetchPersons.mockRejectedValue(new Error('应复用全量缓存'))

    const result = await findDuplicatePersonCandidates(
      { lastName: '李文', firstName: '', mobile: '' },
      client
    )

    expect(result.map((p) => p.id)).toEqual([exact.id])
    expect(fetchPersons).not.toHaveBeenCalled()
  })

  it('无任何条件时不请求全量缓存并返回空数组', async () => {
    const result = await findDuplicatePersonCandidates(
      { lastName: '', firstName: ' ', mobile: '' },
      makeClient()
    )

    expect(result).toEqual([])
    expect(fetchPersons).not.toHaveBeenCalled()
  })
})
