import { eventResponseSchema } from '@/schemas/event-schema'
import {
  emptyOrganizationFilters,
  organizationsQueryOptions
} from '@/services/api-organizations'
import { emptyPersonFilters, personsQueryOptions } from '@/services/api-persons'
import type { EventWithAccess } from '@/services/api-social'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ChronicleRow from './chronicle-row'

function event(overrides: Record<string, unknown> = {}): EventWithAccess {
  return eventResponseSchema.parse({
    id: 'evt000000000001',
    happen_at: '2026-05-01',
    type: '会议',
    summary: '部门完成年度考核',
    importance: 4,
    tags: ['党建'],
    owner: 'owner0000000001',
    ownerName: '甲',
    updated_by: 'editor000000001',
    updatedByName: '乙',
    updated: '2026-06-02 10:00:00.000Z',
    access: 'own',
    ...overrides
  }) as EventWithAccess
}

// 列表行内的摘要渲染需要人员/组织全量缓存:预置空数据,静态渲染不必等网络。
function renderRow(overrides: Record<string, unknown> = {}): string {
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
      React.createElement(ChronicleRow, {
        event: event(overrides),
        onEdit: () => {},
        onDelete: () => {}
      })
    )
  )
}

describe('ChronicleRow', () => {
  it('渲染日期、等级、标签、记录人与最后更新', () => {
    const html = renderRow()
    expect(html).toContain('2026-05-01')
    expect(html).toContain('档案级事件')
    expect(html).toContain('会议')
    expect(html).toContain('#党建')
    expect(html).toContain('甲')
    expect(html).toContain('最后更新')
    expect(html).toContain('乙')
    expect(html).toContain('我的')
  })

  it('share 记录不显示编辑/删除入口', () => {
    const html = renderRow({ access: 'share' })
    expect(html).not.toContain('aria-label="编辑"')
    expect(html).not.toContain('aria-label="删除"')
  })
})
