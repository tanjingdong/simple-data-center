import type { Access } from '@/services/api-social'
import { describe, expect, it } from 'vitest'
import {
  accessMeta,
  accessRowClass,
  canEditAccess,
  visibilityCardClass,
  visibilityMeta
} from './social-access'

// 权限色标:own 绿 / share 蓝 / public 橙。
// 列表与详情共用同一份映射,断言颜色族而不是某个具体色值,避免样式微调导致脆测。
describe('accessMeta', () => {
  it('own = 我的,绿色', () => {
    const meta = accessMeta('own')

    expect(meta.label).toBe('我的')
    expect(meta.className).toContain('bg-green-100')
    expect(meta.className).toContain('text-green-700')
  })

  it('share = 共享,蓝色', () => {
    const meta = accessMeta('share')

    expect(meta.label).toBe('共享')
    expect(meta.className).toContain('bg-blue-100')
    expect(meta.className).toContain('text-blue-700')
  })

  it('public = 公开,橙色', () => {
    const meta = accessMeta('public')

    expect(meta.label).toBe('公开')
    expect(meta.className).toContain('bg-orange-100')
    expect(meta.className).toContain('text-orange-700')
  })

  it('缺失或未知 access 安全回退,不抛错', () => {
    for (const value of [undefined, null, '', 'bogus']) {
      const meta = accessMeta(value)
      expect(meta.label).toBe('未知')
      expect(meta.className).toContain('bg-muted')
      expect(meta.className).toContain('text-muted-foreground')
    }
  })
})

// 编辑/删除入口只对 own/public 开放;share 只读,未知值按最小权限处理。
describe('canEditAccess', () => {
  it('own 与 public 可编辑,share 与未知值不可编辑', () => {
    expect(canEditAccess('own')).toBe(true)
    expect(canEditAccess('public')).toBe(true)
    expect(canEditAccess('share')).toBe(false)
    expect(canEditAccess(undefined)).toBe(false)
    expect(canEditAccess('bogus' as Access)).toBe(false)
  })
})

describe('visibilityMeta', () => {
  it('三种可见性有独立标签与说明', () => {
    expect(visibilityMeta('private')).toEqual({
      label: '私有',
      hint: '仅自己可见'
    })
    expect(visibilityMeta('share')).toEqual({
      label: '共享',
      hint: '所有人可见，仅你可编辑'
    })
    expect(visibilityMeta('public')).toEqual({
      label: '公开',
      hint: '所有人可见，可编辑'
    })
  })

  it('未知可见性安全回退为私有', () => {
    expect(visibilityMeta('bogus')).toEqual({
      label: '私有',
      hint: '仅自己可见'
    })
    expect(visibilityMeta(undefined)).toEqual({
      label: '私有',
      hint: '仅自己可见'
    })
  })
})

// 列表行强调:只用左侧色条,own 绿 / share 蓝 / public 橙;底色留给焦点态。
describe('accessRowClass', () => {
  it('三种权限返回对应色条,不带底色', () => {
    expect(accessRowClass('own')).toContain('border-l-green-500')
    expect(accessRowClass('share')).toContain('border-l-blue-500')
    expect(accessRowClass('public')).toContain('border-l-orange-500')
    for (const access of ['own', 'share', 'public'] as const) {
      expect(accessRowClass(access)).not.toContain('bg-')
    }
  })

  it('未知值回退为灰色边条', () => {
    expect(accessRowClass(undefined)).toContain('border-l-border')
    expect(accessRowClass(undefined)).not.toContain('bg-')
  })
})

// 可见性卡片:选中态用对应颜色族加强,未选中态只保留 hover 提示。
describe('visibilityCardClass', () => {
  it('选中态使用对应颜色', () => {
    expect(visibilityCardClass('private', true)).toContain('border-green-500')
    expect(visibilityCardClass('share', true)).toContain('border-blue-500')
    expect(visibilityCardClass('public', true)).toContain('border-orange-500')
  })

  it('未选中态只保留浅色描边', () => {
    expect(visibilityCardClass('private', false)).toContain('border-border')
    expect(visibilityCardClass('share', false)).toContain('border-border')
    expect(visibilityCardClass('public', false)).toContain('border-border')
  })
})
