import { describe, expect, it } from 'vitest'
import {
  isTagDelimiterKey,
  mergeTags,
  normalizeTag,
  parseTagInput,
  removeTag
} from './event-tags'

describe('normalizeTag', () => {
  it('去 # 去空白并截断 32 字', () => {
    expect(normalizeTag('  #党建 ')).toBe('党建')
    expect(normalizeTag('#' + 'a'.repeat(40))).toHaveLength(32)
  })
})

describe('parseTagInput', () => {
  it('空格/回车分隔,逗号留在词内', () => {
    expect(parseTagInput('党建  表彰\n#慰问')).toEqual(['党建', '表彰', '慰问'])
    expect(parseTagInput('a,b')).toEqual(['a,b'])
  })
})

describe('mergeTags / removeTag', () => {
  it('去重保序', () => {
    expect(mergeTags(['党建'], ['党建', '表彰'])).toEqual(['党建', '表彰'])
    expect(removeTag(['党建', '表彰'], '党建')).toEqual(['表彰'])
  })
})

describe('isTagDelimiterKey', () => {
  it('输入法合成期间的空格/回车不提交', () => {
    expect(isTagDelimiterKey('Enter', true)).toBe(false)
    expect(isTagDelimiterKey(' ', true)).toBe(false)
    expect(isTagDelimiterKey('Process', false)).toBe(false)
  })

  it('非合成状态只有空格/回车提交', () => {
    expect(isTagDelimiterKey('Enter', false)).toBe(true)
    expect(isTagDelimiterKey(' ', false)).toBe(true)
    expect(isTagDelimiterKey('a', false)).toBe(false)
    expect(isTagDelimiterKey('Backspace', false)).toBe(false)
  })
})
