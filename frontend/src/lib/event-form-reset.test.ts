import { EMPLOYMENT_TYPE, type Event } from '@/schemas/event-schema'
import { describe, expect, it } from 'vitest'
import { todayLocalDate } from './event-date'
import { initialEventFormValues, shouldResetOnOpen } from './event-form-reset'

const PID = 'abc123def456ghi'
const OID = 'zzz999yyy888xxx'

// 固定「今天」使新增模式的默认日期可断言;真实默认值另有一条测试。
const TODAY = '2026-11-17'

// prefillType 的取值口径已收敛为「任职」一种;这里仍用一个不同的类型值,
// 以证明 prefillType 是「原样透传」而不依赖任何代码常量。
const PREFILLED_TYPE = '行政职务'

const ev = (o: Partial<Event> = {}): Event => ({
  id: 'aaaaaaaaaaaaaaa',
  happen_at: '2026-01-01',
  type: EMPLOYMENT_TYPE,
  summary: `任 [[p:${PID}|张三]] [[o:${OID}|龙餐馆]]`,
  importance: 2,
  tags: [],
  ...o
})

// 项目未安装 @testing-library/react / jsdom,组件交互按评审约定改用
// 「重置判定 + 初始值」两条纯函数固化:父级重渲染等价于 open 持续 true。
describe('shouldResetOnOpen(打开边沿重置)', () => {
  it('open false→true:只在打开边沿重置一次', () => {
    expect(shouldResetOnOpen(false, true)).toBe(true)
  })

  it('open 持续 true(父级重渲染/后台数据刷新):不重置,用户输入不被清空', () => {
    expect(shouldResetOnOpen(true, true)).toBe(false)
  })

  it('open 由 true→false(关闭):不重置', () => {
    expect(shouldResetOnOpen(true, false)).toBe(false)
  })

  it('open 持续 false:不重置', () => {
    expect(shouldResetOnOpen(false, false)).toBe(false)
  })
})

describe('initialEventFormValues(打开时初始值)', () => {
  it('新增模式:日期默认今天,prefill 预插 token,prefillType 预置类型', () => {
    expect(
      initialEventFormValues(
        undefined,
        { kind: 'p', id: PID, label: '张三' },
        PREFILLED_TYPE,
        TODAY
      )
    ).toEqual({
      happen_at: TODAY,
      type: PREFILLED_TYPE,
      summary: `[[p:${PID}|张三]]`,
      visibility: 'private',
      importance: 2,
      tags: []
    })
  })

  it('不传 today 时新增日期为本地今天(所有新建事件入口共用)', () => {
    expect(
      initialEventFormValues(undefined, undefined, undefined).happen_at
    ).toBe(todayLocalDate())
  })

  it('新增模式:无 prefillType 时类型为空串', () => {
    expect(
      initialEventFormValues(
        undefined,
        { kind: 'p', id: PID, label: '张三' },
        undefined,
        TODAY
      ).type
    ).toBe('')
  })

  it('编辑模式:忽略 prefill/prefillType,用事件自身的日期/类型/纪要', () => {
    const event = ev({ type: '电话', happen_at: '2026-03-02', summary: '回访' })
    expect(
      initialEventFormValues(
        event,
        { kind: 'p', id: PID, label: '张三' },
        PREFILLED_TYPE,
        TODAY
      )
    ).toEqual({
      happen_at: '2026-03-02',
      type: '电话',
      summary: '回访',
      visibility: 'private',
      importance: 2,
      tags: []
    })
  })

  it('编辑模式沿用事件当前可见性', () => {
    const event = ev({ visibility: 'public' })

    expect(
      initialEventFormValues(event, undefined, undefined, TODAY).visibility
    ).toBe('public')
  })

  it('大事纪场景只影响新建:编辑不重套 public 默认值', () => {
    const event = ev({ visibility: 'share', importance: 4, tags: ['党建'] })
    const values = initialEventFormValues(
      event,
      undefined,
      undefined,
      TODAY,
      'chronicle'
    )
    expect(values.visibility).toBe('share')
    expect(values.importance).toBe(4)
    expect(values.tags).toEqual(['党建'])
  })

  it('大事纪新建:可见性 public、等级不预选(0)', () => {
    const values = initialEventFormValues(
      undefined,
      undefined,
      undefined,
      TODAY,
      'chronicle'
    )
    expect(values.visibility).toBe('public')
    expect(values.importance).toBe(0)
  })

  it('关闭后换一条事件再打开:初始值跟随最新事件,不残留上一条', () => {
    const first = initialEventFormValues(
      ev({ summary: '第一条事件' }),
      undefined,
      undefined
    )
    const second = initialEventFormValues(
      ev({ id: 'bbbbbbbbbbbbbbb', summary: '第二条事件' }),
      undefined,
      undefined
    )
    expect(first.summary).toBe('第一条事件')
    expect(second.summary).toBe('第二条事件')
    expect(second.type).toBe(EMPLOYMENT_TYPE)
  })
})
