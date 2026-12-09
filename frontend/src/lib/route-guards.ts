import { checkVerifiedUserIsLoggedIn } from '@/services/api-auth'
import { myModulesQueryOptions } from '@/services/api-modules'
import type { QueryClient } from '@tanstack/react-query'
import { redirect } from '@tanstack/react-router'

/**
 * 业务路由守卫:未登录或邮箱未验证则跳转登录页。
 *
 * 客户端路由守卫,仅用于体验层跳转;真正的安全仍由 PocketBase 后端 token 校验保证。
 * 传入 title 则同时返回面包屑标题,供根布局 RootLayoutWithTitle 拼接 document.title。
 * 未来新增业务路由,直接 `beforeLoad: requireVerifiedUser('模块名')` 一行接入鉴权与标题。
 */
export function requireVerifiedUser(title?: string) {
  return () => {
    if (!checkVerifiedUserIsLoggedIn()) throw redirect({ to: '/login' })
    return title ? { getTitle: () => title } : {}
  }
}

/**
 * 模块入口守卫:未登录跳登录页;当前账号没有被授予该模块时回数据大厅。
 *
 * 可见集合由服务端 /api/me/modules 计算(前端不持有全量清单做减法)。
 * 查询失败时抛错落到路由 errorComponent —— 宁可不放行,也不误入。
 */
export function requireModule(key: string, title: string) {
  return async ({ context }: { context: { queryClient: QueryClient } }) => {
    if (!checkVerifiedUserIsLoggedIn()) throw redirect({ to: '/login' })

    const modules = await context.queryClient.ensureQueryData(
      myModulesQueryOptions
    )
    if (!modules.some((module) => module.key === key)) {
      throw redirect({ to: '/center' })
    }

    return { getTitle: () => title }
  }
}
