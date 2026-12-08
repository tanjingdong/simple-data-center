import { DEFAULT_IMPORTANCE_LEVEL } from '@/schemas/organization-schema'
import { DEFAULT_TRUST_LEVEL } from '@/schemas/person-schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// mock pocketbase 单例的 send:最小创建经 api-social 走 POST /api/social/...,
// 这里断言请求体只有必填字段 + 评级默认值(不得夹带全量表单默认值)。
// 回包模拟服务端最小记录:其余字段由服务端补默认值。
// 评级字段必须出现在 payload 里:后端钩子 validateRating 要求 1-5,省略会被读作 0 并 400。
const { send } = vi.hoisted(() => ({ send: vi.fn() }))

vi.mock('@/services/pocketbase', () => ({ pb: { send } }))

// 15 位 id(与 PocketBase id 约束一致)
const PERSON_ID = 'person123456789'
const ORG_ID = 'org123456789012'

beforeEach(() => {
  send.mockReset()
})

describe('createPersonMinimal', () => {
  it('以 POST /api/social/persons 提交 { last_name, first_name, trust_level, visibility }', async () => {
    send.mockResolvedValue({
      id: PERSON_ID,
      last_name: '张',
      first_name: '三',
      trust_level: DEFAULT_TRUST_LEVEL
    })

    const { createPersonMinimal } = await import('./api-persons')
    await createPersonMinimal({ last_name: '张', first_name: '三' })

    expect(send).toHaveBeenCalledTimes(1)
    const [path, options] = send.mock.calls[0] as [
      string,
      { method: string; body: Record<string, unknown> }
    ]
    expect(path).toBe('/api/social/persons')
    expect(options.method).toBe('POST')
    // toEqual 同时锁住「无多余键」:全量表单默认值(gender/nickname 等)不得出现;
    // 但 trust_level 必须在,且等于 DEFAULT_TRUST_LEVEL(3),否则后端钩子 400。
    expect(options.body).toEqual({
      last_name: '张',
      first_name: '三',
      trust_level: 3,
      visibility: 'private'
    })
    expect(options.body.trust_level).toBe(DEFAULT_TRUST_LEVEL)
  })

  it('返回 { id, label },label 为姓+名', async () => {
    send.mockResolvedValue({
      id: PERSON_ID,
      last_name: '欧阳',
      first_name: '锋',
      trust_level: DEFAULT_TRUST_LEVEL
    })

    const { createPersonMinimal } = await import('./api-persons')
    const res = await createPersonMinimal({
      last_name: '欧阳',
      first_name: '锋'
    })

    expect(res).toEqual({ id: PERSON_ID, label: '欧阳锋' })
  })
})

describe('createOrganizationMinimal', () => {
  it('以 POST /api/social/organizations 提交 { name, importance_level, visibility }', async () => {
    send.mockResolvedValue({
      id: ORG_ID,
      name: '甲公司',
      importance_level: DEFAULT_IMPORTANCE_LEVEL
    })

    const { createOrganizationMinimal } = await import('./api-organizations')
    await createOrganizationMinimal({ name: '甲公司' })

    expect(send).toHaveBeenCalledTimes(1)
    const [path, options] = send.mock.calls[0] as [
      string,
      { method: string; body: Record<string, unknown> }
    ]
    expect(path).toBe('/api/social/organizations')
    expect(options.method).toBe('POST')
    // 同人员:importance_level 必须显式下发且等于 DEFAULT_IMPORTANCE_LEVEL(3)
    expect(options.body).toEqual({
      name: '甲公司',
      importance_level: 3,
      visibility: 'private'
    })
    expect(options.body.importance_level).toBe(DEFAULT_IMPORTANCE_LEVEL)
  })

  it('返回 { id, label },label 为组织名称', async () => {
    send.mockResolvedValue({
      id: ORG_ID,
      name: '甲公司',
      importance_level: DEFAULT_IMPORTANCE_LEVEL
    })

    const { createOrganizationMinimal } = await import('./api-organizations')
    const res = await createOrganizationMinimal({ name: '甲公司' })

    expect(res).toEqual({ id: ORG_ID, label: '甲公司' })
  })
})
