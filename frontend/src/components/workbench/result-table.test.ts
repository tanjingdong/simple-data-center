import type { Event } from '@/schemas/event-schema'
import { organizationResponseSchema } from '@/schemas/organization-schema'
import { personResponseSchema } from '@/schemas/person-schema'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ResultTable from './result-table'

// 15 位 id(与 event-tokens 的 token 正则一致)
const PERSON_ID = 'pers00000000001'
const ORG_ID = 'orgs00000000001'

function person(overrides: Record<string, unknown> = {}) {
  return personResponseSchema.parse({
    id: PERSON_ID,
    last_name: '张',
    first_name: '三',
    person_tags: '同事',
    mobile: '13900000001',
    ...overrides
  })
}

function org(overrides: Record<string, unknown> = {}) {
  return organizationResponseSchema.parse({
    id: ORG_ID,
    name: '市财政局',
    type: '政府机关',
    phone: '010-8888',
    ...overrides
  })
}

// 任职纪要:第一行 = 第 1 组位次(单位 token + 职务文本)
const employmentEvent: Event = {
  id: 'evts00000000001',
  happen_at: '2026-01-01',
  type: '任职',
  summary: `[[p:${PERSON_ID}|张三]][[o:${ORG_ID}|市财政局]]担任局长`
}

// 从静态标记里取某一列的单元格内容(列由 data-col 标记)
function cells(markup: string, col: string): string[] {
  const re = new RegExp(`<td[^>]*data-col="${col}"[^>]*>([\\s\\S]*?)</td>`, 'g')
  return [...markup.matchAll(re)].map((m) => m[1])
}

// 造 n 条仅姓名/手机号不同的人员:用于验证客户端分页的条数与翻页内容。
function manyPersons(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    return person({
      id: `pers${String(n).padStart(11, '0')}`,
      last_name: `人${n}`,
      first_name: '员',
      mobile: `139${String(n).padStart(8, '0')}`
    })
  })
}

function renderTable({
  employmentEvents = [employmentEvent],
  persons = [person()],
  orgs = [org()],
  initialPage
}: {
  employmentEvents?: Event[]
  persons?: ReturnType<typeof person>[]
  orgs?: ReturnType<typeof org>[]
  initialPage?: number
} = {}): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  queryClient.setQueryData(['persons', 'employment-events'], employmentEvents)
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(ResultTable, {
        persons,
        orgs,
        scope: 'all',
        viewMode: 'recent',
        applied: {},
        selectedTarget: null,
        onSelect: () => {},
        emptyHint: '暂无联系人',
        initialPage
      })
    )
  )
}

describe('ResultTable 列标题', () => {
  it('第二列表头为「单位 / 职务」,第三列为「标签 / 类型」', () => {
    const html = renderTable()
    expect(html).toContain('单位 / 职务')
    expect(html).toContain('标签 / 类型')
    expect(html).not.toContain('标签 / 电话')
  })
})

describe('ResultTable 人员行', () => {
  it('「单位 / 职务」单元格显示「单位 职务」', () => {
    expect(cells(renderTable(), 'position')[0]).toBe('市财政局 局长')
  })

  it('「标签 / 类型」单元格显示人脉/社会标签', () => {
    expect(cells(renderTable(), 'tags')[0]).toContain('同事')
  })

  it('「联系方式」单元格显示手机号', () => {
    expect(cells(renderTable(), 'contact')[0]).toContain('13900000001')
  })
})

describe('ResultTable 组织行', () => {
  it('「单位 / 职务」单元格留空(类型已挪到「标签 / 类型」列)', () => {
    expect(cells(renderTable(), 'position')[1]).toBe('')
  })

  it('「标签 / 类型」单元格显示组织类型', () => {
    expect(cells(renderTable(), 'tags')[1]).toContain('政府机关')
  })

  it('「联系方式」单元格显示组织电话', () => {
    expect(cells(renderTable(), 'contact')[1]).toContain('010-8888')
  })
})

describe('ResultTable 权限色标', () => {
  it('人员/组织名称旁显示各自的 access 徽标', () => {
    const html = renderTable({
      persons: [person({ access: 'own' })],
      orgs: [org({ access: 'public' })]
    })

    expect(cells(html, 'name')[0]).toContain('我的')
    expect(cells(html, 'name')[1]).toContain('公开')
  })

  it('share 记录显示蓝色系「共享」徽标', () => {
    const html = renderTable({
      persons: [person({ access: 'share' })],
      orgs: [org({ access: 'share' })]
    })

    expect(html).toContain('共享')
    expect(html).toContain('bg-blue-100')
  })
})

describe('ResultTable 客户端分页', () => {
  it('51 条结果只渲染当前页 50 条,并显示分页器', () => {
    const html = renderTable({ persons: manyPersons(51), orgs: [] })

    expect(cells(html, 'contact')).toHaveLength(50)
    expect(html).toContain('第 1 / 2 页')
    expect(html).toContain('上一页')
    expect(html).toContain('下一页')
    // 跳页输入框随分页器一起出现
    expect(html).toContain('跳转到页码')
    expect(html).toContain('跳转')
    // 第 51 条属于第 2 页,首屏不应渲染
    expect(html).not.toContain('人51')
  })

  // 静态渲染拿不到点击事件,用 initialPage 直接渲染「翻页后」的状态:
  // 分页切片本身由 lib/result-pagination 的纯函数保证(下方用例覆盖边界)。
  it('翻到第 2 页看到第 51 条', () => {
    const html = renderTable({
      persons: manyPersons(51),
      orgs: [],
      initialPage: 2
    })

    expect(cells(html, 'contact')).toHaveLength(1)
    expect(html).toContain('人51')
    expect(html).toContain('13900000051')
    expect(html).toContain('第 2 / 2 页')
  })

  it('结果正好一页时不显示分页器', () => {
    const html = renderTable({ persons: manyPersons(50), orgs: [] })

    expect(cells(html, 'contact')).toHaveLength(50)
    expect(html).not.toContain('上一页')
    expect(html).not.toContain('下一页')
    expect(html).not.toContain('跳转到页码')
  })

  it('空结果不显示分页器,只显示空态提示', () => {
    const html = renderTable({ persons: [], orgs: [] })

    expect(html).toContain('暂无联系人')
    expect(html).not.toContain('上一页')
    expect(html).not.toContain('下一页')
  })
})
