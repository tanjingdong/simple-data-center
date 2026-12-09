import { FileIcon, SettingsIcon, type LucideIcon } from 'lucide-react'

/** 业务模块可用的路由字面量(新增模块时扩展联合,保证 Link 的类型安全)。 */
export type ModuleRoute = '/files' | '/user-setting'

export interface ModuleView {
  to: ModuleRoute
  Icon: LucideIcon
}

/**
 * 模块 key → 前端路由与图标的视图映射。
 *
 * 这里只有"去哪、用什么图标",没有标题、描述与可见性——
 * 那些一律由服务端 /api/me/modules 决定,前端不做"全量清单减授权"的计算。
 * 服务端返回映射里没有的 key 时,卡片会被跳过(前后端清单不一致,属开发期缺陷)。
 */
export const moduleViews: Record<string, ModuleView> = {
  files: { to: '/files', Icon: FileIcon },
  'user-setting': { to: '/user-setting', Icon: SettingsIcon }
}

export function resolveModuleView(key: string): ModuleView | null {
  return moduleViews[key] ?? null
}
