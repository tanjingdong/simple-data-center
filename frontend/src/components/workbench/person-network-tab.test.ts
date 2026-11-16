import type { Event } from '@/schemas/event-schema'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React, { Suspense } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PersonNetworkTab from './person-network-tab'

// 15 位 id(与 event-tokens 的 token 正则一致)
const SELF = 'self00000000001'
const PEER1 = 'peer10000000001'
const PEER2 = 'peer20000000001'
const PEER3 = 'peer30000000001'
const ORG1 = 'org100000000001'
const ORG2 = 'org200000000001'

const tok = (kind: 'p' | 'o', id: string, label: string): string =>
  `[[${kind}:${id}|${label}]]`

const event = (o: Partial<Event>): Event => ({
  id: 'ev000000000001',
  happen_at: '2026-01-01',
  type: '碰面',
  summary: '',
  ...o
})

// 任职事件:一个参与人 + 一个组织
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
    type: '任职',
    summary: `任${tok('p', personId, label)}${tok('o', orgId, orgLabel)}`
  })

// 关系 Tab 的「人脉」取自 ['persons', personId, 'events'],
// 「共事」取自 ['persons', 'employment-events'];静态渲染时直接预置这两个键。
function renderTab({
  peerEvents = [],
  employmentEvents = []
}: {
  peerEvents?: Event[]
  employmentEvents?: Event[]
}): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  queryClient.setQueryData(['persons', SELF, 'events'], peerEvents)
  queryClient.setQueryData(['persons', 'employment-events'], employmentEvents)
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        Suspense,
        { fallback: React.createElement('span', null, 'loading') },
        React.createElement(PersonNetworkTab, {
          personId: SELF,
          onSelectTarget: () => {}
        })
      )
    )
  )
}

describe('PersonNetworkTab 共事块', () => {
  it('按组织分组渲染组织名、共 N 人与对端名及最近共事日期', () => {
    const html = renderTab({
      employmentEvents: [
        employment('e1', SELF, '我', ORG1, '龙餐馆', '2026-01-01'),
        employment('e2', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01'),
        employment('e3', PEER2, '李四', ORG1, '龙餐馆', '2026-03-01'),
        employment('e4', SELF, '我', ORG2, '县医院', '2026-01-01'),
        employment('e5', PEER3, '王五', ORG2, '县医院', '2026-05-01')
      ]
    })

    expect(html).toContain('共事')
    // 组按人数降序:龙餐馆 2 人在前,县医院 1 人在后
    expect(html.indexOf('龙餐馆')).toBeLessThan(html.indexOf('县医院'))
    expect(html).toContain('共 2 人')
    expect(html).toContain('共 1 人')
    expect(html).toContain('张三')
    expect(html).toContain('李四')
    expect(html).toContain('王五')
    // 最近共事日期(该对端在该组织下的最新任职事件)
    expect(html).toContain('2026-02-01')
    expect(html).toContain('2026-05-01')
  })

  it('组织名与对端名均渲染为可点击按钮', () => {
    const html = renderTab({
      employmentEvents: [
        employment('e1', SELF, '我', ORG1, '龙餐馆', '2026-01-01'),
        employment('e2', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01')
      ]
    })

    expect(html).toMatch(/<button[^>]*>龙餐馆<\/button>/)
    expect(html).toMatch(/<button[^>]*>张三<\/button>/)
  })

  it('没有共事时整块隐藏，人脉块不受影响', () => {
    const html = renderTab({
      peerEvents: [
        event({
          id: 'e1',
          happen_at: '2026-03-01',
          summary: `${tok('p', SELF, '我')}与${tok('p', PEER1, '张三')}吃饭`
        })
      ]
    })

    expect(html).toContain('人脉')
    expect(html).toContain('张三')
    expect(html).not.toContain('共事')
  })

  it('人脉为空时共事块照常渲染，人脉保留自己的空态', () => {
    const html = renderTab({
      employmentEvents: [
        employment('e1', SELF, '我', ORG1, '龙餐馆', '2026-01-01'),
        employment('e2', PEER1, '张三', ORG1, '龙餐馆', '2026-02-01')
      ]
    })

    expect(html).toContain('暂无关系记录')
    expect(html).toContain('共事')
    expect(html).toContain('龙餐馆')
    expect(html).toContain('共 1 人')
  })

  it('人脉对端 label 为空时显示「未知」', () => {
    const html = renderTab({
      peerEvents: [
        event({
          id: 'e1',
          summary: `${tok('p', SELF, '我')}与${tok('p', PEER1, '')}见面`
        })
      ]
    })

    expect(html).toContain('未知')
  })

  it('共事对端 label 为空时同样显示「未知」', () => {
    const html = renderTab({
      employmentEvents: [
        employment('e1', SELF, '我', ORG1, '龙餐馆', '2026-01-01'),
        employment('e2', PEER1, '', ORG1, '龙餐馆', '2026-02-01')
      ]
    })

    // 人脉块此时为空，「未知」只能来自共事块
    expect(html).toContain('暂无关系记录')
    expect(html).toContain('未知')
  })
})
