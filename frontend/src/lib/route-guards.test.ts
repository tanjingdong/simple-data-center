import { describe, expect, it, vi } from 'vitest'

const loggedIn = { value: true }
vi.mock('@/services/api-auth', () => ({
  checkVerifiedUserIsLoggedIn: () => loggedIn.value
}))
vi.mock('@/services/api-modules', () => ({
  myModulesQueryOptions: { queryKey: ['my-modules'] }
}))

import { requireModule } from './route-guards'

function contextWith(keys: string[]) {
  return {
    context: {
      queryClient: {
        ensureQueryData: async () => keys.map((key) => ({ key }))
      }
    }
  } as never
}

describe('requireModule', () => {
  it('未登录时跳转登录页', async () => {
    loggedIn.value = false
    await expect(
      requireModule('files', '我的文件')(contextWith(['files']))
    ).rejects.toMatchObject({ options: { to: '/login' } })
    loggedIn.value = true
  })

  it('未被授予该模块时回到大厅', async () => {
    await expect(
      requireModule('files', '我的文件')(contextWith(['user-setting']))
    ).rejects.toMatchObject({ options: { to: '/center' } })
  })

  it('被授予时返回面包屑标题', async () => {
    const result = await requireModule(
      'files',
      '我的文件'
    )(contextWith(['files', 'user-setting']))

    expect(result.getTitle()).toBe('我的文件')
  })
})
