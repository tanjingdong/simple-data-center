import { describe, expect, it } from 'vitest'
import { importanceMeta, importanceOptions } from './importance'

describe('importanceOptions', () => {
  it('顺序为 5→1 且含五级文案', () => {
    expect(importanceOptions.map((m) => m.value)).toEqual([5, 4, 3, 2, 1])
    expect(importanceOptions[0].label).toBe('重大历史性事件')
  })
})

describe('importanceMeta', () => {
  it('0 与未知值兜底为未定级', () => {
    expect(importanceMeta(0).label).toBe('未定级')
    expect(importanceMeta(undefined).label).toBe('未定级')
    expect(importanceMeta(null).label).toBe('未定级')
  })
})
