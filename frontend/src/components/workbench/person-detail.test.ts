import { personResponseSchema, type Person } from '@/schemas/person-schema'
import type { Access } from '@/services/api-social'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React, { Suspense } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PersonDetail, { EDIT_MENU_ITEMS } from './person-detail'

// 「编辑」下拉收敛为两项:编辑联系人 / 新增事件。
// 「新增任职」及分隔线已删除(id 不可用,并列位次的录入改到联系人编辑页「当前任职」)。
describe('PersonDetail 编辑下拉', () => {
  it('只有「编辑联系人」「新增事件」两项', () => {
    expect(EDIT_MENU_ITEMS.map((item) => item.label)).toEqual([
      '编辑联系人',
      '新增事件'
    ])
  })

  it('不再包含「新增任职」入口', () => {
    expect(EDIT_MENU_ITEMS.some((item) => item.label.includes('任职'))).toBe(
      false
    )
  })

  it('两项的 key 唯一且稳定', () => {
    const keys = EDIT_MENU_ITEMS.map((item) => item.key)
    expect(keys).toEqual(['edit-person', 'add-event'])
    expect(new Set(keys).size).toBe(keys.length)
  })
})

// 15 位 id(与 pbIdSchema / event-tokens 的 token 正则一致)
const PID = 'pers00000000001'

function makePerson(access: Access): Person {
  return personResponseSchema.parse({
    id: PID,
    last_name: '张',
    first_name: '三',
    owner: access === 'own' ? 'owner0000000001' : 'other0000000001',
    visibility:
      access === 'public' ? 'public' : access === 'share' ? 'share' : 'private',
    access
  })
}

// PersonDetail 的详情/任职事件/该人事件都是 suspense 查询;静态渲染前预置缓存,
// 避免落到 Suspense fallback(项目未引入 jsdom,组件断言沿用 renderToStaticMarkup)。
function renderDetail(access: Access): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  queryClient.setQueryData(['persons', 'detail', PID], makePerson(access))
  queryClient.setQueryData(['persons', 'employment-events'], [])
  queryClient.setQueryData(['persons', PID, 'events'], [])

  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        Suspense,
        { fallback: React.createElement('span', null, 'loading') },
        React.createElement(PersonDetail, { personId: PID })
      )
    )
  )
}

describe('PersonDetail 权限色标与入口', () => {
  it.each([
    ['own', '我的'],
    ['share', '共享'],
    ['public', '公开']
  ] as const)('%s 记录在标题区显示「%s」徽标', (access, label) => {
    expect(renderDetail(access)).toContain(label)
  })

  it('own 记录显示编辑与删除入口', () => {
    const html = renderDetail('own')

    expect(html).toContain('编辑')
    expect(html).toContain('删除')
  })

  it('public 记录可被任意登录用户编辑,同样显示编辑与删除入口', () => {
    const html = renderDetail('public')

    expect(html).toContain('编辑')
    expect(html).toContain('删除')
  })

  it('share 只读记录隐藏编辑与删除入口', () => {
    const html = renderDetail('share')

    expect(html).not.toContain('编辑')
    expect(html).not.toContain('删除')
    // 只读不阻断查看/记录事件:新增事件入口仍保留
    expect(html).toContain('新增事件')
  })
})
