import type { Event } from '@/schemas/event-schema'
import {
  personFormSchema,
  personResponseSchema,
  type Person
} from '@/schemas/person-schema'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PersonForm from './person-form'

// 15 位 id(与 event-tokens 的 token 正则一致)
const SELF = 'self00000000001'
const O1 = 'org100000000001'
const O2 = 'org200000000001'
const O3 = 'org300000000001'

const tok = (kind: 'p' | 'o', id: string, label: string): string =>
  `[[${kind}:${id}|${label}]]`

function makePerson(overrides: Partial<Person> = {}): Person {
  return personResponseSchema.parse({
    id: SELF,
    last_name: '张',
    first_name: '三',
    ...overrides
  })
}

// 一条最新任职事件,三行分别占三个位次(单位1-3 / 职务1-3)
function makeEmploymentEvent(): Event {
  return {
    id: 'ev000000000001',
    happen_at: '2026-03-01',
    type: '任职',
    summary: [
      `${tok('p', SELF, '我')} 担任 ${tok('o', O1, '甲局')} 局长`,
      `${tok('p', SELF, '我')} 担任 ${tok('o', O2, '乙局')}`,
      `${tok('p', SELF, '我')} 担任 ${tok('o', O3, '丙局')} 科长`
    ].join('\n')
  }
}

// PersonForm 由两个入口调用:详情页 PersonDetail 传 person(编辑),
// 工作台「新增人员」不传 person(新建,尚未落库)。
// employmentEvents 缺省时不写缓存 → 查询处于 pending,用于验证「+」禁用。
function renderWithClient(
  person: Person | undefined,
  queryClient: QueryClient
): string {
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(PersonForm, {
        person,
        onCancel: () => {},
        onSaved: () => {}
      })
    )
  )
}

function renderForm({
  person,
  employmentEvents
}: {
  person?: Person
  employmentEvents?: Event[]
} = {}): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } }
  })
  if (employmentEvents !== undefined) {
    queryClient.setQueryData(['persons', 'employment-events'], employmentEvents)
  }
  return renderWithClient(person, queryClient)
}

// 把 employment 查询推进到 error 状态后再渲染(覆盖 isError 分支)。
// retryOnMount:false 让 SSR 首次渲染直接读取 error 状态,而不是挂载即重试成 fetching。
async function renderFormWithEmploymentError(person: Person): Promise<string> {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, retry: false, retryOnMount: false }
    }
  })
  await queryClient
    .fetchQuery({
      queryKey: ['persons', 'employment-events'],
      queryFn: () => Promise.reject(new Error('boom'))
    })
    .catch(() => undefined)
  return renderWithClient(person, queryClient)
}

// 六行顺序:单位1、职务1、单位2、职务2、单位3、职务3
const POSITION_LABELS = ['单位1', '职务1', '单位2', '职务2', '单位3', '职务3']

// 取出六行右侧的「+」按钮标签,便于断言 disabled/title
function plusButtonTags(html: string): string[] {
  return html.match(/<button[^>]*aria-label="新增[^"]*"[^>]*>/g) ?? []
}

describe('PersonForm 当前任职区块', () => {
  it('位于个人信息之后、联系信息之前', () => {
    const html = renderForm({ person: makePerson() })

    expect(html).toContain('当前任职')
    expect(html.indexOf('个人信息')).toBeLessThan(html.indexOf('当前任职'))
    expect(html.indexOf('当前任职')).toBeLessThan(html.indexOf('联系信息'))
  })

  it('六行按交错顺序渲染', () => {
    const html = renderForm({ person: makePerson() })

    const offsets = POSITION_LABELS.map((label) => {
      const offset = html.indexOf(label)
      expect(offset).toBeGreaterThanOrEqual(0)
      return offset
    })
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
  })

  it('已存在联系人的空位渲染「+」，有值位次渲染为链接按钮', () => {
    const html = renderForm({
      person: makePerson(),
      employmentEvents: [makeEmploymentEvent()]
    })

    // 有值:单位1 甲局 / 职务1 局长 / 单位2 乙局 / 单位3 丙局 / 职务3 科长
    for (const value of ['甲局', '局长', '乙局', '丙局', '科长']) {
      expect(html).toMatch(new RegExp(`<button[^>]*>${value}</button>`))
    }
    // 职务2 是空位 → 唯一的「+」
    expect(html).toMatch(/<button[^>]*aria-label="新增职务2"[^>]*>\+<\/button>/)
    expect((html.match(/aria-label="新增/g) ?? []).length).toBe(1)
  })

  it('没有任职事件时六行全部是「+」', () => {
    const html = renderForm({ person: makePerson(), employmentEvents: [] })

    expect((html.match(/aria-label="新增/g) ?? []).length).toBe(6)
    for (const label of POSITION_LABELS) {
      expect(html).toContain(`aria-label="新增${label}"`)
    }
  })

  it('分区内说明新建任职会替换六项展示、行序即位次', () => {
    const html = renderForm({ person: makePerson(), employmentEvents: [] })

    expect(html).toContain(
      '新建任职事件会成为最新一条，并替换上方六项；行序即位次，请把要保留的岗位一并写全'
    )
  })

  it('任职数据加载中时「+」禁用并显示可读提示', () => {
    // 不写 employment 缓存 → 查询 pending(冷缓存/详情页数据还没回来)
    const html = renderForm({ person: makePerson() })

    expect(html).toContain('任职数据加载中，暂时无法新增任职事件')
    const tags = plusButtonTags(html)
    expect(tags).toHaveLength(6)
    for (const tag of tags) expect(tag).toContain(' disabled=""')
  })

  it('任职数据加载完成后空位「+」恢复可用', () => {
    const html = renderForm({ person: makePerson(), employmentEvents: [] })

    expect(html).not.toContain('暂时无法新增任职事件')
    const tags = plusButtonTags(html)
    expect(tags).toHaveLength(6)
    for (const tag of tags) expect(tag).not.toContain(' disabled=""')
  })

  it('任职数据加载失败时「+」禁用并显示加载失败提示', async () => {
    const html = await renderFormWithEmploymentError(makePerson())

    expect(html).toContain('任职数据加载失败，暂时无法新增任职事件，请稍后重试')
    const tags = plusButtonTags(html)
    expect(tags).toHaveLength(6)
    for (const tag of tags) expect(tag).toContain(' disabled=""')
  })

  it('新建联系人（无 person）时六行同样渲染为「+」，不因无 id 崩溃', () => {
    const html = renderForm()

    expect(html).toContain('当前任职')
    const tags = plusButtonTags(html)
    expect(tags).toHaveLength(6)
    // 新建页面没有 id,不是「数据未就绪」:六行「+」保持可点(点击后提示先保存)
    for (const tag of tags) expect(tag).not.toContain(' disabled=""')
    // 新建模式没有可编辑的任职事件,不应出现任职值链接
    expect(html).not.toContain('甲局')
  })
})

describe('PersonForm 可见性', () => {
  it('提交字段默认 visibility=private，显式选择时原样保留', () => {
    expect(
      personFormSchema.parse({ last_name: '张', first_name: '三' }).visibility
    ).toBe('private')
    expect(
      personFormSchema.parse({
        last_name: '张',
        first_name: '三',
        visibility: 'public'
      }).visibility
    ).toBe('public')
  })

  it('新建与 own 记录可修改可见性，不显示只读提示', () => {
    for (const person of [undefined, makePerson({ access: 'own' })]) {
      const html = renderForm({ person })
      expect(html).toContain('可见性')
      expect(html).not.toContain('仅创建者可修改可见性')
    }
  })

  it('非 owner 的编辑记录禁用可见性选择器并给出提示', () => {
    const html = renderForm({ person: makePerson({ access: 'public' }) })

    expect(html).toContain('可见性')
    expect(html).toContain('仅创建者可修改可见性')
    // 三张可见性卡片都渲染为带原生 disabled 的单选按钮
    expect(
      (html.match(/<button[^>]*role="radio"[^>]*disabled=""/g) ?? []).length
    ).toBe(3)
    expect(html).toContain('私有')
    expect(html).toContain('共享')
    expect(html).toContain('公开')
  })
})
