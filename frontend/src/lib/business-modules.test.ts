import { describe, expect, it } from 'vitest'
import { moduleViews, resolveModuleView } from './business-modules'

describe('resolveModuleView', () => {
  it('已知 key 返回路由与图标', () => {
    expect(resolveModuleView('files')?.to).toBe('/files')
  })

  it('未知 key 返回 null（不猜路由）', () => {
    expect(resolveModuleView('contacts')).toBeNull()
  })

  it('默认开放模块也在映射里', () => {
    expect(moduleViews['user-setting'].to).toBe('/user-setting')
  })
})
