import type { Event } from '@/schemas/event-schema'
import { describe, expect, it } from 'vitest'
import { parseTokens } from './event-tokens'
import { buildPositionIndex, parsePositionSlots } from './position-slots'

// token id 必须满足 [a-z0-9]{15}(15 位),否则 EVENT_TOKEN_RE 不匹配会「假通过」。
const SELF = 'ppp111qqq222rrr'
const P2 = 'bbb222ccc333ddd'
const O1 = 'zzz999yyy888xxx'
const O2 = 'ooo111aaa222bbb'
const O3 = 'ooo333aaa444bbb'
// 与 SELF 不同的合法 15 位 id,用于证明 selfId 不参与输出
const OTHER_SELF = 'qqq000zzz999www'

const p = (id: string, label = '某人') => `[[p:${id}|${label}]]`
const o = (id: string, label: string) => `[[o:${id}|${label}]]`

// 自证:测试夹具里的 id 真的能被 token 正则识别(防 15 位写错导致的假通过)
describe('测试夹具自证', () => {
  it('所有 id 均为 15 位且可被 token 正则匹配', () => {
    const summary = `${p(SELF)} ${p(P2)} ${o(O1, '某局')}`
    const tokens = parseTokens(summary)
    expect(tokens).toHaveLength(3)
    for (const id of [SELF, P2, O1, O2, O3, OTHER_SELF]) {
      expect(id).toMatch(/^[a-z0-9]{15}$/)
    }
  })
})

describe('parsePositionSlots 行解析', () => {
  it('单行：单位与职务正确分离', () => {
    const slots = parsePositionSlots(
      `${p(SELF)} 担任 ${o(O1, '某局')} 主任科员`,
      SELF
    )
    expect(slots.units).toEqual(['某局', '', ''])
    expect(slots.titles).toEqual(['主任科员', '', ''])
  })

  it('「主任科员」不被切坏', () => {
    // 「担任」只能按整词移除,绝不能连带删掉「主任科员」里的「任」
    const slots = parsePositionSlots(
      `${p(SELF)} 担任 ${o(O1, '某局')} 主任科员`,
      SELF
    )
    expect(slots.titles[0]).toBe('主任科员')
    expect(slots.titles[0]).not.toContain('主科员')
  })

  it('无组织 token 的行：单位空、职务为剩余文本', () => {
    const slots = parsePositionSlots(`${p(SELF)} 担任 八级管理`, SELF)
    expect(slots.units[0]).toBe('')
    expect(slots.titles[0]).toBe('八级管理')
  })

  it('一行多个组织 token：取第一个', () => {
    const slots = parsePositionSlots(
      `${p(SELF)} 担任 ${o(O1, '甲')} ${o(O2, '乙')} 局长`,
      SELF
    )
    expect(slots.units[0]).toBe('甲')
    expect(slots.titles[0]).toBe('局长')
  })

  it('空行与纯 token 行被跳过，不占位次', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '某局')} 主任科员`,
      '',
      '   ',
      `${p(SELF)} ${p(P2, '李四')}`, // 纯 token 行：只有参与方,单位与职务皆空
      `${p(SELF)} ${o(O3, '某委')} 副局长`
    ].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['某局', '某委', ''])
    expect(slots.titles).toEqual(['主任科员', '副局长', ''])
  })

  it('第 4 行及以后不参与', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '甲')} 一`,
      `${p(SELF)} 担任 ${o(O2, '乙')} 二`,
      `${p(SELF)} 担任 ${o(O3, '丙')} 三`,
      `${p(SELF)} 担任 ${o(O1, '丁')} 四`
    ].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['甲', '乙', '丙'])
    expect(slots.titles).toEqual(['一', '二', '三'])
  })

  it('没有「担任」的行：其余文本全为职务', () => {
    const slots = parsePositionSlots(`${p(SELF)} ${o(O1, '某局')} 副局长`, SELF)
    expect(slots.units[0]).toBe('某局')
    expect(slots.titles[0]).toBe('副局长')
  })

  it('大小写/多余空格不影响', () => {
    const slots = parsePositionSlots(
      `  ${p(SELF)}   担任   ${o(O1, '某局')}    CEO 助理   `,
      SELF
    )
    expect(slots.units[0]).toBe('某局')
    expect(slots.titles[0]).toBe('CEO 助理')
  })
})

// R7:占位条件是「单位或职务任一非空」。存量 96 条任职事件里多数只有单位没有职务文本,
// 若这类行被丢弃,迁移后大部分人的「当前任职」会直接消失。
describe('parsePositionSlots 占位条件(R7)', () => {
  it('只有单位、没有职务文本的行占位', () => {
    const slots = parsePositionSlots(`${p(SELF)} 担任 ${o(O1, '某局')}`, SELF)
    expect(slots.units[0]).toBe('某局')
    expect(slots.titles[0]).toBe('')
  })

  it('只有单位的行确实占掉一个位次', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '某局')}`, // 单位1,职务1 空
      `${p(SELF)} 科长`
    ].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['某局', '', ''])
    expect(slots.titles).toEqual(['', '科长', ''])
  })

  it('单位与职务都空的行跳过(只写「担任」)', () => {
    const summary = [`${p(SELF)} 担任`, `${p(SELF)} 科长`].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['', '', ''])
    expect(slots.titles).toEqual(['科长', '', ''])
  })

  it('单位与职务都空的行跳过(纯人 token 行)', () => {
    const summary = [`${p(SELF)}`, `${p(SELF)} 科长`].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['', '', ''])
    expect(slots.titles).toEqual(['科长', '', ''])
  })

  it('只有单位的行也受「前三位次」上限约束', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '甲')}`,
      `${p(SELF)} 担任 ${o(O2, '乙')}`,
      `${p(SELF)} 担任 ${o(O3, '丙')}`,
      `${p(SELF)} 担任 ${o(O1, '丁')} 四`
    ].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['甲', '乙', '丙'])
    expect(slots.titles).toEqual(['', '', ''])
  })
})

describe('parsePositionSlots token 清理', () => {
  it('职务文本不残留任何 p/o token 文本', () => {
    const slots = parsePositionSlots(
      `${p(SELF)} ${p(P2, '李四')} 担任 ${o(O1, '某局')} 科长`,
      SELF
    )
    expect(slots.titles[0]).toBe('科长')
    expect(slots.titles[0]).not.toContain('[[')
    expect(slots.titles[0]).not.toContain('某人')
  })

  it('他人 token 在行首也不影响职务与单位', () => {
    const slots = parsePositionSlots(
      `${p(P2, '李四')} 担任 ${o(O1, '某局')} 科长`,
      SELF
    )
    expect(slots.units[0]).toBe('某局')
    expect(slots.titles[0]).toBe('科长')
  })

  // 契约钉子:R6 要求「整行所有 p/o token 都移除」,因此 selfId 只决定归属(由
  // buildPositionIndex 使用),不参与文本与位次计算——换任何 selfId 输出必须深相等。
  it('selfId 不改变输出：换任意 selfId 结果深相等', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '某局')} 主任科员`,
      `${p(P2, '李四')} 科长`
    ].join('\n')
    const expected = parsePositionSlots(summary, SELF)
    expect(parsePositionSlots(summary, OTHER_SELF)).toEqual(expected)
    expect(parsePositionSlots(summary, '')).toEqual(expected)
    // 反向自证:结果非空,避免「两边都是空对象」的假通过
    expect(expected.units[0]).toBe('某局')
    expect(expected.titles).toEqual(['主任科员', '科长', ''])
  })

  it('单位与职务都取自各自行，不串行', () => {
    const summary = [
      `${p(SELF)} 担任 ${o(O1, '甲局')} 甲职`,
      `${p(SELF)} 乙职`
    ].join('\n')
    const slots = parsePositionSlots(summary, SELF)
    expect(slots.units).toEqual(['甲局', '', ''])
    expect(slots.titles).toEqual(['甲职', '乙职', ''])
  })

  it('空纪要返回三组空串', () => {
    expect(parsePositionSlots('', SELF)).toEqual({
      units: ['', '', ''],
      titles: ['', '', '']
    })
  })

  it('移除「担任」后为空的行同样不占位次', () => {
    const slots = parsePositionSlots(`担任\n${p(SELF)} 科长`, SELF)
    expect(slots.titles).toEqual(['科长', '', ''])
  })
})

function ev(
  partial: Omit<Event, 'happen_at' | 'type'> & Partial<Event>
): Event {
  return {
    happen_at: '2026-01-01',
    type: '任职',
    ...partial
  } as Event
}

describe('buildPositionIndex', () => {
  it('同一人取最新(首条)任职事件，后续事件忽略', () => {
    const events = [
      ev({ id: 'e1', summary: `${p(SELF)} 担任 ${o(O1, '新局')} 新职` }),
      ev({ id: 'e2', summary: `${p(SELF)} 担任 ${o(O2, '旧局')} 旧职` })
    ]
    const index = buildPositionIndex(events)
    expect(index.get(SELF)).toEqual({
      units: ['新局', '', ''],
      titles: ['新职', '', '']
    })
  })

  it('一条事件里的每个 p token 都入索引，位次相同', () => {
    const events = [
      ev({
        id: 'e1',
        summary: `${p(SELF)} ${p(P2, '李四')} 担任 ${o(O1, '某局')} 科长`
      })
    ]
    const index = buildPositionIndex(events)
    expect(index.size).toBe(2)
    expect(index.get(SELF)?.titles[0]).toBe('科长')
    expect(index.get(P2)?.titles[0]).toBe('科长')
    expect(index.get(P2)?.units[0]).toBe('某局')
  })

  it('没有 p token 的事件不产生索引项', () => {
    const events = [
      ev({ id: 'e1', summary: `${o(O1, '某局')} 担任 科长` }),
      ev({ id: 'e2', summary: `${p(SELF)} 担任 ${o(O2, '乙局')} 乙职` })
    ]
    const index = buildPositionIndex(events)
    expect(index.size).toBe(1)
    expect(index.has(SELF)).toBe(true)
  })

  it('同一事件内同一人重复 token 只入索引一次', () => {
    const events = [
      ev({
        id: 'e1',
        summary: `${p(SELF)} ${p(SELF)} 担任 ${o(O1, '某局')} 科长`
      })
    ]
    const index = buildPositionIndex(events)
    expect(index.size).toBe(1)
    expect(index.get(SELF)?.titles[0]).toBe('科长')
  })

  it('多人多条事件各自取自己的最新一条', () => {
    const events = [
      ev({ id: 'e1', summary: `${p(SELF)} 担任 ${o(O1, '甲局')} 甲职` }),
      ev({
        id: 'e2',
        summary: `${p(P2, '李四')} ${p(SELF)} 担任 ${o(O2, '乙局')} 乙职`
      }),
      ev({ id: 'e3', summary: `${p(P2, '李四')} 担任 ${o(O3, '丙局')} 丙职` })
    ]
    const index = buildPositionIndex(events)
    expect(index.get(SELF)?.units[0]).toBe('甲局')
    expect(index.get(P2)?.units[0]).toBe('乙局')
    expect(index.get(P2)?.titles[0]).toBe('乙职')
  })

  it('空输入返回空 Map', () => {
    expect(buildPositionIndex([]).size).toBe(0)
  })
})
