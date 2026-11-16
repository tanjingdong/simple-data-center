import { DEFAULT_IMPORTANCE_LEVEL } from '@/schemas/organization-schema'
import { DEFAULT_TRUST_LEVEL } from '@/schemas/person-schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// mock pocketbase 单例:两个集合各一个 create spy,用于断言「最小创建」的精确入参
// (除评级默认值外不得夹带全量表单默认值)。回包模拟服务端最小记录:其余字段由服务端补默认值。
// 评级字段必须出现在 payload 里:后端钩子 validateRating 要求 1-5,省略会被读作 0 并 400。
const createPersonRecord = vi.fn(
  async (body: {
    last_name: string
    first_name: string
    trust_level: number
  }) => ({
    id: 'person123456789',
    last_name: body.last_name,
    first_name: body.first_name,
    birthday: '1990-01-01 00:00:00.000Z',
    trust_level: body.trust_level
  })
)

const createOrganizationRecord = vi.fn(
  async (body: { name: string; importance_level: number }) => ({
    id: 'org123456789012',
    name: body.name,
    importance_level: body.importance_level
  })
)

vi.mock('@/services/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      create: name === 'persons' ? createPersonRecord : createOrganizationRecord
    })
  }
}))

describe('createPersonMinimal', () => {
  beforeEach(() => {
    createPersonRecord.mockClear()
    createOrganizationRecord.mockClear()
  })

  it('payload 完整为 { last_name, first_name, trust_level }', async () => {
    const { createPersonMinimal } = await import('./api-persons')
    await createPersonMinimal({ last_name: '张', first_name: '三' })

    expect(createPersonRecord).toHaveBeenCalledTimes(1)
    const body = createPersonRecord.mock.calls[0][0]
    // toEqual 同时锁住「无多余键」:全量表单默认值(gender/nickname 等)不得出现;
    // 但 trust_level 必须在,且等于 DEFAULT_TRUST_LEVEL(3),否则后端钩子 400。
    expect(body).toEqual({ last_name: '张', first_name: '三', trust_level: 3 })
    expect(body.trust_level).toBe(DEFAULT_TRUST_LEVEL)
    expect(createOrganizationRecord).not.toHaveBeenCalled()
  })

  it('返回 { id, label },label 为姓+名', async () => {
    const { createPersonMinimal } = await import('./api-persons')
    const res = await createPersonMinimal({
      last_name: '欧阳',
      first_name: '锋'
    })
    expect(res).toEqual({ id: 'person123456789', label: '欧阳锋' })
  })
})

describe('createOrganizationMinimal', () => {
  beforeEach(() => {
    createPersonRecord.mockClear()
    createOrganizationRecord.mockClear()
  })

  it('payload 完整为 { name, importance_level }', async () => {
    const { createOrganizationMinimal } = await import('./api-organizations')
    await createOrganizationMinimal({ name: '甲公司' })

    expect(createOrganizationRecord).toHaveBeenCalledTimes(1)
    const body = createOrganizationRecord.mock.calls[0][0]
    // 同人员:importance_level 必须显式下发且等于 DEFAULT_IMPORTANCE_LEVEL(3)
    expect(body).toEqual({ name: '甲公司', importance_level: 3 })
    expect(body.importance_level).toBe(DEFAULT_IMPORTANCE_LEVEL)
    expect(createPersonRecord).not.toHaveBeenCalled()
  })

  it('返回 { id, label },label 为组织名称', async () => {
    const { createOrganizationMinimal } = await import('./api-organizations')
    const res = await createOrganizationMinimal({ name: '甲公司' })
    expect(res).toEqual({ id: 'org123456789012', label: '甲公司' })
  })
})
