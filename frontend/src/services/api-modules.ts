import { queryOptions } from '@tanstack/react-query'
import { adminPb } from './api-frpc'
import { pb } from './pocketbase'

/** 服务端下发的模块入口信息(展示文案与可见性都由服务端决定)。 */
export interface ModuleInfo {
  key: string
  title: string
  description: string
  icon: string
  default_visible: boolean
}

interface ModulesResponse {
  modules: ModuleInfo[]
}

async function readModules(
  client: typeof pb | typeof adminPb
): Promise<ModuleInfo[]> {
  const res = await client.send<ModulesResponse>('/api/me/modules', {
    requestKey: null
  })
  return res.modules ?? []
}

/** 当前用户可见模块(服务端已按角色过滤)。 */
export function fetchMyModules(): Promise<ModuleInfo[]> {
  return readModules(pb)
}

/** 全量模块(仅 superuser;管理端矩阵用)。 */
export function fetchModuleCatalog(): Promise<ModuleInfo[]> {
  return readModules(adminPb)
}

export const myModulesQueryOptions = queryOptions({
  queryKey: ['my-modules'],
  queryFn: fetchMyModules
})
