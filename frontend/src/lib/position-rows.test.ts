import type { Event } from '@/schemas/event-schema'
import { describe, expect, it } from 'vitest'
import {
  latestEmploymentEventFor,
  POSITION_ROW_DEFS,
  positionRows,
  resolvePositionSlotAction
} from './position-rows'

// token id 必须满足 [a-z0-9]{15}(15 位),否则 EVENT_TOKEN_RE 不匹配会「假通过」。
const SELF = 'ppp111qqq222rrr'
const OTHER = 'bbb222ccc333ddd'
const O1 = 'zzz999yyy888xxx'

const p = (id: string, label = '某人') => `[[p:${id}|${label}]]`
const o = (id: string, label: string) => `[[o:${id}|${label}]]`

function ev(
  partial: Omit<Event, 'happen_at' | 'type'> & Partial<Event>
): Event {
  return {
    happen_at: '2026-01-01',
    type: '任职',
    ...partial
  } as Event
}

// 概况与表单共用的「六行」顺序:单位/职务交错,而不是先三行单位再三行职务。
describe('POSITION_ROW_DEFS 六行交错顺序', () => {
  it('顺序为单位1、职务1、单位2、职务2、单位3、职务3', () => {
    expect(POSITION_ROW_DEFS.map((row) => row.label)).toEqual([
      '单位1',
      '职务1',
      '单位2',
      '职务2',
      '单位3',
      '职务3'
    ])
  })

  it('每行的取值口径指向 units/titles 的同一 index', () => {
    expect(
      POSITION_ROW_DEFS.map((row) => ({ kind: row.kind, index: row.index }))
    ).toEqual([
      { kind: 'unit', index: 0 },
      { kind: 'title', index: 0 },
      { kind: 'unit', index: 1 },
      { kind: 'title', index: 1 },
      { kind: 'unit', index: 2 },
      { kind: 'title', index: 2 }
    ])
  })
})

describe('positionRows 位次取值', () => {
  it('按交错顺序把 units/titles 映射成六行', () => {
    expect(
      positionRows({
        units: ['甲局', '乙局', ''],
        titles: ['局长', '', '科长']
      })
    ).toEqual([
      { label: '单位1', kind: 'unit', index: 0, value: '甲局' },
      { label: '职务1', kind: 'title', index: 0, value: '局长' },
      { label: '单位2', kind: 'unit', index: 1, value: '乙局' },
      { label: '职务2', kind: 'title', index: 1, value: '' },
      { label: '单位3', kind: 'unit', index: 2, value: '' },
      { label: '职务3', kind: 'title', index: 2, value: '科长' }
    ])
  })

  it('全空位次仍返回完整六行（不隐藏空位）', () => {
    const rows = positionRows({ units: ['', '', ''], titles: ['', '', ''] })
    expect(rows).toHaveLength(6)
    expect(rows.every((row) => row.value === '')).toBe(true)
  })
})

describe('resolvePositionSlotAction 空位判断', () => {
  it('有值 → edit（编辑该人最新任职事件）', () => {
    expect(resolvePositionSlotAction({ value: '甲局', hasPerson: true })).toBe(
      'edit'
    )
  })

  it('空位且联系人已存在 → create（新建任职事件）', () => {
    expect(resolvePositionSlotAction({ value: '', hasPerson: true })).toBe(
      'create'
    )
  })

  it('空位且新建联系人页面（无 person.id）→ unsaved（提示先保存）', () => {
    expect(resolvePositionSlotAction({ value: '', hasPerson: false })).toBe(
      'unsaved'
    )
  })
})

describe('latestEmploymentEventFor', () => {
  it('返回首条含该人 p token 的事件（输入已按 -happen_at,-created,-id 倒序）', () => {
    const events = [
      ev({
        id: 'e1',
        happen_at: '2026-03-01',
        summary: `${p(OTHER, '李四')} 担任 ${o(O1, '甲局')} 科长`
      }),
      ev({
        id: 'e2',
        happen_at: '2026-02-01',
        summary: `${p(SELF)} 担任 ${o(O1, '甲局')} 局长`
      }),
      ev({
        id: 'e3',
        happen_at: '2026-01-01',
        summary: `${p(SELF)} 担任 ${o(O1, '甲局')} 副局长`
      })
    ]

    expect(latestEmploymentEventFor(events, SELF)?.id).toBe('e2')
  })

  it('不含该人 token 的事件被跳过', () => {
    const events = [
      ev({
        id: 'e1',
        summary: `${p(OTHER, '李四')} 担任 ${o(O1, '甲局')} 科长`
      })
    ]

    expect(latestEmploymentEventFor(events, SELF)).toBeUndefined()
  })

  it('空输入返回 undefined', () => {
    expect(latestEmploymentEventFor([], SELF)).toBeUndefined()
  })
})
