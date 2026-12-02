import { QueryClient } from '@tanstack/react-query'

// 全局唯一的 QueryClient 单例。
//
// 放在独立模块(而不是 router.tsx)是为了让服务层也能拿到同一个实例:
// 人员/组织的写操作成功后要失效 ['social','persons'] / ['social','organizations']
// 全量缓存,再由列表查询在下次执行时重新拉取。若服务层反向 import router.tsx 会形成
// 循环依赖(router → pages → services → router),因此由本模块提供单例,
// router 与 services 都只依赖这里。
export const queryClient = new QueryClient()
