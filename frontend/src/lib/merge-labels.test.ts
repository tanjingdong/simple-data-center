import { describe, expect, it } from 'vitest'
import { formatMergeCreated, formatSurvivorOwner } from './merge-labels'

describe('formatMergeCreated', () => {
  it('把 RFC3339 创建时间格式化为中文可读时间', () => {
    const text = formatMergeCreated('2026-11-01T08:00:00Z')
    expect(text).not.toBe('')
    expect(text).not.toContain('Invalid')
    expect(text).toContain('2026')
  })

  it('空值或非法值返回空串,避免对话框出现 Invalid Date', () => {
    expect(formatMergeCreated('')).toBe('')
    expect(formatMergeCreated(undefined)).toBe('')
    expect(formatMergeCreated('not-a-date')).toBe('')
  })
})

describe('formatSurvivorOwner', () => {
  it('优先显示后端解析的 owner 姓名', () => {
    expect(formatSurvivorOwner('王五', 'user00000000001')).toBe('王五')
  })

  it('姓名缺失(用户已删除)时回退显示 owner id', () => {
    expect(formatSurvivorOwner('', 'user00000000001')).toBe('user00000000001')
    expect(formatSurvivorOwner(undefined, 'user00000000001')).toBe(
      'user00000000001'
    )
  })

  it('空 owner 显示「（无）」', () => {
    expect(formatSurvivorOwner('', '')).toBe('（无）')
    expect(formatSurvivorOwner()).toBe('（无）')
    expect(formatSurvivorOwner('  ', '  ')).toBe('（无）')
  })
})
