import { eventResponseSchema } from '@/schemas/event-schema'
import {
  emptyOrganizationFilters,
  organizationsQueryOptions
} from '@/services/api-organizations'
import { emptyPersonFilters, personsQueryOptions } from '@/services/api-persons'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import EventCard from './event-card'

const PERSON_ID = 'pers00000000001'

function event(overrides: Record<string, unknown> = {}) {
  return eventResponseSchema.parse({
    id: 'evts00000000001',
    happen_at: '2026-12-01',
    type: '见面',
    summary: `与[[p:${PERSON_ID}|张三]]吃饭`,
    ...overrides
  })
}

// 事件卡内部用 useSuspenseQuery 读全量人员/组织名:预置同一组查询键的空数据,
// 让静态渲染不用真的等待网络。
function renderCard(
  access: 'own' | 'share' | 'public',
  overrides: Record<string, unknown> = {}
): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  const personsOptions = personsQueryOptions(emptyPersonFilters)
  const organizationsOptions = organizationsQueryOptions(
    emptyOrganizationFilters
  )
  queryClient.setQueryData(personsOptions.queryKey, [])
  queryClient.setQueryData(organizationsOptions.queryKey, [])

  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(EventCard, { event: event({ access, ...overrides }) })
    )
  )
}

describe('EventCard 权限徽标', () => {
  it('own 事件显示「我的」徽标', () => {
    expect(renderCard('own')).toContain('我的')
  })

  it('share 事件显示蓝色系「共享」徽标', () => {
    const html = renderCard('share')
    expect(html).toContain('共享')
    expect(html).toContain('bg-blue-100')
  })

  it('public 事件显示「公开」徽标', () => {
    expect(renderCard('public')).toContain('公开')
  })

  it('share 事件仍不显示编辑/删除入口', () => {
    const html = renderCard('share')
    expect(html).not.toContain('aria-label="编辑"')
    expect(html).not.toContain('aria-label="删除"')
  })
})

describe('EventCard 等级与标签', () => {
  it('显示重要等级与 #标签', () => {
    const html = renderCard('own', { importance: 4, tags: ['党建'] })
    expect(html).toContain('档案级事件')
    expect(html).toContain('#党建')
  })
})
