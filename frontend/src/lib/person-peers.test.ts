import type { Event } from '@/schemas/event-schema'
import { describe, expect, it } from 'vitest'
import { buildColleagueGroups, buildPeerSummaries } from './person-peers'

// 15 位 id(与 event-tokens 的 token 正则一致)
const SELF = 'self00000000001'
const PEER1 = 'peer10000000001'
const PEER2 = 'peer20000000001'
const PEER3 = 'peer30000000001'
const PEER4 = 'peer40000000001'
const ORG1 = 'org100000000001'
const ORG2 = 'org200000000001'
const ORG3 = 'org300000000001'

const tok = (kind: 'p' | 'o', id: string, label: string): string =>
  `[[${kind}:${id}|${label}]]`

const ev = (o: Partial<Event>): Event => ({
  id: 'ev000000000001',
  happen_at: '2026-01-01',
  type: '碰面',
  summary: '',
  ...o
})

describe('测试数据自检', () => {
  it('用到的 id 均为 15 位,可被 token 正则识别', () => {
    for (const id of [SELF, PEER1, PEER2, PEER3, PEER4, ORG1, ORG2, ORG3]) {
      expect(id).toHaveLength(15)
    }
  })
})

describe('buildPeerSummaries', () => {
  it('人脉按对端聚合，排除本人 token 与组织 token', () => {
    const e1 = ev({
      id: 'e1',
      happen_at: '2026-03-01',
      summary: `与${tok('p', SELF, '我')}、${tok('p', PEER1, '张三')}在${tok(
        'o',
        ORG1,
        '龙餐馆'
      )}吃饭`
    })
    const e2 = ev({
      id: 'e2',
      happen_at: '2026-04-01',
      summary: `${tok('p', SELF, '我')}与${tok('p', PEER1, '张三')}、${tok(
        'o',
        ORG1,
        '龙餐馆'
      )}喝茶`
    })

    const peers = buildPeerSummaries([e2, e1], SELF)

    expect(peers).toHaveLength(1)
    expect(peers[0].personId).toBe(PEER1)
    expect(peers[0].label).toBe('张三')
    expect(peers[0].count).toBe(2)
    expect(peers[0].lastEvent).toBe(e2)
    // 本人与组织都不进人脉块
    expect(peers.some((p) => p.personId === SELF)).toBe(false)
    expect(peers.some((p) => p.personId === ORG1)).toBe(false)
  })

  it('人脉按 lastEvent.happen_at 倒序', () => {
    const early = ev({
      id: 'e1',
      happen_at: '2026-02-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const late = ev({
      id: 'e2',
      happen_at: '2026-05-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER2, '李四')}`
    })
    const mid = ev({
      id: 'e3',
      happen_at: '2026-03-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER3, '王五')}`
    })

    const peers = buildPeerSummaries([early, mid, late], SELF)

    expect(peers.map((p) => p.personId)).toEqual([PEER2, PEER3, PEER1])
  })

  it('同日期时按 label 升序', () => {
    // ASCII 名字,排序结果与中文排序规则无关
    const bob = ev({
      id: 'e1',
      happen_at: '2026-05-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER2, 'Bob')}`
    })
    const amy = ev({
      id: 'e2',
      happen_at: '2026-05-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, 'Amy')}`
    })

    const peers = buildPeerSummaries([bob, amy], SELF)

    expect(peers.map((p) => p.label)).toEqual(['Amy', 'Bob'])
  })

  it('同日期多条时 lastEvent 取输入中靠前的那条', () => {
    const first = ev({
      id: 'e1',
      happen_at: '2026-05-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const second = ev({
      id: 'e2',
      happen_at: '2026-05-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })

    const peers = buildPeerSummaries([first, second], SELF)

    expect(peers[0].lastEvent).toBe(first)
    expect(peers[0].count).toBe(2)
  })

  it('同一事件内重复提及同一人不重复计数', () => {
    const e1 = ev({
      id: 'e1',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}、${tok(
        'p',
        PEER1,
        '张三'
      )}与${tok('p', PEER1, '张三')}`
    })

    const peers = buildPeerSummaries([e1], SELF)

    expect(peers).toHaveLength(1)
    expect(peers[0].count).toBe(1)
  })

  it('count 累加事件条数，lastEvent 取 happen_at 最大的一条', () => {
    const e1 = ev({
      id: 'e1',
      happen_at: '2026-01-05',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const e2 = ev({
      id: 'e2',
      happen_at: '2026-06-09',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const e3 = ev({
      id: 'e3',
      happen_at: '2026-03-03',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })

    const peers = buildPeerSummaries([e1, e3, e2], SELF)

    expect(peers).toHaveLength(1)
    expect(peers[0].count).toBe(3)
    expect(peers[0].lastEvent).toBe(e2)
  })

  // 真实查询(eventsOfPersonQueryOptions)按 -happen_at 返回:最新事件排在最前
  it('同一对端多条事件且按查询顺序(日期倒序)传入时 lastEvent 取最新一条', () => {
    const newest = ev({
      id: 'e1',
      happen_at: '2026-06-09',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const middle = ev({
      id: 'e2',
      happen_at: '2026-03-03',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })
    const oldest = ev({
      id: 'e3',
      happen_at: '2026-01-05',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}`
    })

    const peers = buildPeerSummaries([newest, middle, oldest], SELF)

    expect(peers).toHaveLength(1)
    expect(peers[0].lastEvent).toBe(newest)
    expect(peers[0].count).toBe(3)
  })

  it('同一事件提及多个对端时各自计数 1', () => {
    const e1 = ev({
      id: 'e1',
      happen_at: '2026-03-01',
      summary: `${tok('p', SELF, '我')}${tok('p', PEER1, '张三')}${tok(
        'p',
        PEER2,
        '李四'
      )}`
    })

    const peers = buildPeerSummaries([e1], SELF)

    const got = peers.map((p) => `${p.personId}:${p.count}`).sort()
    expect(got).toEqual([`${PEER1}:1`, `${PEER2}:1`].sort())
  })

  it('事件只有本人与组织 token 时人脉为空', () => {
    const e1 = ev({
      id: 'e1',
      summary: `${tok('p', SELF, '我')}${tok('o', ORG1, '龙餐馆')}`
    })

    expect(buildPeerSummaries([e1], SELF)).toEqual([])
  })

  it('无事件时返回空数组', () => {
    expect(buildPeerSummaries([], SELF)).toEqual([])
  })

  it('纪要中没有 token 时不抛错且返回空数组', () => {
    expect(buildPeerSummaries([ev({ summary: '纯文本无引用' })], SELF)).toEqual(
      []
    )
  })

  // 固化现状语义:本函数不做「是否含本人」的前置过滤,入参约定为
  // 调用方已用 buildPersonFilter(selfId) 反查过滤过的事件。
  it('事件不含本人 token 时仍按输入聚合（调用方须先按本人反查过滤）', () => {
    const e1 = ev({
      id: 'e1',
      happen_at: '2026-03-01',
      summary: `${tok('p', PEER1, '张三')}${tok('o', ORG1, '龙餐馆')}`
    })

    expect(buildPeerSummaries([e1], SELF)).toEqual([
      { personId: PEER1, label: '张三', lastEvent: e1, count: 1 }
    ])
  })
})

describe('buildColleagueGroups', () => {
  const selfAt = (id: string, orgId: string, orgLabel: string, at: string) =>
    ev({
      id,
      happen_at: at,
      type: '任职',
      summary: `任${tok('p', SELF, '我')}${tok('o', orgId, orgLabel)}`
    })
  const peerAt = (
    id: string,
    peerId: string,
    peerLabel: string,
    orgId: string,
    orgLabel: string,
    at: string
  ) =>
    ev({
      id,
      happen_at: at,
      type: '任职',
      summary: `任${tok('p', peerId, peerLabel)}${tok('o', orgId, orgLabel)}`
    })

  it('共事按本人任职过的组织分组，排除本人', () => {
    const selfAtDragon = selfAt('e1', ORG1, '龙餐馆', '2026-01-01')
    const peer1AtDragon = peerAt(
      'e2',
      PEER1,
      '张三',
      ORG1,
      '龙餐馆',
      '2026-02-01'
    )
    const peer2AtDragon = peerAt(
      'e3',
      PEER2,
      '李四',
      ORG1,
      '龙餐馆',
      '2026-03-01'
    )
    const selfAtHospital = selfAt('e4', ORG2, '县医院', '2026-04-01')
    const peer3AtHospital = peerAt(
      'e5',
      PEER3,
      '王五',
      ORG2,
      '县医院',
      '2026-05-01'
    )

    const groups = buildColleagueGroups(
      [
        selfAtDragon,
        peer1AtDragon,
        peer2AtDragon,
        selfAtHospital,
        peer3AtHospital
      ],
      SELF
    )

    expect(groups).toEqual([
      {
        orgId: ORG1,
        orgLabel: '龙餐馆',
        peers: [
          { personId: PEER1, label: '张三', lastEvent: peer1AtDragon },
          { personId: PEER2, label: '李四', lastEvent: peer2AtDragon }
        ]
      },
      {
        orgId: ORG2,
        orgLabel: '县医院',
        peers: [{ personId: PEER3, label: '王五', lastEvent: peer3AtHospital }]
      }
    ])
    // 本人不出现在任何分组里
    expect(groups.every((g) => g.peers.every((p) => p.personId !== SELF))).toBe(
      true
    )
  })

  it('同一对端在同一组织下有多条任职事件时 lastEvent 取最新那条', () => {
    const selfAtDragon = selfAt('e1', ORG1, '龙餐馆', '2026-01-01')
    const early = peerAt('e2', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01')
    const latest = peerAt('e3', PEER1, '张三', ORG1, '龙餐馆', '2026-06-01')
    const mid = peerAt('e4', PEER1, '张三', ORG1, '龙餐馆', '2026-03-01')

    const groups = buildColleagueGroups(
      [selfAtDragon, early, latest, mid],
      SELF
    )

    expect(groups).toHaveLength(1)
    expect(groups[0].peers).toHaveLength(1)
    expect(groups[0].peers[0].lastEvent).toBe(latest)
    expect(groups[0].peers[0].label).toBe('张三')
  })

  it('同日期多条任职事件时该对端的 lastEvent 取输入中靠前的那条', () => {
    const selfAtDragon = selfAt('e1', ORG1, '龙餐馆', '2026-01-01')
    const first = peerAt('e2', PEER1, '张三', ORG1, '龙餐馆', '2026-05-01')
    const second = peerAt('e3', PEER1, '张三', ORG1, '龙餐馆', '2026-05-01')

    const groups = buildColleagueGroups([selfAtDragon, first, second], SELF)

    expect(groups[0].peers[0].lastEvent).toBe(first)
  })

  it('本人没有任职事件时共事为空数组', () => {
    const othersAt = peerAt('e1', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01')

    expect(buildColleagueGroups([othersAt], SELF)).toEqual([])
    expect(buildColleagueGroups([], SELF)).toEqual([])
  })

  it('本人没有任职过的组织不算共事', () => {
    const events = [
      selfAt('e1', ORG1, '龙餐馆', '2026-01-01'),
      peerAt('e2', PEER1, '张三', ORG3, '别家公司', '2026-02-01')
    ]

    expect(buildColleagueGroups(events, SELF)).toEqual([])
  })

  it('组按人数降序，同人数按 orgLabel 升序', () => {
    // Alpha 1 人、Beta 1 人、Gamma 2 人;ASCII 组织名,排序与中文排序规则无关
    const events = [
      selfAt('e0', ORG1, 'Alpha公司', '2026-01-01'),
      selfAt('e1', ORG2, 'Beta公司', '2026-01-01'),
      selfAt('e2', ORG3, 'Gamma公司', '2026-01-01'),
      peerAt('e3', PEER1, '张三', ORG1, 'Alpha公司', '2026-02-01'),
      peerAt('e4', PEER2, '李四', ORG2, 'Beta公司', '2026-02-01'),
      peerAt('e5', PEER3, '王五', ORG3, 'Gamma公司', '2026-02-01'),
      peerAt('e6', PEER4, '赵六', ORG3, 'Gamma公司', '2026-02-01')
    ]

    const groups = buildColleagueGroups(events, SELF)

    expect(groups.map((g) => g.orgLabel)).toEqual([
      'Gamma公司',
      'Alpha公司',
      'Beta公司'
    ])
  })

  it('同一人可在多个组织分组中出现', () => {
    const events = [
      selfAt('e1', ORG1, '龙餐馆', '2026-01-01'),
      selfAt('e2', ORG2, '县医院', '2026-01-01'),
      peerAt('e3', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01'),
      peerAt('e4', PEER1, '张三', ORG2, '县医院', '2026-03-01')
    ]

    const groups = buildColleagueGroups(events, SELF)

    expect(groups).toHaveLength(2)
    expect(
      groups.map((g) =>
        g.peers.map((p) => ({ personId: p.personId, label: p.label }))
      )
    ).toEqual([
      [{ personId: PEER1, label: '张三' }],
      [{ personId: PEER1, label: '张三' }]
    ])
  })

  it('同一组内同一人只出现一次', () => {
    const events = [
      selfAt('e1', ORG1, '龙餐馆', '2026-01-01'),
      ev({
        id: 'e2',
        happen_at: '2026-02-01',
        type: '任职',
        summary: `任${tok('p', PEER1, '张三')}、${tok('p', PEER1, '张三')}${tok(
          'o',
          ORG1,
          '龙餐馆'
        )}`
      }),
      peerAt('e3', PEER1, '张三', ORG1, '龙餐馆', '2026-03-01')
    ]

    const groups = buildColleagueGroups(events, SELF)

    expect(groups).toHaveLength(1)
    expect(
      groups[0].peers.map((p) => ({ personId: p.personId, label: p.label }))
    ).toEqual([{ personId: PEER1, label: '张三' }])
  })

  it('只有组织 token 的事件不产生分组', () => {
    const events = [
      selfAt('e1', ORG1, '龙餐馆', '2026-01-01'),
      ev({
        id: 'e2',
        happen_at: '2026-02-01',
        type: '任职',
        summary: `年会${tok('o', ORG1, '龙餐馆')}`
      })
    ]

    expect(buildColleagueGroups(events, SELF)).toEqual([])
  })

  it('任职事件无组织 token 时被忽略且不抛错', () => {
    const events = [
      ev({
        id: 'e1',
        happen_at: '2026-01-01',
        type: '任职',
        summary: `任${tok('p', SELF, '我')} 自由职业`
      }),
      ev({
        id: 'e2',
        happen_at: '2026-02-01',
        type: '任职',
        summary: `任${tok('p', PEER1, '张三')} 自由职业`
      })
    ]

    expect(buildColleagueGroups(events, SELF)).toEqual([])
  })

  it('不按 type 过滤（调用方已传入任职事件）', () => {
    const meetAt = ev({
      id: 'e1',
      happen_at: '2026-01-01',
      type: '碰面',
      summary: `${tok('p', SELF, '我')}${tok('o', ORG1, '龙餐馆')}`
    })
    const phoneAt = ev({
      id: 'e2',
      happen_at: '2026-02-01',
      type: '电话',
      summary: `${tok('p', PEER1, '张三')}${tok('o', ORG1, '龙餐馆')}`
    })

    expect(buildColleagueGroups([meetAt, phoneAt], SELF)).toEqual([
      {
        orgId: ORG1,
        orgLabel: '龙餐馆',
        peers: [{ personId: PEER1, label: '张三', lastEvent: phoneAt }]
      }
    ])
  })
})
