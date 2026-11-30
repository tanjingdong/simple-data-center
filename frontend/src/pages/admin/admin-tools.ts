import {
  HardDriveIcon,
  KeyRoundIcon,
  LinkIcon,
  NetworkIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import type { ComponentType } from 'react'
import FilestoreToolPage from './filestore-tool'
import FrpcToolPage from './frpc-tool'
import LinksToolPage from './links-tool'
import UsersRolesToolPage from './users-roles-tool'
import UsertokenToolPage from './usertoken-tool'

export interface AdminTool {
  id: string
  label: string
  icon: LucideIcon
  path: string
  component: ComponentType
}

// 管理工具注册表:新增工具只需在此追加一条 + 提供一个组件文件,
// 侧边菜单与路由由 router.tsx 据此自动生成。
// as const 保留 path 的字面量类型,供 TanStack Router 的 to 属性类型推导。
export const adminTools = [
  {
    id: 'frpc',
    label: 'frpc 反向代理',
    icon: NetworkIcon,
    path: '/admin/frpc',
    component: FrpcToolPage
  },
  {
    id: 'filestore',
    label: '文件存储管理',
    icon: HardDriveIcon,
    path: '/admin/filestore',
    component: FilestoreToolPage
  },
  {
    id: 'links',
    label: '链接管理',
    icon: LinkIcon,
    path: '/admin/links',
    component: LinksToolPage
  },
  {
    id: 'usertoken',
    label: '用户key授权',
    icon: KeyRoundIcon,
    path: '/admin/usertoken',
    component: UsertokenToolPage
  },
  {
    id: 'users-roles',
    label: '用户与角色',
    icon: UsersIcon,
    path: '/admin/users-roles',
    component: UsersRolesToolPage
  }
] as const satisfies readonly AdminTool[]
