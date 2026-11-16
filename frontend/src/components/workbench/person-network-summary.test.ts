import type { Event } from '@/schemas/event-schema'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React, { Suspense } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PersonNetworkSummary from './person-network-summary'

// 15 位 id(与 event-tokens 的 token 正则一致)
const SELF = 'self00000000001'
const ORG1 = 'org100000000001'

const peerId = (i: number) => `peer${String(i).padStart(11, '0')}`
const tok = (kind: 'p' | 'o', id: string, label: string): string =>
  `[[${kind}:${id}|${label}]]`

// 每个对端一条事件:第 i 个对端发生在 2026-01-(i+1),日期越大越靠前
function makePeerEvents(peers: number): Event[] {
  return Array.from({ length: peers }, (_, i) => ({
    id: `e${i}`,
    happen_at: `2026-01-${String(i + 1).padStart(2, '0')}`,
    type: '碰面',
    summary: `${tok('p', SELF, '我')}与${tok('p', peerId(i), `对端${i}`)}见面`
  }))
}

const event = (o: Partial<Event>): Event => ({
  id: 'ev000000000001',
  happen_at: '2026-01-01',
  type: '任职',
  summary: '',
  ...o
})

const employment = (
  id: string,
  personId: string,
  label: string,
  orgId: string,
  orgLabel: string,
  happenAt: string
): Event =>
  event({
    id,
    happen_at: happenAt,
    summary: `任${tok('p', personId, label)}${tok('o', orgId, orgLabel)}`
  })

// 关系框的两块数据源与关系 Tab 完全一致:
// 人脉取 ['persons', personId, 'events'],共事取 ['persons', 'employment-events']。
function renderSummary({
  peerEvents = [],
  employmentEvents
}: {
  peerEvents?: Event[]
  employmentEvents?: Event[]
} = {}): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  queryClient.setQueryData(['persons', SELF, 'events'], peerEvents)
  if (employmentEvents !== undefined) {
    queryClient.setQueryData(['persons', 'employment-events'], employmentEvents)
  }
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        Suspense,
        { fallback: React.createElement('span', null, 'loading') },
        React.createElement(PersonNetworkSummary, {
          personId: SELF,
          onSelectTarget: () => {},
          onViewAll: () => {}
        })
      )
    )
  )
}

// 概况关系框:人脉块(姓名 + 共 N 条 + 最近日期)与共事块(组织 + 人数 + 姓名)
describe('PersonNetworkSummary 人脉块', () => {
  it('显示姓名、共 N 条与最近日期', () => {
    const html = renderSummary({
      peerEvents: [
        event({
          id: 'e1',
          happen_at: '2026-03-05',
          summary: `${tok('p', SELF, '我')}与${tok('p', peerId(0), '张三')}吃饭`
        }),
        event({
          id: 'e2',
          happen_at: '2026-03-01',
          summary: `${tok('p', SELF, '我')}与${tok('p', peerId(0), '张三')}喝茶`
        })
      ]
    })

    expect(html).toContain('人脉')
    expect(html).toContain('张三')
    expect(html).toContain('共 2 条')
    expect(html).toContain('2026-03-05')
    // 概况只显示姓名/条数/最近日期,不再渲染事件纪要正文
    expect(html).not.toContain('吃饭')
  })

  it('7 个对端时只显示前 6 条，并出现「查看全部人脉（7）」', () => {
    const html = renderSummary({ peerEvents: makePeerEvents(7) })
    // 最新事件是对端 6，前 6 条按最近事件倒序即对端 6..1，最旧的对端 0 被截掉
    expect(html).toContain('查看全部人脉（7）')
    expect(html).toContain('对端6')
    expect(html).not.toContain('对端0')
  })

  it('恰好 6 个对端时不出现「查看全部」', () => {
    const html = renderSummary({ peerEvents: makePeerEvents(6) })
    expect(html).not.toContain('查看全部')
  })

  it('对端显示名为空时回落到「未知」', () => {
    const html = renderSummary({
      peerEvents: [
        event({
          id: 'e1',
          summary: `${tok('p', SELF, '我')}与${tok('p', peerId(0), '')}见面`
        })
      ]
    })
    expect(html).toContain('未知')
  })
})

describe('PersonNetworkSummary 共事块', () => {
  const selfAt = (orgId: string, orgLabel: string): Event =>
    employment('e-self', SELF, '我', orgId, orgLabel, '2026-01-01')
  const peerAt = (
    id: string,
    personId: string,
    label: string,
    orgId: string,
    orgLabel: string
  ): Event => employment(id, personId, label, orgId, orgLabel, '2026-02-01')

  it('按组织显示组织名、共 N 人与姓名列表', () => {
    const employmentEvents = [
      selfAt(ORG1, '龙餐馆'),
      peerAt('e1', peerId(0), '张三', ORG1, '龙餐馆'),
      peerAt('e2', peerId(1), '李四', ORG1, '龙餐馆')
    ]
    const html = renderSummary({
      peerEvents: employmentEvents,
      employmentEvents
    })

    expect(html).toContain('共事')
    expect(html).toContain('龙餐馆')
    expect(html).toContain('共 2 人')
    expect(html).toContain('张三')
    expect(html).toContain('李四')
  })

  it('没有共事分组时整块不显示（人脉块照常）', () => {
    const html = renderSummary({ peerEvents: makePeerEvents(1) })

    expect(html).toContain('人脉')
    expect(html).not.toContain('共事')
  })

  it('共事分组超过 6 个时只显示前 6 个，并出现「查看全部共事（7）」', () => {
    const employmentEvents: Event[] = []
    for (let i = 0; i < 7; i++) {
      const orgId = `org${String(i).padStart(12, '0')}`
      employmentEvents.push(selfAt(orgId, `组织${i}`))
      employmentEvents.push(
        peerAt(`ep${i}`, peerId(i), `同事${i}`, orgId, `组织${i}`)
      )
    }
    const html = renderSummary({
      peerEvents: employmentEvents,
      employmentEvents
    })

    expect(html).toContain('查看全部共事（7）')
  })

  it('两块都为空时显示「暂无关系记录」', () => {
    const html = renderSummary()

    expect(html).toContain('暂无关系记录')
    expect(html).not.toContain('查看全部')
    expect(html).not.toContain('<li>')
  })
})

describe('PersonNetworkSummary 只读', () => {
  it('不渲染删除/编辑入口（破坏性操作留在关系 Tab）', () => {
    const employmentEvents = [
      employment('e1', SELF, '我', ORG1, '龙餐馆', '2026-01-01'),
      employment('e2', peerId(0), '张三', ORG1, '龙餐馆', '2026-02-01')
    ]
    const html = renderSummary({
      peerEvents: employmentEvents,
      employmentEvents
    })

    expect(html).not.toContain('删除')
    expect(html).not.toContain('编辑')
  })
})
