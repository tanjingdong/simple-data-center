import type { PositionSlots } from '@/lib/position-slots'
import { describe, expect, it } from 'vitest'
import { positionLabel } from './position-label'

function slots(
  units: [string, string, string],
  titles: [string, string, string]
): PositionSlots {
  return { units, titles }
}

describe('positionLabel', () => {
  it('单位与职务之间用一个空格连接', () => {
    expect(positionLabel(slots(['市财政局', '', ''], ['局长', '', '']))).toBe(
      '市财政局 局长'
    )
  })

  it('只有单位时只显示单位,不带尾随空格', () => {
    expect(positionLabel(slots(['市财政局', '', ''], ['', '', '']))).toBe(
      '市财政局'
    )
  })

  it('只有职务时只显示职务,不带前导空格', () => {
    expect(positionLabel(slots(['', '', ''], ['局长', '', '']))).toBe('局长')
  })

  it('只取第 1 组位次,忽略第 2、3 组', () => {
    expect(
      positionLabel(
        slots(['甲单位', '乙单位', '丙单位'], ['甲职', '乙职', '丙职'])
      )
    ).toBe('甲单位 甲职')
  })

  it('位次值首尾空白被裁掉后再拼接', () => {
    expect(positionLabel(slots([' 甲单位 ', '', ''], [' 甲职 ', '', '']))).toBe(
      '甲单位 甲职'
    )
  })

  it('三组位次都空时显示破折号', () => {
    expect(positionLabel(slots(['', '', ''], ['', '', '']))).toBe('—')
  })

  it('没有任职事件(索引缺项)时显示破折号', () => {
    expect(positionLabel(undefined)).toBe('—')
  })
})
