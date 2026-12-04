import type { EventWithAccess } from '@/services/api-social'
import {
  importanceMeta,
  importanceOptions,
  unratedImportance
} from './importance'

// 大事纪的客户端筛选、排序与分组(纯函数)。
// 数据量级为「当前用户可见的全部事件」,筛选一次全量、不碰服务端。

export interface ChronicleFilters {
  keyword: string
  /** 起始日期 yyyy-MM-dd,'' = 不限 */
  from: string
  /** 结束日期 yyyy-MM-dd(含当天),'' = 不限 */
  to: string
  /** 1–5,多选;空数组 = 全部 */
  levels: number[]
  /** 不带 `#`,精确匹配 */
  tags: string[]
  /** 记录人(owner) */
  ownerId: string
  /** 最后更新人(updated_by) */
  updatedById: string
  /** 只看我记录的 */
  mine: boolean
}

export const emptyChronicleFilters: ChronicleFilters = {
  keyword: '',
  from: '',
  to: '',
  levels: [],
  tags: [],
  ownerId: '',
  updatedById: '',
  mine: false
}

/** 时间排序方向:desc 最新在前,asc 最早在前 */
export type ChronicleSortOrder = 'desc' | 'asc'

export interface ChronicleYearGroup {
  /** 年份 '2026' */
  year: string
  label: string
  items: EventWithAccess[]
}

/** 折叠摘要里的一行:某等级有多少条 */
export interface ImportanceCount {
  value: number
  label: string
  count: number
  dotClass: string
  textClass: string
}

function yearOf(event: EventWithAccess): string {
  return (event.happen_at || '').slice(0, 4)
}

// filterChronicleEvents:各条件 AND;关键词只匹配 summary/type/tags,不匹配人名
// (人名检索由 owner / 最后更新人两个独立筛选器承担,避免语义重叠)。
export function filterChronicleEvents(
  events: EventWithAccess[],
  filters: ChronicleFilters,
  currentUserId: string
): EventWithAccess[] {
  const keyword = filters.keyword.trim().toLowerCase()

  return events.filter((event) => {
    if (filters.mine && event.owner !== currentUserId) return false
    if (filters.from && event.happen_at < filters.from) return false
    if (filters.to && event.happen_at > filters.to) return false
    if (
      filters.levels.length > 0 &&
      !filters.levels.includes(event.importance ?? 0)
    ) {
      return false
    }
    if (filters.tags.length > 0) {
      const tags = event.tags ?? []
      if (!filters.tags.some((tag) => tags.includes(tag))) return false
    }
    if (filters.ownerId && event.owner !== filters.ownerId) return false
    if (filters.updatedById && event.updated_by !== filters.updatedById) {
      return false
    }
    if (keyword) {
      const haystack = [event.summary, event.type ?? '', ...(event.tags ?? [])]
        .join('\n')
        .toLowerCase()
      if (!haystack.includes(keyword)) return false
    }
    return true
  })
}

// sortChronicleEvents:按发生日期排序,同日按 id 稳定
// (响应 schema 未保留 created,不为此改数据层)。
export function sortChronicleEvents(
  events: EventWithAccess[],
  order: ChronicleSortOrder
): EventWithAccess[] {
  const factor = order === 'asc' ? 1 : -1
  return [...events].sort(
    (a, b) =>
      factor *
      (a.happen_at.localeCompare(b.happen_at) || a.id.localeCompare(b.id))
  )
}

// groupEventsByYear:按年分组;年份顺序与组内顺序都跟随排序方向。
export function groupEventsByYear(
  events: EventWithAccess[],
  order: ChronicleSortOrder
): ChronicleYearGroup[] {
  const sorted = sortChronicleEvents(events, order)
  const byYear = new Map<string, EventWithAccess[]>()

  for (const event of sorted) {
    const year = yearOf(event)
    const list = byYear.get(year)
    if (list) {
      list.push(event)
    } else {
      byYear.set(year, [event])
    }
  }

  const factor = order === 'asc' ? 1 : -1
  return [...byYear.entries()]
    .sort((a, b) => factor * a[0].localeCompare(b[0]))
    .map(([year, items]) => ({ year, label: `${year} 年`, items }))
}

// recentMonthKeys:当前月及往前推 N-1 个月的 yyyy-MM(本地时间,跨年自动进位)。
// 时间轴默认只展开这几个月的细节;与库里有没有事件无关。
export function recentMonthKeys(count = 2, now: Date = new Date()): string[] {
  const keys: string[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    const month = String(date.getMonth() + 1).padStart(2, '0')
    keys.push(`${date.getFullYear()}-${month}`)
  }
  return keys
}

// importanceBreakdown:按等级 5→1 统计条数,只保留非零项;0/未知归为「未定级」。
export function importanceBreakdown(
  events: EventWithAccess[]
): ImportanceCount[] {
  const counts = new Map<number, number>()
  for (const event of events) {
    const raw = event.importance ?? 0
    const value = raw >= 1 && raw <= 5 ? raw : 0
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }

  const values = [
    ...importanceOptions.map((option) => option.value),
    unratedImportance.value
  ]

  return values
    .filter((value) => (counts.get(value) ?? 0) > 0)
    .map((value) => {
      const meta = value === 0 ? unratedImportance : importanceMeta(value)
      return {
        value,
        label: meta.label.replace('事件', ''),
        count: counts.get(value) ?? 0,
        dotClass: meta.dotClass,
        textClass: meta.textClass
      }
    })
}

export interface CountSummaryParts {
  total: number
  items: ImportanceCount[]
}

// countSummaryParts:折叠状态下的摘要数据——总数 + 各级条数(带文字色)。
// 由组件渲染成「共 12 条（档案级 3、记录级 9）」,等级名带颜色。
export function countSummaryParts(
  events: EventWithAccess[]
): CountSummaryParts {
  return { total: events.length, items: importanceBreakdown(events) }
}

// 标签选项:去重、按中文序(与站内其它标签排序同口径)。
export function tagOptionsOf(events: EventWithAccess[]): string[] {
  const all = events.flatMap((event) => event.tags ?? [])
  return [...new Set(all)].sort(new Intl.Collator('zh-Hans-CN').compare)
}

// 人员选项:记录人(owner)或最后更新人(updated_by),按出现顺序去重。
export function userOptionsOf(
  events: EventWithAccess[],
  kind: 'owner' | 'updatedBy'
): { id: string; name: string }[] {
  const seen = new Map<string, string>()
  for (const event of events) {
    const id = kind === 'owner' ? event.owner : event.updated_by
    const name = kind === 'owner' ? event.ownerName : event.updatedByName
    if (id && !seen.has(id)) seen.set(id, name || '')
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }))
}
